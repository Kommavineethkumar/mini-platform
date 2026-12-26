// The library (docs/apps/canvas.md, "The shape and sticker library"): a panel over the left of the board with every shape, sticker and
// icon, a search over all of them, and the ones used last. Press one to put it in the middle of the view, or drag it to where it goes;
// the panel stays, so several go on one after another. From a shape's menu the same panel changes the shape, and from an icon or a
// sticker it changes the picture. The keyboard starts in the search and goes into the pieces with Down.
import type { ComponentChildren, JSX, RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Field, Icon, IconButton, Segmented } from "@mini/kit";
import { artLayers } from "./art";
import { commands, needsEditable, type CommandContext } from "./commands";
import { DEFAULT_SIZE, KINDS } from "./kinds";
import { findItems, grouped, LIBRARY, LIBRARY_TABS, LIBRARY_WORDS, recentItems, usedItem, type LibraryItem, type LibraryTab } from "./library";
import { isMoreKind } from "./moreShapes";
import { segsText } from "./segs";
import { STICKER_PAPER } from "./stickers";
import { morePath } from "./toolIcons";
import "./library.css";

/** Adding to the board, changing the selected shapes, or changing the selected pictures. */
export type LibraryUse = "add" | "shape" | "picture";
export interface LibraryHost {
  /** The board is open, can be edited and is on screen. */
  ready: boolean;
  zoom: number;
  stageRef: RefObject<HTMLElement>;
  /** What the selection could be changed to now. */
  can(use: "shape" | "picture"): boolean;
  /** Puts one on the board, with its middle at a point of the screen, or in the middle of the view. False when it could not be. */
  add(item: LibraryItem, at?: { x: number; y: number }): boolean;
  change(item: LibraryItem): void;
  /** Gives the keyboard back to the board. */
  leave(): void;
  tell(text: string): void;
}
/** The middle of what can be seen of the stage: on a narrow pane the library lies over the foot of it, from side to side. In screen pixels from the stage's corner. */
export function seenMiddle(stage: HTMLElement): { x: number; y: number } {
  const all = stage.getBoundingClientRect(), panel = stage.ownerDocument.querySelector(".library")?.getBoundingClientRect();
  const under = panel && panel.width > 0 && panel.width >= all.width - 2 && panel.top > all.top ? Math.max(0, all.bottom - panel.top) : 0;
  return { x: stage.clientWidth / 2, y: (stage.clientHeight - under) / 2 };
}
export interface Library { node: JSX.Element | null; isOpen: boolean; open(use?: LibraryUse, tab?: LibraryTab): void; close(): void }

const TITLE: Record<LibraryUse, string> = { add: "Library", shape: "Change shape", picture: "Change picture" };
/** How far the pointer goes before a press is a drag, and how many pieces stand in a row. */
const SLOP = 5, ROW = 5;

/** One piece as a small picture. */
function Piece({ item, size = 34 }: { item: LibraryItem; size?: number }) {
  if (item.kind === "icon") return <Icon name={item.art ?? ""} size={Math.round(size * 0.66)} />;
  if (item.kind === "sticker") {
    const art = artLayers({ kind: "sticker", w: size, h: size, art: item.art, fill: "none" }, "");
    return (
      <svg width={size} height={size} viewBox={`-2 -2 ${size + 4} ${size + 4}`} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
        {art?.layers.map((l, i) => <path key={`e${i}`} d={segsText(l.segs)} fill="none" stroke={STICKER_PAPER} stroke-width={art.edge + (l.w ?? 0)} />)}
        {art?.layers.map((l, i) => <path key={i} d={segsText(l.segs)} fill={l.fill ?? "none"} stroke={l.line} stroke-width={l.w} />)}
      </svg>
    );
  }
  return <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} fill="var(--fill2)" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d={morePath(item.kind, size - 6, size - 8, 3, 4)} /></svg>;
}

export function useLibrary(host: LibraryHost): Library {
  const live = useRef(host);
  live.current = host;
  const [use, setUse] = useState<LibraryUse | null>(null);
  const [tab, setTab] = useState<LibraryTab>("shapes");
  const open = (as: LibraryUse = "add", to?: LibraryTab) => { if (!live.current.ready) return; setUse(as); setTab(to ?? (as === "picture" ? "stickers" : as === "shape" ? "shapes" : tab)); };
  const close = () => { setUse(null); live.current.leave(); };
  // What was to be changed is no longer selected: the panel adds again.
  const now = use === "shape" || use === "picture" ? (host.can(use) ? use : "add") : use;
  useEffect(() => { if (use && now !== use) setUse(now); }, [now]);
  const acts = useRef({ open, close });
  acts.current = { open, close };
  useEffect(() => {
    const undo = [
      commands.register({ id: "library.open", label: "Shapes, stickers and icons", keywords: [...LIBRARY_WORDS], enabled: (c: CommandContext) => !c.presenting && needsEditable(c), run: () => { requestAnimationFrame(() => acts.current.open("add")); } }),
      commands.register({ id: "library.shape", label: "Change to another shape", keywords: ["change shape", "turn into", "convert", "swap", ...LIBRARY.filter((i) => isMoreKind(i.kind)).map((i) => i.name.toLowerCase())], enabled: (c: CommandContext) => !c.presenting && needsEditable(c) && live.current.can("shape"), run: () => { requestAnimationFrame(() => acts.current.open("shape")); } }),
    ];
    return () => { for (const u of undo) u(); };
  }, []);
  const shown = host.ready ? now : null;
  return { node: shown ? <Panel host={live} use={shown} tab={tab} setTab={setTab} zoom={host.zoom} close={close} /> : null, isOpen: !!shown, open, close };
}

