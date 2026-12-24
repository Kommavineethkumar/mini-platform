// Side chat: a panel off the top bar for a question about the open chat. The answer shows here only; the thread, its
// context and its runs are not touched (core/side-chat.ts). Closing the panel stops a question in flight and drops it.
import { useFocusScope } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { PasteCrossing } from "../core/customs-paste";
import type { SideAnswer } from "../core/side-chat";
import { useCustomsPaste } from "./CustomsPaste";
import { keptWords } from "./keptWords";
import { messageBox } from "./keyFocus";
import { Markdown } from "./markdown";
import { answerSaid } from "./runSaid";

export interface SideAsker {
  askAside(question: string, o?: { signal?: AbortSignal; onText?: (text: string) => void }): Promise<SideAnswer>;
  /** Customs (labs): what a side question here does not read because it is kept in another Room; undefined with the lab off. */
  asideHeld?(): string | undefined;
  /**
   * Customs (labs), round seventy-six: does a paste into the question box carry words the wall keeps in another Room? The
   * same check as the message box's (controller `customsPaste`); it reads only and the model never sees it.
   */
  customsPaste?(paste: string): Promise<PasteCrossing | undefined>;
  /** `customsLab`: whether the Customs lab is on (the shell told this window a Room or the hallway). `conv`: the open chat. */
  state?: { customsLab?: boolean; conv?: { id: string } };
}
interface Turn { id: number; q: string; a: string; error?: string; busy?: boolean }

/** Questions typed and not asked when the panel closed, by chat. */
const unaskedQuestions = keptWords<string>();

