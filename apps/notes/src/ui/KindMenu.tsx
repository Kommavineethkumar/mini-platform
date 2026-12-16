// The open note's kind in the editor toolbar, and the "Change kind" menu it opens (kinds.ts for the names and icons).
// Only a kind other than a plain note is named in the bar; a plain note's kind is changed from the editor's More menu
// (EditorMenus.tsx), which opens the same `KindPicker`.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, MenuItem, Popover } from "@mini/kit";
import { NOTE_KINDS, kindOf, type NoteKind, type NoteView } from "../core";
import { KIND_ICON, KIND_LABEL } from "../kinds";
import { focusMore } from "./EditorMenus";

export const CHANGE_KIND = "Change kind";

/** The "Change kind" menu at `at`. Picking the kind the note already has only closes it. */
export function KindPicker({ at, current, onChange, onClose }: { at: { x: number; y: number }; current: NoteKind; onChange: (kind: NoteKind) => void; onClose: () => void }) {
  return (
    <Popover x={at.x} y={at.y} width={200} label={CHANGE_KIND} onClose={onClose}>
      {NOTE_KINDS.map((k) => (
        <MenuItem key={k} icon={KIND_ICON[k]} check={k === current} onClick={() => { onClose(); if (k !== current) onChange(k); }}>{KIND_LABEL[k]}</MenuItem>
      ))}
    </Popover>
  );
}

/** `onChange` saves the kind (App.tsx `changeKind`). `fixed`: why the kind cannot be changed here (a view-only role), if it cannot. */
export function KindMenu({ current, disabled, fixed, onChange }: { current: NoteView | undefined; disabled: boolean; fixed?: string; onChange: (kind: NoteKind) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  // Picking "Note" here takes this button away: the keyboard goes on to More rather than being dropped on the page.
  const pickedNote = useRef(false);
  const kind = current ? kindOf(current) : null;
  useEffect(() => {
    if (kind !== "note" || !pickedNote.current) return;
    pickedNote.current = false;
    const at = document.activeElement;
    if (!at || at === document.body || !at.isConnected) focusMore();
  }, [kind]);
  if (!current || !kind) return null;
  // A plain note has no kind to name here: its "Change kind…" is a row in the More menu.
  if (kind === "note") return null;
  const toggle = (e: MouseEvent) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt(at ? null : { x: b.left, y: b.bottom + 4 }); };
  const off = disabled || !!fixed;
  return (
    <>
      <Button size="sm" kind="ghost" class="kind-toggle" icon={KIND_ICON[kind]} label={`${KIND_LABEL[kind]}. ${CHANGE_KIND}`} title={fixed ?? CHANGE_KIND} haspopup="menu" expanded={!!at} onClick={toggle} disabled={off}>
        <span class="kind-label">{KIND_LABEL[kind]}</span>
      </Button>
      {at && !off && <KindPicker at={at} current={kind} onChange={(k) => { pickedNote.current = k === "note"; onChange(k); }} onClose={() => setAt(null)} />}
    </>
  );
}
