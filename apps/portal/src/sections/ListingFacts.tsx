// What a reviewer reads before deciding a listing: the portal's scan of the package and the capabilities its manifest
// asks for. Shared by Catalog's review sheet and the Approvals queue. The portal does not sign packages, so there is no
// signature line here. With What it can touch on (Labs), the permissions card draws the access map instead (ListingTouch.tsx).
import { Chip, Icon } from "@mini/kit";
import type { Listing, ScanFinding } from "../types";
import { useTouch } from "../touch";
import { ListingTouch } from "./ListingTouch";

function FindingRow({ f }: { f: ScanFinding }) {
  const tone = f.level === "block" ? "err" : f.level === "warn" ? "warn" : "ok";
  return (
    <div class="pt-finding">
      <span class={`pt-finding-mark pt-finding-${tone}`}><Icon name={f.level === "info" ? "check" : "warn"} size={13} /></span>
      <span class="pt-finding-text">{f.message.replace(/,?\s*sha256 [0-9a-f]{16,}/i, "")}</span>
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
      {listing.sha256 && <div class="muted mono pt-facts-hash">sha256 {listing.sha256.slice(0, 12)}…{listing.sha256.slice(-4)}{listing.size ? ` · ${(listing.size / 1024).toFixed(1)} KB` : ""}</div>}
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
