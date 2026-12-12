// The open note's kind in the editor toolbar, and the "Change kind" menu it opens (kinds.ts for the names and icons).
// A plain note shows only the icon button; any other kind is named beside its icon.
import { useState } from "preact/hooks";
import { Button, IconButton, MenuItem, Popover } from "@mini/kit";
import { NOTE_KINDS, kindOf, type NoteKind, type NoteView } from "../core";
import { KIND_ICON, KIND_LABEL } from "../kinds";

export const CHANGE_KIND = "Change kind";

/** `onChange` saves the kind (App.tsx `changeKind`). `fixed`: why the kind cannot be changed here (a view-only role), if it cannot. */
export function KindMenu({ current, disabled, fixed, onChange }: { current: NoteView | undefined; disabled: boolean; fixed?: string; onChange: (kind: NoteKind) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  if (!current) return null;
  const kind = kindOf(current);
  // A plain note in a place where kinds cannot be changed has nothing to show and nothing to offer.
  if (fixed && kind === "note") return null;
  const toggle = (e: MouseEvent) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt(at ? null : { x: b.left, y: b.bottom + 4 }); };
  const off = disabled || !!fixed;
  return (
    <>
      {kind === "note"
        ? <IconButton icon={KIND_ICON.note} label={CHANGE_KIND} haspopup="menu" expanded={!!at} onClick={toggle} disabled={off} />
        : <Button size="sm" kind="ghost" class="kind-toggle" icon={KIND_ICON[kind]} label={`${KIND_LABEL[kind]}. ${CHANGE_KIND}`} title={fixed ?? CHANGE_KIND} haspopup="menu" expanded={!!at} onClick={toggle} disabled={off}>
            <span class="kind-label">{KIND_LABEL[kind]}</span>
          </Button>}
      {at && !off && (
        <Popover x={at.x} y={at.y} width={200} label={CHANGE_KIND} onClose={() => setAt(null)}>
          {NOTE_KINDS.map((k) => (
            <MenuItem key={k} icon={KIND_ICON[k]} check={k === kind} onClick={() => { setAt(null); if (k !== kind) onChange(k); }}>{KIND_LABEL[k]}</MenuItem>
          ))}
        </Popover>
      )}
    </>
  );
}
