// Shared pieces of the core sidebar: entry icons, entry rows (with lineage), section headers and menus.
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { AppIcon, Icon, MenuItem, MenuSep, Popover, Spinner } from "@mini/kit";
import { api, hostUrl } from "../../api/client";
import { folded, now, toggleFold } from "../../state/sidebar";
import { domainOf, keyOf, snoozeChoices, type Node, type SbEntry } from "../../state/sidebarModel";
import { sidebarCommand } from "./commands";
import { Spark } from "./Spark";
import { dropOnRow, endDrag, keyMove, leave, overRow, sbDrag, sbDrop, startDrag } from "./dnd";

/** SF Symbols' moon, for snoozing (the kit has no moon). */
export function Moon({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width={1.45} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style={{ flex: "none" }}>
      <path d="M13.2 9.6A5.6 5.6 0 0 1 6.4 2.8a5.6 5.6 0 1 0 6.8 6.8z" />
    </svg>
  );
}

const KIND_ICON: Record<string, string> = { tab: "globe", task: "check", session: "term", chat: "agent", run: "zap", item: "note" };

/** An entry's icon: its own (data: or package path), else the app's icon for app things, else a kind glyph. */
export function EntryIcon({ e, size = 16 }: { e: SbEntry; size?: number }) {
  const src = e.icon?.startsWith("data:") ? e.icon : e.iconUrl ? `${hostUrl().replace(/\/$/, "")}${e.iconUrl}` : undefined;
  const glyph = KIND_ICON[e.kind] ?? "box";
  return (
    <span class="sb-fw" style={{ width: size, height: size }}>
      {src ? <img src={src} alt="" width={size} height={size} draggable={false} />
        : e.kind === "tab" ? <Icon name="globe" size={size} color="var(--sb-label2)" />
        : <AppIcon src={api.iconUrl(e.appId)} size={size} fallback={glyph} />}
      {e.state?.agent && <i class="sb-fb" aria-hidden="true"><Icon name="zap" size={7} color="var(--on-badge)" stroke={2} /></i>}
    </span>
  );
}

/** Right-hand state of a row: spinner, audible, badge, unread dot. */
function Meta({ e }: { e: SbEntry }) {
  const s = e.state ?? {};
  return (
    <>
      {e.spark && <Spark s={e.spark} />}
      {s.loading && <Spinner size={10} color={s.agent ? "var(--agent)" : "var(--sb-label2)"} />}
      {s.audible && <span class="sb-gly acc" title="Playing audio"><Icon name="speaker" size={13} /></span>}
      {s.badge !== undefined && s.badge !== 0 && s.badge !== "" && <span class="sb-meta num">{s.badge}</span>}
      {s.unread && !s.badge && <span class="sb-dot" role="img" aria-label="Unread" />}
    </>
  );
}

export interface MenuAt { e: SbEntry; x: number; y: number; snooze?: boolean }

/** An entry row: a button (activate), hover buttons (snooze, close) and its children (lineage). */
export function EntryRow({ node, level = 0, onMenu, snooze, meta, metaLabel, dim, sibs = "root" }: { node: Node; level?: number; onMenu: (m: MenuAt) => void; snooze?: boolean; meta?: ComponentChildren; metaLabel?: string; dim?: boolean; /** The list this row reorders within (Alt+↑ / Alt+↓). */ sibs?: string }) {
  const e = node.entry;
  const key = keyOf(e);
  const [open, setOpen] = useState(true);
  const kids = node.children;
  const closable = e.kind === "tab" || e.kind === "session";
  const sub = e.kind === "tab" ? domainOf(e.url) : e.subtitle;
  const label = [e.title, sub, e.badge, e.state?.agent ? "agent" : "", e.state?.audible ? "playing audio" : "", e.state?.loading ? "loading" : "", e.state?.unread ? "unread" : "", e.state?.badge ? `badge ${e.state.badge}` : "", metaLabel].filter(Boolean).join(", ");
  return (
    <>
      <div class={`sb-item${e.selected ? " sel" : ""}${dim ? " dim" : ""}${e.redacted ? " redacted" : ""}${sbDrag.value && keyOf(sbDrag.value) === key ? " lifting" : ""}`} style={{ "--l": level }} data-entry={key} data-sibs={sibs} data-redacted={e.redacted ? "true" : undefined}
        data-drop={sbDrop.value?.key === key ? sbDrop.value.pos : undefined} draggable={!e.redacted}
        onDragStart={(ev) => { ev.stopPropagation(); startDrag(e, ev); }} onDragEnd={endDrag}
        onDragOver={(ev) => overRow(e, ev, ev.currentTarget as HTMLElement)} onDragLeave={(ev) => leave(key, ev)} onDrop={(ev) => dropOnRow(e, ev, ev.currentTarget as HTMLElement)}
        onContextMenu={(ev) => { ev.preventDefault(); onMenu({ e, x: ev.clientX, y: ev.clientY }); }}>
        {kids.length > 0 && (
          <button type="button" class="sb-disc" aria-label={open ? `Fold ${e.title}` : `Unfold ${e.title}`} aria-expanded={open} onClick={() => setOpen(!open)}>
            <Icon name="right" size={10} stroke={2} style={{ transform: open ? "rotate(90deg)" : undefined }} />
          </button>
        )}
        <button type="button" class="sb-r" aria-current={e.selected ? "true" : undefined} aria-label={label} title={sub ? `${e.title}\n${sub}` : e.title}
          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
          onKeyDown={(ev) => { if (keyMove(e, ev)) return; if (ev.key === "ContextMenu" || (ev.shiftKey && ev.key === "F10")) { ev.preventDefault(); const r = ev.currentTarget.getBoundingClientRect(); onMenu({ e, x: r.left, y: r.bottom }); } }}
          onClick={() => void sidebarCommand(e, "activate")}>
          <EntryIcon e={e} />
          <span class="t">{e.title}</span>
          <span class="sb-right">{meta}{e.badge && <span class="sb-engine-badge" title={e.badge}>{e.badge}</span>}<Meta e={e} /></span>
        </button>
        <span class="sb-hov">
          {snooze && <button type="button" class="sb-x" aria-label={`Snooze ${e.title}`} title="Snooze" onClick={(ev) => { const r = (ev.currentTarget as HTMLElement).getBoundingClientRect(); onMenu({ e, x: r.left, y: r.bottom + 4, snooze: true }); }}><Moon size={12} /></button>}
          {closable && <button type="button" class="sb-x" aria-label={`Close ${e.title}`} title="Close" onClick={() => void sidebarCommand(e, "close")}><Icon name="x" size={11} stroke={1.7} /></button>}
          {!closable && !snooze && (e.actions?.length ?? 0) > 0 && <button type="button" class="sb-x" aria-label={`More for ${e.title}`} title="More" onClick={(ev) => { const r = (ev.currentTarget as HTMLElement).getBoundingClientRect(); onMenu({ e, x: r.left, y: r.bottom + 4 }); }}><Icon name="more" size={12} /></button>}
        </span>
      </div>
      {open && kids.map((k) => <EntryRow key={keyOf(k.entry)} node={k} level={level + 1} onMenu={onMenu} snooze={snooze} dim={dim} sibs={`kids:${key}`} />)}
    </>
  );
}

