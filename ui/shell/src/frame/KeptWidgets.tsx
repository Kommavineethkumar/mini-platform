// Keep a widget on screen (labs.keepwidget; state/keptWidgets.ts, places in state/keptModel.ts): at most two cards floating over the
// stage in Mini's own window, live, with their ticks, buttons, More menus and box. A card is moved by its top, with the pointer or the
// arrow keys, goes to the corner or edge it is let go near, and folds to a pill with the widget's glance.
//
// It never covers what matters. Dialogs, menus, the command bar and notices are drawn above it, and it also steps aside from what
// stays a while: notices, the island's card, a box the person types in (`keepClear`), the window's own buttons, the other card. It
// comes back when they go, and never moves from under the pointer. Escape is not a way to close it, only to give up a drag.
//
// A native page (host.webview) is drawn over the shell. Where the desktop lifts the shell over live pages (macOS) a card over one holds
// occlusion by the rule of a living seam's count (state/seamsOcclusion.ts). Elsewhere a hold that lasts would leave the page a picture,
// so the card goes to a place no page has, and with none it waits behind the page, out of the tab order.
//
// What a card draws has been through the shared redaction function as on the sidebar; while Mini is locked there is none.
import { effect } from "@preact/signals";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon, IconButton, MenuItem, MenuSep, Popover, useCountdown, WidgetCard, WidgetSkeleton, WidgetStateLine, widgetThemeAttrs, type WgActions, type WgData, useExit } from "@mini/kit";
import { normalizeWidgetStyle, widgetPreset, type WidgetData, type WidgetOpen } from "@mini/types";
import { WidgetIcon } from "./widgetIcon";
import { announce } from "../state/announce";
import { keepClearBoxes, keepClearRev } from "../state/keepClear";
import { asideFrom, boxOf, CORNERS, KEPT_MARGIN, moveBy, placeAt, placeWords, roomFor, samePlace, type Box, type KeptPlace, type KeptSize, type KeptWidget } from "../state/keptModel";
import { changeKept, keepTyped, keptShown, takeOffScreen, typedIn } from "../state/keptWidgets";
import { desktopHeld, isDesktop, LIFTABLE_REASONS, lifted, liftsAtRest, occlude, occluded, snapshots, unliftableHeld } from "../state/occlusion";
import { overlapsAny, seamHoldWanted } from "../state/seamsOcclusion";
import { appById, islandOpen, layout, sidebarMode, sidebarSheet, sidebarWidth, toasts } from "../state/store";
import { visibleInterval } from "../state/visibleInterval";
import { audienceFilter } from "../state/widgetAudience";
import { coverAgain, isCovered } from "../state/widgetsCovered";
import { runWidgetButton, runWidgetMany } from "../state/widgetButton";
import { fixWidget, widgetLine } from "../state/widgetLine";
import { canChoose, openChoices, titleWithChoice } from "../state/widgetOptions";
import { openWidgetTarget, readWidget, unwatchWidgets, watchWidgets, widgetNow, widgetStates, wireWidgets } from "../state/widgets";
import { instanceKey, topbarChip } from "../state/widgetsModel";
import { ChoiceName } from "./ChoiceName";
import { CopyWidgetText } from "./CopyWidgetText";
import { frontPane, giveFocus } from "./focusKeeper";
import { trafficRoom } from "./frames/actions";
import { restingToasts } from "./toastLift";
import { useSaid } from "./useSaid";
import { WidgetCovered } from "./WidgetCovered";
import { RedactedView } from "./WidgetView";
import "./keptWidgets.css";

const HOLDER = "kept";
const ROWS: Record<KeptSize, number> = { s: 3, m: 5, l: 8 };
const SIZES: readonly { size: KeptSize; label: string }[] = [{ size: "s", label: "Small" }, { size: "m", label: "Medium" }, { size: "l", label: "Large" }];
/** A press that moves less than this is a press. */
const DRAG_PX = 4;
/** How long the card says what a button did, with its Undo. Longer while the person is on the card. */
const SAID_MS = 10_000;
/** What stays up a while and is not drawn over everything: the island's card, what a quiet tide holds, Repeat with Tab, Windows' own buttons, a pane's own header and the notice of an app that is slow to open. */
const STANDING = ".island-card, .tide-count, .tide-tray, .desktab, .win-caption, .phead, .frame-fault";
/** macOS's window buttons (`--traffic-w`, `--traffic-h` in styles.css). */
const TRAFFIC: Box = { x: 0, y: 0, w: 80, h: 40 };

