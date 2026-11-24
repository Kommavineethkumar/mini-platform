// Status surfaces at the sidebar footer (CONTRACT § 3.14, AK7): one line per status surface the person has on, e.g. System
// Monitor's "CPU 12% · 214 MB". The shell looks at each on its refresh interval through the host (which runs the surface's own
// action under that surface's claim), only while the window is shown and Mini is not locked. Turning a surface off in the picker
// drops the line and its timer. Model and ticker: state/surfacesModel.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import type { StatusData } from "@mini/types";
import { Icon, MenuItem, Popover } from "@mini/kit";
import { api, HostError } from "../api/client";
import { protection, showsLock } from "../state/lock";
import { openView } from "../state/store";
import { statusAt, statusKey, createTicker, readStatus, surfaces, wireSurfaces, loadSurfaces, type Placed } from "../state/surfaces";
import { EnvironmentBadge } from "./EnvironmentMenu";
import "./sidebarStatus.css";

/** True while the window shows and Mini is not locked: the only time a status line is looked at. */
const visible = () => (typeof document === "undefined" || document.visibilityState === "visible") && !showsLock(protection.value);

function StatusLine({ p, rail }: { p: Placed; rail: boolean }) {
  const [data, setData] = useState<StatusData | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const { appId } = p;
  const sid = p.surface.id;
  useEffect(() => {
    const ticker = createTicker(async () => {
      try {
        const r = await api.surfaceStatus(appId, sid);
        setData(readStatus(r.data));
      } catch (e) {
        setData(null);
        // Turned off elsewhere (or the app went away): ask again what is on, which removes this line.
        if (e instanceof HostError && (e.status === 409 || e.status === 403 || e.status === 404)) void loadSurfaces();
      }
    }, p.surface.refreshSec, { setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (t) => clearTimeout(t as number), active: visible });
    const wake = () => ticker.resume();
    document.addEventListener("visibilitychange", wake);
    const stopLockWatch = protection.subscribe(wake);
    ticker.start();
    return () => { ticker.stop(); document.removeEventListener("visibilitychange", wake); stopLockWatch(); };
  }, [appId, sid, p.surface.refreshSec]);

  if (!data) return null;
  const open = (view?: string) => { setMenu(null); openView({ appId, viewId: view ?? p.surface.view }); };
  const onClick = (e: MouseEvent) => {
    if (data.menu?.length) { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.left, y: r.top }); } else open();
  };
  return (
    <>
      <button type="button" class={`sb-status${data.tint ? ` t-${data.tint}` : ""}`} data-testid="sidebar-status" data-surface={statusKey(p)} title={data.tooltip ?? `${p.appName}: ${data.text}`}
        aria-label={`${p.appName}: ${data.text}`} aria-haspopup={data.menu?.length ? "menu" : undefined} onClick={onClick as never}>
        <Icon name={data.icon ?? "info"} size={13} />
        {!rail && <span class="t num">{data.text}</span>}
        {data.progress !== undefined && <span class="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(data.progress * 100)}><i style={{ width: `${Math.round(data.progress * 100)}%` }} /></span>}
      </button>
      {menu && data.menu && (
        <Popover x={menu.x} y={Math.max(8, menu.y - 8 - 30 * data.menu.length)} width={220} onClose={() => setMenu(null)} label={`${p.appName} menu`}>
          {data.menu.map((m) => <MenuItem key={m.id} onClick={() => open(m.view)}>{m.label}</MenuItem>)}
        </Popover>
      )}
    </>
  );
}

export function SidebarStatus({ rail }: { rail?: boolean }) {
  const mounted = useRef(false);
  useEffect(() => { if (!mounted.current) { mounted.current = true; wireSurfaces(); } }, []);
  const lines = statusAt(surfaces.value, "sidebar-footer");
  const badge = rail ? <EnvironmentBadge rail /> : null;
  if (!lines.length) return badge;
  return (
    <>
      {badge}
      <div class="sb-statuses" role="group" aria-label="Status">{lines.map((p) => <StatusLine key={statusKey(p)} p={p} rail={!!rail} />)}</div>
    </>
  );
}
