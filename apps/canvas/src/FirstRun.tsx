// The empty board's starting point (docs/dev/SIMPLE_FIRST.md, rule 7): one clear first step (add a sticky note and type
// into it), a small row of starter layouts to drop onto the board (starters.ts), and a quiet line of the keys that pick
// the tools most people start with. Only the card itself takes the pointer: the board around it draws as usual. It
// fades out (rather than vanishing) once the board has something on it. The keys are read from the toolbar's own table
// (kinds.ts) and the command menu's shortcut, so the card never names a key that does nothing. The same layout cards
// and all the others are in "Start from a layout…" (LayoutGallery.tsx), here, in More and in the command menu.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Kbd } from "@mini/kit";
import { hintText } from "./CommandMenu";
import type { ToolEntry } from "./kinds";
import { letterKey } from "./letterKey";
import { isTyping } from "./navigation";
import { LayoutPicture } from "./LayoutPicture";
import { FIRST_STARTERS, starterById, starterDrawing, STARTERS, type StarterId } from "./starters";
import { TIMELINE_BLURB } from "./TimelinePanels";

/** The tools the card names, in order: the ones a first board is usually made of. */
const FIRST_TOOLS: readonly ToolEntry["value"][] = ["sticky", "rect", "text"];
/** How long the card stays to fade out once the board has content (the kit's exit duration, --dur-exit). */
export const FIRST_RUN_EXIT_MS = 100;

export interface KeyHint { key: string; label: string }

/** The key hints the card shows: the starter tools that are on the toolbar with a key, then the command menu. */
export function firstRunKeys(tools: readonly ToolEntry[], menuShortcut: string): KeyHint[] {
  const out: KeyHint[] = [];
  for (const value of FIRST_TOOLS) {
    const t = tools.find((x) => x.value === value);
    if (t?.key) out.push({ key: t.key.toUpperCase(), label: t.label });
  }
  out.push({ key: hintText(menuShortcut), label: "Command menu" });
  return out;
}

/** A small drawing of a timeline, in the button's own ink: it is made for today's dates, so there is no picture of one to show. */
export function StarterSketch(_: { id: "timeline" }) {
  const box = (x: number, y: number, w: number, h: number, k: string, rx = 2) => <rect key={`${x},${y},${k}`} class={`sk-${k}`} x={x} y={y} width={w} height={h} rx={rx} />;
  // The dates along the top, a line at each, and notes that stand on them.
  return (
    <svg class="starter-sketch" viewBox="0 0 82 50" width="82" height="50" aria-hidden="true" focusable="false">
      {box(5, 6, 72, 38, "frame", 3)}{[0, 1, 2, 3].map((i) => box(9 + i * 18, 10, 8, 2.5, "ink", 1))}<path class="sk-rule" d="M5 16h72M23 16v28M41 16v28M59 16v28" />
      {box(8, 20, 12, 9, "note")}{box(26, 31, 12, 9, "note")}{box(44, 20, 30, 9, "note")}
    </svg>
  );
}

/** The few layouts most boards start from: each card is a real button that adds its layout. */
export function StarterCards({ onPick, timeline }: { onPick: (id: StarterId) => void; /** Adds a timeline (Labs, TimelinePanels.tsx); without it there is no card. */ timeline?: (() => void) | undefined }) {
  return (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back.
    <ul class="starter-row" role="list" aria-label="Start from a layout" data-five={timeline ? "" : undefined}>
      {FIRST_STARTERS.flatMap((id) => starterById(id) ?? []).map((s) => (
        <li key={s.id}>
          <button type="button" class="starter-card" data-starter={s.id} title={s.blurb} onClick={() => onPick(s.id)}>
            <span class="starter-thumb"><LayoutPicture drawing={starterDrawing(s.id)} pad={3} /></span>
            <span class="starter-name">{s.label}</span>
          </button>
        </li>
      ))}
      {timeline && <li>
        <button type="button" class="starter-card" data-starter="timeline" title={TIMELINE_BLURB} onClick={timeline}>
          <StarterSketch id="timeline" />
          <span class="starter-name">Timeline</span>
        </button>
      </li>}
    </ul>
  );
}

