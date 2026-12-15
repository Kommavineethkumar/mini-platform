// Status surfaces at the sidebar footer (CONTRACT § 3.14, AK7): one line per status surface the person has on, e.g. System
// Monitor's "CPU 12% · 214 MB". The shell looks at each on its refresh interval through the host (which runs the surface's own
// action under that surface's claim), only while the window is shown and Mini is not locked. Turning a surface off in the picker
// drops the line and its timer. Model and ticker: state/surfacesModel.ts.
// Show it when it applies (docs/dev/SIMPLE_FIRST.md): only the top line shows, plus a quiet "N more" button whose pop-up lists
// every other line (with its own menu rows) and the live labs (Stones, Rehearsal, Cue sheet, Tape). In the rail it is a dot.
import { useEffect, useRef, useState } from "preact/hooks";
import type { StatusData } from "@mini/types";
import { Icon, MenuItem, MenuSep, Popover } from "@mini/kit";
import { api, HostError } from "../api/client";
import { protection, showsLock } from "../state/lock";
import { isRuntimeWindow, openView } from "../state/store";
import { labCairn, labTape } from "../state/labs";
import { labRehearse } from "../state/labSignals";
import { stones, stonesOpen } from "../state/cairnStore";
import { cueOpen, cueRoom, startCueSheet } from "../state/cueSheetStore";
import { openTape } from "../state/deskTapeStore";
import { rehearseMemory, rehearseOpen } from "./Rehearse";
import { statusAt, statusKey, createTicker, readStatus, surfaces, wireSurfaces, loadSurfaces, type Placed } from "../state/surfaces";
import { EnvironmentBadge } from "./EnvironmentMenu";
import "./sidebarStatus.css";

/** True while the window shows and Mini is not locked: the only time a status line is looked at. */
const visible = () => (typeof document === "undefined" || document.visibilityState === "visible") && !showsLock(protection.value);

/** One surface's latest status, refreshed on its interval while it is mounted (null until the first answer). */
function useStatus(p: Placed): StatusData | null {
  const [data, setData] = useState<StatusData | null>(null);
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
  return data;
}

function StatusLine({ p, rail }: { p: Placed; rail: boolean }) {
  const data = useStatus(p);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  if (!data) return null;
  // The bar is drawn for the eye only (a progress bar cannot sit inside a button); the button's name carries the percent,
  // unless the status text already says it.
  const pct = data.progress === undefined ? null : Math.round(data.progress * 100);
  const name = `${p.appName}: ${data.text}${pct !== null && !data.text.includes(`${pct}%`) ? `, ${pct}% done` : ""}`;
  const open = (view?: string) => { setMenu(null); openView({ appId: p.appId, viewId: view ?? p.surface.view }); };
  const onClick = (e: MouseEvent) => {
    if (data.menu?.length) { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.left, y: r.top }); } else open();
  };
  return (
    <>
      <button type="button" class={`sb-status${data.tint ? ` t-${data.tint}` : ""}`} data-testid="sidebar-status" data-surface={statusKey(p)} title={data.tooltip ?? `${p.appName}: ${data.text}`}
        aria-label={name} aria-haspopup={data.menu?.length ? "menu" : undefined} onClick={onClick as never}>
        <Icon name={data.icon ?? "info"} size={13} />
        {!rail && <span class="t num">{data.text}</span>}
        {pct !== null && <span class="bar" aria-hidden="true"><i style={{ width: `${pct}%` }} /></span>}
      </button>
      {menu && data.menu && (
        <Popover x={menu.x} y={Math.max(8, menu.y - 8 - 30 * data.menu.length)} width={220} onClose={() => setMenu(null)} label={`${p.appName} menu`}>
          {data.menu.map((m) => <MenuItem key={m.id} onClick={() => open(m.view)}>{m.label}</MenuItem>)}
        </Popover>
      )}
    </>
  );
}

/** A folded line inside the "N more" pop-up: its words open its view, and its own menu rows follow it, indented. */
function StatusRows({ p, close }: { p: Placed; close: () => void }) {
  const data = useStatus(p);
  if (!data) return null;
  const open = (view?: string) => { close(); openView({ appId: p.appId, viewId: view ?? p.surface.view }); };
  return (
    <>
      <MenuItem icon={data.icon ?? "info"} onClick={() => open()}>{`${p.appName}: ${data.text}`}</MenuItem>
      {data.menu?.map((m) => <MenuItem key={m.id} indent={26} onClick={() => open(m.view)}>{m.label}</MenuItem>)}
    </>
  );
}

/** The labs that are live right now, each with the action its sidebar chip runs. */
function liveLabs(): { id: string; label: string; icon: string; run: () => void }[] {
  const out: { id: string; label: string; icon: string; run: () => void }[] = [];
  if (labCairn.value && stones.value.length) out.push({ id: "stones", label: "Stones", icon: "bookmark", run: () => { stonesOpen.value = true; } });
  if (labRehearse.value && !rehearseMemory.value.hidden) out.push({ id: "rehearse", label: "Rehearsal", icon: "check", run: () => { rehearseOpen.value = true; } });
  if (cueRoom.value && !isRuntimeWindow) out.push({ id: "cue", label: "Cue sheet", icon: "list", run: () => { if (!cueOpen.peek()) startCueSheet(); cueOpen.value = true; } });
  if (labTape.value) out.push({ id: "tape", label: "Tape", icon: "clock", run: openTape });
  return out;
}

export function SidebarStatus({ rail }: { rail?: boolean }) {
  const mounted = useRef(false);
  const [more, setMore] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => { if (!mounted.current) { mounted.current = true; wireSurfaces(); } }, []);
  const lines = statusAt(surfaces.value, "sidebar-footer");
  const badge = rail ? <EnvironmentBadge rail /> : null;
  if (!lines.length) return badge;
  const [top, ...rest] = lines;
  const labs = rest.length ? liveLabs() : [];
  const close = () => setMore(null);
  const words = `${rest.length} more`;
  const onMore = (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMore({ x: r.left, y: r.top });
  };
  return (
    <>
      {badge}
      {/* biome-ignore lint/a11y/useSemanticElements: a column of sidebar buttons, not a form; a fieldset would bring form chrome into the sidebar */}
      <div class="sb-statuses" role="group" aria-label="Status">
        <StatusLine key={statusKey(top)} p={top} rail={!!rail} />
        {rest.length > 0 && (
          <button type="button" class="sb-status sb-status-more" data-testid="sidebar-status-more" aria-haspopup="menu" aria-expanded={!!more}
            aria-label={`${words} status ${rest.length === 1 ? "line" : "lines"}`} title={words} onClick={onMore as never}>
            {rail ? <span class="quiet-dot" /> : <span class="quiet-n">{words}</span>}
          </button>
        )}
      </div>
      {more && (
        <Popover x={more.x} y={Math.max(8, more.y - 8 - 30 * (rest.length + labs.length + 1))} width={240} onClose={close} label="Status">
          {rest.map((p) => <StatusRows key={statusKey(p)} p={p} close={close} />)}
          {labs.length > 0 && <MenuSep />}
          {labs.map((l) => <MenuItem key={l.id} icon={l.icon} onClick={() => { close(); l.run(); }}>{l.label}</MenuItem>)}
        </Popover>
      )}
    </>
  );
}
