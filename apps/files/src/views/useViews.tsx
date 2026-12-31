// Folder views (Labs, `labsViews`): how the open folder is shown, sorted and grouped, kept for each folder on this device. App hands this
// the folder; it answers with the order and the groups of the list, the buttons for the bar and the menu behind them. The rows themselves
// stay App's own in every view, so picking, dragging, marks, menus and Quick look work the same in all of them. With the switch off
// nothing is read, kept or drawn.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { formatShortcut, IconButton } from "@mini/kit";
import type { Order, SortBy } from "../core";
import { useLabSwitch } from "../labSwitch";
import { clockNow } from "../newhere/useNewHere";
import { arrange, changeView, lookOf, NO_VIEWS, readViews, sameForAll, viewOf, VIEWS_KEY, type Arranged, type GroupBy, type Item, type Look, type View, type Views } from "./model";
import { ViewMenu } from "./ViewMenu";
import "./views.css";

export const VIEWS_LAB = "labsViews";
export const LOOKS: readonly { id: Look; label: string; icon: string; keys: string }[] = [
  { id: "list", label: "List", icon: "list", keys: "Alt+1" }, { id: "icons", label: "Icons", icon: "grid", keys: "Alt+2" }, { id: "columns", label: "Columns", icon: "columns", keys: "Alt+3" },
];

export interface ViewsState {
  on: boolean;
  /** What is drawn now: a search, the changes since the last commit and a narrow pane fall back to the list. */
  look: Look;
  /** The folder is set to icons, so the list has the whole width, also while a search shows as a list. */
  wide: boolean;
  /** What the folder is set to. */
  chosen: View;
  grouped: boolean;
  size: number;
  same: boolean;
  /** The order of the list here, or undefined while the usual one holds. */
  order: Order | undefined;
  orderOf: (folder: string) => Order | undefined;
  /** Changes when the rows would stand another way. */
  state: unknown;
  /** Names the way the rows stand now, so that rows never slide from one way to the next. */
  way: string;
  /** The list in its groups, without what is folded away. */
  arrange: <T extends Item>(rows: T[]) => T[];
  arranged: () => Arranged<Item>["groups"];
  /** All of them, folded away or not. */
  whole: <T extends Item>(rows: T[]) => T[];
  /** True when the order was taken here. */
  sort: (by: SortBy, was: Order) => boolean;
  setOrder: (order: Order) => void;
  setLook: (look: Look) => void;
  setGroup: (group: GroupBy) => void;
  setSize: (size: number) => void;
  setSame: (same: boolean) => void;
  fold: (key: string, alone?: boolean) => void;
  foldAll: (shut: boolean) => void;
  bar: (usual: Order) => ComponentChildren;
}
const NONE: ReadonlySet<string> = new Set();
/** Writing somewhere else than in the filter over the list. */
const inField = (el: EventTarget | null) => el instanceof Element && !el.closest(".search-row") && !!el.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])");