export interface FirstRunProps {
  show: boolean;
  tools: readonly ToolEntry[];
  menuShortcut: string;
  /** The first step: a sticky note in the middle of the view, ready to type into. */
  onFirstStep: () => void;
  onStarter: (id: StarterId) => void;
  timeline?: (() => void) | undefined;
  /** Opens all the layouts (LayoutGallery.tsx). */
  onMore?: (() => void) | undefined;
  /** The layouts kept here (KeptLayouts.tsx), once there are some. */
  own?: { label: string; open: () => void } | null | undefined;
  /** Bring in a board saved by another tool (bring/useBoardFiles.tsx). */
  onImport?: () => void;
  /** The shapes copied last on this Canvas ("3 shapes"), if any, and what puts them on this board. */
  copied?: string | null;
  onPaste?: () => void;
}

/** How long the paste key has to put something on the board before the card offers a button for it. */
export const PASTE_WAIT_MS = 400;

/**
 * Whether the paste key was pressed and the board is still empty: this window may keep the key from the clipboard, and a
 * button may still read it (or says what is wrong). Forgotten once the card goes.
 */
function usePasteAsked(show: boolean): boolean {
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (!show) { setAsked(false); return; }
    let t: ReturnType<typeof setTimeout> | undefined;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || letterKey(e) !== "v" || isTyping(e.target as HTMLElement | null)) return;
      clearTimeout(t);
      t = setTimeout(() => setAsked(true), PASTE_WAIT_MS);
    };
    window.addEventListener("keydown", onKey);
    return () => { clearTimeout(t); window.removeEventListener("keydown", onKey); };
  }, [show]);
  return asked;
}

/** Shows the card while `show`, and keeps it a moment longer (marked as leaving) so it can fade out. */
export function FirstRunCard({ show, tools, menuShortcut, onFirstStep, onStarter, timeline, onMore, own, onImport, copied = null, onPaste }: FirstRunProps) {
  const [mounted, setMounted] = useState(show);
  const asked = usePasteAsked(show && !!onPaste);
  // Kept as it was while the card fades out.
  const offer = useRef<string | null>(null);
  if (show) offer.current = !onPaste ? null : copied ? `Paste ${copied}` : asked ? "Paste" : null;
  useEffect(() => {
    if (show) { setMounted(true); return; }
    const t = setTimeout(() => setMounted(false), FIRST_RUN_EXIT_MS);
    return () => clearTimeout(t);
  }, [show]);
  if (!show && !mounted) return null;
  const keys = firstRunKeys(tools, menuShortcut);
  return (
    <section class="hint first-run" aria-label="Start your board" data-leaving={show ? undefined : ""} aria-hidden={show ? undefined : "true"} inert={show ? undefined : true}>
      <h2 class="first-run-title">Start your board</h2>
      <p class="first-run-step">Add a note and type, or start from a layout.</p>
      <div class="first-run-go">
        <Button kind="primary" icon="plus" onClick={onFirstStep}>Add a sticky note</Button>
        {offer.current && <Button title={`${offer.current} (${hintText("Mod+V")})`} onClick={onPaste}>{offer.current}</Button>}
      </div>
      <StarterCards onPick={onStarter} timeline={timeline} />
      {(onMore || own || onImport) && <div class="first-run-more">
        {onMore && <Button kind="ghost" size="sm" onClick={onMore}>All {String(STARTERS.length)} layouts…</Button>}
        {own && <Button kind="ghost" size="sm" onClick={own.open}>{own.label}</Button>}
        {onImport && <Button kind="ghost" size="sm" onClick={onImport}>Import a board</Button>}
      </div>}
      <p class="first-run-keys">
        {keys.map((k) => <span key={k.label} class="first-run-key"><Kbd>{k.key}</Kbd> {k.label}</span>)}
      </p>
    </section>
  );
}

/** What a picked tool does, while the board is still empty: the card is out of the way of the first shape, and this stands in its place. */
export function toolHint(tool: ToolEntry["value"], tools: readonly ToolEntry[]): string | null {
  const name = tools.find((t) => t.value === tool)?.label.toLowerCase();
  if (tool === "select" || !name) return null;
  if (tool === "text") return "Click where the text starts.";
  if (tool === "connector") return "Drag to draw a line.";
  if (tool === "pen" || tool === "highlighter") return "Drag to draw.";
  if (tool === "eraser") return "Drag over a drawing to erase it.";
  return `Click to add ${/^[aeiou]/.test(name) ? "an" : "a"} ${name}, or drag to size it.`;
}
