// The ⋯ button at the end of the Diagnostics header: Refresh and the page's quieter actions, each shown only when it applies.
// Choosing a row closes the menu, then runs it.
import { IconButton, MenuItem, Popover } from "@mini/kit";
import { useState } from "preact/hooks";

const WIDTH = 240;

export interface MoreRow { label: string; icon?: string; onSelect: () => void; check?: boolean; disabled?: boolean }

/** `label`: what the button is called where a page has more than one. */
export function PageMore({ rows, label = "More" }: { rows: MoreRow[]; label?: string }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <IconButton icon="more" label={label} haspopup="menu" expanded={menu !== null} onClick={(e) => {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setMenu(menu ? null : { x: Math.max(8, r.right - WIDTH), y: r.bottom + 4 });
      }} />
      {menu && rows.length > 0 && (
        <Popover x={menu.x} y={menu.y} width={WIDTH} label={label} onClose={() => setMenu(null)}>
          {rows.map((row) => (
            <MenuItem key={row.label} icon={row.icon} check={row.check} disabled={row.disabled} onClick={() => { setMenu(null); row.onSelect(); }}>{row.label}</MenuItem>
          ))}
        </Popover>
      )}
    </>
  );
}
