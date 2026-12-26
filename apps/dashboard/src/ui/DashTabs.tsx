// The row of dashboards under the bar, once there are two (pagesState.ts). At most five tabs stand in it and the rest wait behind More;
// the one in front is always there. Click or arrow keys go to one; dragging a tab, or Alt with an arrow key, moves it; a right click, F2
// or the menu at the end names it, gives it another look, copies or deletes it. While editing, a tile dropped on a tab goes there.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, IconButton, MenuItem, MenuSep, Popover, motionLevel, textScaleNow } from "@mini/kit";
import { pageDigit, splitTabs, type Page } from "../core/pages";
import { copyOf } from "../core/starters";
import type { Store } from "../store";
import { catalogDrag, editing as editSignal, modal, tabDrop, tileHeld } from "./ctx";
import { PageTile } from "./pageIcons";
import "../pages.css";

const newDashboard = () => { modal.value = { t: "new-dashboard" }; };
/** What the row needs beside its tabs: More, New and the menu. */
const ENDS = 150;

/** Digits go to a dashboard; the App asks this for every key it hears outside words. True when it was one. */
export function goByDigit(store: Store, e: KeyboardEvent): boolean {
  const n = pageDigit(e), page = n && store.pages.several.peek() ? store.pages.list.peek()[n - 1] : undefined;
  if (!page || modal.peek() || editSignal.peek() || catalogDrag.peek()) return false;
  e.preventDefault();
  void store.pages.go(page.id);
  return true;
}

export async function copyDashboard(store: Store, page: Page): Promise<void> {
  if (!(await store.pages.go(page.id))) return;
  const doc = store.doc.peek();
  if (!doc) return;
  const id = await store.pages.add({ name: page.name, icon: page.icon }, copyOf(doc));
  if (id) store.say(`${store.pages.current.name} is a copy of ${page.name}.`);
}

type Menu = { page: string; x: number; y: number };