function Panel({ host, use, tab, setTab, zoom, close }: { host: { current: LibraryHost }; use: LibraryUse; tab: LibraryTab; setTab: (t: LibraryTab) => void; zoom: number; close: () => void }) {
  const [query, setQuery] = useState(""), typed = query.trim();
  const [recent, setRecent] = useState<LibraryItem[]>(recentItems);
  /** The piece the keyboard is on: the one Tab comes to. */
  const [at, setAt] = useState<string | null>(null);
  const [ghost, setGhost] = useState<{ item: LibraryItem; x: number; y: number; out: boolean } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const of = (i: LibraryItem) => (use === "shape" ? i.tab === "shapes" : use === "picture" ? i.tab !== "shapes" : true);
  const tabs = LIBRARY_TABS.filter((t) => (use === "picture" ? t.value !== "shapes" : use === "add"));
  const current = tabs.some((t) => t.value === tab) || use === "shape" ? (use === "shape" ? "shapes" : tab) : "stickers";
  const groups = useMemo(() => {
    const all = LIBRARY.filter(of);
    if (typed) return grouped(findItems(typed, all));
    const last = use === "add" ? recent : [];
    return [...(last.length ? [{ name: "Recently used", items: last }] : []), ...grouped(all.filter((i) => i.tab === current))];
  }, [typed, use, current, recent]);
  const keys = groups.flatMap((g) => g.items.map((i) => `${g.name}/${i.key}`)), first = at && keys.includes(at) ? at : keys[0];
  useEffect(() => { root.current?.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true }); }, [use]);
  useLayoutEffect(() => { if (typed) { const list = root.current?.querySelector(".lib-list"); if (list) list.scrollTop = 0; } }, [typed]);
  useEffect(() => { if (typed) host.current.tell(keys.length ? `${keys.length === 1 ? "1 piece" : `${keys.length} pieces`} found.` : "Nothing found."); }, [typed]);

  const take = (item: LibraryItem, point?: { x: number; y: number }): void => {
    const h = host.current;
    if (use !== "add") { h.change(item); return; }
    if (!h.add(item, point)) return;
    usedItem(item.key);
    setRecent(recentItems());
  };
  // A press that does not move takes the piece; one that does carries it, and lets it go on the board. Let go over its own button, a drag ends
  // in a click that is not one: `held` says so until that click has passed, and not longer, or it would swallow the next press of a key.
  const held = useRef(false);
  const press = (item: LibraryItem) => (e: PointerEvent): void => {
    if (e.button !== 0 || use !== "add") return;
    const win = (e.currentTarget as Element).ownerDocument.defaultView ?? window, id = e.pointerId, from = { x: e.clientX, y: e.clientY };
    let moving = false;
    held.current = false;
    const inside = (x: PointerEvent): boolean => {
      const r = host.current.stageRef.current?.getBoundingClientRect(), own = root.current?.getBoundingClientRect(), on = (b: DOMRect | undefined) => !!b && x.clientX >= b.left && x.clientX <= b.right && x.clientY >= b.top && x.clientY <= b.bottom;
      return on(r) && !on(own);
    };
    const move = (x: PointerEvent) => {
      if (x.pointerId !== id) return;
      if (!moving && Math.hypot(x.clientX - from.x, x.clientY - from.y) < SLOP) return;
      moving = true; held.current = true;
      x.preventDefault();
      setGhost({ item, x: x.clientX, y: x.clientY, out: inside(x) });
    };
    const stop = () => { win.removeEventListener("pointermove", move); win.removeEventListener("pointerup", up); win.removeEventListener("pointercancel", off); win.removeEventListener("keydown", key, true); setGhost(null); };
    const up = (x: PointerEvent) => { if (x.pointerId !== id) return; stop(); setTimeout(() => { held.current = false; }); if (moving && inside(x)) take(item, { x: x.clientX, y: x.clientY }); };
    const off = (x: PointerEvent) => { if (x.pointerId === id) stop(); };
    const key = (k: KeyboardEvent) => { if (k.key === "Escape" && moving) { k.preventDefault(); k.stopPropagation(); stop(); } };
    win.addEventListener("pointermove", move); win.addEventListener("pointerup", up); win.addEventListener("pointercancel", off); win.addEventListener("keydown", key, true);
  };

  const pieces = () => [...(root.current?.querySelectorAll<HTMLButtonElement>(".lib-piece") ?? [])];
  const onKey = (e: KeyboardEvent): void => {
    const el = e.target as HTMLElement, all = pieces(), i = all.indexOf(el as HTMLButtonElement);
    if (e.key === "Escape") {
      // The search empties first; then the panel closes and the board has the keyboard again.
      if (i < 0 && typed) { e.preventDefault(); e.stopPropagation(); setQuery(""); return; }
      e.preventDefault(); e.stopPropagation(); close(); return;
    }
    const inField = el.tagName === "INPUT";
    if (inField && e.key === "Enter" && !e.isComposing && typed && keys.length) { e.preventDefault(); const item = groups[0]?.items[0]; if (item) take(item); return; }
    if (inField && e.key === "ArrowDown" && all.length) { e.preventDefault(); all[0]?.focus(); return; }
    if (i < 0) return;
    // Rows are counted within a group, as each group starts its own.
    const grid = el.parentElement, own = [...(grid?.children ?? [])] as HTMLElement[], k = own.indexOf(el), rows = Math.ceil(own.length / ROW), row = Math.floor(k / ROW), col = k % ROW;
    const go = (to: HTMLElement | undefined) => { e.preventDefault(); e.stopPropagation(); to?.focus(); };
    if (e.key === "ArrowRight") go(all[Math.min(i + 1, all.length - 1)]);
    else if (e.key === "ArrowLeft") go(all[Math.max(i - 1, 0)]);
    else if (e.key === "ArrowDown") go(row < rows - 1 ? own[Math.min(k + ROW, own.length - 1)] : all[Math.min(i + own.length - k - 1 + 1 + col, all.length - 1)] ?? el);
    else if (e.key === "ArrowUp") go(row > 0 ? own[k - ROW] : i - k > 0 ? all[i - k - 1] : root.current?.querySelector<HTMLInputElement>("input") ?? el);
    else if (e.key === "Home") go(all[0]);
    else if (e.key === "End") go(all[all.length - 1]);
    else if (e.key.length === 1 && e.key !== " " && !e.metaKey && !e.ctrlKey && !e.altKey) {
      // A letter goes on with the search.
      e.preventDefault(); e.stopPropagation(); setQuery((q) => q + e.key); root.current?.querySelector<HTMLInputElement>("input")?.focus();
    }
  };
  const verb = use === "add" ? "Add" : "Change to";
  const section = (name: string, children: ComponentChildren) => <section class="lib-group" key={name} aria-label={name}><h3>{name}</h3><div class="lib-grid">{children}</div></section>;
  const size = ghost && DEFAULT_SIZE[ghost.item.kind], k = Math.max(0.2, Math.min(zoom, 2));

  return (
    <div ref={root} class="library" role="dialog" aria-label={use === "add" ? "Shapes, stickers and icons" : TITLE[use]} data-dragging={ghost ? "" : undefined} onKeyDown={onKey} onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
      <header><h2>{TITLE[use]}</h2><IconButton icon="x" label="Close" onClick={close} /></header>
      <Field icon="search" value={query} onInput={setQuery} placeholder={use === "add" ? "Search shapes, stickers, icons" : use === "shape" ? "Search shapes" : "Search stickers and icons"} />
      {!typed && tabs.length > 1 && <Segmented label="What to show" value={current} onChange={setTab} items={tabs.map((t) => ({ value: t.value, label: t.label }))} />}
      <div class="lib-list">
        {groups.map((g) => section(g.name, g.items.map((i) => {
          const key = `${g.name}/${i.key}`;
          return (
            <button key={key} type="button" class="lib-piece" data-kind={i.tab} tabIndex={key === first ? 0 : -1} title={i.name} aria-label={`${verb} ${i.name}${i.tab === "icons" ? " icon" : i.tab === "stickers" ? " sticker" : ""}`}
              onFocus={() => setAt(key)} onPointerDown={press(i)} onClick={() => { if (held.current) { held.current = false; return; } take(i); }}><Piece item={i} /></button>
          );
        })))}
        {!keys.length && <p class="lib-none">Nothing called “{typed}”. Try another word, such as arrow or done.</p>}
      </div>
      {use === "add" && <footer>Press to add, or drag onto the board.</footer>}
      {ghost && size && <div class="lib-ghost" data-out={ghost.out ? "" : undefined} style={{ left: ghost.x, top: ghost.y, width: size.w * k, height: size.h * k }} aria-hidden="true"><Ghost item={ghost.item} w={size.w * k} h={size.h * k} /></div>}
    </div>
  );
}

/** What is being carried, as large as it will be on the board. */
function Ghost({ item, w, h }: { item: LibraryItem; w: number; h: number }) {
  if (item.kind === "icon" || item.kind === "sticker") return <Piece item={item} size={Math.min(w, h)} />;
  return <svg class="lib-shape" data-fill={KINDS[item.kind].fill} width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true"><path d={morePath(item.kind, w, h)} /></svg>;
}
