// Labs: Say what you want done and What went wrong: what the two panels share. The panel's place in its pane, the box a command is
// shown in, and the model the person chose.
import { mini } from "@mini/sdk";
import { Button, Icon, IconButton, Select } from "@mini/kit";
import type { ComponentChildren, JSX } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { riskOf } from "../copilot";
import type { Rect } from "../layout";
import { copyToClipboard, type LiveSession } from "../live";
import { maskedText } from "../secretCover";
import type { Snippet } from "../profiles";
import type { OsKind } from "../settings";
import { ASK_KEY, askFailed, chooseModel, modelKey, readAgreed, wholeText, type Agreed, type Choice, type Place, type Request, type TextModel } from "./ask";
import type { ShellFamily } from "./find";
import { spotFor, type Spot } from "./place";

/** What a panel needs from the pane it belongs to. */
export interface Pane {
  session: LiveSession;
  /** Where it is on the screen, as fractions of it; null while it is not in sight (another tab, a list over it). */
  rect: Rect | null;
  /** It has the keyboard. */
  front: boolean;
  os: OsKind;
  shell: ShellFamily;
  place(): Place;
  /** Why nothing can be put at the prompt now, or null. */
  busy(): string | null;
  /** Put one line at the prompt, never with Enter. Says why when it did not. */
  put(line: string): string | null;
  history(): string[];
  snippets: readonly Snippet[];
  onClose(): void;
}

export const openModels = () => {
  try { mini.ui.openView({ app: "core", view: "settings", params: { section: "models" } } as never); } catch { mini.ui.toast("Open Settings › Agent › Models"); }
};

// ------------------------------------------------------------------ the frame

