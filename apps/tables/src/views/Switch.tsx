// The button in the bar that says how the table is being looked at, and the menu of the other ways: a small picture and a name each.
import { Icon, Popover } from "@mini/kit";
import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { TABLE } from "./look";
import { VIEWS, type ViewKind, viewOf } from "./registry";
import "./views.css";

const tableSketch = (): VNode => (
  <svg viewBox="0 0 56 36" aria-hidden="true">
    <rect x="4" y="4" width="48" height="7" rx="2" fill="var(--accent)" opacity=".75" />
    {[14, 21, 28].map((y) => <g key={y} fill="currentColor" opacity=".32"><rect x="4" y={y} width="18" height="4" rx="1.5" /><rect x="25" y={y} width="12" height="4" rx="1.5" /><rect x="40" y={y} width="12" height="4" rx="1.5" /></g>)}
  </svg>
);
const TABLE_KIND: Omit<ViewKind, "View"> = { id: TABLE, name: "Table", says: "Rows and columns", icon: "grid", place: 0, sketch: tableSketch };

const WIDTH = 328;
/** Nothing while there is only the table: a choice of one is no choice. */
export function ViewSwitch({ kind, onKind, views = VIEWS }: { kind: string; onKind: (kind: string) => void; views?: readonly ViewKind[] }) {
  const [at, setAt] = useState<{ x: number; y: number }>();
  if (!views.length) return null;
  const now = viewOf(kind, views) ?? TABLE_KIND, close = () => setAt(undefined);
  return <>
    <button type="button" class="view-on" aria-haspopup="menu" aria-expanded={!!at} aria-label={`View: ${now.name}`} title="See the table another way"
      onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(at ? undefined : { x: Math.max(8, Math.min(r.left, window.innerWidth - WIDTH - 8)), y: r.bottom + 4 }); }}>
      <Icon name={now.icon} size={14} /><span class="view-on-name">{now.name}</span><Icon name="down" size={12} />
    </button>
    {at && <Popover x={at.x} y={at.y} width={WIDTH} label="Views" onClose={close}>
      <div class="view-tiles">
        {[TABLE_KIND, ...views].map((v) => (
          <button key={v.id} type="button" role="menuitemradio" aria-checked={v.id === now.id} class="view-tile" onClick={() => { close(); if (v.id !== now.id) onKind(v.id); }}>
            <span class="view-sketch">{v.sketch()}</span>
            <span class="view-tile-name">{v.name}</span>
            <span class="view-tile-says">{v.says}</span>
          </button>
        ))}
      </div>
    </Popover>}
  </>;
}
