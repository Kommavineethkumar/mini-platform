// The core sidebar (S1). Mini draws it; apps only publish entries (`shell.sidebar`, CONTRACT § 3.4).
// Three layouts the person switches between from the sidebar's menu or Settings › General (`sidebar.layout`, per
// window): Arc-style ("Browser"), Day and Stacks. Around them: the workspace switcher, search, apps, the sidebar
// panel slot, the run card and the footer. Styles: sidebar.css.
import { batch, computed } from "@preact/signals";
import { UpdateButton } from "./UpdateButton";
import { SidebarStatus } from "./SidebarStatus";
import { AppSurfaceMenu } from "./AppSurfaceMenu";
import { wireUpdates } from "../state/updates";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Avatar, Icon, IconButton, MenuItem, MenuSep, Popover, Spinner, formatShortcut, shortcutTitle, useFocusScope } from "@mini/kit";
import type { InstalledApp } from "@mini/types";
import { api } from "../api/client";
import { sidePanelOf } from "../state/layout";
import {
  activeLabel, askConfirm, badges, contexts, contextFor, dragging, focusView, focused, island, islandEntries, islands, launchable, layout, newWorkspaceOpen, openCore,
  paletteOpen, SIDEBAR_WIDTH_DEFAULT, sidebarCollapsed, sidebarHidden, sidebarMode, sidebarResizing, sidebarSheet, sidebarTint, sidebarWidth, signOut, slotsOf, switchContext, toggleAgentPanel as toAgent, toast, winH,
} from "../state/store";
import { appSlots, categoryIcon, launcher, launcherApps, launcherOpen, openApp, openLauncher, wireLauncher } from "../state/launcher";
import { sidebarApps } from "../state/launcherModel";
import { ViewBody, PaneHeader, dropHoverSignal } from "./Panes";
import { LAYOUTS, type SidebarLayout } from "../state/sidebarModel";
import { setSidebarLayout, sidebarLayout, wireSidebar } from "../state/sidebar";
import { ArcList, PinButton, usePins } from "./sidebar/Arc";
import { DayHeader, DayList } from "./sidebar/Day";
import { StacksList } from "./sidebar/Stacks";
import { InboxList } from "./sidebar/Inbox";
import { SitesList } from "./sidebar/Sites";
import { entries, now } from "../state/sidebar";
import { keyOf, present } from "../state/sidebarModel";
import { EntryIcon } from "./sidebar/rows";
import { sidebarCommand } from "./sidebar/commands";
import { EntryMenu, SnoozeMenu, type MenuAt } from "./sidebar/rows";
import { SidebarWidgets } from "./sidebar/Widgets";
import { wireWidgets } from "../state/widgets";
import { windowDrag } from "./windowDrag";
import { sbAnnounce } from "./sidebar/dnd";

const MINI = (window as unknown as { __MINI__?: { desktop?: boolean; platform?: string } }).__MINI__;
/** The desktop window provides vibrancy on macOS: the sidebar is then transparent. */
const GLASS = !!(MINI?.desktop && MINI.platform === "macos");
const TRAFFIC = !!MINI?.desktop && MINI.platform === "macos";

const attention = (id: string) => (islands.value[id] && islands.value[id]!.kind !== "rest") || !!badges.value[id];

// ---------------------------------------------------------------- workspace mosaic
/** Three stops each, lit corner first: lime to forest teal, amber to obsidian, cyan to midnight. */
const MOSAIC_PALETTES = [
  ["#c8f04d", "#22c55e", "#063b33"],
  ["#ffb347", "#ea580c", "#120d0a"],
  ["#67e8f9", "#2563eb", "#081226"],
] as const;
/** The 8×8 Bayer matrix: the order in which an ordered dither turns its cells on (0..63). */
const BAYER8 = [
  0, 32, 8, 40, 2, 34, 10, 42,
  48, 16, 56, 24, 50, 18, 58, 26,
  12, 44, 4, 36, 14, 46, 6, 38,
  60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41,
  51, 19, 59, 27, 49, 17, 57, 25,
  15, 47, 7, 39, 13, 45, 5, 37,
  63, 31, 55, 23, 61, 29, 53, 21,
];
/** The mosaic is this many cells a side, scaled up unsmoothed. */
const MOSAIC_CELLS = 14;
const seedHash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };

