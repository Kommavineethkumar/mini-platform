// Sidebar (S1): search pill, app row, context switcher, open views / recents, panel slot, run card, footer.
import { useState } from "preact/hooks";
import { AppIcon, Avatar, Icon, IconButton, MenuItem, MenuSep, Popover, Spinner } from "@mini/kit";
import type { InstalledApp } from "@mini/types";
import { api, type SessionInfo } from "../api/client";
import { ISLAND_LABEL } from "../state/island";
import { CORE, sidePanelOf, type ViewItem } from "../state/layout";
import {
  activeLabel, apps, askConfirm, badges, closeView, contexts, contextFor, dragging, focusView, focused, island, islands, itemTitle, launchable, layout, newWorkspaceOpen, openCore, openView,
  paletteOpen, recents, sessions, signOut, sidebarMode, sidebarSheet, sidebarWidth, slotsOf, switchContext, toast,
} from "../state/store";
import { ViewBody, PaneHeader, dropHoverSignal } from "./Panes";
import { pageIcon, pageTitle } from "../state/pages";

const ALL_ICON: Record<string, string> = { browser: "globe", agent: "agent", developer: "term", productivity: "note", communication: "mail", data: "db", admin: "org", other: "box" };
const iconFor = (a: InstalledApp) => ALL_ICON[a.manifest.category ?? ""] ?? "box";

function openApp(app: InstalledApp) {
  const it = layout.value.items.find((i) => i.appId === app.id);
  if (it) focusView(it.id); else openView({ appId: app.id });
}

