// Side chat: a panel off the top bar for a question about the open chat. The answer shows here only; the thread, its
// context and its runs are not touched (core/side-chat.ts). Closing the panel stops a question in flight and drops it.
import { useEffect, useRef, useState } from "preact/hooks";
import type { SideAnswer } from "../core/side-chat";
import { Markdown } from "./markdown";

export interface SideAsker {
  askAside(question: string, o?: { signal?: AbortSignal; onText?: (text: string) => void }): Promise<SideAnswer>;
  /** Customs (labs): what a side question here does not read because it is kept in another Room; undefined with the lab off. */
  asideHeld?(): string | undefined;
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
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); void ask(); } }} />
        {busy
          ? <button type="button" class="ag-look-reset" onClick={() => stop.current?.abort()}>Stop</button>
          : <button type="submit" class="ag-look-reset" disabled={!q.trim()}>Ask</button>}
      </form>
    </div>
  );
}