/** A diagonal gradient through the palette's three stops, ordered-dithered. The seed shifts the dither pattern and leans
 *  the diagonal a little, so two workspaces on one palette still differ, and one workspace always looks the same. */
function paintMosaic(ctx: CanvasRenderingContext2D, seed: string, palette: readonly [string, string, string]) {
  const h = seedHash(seed);
  const ox = h & 7, oy = (h >>> 3) & 7;
  const wx = 0.8 + ((h >>> 6) & 7) / 17.5, wy = 2 - wx;
  const last = MOSAIC_CELLS - 1;
  for (let y = 0; y < MOSAIC_CELLS; y++) {
    for (let x = 0; x < MOSAIC_CELLS; x++) {
      const t = (x * wx + y * wy) / last; // 0 at the lit corner, 2 at the far one: one unit per pair of stops
      const from = t >= 1 ? 1 : 0;
      const threshold = (BAYER8[((y + oy) & 7) * 8 + ((x + ox) & 7)]! + 0.5) / 64;
      ctx.fillStyle = palette[t - from > threshold ? from + 1 : from]!;
      ctx.fillRect(x, y, 1, 1);
    }
  }
}

/** A workspace's badge. Decorative: the workspace's name is always beside it. */
function WorkspaceMosaic({ seed, index, size = 28 }: { seed: string; index: number; size?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const palette = MOSAIC_PALETTES[((index % 3) + 3) % 3]!;
  useEffect(() => {
    // No 2D context (a test DOM, or a browser that refuses one): the CSS gradient underneath stands in.
    const ctx = canvas.current?.getContext?.("2d");
    if (ctx) paintMosaic(ctx, seed, palette);
  }, [seed, palette]);
  return (
    <span class="ws-mosaic" aria-hidden="true" style={{ width: size, height: size, background: `linear-gradient(135deg, ${palette[0]}, ${palette[1]} 52%, ${palette[2]})` }}>
      <canvas ref={canvas} width={MOSAIC_CELLS} height={MOSAIC_CELLS} style={{ width: "100%", height: "100%", display: "block", imageRendering: "pixelated" }} />
    </span>
  );
}

/** Each workspace's place in the switcher's list (local first, then every organisation's). It picks the mosaic's palette,
 *  so a workspace wears the same badge in the sidebar's card and in the menu. */
const workspaceOrder = computed(() => {
  const t = contexts.value;
  const ids = [...(t?.local ?? []).map((w) => w.id), ...(t?.accounts ?? []).flatMap((a) => a.orgs.flatMap((o) => o.workspaces.map((w) => w.id)))];
  return new Map(ids.map((id, i) => [id, i] as const));
});

// ---------------------------------------------------------------- context switcher
function ContextMenu({ x, y, onClose }: { x: number; y: number; onClose: () => void }) {
  const t = contexts.value;
  const act = t?.active;
  const order = workspaceOrder.value;
  const go = (c: Parameters<typeof contextFor>[0]) => () => { onClose(); if (c.workspace !== act?.workspace || c.project !== act?.project) void switchContext(contextFor(c)); };
  // The workspace on screen says what is in it and whether anything is waiting; the others only what they are.
  const appsCount = launchable.value.length;
  const waiting = islandEntries.value.filter((e) => e.kind === "needs").length;
  const status = `${appsCount} app${appsCount === 1 ? "" : "s"} · ${waiting ? `${waiting} need${waiting === 1 ? "s" : ""} you` : "all clear"}`;
  const badge = (w: { id: string; name: string }) => <><WorkspaceMosaic seed={w.id} index={order.get(w.id) ?? 0} size={24} /><b class="ws-name">{w.name}</b></>;
  return (
    <Popover x={x} y={y} width={284} onClose={onClose} label="Switch workspace">
      <div class="sb-mh">Local</div>
      {t?.local.map((w) => <MenuItem key={w.id} check={act?.workspace === w.id} sub={act?.workspace === w.id ? status : "Local workspace"} onClick={go({ workspace: w.id })}>{badge(w)}</MenuItem>)}
      {t?.accounts.map((a) => (
        <div key={a.id}>
          <MenuSep />
          <div class="sb-mh"><span class="grow" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.user.email}</span>{a.status && a.status !== "ok" && a.status !== "connected" && <span style={{ color: "var(--warn-ink)", fontWeight: 500 }}>{a.status}</span>}</div>
          {a.orgs.map((o) => (
            <div key={o.id}>
              <div style={{ padding: "6px 8px 2px", fontSize: "var(--fs-sm)", display: "flex", alignItems: "center", gap: 6 }}><Icon name="org" size={13} /><b style={{ fontWeight: 600 }}>{o.name}</b><span class="muted">{o.role}</span></div>
              {o.workspaces.map((w) => (
                <div key={w.id}>
                  <MenuItem indent={10} check={act?.workspace === w.id && !act?.project} sub={act?.workspace === w.id ? status : w.projects.length ? `${w.projects.length} project${w.projects.length === 1 ? "" : "s"}` : "Shared workspace"} onClick={go({ account: a.id, org: o.id, workspace: w.id })}>{badge(w)}</MenuItem>
                  {w.projects.map((p) => <MenuItem key={p.id} icon="flag" indent={26} check={act?.workspace === w.id && act?.project === p.id} onClick={go({ account: a.id, org: o.id, workspace: w.id, project: p.id })}>{p.name}</MenuItem>)}
                </div>
              ))}
            </div>
          ))}
        </div>
      ))}
      <MenuSep />
      <MenuItem icon="plus" onClick={() => { onClose(); newWorkspaceOpen.value = true; }}>New local workspace…</MenuItem>
      <MenuItem icon="org" onClick={() => { onClose(); openCore("settings", "accounts"); }}>Join an organisation…</MenuItem>
    </Popover>
  );
}

