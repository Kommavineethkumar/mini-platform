// The menu of a line in Activity (right click, or the menu key): narrow the list to this app or this one, leave a busy app out, or
// find the same thing, without going through the filters. A job by task has the same menu for its newest step.
import type { ComponentChildren, JSX } from "preact";
import { useState } from "preact/hooks";
import type { ActivityEvent } from "@mini/types";
import { MenuItem, MenuSep, Popover } from "@mini/kit";

const WIDTH = 260;
export interface RowAct { icon: string; label: string; run: () => void }

/** `acts`: what the menu offers for a line; groups are parted by a rule. */
export function RowMenu({ children, find, acts, label, class: cls, boxRef }: { children: ComponentChildren; find: (id: string) => ActivityEvent | undefined; acts: (e: ActivityEvent) => RowAct[][]; label: (e: ActivityEvent) => string; class?: string; boxRef?: JSX.HTMLAttributes<HTMLDivElement>["ref"] }) {
  const [at, setAt] = useState<{ x: number; y: number; e: ActivityEvent } | null>(null);
  const open = (ev: MouseEvent) => {
    const el = ev.target as HTMLElement;
    // Words picked out in a line keep the menu of the system, with its Copy.
    if (el.closest("input, textarea") || String(window.getSelection() ?? "").trim()) return;
    const line = el.closest<HTMLElement>("tr, .act-step, [data-story-head]"), id = line?.dataset.ev ?? line?.querySelector<HTMLElement>("[data-ev]")?.dataset.ev;
    const e = id ? find(id) : undefined;
    if (!line || !e) return;
    ev.preventDefault();
    // From the menu key there is no pointer: the menu opens at the line.
    const r = line.getBoundingClientRect(), keyed = ev.clientX === 0 && ev.clientY === 0;
    setAt({ e, x: Math.max(8, Math.min(keyed ? r.left + 24 : ev.clientX, window.innerWidth - WIDTH - 8)), y: keyed ? r.bottom : ev.clientY });
  };
  const groups = at ? acts(at.e).filter((g) => g.length > 0) : [];
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the lines inside are the controls; this only hears their menu
    <div ref={boxRef} class={cls} onContextMenu={open}>
      {children}
      {at && <Popover x={at.x} y={at.y} width={WIDTH} label={label(at.e)} onClose={() => setAt(null)}>
        {groups.map((g, i) => <div key={g[0]?.label} role="none">{i > 0 && <MenuSep />}{g.map((a) => <MenuItem key={a.label} icon={a.icon} onClick={() => { setAt(null); a.run(); }}>{a.label}</MenuItem>)}</div>)}
      </Popover>}
    </div>
  );
}
