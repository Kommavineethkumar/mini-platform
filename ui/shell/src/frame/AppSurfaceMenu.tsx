// The context menu of an app's sidebar button (AK7): open it, its Library page, and the picker for its surfaces (a tick when
// on). Right-click or the context-menu key. An app with no surfaces the shell draws gets "Open" and its settings only. With the
// Pair lab on it also does what Pair's drag and tap do, from the keyboard: "Side by side with" the apps open now, and on a pair
// member "Fill the window" or "Restore Pair split". Rows run in the shell's menu order (docs/dev/SIMPLE_FIRST.md): what acts on
// the app first (an open one's plus and its Close, the same as on its row in the sidebar), then its pin, its settings and where it appears; when the menu would pass its budget, "Where it appears" waits behind
// More… (menuFold.ts).
import { useEffect, useState } from "preact/hooks";
import { MenuItem, MenuSep, Popover } from "@mini/kit";
import type { ShellApp } from "../api/client";
import { arrangeApp, arrangeOptionsFor, isPinned, openApp, paneShowing, pinInSight, togglePin } from "../state/launcher";
import { columns } from "../state/layout";
import { layout, openCore, failToast } from "../state/store";
import { labPair } from "../state/labSignals";
import { closeOpenApp, openRows } from "../state/openApps";
import { fillWithPair, pairApps, pairChoices, pairMenuFor, restorePair } from "../state/pair";
import { newLabel } from "../state/teamWrites";
import { inboxTeam } from "../state/inbox";
import { chooseApp, sharingApps } from "../state/inboxApps";
import { menuRows, setSurface, surfaces, wireSurfaces } from "../state/surfaces";
import { asksLabel, canAskAbout, openAppAsks } from "../state/appAsksOpen";
import { hasTour, showAround, TOUR_LABEL } from "../state/appTour";
import { canChangeApp, canCustomiseApp, changeAppInBuilder, customiseAppInBuilder, hasLocalHome, nameAppInBuilder } from "../state/builderHook";
import { folds } from "./menuFold";
import { MoreFold } from "./MoreFold";
import { sidebarCreate } from "./sidebar/commands";
import { TileMoves } from "./sidebar/Spaces";

/** The click that does the same from the sidebar button itself: Option on a Mac, Alt elsewhere (Shift works on both). */
const MODIFIER_CLICK = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? "⌥-click" : "Alt-click";

