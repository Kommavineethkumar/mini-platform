// "Share with the project…" for what came of this board: the list as words the person can change, sent as one message in the board's own
// chat, which everyone who can edit in the project can read; someone who may only view reads it once they are added (chat.ts). Where it goes and who can read it stand above the button. It is said to be
// shared only when the Portal has it. What was typed stays: after a send that failed, and when the dialog is closed and opened again.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, LinkButton, TextArea } from "@mini/kit";
import { plainWords, tooLong } from "./outcomes";

export interface ShareTo {
  /** What kind of place reads it, and what it is called. */
  kind: "project" | "workspace"; name: string;
  /** Under an id, so the same words sent again after a lost answer are one message. */
  send(text: string, id: string): Promise<"confirmed" | "read_only" | undefined>;
  online: boolean;
}

/** What the person typed and has not shared yet, and the last words that were sent with their id: kept while the board is open. */
export interface ShareDraft { text: string | null; sent: { text: string; id: string } | null }

export function ShareOutcomes({ to, now, draft, onShared, onUnsure, onClose }: {
  to: ShareTo;
  /** The list as it is now. */
  now: string;
  draft: ShareDraft;
  /** `onUnsure`: it was not confirmed, and the dialog was closed meanwhile. */
  onShared(): void; onUnsure(): void; onClose(): void;
}) {
  const [text, setTextState] = useState(draft.text ?? now);
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const alive = useRef(true), sending = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const setText = (next: string) => { draft.text = next === now ? null : next; setTextState(next); };
  const long = tooLong(text);
  const share = async () => {
    const words = plainWords(text.trim());
    if (sending.current || !words || long || !to.online) return;
    sending.current = true;
    setBusy(true); setProblem(null);
    if (draft.sent?.text !== words) draft.sent = { text: words, id: crypto.randomUUID() };
    const out = await to.send(words, draft.sent.id).catch(() => undefined);
    sending.current = false;
    if (out === "confirmed") { draft.text = null; draft.sent = null; onShared(); return; }
    draft.text = text;
    if (!alive.current) { onUnsure(); return; }
    setBusy(false);
    setProblem(out === "read_only" ? "You can only view this canvas now, so nothing was shared. Your words are still here to copy."
      : "Mini could not confirm that this was shared. Your words are still here. Press Share again with the same words: they will not be posted twice.");
  };
  return (
    <Dialog title={`Share with ${to.name}`} sub={`Goes into this canvas’s chat, which everyone who can edit in ${to.name} can read.`} width={560} onClose={onClose}
      footer={<><Button onClick={onClose}>{busy ? "Close" : "Cancel"}</Button><Button kind="primary" busy={busy} disabled={busy || !text.trim() || long || !to.online} onClick={() => void share()}>{busy ? "Sharing…" : "Share"}</Button></>}>
      <div class="oc-share">
        <TextArea label="Message" rows={12} value={text} disabled={busy} onInput={setText} error={long ? "This is longer than one message can be. Make it shorter to share it." : undefined} />
        {text !== now && !busy && <p>This differs from the list on the board now. <LinkButton size="inline" onClick={() => setText(now)}>Use the list as it is</LinkButton></p>}
        {!to.online && <p role="status">You are offline. Share it when you are back online. Your words stay here.</p>}
        <ErrorNote error={problem} />
      </div>
    </Dialog>
  );
}