export function DashTabs({ store }: { store: Store }) {
  const { pages } = store, list = pages.list.value, front = pages.front.value, over = tabDrop.value;
  const box = useRef<HTMLDivElement>(null), strip = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [rest, setRest] = useState<{ x: number; y: number } | null>(null);
  const { row, more } = splitTabs(list, front, width - ENDS, textScaleNow());
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => { if (el.clientWidth) setWidth(el.clientWidth); };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const tabs = () => [...(strip.current?.querySelectorAll<HTMLElement>("[role=tab]") ?? [])];

  // The mark under the tab in front slides to the next one, and follows a tab that changed place or width.
  const [mark, setMark] = useState<{ x: number; w: number } | null>(null);
  const keys = row.map((p) => `${p.id} ${p.name}`).join("\n");
  useLayoutEffect(() => {
    const el = tabs().find((t) => t.dataset.dropPage === front);
    const next = el ? { x: el.offsetLeft, w: el.offsetWidth } : null;
    if (next?.x !== mark?.x || next?.w !== mark?.w) setMark(next);
  }, [keys, front, width]);

  // Tabs that change place travel there, from wherever the eye last had them.
  const from = useRef<Map<string, number> | null>(null);
  const place = (id: string, to: number) => { from.current = new Map(tabs().map((t) => [t.dataset.dropPage ?? "", t.getBoundingClientRect().left])); void pages.reorder(id, to); };
  useLayoutEffect(() => {
    const was = from.current;
    from.current = null;
    if (!was || motionLevel() !== "full") return;
    for (const t of tabs()) {
      const dx = (was.get(t.dataset.dropPage ?? "") ?? t.getBoundingClientRect().left) - t.getBoundingClientRect().left;
      if (Math.abs(dx) > 1) t.animate?.([{ transform: `translateX(${dx}px)` }, { transform: "none" }], { duration: Number.parseFloat(getComputedStyle(t).getPropertyValue("--dur-layout")) || 140, easing: "ease-out" });
    }
  }, [keys]);

  const focus = (id: string) => requestAnimationFrame(() => tabs().find((t) => t.dataset.dropPage === id)?.focus());
  const go = (id: string) => { void pages.go(id); focus(id); };
  const openMenu = (page: string, el: HTMLElement, at?: { x: number; y: number }) => { const r = el.getBoundingClientRect(); setMenu({ page, x: at?.x ?? r.left, y: at?.y ?? r.bottom + 4 }); };
  const key = (e: KeyboardEvent, p: Page) => {
    const at = list.findIndex((x) => x.id === p.id), by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    const el = e.currentTarget as HTMLElement;
    if (e.altKey && by && !e.ctrlKey && !e.metaKey) { e.preventDefault(); place(p.id, at + by); focus(p.id); return; }
    if ((e.shiftKey && e.key === "F10") || e.key === "ContextMenu") { e.preventDefault(); openMenu(p.id, el); return; }
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const to = by ? list[(at + by + list.length) % list.length] : e.key === "Home" ? list[0] : e.key === "End" ? list[list.length - 1] : null;
    if (to) { e.preventDefault(); go(to.id); } else if (e.key === "F2") { e.preventDefault(); modal.value = { t: "page", id: p.id }; }
  };

  // A tab that is dragged follows the pointer along the row, and the others make room.
  const dragged = useRef(false);
  const grab = (e: PointerEvent, p: Page) => {
    dragged.current = false;
    if (e.button !== 0) return;
    const el = e.currentTarget as HTMLElement, all = tabs(), at = all.indexOf(el), sx = e.clientX, pid = e.pointerId;
    const rects = all.map((t) => t.getBoundingClientRect()), wide = rects[at].width + 4;
    let to = at, live = false;
    const clear = () => { for (const t of all) { t.style.transform = ""; t.removeAttribute("data-shift"); } el.removeAttribute("data-held"); };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pid) return;
      const dx = ev.clientX - sx;
      if (!live) { if (Math.abs(dx) < 6) return; live = dragged.current = true; el.dataset.held = ""; try { el.setPointerCapture(pid); } catch { /* the pointer may already be gone */ } }
      const mid = rects[at].left + rects[at].width / 2 + dx;
      to = rects.reduce((n, r, i) => (i !== at && (i < at ? mid < r.left + r.width / 2 : mid > r.left + r.width / 2) ? n + (i < at ? -1 : 1) : n), at);
      for (const [i, t] of all.entries()) { if (i !== at) { t.dataset.shift = ""; t.style.transform = i > at && i <= to ? `translateX(${-wide}px)` : i < at && i >= to ? `translateX(${wide}px)` : ""; } }
      el.style.transform = `translateX(${dx}px)`;
    };
    const end = (ev?: Event) => {
      el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", end); el.removeEventListener("pointercancel", end); window.removeEventListener("keydown", esc, true);
      if (!live) return;
      const drop = ev?.type === "pointerup" && to !== at;
      if (drop) place(p.id, list.findIndex((x) => x.id === row[to].id));
      clear();
    };
    const esc = (ev: KeyboardEvent) => { if (ev.key === "Escape" && live) { ev.preventDefault(); ev.stopImmediatePropagation(); end(); } };
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end); window.addEventListener("keydown", esc, true);
  };

  const about = menu && list.find((p) => p.id === menu.page), aboutAt = about ? list.indexOf(about) : -1;
  const pick = (fn: () => void) => () => { setMenu(null); setRest(null); fn(); };
  const current = pages.list.value.find((p) => p.id === front) ?? list[0];
  return (
    <div class="dt" data-taking={tileHeld.value ? "" : undefined} ref={box} data-mini-region="toolbar" data-mini-region-label="Dashboards">
      <div class="dt-strip" ref={strip} role="tablist" aria-label="Dashboards">
        {row.map((p) => {
          const n = list.indexOf(p) + 1, on = p.id === front, target = over?.page === p.id;
          return (
            <button type="button" role="tab" key={p.id} id={`dash-tab-${p.id}`} aria-selected={on} aria-controls="dash-board" tabIndex={on ? 0 : -1} class="dt-tab mini-tone" data-tone={p.tone} data-drop-page={p.id}
              data-over={target ? "" : undefined} aria-keyshortcuts={n < 10 ? String(n) : undefined} title={n < 10 ? `${p.name} (${n})` : p.name}
              onClick={() => { if (!dragged.current) void pages.go(p.id); }} onKeyDown={(e) => key(e, p)} onPointerDown={(e) => grab(e, p)}
              onDblClick={() => { modal.value = { t: "page", id: p.id }; }}
              onContextMenu={(e) => { e.preventDefault(); openMenu(p.id, e.currentTarget as HTMLElement, { x: e.clientX, y: e.clientY }); }}>
              <PageTile page={p} /><span class="dt-name">{p.name}</span>
            </button>
          );
        })}
        {mark && <span class="dt-mark mini-tone" data-tone={current.tone} aria-hidden="true" style={{ width: `${mark.w}px`, transform: `translateX(${mark.x}px)` }} />}
      </div>
      {more.length > 0 && (
        <button type="button" class="dt-more" aria-haspopup="menu" aria-expanded={!!rest} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setRest(rest ? null : { x: r.left, y: r.bottom + 4 }); }}>
          {more.length} more<Icon name="down" size={12} />
        </button>
      )}
      <IconButton icon="plus" label="New dashboard" haspopup="dialog" onClick={newDashboard} />
      <span class="dt-grow" />
      <IconButton icon="more" label={`Options for ${current.name}`} haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu ? null : { page: current.id, x: Math.max(8, r.right - 220), y: r.bottom + 4 }); }} />
      {rest && (
        <Popover x={rest.x} y={rest.y} width={220} label="More dashboards" onClose={() => setRest(null)}>
          {more.map((p) => <MenuItem key={p.id} onClick={pick(() => go(p.id))}><span class="dt-mi"><PageTile page={p} />{p.name}</span></MenuItem>)}
        </Popover>
      )}
      {menu && about && (
        <Popover x={menu.x} y={menu.y} width={220} label={`Options for ${about.name}`} onClose={() => setMenu(null)}>
          <MenuItem icon="edit" shortcut="F2" onClick={pick(() => { modal.value = { t: "page", id: about.id }; })}>Name and look…</MenuItem>
          <MenuItem icon="copy" onClick={pick(() => { void copyDashboard(store, about); })}>Make a copy</MenuItem>
          {aboutAt > 0 && <MenuItem icon="left" onClick={pick(() => place(about.id, aboutAt - 1))}>Move left</MenuItem>}
          {aboutAt < list.length - 1 && <MenuItem icon="right" onClick={pick(() => place(about.id, aboutAt + 1))}>Move right</MenuItem>}
          <MenuSep />
          <MenuItem icon="trash" danger onClick={pick(() => { void pages.remove(about.id).then(() => focus(pages.front.peek())); })}>Delete dashboard</MenuItem>
        </Popover>
      )}
    </div>
  );
}
