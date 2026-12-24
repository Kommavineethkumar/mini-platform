// The menu on a line of the draft that was sorted wrong: put it under the heading it belongs to, with its words as they are.
import { useState } from "preact/hooks";
import { IconButton, MenuItem, Popover } from "@mini/kit";
import type { LineGroup } from "../core/debrief";

const PLACES: { to: LineGroup; label: string; icon: string }[] = [
  { to: "summary", label: "Move to Summary", icon: "note" }, { to: "questions", label: "Move to Open questions", icon: "chat" }, { to: "tasks", label: "Move to Proposed tasks", icon: "check" },
];

export function MoveLine({ from, text, onMove }: { from: LineGroup; text: string; onMove: (to: LineGroup) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <IconButton icon="more" size={14} label={`Move “${text}”`} haspopup="menu" expanded={!!at} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt(at ? null : { x: r.right - 220, y: r.bottom + 4 }); }} />
      {at && <Popover x={at.x} y={at.y} width={220} label={`Move “${text}”`} onClose={() => setAt(null)}>
        {PLACES.filter((p) => p.to !== from).map((p) => <MenuItem key={p.to} icon={p.icon} onClick={() => { setAt(null); onMove(p.to); }}>{p.label}</MenuItem>)}
      </Popover>}
    </>
  );
}