// ---------------------------------------------------------------- account menu (PM4)
function AccountMenu({ x, y, onClose }: { x: number; y: number; onClose: () => void }) {
  const t = contexts.value;
  const act = t?.active;
  const name = t?.accounts[0]?.user.name ?? t?.accounts[0]?.user.email ?? "you";
  const personal = !act?.account;
  const firstLocal = t?.local[0];
  return (
    <Popover x={x} y={y} width={290} up onClose={onClose} label="Account and organisation">
      <div class="sb-mh">{t?.accounts.length ? `Signed in as ${name}` : "This Mac"}</div>
      <MenuItem icon="user" check={personal} sub="Your own workspaces" onClick={() => { onClose(); if (!personal && firstLocal) void switchContext({ workspace: firstLocal.id }); }}>Personal</MenuItem>
      {t?.accounts.flatMap((a) => a.orgs.map((o) => (
        <MenuItem key={`${a.id}${o.id}`} icon="org" check={act?.org === o.id && act?.account === a.id} sub={`${o.role} · ${o.workspaces.length} workspace${o.workspaces.length === 1 ? "" : "s"}`}
          onClick={() => { onClose(); const w = o.workspaces[0]; if (w) void switchContext({ account: a.id, org: o.id, workspace: w.id }); else toast("That organisation has no workspaces yet."); }}>{o.name}</MenuItem>
      )))}
      <MenuSep />
      <MenuItem icon="plus" onClick={() => { onClose(); openCore("settings", "accounts"); }}>Join an organisation…</MenuItem>
      <MenuItem icon="gear" onClick={() => { onClose(); openCore("settings", "accounts"); }}>Account settings</MenuItem>
      {t?.accounts.map((a) => (
        <MenuItem key={a.id} icon="logout" onClick={() => { onClose(); askConfirm({ title: "Sign out?", body: `This removes ${a.user.email} and its organisations from this Mac. Their cached data and org-scoped apps are removed too. Local workspaces stay.`, confirm: "Sign out", danger: true, run: () => signOut(a.id) }); }}>
          Sign out{(t.accounts.length > 1 ? ` of ${a.user.email}` : "")}
        </MenuItem>
      ))}
    </Popover>
  );
}