/** The panel, at the prompt of its pane. While the pane is not in sight it is kept, unseen: what was typed or answered is not lost. */
export function Frame(p: { pane: Pane; label: string; near: boolean; onKeyDown(e: KeyboardEvent): void; children: ComponentChildren }) {
  const { pane } = p, { rect, session } = pane;
  const at = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState<Spot>({ side: "below", at: 0, max: 0 });
  const size = rect ? `${rect.x}/${rect.y}/${rect.w}/${rect.h}` : "";
  useLayoutEffect(() => {
    const el = at.current;
    if (!el || !size) return;
    const look = () => {
      const pane = el.getBoundingClientRect(), screen = session.el.querySelector(".xterm-screen")?.getBoundingClientRect(), b = session.term.buffer.active;
      if (!pane.height) return;
      const cell = screen && session.term.rows ? screen.height / session.term.rows : 0, top = (screen ? screen.top - pane.top : 0) + (b.baseY + b.cursorY - b.viewportY) * cell;
      const next = spotFor(pane.height, { top, bottom: top + cell }, p.near, pane.width);
      setSpot((s) => (s.side === next.side && s.at === next.at && s.max === next.max ? s : next));
    };
    look();
    // Opened while a command ends, its prompt may still be on the way.
    const moved = session.term.onCursorMove(look), settled = setTimeout(() => moved.dispose(), 400);
    const still = () => { clearTimeout(settled); moved.dispose(); };
    if (typeof ResizeObserver === "undefined") return still;
    // Only the pane's own size moves it; output that goes on below does not make it jump.
    const seen = new ResizeObserver(look);
    seen.observe(el);
    return () => { still(); seen.disconnect(); };
  }, [session, size, p.near]);
  // A press ends here: the screen behind gives the keyboard to the terminal on any press.
  useLayoutEffect(() => {
    const stop = (e: Event) => e.stopPropagation(), el = at.current;
    el?.addEventListener("click", stop);
    return () => el?.removeEventListener("click", stop);
  }, []);
  const r = rect ?? { x: 0, y: 0, w: 0, h: 0 };
  return (
    <div ref={at} class="say-place" hidden={!rect} style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` }}>
      <section class="say" role="dialog" aria-label={p.label} data-side={spot.side} data-mini-region="say-it" data-mini-region-label={p.label} onKeyDown={p.onKeyDown}
        style={{ [spot.side === "above" ? "bottom" : "top"]: `${spot.at}px`, maxHeight: spot.max ? `${spot.max}px` : undefined }}>
        {p.children}
      </section>
    </div>
  );
}

// ------------------------------------------------------------------ a command

/** One command, its warning, and the ways to take it along. It never runs anything. */
export function Command(p: { pane: Pane; line: string; main?: boolean; onNote(note: string): void; children?: ComponentChildren; extra?: ComponentChildren }): JSX.Element {
  const { pane, line } = p, risk = riskOf(line, pane.os), shown = pane.session.covering ? maskedText(line) : line;
  const copy = async () => { if (await copyToClipboard(line)) mini.ui.toast("Copied"); else mini.ui.toastError("Could not copy"); };
  return (
    <div class="say-cmd" data-main={p.main ? "" : undefined}>
      <code tabIndex={-1}>{shown}</code>
      {risk && <Warning text={risk.why} danger={risk.level === "danger"} />}
      {p.children}
      <div class="say-row">
        <Button size="sm" kind={p.main ? "primary" : undefined} title="It does not run until you press Enter" label={p.main ? undefined : `Put at the prompt: ${shown}`} onClick={() => { const why = pane.put(line); if (why) p.onNote(why); }}>Put at the prompt</Button>
        <IconButton icon="copy" label={p.main ? "Copy the command" : `Copy ${shown}`} onClick={() => void copy()} />
        {p.extra}
      </div>
    </div>
  );
}

export function Warning({ text, danger }: { text: string; danger: boolean }) {
  return <p class="say-warn" data-danger={danger ? "" : undefined}><Icon name={danger ? "danger" : "warn"} size={14} /><span><b>{danger ? "Check this one." : "Take care."}</b> {text}</span></p>;
}

/** What the person should know about this pane before they press, one line at most. */
export function PaneNote({ pane, note }: { pane: Pane; note: string | null }) {
  const busy = pane.busy(), remote = pane.place().remote;
  const text = note ?? (busy ? `${busy} You can still copy the command.` : remote ? "This pane is connected to another computer. Check that the command fits that one." : null);
  const at = useRef<HTMLParagraphElement>(null);
  // Why a press did nothing is brought into sight.
  useEffect(() => { if (note) at.current?.scrollIntoView?.({ block: "nearest" }); }, [note]);
  return <p ref={at} class="say-note" role="status" hidden={!text}>{text}</p>;
}

// ------------------------------------------------------------------ the model

export type ModelNow = Choice | { kind: "loading" } | { kind: "error"; why: string };

export interface Model {
  now: ModelNow;
  agreed: Agreed;
  /** Remember what was said yes to. */
  agree(what: "say" | "explain", model?: TextModel): void;
  pick(model: TextModel): void;
  again(): void;
}

export function useModel(): Model {
  const [now, setNow] = useState<ModelNow>({ kind: "loading" });
  const [agreed, setAgreed] = useState<Agreed>({ say: false, explain: false });
  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    void Promise.all([mini.model.catalog(), mini.kv.get<unknown>(ASK_KEY).catch(() => undefined)]).then(
      ([catalog, kept]) => { if (!live) return; const a = readAgreed(kept); setAgreed(a); setNow(chooseModel(catalog, a.model)); },
      (e: unknown) => { if (live) setNow({ kind: "error", why: askFailed(e, "Your model") }); },
    );
    return () => { live = false; };
  }, [round]);
  return {
    now, agreed,
    agree: (what, model) => {
      const next: Agreed = { ...agreed, [what]: true, ...(model ? { model: modelKey(model) } : {}) };
      setAgreed(next);
      if (model) setNow({ kind: "ready", model, others: [] });
      // Not kept (no storage): it is asked again the next time.
      void mini.kv.set(ASK_KEY, next).catch(() => {});
    },
    pick: (model) => setNow((n) => (n.kind === "ready" ? { ...n, model } : n)),
    again: () => { setNow({ kind: "loading" }); setRound((n) => n + 1); },
  };
}

/** What stands in the model's place when none can answer, or null when one can. The rest of the panel works without it. */
export function NoModel({ model, does }: { model: Model; does: string }) {
  const { now } = model;
  if (now.kind === "ready" || now.kind === "loading") return null;
  const words = now.kind === "none" ? `Choose a model in Settings › Agent › Models, and it can ${does}.`
    : now.kind === "agents" ? `Your models are coding agents, which can run commands by themselves, so Terminal does not ask them. Add another one in Settings › Agent › Models, and it can ${does}.`
    : now.kind === "old" ? "Asking a model from here needs a newer Mini. Everything else on this panel works." : now.why;
  return (
    <div class="say-none">
      <p>{words}</p>
      {now.kind === "error" ? <Button size="sm" onClick={(e: MouseEvent) => {
        // The button goes while it looks: the keyboard stays in the panel, on its field or its heading.
        (e.currentTarget as HTMLElement | null)?.closest(".say-in")?.querySelector<HTMLElement>(".say-field input, .say-head h2")?.focus({ preventScroll: true });
        model.again();
      }}>Try again</Button> : now.kind !== "old" && <Button size="sm" onClick={openModels}>Open Models</Button>}
    </div>
  );
}

/** The one question before something is sent for the first time: what goes, to whom, and what does not. */
export function Consent(p: { model: Model; ready: Extract<Choice, { kind: "ready" }>; children: ComponentChildren; onYes(): void; onNo(): void }) {
  const { model, others } = p.ready;
  const yes = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { yes.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true }); }, []);
  return (
    <div class="say-ask" role="group" aria-label="Before the first time">
      <h3>Before the first time</h3>
      {p.children}
      {others.length > 1 && <Select ariaLabel="Model" value={modelKey(model)} options={others.map((m) => ({ value: modelKey(m), label: m.name }))} onChange={(k) => { const m = others.find((x) => modelKey(x) === k); if (m) p.model.pick(m); }} />}
      <div class="say-row" ref={yes}>
        <Button size="sm" kind="primary" onClick={p.onYes}>{`Send to ${model.name}`}</Button>
        <Button size="sm" onClick={p.onNo}>Not now</Button>
      </div>
    </div>
  );
}

/** One question at a time to the model. Cancel, a new question and closing the panel drop the request, and the host stops the answer. */
export function useAsk(): { ask(model: TextModel, r: Request, maxTokens: number): Promise<string | null>; cancel(): void } {
  const now = useRef<AbortController | null>(null);
  const cancel = useCallback(() => { now.current?.abort(); now.current = null; }, []);
  useEffect(() => cancel, [cancel]);
  const ask = useCallback(async (model: TextModel, r: Request, maxTokens: number) => {
    cancel();
    const mine = new AbortController();
    now.current = mine;
    try {
      const text = await wholeText(mini.model.complete({ provider: model.provider, model: model.id, tools: [], textOnly: true, maxTokens, system: r.system, messages: [{ role: "user", content: r.content }] }, { signal: mine.signal }));
      return now.current === mine ? text : null;
    } catch (e) {
      if (now.current !== mine) return null; // cancelled, or the panel is gone
      throw e;
    } finally { if (now.current === mine) now.current = null; }
  }, [cancel]);
  return { ask, cancel };
}
