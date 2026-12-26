// What a reviewer reads before deciding a listing: the portal's scan of the package and the capabilities its manifest
// asks for. Shared by Catalog's review sheet and the Approvals queue. The portal does not sign packages, so there is no
// signature line here. With What it can touch on (Labs), the permissions card draws the access map instead (ListingTouch.tsx).
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Chip, Icon, VibeLines } from "@mini/kit";
import { heldWords, lookedAt, mustPassFirst, readListingVibe } from "@mini/types/vibe";
import * as api from "../portal";
import { sizeWords, versionChanges, type ChangeKind, type ChangeRow, type VersionChanges } from "../listingChanges";
import type { Listing, ScanFinding } from "../types";
import { useTouch } from "../touch";
import { ListingTouch } from "./ListingTouch";
import { plainSize } from "../adminWords";
import "./admin.css";

function FindingRow({ f }: { f: ScanFinding }) {
  const tone = f.level === "block" ? "err" : f.level === "warn" ? "warn" : "ok";
  return (
    <div class="pt-finding">
      <span class={`pt-finding-mark pt-finding-${tone}`}><Icon name={f.level === "info" ? "check" : "warn"} size={14} /></span>
      <span class="pt-finding-text">{plainSize(f.message.replace(/,?\s*sha256 [0-9a-f]{16,}/i, ""))}</span>
    </div>
  );
}

export function ScanCard({ listing }: { listing: Pick<Listing, "scan" | "sha256" | "size"> }) {
  const findings = listing.scan?.findings ?? [];
  return (
    <div class="pt-facts-card">
      <div class="cap">Scan</div>
      {listing.scan ? (findings.length === 0 ? <FindingRow f={{ level: "info", code: "ok", message: "No findings" }} /> : findings.map((f, i) => <FindingRow key={i} f={f} />))
        : <div class="muted pt-facts-small">Scan details for this version are not available.</div>}
      {listing.size ? <div class="muted pt-facts-small">{(listing.size / 1024).toFixed(1)} KB to download</div> : null}
      {listing.sha256 && <details class="adm-tech"><summary>Fingerprint</summary><div class="muted mono pt-facts-hash" title={listing.sha256}>sha256 {listing.sha256.slice(0, 12)}…{listing.sha256.slice(-4)}</div></details>}
    </div>
  );
}

export function CapabilitiesCard({ listing }: { listing: Pick<Listing, "capabilities"> & Partial<Listing> }) {
  const touch = useTouch();
  const caps: any[] = Array.isArray(listing.capabilities) ? listing.capabilities : [];
  // What it can touch (Labs, the shell's word): the same map a person reads when they install. It only shows.
  if (touch) return <div class="pt-facts-card"><ListingTouch listing={listing} /></div>;
  return (
    <div class="pt-facts-card">
      <div class="cap">Permissions it asks for</div>
      {caps.length === 0 ? <div class="muted pt-facts-small">No capabilities beyond the basics.</div> : (
        <div class="pt-facts-caps">
          {caps.map((c, i) => <Chip key={i} size="sm" class="mono" title={c.reason}>{c.id}{Array.isArray(c.hosts) && c.hosts.length ? `: ${c.hosts.join(", ")}` : ""}{c.mode ? ` (${c.mode})` : ""}</Chip>)}
        </div>
      )}
    </div>
  );
}

/** The vibe check, where the place asks for one. It is run in Mini's own review, which has the app; here the answer is read. */
export function VibeCard({ listing }: { listing: Pick<Listing, "vibe" | "status"> }) {
  const vibe = readListingVibe(listing.vibe), last = vibe?.checks[0];
  if (!vibe?.check || (vibe.check.mode === "off" && !last)) return null;
  const waits = listing.status === "pending";
  return (
    <div class="pt-facts-card">
      <div class="cap">Vibe check</div>
      {last ? <VibeLines result={last} by={[heldWords(waits || vibe.held === "failed" ? vibe.held : undefined, vibe.check.botName) ?? lookedAt(last), last.note ? `They say: “${last.note}”` : ""].filter(Boolean).join(" ")} />
        : <div class="muted pt-facts-small">Nobody has checked it against {vibe.guide?.name || "the style there"} yet.</div>}
      {waits && vibe.waitsFor === "bot" && <div class="muted pt-facts-small" role="status">{vibe.check.botName || "The bot"} has not looked at it yet.</div>}
      {waits && mustPassFirst(vibe) && <div class="pt-facts-small" role="status">Only apps that pass can be shared there.</div>}
      {waits && <div class="muted pt-facts-small">To run the check yourself, open this request from your inbox in Mini.</div>}
    </div>
  );
}

