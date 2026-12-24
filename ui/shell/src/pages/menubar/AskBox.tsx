// The menu bar's one box: ask Mini's agent, describe an app for the Builder, or save a note. The words are sent as a glance act
// (state/glancePresenter.ts); the main shell runs them (state/glanceAsk.ts) and publishes what comes of it.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Ref } from "preact";
import { Button, Icon, IconButton } from "@mini/kit";
import { askProblem, type GlanceAskTo } from "../../state/glanceChat";
import { sendGlanceAct } from "../../state/glancePresenter";

export const ASK_MODES: Record<GlanceAskTo, { label: string; icon: string; hint: string; send: string }> = {
  agent: { label: "Chat", icon: "agent", hint: "Message Mini", send: "Send to Mini" },
  builder: { label: "Build", icon: "puzzle", hint: "Describe an app to make", send: "Start the app" },
  notes: { label: "Note", icon: "note", hint: "Write a note", send: "Save the note" },
};

export interface AskBoxProps {
  /** Where words can go now. With one place there is nothing to choose, so no choice is drawn. */
  modes: readonly GlanceAskTo[];
  mode: GlanceAskTo;
  onMode?: (m: GlanceAskTo) => void;
  text: string;
  onText: (t: string) => void;
  busy?: boolean;
  voice?: boolean;
  onVoice?: () => void;
  hint?: string;
  /** What Up brings back into an empty box: the last message sent. */
  recall?: string;
  onSent?: (to: GlanceAskTo) => void;
  /** Chat only: the bot the words are for. */
  bot?: string;
  /** While busy, Enter holds the words and they go when the answer is in. `"stopped"` lets go of them instead: they stay in the box. */
  hold?: "going" | "done" | "stopped";
  inputRef: Ref<HTMLTextAreaElement> & { current: HTMLTextAreaElement | null };
}

export function AskBox({ modes, mode, onMode, text, onText, busy, voice, onVoice, hint, recall, onSent, bot, hold, inputRef }: AskBoxProps) {
  const [error, setError] = useState("");
  const [held, setHeld] = useState(false);
  const sending = useRef(false);
  const m = ASK_MODES[mode];
  const problem = askProblem(text, mode);
  const can = !!text.trim() && !problem && !busy;
  // The box grows with its words, up to a few lines, then scrolls.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text, mode]);
  const send = async () => {
    if (busy && hold && text.trim() && !problem) { setHeld(!held); return; }
    if (!can || sending.current) return;
    sending.current = true;
    setError("");
    const r = await sendGlanceAct({ kind: "ask", to: mode, text: text.trim(), ...(bot && mode === "agent" ? { bot } : {}) });
    sending.current = false;
    if (r.ok) { onText(""); onSent?.(mode); } else setError(r.message || "That did not work.");
  };
  useEffect(() => {
    if (!held || busy) return;
    setHeld(false);
    if (hold === "done") void send();
  }, [held, busy, hold]);
  /** Held words, handed to the run that is going instead of waiting for its answer. */
  const sendNow = async () => {
    if (sending.current || !text.trim() || problem) return;
    sending.current = true;
    setError("");
    const r = await sendGlanceAct({ kind: "steer", text: text.trim() });
    sending.current = false;
    if (r.ok) { setHeld(false); onText(""); inputRef.current?.focus(); } else setError(r.message || "That did not work.");
  };
  const step = (by: number) => { const at = modes.indexOf(mode), next = modes[(at + by + modes.length) % modes.length]; if (next) onMode?.(next); return next; };
  return (
    <form class="mb-ask" data-mode={mode} onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <textarea ref={inputRef} class="mb-ask-in" rows={1} value={text} placeholder={hint ?? m.hint} aria-label={hint ?? m.hint} spellcheck
        onInput={(e) => { setError(""); if (!e.currentTarget.value.trim()) setHeld(false); onText(e.currentTarget.value); }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); void (busy && hold && (e.metaKey || e.ctrlKey) ? sendNow() : send()); }
          else if (e.key === "ArrowUp" && !text && recall) { e.preventDefault(); onText(recall); }
          // ⌘1 to ⌘3 (Ctrl elsewhere) pick where the words go without leaving them.
          else if ((e.metaKey || e.ctrlKey) && /^[1-3]$/.test(e.key) && modes[Number(e.key) - 1]) { e.preventDefault(); onMode?.(modes[Number(e.key) - 1] as GlanceAskTo); }
        }} />
      <div class="mb-ask-row">
        {modes.length > 1 && onMode && (
          <div class="mb-modes" role="radiogroup" aria-label="What to do with your words">
            {modes.map((x) => (
              <button type="button" key={x} role="radio" aria-checked={x === mode} tabIndex={x === mode ? 0 : -1} class="mb-mode" data-on={x === mode ? "" : undefined}
                onClick={() => { onMode(x); inputRef.current?.focus(); }}
                onKeyDown={(e) => {
                  const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
                  if (!by) return;
                  e.preventDefault(); e.stopPropagation();
                  const next = step(by);
                  const group = e.currentTarget.parentElement;
                  if (next) requestAnimationFrame(() => group?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus());
                }}>
                <Icon name={ASK_MODES[x].icon} size={13} />{ASK_MODES[x].label}
              </button>
            ))}
          </div>
        )}
        <span class="mb-ask-gap" />
        {voice && onVoice && <IconButton icon="mic" label="Start voice" onClick={onVoice} />}
        {held && <><span class="mb-held" role="status">Sends when Mini is done</span><Button size="sm" kind="ghost" title="Mini takes it into account in what it is doing now" onClick={() => { void sendNow(); }}>Send now</Button></>}
        {busy && hold
          ? <button type="submit" class="mb-send" disabled={!text.trim() || !!problem} aria-pressed={held} aria-label="Send when Mini is done" title="Send when Mini is done"><Icon name={held ? "clock" : "send"} size={15} /></button>
          : <button type="submit" class="mb-send" disabled={!can} aria-label={bot ? "Send" : m.send} title={bot ? "Send" : m.send}><Icon name="send" size={15} /></button>}
      </div>
      {(problem || error) && <div class="mb-err" role="alert">{problem || error}</div>}
    </form>
  );
}