// ---------------------------------------------------------------- sidebar menu (layouts)
function LayoutMenu({ x, y, onClose }: { x: number; y: number; onClose: () => void }) {
  const cur = sidebarLayout.value;
  const pick = (l: SidebarLayout) => () => { onClose(); setSidebarLayout(l, "window"); };
  const ICON: Record<SidebarLayout, string> = { browser: "list", day: "clock", stacks: "layers", zero: "check", sites: "globe" };
  return (
    <Popover x={x} y={y} width={268} onClose={onClose} label="Sidebar">
      <div class="sb-mh">Sidebar layout</div>
      {LAYOUTS.map((l) => <MenuItem key={l.id} icon={ICON[l.id]} check={cur === l.id} sub={l.hint} onClick={pick(l.id)}>{l.label}</MenuItem>)}
      <MenuSep />
      <MenuItem icon="layers" onClick={() => { onClose(); openCore("widgets"); }}>Add a widget…</MenuItem>
      <MenuItem icon="sidebar" onClick={() => { onClose(); sidebarCollapsed.value = true; }}>Collapse to a rail</MenuItem>
      <MenuItem icon="gear" onClick={() => { onClose(); openCore("settings", "general"); }}>Sidebar settings…</MenuItem>
    </Popover>
  );
}

// ---------------------------------------------------------------- run card, side panel
function RunCard() {
  const e = island.value;
  if (!e || e.kind !== "working") return null;
  const total = 5, done = Math.round((e.progress ?? 0) * total);
  return (
    <button type="button" class="run-card" onClick={() => { const it = layout.value.items.find((i) => i.appId === e.appId); if (it) focusView(it.id); }} aria-label={`Run: ${e.text}`}>
      <div style={{ display: "flex", alignItems: "center", gap: 7 }}><Spinner /><span style={{ fontWeight: 600, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{e.text || "Working"}</span><span class="muted num">{e.label ? e.label.replace(" of ", "/") : e.progress !== undefined ? `${Math.round(e.progress * 100)}%` : ""}</span></div>
      {e.progress !== undefined && (
        <div aria-hidden="true" style={{ marginTop: 7, display: "flex", gap: 4 }}>
          {Array.from({ length: total }, (_, i) => <span style={{ flex: 1, height: 4, borderRadius: 2, background: i < done ? "var(--ink)" : i === done ? "var(--agent)" : "var(--hair2)" }} />)}
        </div>
      )}
    </button>
  );
}

function SidePanel() {
  const it = sidePanelOf(layout.value);
  const drag = dragging.value ? layout.value.items.find((i) => i.id === dragging.value) : undefined;
  const canDrop = drag && slotsOf(drag).includes("sidebar-panel") && drag.slot !== "sidebar-panel";
  if (!it) {
    return canDrop ? <div class={`zone zone-side${dropHoverSignal.value === "side" ? " hot" : ""}`} data-drop="side" style={{ position: "relative" }} aria-hidden="true">Sidebar panel</div> : null;
  }
  return (
    <div class="sb-panel" data-pane={it.id} role="region" aria-label="Sidebar panel">
      <PaneHeader item={it} compact />
      <div class="pbody"><ViewBody item={it} /></div>
      {canDrop && <div class={`zone${dropHoverSignal.value === "side" ? " hot" : ""}`} data-drop="side" style={{ position: "absolute", inset: 0 }} aria-hidden="true">Sidebar panel</div>}
    </div>
  );
}

function AppButton({ a, big }: { a: InstalledApp; big?: boolean }) {
  const focusApp = focused.value?.appId;
  const n = badges.value[a.id];
  const [ctx, setCtx] = useState<{ x: number; y: number } | null>(null);
  return (
    <span class="app-wrap">
      <button type="button" class={big ? "app-btn sb-pin" : "app-btn"} aria-label={a.manifest.name} title={a.manifest.name} aria-pressed={focusApp === a.id} onClick={() => openApp(a)}
        onContextMenu={(e) => { e.preventDefault(); setCtx({ x: e.clientX, y: e.clientY }); }}>
        <AppIcon src={api.iconUrl(a.id)} size={big ? 18 : 15} fallback={categoryIcon(a)} />
        {big && n ? <span class="sb-badge num">{n > 99 ? "99+" : n}</span> : attention(a.id) && <span class="dot" role="img" aria-label="Needs attention" />}
      </button>
      <UpdateButton appId={a.id} class="upd-corner" />
      {ctx && <AppSurfaceMenu a={a} x={ctx.x} y={ctx.y} onClose={() => setCtx(null)} />}
    </span>
  );
}

// ---------------------------------------------------------------- the sidebar
type Menu = { kind: "ctx" | "acct" | "layout"; x: number; y: number } | null;

export function Sidebar({ sheet, peek, onPeekEnter, onPeekCancel, onPeekLeave, onPeekBlur }: { sheet?: boolean; peek?: boolean; onPeekEnter?: () => void; onPeekCancel?: () => void; onPeekLeave?: (event: MouseEvent, menuFocused?: boolean) => void; onPeekBlur?: (event: FocusEvent) => void }) {
  useEffect(() => { wireSidebar(); wireLauncher(); wireUpdates(); wireWidgets(); }, []);
  const mode = sheet ? "full" : sidebarMode.value;
  const rail = mode === "rail";
  const lay = sidebarLayout.value;
  const [menu, setMenu] = useState<Menu>(null);
  const [entryMenu, setEntryMenu] = useState<MenuAt | null>(null);
  const t = contexts.value;
  const label = activeLabel.value;
  const pins = usePins();
  const root = useRef<HTMLElement>(null);
  const cancelResize = useRef<() => void>();
  useLayoutEffect(() => () => cancelResize.current?.(), [rail, sheet]);
  const previousFocus = useRef(document.activeElement as HTMLElement | null);
  useEffect(() => {
    if (!peek || (!menu && !entryMenu)) return;
    const onMenuBlur = (event: FocusEvent) => {
      if (event.target instanceof Element && event.target.closest('[role=menu]') && !(event.relatedTarget instanceof Element && event.relatedTarget.closest('[role=menu]'))) onPeekBlur?.(event);
    };
    document.addEventListener("focusout", onMenuBlur);
    return () => document.removeEventListener("focusout", onMenuBlur);
  }, [peek, menu, entryMenu, onPeekBlur]);
  // The floating sheet is a pop-up: Escape closes it, and focus goes back to the button that opened it.
  useFocusScope(root, { onEscape: sheet ? () => { if (peek && root.current?.contains(document.activeElement) && previousFocus.current?.isConnected) previousFocus.current.focus(); sidebarSheet.value = false; } : undefined, autofocus: !!sheet && !peek, restore: !!sheet && !peek });
  const at = (e: MouseEvent, dx = 0) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); return { x: r.left + dx, y: r.bottom + 4 }; };
  const upAt = (e: MouseEvent, w: number) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); return { x: Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)), y: r.top - 6 }; };
  const acctLabel = t?.accounts.find((a) => a.id === t.active?.account)?.orgs.find((o) => o.id === t.active?.org)?.name ?? "Personal";
  const userName = t?.accounts[0]?.user.name ?? t?.accounts[0]?.user.email ?? "You";
  const onMenu = (m: MenuAt) => setEntryMenu(m);
  // Favourites: pinned entries, then the person's pinned apps, as many as the sidebar's height has room for (state/launcherModel.ts
  // `pinSlots`). Everything else is behind "All apps", whose count is the apps not shown here.
  const stored = launcher.pinned.value;
  const apps_ = launcherApps.value;
  const grid = sidebarApps(apps_, stored, Math.max(0, appSlots.value - pins.length));
  const row = sidebarApps(apps_, stored, 7);
  const railRoom = Math.max(3, Math.min(12, Math.floor((winH.value - 300) / 34)));
  const rail_ = sidebarApps(apps_, stored, railRoom);
  const favApps = grid.shown;
  const allBtn = (hidden: number) => (
    <>
      <Icon name="grid" size={15} />
      {hidden > 0 && <span class="cnt num" aria-hidden="true">{hidden > 99 ? "99+" : hidden}</span>}
    </>
  );
  const hiddenLabel = (n: number) => (n > 0 ? `All apps, ${n} not pinned` : "All apps");

  const dragResize = (e: PointerEvent) => {
    e.preventDefault();
    cancelResize.current?.();
    const el = e.currentTarget as HTMLElement;
    const sx = e.clientX, w0 = sidebarWidth.value;
    try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    sidebarResizing.value = true;
    let candidate = w0;
    const move = (ev: PointerEvent) => { candidate = w0 + ev.clientX - sx; sidebarWidth.value = Math.max(200, Math.min(320, candidate)); };
    const cleanup = () => { cancelResize.current = undefined; el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", cancel); el.removeEventListener("lostpointercapture", cancel); };
    const up = (ev: PointerEvent) => { move(ev); cleanup(); batch(() => { if (candidate < 160) { sidebarWidth.value = w0; sidebarHidden.value = true; } sidebarResizing.value = false; }); };
    const cancel = () => { cleanup(); batch(() => { sidebarWidth.value = w0; sidebarResizing.value = false; }); };
    cancelResize.current = cancel;
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", cancel); el.addEventListener("lostpointercapture", cancel);
  };

  return (
    <aside ref={root} onMouseEnter={rail || peek ? onPeekEnter : undefined} onMouseDown={rail ? onPeekCancel : undefined} onMouseLeave={rail || peek ? (event) => onPeekLeave?.(event, !!((menu || entryMenu) && document.activeElement?.closest('[role=menu]'))) : undefined} onFocusOut={peek ? (event) => { if (!((menu || entryMenu) && event.relatedTarget instanceof Element && event.relatedTarget.closest('[role=menu]'))) onPeekBlur?.(event); } : undefined} tabIndex={sheet ? -1 : undefined} data-tint={sidebarTint.value} class={`sidebar l-${lay}${sheet ? " sheet" : ""}${rail ? " rail" : ""}${GLASS && !sheet ? " glass" : ""}`} aria-label="Sidebar">
      <div class={`drag${TRAFFIC ? " traffic" : ""}`} onMouseDown={windowDrag}>
        {!rail && (
          <>
            <button type="button" class="ctx-btn" aria-haspopup="menu" aria-expanded={menu?.kind === "ctx"} aria-label={`Workspace: ${label.workspace}. Switch workspace`} onClick={(e) => setMenu({ kind: "ctx", ...at(e as any) })}>
              <WorkspaceMosaic seed={t?.active?.workspace ?? label.workspace} index={workspaceOrder.value.get(t?.active?.workspace ?? "") ?? 0} size={28} />
              <span class="t">{label.workspace}</span>
              <svg class="chev" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 6L8 3.5 10.5 6M5.5 10L8 12.5 10.5 10" /></svg>
            </button>
            <span class="window-drag-space" />
            <button type="button" class="sb-ib" aria-haspopup="menu" aria-expanded={menu?.kind === "layout"} aria-label="Sidebar menu: layout" title="Sidebar layout" onClick={(e) => setMenu({ kind: "layout", ...at(e as any, -230) })}><Icon name="more" size={15} /></button>
          </>
        )}
      </div>

      {rail ? (
        <div class="sb-top">
          <IconButton icon="search" label="Search, open or ask" onClick={() => { paletteOpen.value = true; }} />
          <div class="app-row" role="toolbar" aria-label="Apps">
            {rail_.shown.map((a) => <AppButton key={a.id} a={a} />)}
            <button type="button" class="app-btn" aria-label={hiddenLabel(rail_.hidden.length)} title={shortcutTitle("All apps", "Mod+Shift+A")} aria-haspopup="dialog" aria-expanded={launcherOpen.value} onClick={openLauncher}>{allBtn(rail_.hidden.length)}</button>
          </div>
          <IconButton icon="sidebar" label="Show sidebar" onClick={() => { sidebarSheet.value = true; }} />
          <IconButton icon="layers" label={`Workspace: ${label.workspace}. Switch workspace`} onClick={(e) => setMenu({ kind: "ctx", ...at(e as any, 40) })} />
        </div>
      ) : (
        <div class="sb-top">
          <button type="button" class="search-pill" onClick={() => { sidebarSheet.value = false; paletteOpen.value = true; }} aria-label={shortcutTitle("Search, open or ask", "Mod+K")}>
            <Icon name="search" size={13} /><span class="t">Search, open or ask</span><span class="kbd">{formatShortcut("Mod+K")}</span>
          </button>
          {lay === "day" && <DayHeader />}
          {lay === "browser" && (favApps.length + pins.length > 0) && (
            <div class="sb-pins" role="toolbar" aria-label="Favourites and apps">
              {pins.map((e) => <PinButton key={`${e.appId}/${e.id}`} e={e} />)}
              {favApps.map((a) => <AppButton key={a.id} a={a} big />)}
            </div>
          )}
          {lay === "browser" && apps_.length > 0 && (
            <button type="button" class="sb-allapps" aria-haspopup="dialog" aria-expanded={launcherOpen.value} aria-label={hiddenLabel(grid.hidden.length)} onClick={openLauncher}>
              <Icon name="grid" size={14} /><span class="t">All apps</span>
              {grid.hidden.length > 0 && <span class="n num" aria-hidden="true">{grid.hidden.length}</span>}
            </button>
          )}
        </div>
      )}

      <nav class="sb-scroll" aria-label={lay === "day" ? "Today" : lay === "stacks" ? "Stacks" : "Tabs and items"}>
        {rail ? present(entries.value, now.value).filter((e) => e.kind === "tab").map((e) => (
          <button key={keyOf(e)} type="button" class={`app-btn${e.selected ? " sel" : ""}`} title={e.title} aria-label={e.title} aria-current={e.selected ? "true" : undefined} onClick={() => void sidebarCommand(e, "activate")} onContextMenu={(event) => { event.preventDefault(); onMenu({ e, x: event.clientX, y: event.clientY }); }} onKeyDown={(event) => { if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) { event.preventDefault(); const r = event.currentTarget.getBoundingClientRect(); onMenu({ e, x: r.left, y: r.bottom }); } }}>
            <EntryIcon e={e} />{e.state?.unread && <span class="dot" role="img" aria-label="Unread" />}{e.state?.audible && <span class="sb-meta" aria-label="Playing audio"><Icon name="speaker" size={10} /></span>}
          </button>
        )) : lay === "day" ? <DayList onMenu={onMenu} /> : lay === "stacks" ? <StacksList onMenu={onMenu} /> : lay === "zero" ? <InboxList onMenu={onMenu} /> : lay === "sites" ? <SitesList onMenu={onMenu} /> : <ArcList onMenu={onMenu} />}
      </nav>

      {!rail && <SidebarWidgets />}
      {!rail && <SidePanel />}
      {!rail && <RunCard />}

      {!rail && lay !== "browser" && apps_.length > 0 && (
        <div class="sb-apps" role="toolbar" aria-label="Apps">
          {row.shown.map((a) => <AppButton key={a.id} a={a} />)}
          <button type="button" class="app-btn" aria-label={hiddenLabel(row.hidden.length)} title={shortcutTitle("All apps", "Mod+Shift+A")} aria-haspopup="dialog" aria-expanded={launcherOpen.value} onClick={openLauncher}>{allBtn(row.hidden.length)}</button>
        </div>
      )}

      <SidebarStatus rail={rail} />
      <div class="sb-foot">
        <IconButton icon="agent" label="Agent" onClick={toAgent} />
        <IconButton icon="grid" label="Library" onClick={() => openCore("library")} />
        <IconButton icon="gear" label="Settings" onClick={() => openCore("settings")} />
        {!rail && <span class="grow" />}
        <button type="button" class="acct-btn" aria-haspopup="menu" aria-expanded={menu?.kind === "acct"} aria-label={`Account and organisation: ${acctLabel}`} onClick={(e) => setMenu({ kind: "acct", ...upAt(e as any, 290) })}>
          <Avatar name={userName} size={20} />
          {/* A local workspace is already named in the card at the top: here the person is, not "Personal" a second time. */}
          {!rail && <><span class="t">{t?.active?.account ? acctLabel : userName}</span><Icon name="down" size={11} color="var(--sb-label3)" /></>}
        </button>
      </div>

      {!sheet && !rail && <div class="sb-grip" role="separator" aria-orientation="vertical" aria-label="Resize sidebar" tabIndex={0} onPointerDown={dragResize as any}
        onKeyDown={(e) => { if (e.key === "ArrowLeft") sidebarWidth.value = Math.max(200, sidebarWidth.value - 16); if (e.key === "ArrowRight") sidebarWidth.value = Math.min(320, sidebarWidth.value + 16); }}
        onDblClick={() => { sidebarWidth.value = SIDEBAR_WIDTH_DEFAULT; }} />}

      <span class="sr-only" role="status" aria-live="polite">{sbAnnounce.value}</span>
      {menu?.kind === "ctx" && <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
      {menu?.kind === "acct" && <AccountMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
      {menu?.kind === "layout" && <LayoutMenu x={Math.max(8, menu.x)} y={menu.y} onClose={() => setMenu(null)} />}
      {entryMenu && !entryMenu.snooze && <EntryMenu m={entryMenu} snooze={lay === "day" || lay === "zero"} onClose={() => setEntryMenu(null)} onSnooze={(m) => setEntryMenu(m)} />}
      {entryMenu?.snooze && <SnoozeMenu e={entryMenu.e} x={entryMenu.x} y={entryMenu.y} onClose={() => setEntryMenu(null)} />}
    </aside>
  );
}
