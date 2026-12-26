// Speaker notes (Labs, `labsSpeakerNotes`), as the person meets it: `Speaker notes` in the command menu opens a small
// panel that writes notes for the slide in hand (NotesPanel.tsx), `Copy speaker notes` copies the whole talk in slide
// order, and while presenting the notes show to the presenter alone (PresentMode.tsx with PresenterNotes.tsx). While
// the switch is off none of this is offered, nothing is drawn, and presenting is as before; notes already on the board
// are kept as they are.
import { frameHidden } from "@mini/kit";
import type { VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { commands, type CommandContext } from "./commands";
import { textOf, type DocOp, type ShapeId } from "./model";
import { copyText } from "./navigation";
import { NotesPanel } from "./NotesPanel";
import { slideOrder } from "./slides";
import type { Layout } from "./spatial";
import { deckNotes, deckWords, notesFrame, notesOf, notesScript, setNotesOps } from "./speakerNotes";

export interface SpeakerNotesHost {
  /** The Labs switch. */
  on: boolean;
  ready: boolean;
  readOnly: boolean;
  selection: readonly ShapeId[];
  layout: () => Layout;
  frameName: (id: ShapeId) => string;
  canvas: () => HTMLCanvasElement | null;
  commit: (ops: DocOp[]) => boolean;
  /** Where a clipboard write may still land when it settles; null when there is no board. */
  copyTarget: () => (() => boolean) | null;
  say: (text: string, ok: boolean) => void;
}

export interface SpeakerNotes {
  /** The panel, while it is open: the owner leaves it out while presenting. */
  panel: VNode | null;
  /** A frame's notes for the presenter; absent while the switch is off. */
  notesFor: ((id: ShapeId) => string) | undefined;
}

export function useSpeakerNotes(host: SpeakerNotesHost): SpeakerNotes {
  const live = useRef(host);
  live.current = host;
  // Open, and how many times it was asked for since (the field takes the focus each time).
  const [open, setOpen] = useState<{ ask: number } | null>(null);
  const focusAfterClose = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (open) return;
    const restore = focusAfterClose.current;
    focusAfterClose.current = null;
    restore?.();
  }, [open]);
  const close = (source: HTMLElement | null) => {
    const h = live.current, target = h.canvas(), doc = source?.ownerDocument, sameBoard = h.copyTarget();
    // The focused control is about to leave. Only its deliberate close may return focus to the same readable board.
    focusAfterClose.current = source && target && doc && doc === target.ownerDocument &&
      doc.activeElement === source && doc.hasFocus() && !frameHidden(doc) && sameBoard?.() ? () => {
        if (!source.isConnected && doc.activeElement === doc.body && doc.hasFocus() && !frameHidden(doc) &&
            sameBoard() && live.current.canvas() === target && target.isConnected && !target.hidden) {
          target.focus({ preventScroll: true });
        }
      } : null;
    setOpen(null);
  };
  const name = (id: ShapeId): string => textOf(live.current.layout().doc.get(id))?.trim() || live.current.frameName(id);
  const slides = (): ShapeId[] => { const l = live.current.layout(); return slideOrder(l.doc, l.tree); };
  const seq = useRef(0);
  const copy = () => {
    const h = live.current, target = h.copyTarget();
    if (!h.ready || !target?.()) return;
    const attempt = ++seq.current, current = () => attempt === seq.current && target();
    const text = notesScript(h.layout().doc, slides(), name);
    if (!text) { h.say("Nothing to copy: no slide has speaker notes yet.", false); return; }
    void copyText(text, current).then((ok) => {
      if (current()) h.say(ok ? "Copied the speaker notes, slide by slide." : "Could not copy the notes here: the clipboard was refused.", ok);
    });
  };
  const act = useRef({ copy, open: () => setOpen((was) => ({ ask: (was?.ask ?? -1) + 1 })) });
  act.current = { copy, open: () => setOpen((was) => ({ ask: (was?.ask ?? -1) + 1 })) };

  const { on } = host;
  useEffect(() => {
    if (!on) { setOpen(null); return; }
    const idle = (c: CommandContext) => live.current.ready && !c.presenting;
    const undo = [
      commands.register({ id: "notes.open", label: "Speaker notes", keywords: ["speaker notes", "presenter notes", "notes", "script", "talk", "slides", "present"], enabled: idle, run: () => { requestAnimationFrame(() => act.current.open()); } }),
      commands.register({ id: "notes.copy", label: "Copy speaker notes", keywords: ["speaker notes", "script", "talk", "slides", "clipboard", "export"], enabled: idle, run: () => act.current.copy() }),
    ];
    return () => { seq.current++; for (const u of undo) u(); };
  }, [on]);

  if (!on) return { panel: null, notesFor: undefined };
  const l = host.layout(), frame = notesFrame(l.doc, host.selection);
  const written = deckNotes(l.doc, slideOrder(l.doc, l.tree));
  const panel = open ? (
    <NotesPanel
      frame={frame} frameName={frame ? name(frame) : ""} notes={notesOf(l.doc, frame)} deck={deckWords(written)} copyable={written.withNotes > 0}
      readOnly={host.readOnly} ask={open.ask} onCopy={copy} onClose={close}
      onSave={(id, text) => { const h = live.current; if (!h.readOnly) { const ops = setNotesOps(h.layout().doc, id as ShapeId, text); if (ops.length) h.commit(ops); } }}
    />
  ) : null;
  return { panel, notesFor: (id) => notesOf(live.current.layout().doc, id) };
}