const rectOf = (el: Element): Box => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
/** Those that can be seen: a view that is open and not in front keeps its frame, unseen, in its place. */
const seen = (sel: string): Box[] => [...document.querySelectorAll(sel)].filter((el) => !el.hasAttribute("data-exit") && getComputedStyle(el).visibility !== "hidden").map(rectOf).filter((b) => b.w > 0 && b.h > 0);
const nativePages = (): Box[] => seen("iframe[data-native]");
function standing(): Box[] {
  const notices = restingToasts();
  return [...seen(STANDING), ...keepClearBoxes(), ...(notices ? [notices] : []), ...(trafficRoom() ? [TRAFFIC] : [])];
}

/** Hold occlusion while a card overlaps a native page and the seam's at-rest rule allows it. */
function useKeptHold(overPage: boolean): void {
  const release = useRef<(() => void) | null>(null);
  const pics = snapshots.value;
  const wanted = seamHoldWanted({
    overPage, ledgerOpen: false, canLift: liftsAtRest() && LIFTABLE_REASONS.has("kept-widget"), holding: release.current !== null,
    unliftableHeld: unliftableHeld.value, idle: !occluded.value && !desktopHeld.value && !pics, liftedNow: lifted.value !== null, picturesUp: !!pics?.pages.length,
  });
  useLayoutEffect(() => {
    if (wanted && !release.current) release.current = occlude("kept-widget");
    else if (!wanted && release.current) { release.current(); release.current = null; }
  }, [wanted]);
  useEffect(() => () => { release.current?.(); release.current = null; }, []);
}

/** Where one card stands, and what it was worked out from: the same again leaves it alone. */
interface Stood { box: Box; place: KeptPlace; area: Box }
interface Desk {
  /** The arrow keys and a drag, before the place is stored. */
  hold(id: string, box: Box | null): void;
  live(id: string, place: KeptPlace | null): void;
  boxOf(id: string): Box | undefined;
  area(): Box | null;
  /** The person opened a pill in a small window: it stays open there. */
  open(id: string): void;
}

const same = (a: Box, b: Box): boolean => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
const put = (el: HTMLElement, b: Box): void => { el.style.transform = `translate(${Math.round(b.x)}px, ${Math.round(b.y)}px)`; };

