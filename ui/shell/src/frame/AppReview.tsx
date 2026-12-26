// A teammate asks to share an app they made, and the reader may let it through (state/inbox.ts `appReview`): what it is, who would get
// it and what it can use, then yes or no. The Portal app's Approvals has the same requests with more detail; this answers one of them
// where the person is. The Portal decides who may answer.
import { useEffect, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, VibeLines } from "@mini/kit";
import { heldWords, lookedAt, mustPassFirst, readListingVibe, toChange, yesSays } from "@mini/types/vibe";
import type { CapabilityRequest } from "@mini/types";
import { api, explain } from "../api/client";
import { appReview, refreshInbox } from "../state/inbox";
import { PermissionLines } from "../pages/library/InstallFlow";
import { reviewLines } from "../pages/library/logic";
import { names } from "../pages/library/shareModel";
import { checkWaiting } from "../pages/library/vibeModel";
import { AppIcon, Loading } from "../pages/common/ui";
import { shellToast } from "../pages/common/shell";
import type { InstallReview } from "../api/client";
import { useDialogKeepsFocus } from "./focusReturn";
import "../pages/library/share.css";

interface Asked { id: string; packageId: string; version: string; scopeId?: string | null; vibe?: unknown; name: string; description?: string; icon?: string | null; scopeKind: string; scope?: { name?: string }; people?: { name: string }[] | null; capabilities?: CapabilityRequest[] }

export function AppReview() {
  const at = appReview.value;
  return at ? <Review key={at.note.listingId} {...at} /> : null;
}

function Review({ account, org, note }: NonNullable<typeof appReview.value>) {
  const [asked, setAsked] = useState<Asked | null | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [no, setNo] = useState(false);
  const [why, setWhy] = useState("");
  /** The vibe check runs on this computer. */
  const [reading, setReading] = useState(false);
  const close = () => { appReview.value = null; };
  useEffect(() => {
    let live = true;
    const bare = org.slice(org.lastIndexOf("/") + 1);
    api.portal<{ listings?: Asked[] }>(account, "GET", `listings/pending?org=${encodeURIComponent(bare)}`).then(
      (r) => { if (live) setAsked(r?.listings?.find((l) => l.id === note.listingId) ?? null); },
      (e) => { if (live) setError(explain(e)); },
    );
    return () => { live = false; };
  }, []);
  useDialogKeepsFocus(".app-review", [asked, no]);
  const vibe = readListingVibe(asked?.vibe), last = vibe?.checks[0], yes = yesSays(vibe), held = mustPassFirst(vibe);
  const look = async () => {
    if (!asked || reading) return;
    setReading(true); setError(undefined);
    try { const next = await checkWaiting(account, asked); setAsked((a) => a && { ...a, vibe: next }); } catch (e) { setError(explain(e)); } finally { setReading(false); }
  };
  const decide = async (decision: "approve" | "reject") => {
    if (busy || !asked) return;
    setBusy(true); setError(undefined);
    // Everything the app can use is on this screen, which is what a project's review asks the reader to have seen.
    const body = decision === "approve" ? { decision, acknowledged: (asked.capabilities ?? []).map((c) => c.id), ...(yes ? { vibe: yes } : {}) } : { decision, note: why.trim() };
    try {
      await api.portal(account, "POST", `listings/${encodeURIComponent(note.listingId)}/decide`, body);
      close();
      shellToast(decision === "approve" ? `${asked.name} is shared` : `${note.sender} is told you said no`);
      void refreshInbox();
    } catch (e) { setError(explain(e)); setBusy(false); }
  };
  const app = note.title || "an app";
  if (!asked) {
    return (
      <Dialog title={`${note.sender} asks to share ${app}`} width={500} onClose={close} footer={<Button onClick={close}>Close</Button>}>
        {error ? <ErrorNote error={error} /> : asked === null ? <p class="sha-line" role="status">This request was answered or taken back.</p> : <Loading rows={3} />}
      </Dialog>
    );
  }
  const place = asked.scope?.name ?? "the workspace";
  if (no) {
    return (
      <Dialog title={`Say no to ${asked.name}?`} width={460} onClose={close} footer={<>
        <Button onClick={() => setNo(false)} disabled={busy}>Back</Button>
        <Button kind="primary" onClick={() => void decide("reject")} disabled={busy || !why.trim()}>{busy ? "Sending…" : "Say no"}</Button>
      </>}>
        <Field label={`What should ${note.sender} change?`} value={why} onInput={setWhy} autoFocus hint="They see this and can ask again." />
        <ErrorNote error={error} />
      </Dialog>
    );
  }
  const lines = reviewLines({ capabilities: asked.capabilities ?? [] } as unknown as InstallReview);
  return (
    <Dialog class="app-review" title={`${note.sender} asks to share ${asked.name}`} sub={asked.people ? `With ${names(asked.people)} in ${place}.` : `With everyone in ${place}.`} width={500} onClose={close} footer={<>
      <Button kind={held && last?.verdict === "look" ? "primary" : undefined} onClick={() => { if (!why) setWhy(toChange(vibe)); setNo(true); }} disabled={busy}>{held && last?.verdict === "look" ? "Send it back…" : "Say no…"}</Button>
      {!held && <Button kind={yes === "skipped" ? undefined : "primary"} onClick={() => void decide("approve")} disabled={busy || reading}>{busy ? "Sharing…" : yes === "skipped" ? "Share without a check" : yes && last?.verdict !== "clear" ? "It’s fine, share it" : "Let them share it"}</Button>}
    </>}>
      <div class="sha-now"><AppIcon icon={asked.icon ?? undefined} name={asked.name} size={36} /><div><b>{asked.name}</b>{asked.description && <span class="muted">{asked.description}</span>}</div></div>
      {vibe?.check && vibe.check.mode !== "off" && <div class="sha-part"><b class="sha-line">Vibe check</b>
        {vibe.waitsFor === "bot" && <p class="sha-line muted" role="status">{vibe.check.botName || "The bot"} has not looked at it yet. You can wait, or look now.</p>}
        {last ? <VibeLines result={last} by={<>{heldWords(vibe.held, vibe.check.botName) ?? lookedAt(last)}{last.note && <> {note.sender} says: <q>{last.note}</q></>}</>} />
          : vibe.waitsFor !== "bot" && <p class="sha-line muted">Nobody has checked it against {vibe.guide?.name || "the style here"} yet.</p>}
        {held && vibe.check.mustPass && <p class="sha-line">Only apps that pass can be shared in {place}.</p>}
        <div class="sha-again"><Button size="sm" kind={yes === "skipped" ? "primary" : undefined} disabled={busy || reading} onClick={() => void look()}>{reading ? "Reading the app…" : last ? "Check it again" : "Run the check"}</Button></div>
      </div>}
      <div><b class="sha-line">What it can use</b>
        {lines.length ? <PermissionLines lines={lines} /> : <p class="sha-line muted">Nothing outside the app itself.</p>}
      </div>
      <p class="sha-line muted">Each person still chooses whether to add it. Nobody's records are shared by this.</p>
      <ErrorNote error={error} />
    </Dialog>
  );
}