export function useViews({ folder, workspace, narrow, plain }: { folder: string; workspace: string | undefined; narrow: boolean; /** Only a list will do: a search, or the changes since the last commit. */ plain: boolean }): ViewsState {
  const on = useLabSwitch(VIEWS_LAB);
  const [views, setViews] = useState<Views>(NO_VIEWS), [shut, setShut] = useState<ReadonlySet<string>>(NONE), [menu, setMenu] = useState<{ x: number; y: number }>();
  const now = useRef(views), chose = useRef(0);
  now.current = views;
  const load = () => {
    const at = mini.context?.workspace, turn = chose.current;
    void (async () => {
      let kept: unknown;
      try { kept = await mini.kv.get(VIEWS_KEY, at); } catch { /* It lasts the visit then. */ }
      // A choice made while the kept one was being read wins.
      if (turn === chose.current && at === mini.context?.workspace) { now.current = readViews(kept); setViews(now.current); }
    })();
  };
  useEffect(() => {
    if (!on) { setViews(NO_VIEWS); setMenu(undefined); return; }
    chose.current++;
    before.current = "list";
    setViews(NO_VIEWS);
    load();
    return mini.on("storage.changed", (e) => { const { workspace: of, key } = (e ?? {}) as { workspace?: string; key?: string }; if (key === VIEWS_KEY && (!of || of === mini.context?.workspace)) load(); });
  }, [on, workspace]);
  // What is folded belongs to the folder it was folded in, and to the way it was grouped.
  const before = useRef<Look>("list"), chosen: View = { ...viewOf(views, folder), look: lookOf(views, folder, before.current) }, look: Look = !on || plain || (narrow && chosen.look === "columns") ? "list" : chosen.look, grouped = on && !plain && chosen.group !== "none";
  before.current = on ? chosen.look : "list";
  useEffect(() => { setShut(NONE); }, [workspace, folder, chosen.group]);
  const keeping = useRef<ReturnType<typeof setTimeout>>();
  const put = (next: Views, soon = false) => {
    chose.current++;
    now.current = next; setViews(next);
    const at = mini.context?.workspace, keep = () => { void (async () => { try { await mini.kv.set(VIEWS_KEY, { v: 1, ...next }, at); } catch { /* It lasts the visit then. */ } })(); };
    clearTimeout(keeping.current);
    if (soon) keeping.current = setTimeout(keep, 300); else keep();
  };
  const change = (part: Partial<View>) => put(changeView(now.current, folder, part));
  const order = (view: View): Order | undefined => on && view.by ? { by: view.by, back: !!view.back } : undefined;
  // Past midnight what was under Today is under Yesterday.
  const today = grouped && chosen.group === "date" ? new Date().toDateString() : "";
  const state = useMemo(() => ({}), [on, plain, look, chosen.group, chosen.by, chosen.back, shut, today]);
  const last = useRef<{ groups: Arranged<Item>["groups"]; all: readonly Item[] }>({ groups: [], all: [] });
  const setLook = (next: Look) => { change({ look: next }); };

  const keys = useRef(setLook);
  keys.current = setLook;
  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || inField(e.target) || document.querySelector('.files [aria-modal="true"], .files .start')) return;
      const next = { Digit1: LOOKS[0], Digit2: LOOKS[1], Digit3: LOOKS[2] }[e.code];
      if (next) { e.preventDefault(); keys.current(next.id); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [on]);

  const open = (e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu ? undefined : { x: Math.max(8, r.right - 316), y: r.bottom + 4 }); };
  const api: ViewsState = {
    on, look, wide: on && !narrow && chosen.look === "icons", chosen, grouped, size: views.size, same: views.same, state, way: on ? [look, grouped ? chosen.group : "", ...shut].join(":") : "",
    order: order(chosen), orderOf: (of) => order(viewOf(views, of)),
    arrange(rows) {
      if (!grouped) { last.current = { groups: [], all: rows }; return rows; }
      const out = arrange(rows, { ...chosen }, shut, clockNow());
      last.current = { groups: out.groups, all: rows };
      return out.rows;
    },
    arranged: () => last.current.groups,
    whole: (rows) => grouped ? last.current.all as typeof rows : rows,
    sort(by, was) { if (!on) return false; change({ by, back: was.by === by && !was.back }); return true; },
    setOrder: (next) => change(next), setLook,
    setGroup: (group) => change({ group }),
    setSize: (size) => put({ ...now.current, size }, true),
    setSame: (same) => put(sameForAll(changeView(now.current, folder, same ? { look: before.current } : {}), folder, same)),
    fold(key, alone) {
      const all = last.current.groups;
      setShut((had) => { const closing = !had.has(key), next = new Set(had); for (const k of alone ? all.map((g) => g.key) : [key]) { if (closing) next.add(k); else next.delete(k); } return next; });
    },
    foldAll: (closing) => setShut(closing ? new Set(last.current.groups.map((g) => g.key)) : NONE),
    bar: (usual) => !on ? null : <span class="views-bar">
      {!narrow && <span class="views-looks" role="group" aria-label="Show this folder as">{LOOKS.map((l) => <IconButton key={l.id} icon={l.icon} size={15} label={l.label} shortcut={formatShortcut(l.keys)} pressed={chosen.look === l.id} onClick={() => setLook(l.id)} />)}</span>}
      <IconButton icon={narrow ? LOOKS.find((l) => l.id === look)?.icon ?? "list" : "sliders"} size={15} label="Group, sort and view" pressed={!!menu} onClick={open} />
      {menu && <ViewMenu views={api} order={api.order ?? usual} narrow={narrow} plain={plain} at={menu} onClose={() => setMenu(undefined)} />}
    </span>,
  };
  return api;
}