const CHANGE_WORD: Record<ChangeKind, string> = { added: "Added", removed: "Removed", changed: "Changed" };

function ChangesTable({ rows, label }: { rows: readonly ChangeRow[]; label?: string }) {
  return (
    <table class="pt-changes" aria-label={label}>
      <thead><tr><th scope="col" class="pt-changes-h">What</th><th scope="col" class="pt-changes-h">Change</th></tr></thead>
      <tbody>{rows.map((r, i) => (
        <tr key={i} data-kind={r.kind}><td class="pt-changes-c mono">{r.what}</td><td class={`pt-changes-c${r.kind === "added" ? " pt-changes-added" : ""}`}>{CHANGE_WORD[r.kind]}: {r.detail}</td></tr>
      ))}</tbody>
    </table>
  );
}


/**
 * BLD-15: what changed since the version before, from the two manifests the portal keeps (permissions, actions, widgets, views)
 * and the size. The portal keeps no files, so there is no line diff of the code.
 */
type ChangesCardProps = { listing: Pick<Listing, "packageId" | "version" | "capabilities" | "size">; load?: typeof api.packageVersions };
export function ChangesCard(props: ChangesCardProps) {
  return <ListingVersionChanges key={JSON.stringify([props.listing.packageId, props.listing.version])} {...props} />;
}

function ListingVersionChanges({ listing, load = api.packageVersions }: ChangesCardProps) {
  const [state, setState] = useState<VersionChanges | "loading" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  const retryFor = useRef<number>();
  useEffect(() => {
    let live = true;
    const read = () => load(listing.packageId);
    const request = attempt === 0 ? read() : api.withFreshPortalReads(read);
    request.then(vs => { if (live) setState(versionChanges(listing, vs)); }, () => {
      if (!live) return;
      retryFor.current = attempt;
      setState("failed");
    });
    return () => { live = false; retryFor.current = undefined; };
  }, [attempt]);
  const retry = () => {
    if (retryFor.current !== attempt) return;
    retryFor.current = undefined;
    setState("loading");
    setAttempt(attempt + 1);
  };
  return (
    <section class="pt-facts-card" aria-label="Changes from the version before">
      <div class="cap">{typeof state === "object" && state.from ? `Changes from ${state.from}` : "Changes"}</div>
      {state === "loading" ? <div class="muted pt-facts-small" role="status">Reading the version before…</div>
        : state === "failed" ? <div class="muted pt-facts-small">
          <p role="status">The versions of this app could not be read. The comparison is unverified.</p>
          <Button size="sm" onClick={retry}>Retry version comparison</Button>
        </div>
        : !state.from ? <div class="muted pt-facts-small">No earlier version of this app is visible to you here, so everything it asks for is new.</div>
        : (
          <>
            {state.rows.length === 0 ? <div class="pt-facts-small">It declares the same permissions, actions, widgets and views.</div> : <ChangesTable rows={state.rows} />}
            {state.connections === "unverified" ? <div class="muted pt-facts-small">App connection changes could not be verified from both manifests.</div> :
              state.connections && <>
                <div class="cap">Declared app connections</div>
                <ChangesTable rows={state.connections} label="Declared app connections" />
                <div class="muted pt-facts-small">This is what the app says it connects to. It gives no permission, and nobody has checked that a connection works.</div>
              </>
            }
            {state.sizeDelta !== null && <div class="muted pt-facts-small">Package {sizeWords(state.sizeDelta)} since {state.from}.</div>}
            <div class="muted pt-facts-small">Read from the two manifests. The portal keeps no source files, so code changes are not listed.</div>
          </>
        )}
    </section>
  );
}
