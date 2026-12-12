// Side chat: a panel off the top bar for a question about the open chat. The answer shows here only; the thread, its
// context and its runs are not touched (core/side-chat.ts). Closing the panel stops a question in flight and drops it.
import { useEffect, useRef, useState } from "preact/hooks";
import type { PasteCrossing } from "../core/customs-paste";
import type { SideAnswer } from "../core/side-chat";
import { useCustomsPaste } from "./CustomsPaste";
import { Markdown } from "./markdown";

export interface SideAsker {
  askAside(question: string, o?: { signal?: AbortSignal; onText?: (text: string) => void }): Promise<SideAnswer>;
  /** Customs (labs): what a side question here does not read because it is kept in another Room; undefined with the lab off. */
  asideHeld?(): string | undefined;
  /**
   * Customs (labs), round seventy-six: does a paste into the question box carry words the wall keeps in another Room? The
   * same check as the message box's (controller `customsPaste`); it reads only and the model never sees it.
   */
  customsPaste?(paste: string): Promise<PasteCrossing | undefined>;
  /** Whether the Customs lab is on (the shell told this window a Room or the hallway). */
  state?: { customsLab?: boolean };
}
interface Turn { q: string; a: string; error?: string; busy?: boolean }

export function SideChat({ c, onClose }: { c: SideAsker; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const stop = useRef<AbortController | null>(null);
  const [q, setQ] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const busy = turns.some((t) => t.busy);
  // Read on each render, so a turn that arrives while the panel is open is counted too.
  const held = c.asideHeld?.();
  // Customs (labs), round seventy-six: a side question goes to the model with whatever is pasted into it, so a paste that
  // carries another Room's words says so under the box, as the message box does. Nothing is blocked or sent for it.
  const pasteOn = !!c.state?.customsLab && typeof c.customsPaste === "function";
  const pasteCheck = useCustomsPaste(pasteOn, "aside", q, (w) => c.customsPaste?.(w) ?? Promise.resolve(undefined), (next) => {
    setQ(next);
    box.current?.focus();
  }, "aside");
  useEffect(() => {
    box.current?.focus();
    const out = (e: Event) => {
      const t = e.target as Element | null;
      if (ref.current?.contains(t) || t?.closest?.('[aria-label="Side question"]')) return;
      onClose();
    };
    document.addEventListener("pointerdown", out, true);
    return () => { document.removeEventListener("pointerdown", out, true); stop.current?.abort(); };
  }, [onClose]);
  const ask = async () => {
    const question = q.trim();
    if (!question || busy) return;
    const at = turns.length;
    const put = (patch: Partial<Turn>) => setTurns((all) => all.map((t, i) => (i === at ? { ...t, ...patch } : t)));
    setTurns((all) => [...all, { q: question, a: "", busy: true }]);
    setQ("");
    pasteCheck.clear();
    const ctl = new AbortController();
    stop.current = ctl;
    const out = await c.askAside(question, { signal: ctl.signal, onText: (a) => put({ a }) });
    if (ctl.signal.aborted && !out.ok && out.stopped) return put({ busy: false, error: "Stopped." });
    put(out.ok ? { a: out.text, busy: false } : { busy: false, error: out.stopped ? "Stopped." : out.error });
  };
  return (
    <div ref={ref} class="ag-look-pop ag-aside" role="dialog" aria-label="Side question" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <div class="ag-look-title">Ask about this chat. The question and its answer are not added to it.</div>
      {held && <div class="muted ag-aside-held">{held}</div>}
      {turns.length > 0 && (
        <div class="ag-aside-turns" aria-live="polite">
          {turns.map((t, i) => (
            <div key={i} class="ag-aside-turn">
              <div class="ag-aside-q">{t.q}</div>
              {t.a && <div class="ag-aside-a"><Markdown text={t.a} caret={t.busy} /></div>}
              {t.busy && !t.a && <div class="muted">Thinking…</div>}
              {t.error && <div class="ag-aside-err" role="alert">{t.error}</div>}
            </div>
          ))}
        </div>
      )}
      <form class="ag-aside-form" onSubmit={(e) => { e.preventDefault(); void ask(); }}>
        <textarea ref={box} class="inp" rows={2} aria-label="Side question" placeholder="A quick question…" value={q}
          onInput={(e) => setQ(e.currentTarget.value)}
          onPaste={(e) => {
            const words = e.clipboardData?.getData("text/plain");
            if (words) pasteCheck.check(words);
          }}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); void ask(); } }} />
        {busy
          ? <button type="button" class="ag-look-reset" onClick={() => stop.current?.abort()}>Stop</button>
          : <button type="submit" class="ag-look-reset" disabled={!q.trim()}>Ask</button>}
      </form>
      {pasteCheck.line}
    </div>
  );
}
