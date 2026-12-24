// Labs: Open what just started. "Open localhost:5173" beside the status pill while the command that printed the address runs.
// With several addresses the button opens the first, and the arrow beside it lists the others. It never opens anything itself.
import { Button, Icon, MenuItem, Popover } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import type { Site } from "./localSite";
import "./localSite.css";

export function LocalSiteButton({ sites, short, onOpen }: { sites: readonly Site[]; /** A narrow bar: the address alone. */ short: boolean; onOpen(url: string): void }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [first, ...rest] = sites;
  useEffect(() => { if (!rest.length) setMenu(null); }, [rest.length]);
  if (!first) return null;
  return (
    <span class="local-site">
      <Button size="sm" kind="ghost" icon="globe" label={`Open ${first.label}`} title={`Open ${first.label} in the browser`} onClick={() => onOpen(first.url)}><span>{short ? first.label : `Open ${first.label}`}</span></Button>
      {rest.length > 0 && (
        <button type="button" class="ib mini-ib" aria-label="Other addresses" title="Other addresses" aria-haspopup="menu" aria-expanded={!!menu}
          onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: Math.max(8, r.right - 240), y: r.bottom + 4 }); }}><Icon name="down" size={14} /></button>
      )}
      {menu && rest.length > 0 && (
        <Popover x={menu.x} y={menu.y} width={240} onClose={() => setMenu(null)} label="Other addresses">
          {rest.map((s) => <MenuItem key={s.label} icon="globe" onClick={() => { setMenu(null); onOpen(s.url); }}>{`Open ${s.label}`}</MenuItem>)}
        </Popover>
      )}
    </span>
  );
}
