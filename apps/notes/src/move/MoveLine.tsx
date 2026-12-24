// The one line at the foot of the app after a move: what was done, the way to the other note, and Undo, or what is left to finish.
import { useEffect, useRef } from "preact/hooks";
import { Button, IconButton, formatShortcut } from "@mini/kit";
import type { Side } from "./useMovePart";

/** How long it stays, unless it is pointed at, has the keyboard, or has something left to finish. */
const LINE_MS = 14_000;
export interface Line { words: string; open?: Side; undo?: true; again?: () => Promise<void> }

export function MoveLine({ line, busy, here, both, onOpen, onUndo, onClose, toText }: {
  line: Line; busy: boolean; /** The open note. */ here: string | null; /** Undo takes back two notes. */ both: boolean;
  onOpen: (s: Side) => Promise<void>; onUndo: () => Promise<void>; onClose: () => void; toText: () => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (line.again || busy) return;
    const t = setInterval(() => { if (!strip.current?.contains(document.activeElement) && !strip.current?.matches(":hover")) onClose(); }, LINE_MS);
    return () => clearInterval(t);
  }, [line, busy]);
  const { open } = line;
  return (
    <div ref={strip} class="links-notice move-line" data-mini-region="move-notice" data-mini-region-label="Moved words">
      <p>{line.words}</p>
      {line.again && <Button size="sm" busy={busy} onClick={() => void line.again?.()}>Try again</Button>}
      {open && here !== open.id && <Button size="sm" disabled={busy} label={`Open “${open.title}”`} onClick={() => void onOpen(open)}>Open</Button>}
      {line.undo && <Button size="sm" disabled={busy} title={both ? `Undo in both notes (${formatShortcut("Mod+Z")} in the text)` : undefined} onClick={() => void onUndo()}>Undo</Button>}
      <IconButton icon="x" size={14} label="Dismiss" onClick={() => { const inside = strip.current?.contains(document.activeElement); onClose(); if (inside) toText(); }} />
    </div>
  );
}
