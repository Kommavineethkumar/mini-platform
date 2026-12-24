// "Fix and send again" on a recent request: what Voice heard, in a box to correct, and one press to send it. Speech gets a name or a
// number wrong often enough that saying the whole thing again is the wrong price for it.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, TextArea } from "@mini/kit";
import { askProblem, canAsk, TOO_LONG, type AskResult } from "../core/ownCalls";

/** Lines enough for the words in a narrow pane, up to a box that still leaves the buttons in sight. */
const rowsFor = (words: string): number => Math.min(8, Math.max(2, Math.ceil(words.length / 45)));

export function FixWords({ words, who, cut, onSend, onClose }: { words: string; /** Voice kept only the start of what was said. */ cut?: boolean; /** Who the words go to. */ who: string; onSend: (text: string) => Promise<AskResult | undefined>; /** `sent`: the words that went out, when they did. */ onClose: (sent?: string) => void }) {
  const [text, setText] = useState(words);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    const box = form.current?.querySelector("textarea");
    box?.focus();
    box?.setSelectionRange(box.value.length, box.value.length);
  }, []);
  const send = async () => {
    if (busy || !text.trim()) return;
    if (!canAsk(text)) { setProblem(TOO_LONG); return; }
    setBusy(true); setProblem("");
    const wrong = askProblem(await onSend(text).catch(() => undefined));
    setBusy(false);
    if (wrong) setProblem(wrong); else onClose(text);
  };
  return (
    <form ref={form} class="fix" onSubmit={(e) => { e.preventDefault(); void send(); }}
      onKeyDown={(e) => {
        if (e.isComposing || e.keyCode === 229) return;
        // Esc closes the box, not the session under it.
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); return; }
        if (e.key === "Enter" && !e.shiftKey && e.target instanceof HTMLTextAreaElement) { e.preventDefault(); if (!e.repeat) void send(); }
      }}>
      <TextArea ariaLabel="What you said" rows={rowsFor(words)} value={text} onInput={(t) => { setText(t); setProblem(""); }} error={problem} hint={cut ? `Voice kept only the start of this. Finish it, then send it to ${who}.` : `Correct what Voice misheard, then send it to ${who}.`} />
      <div class="btns">
        <Button size="sm" kind="primary" icon="send" type="submit" disabled={busy || !text.trim()}>Send</Button>
        <Button size="sm" kind="ghost" onClick={() => onClose()}>Cancel</Button>
      </div>
    </form>
  );
}
