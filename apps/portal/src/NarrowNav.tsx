// The Portal's nav parts. Wide pane: the folded Admin row under the side nav's organisation items, and "Find a page".
// Narrow pane (PTL-46, under 640 px): the side nav becomes a drill-down: the list of nav items with a › on each row;
// opening one shows it full width under a bar with a Back button that returns to the list. Admin is one row there that
// drills into its own list. An item with more than one section shows them as tabs under the bar (app.tsx).
import { Field, Icon, Kbd, ListRow } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { NavId, NavItem } from "./nav";
import { findPages, type FindHit } from "./navFind";
import type { SectionId } from "./perms";

export interface NarrowItem { id: NavId; label: string; icon: string }
export interface NarrowGroup { label: string; items: NarrowItem[] }

/** The one row standing for the Admin items: its badge is what waits there; opening it drills into the Admin list. */
export interface AdminRow { badge?: number; current: boolean; onOpen: () => void }

/** The nav items, grouped as the side nav is. The open one is marked current. `admin` adds the one Admin row. */
export function NarrowSectionList({ groups, current, badge, onOpen, admin, top }: {
  groups: NarrowGroup[]; current: NavId; badge: (id: NavId) => string | number | undefined; onOpen: (id: NavId) => void;
  admin?: AdminRow; top?: ComponentChildren;
}) {
  const trail = (b: string | number | undefined) => (
    <span class="portal-drill-trail">{b ? <span class="portal-drill-badge">{b}</span> : null}<Icon name="right" size={14} /></span>
  );
  return (
    <nav class="portal-drill" aria-label="Portal sections">
      {top}
      {groups.map((g) => (
        <section key={g.label} class="portal-drill-group" aria-label={g.label}>
          <h2 class="portal-drill-head">{g.label}</h2>
          <ul class="portal-drill-list">
            {g.items.map((x) => (
              <li key={x.id}>
                <ListRow icon={x.icon} title={x.label} selected={x.id === current} current="page" trail={trail(badge(x.id))} onClick={() => onOpen(x.id)} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {admin && (
        <ul class="portal-drill-list">
          <li>
            <ListRow icon="key" title="Admin" selected={admin.current} current="page" trail={trail(admin.badge)} onClick={admin.onOpen} />
          </li>
        </ul>
      )}
    </nav>
  );
}

/** The bar over an open page (or the Admin list): Back, then its name. */
export function NarrowSectionBar({ title, onBack, children }: { title: string; onBack: () => void; children?: ComponentChildren }) {
  return (
    <header class="portal-topbar">
      <button type="button" class="portal-drill-back" onClick={onBack} aria-label="Back to all sections">
        <Icon name="left" size={14} /><span>Sections</span>
      </button>
      <h1 class="portal-drill-title ell">{title}</h1>
      {children}
    </header>
  );
}

/** Moving between the list and a page replaces the control that was pressed, so focus goes on with the person: into the
 *  list, on the row they came from (the open page, or Admin), and into a page, on its Back button. Left alone when
 *  something else has focus, or when nothing of the drill-down had it. `level` is what the pane shows; null when wide. */
export function useDrillFocus(level: "page" | "list" | "admin" | null): void {
  const was = useRef(level);
  const had = useRef(false);
  // Read before the change is drawn: whether the control about to go has focus.
  if (was.current !== level && typeof document !== "undefined") had.current = !!document.activeElement?.closest(".portal-topbar, .portal-drill");
  useLayoutEffect(() => {
    const from = was.current;
    was.current = level;
    if (from === level || !from || !level || !had.current) return;
    had.current = false;
    const a = document.activeElement;
    if ((a && a !== document.body) || !document.hasFocus()) return;
    const rows = [...document.querySelectorAll<HTMLElement>(".portal-drill .portal-drill-list button")];
    const row = level === "list" && from === "admin" ? rows[rows.length - 1] : rows.find((r) => r.matches("[aria-current]")) ?? rows[0];
    (level === "page" ? document.querySelector<HTMLElement>(".portal-drill-back") : row)?.focus();
  }, [level]);
}

const rowStyle = (on: boolean) => ({
  margin: "0 var(--sp-15)", width: "calc(100% - 12px)", border: 0, textAlign: "left" as const, fontSize: "var(--fs-sm)",
  background: on ? "var(--c-row-sel-c, var(--info-wash))" : "transparent", color: on ? "var(--c-row-sel-ink-c, var(--accent))" : undefined,
  fontWeight: on ? "var(--fw-semibold)" : "var(--fw-regular)",
});
const countStyle = {
  fontSize: "var(--fs-micro)", fontWeight: "var(--fw-semibold)", lineHeight: "var(--lh-flat)", padding: "0 var(--sp-15)",
  borderRadius: "var(--r-pill)", background: "var(--accent-fill)", color: "var(--on-accent)",
};

/** One side-nav row, drawn as the kit's SubNav draws its rows. */
function NavRow({ icon, label, count, on, onClick, expanded, controls }: {
  icon: string; label: string; count?: number; on: boolean; onClick: () => void; expanded?: boolean; controls?: string;
}) {
  return (
    <button type="button" class="row" onClick={onClick} aria-current={on ? "page" : undefined} aria-expanded={expanded} aria-controls={controls} style={rowStyle(on)}>
      <span style={{ color: on ? "var(--c-row-sel-ink-c, var(--accent))" : "var(--muted)", display: "flex" }}><Icon name={icon} size={14} /></span>
      <span class="t">{label}</span>
      {count ? <span class="num" style={countStyle}>{count}</span> : null}
    </button>
  );
}

/** The side nav's Admin row and, under it when open, the admin items (and the operator's, under "Operator"). Closed, the
 *  items stay in the page but hidden; the row's count is what waits in them. */
export function AdminFold({ open, onToggle, admin, operator, current, badge, onOpen }: {
  open: boolean; onToggle: () => void; admin: NavItem[]; operator: NavItem[]; current: NavId | undefined;
  badge: (n: NavItem) => number | undefined; onOpen: (id: NavId) => void;
}) {
  const total = [...admin, ...operator].reduce((sum, n) => sum + (badge(n) ?? 0), 0);
  const list = (items: NavItem[]) => items.map((n) => <NavRow key={n.id} icon={n.icon} label={n.label} count={badge(n)} on={n.id === current} onClick={() => onOpen(n.id)} />);
  return (
    <div class="portal-navadmin">
      <button type="button" class="row" onClick={onToggle} aria-expanded={open} aria-controls="portal-navadmin-items" style={rowStyle(false)}>
        <span style={{ color: "var(--muted)", display: "flex" }}><Icon name="key" size={14} /></span>
        <span class="t">Admin</span>
        {!open && total > 0 ? <span class="num" style={countStyle}>{total}<span class="sr-only"> waiting</span></span> : null}
        <span style={{ color: "var(--muted)", display: "flex" }} aria-hidden="true"><Icon name={open ? "down" : "right"} size={12} /></span>
      </button>
      <div id="portal-navadmin-items" hidden={!open}>
        {list(admin)}
        {operator.length > 0 && <div class="sec" style={{ padding: "var(--sp-3) var(--sp-3) var(--sp-1)" }}>Operator</div>}
        {list(operator)}
      </div>
    </div>
  );
}

/** Plain words offered when nothing matches; a press tries the word. Each is a SECTION_KEYWORDS word, so it finds a page. */
export const FIND_TIPS = ["invite", "budget"] as const;

/** `label` with the first place it holds `query` (case ignored) wrapped in <mark>, so a found row shows why it matched. */
export function markMatch(label: string, query: string): ComponentChildren {
  const q = query.trim().toLowerCase();
  const at = q ? label.toLowerCase().indexOf(q) : -1;
  if (at < 0) return label;
  return <>{label.slice(0, at)}<mark class="portal-find-hit">{label.slice(at, at + q.length)}</mark>{label.slice(at + q.length)}</>;
}

/** True when a key press lands where typing goes (a field, an editable area), so a bare-key shortcut must leave it alone. */
export function typingIn(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || typeof el.tagName !== "string") return false;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable === true;
}

/** "Find a page": type a page's name or a plain word ("invite", "budget"); Enter opens the first match, Up and Down walk
 *  the rows, Esc clears.
 *  "/" anywhere outside a text field or a dialog jumps to the field; the key hint shows while it is empty. */
export function FindPage({ items, groupLabel, onOpen }: {
  items: readonly NavItem[]; groupLabel: (g: NavItem["group"]) => string; onOpen: (section: SectionId) => void;
}) {
  const [q, setQ] = useState("");
  const box = useRef<HTMLElement>(null);
  const hits = useMemo(() => findPages(items, q, groupLabel), [items, q, groupLabel]);
  const asked = q.trim() !== "";
  const open = (h: FindHit) => { setQ(""); onOpen(h.section); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || typingIn(e.target)) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest?.('[role="dialog"], [role="alertdialog"], dialog')) return;
      const input = box.current?.querySelector<HTMLInputElement>("input");
      if (!input || input.closest("[hidden]")) return;
      e.preventDefault();
      input.focus();
      input.select();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return (
    <search ref={box} class="portal-find" style={{ padding: "var(--sp-2) var(--sp-15)" }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && asked) { e.preventDefault(); e.stopPropagation(); setQ(""); box.current?.querySelector("input")?.focus(); return; }
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        // Up and Down walk from the field through the rows found, so a page opens without the mouse.
        const stops = [...(box.current?.querySelectorAll<HTMLElement>("input, ul[aria-label='Pages found'] button") ?? [])];
        if (stops.length < 2) return;
        const at = stops.indexOf(document.activeElement as HTMLElement);
        const next = e.key === "ArrowDown" ? Math.min(at + 1, stops.length - 1) : Math.max(at - 1, 0);
        e.preventDefault();
        stops[next].focus();
      }}>
      <Field type="search" icon="search" ariaLabel="Find a page" placeholder="Find a page" value={q} onInput={setQ} onEnter={() => { if (hits[0]) open(hits[0]); }}
        trailing={q ? undefined : <span class="portal-find-key" aria-hidden="true" title="Press / to find a page"><Kbd>/</Kbd></span>} />
      {asked && (hits.length ? (<>
        <p class="muted" style={{ margin: 0, padding: "var(--sp-1) var(--sp-15) 0", fontSize: "var(--fs-sm)" }}>{hits.length > 1 ? `${hits.length} pages found, Enter opens the first` : "1 page found, Enter opens it"}</p>
        <ul aria-label="Pages found" style={{ listStyle: "none", margin: 0, padding: "var(--sp-1) 0 0" }}>
          {hits.map((h) => <li key={h.section + h.label}><ListRow size="sm" icon={h.icon} title={markMatch(h.label, q)} sub={h.where || undefined} onClick={() => open(h)} /></li>)}
        </ul>
      </>) : <p class="muted" style={{ margin: 0, padding: "var(--sp-2) var(--sp-15) 0", fontSize: "var(--fs-sm)" }}>No pages match. Try a plain word, like {FIND_TIPS.map((w, i) => <span key={w}>{i ? " or " : ""}<button type="button" class="portal-find-tip" onClick={() => setQ(w)}>{w}</button></span>)}.</p>)}
      <span class="sr-only" aria-live="polite">{asked ? `${hits.length} ${hits.length === 1 ? "page" : "pages"} found` : ""}</span>
    </search>
  );
}
