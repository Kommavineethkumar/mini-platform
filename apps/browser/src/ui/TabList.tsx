// The tab list (sidebar view): pinned, groups, loose tabs, private section. Drag to reorder or into groups.
import { useState } from "preact/hooks";
import { Icon, IconButton, MenuItem, MenuSep } from "@mini/kit";
import { sections } from "../core/tabs";
import type { Group, Tab } from "../core/types";
import { dispatch, tabs, uid } from "../state";
import { activate, addToNewGroup, closeTab, duplicateTab, newTab, pinTab, sleepNow, useOverlay } from "../tabActions";
import { Popup, SiteTile, titleOf } from "./common";

export function TabList({ selectedId }: { selectedId: string | null }) {
  const s = tabs.value;
  const sec = sections(s);
  const [menu, setMenu] = useState<{ tab: Tab; x: number; y: number } | null>(null);
  const [dropBefore, setDropBefore] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  useOverlay(!!menu);

  const rowProps = (t: Tab) => ({
    draggable: true,
    onDragStart: (e: DragEvent) => { e.dataTransfer?.setData("text/plain", t.id); if (e.dataTransfer) e.dataTransfer.effectAllowed = "move"; },
    onDragOver: (e: DragEvent) => { e.preventDefault(); setDropBefore(t.id); },
    onDragLeave: () => setDropBefore((d) => (d === t.id ? null : d)),
    onDrop: (e: DragEvent) => { e.preventDefault(); setDropBefore(null); const id = e.dataTransfer?.getData("text/plain"); if (id && id !== t.id) void dispatch({ type: "move", id, beforeId: t.id }); },
  });

  const row = (t: Tab, indent = 8) => (
    <div class={`row ${dropBefore === t.id ? "drop" : ""} ${t.sleeping ? "sleeping" : ""}`} aria-current={t.id === selectedId ? "page" : undefined} style={{ paddingLeft: indent }}
      onContextMenu={(e: MouseEvent) => { e.preventDefault(); setMenu({ tab: t, x: Math.min(e.clientX, innerWidth - 210), y: Math.min(e.clientY, innerHeight - 260) }); }}
      {...rowProps(t)}>
      <button type="button" class="tl-btn" onClick={() => activate(t.id)} title={t.url} aria-label={titleOf(t) + (t.agent ? " (agent tab)" : "") + (t.private ? " (private)" : "") + (t.sleeping ? " (sleeping)" : "")}>
        {t.private ? <span style={{ color: "var(--private)", display: "flex" }}><Icon name="eyeoff" size={14} /></span> : <SiteTile url={t.url} title={t.title} />}
        <span class="t" style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: t.sleeping ? "var(--muted)" : "var(--ink)" }}>{titleOf(t)}</span>
      </button>
      <span class="meta" style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11.5, color: "var(--muted)" }}>
        {t.sleeping && <span title="Sleeping: wakes when you click it"><Icon name="clock" size={12} /></span>}
        {t.agent && <span title={t.control === "person" ? "Agent tab (you took over)" : "Agent tab"} style={{ color: "var(--agent)", display: "flex" }}><Icon name="agent" size={13} /></span>}
        {t.pinned && <Icon name="pin" size={12} />}
      </span>
      <span class="acts">
        <IconButton icon="more" label={`Options for ${titleOf(t)}`} size={13} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ tab: t, x: Math.min(r.left, innerWidth - 210), y: Math.min(r.bottom + 2, innerHeight - 260) }); }} />
        <IconButton icon="x" label={`Close ${titleOf(t)}`} size={13} onClick={() => closeTab(t.id)} />
      </span>
    </div>
  );

  const groupHead = (g: Group, n: number) => (
    <div class="row" style={{ paddingLeft: 8 }}
      onDragOver={(e: DragEvent) => e.preventDefault()}
      onDrop={(e: DragEvent) => { e.preventDefault(); const id = e.dataTransfer?.getData("text/plain"); if (id) void dispatch({ type: "setGroup", id, group: g.id }); }}>
      <button type="button" class="tl-btn" aria-expanded={!g.collapsed} onClick={() => dispatch({ type: "toggleGroup", id: g.id })}>
        <span style={{ width: 10, height: 10, borderRadius: 3, background: g.color, flex: "none" }} />
        {editing === g.id ? (
          <input class="inp" autoFocus value={g.name} style={{ height: 22, padding: "0 6px" }} aria-label="Group name"
            onClick={(e) => e.stopPropagation()}
            onInput={(e) => dispatch({ type: "renameGroup", id: g.id, name: (e.target as HTMLInputElement).value || g.name })}
            onBlur={() => setEditing(null)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === "Escape") setEditing(null); }} />
        ) : <span class="t" style={{ fontWeight: 600, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} onDblClick={() => setEditing(g.id)}>{g.name}</span>}
        <span class="muted" style={{ fontSize: 11.5 }}>{n}</span>
        <span style={{ color: "var(--muted)", display: "flex" }}><Icon name={g.collapsed ? "right" : "down"} size={13} /></span>
      </button>
    </div>
  );

  return (
    <div class="tl" role="navigation" aria-label="Tabs">
      <div class="sec"><span style={{ flex: 1 }}>Tabs</span><IconButton icon="plus" label="New tab" onClick={() => newTab()} /></div>
      {sec.pinned.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, padding: "2px 2px 6px" }}>
          {sec.pinned.map((t) => (
            <button type="button" key={t.id} aria-label={`${titleOf(t)} (pinned)`} title={titleOf(t)} aria-current={t.id === selectedId ? "page" : undefined}
              onClick={() => activate(t.id)} onContextMenu={(e) => { e.preventDefault(); setMenu({ tab: t, x: Math.min(e.clientX, innerWidth - 210), y: Math.min(e.clientY, innerHeight - 260) }); }}
              style={{ width: 40, height: 36, border: 0, borderRadius: 10, background: "var(--raised)", boxShadow: t.id === selectedId ? "0 0 0 1.5px var(--ink)" : "var(--pill-shadow)", display: "flex", alignItems: "center", justifyContent: "center", padding: 0 }}>
              <SiteTile url={t.url} title={t.title} size={20} />
            </button>
          ))}
        </div>
      )}
      {sec.grouped.map(({ group, tabs: gt }) => (
        <div key={group.id}>
          {groupHead(group, gt.length)}
          {!group.collapsed && gt.map((t) => <div key={t.id}>{row(t, 20)}</div>)}
        </div>
      ))}
      {sec.loose.map((t) => <div key={t.id}>{row(t)}</div>)}
      {s.tabs.length === 0 && <div class="muted" style={{ padding: "8px", fontSize: 12.5 }}>No tabs open.</div>}

      {sec.priv.length > 0 && (
        <>
          <div class="sec"><span style={{ flex: 1, color: "var(--private)" }}>Private</span>
            <IconButton icon="eyeoff" label="Close all private tabs" color="var(--private)" onClick={() => dispatch({ type: "closePrivate" })} /></div>
          {sec.priv.map((t) => <div key={t.id}>{row(t)}</div>)}
        </>
      )}
      <div style={{ flex: 1 }} />
      <button type="button" class="row" onClick={() => newTab({ private: true })} style={{ border: 0, background: "transparent", color: "var(--private)", width: "100%", textAlign: "left" }}>
        <Icon name="eyeoff" size={14} /><span class="t">New private tab</span>
      </button>

      {menu && (
        <Popup label="Tab options" onClose={() => setMenu(null)} style={{ left: menu.x, top: menu.y, width: 200, position: "fixed" }}>
          <MenuItem icon="pin" onClick={() => { void pinTab(menu.tab.id, !menu.tab.pinned); setMenu(null); }}>{menu.tab.pinned ? "Unpin tab" : "Pin tab"}</MenuItem>
          <MenuItem icon="folder" onClick={() => { void addToNewGroup(menu.tab.id); setMenu(null); }}>Add to new group</MenuItem>
          {s.groups.filter((g) => g.id !== menu.tab.group).map((g) => (
            <MenuItem key={g.id} icon="folder" onClick={() => { void dispatch({ type: "setGroup", id: menu.tab.id, group: g.id }); setMenu(null); }}>{`Move to ${g.name}`}</MenuItem>
          ))}
          {menu.tab.group && <MenuItem icon="x" onClick={() => { void dispatch({ type: "setGroup", id: menu.tab.id, group: null }); setMenu(null); }}>Remove from group</MenuItem>}
          <MenuSep />
          <MenuItem icon="copy" onClick={() => { void duplicateTab(menu.tab.id); setMenu(null); }}>Duplicate</MenuItem>
          {!menu.tab.sleeping && menu.tab.id !== selectedId && !menu.tab.agent && <MenuItem icon="clock" onClick={() => { void sleepNow(menu.tab.id); setMenu(null); }}>Put to sleep</MenuItem>}
          <MenuItem icon="x" danger onClick={() => { void closeTab(menu.tab.id); setMenu(null); }}>Close tab</MenuItem>
          {menu.tab.group && s.groups.find((g) => g.id === menu.tab.group) && (
            <MenuItem icon="trash" danger onClick={() => { void dispatch({ type: "removeGroup", id: menu.tab.group! }); setMenu(null); }}>Ungroup all</MenuItem>
          )}
        </Popup>
      )}
    </div>
  );
}

void uid;