/** Places the cards, and again whenever something they depend on moves: written to the elements, so a move renders nothing. */
function useDesk(list: readonly KeptWidget[], root: { current: HTMLDivElement | null }): { desk: Desk; behind: ReadonlySet<string>; /** Shown as a pill for want of room, not because the person folded it. */ tight: ReadonlySet<string>; overPage: boolean } {
  const [behind, setBehind] = useState<ReadonlySet<string>>(new Set());
  const [overPage, setOverPage] = useState(false);
  const [tight, setTight] = useState<ReadonlySet<string>>(new Set());
  const stood = useRef(new Map<string, Stood>()).current;
  const moving = useRef(new Map<string, KeptPlace>()).current;
  const dragged = useRef<{ id: string; box: Box } | null>(null);
  const opened = useRef(new Set<string>()).current;
  /** How large each card was when it last showed whole, for whether it fits. */
  const whole = useRef(new Map<string, { size: KeptSize; w: number; h: number }>()).current;
  const last = useRef("");
  const later = useRef<() => void>(() => {});

  const lift = liftsAtRest();
  const place = useRef<() => void>(() => {});
  place.current = () => {
    const main = document.getElementById("main"), here = root.current;
    if (!main || !here) return;
    const area = rectOf(main), pages = nativePages();
    if (!(area.w > 0 && area.h > 0)) return;
    // The card the person moved last keeps its place, and the other one makes way.
    // Read from the store: what was just stored counts before it is rendered.
    const order = [...keptShown.peek()].sort((a, b) => Number(b.id === last.current) - Number(a.id === last.current));
    const taken: Box[] = [], nowBehind = new Set<string>(), nowTight = new Set<string>();
    const others = standing();
    let over = false, used = 0;
    /** How wide the card that shows whole at each side is. */
    const wide = { left: 0, right: 0 };
    for (const w of order) {
      const el = here.querySelector<HTMLElement>(`[data-kept="${CSS.escape(w.id)}"]`);
      if (!el) continue;
      const folded = el.hasAttribute("data-folded");
      el.style.setProperty("--kw-w", `${Math.floor(area.w - 2 * KEPT_MARGIN)}px`);
      el.style.setProperty("--kw-h", `${Math.floor(area.h - 2 * KEPT_MARGIN)}px`);
      const size = { w: el.offsetWidth, h: el.offsetHeight };
      if (!folded) whole.set(w.id, { size: w.size, ...size });
      const full = whole.get(w.id);
      if (!w.folded && full?.size === w.size) { 
        const side = (moving.get(w.id) ?? w.place).h, across = wide[side === "left" ? "right" : "left"];
        if (opened.has(w.id) || roomFor(full, area, used, across)) { used += full.w * full.h; wide[side] = Math.max(wide[side], full.w); } else nowTight.add(w.id);
      }
      if (dragged.current?.id === w.id) { taken.push(dragged.current.box); over ||= overlapsAny([dragged.current.box], pages); continue; }
      const p = moving.get(w.id) ?? w.place, was = stood.get(w.id);
      const wanted = boxOf(p, size, area), clear = [...others, ...taken];
      const rests = !!was && samePlace(was.place, p) && same(was.area, area) && was.box.w === size.w && was.box.h === size.h, atRest = rests && was ? was.box : null;
      let to = asideFrom(wanted, atRest, clear, area).box, hidden = false;
      if (pages.length && isDesktop() && !lift) {
        const off = asideFrom(wanted, atRest, [...clear, ...pages], area);
        if (off.clear) to = off.box; else hidden = overlapsAny([to], pages);
      }
      // A notice that comes or goes never pulls a card away from under the pointer.
      if (rests && was && el.matches(":hover")) to = was.box;
      // It glides to a new place, and follows the window and the sidebar at once.
      el.toggleAttribute("data-still", !was || !same(was.area, area));
      put(el, to);
      el.toggleAttribute("data-placed", true);
      stood.set(w.id, { box: to, place: p, area });
      taken.push(to);
      if (hidden) nowBehind.add(w.id);
      over ||= overlapsAny([to], pages);
    }
    const keep = (a: ReadonlySet<string>) => (b: ReadonlySet<string>): ReadonlySet<string> => (a.size === b.size && [...a].every((x) => b.has(x)) ? b : a);
    setBehind(keep(nowBehind));
    setTight(keep(nowTight));
    setOverPage(over);
  };

  // Every render can change a card's size, so its place is worked out again before it is painted.
  useLayoutEffect(() => { place.current(); });
  useEffect(() => {
    let frame = 0;
    const soon = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; place.current(); }); };
    later.current = soon;
    const sizes = typeof ResizeObserver === "function" ? new ResizeObserver(() => place.current()) : null;
    const main = document.getElementById("main");
    if (main) sizes?.observe(main);
    for (const el of root.current?.querySelectorAll("[data-kept]") ?? []) sizes?.observe(el);
    const settled = (e: Event) => { if (!(e.target instanceof Element && root.current?.contains(e.target))) soon(); };
    window.addEventListener("resize", soon);
    document.addEventListener("transitionend", settled);
    document.addEventListener("animationend", settled);
    const unwatch = effect(() => { void toasts.value; void islandOpen.value; void keepClearRev.value; void layout.value; void sidebarMode.value; void sidebarWidth.value; void sidebarSheet.value; soon(); });
    // A page can come up under a card with nothing in the shell's own state to say so.
    const stop = visibleInterval(soon, 1500);
    return () => { cancelAnimationFrame(frame); sizes?.disconnect(); window.removeEventListener("resize", soon); document.removeEventListener("transitionend", settled); document.removeEventListener("animationend", settled); unwatch(); stop(); };
  }, [list.map((w) => w.id).join("|")]);

  const desk = useMemo<Desk>(() => ({
    hold: (id, box) => { dragged.current = box ? { id, box } : null; if (!box) last.current = id; later.current(); },
    live: (id, p) => { if (p) { moving.set(id, p); last.current = id; } else moving.delete(id); place.current(); },
    boxOf: (id) => stood.get(id)?.box,
    area: () => { const m = document.getElementById("main"); return m ? rectOf(m) : null; },
    open: (id) => { opened.add(id); setTight((t) => new Set([...t].filter((x) => x !== id))); },
  }), []);
  return { desk, behind, tight, overPage };
}