export function SideChat({ c, onClose }: { c: SideAsker; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  // Tab goes round in it: past its end it left the pane, with the panel still open and Escape no longer heard.
  useFocusScope(ref, { trap: true, autofocus: false, restore: false });
  const box = useRef<HTMLTextAreaElement>(null);
  const stop = useRef<AbortController | null>(null);
  const nextTurn = useRef(0);
  const chatId = c.state?.conv?.id ?? "";
  const [q, setQ] = useState(() => unaskedQuestions.get(c, chatId) ?? "");
  /** Every change to the box: what is in it is there again when the panel is closed and opened, until it is asked or cleared. */
  const write = (value: string) => { setQ(value); unaskedQuestions.set(c, chatId, value.trim() ? value : undefined); };
  const [composing, paintComposition] = useState(false);
  const composingNow = useRef(false);
  const setComposition = (active: boolean) => { composingNow.current = active; paintComposition(active); };
  const [turns, setTurns] = useState<Turn[]>([]);
  const busy = turns.some((t) => t.busy);
  // Read on each render, so a turn that arrives while the panel is open is counted too.
  const held = c.asideHeld?.();
  // Customs (labs), round seventy-six: a side question goes to the model with whatever is pasted into it, so a paste that
  // carries another Room's words says so under the box, as the message box does. Nothing is blocked or sent for it.
  const pasteOn = !!c.state?.customsLab && typeof c.customsPaste === "function";
  const pasteCheck = useCustomsPaste(pasteOn, "aside", q, (w) => c.customsPaste?.(w) ?? Promise.resolve(undefined), (next) => {
    write(next);
    if (box.current) {
      box.current.value = next;
      box.current.focus();
    }
  }, "aside");
  // What had the keyboard before: Escape gives it back.
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    opener.current = document.activeElement;
    const el = box.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
    return () => {
      const pending = stop.current;
      stop.current = null;
      pending?.abort();
    };
  }, []);
  useEffect(() => {
    const out = (e: Event) => {
      const t = e.target as Element | null;
      if (ref.current?.contains(t) || t?.closest?.('[aria-label="Side question"]')) return;
      // Consulting this chat should not discard an unsent question, including a follow-up during an answer.
      if (composingNow.current || box.current?.value.trim()) {
        const main = ref.current?.closest('[data-mini-region="main"]');
        const thread = t?.closest?.('[data-mini-region="thread"]');
        if (main && thread?.closest('[data-mini-region="main"]') === main) return;
      }
      onClose();
    };
    document.addEventListener("pointerdown", out, true);
    return () => document.removeEventListener("pointerdown", out, true);
  }, [onClose]);
  const ask = async () => {
    const input = box.current;
    const question = input?.value.trim();
    if (!input || !question || busy || stop.current || composingNow.current) return;
    const ctl = new AbortController();
    stop.current = ctl;
    const id = nextTurn.current++;
    const put = (patch: Partial<Turn>) => {
      if (stop.current === ctl) setTurns((all) => all.map((t) => (t.id === id ? { ...t, ...patch } : t)));
    };
    setTurns((all) => [...all, { id, q: question, a: "", busy: true }]);
    input.value = "";
    write("");
    pasteCheck.clear();
    try {
      const out = await c.askAside(question, { signal: ctl.signal, onText: (a) => put({ a }) });
      put(out.ok ? { a: out.text, busy: false } : { busy: false, error: out.stopped ? "Stopped." : out.error });
    } catch {
      put({ busy: false, error: ctl.signal.aborted ? "Stopped." : "Could not answer this question." });
    } finally {
      if (stop.current === ctl) stop.current = null;
    }
  };
  const editQuestion = (turn: Turn) => {
    const input = box.current;
    // The DOM value and composition ref are current even if the rendered button has not updated.
    if (!input || !turn.error || input.value !== "" || stop.current || composingNow.current) return;
    input.value = turn.q;
    write(turn.q);
    pasteCheck.clear();
    input.focus();
  };
  const latest = turns[turns.length - 1];
  return (
    <div ref={ref} class="ag-look-pop ag-aside" role="dialog" aria-label="Side question" onKeyDown={(e) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      // Let the input method cancel its candidate; only a separate Escape dismisses the draft.
      if (e.isComposing || e.keyCode === 229 || composingNow.current || e.repeat) return;
      onClose();
      const back = opener.current;
      if (back instanceof HTMLElement && back !== document.body && back.isConnected) back.focus({ preventScroll: true });
      else messageBox()?.focus({ preventScroll: true });
    }}>
      <div class="ag-look-title">Ask about this chat. The question and its answer are not added to it.</div>
      {held && <div class="muted ag-aside-held">{held}</div>}
      {/* The answer streams in: only that it started and that it is there is said. A failure is its own alert. */}
      <div class="visually-hidden" role="status">{latest?.busy ? "Thinking…" : latest?.a && !latest.error ? answerSaid(latest.a, "The agent") : ""}</div>
      {turns.length > 0 && (
        <div class="ag-aside-turns">
          {turns.map((t) => (
            <div key={t.id} class="ag-aside-turn">
              <div class="ag-aside-q">{t.q}</div>
              {t.a && <div class="ag-aside-a"><Markdown text={t.a} caret={t.busy} /></div>}
              {t.busy && !t.a && <div class="muted">Thinking…</div>}
              {t.error && <>
                <div class="ag-aside-err" role="alert">{t.error}</div>
                <button type="button" class="ag-look-reset" disabled={busy || composing || q !== ""}
                  onClick={() => editQuestion(t)}>Edit question in draft</button>
              </>}
            </div>
          ))}
        </div>
      )}
      <form class="ag-aside-form" onSubmit={(e) => { e.preventDefault(); void ask(); }}>
        <textarea ref={box} class="inp" rows={2} aria-label="Side question" placeholder="A quick question…" value={q}
          onInput={(e) => write(e.currentTarget.value)}
          onCompositionStart={() => setComposition(true)}
          onCompositionEnd={(e) => { setComposition(false); write(e.currentTarget.value); }}
          onPaste={(e) => {
            const words = e.clipboardData?.getData("text/plain");
            if (words) pasteCheck.check(words, e.currentTarget);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.isComposing || e.keyCode === 229 || composingNow.current) return;
            e.preventDefault();
            if (!e.repeat) void ask();
          }} />
        {busy
          ? <button type="button" class="ag-look-reset" onClick={() => stop.current?.abort()}>Stop</button>
          : <button type="submit" class="ag-look-reset" disabled={composing || !q.trim()}>Ask</button>}
      </form>
      {pasteCheck.line}
    </div>
  );
}