export function AppSurfaceMenu({ a, x, y, onClose }: { a: ShellApp; x: number; y: number; onClose: () => void }) {
  useEffect(() => { wireSurfaces(); }, []);
  // What it sends to the inbox, for an app the team shares something in.
  const team = inboxTeam.value, [shares, setShares] = useState(false);
  useEffect(() => { let live = true; if (team) sharingApps().then((all) => { if (live) setShares(all.includes(a.id)); }, () => {}); return () => { live = false; }; }, [a.id, !!team]);
  const rows = menuRows(surfaces.value.find((s) => s.appId === a.id));
  const flip = (id: string, on: boolean) => { onClose(); void setSurface(a.id, id, { on: !on }).catch((e) => failToast(e)); };
  // With nothing open "beside" would be plain "Open"; with the window full it replaces the focused pane, and says so; an app
  // already in a pane has nothing to open beside (the first item shows it).
  const besideOpt = columns(layout.value).length > 0 && !paneShowing(a) ? arrangeOptionsFor(a).find((o) => o.id === "attach-right") : undefined;
  const pairOn = labPair.value;
  const beside = pairOn ? pairChoices(a.id) : [];
  const member = pairOn ? pairMenuFor(a.id) : null;
  const isOpen = openRows.value.some((r) => r.appId === a.id);
  const create = isOpen ? newLabel(a) : undefined;
  const ofOpen = (isOpen ? 1 : 0) + (create ? 1 : 0);
  // Open, Open beside, Fill or Restore, the apps to pair with, the pin and Settings stay; the surfaces' rows are the rest.
  const mine = canChangeApp(a);
  const customise = canCustomiseApp(a);
  const asks = canAskAbout(a);
  // Whoever makes the app sees its tour in Builder, where they can change it.
  const tour = hasTour(a) && !hasLocalHome(a.id);
  const pinned = isPinned(a.id);
  const core = 4 + (team && shares ? 1 : 0) + (mine ? 2 : 0) + (asks ? 1 : 0) + (tour ? 1 : 0) + (customise ? 1 : 0) + (besideOpt ? 1 : 0) + (member ? 1 : 0) + beside.length;
  const where = rows.length > 0 && (
    <>
      <MenuSep />
      <div class="sb-mh">Where it appears</div>
      {rows.map((r) => <MenuItem key={r.id} check={r.on} onClick={() => flip(r.id, r.on)}>{r.label}</MenuItem>)}
    </>
  );
  return (
    <Popover x={x} y={y} width={240} onClose={onClose} label={`${a.manifest.name} menu`}>
      <MenuItem icon="grid" onClick={() => { onClose(); openApp(a); }}>Open {a.manifest.name}</MenuItem>
      {besideOpt && <MenuItem icon={besideOpt.label === "Replace focused" ? "columns" : "beside"} shortcut={MODIFIER_CLICK} onClick={() => { onClose(); arrangeApp(a, "attach-right"); }}>{besideOpt.label === "Replace focused" ? "Open in the focused pane" : besideOpt.label}</MenuItem>}
      {create && <MenuItem icon="plus" onClick={() => { onClose(); void sidebarCreate(a.id); }}>{create}</MenuItem>}
      {member === "fill" && <MenuItem icon="lay1" onClick={() => { onClose(); fillWithPair(a.id); }}>Fill the window</MenuItem>}
      {member === "restore" && <MenuItem icon="split" onClick={() => { onClose(); restorePair(); }}>Restore Pair split</MenuItem>}
      {beside.length > 0 && <MenuSep />}
      {beside.length > 0 && <div class="sb-mh">Side by side with</div>}
      {beside.map((b) => <MenuItem key={b.appId} icon="beside" onClick={() => { onClose(); pairApps(a.id, b.appId); }}>{b.name}</MenuItem>)}
      <MenuSep />
      {mine && <MenuItem icon="wand" onClick={() => { onClose(); changeAppInBuilder(a.id); }}>Change in Builder</MenuItem>}
      {mine && <MenuItem icon="edit" onClick={() => { onClose(); nameAppInBuilder(a.id); }}>Name and icon…</MenuItem>}
      {customise && <MenuItem icon="wand" onClick={() => { onClose(); customiseAppInBuilder(a); }}>Make a copy…</MenuItem>}
      {tour && <MenuItem icon="map" onClick={() => { onClose(); showAround(a.id); }}>{TOUR_LABEL}</MenuItem>}
      {asks && <MenuItem icon="chat" onClick={() => { onClose(); openAppAsks(a.id); }}>{asksLabel(a.id)}</MenuItem>}
      <MenuItem icon="pin" onClick={() => { onClose(); if (pinned) togglePin(a); else pinInSight([a.id]); }}>{pinned ? "Unpin from the sidebar" : "Pin to the sidebar"}</MenuItem>
      <TileMoves a={a} onClose={onClose} />
      <MenuItem icon="gear" onClick={() => { onClose(); openCore("library", "", { appId: a.id }); }}>Settings and permissions</MenuItem>
      {team && shares && <MenuItem icon="bell" onClick={() => { onClose(); chooseApp({ account: team.account, org: team.org, app: a.id, name: a.manifest.name }); }}>What it sends you…</MenuItem>}
      {isOpen && <><MenuSep /><MenuItem icon="x" onClick={() => { onClose(); closeOpenApp(a.id); }}>Close {a.manifest.name}</MenuItem></>}
      {where && (folds(core + ofOpen, rows.length) ? <MoreFold>{where}</MoreFold> : where)}
    </Popover>
  );
}