/** Moving a card by its top (or its pill): a drag, and the arrow keys, Shift for all the way. */
function useMover(w: KeptWidget, desk: Desk, card: { current: HTMLElement | null }) {
  const drag = useRef<{ x: number; y: number; from: Box; box: Box; moved: boolean; el: HTMLElement; pointer: number } | null>(null);
  const keyed = useRef<KeptPlace | null>(null);
  /** The click that ends a drag is not a press. */
  const dropped = useRef(false);
  const keep = (place: KeptPlace) => { if (!samePlace(place, w.place)) changeKept(w.id, { place }); announce(placeWords(place)); };
  const end = (let_go: boolean) => {
    const d = drag.current, area = desk.area();
    drag.current = null;
    if (!d) return;
    if (d.el.hasPointerCapture?.(d.pointer)) d.el.releasePointerCapture(d.pointer);
    card.current?.removeAttribute("data-drag");
    if (!d.moved) return;
    desk.hold(w.id, null);
    if (let_go && area) keep(placeAt(d.box, area));
  };
  const endRef = useRef(end);
  endRef.current = end;
  useEffect(() => {
    // Escape gives up a drag and does nothing else to a card.
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && drag.current?.moved) { e.preventDefault(); e.stopPropagation(); endRef.current(false); } };
    window.addEventListener("keydown", esc, true);
    return () => { window.removeEventListener("keydown", esc, true); if (drag.current) endRef.current(false); };
  }, []);
  const settle = () => { const p = keyed.current; if (!p) return; keyed.current = null; keep(p); desk.live(w.id, null); };
  return {
    /** True once, for the click of a press that became a drag. */
    wasDrag: () => { const was = dropped.current; dropped.current = false; return was; },
    on: {
      onPointerDown: (e: PointerEvent) => {
        const from = desk.boxOf(w.id);
        dropped.current = false;
        if (e.button !== 0 || !from) return;
        const el = e.currentTarget as HTMLElement;
        el.setPointerCapture?.(e.pointerId);
        drag.current = { x: e.clientX, y: e.clientY, from, box: from, moved: false, el, pointer: e.pointerId };
      },
      onPointerMove: (e: PointerEvent) => {
        const d = drag.current, area = desk.area(), el = card.current;
        if (!d || !area || !el) return;
        const dx = e.clientX - d.x, dy = e.clientY - d.y;
        if (!d.moved && Math.hypot(dx, dy) < DRAG_PX) return;
        if (!d.moved) { d.moved = true; dropped.current = true; el.setAttribute("data-drag", ""); }
        d.box = boxOf({ h: "left", v: "top", x: d.from.x + dx - area.x - KEPT_MARGIN, y: d.from.y + dy - area.y - KEPT_MARGIN }, d.from, area);
        put(el, d.box);
        desk.hold(w.id, d.box);
      },
      onPointerUp: () => end(true),
      onPointerCancel: () => end(false),
      onLostPointerCapture: () => end(false),
      onKeyDown: (e: KeyboardEvent) => {
        if (e.metaKey || e.ctrlKey || e.altKey || drag.current) return;
        const box = desk.boxOf(w.id), area = desk.area();
        const to = box && area ? moveBy(e.key, e.shiftKey, box, area) : null;
        if (!to) return;
        e.preventDefault();
        e.stopPropagation();
        keyed.current = to;
        desk.live(w.id, to);
      },
      // One held key is one move: it is stored, and said, when the key comes up.
      onKeyUp: (e: KeyboardEvent) => { if (e.key.startsWith("Arrow")) settle(); },
      onBlur: settle,
    },
  };
}

/** The person is on the card: with the pointer, or with the keyboard. A button pressed with the mouse keeps the focus and says neither. */
const onIt = (card: HTMLElement | null): boolean => !!card && (card.matches(":hover") || !!card.querySelector(":focus-visible"));

