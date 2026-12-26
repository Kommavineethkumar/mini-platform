// One's own message, corrected where it stands: "Edit" on it, its words in a box, and there also "Take back".
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import type { Names, Person } from "@mini/sdk/conversations";
import type { Message } from "@mini/types";
import { bodyOf, wordsOf } from "../changing";
import { confirmDialog } from "../kitx";

/** `stop`: Tab stops at this one; the arrow keys go to the same button on the other messages (`moveBetweenAdds`). */
export function ChangeButton({ correct, stop, onPress }: { /** Its words can be changed; otherwise it can only be taken back. */ correct: boolean; stop: boolean; onPress: () => void }) {
  return <button type="button" class="msg-add" data-add="change" tabIndex={stop ? 0 : -1} aria-label={correct ? "Edit your message" : "Take back your message"} onClick={onPress}>{correct ? "Edit" : "Take back"}</button>;
}

export const askTakeBack = (poll = false): Promise<boolean> => confirmDialog({
  title: poll ? "Take back this poll?" : "Take back this message?", confirmLabel: "Take back",
  body: poll ? "The question and every vote go away for everyone here, for good. A line stays to say that you took it back."
    : "Its words go away for everyone here, for good. A line stays to say that you took it back.",
});

/** The message as a box to write in. `onSave` and `onTakeBack` answer whether it was done; the box stays open when it was not. */
export function MessageEditor({ m, names, people, begun, onDraft, onSave, onTakeBack, onClose }: {
  m: Message; names: Names; people: readonly Person[]; /** Its words so far, from before another conversation was opened. */ begun?: string; onDraft?: (draft: string) => void; onSave: (body: string) => Promise<boolean>; onTakeBack: () => Promise<boolean>; /** `back`: the person is done with it here, so the keyboard goes back to where they were. */ onClose: (back: boolean) => void;
}) {
  const [was] = useState(() => wordsOf(m, names));
  const [draft, setDraft] = useState(begun ?? was.draft);
  const [busy, setBusy] = useState(false);
  const running = useRef(false), composing = useRef(false), box = useRef<HTMLTextAreaElement>(null), id = useId();
  useEffect(() => {
    // Back in the conversation the keyboard stays where the person put it.
    if (begun !== undefined) return;
    const el = box.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
    el?.closest(".msg-item")?.scrollIntoView({ block: "nearest" });
  }, []);
  const empty = !draft.trim() && !was.items.length;
  const run = async (what: () => Promise<boolean>, back: boolean) => {
    if (running.current) return;
    running.current = true; setBusy(true);
    try { if (await what()) onClose(back); } finally { running.current = false; setBusy(false); }
  };
  const save = () => {
    if (empty) return;
    if (draft === was.draft) onClose(true);
    else void run(() => onSave(bodyOf(draft, was, people)), false);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229 || composing.current) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(true); }
    else if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (!e.repeat) save(); }
  };
  return <form class="msg-edit" onSubmit={(e) => { e.preventDefault(); save(); }}>
    <span id={id} class="sr-only">Enter saves. Shift+Enter starts a new line. Escape keeps it as it was.</span>
    <textarea ref={box} class="inp" rows={Math.min(8, Math.max(2, draft.split("\n").length))} aria-label="Edit your message" aria-describedby={id} value={draft} disabled={busy}
      onInput={(e) => { setDraft(e.currentTarget.value); onDraft?.(e.currentTarget.value); }} onKeyDown={onKey} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} />
    <div class="msg-edit-actions">
      <Button size="sm" kind="ghost" disabled={busy} onClick={() => void askTakeBack().then((yes) => { if (yes) void run(onTakeBack, true); else box.current?.focus(); })}>Take back</Button>
      <span class="msg-edit-gap" />
      <Button size="sm" disabled={busy} onClick={() => onClose(true)}>Cancel</Button>
      <Button size="sm" kind="primary" type="submit" disabled={busy || empty}>Save</Button>
    </div>
  </form>;
}