// ---------------------------------------------------------------- context switcher
function ContextMenu({ x, y, onClose }: { x: number; y: number; onClose: () => void }) {
  const t = contexts.value;
  const act = t?.active;
  const go = (c: Parameters<typeof contextFor>[0]) => () => { onClose(); if (c.workspace !== act?.workspace || c.project !== act?.project) void switchContext(contextFor(c)); };
  return (
    <Popover x={x} y={y} width={284} onClose={onClose} label="Switch workspace">
      <div class="sb-sec" style={{ padding: "6px 8px 2px" }}>Local</div>
      {t?.local.map((w) => <MenuItem key={w.id} icon="laptop" check={act?.workspace === w.id} sub={w.folder ? undefined : undefined} onClick={go({ workspace: w.id })}>{w.name}</MenuItem>)}
      {t?.accounts.map((a) => (
        <div key={a.id}>
          <MenuSep />
          <div class="sb-sec" style={{ padding: "4px 8px 2px" }}><span class="grow" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.user.email}</span>{a.status && a.status !== "ok" && a.status !== "connected" && <span style={{ color: "var(--warn-ink)", fontWeight: 500 }}>{a.status}</span>}</div>
          {a.orgs.map((o) => (
            <div key={o.id}>
              <div style={{ padding: "6px 8px 2px", fontSize: 12, display: "flex", alignItems: "center", gap: 6 }}><Icon name="org" size={13} /><b style={{ fontWeight: 600 }}>{o.name}</b><span class="muted">{o.role}</span></div>
              {o.workspaces.map((w) => (
                <div key={w.id}>
                  <MenuItem icon="layers" indent={10} check={act?.workspace === w.id && !act?.project} onClick={go({ account: a.id, org: o.id, workspace: w.id })}>{w.name}</MenuItem>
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
      <div class="sb-sec cap" style={{ padding: "6px 10px 4px", textTransform: "uppercase", letterSpacing: ".06em", fontSize: 11 }}>{t?.accounts.length ? `Signed in as ${name}` : "This Mac"}</div>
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

// ---------------------------------------------------------------- rows
function ViewRow({ item }: { item: ViewItem }) {
  const t = itemTitle(item);
  const st = islands.value[item.appId];
  const isFocus = focused.value?.id === item.id;
  return (
    <div class="vr" style={{ position: "relative" }}>
      <button type="button" class="sb-row" aria-current={isFocus ? "true" : undefined} onClick={() => focusView(item.id)} title={`${t.app}${t.title ? ` · ${t.title}` : ""}`}>
        <span style={{ display: "flex", color: item.appId === CORE ? "var(--muted)" : "var(--ink)" }}>
          {item.appId === CORE ? <Icon name={pageIcon(item.viewId)} size={14} /> : <AppIcon src={api.iconUrl(item.appId)} size={14} fallback={t.icon} />}
        </span>
        <span class="t">{t.title || t.app}</span>
        <span class="r hide-hover" style={{ color: st?.kind === "working" || st?.kind === "needs" ? "var(--agent-ink)" : undefined }}>{item.slot === "dock" ? "Dock" : st && st.kind !== "rest" ? ISLAND_LABEL[st.kind] : ""}</span>
      </button>
      <button type="button" class="x" aria-label={`Close ${t.title || t.app}`} onClick={() => closeView(item.id)} style={{ position: "absolute", right: 6, top: 4 }}><Icon name="x" size={12} /></button>
    </div>
  );
}

/** A running session (a terminal) of an app; opens or focuses that app. */
function SessionRow({ s }: { s: SessionInfo }) {
  const app = apps.value.find((a) => a.id === s.appId);
  const go = () => { const it = layout.value.items.find((i) => i.appId === s.appId); if (it) focusView(it.id); else openView({ appId: s.appId }); };
  return (
    <button type="button" class="sb-row" onClick={go} title={`${s.title}${app ? ` · ${app.manifest.name}` : ""}`}>
      <span style={{ display: "flex", color: "var(--muted)" }}><Icon name="term" size={14} /></span>
      <span class="t">{s.title}</span>
      <span class="r" style={{ color: "var(--ok-ink, var(--muted))" }}>Running</span>
    </button>
  );
}

function RecentRow({ appId, viewId, params }: { appId: string; viewId: string; params?: unknown }) {
  const app = apps.value.find((a) => a.id === appId);
  const label = appId === CORE ? pageTitle(viewId) : app ? `${app.manifest.name}${app.manifest.views.find((v) => v.id === viewId && v.title !== app.manifest.name)?.title ? ` · ${app.manifest.views.find((v) => v.id === viewId)!.title}` : ""}` : appId;
  return (
    <button type="button" class="sb-row" onClick={() => openView({ appId, viewId, params })} title={`Reopen ${label}`}>
      <span style={{ display: "flex", color: "var(--muted)" }}>{appId === CORE ? <Icon name={pageIcon(viewId)} size={14} /> : <AppIcon src={api.iconUrl(appId)} size={14} fallback="box" />}</span>
      <span class="t" style={{ color: "var(--muted)" }}>{label}</span>
      <span class="r">Reopen</span>
    </button>
  );
}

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

// ---------------------------------------------------------------- the sidebar
export function Sidebar({ sheet }: { sheet?: boolean }) {
  const mode = sheet ? "full" : sidebarMode.value;
  const rail = mode === "rail";
  const [menu, setMenu] = useState<{ kind: "ctx" | "acct" | "apps"; x: number; y: number } | null>(null);
  const t = contexts.value;
  const label = activeLabel.value;
  const apps_ = launchable.value;
  const shown = apps_.slice(0, 6);
  const focusApp = focused.value?.appId;
  const open = layout.value.items.filter((i) => i.slot !== "sidebar-panel");
  const reopen = recents.value.filter((r) => !layout.value.items.some((i) => i.appId === r.appId && i.viewId === r.viewId)).slice(0, 4);
  const at = (e: MouseEvent, dx = 0) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); return { x: r.left + dx, y: r.bottom + 4 }; };
  const upAt = (e: MouseEvent, w: number) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); return { x: Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)), y: r.top - 6 }; };
  const acctLabel = t?.accounts.find((a) => a.id === t.active?.account)?.orgs.find((o) => o.id === t.active?.org)?.name ?? "Personal";
  const userName = t?.accounts[0]?.user.name ?? t?.accounts[0]?.user.email ?? "You";

  const dragResize = (e: PointerEvent) => {
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    const sx = e.clientX, w0 = sidebarWidth.value;
    try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const move = (ev: PointerEvent) => { sidebarWidth.value = Math.max(200, Math.min(320, w0 + ev.clientX - sx)); };
    const up = () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); };
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", up);
  };

  return (
    <aside class={`sidebar${sheet ? " sheet" : ""}${rail ? " rail" : ""}`} aria-label="Sidebar" style={sheet ? undefined : undefined}>
      <div class="drag" />
      <div class="sb-top">
        {rail ? (
          <IconButton icon="search" label="Search, open or ask" onClick={() => { paletteOpen.value = true; }} />
        ) : (
          <button type="button" class="search-pill" onClick={() => { sidebarSheet.value = false; paletteOpen.value = true; }} aria-label="Search, open or ask (⌘K)">
            <Icon name="search" size={14} /><span class="t">Search, open or ask</span><span class="kbd">⌘K</span>
          </button>
        )}
        <div class="app-row" role="toolbar" aria-label="Apps">
          {shown.map((a) => (
            <button key={a.id} type="button" class="app-btn" aria-label={a.manifest.name} title={a.manifest.name} aria-pressed={focusApp === a.id} onClick={() => openApp(a)}>
              <AppIcon src={api.iconUrl(a.id)} size={15} fallback={iconFor(a)} />
              {((islands.value[a.id] && islands.value[a.id]!.kind !== "rest") || badges.value[a.id]) && <span class="dot" role="img" aria-label="Needs attention" />}
            </button>
          ))}
          <button type="button" class="app-btn" aria-label="All apps" title="All apps" aria-haspopup="menu" onClick={(e) => setMenu({ kind: "apps", ...at(e as any, rail ? 36 : 0) })}><Icon name="grid" size={15} /></button>
        </div>
        {!rail && (
          <div class="ctx-row">
            <button type="button" class="ctx-btn" aria-haspopup="menu" aria-label={`Workspace: ${label.workspace}. Switch workspace`} onClick={(e) => setMenu({ kind: "ctx", ...at(e as any) })}>
              <span class="t">{label.workspace}</span><Icon name="down" size={12} color="var(--muted)" />
            </button>
            <span style={{ flex: 1 }} />
            <IconButton icon="plus" label="New local workspace" onClick={() => { newWorkspaceOpen.value = true; }} />
          </div>
        )}
        {rail && <IconButton icon="layers" label={`Workspace: ${label.workspace}. Switch workspace`} onClick={(e) => setMenu({ kind: "ctx", ...at(e as any, 40) })} />}
      </div>

      <nav class="sb-scroll" aria-label="Open views">
        {!rail && (
          <>
            {open.length > 0 && <div class="sb-sec"><span class="grow">Views</span></div>}
            {open.map((it) => <ViewRow key={it.id} item={it} />)}
            {sessions.value.length > 0 && <div class="sb-sec"><span class="grow">Sessions</span></div>}
            {sessions.value.map((x) => <SessionRow key={x.id} s={x} />)}
            {reopen.length > 0 && <div class="sb-sec"><span class="grow">Recent</span></div>}
            {reopen.map((r) => <RecentRow key={`${r.appId}/${r.viewId}`} {...r} />)}
          </>
        )}
      </nav>

      {!rail && <SidePanel />}
      {!rail && <RunCard />}

      <div class="sb-foot">
        <IconButton icon="grid" label="Library" onClick={() => openCore("library")} />
        <IconButton icon="gear" label="Settings" onClick={() => openCore("settings")} />
        {!rail && <span style={{ flex: 1 }} />}
        <button type="button" class="acct-btn" aria-haspopup="menu" aria-label={`Account and organisation: ${acctLabel}`} onClick={(e) => setMenu({ kind: "acct", ...upAt(e as any, 290) })}>
          <Avatar name={userName} size={20} />
          {!rail && <><span class="t">{acctLabel}</span><Icon name="down" size={11} color="var(--muted)" /></>}
        </button>
      </div>

      {!sheet && !rail && <div class="sb-grip" role="separator" aria-orientation="vertical" aria-label="Resize sidebar" tabIndex={0} onPointerDown={dragResize as any}
        onKeyDown={(e) => { if (e.key === "ArrowLeft") sidebarWidth.value = Math.max(200, sidebarWidth.value - 16); if (e.key === "ArrowRight") sidebarWidth.value = Math.min(320, sidebarWidth.value + 16); }}
        onDblClick={() => { sidebarWidth.value = 238; }} />}

      {menu?.kind === "ctx" && <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
      {menu?.kind === "acct" && <AccountMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
      {menu?.kind === "apps" && (
        <Popover x={menu.x} y={menu.y} width={240} onClose={() => setMenu(null)} label="All apps">
          {apps_.length === 0 && <div class="muted" style={{ padding: "6px 8px", fontSize: 12.5 }}>No apps are installed in this workspace.</div>}
          {apps_.map((a) => <MenuItem key={a.id} icon={iconFor(a)} onClick={() => { setMenu(null); openApp(a); }}>{a.manifest.name}</MenuItem>)}
          <MenuSep />
          <MenuItem icon="grid" onClick={() => { setMenu(null); openCore("library"); }}>Library…</MenuItem>
        </Popover>
      )}
    </aside>
  );
}
