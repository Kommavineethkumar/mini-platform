// Labs: Say what you want done and What went wrong: what the two panels share. The panel's place in its pane, the box a command is
// shown in, and the model the person chose.
import { mini } from "@mini/sdk";
import { Button, Icon, IconButton } from "@mini/kit";
import { type Model as SharedModel, type ModelHost, NoModel as SharedNoModel, useAsk as useSharedAsk, useModel as useSharedModel } from "@mini/kit/src/askModelParts";
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { riskOf } from "../copilot";
import type { Rect } from "../layout";
import { copyToClipboard, type LiveSession } from "../live";
import { maskedText } from "../secretCover";
import type { Snippet } from "../profiles";
import type { OsKind } from "../settings";
import { ASK_KEY, ASK_KINDS, type Place } from "./ask";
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
  try { mini.ui.openView({ app: "core", view: "settings", params: { section: "models" } } as never); } catch { mini.ui.toast("Open Settings, then Models"); }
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

const host: ModelHost = {
  app: "Terminal", catalog: () => mini.model.catalog(), complete: (req, opts) => mini.model.complete(req, opts),
  load: () => mini.kv.get<unknown>(ASK_KEY), save: (v) => mini.kv.set(ASK_KEY, v), openModels,
};
/** The model the person chose, and one question at a time to it (ui/kit/src/askModelParts.tsx). */
export type Model = SharedModel<(typeof ASK_KINDS)[number]>;
export const useModel = (): Model => useSharedModel(host, ASK_KINDS);
export const useAsk = () => useSharedAsk(host);
export const NoModel = ({ model, does }: { model: Model; does: string }) => <SharedNoModel model={model} host={host} does={does} rest="Everything else on this panel works."
  // The keyboard stays in the panel, on its field or its heading.
  onAgain={(button) => button.closest(".say-in")?.querySelector<HTMLElement>(".say-field input, .say-head h2")?.focus({ preventScroll: true })} />;
export { Consent } from "@mini/kit/src/askModelParts";