function KeptCard({ w, desk, behind, tight }: { w: KeptWidget; desk: Desk; behind: boolean; tight: boolean }) {
  const ref = useRef<HTMLElement>(null);
  useExit(ref);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const { said, say, clear } = useSaid();
  const mover = useMover(w, desk, ref);
  const refocus = useRef(false);
  const app = appById.value.get(w.app);
  const def = app?.manifest.widgets?.find((x) => x.id === w.widget);
  const own = instanceKey(w.app, w.widget, w.input), covered = isCovered(own), st = widgetStates.value[own];
  const live = useCountdown(st?.data);
  const folded = !!w.folded || tight;
  // Folding and opening swap what is drawn: the focus goes to what took its place.
  useLayoutEffect(() => { if (refocus.current) { refocus.current = false; ref.current?.querySelector<HTMLElement>(".kw-move")?.focus({ preventScroll: true }); } }, [folded]);
  // This card does not close by itself, so what it said goes after a while.
  useEffect(() => {
    if (!said) return;
    const t = setInterval(() => { if (!onIt(ref.current)) clear(); }, SAID_MS);
    return () => clearInterval(t);
  }, [said]);
  if (!app || !def) return null;

  const title = titleWithChoice(w, def.title), name = app.manifest.name;
  const style = normalizeWidgetStyle(w.style), preset = widgetPreset(style.preset), theme = widgetThemeAttrs(style, preset);
  const attrs = {
    "data-kept": w.id, "data-widget": `${w.app}/${w.widget}`, "data-size": w.size, "data-behind": behind ? "" : undefined, inert: behind || undefined, "aria-label": `${title}, kept on screen`,
    "data-wpreset": theme["data-wpreset"], "data-wmode": theme["data-wmode"], "data-wtint": theme["data-wtint"], style: theme.style as Record<string, string>,
  };
  const cls = `kw wg-themed${theme.class ? ` ${theme.class}` : ""}`;
  const icon = <WidgetIcon app={w.app} widget={w.widget} size={16} />;
  const swap = (to: boolean) => { refocus.current = !!ref.current?.contains(document.activeElement); if (to) coverAgain(own); else desk.open(w.id); if (!!w.folded !== to) changeKept(w.id, { folded: to }); };

  if (folded) {
    // Never more than the widget's glance, as in the top bar, whoever is looking.
    const chip = live ? topbarChip(audienceFilter(live, def.privacy, "topbar", own), def.title) : null;
    return (
      <section ref={ref} class={cls} data-folded="" {...attrs}>
        <button type="button" class="kw-pill kw-move" aria-label={`${chip?.label ?? def.title}. Open the card`} title="Open the card. Drag it, or use the arrow keys, to move it." {...mover.on as object}
          onClick={() => { if (!mover.wasDrag()) swap(false); }}>
          {icon}<span class="t">{chip?.text ?? def.title}</span>
        </button>
      </section>
    );
  }

  const f = live ? audienceFilter(live, def.privacy, "sidebar", own) : null;
  const full = f?.level === "full" && st?.status !== "off" ? f.data as unknown as WidgetData | undefined : undefined;
  const drawn = f?.level === "glance" ? f.glance : undefined;
  const state = widgetLine(w, st), line = covered ? null : state.line;
  const rows = ROWS[w.size];
  const act = f?.interactive ? {
    // What is typed in the box outlives a card that folds, or goes for a slide show.
    typed: { read: () => typedIn(w.id), write: (text: string) => keepTyped(w.id, text) },
    open: (to: WidgetOpen) => openWidgetTarget(to),
    run: (a: Parameters<typeof runWidgetButton>[1]) => { clear(); return runWidgetButton(w.app, a, () => void readWidget(w, true), say); },
    runMany: (list: Parameters<typeof runWidgetMany>[1]) => { clear(); return runWidgetMany(w.app, list, () => void readWidget(w, true), say); },
  } as unknown as WgActions : undefined;
  const body = covered ? <WidgetCovered k={own} title={def.title} /> : full ? undefined
    : f?.level === "redacted" && f.data ? <RedactedView data={f.data} limitedBy={f.limitedBy} rows={rows} />
    : drawn?.text ? <div class="wv wv-empty">{drawn.icon && <Icon name={drawn.icon} size={13} />} {drawn.text}</div>
    : f?.level === "hidden" ? <div class="wv wv-empty">Hidden for privacy.</div>
    : !st ? <WidgetSkeleton />
    : <div class="wv wv-empty">Nothing to show right now.</div>;
  const openMenu = (el: Element) => { const r = el.getBoundingClientRect(); setMenu({ x: Math.max(8, r.right - 210), y: r.bottom + 4 }); };
  const from = (then: () => void) => () => { setMenu(null); then(); };
  const close = () => {
    const mine = ref.current, next = mine?.contains(document.activeElement) ? mine.parentElement?.querySelector<HTMLElement>(`[data-kept]:not([data-kept="${CSS.escape(w.id)}"]) .kw-move`) ?? frontPane() : null;
    takeOffScreen(w.id);
    giveFocus(next);
  };
  return (
    <section ref={ref} class={cls} {...attrs}>
      <header class="kw-h">
        {/* The top is what the card is held by. Enter opens the menu, which has the corners for anyone who cannot drag. */}
        <button type="button" class="kw-move" aria-label={`${title}. Move with the arrow keys, Enter for more`} title="Drag to move it" aria-haspopup="menu" {...mover.on as object}
          onClick={(e) => { if (mover.wasDrag()) return; if (e.detail === 0) openMenu(e.currentTarget); else if ((e.target as Element).closest("[data-choose]")) openChoices("screen", w.id); }} onContextMenu={(e) => { e.preventDefault(); openMenu(e.currentTarget); }}>
          {icon}<span class="t"><ChoiceName w={w} title={def.title} place="screen" drag /></span>
        </button>
        <span class="kw-tools">
          <button type="button" class="ib mini-ib" aria-label={`${title} options`} title="Options" aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => openMenu(e.currentTarget)}><Icon name="more" size={14} /></button>
          <IconButton icon="minus" size={14} label={`Fold ${title}`} title="Make it a small pill" onClick={() => swap(true)} />
          <IconButton icon="x" size={14} label={`Close ${title}`} title="Take it off the screen" onClick={close} />
        </span>
      </header>
      <WidgetCard class="kw-card" size={w.size} title={title} bare style={{ ...style, split: false }} preset={preset} data={full as unknown as WgData | undefined} body={body} act={act} rows={rows} now={widgetNow.value} />
      {line && <WidgetStateLine tone={line.tone === "info" ? "muted" : line.tone} text={line.said ? "" : line.text} action={line.action && line.actionLabel ? { label: line.actionLabel, onClick: () => fixWidget(w, state) } : undefined} />}
      <div class="kw-said" role="status">{said && act && <><Icon name="check" size={13} /><span class="t">{said.text}</span></>}
        {act && said?.undo && <button type="button" class="btn ghost sm" onClick={() => { const undo = said.undo; clear(); undo?.(); }}>Undo</button>}
      </div>
      {menu && (
        <Popover x={menu.x} y={menu.y} width={210} label={`${title} options`} onClose={() => setMenu(null)}>
          <MenuItem icon="link" onClick={from(() => openWidgetTarget({ app: w.app, view: def.detail?.view, params: def.detail?.params }))}>Open {name}</MenuItem>
          {canChoose(w) && <MenuItem icon="sliders" onClick={from(() => openChoices("screen", w.id))}>Choose what it shows…</MenuItem>}
          <CopyWidgetText w={w} title={title} onDone={() => setMenu(null)} />
          <MenuSep />
          {SIZES.map((s) => <MenuItem key={s.size} check={w.size === s.size} onClick={from(() => changeKept(w.id, { size: s.size }))}>{s.label}</MenuItem>)}
          <MenuSep />
          {CORNERS.map((c) => <MenuItem key={c.label} check={samePlace(c.place, w.place)} onClick={from(() => { changeKept(w.id, { place: c.place }); announce(c.label); })}>{c.label}</MenuItem>)}
        </Popover>
      )}
    </section>
  );
}

function Kept({ list }: { list: readonly KeptWidget[] }) {
  const root = useRef<HTMLDivElement>(null);
  const { desk, behind, tight, overPage } = useDesk(list, root);
  useKeptHold(overPage);
  return <div ref={root} class="kws">{list.map((w) => <KeptCard key={w.id} w={w} desk={desk} behind={behind.has(w.id)} tight={tight.has(w.id)} />)}</div>;
}

export function KeptWidgetsMount() {
  useEffect(() => { wireWidgets(); }, []);
  const list = keptShown.value;
  const sig = list.map((w) => instanceKey(w.app, w.widget, w.input)).join("|");
  // The host refreshes what is on screen, and stops when it is not.
  useEffect(() => {
    if (!sig) return;
    void watchWidgets(HOLDER, list.map((w) => ({ app: w.app, widget: w.widget, input: w.input })));
    return () => { void unwatchWidgets(HOLDER); };
  }, [sig]);
  return list.length ? <Kept list={list} /> : null;
}
