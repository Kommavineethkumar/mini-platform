// The empty board's starting point (docs/dev/SIMPLE_FIRST.md, rule 7): one clear first step (add a sticky note and type
// into it), a small row of starter layouts to drop onto the board (starters.ts), and a quiet line of the keys that pick
// the tools most people start with. Only the card itself takes the pointer: the board around it draws as usual. It
// fades out (rather than vanishing) once the board has something on it. The keys are read from the toolbar's own table
// (kinds.ts) and the command menu's shortcut, so the card never names a key that does nothing. The same layout cards
// are offered later by "Start from a layout…" (More and the command menu), in a dialog.
import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Kbd } from "@mini/kit";
import { hintText } from "./CommandMenu";
import type { ToolEntry } from "./kinds";
import { isTyping } from "./navigation";
import { STARTERS, type StarterId } from "./starters";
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

/** A small greyscale sketch of a layout: boxes in the button's own ink, so the person's content keeps the colour. */
function StarterSketch({ id }: { id: StarterId | "timeline" }) {
  const box = (x: number, y: number, w: number, h: number, k: string, rx = 2) => <rect key={`${x},${y},${k}`} class={`sk-${k}`} x={x} y={y} width={w} height={h} rx={rx} />;
  let body: JSX.Element[];
  if (id === "brainstorm") {
    body = [box(8, 6, 30, 4, "ink", 1), ...[0, 1, 2, 3, 4, 5].map((i) => box(8 + (i % 3) * 22, 14 + Math.floor(i / 3) * 18, 18, 15, "note"))];
  } else if (id === "retro") {
    body = [0, 1, 2].flatMap((i) => [box(6 + i * 25, 6, 22, 38, "frame", 3), box(10 + i * 25, 12, 14, 11, "note"), box(10 + i * 25, 26, 14, 11, "note")]);
  } else if (id === "flow") {
    body = [
      box(4, 21, 14, 8, "line", 4), box(26, 19, 14, 12, "line"), <path key="d" class="sk-line" d="M55 17l8 8-8 8-8-8z" />, box(70, 21, 8, 8, "line", 4),
      <path key="a" class="sk-arrow" d="M18 25h8M40 25h7M63 25h7" />,
    ];
  } else if (id === "timeline") {
    // The dates along the top, a line at each, and notes that stand on them.
    body = [box(5, 6, 72, 38, "frame", 3), ...[0, 1, 2, 3].map((i) => box(9 + i * 18, 10, 8, 2.5, "ink", 1)), <path key="t" class="sk-rule" d="M5 16h72M23 16v28M41 16v28M59 16v28" />,
      box(8, 20, 12, 9, "note"), box(26, 31, 12, 9, "note"), box(44, 20, 30, 9, "note")];
  } else {
    body = [...[0, 1, 2, 3].map((i) => box(10 + i * 17, 5, 12, 3, "ink", 1)), ...[0, 1, 2].flatMap((l) => [box(5, 11 + l * 13, 72, 11, "frame", 2), ...[0, 1, 2, 3].map((i) => box(10 + i * 17, 13 + l * 13, 12, 7, "note", 1))])];
  }
  return <svg class="starter-sketch" viewBox="0 0 82 50" width="82" height="50" aria-hidden="true" focusable="false">{body}</svg>;
}

/** The row of layout cards: each one is a real button that adds its layout. */
export function StarterCards({ onPick, timeline }: { onPick: (id: StarterId) => void; /** Adds a timeline (Labs, TimelinePanels.tsx); without it there is no card. */ timeline?: (() => void) | undefined }) {
  return (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back.
    <ul class="starter-row" role="list" aria-label="Start from a layout" data-five={timeline ? "" : undefined}>
      {STARTERS.map((s) => (
        <li key={s.id}>
          <button type="button" class="starter-card" data-starter={s.id} title={s.blurb} onClick={() => onPick(s.id)}>
            <StarterSketch id={s.id} />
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
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "v" || isTyping(e.target as HTMLElement | null)) return;
      clearTimeout(t);
      t = setTimeout(() => setAsked(true), PASTE_WAIT_MS);
    };
    window.addEventListener("keydown", onKey);
    return () => { clearTimeout(t); window.removeEventListener("keydown", onKey); };
  }, [show]);
  return asked;
}

/** Shows the card while `show`, and keeps it a moment longer (marked as leaving) so it can fade out. */
export function FirstRunCard({ show, tools, menuShortcut, onFirstStep, onStarter, timeline, own, onImport, copied = null, onPaste }: FirstRunProps) {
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
      {(own || onImport) && <div class="first-run-more">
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

/** "Start from a layout…": the same cards in a dialog, for a board that already has something on it. */
export function StarterDialog({ onPick, timeline, own, onClose }: { /** The layouts kept here, under the built-in ones (KeptLayouts.tsx). */ own?: JSX.Element | undefined; onPick: (id: StarterId) => void; timeline?: (() => void) | undefined; onClose: () => void }) {
  return (
    <Dialog title="Start from a layout" sub="Added in the middle of the view, clear of what is there." width={timeline ? 500 : 440} onClose={onClose} canEscape={() => !document.activeElement?.matches(".layout-rename")} class="canvas-starters">
      <StarterCards onPick={(id) => { onClose(); onPick(id); }} timeline={timeline && (() => { onClose(); timeline(); })} />
      {own}
    </Dialog>
  );
}
