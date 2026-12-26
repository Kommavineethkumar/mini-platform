import { IconButton, type IconName, MenuItem, MenuSep, Popover } from "@mini/kit";
import { useState } from "preact/hooks";

const MENU_WIDTH = 220;

export type MoreItem = { icon: IconName; label: string; /** A few words under it: what a press does. */ sub?: string; onSelect: () => void; danger?: boolean };

/** The ⋯ button at the end of a row or bar: the actions that are not the main one. Each row closes the menu, then runs. */
export function MoreMenu({ label, items }: { label: string; items: MoreItem[] }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const plain = items.filter(i => !i.danger);
  const danger = items.filter(i => i.danger);
  const row = (i: MoreItem) => <MenuItem key={i.label} icon={i.icon} danger={i.danger} sub={i.sub} onClick={() => { setAt(null); i.onSelect(); }}>{i.label}</MenuItem>;
  return <>
    <IconButton icon="more" size={14} label={label} haspopup="menu" expanded={at !== null} onClick={e => {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setAt(at ? null : { x: r.right - MENU_WIDTH, y: r.bottom + 4 });
    }}/>
    {at && <Popover x={at.x} y={at.y} width={MENU_WIDTH} label={label} onClose={() => setAt(null)}>
      {plain.map(row)}
      {danger.length > 0 && plain.length > 0 && <MenuSep/>}
      {danger.map(row)}
    </Popover>}
  </>;
}
