// Another name for a channel, from whoever started it or an admin. Everyone in it reads the new one at once (`conversation.renamed`).
import { useRef, useState } from "preact/hooks";
import { Button, Dialog, Field } from "@mini/kit";
import type { Conversation } from "@mini/types";
import { toPortalError } from "../host";
import { titleRefusal } from "../itemDiscussions";
import type { Session } from "../session";

/** The portal decides; this is who is offered it. A channel that is joined by its name keeps it. */
export const mayRename = (s: Pick<Session, "me" | "isAdmin">, c: Pick<Conversation, "kind" | "open" | "createdBy">): boolean =>
  c.kind === "channel" && !c.open && (s.isAdmin || c.createdBy === s.me.user.id);

/** `onSave` throws what went wrong; the words stay in the field then. A name that somebody else gave it while this was open is said first,
 *  and takes a second press: the last one to press would put theirs away without either of them knowing. */
export function RenameChannel({ title, onSave, onClose }: { title: string; onSave: (title: string, was: string) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(title), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const running = useRef(false), /** The name that the person knows it has, and the one that this Mini read last. */ seen = useRef(title), read = useRef(title);
  const save = async () => {
    const next = name.trim();
    if (running.current) return;
    if (next === title) { onClose(); return; }
    const refusal = next ? titleRefusal(next) : "Give the channel a title.";
    if (refusal) { setError(refusal); return; }
    const tell = (now: string) => { seen.current = now; setError(`Somebody called it “${now}” meanwhile. Press Rename again to call it “${next}”.`); };
    if (title !== read.current) {
      read.current = title;
      if (title !== seen.current) { tell(title); return; }
    }
    running.current = true; setBusy(true); setError("");
    try { await onSave(next, seen.current); onClose(); } catch (e) {
      const p = toPortalError(e), now = p.status === 409 ? (p.detail as { title?: unknown } | undefined)?.title : undefined;
      if (typeof now === "string") tell(now); else setError(p.status === 405 ? "This Portal cannot rename channels yet." : p.message);
    } finally { running.current = false; setBusy(false); }
  };
  return (
    <Dialog title="Rename channel" width={420} typed={[name]} onClose={() => { if (!running.current) onClose(); }}
      footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button><Button kind="primary" disabled={busy} onClick={() => void save()}>{busy ? "Working…" : "Rename"}</Button></>}>
      <Field label="Title" value={name} onInput={(v) => { setName(v); setError(""); }} onEnter={() => void save()} disabled={busy} autoFocus hint="Everyone in it sees the new name." error={error || undefined} />
    </Dialog>
  );
}