/** A collapsible section header ("Chats and runs  4"). */
export function SectionHead({ id, title, count, icon, children, defaultOpen = true }: { id: string; title: string; count?: number; icon?: string; children?: ComponentChildren; defaultOpen?: boolean }) {
  const isOpen = defaultOpen ? !folded.value.has(id) : folded.value.has(`open:${id}`);
  return (
    <div class="sb-secrow">
      <button type="button" class="sb-sechead" aria-expanded={isOpen} onClick={() => toggleFold(defaultOpen ? id : `open:${id}`)}>
        {icon && <Icon name={icon} size={13} />}
        <span class="grow">{title}</span>
        <Icon name="right" size={9} stroke={2} style={{ transform: isOpen ? "rotate(90deg)" : undefined }} />
        {count !== undefined && <span class="sb-meta num">{count}</span>}
      </button>
      {children}
    </div>
  );
}

export function useOpen(id: string, defaultOpen = true) {
  return defaultOpen ? !folded.value.has(id) : folded.value.has(`open:${id}`);
}

/** The snooze menu (direction 06). */
export function SnoozeMenu({ e, x, y, onClose }: { e: SbEntry; x: number; y: number; onClose: () => void }) {
  const choices = snoozeChoices(now.value);
  return (
    <Popover x={x} y={y} width={232} onClose={onClose} label="Snooze until">
      <div class="sb-mh">Snooze Until</div>
      {choices.map((c) => (
        <MenuItem key={c.id} icon={c.icon} shortcut={c.hint} onClick={() => { onClose(); void sidebarCommand(e, "snooze", { until: c.until }); }}>{c.label}</MenuItem>
      ))}
    </Popover>
  );
}

/** Right-click menu: the app's own actions, then Snooze (Day) and Close. */
export function EntryMenu({ m, onClose, onSnooze, snooze }: { m: MenuAt; onClose: () => void; onSnooze: (m: MenuAt) => void; snooze?: boolean }) {
  const e = m.e;
  const acts = e.actions ?? [];
  return (
    <Popover x={m.x} y={m.y} width={220} onClose={onClose} label={e.title}>
      <MenuItem icon="popout" onClick={() => { onClose(); void sidebarCommand(e, "activate"); }}>Open</MenuItem>
      {acts.length > 0 && <MenuSep />}
      {acts.map((a) => <MenuItem key={a.id} danger={a.destructive} onClick={() => { onClose(); void sidebarCommand(e, "action", { action: a.id }); }}>{a.label}</MenuItem>)}
      {(snooze || e.kind === "tab") && <><MenuSep /><MenuItem icon="clock" onClick={() => { onClose(); onSnooze({ ...m, snooze: true }); }}>Snooze…</MenuItem></>}
      {(e.kind === "tab" || e.kind === "session") && <MenuItem icon="x" onClick={() => { onClose(); void sidebarCommand(e, "close"); }}>Close</MenuItem>}
    </Popover>
  );
}
