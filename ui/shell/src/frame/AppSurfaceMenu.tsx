// The context menu of an app's sidebar button (AK7): open it, its Library page, and the picker for its surfaces (a tick when
// on). Right-click or the context-menu key. An app with no surfaces the shell draws gets the first two entries only.
import { useEffect } from "preact/hooks";
import { MenuItem, MenuSep, Popover } from "@mini/kit";
import type { InstalledApp } from "@mini/types";
import { explain } from "../api/client";
import { openApp } from "../state/launcher";
import { openCore, toast } from "../state/store";
import { menuRows, setSurface, surfaces, wireSurfaces } from "../state/surfaces";

export function AppSurfaceMenu({ a, x, y, onClose }: { a: InstalledApp; x: number; y: number; onClose: () => void }) {
  useEffect(() => { wireSurfaces(); }, []);
  const rows = menuRows(surfaces.value.find((s) => s.appId === a.id));
  const flip = (id: string, on: boolean) => { onClose(); void setSurface(a.id, id, { on: !on }).catch((e) => toast(explain(e), { icon: "warn" })); };
  return (
    <Popover x={x} y={y} width={240} onClose={onClose} label={`${a.manifest.name} menu`}>
      <MenuItem icon="grid" onClick={() => { onClose(); openApp(a); }}>Open {a.manifest.name}</MenuItem>
      <MenuItem icon="gear" onClick={() => { onClose(); openCore("library", "", { appId: a.id }); }}>Settings and permissions</MenuItem>
      {rows.length > 0 && <MenuSep />}
      {rows.length > 0 && <div class="sb-mh">Where it appears</div>}
      {rows.map((r) => <MenuItem key={r.id} check={r.on} onClick={() => flip(r.id, r.on)}>{r.label}</MenuItem>)}
    </Popover>
  );
}
