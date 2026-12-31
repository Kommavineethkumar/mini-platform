// Web pages on the open board (docs/design/canvas-pages.md), Labs `labsPages`, off by default: which page the person is at, when it
// works and when it is a picture, stepping in and back out, and the bar above it (PageBar.tsx). What is a page and where it stands is
// page.ts, the working pages live.ts, the pictures shots.ts and photos.ts. With the switch off no page is opened and no picture is
// taken; cards already on a board show their title and still open in the Browser.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { platformKind, reducedMotion } from "@mini/kit";
import { mini } from "@mini/sdk";
import { commands, type CommandContext } from "../commands";
import { linkSource, linkText, type Link } from "../linkCards";
import { toLocal, type DocOp, type Rect, type Shape, type ShapeId } from "../model";
import { between } from "../fractional";
import type { Layout } from "../spatial";
import type { Pt, Viewport } from "../tools";
import type { EaseHow } from "../useViewport";
import { wheelZoom } from "../wheelZoom";
import { createLive, type Live, type Refused } from "./live";
import { pageOps } from "./ops";
import { nearPage, onScreen, PAGE_CARD, pageOf, pageShape, rowOf, viewAt, viewOut, wholly, type BoardPage, type Near } from "./page";
import { PageBar } from "./PageBar";
import type { PagesNow } from "./pageDraw";
import { createPhotos, type Photos } from "./photos";
import { createShots, type Kv, type Shots } from "./shots";

/** The Canvas app's own Labs switch (manifest setting `labsPages`): only an explicit `true` turns it on. */
export const pagesLab = (settings: unknown): boolean => !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsPages === true;

/** The board has come to rest when nothing moved for this long. */
const REST_MS = 170;
/** Stepping into a page and out of it. It sets off fast and lands softly. */
export const STEP_MS = 420;
const land = (t: number) => 1 - (1 - t) ** 4;
const NOTE_MS = 6000;
/** What stands over the board and would lie under a working page. The first ones make way while the person is in a page. */
const OVER = ".sel-float, .colour-bar, .canvas-overview, .board-dock, .toast-wrap > *, .mini-toast, .laser-pill, .mini-menu, .mini-scrim, .mini-sheet, [role='menu'], [role='dialog'], [role='listbox']";

const VIEWS = "mini.canvas.pages.views.v1", VIEWS_MAX = 40;
const num = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
/** Where each board of pages was left on this device, the last ones only. */
export async function readViews(kv: Kv): Promise<Record<string, Viewport>> {
  const raw = (await kv.get(VIEWS).catch(() => null)) as Record<string, Viewport> | null, out: Record<string, Viewport> = {};
  if (raw && typeof raw === "object") for (const [k, v] of Object.entries(raw).slice(-VIEWS_MAX)) if (v && num(v.x) && num(v.y) && num(v.zoom) && v.zoom > 0) out[k] = { x: v.x, y: v.y, zoom: v.zoom };
  return out;
}
let leaving: ReturnType<typeof setTimeout> | undefined;
/** Written once the board has been still for a moment, so a long pan is one write. */
function leaveView(kv: Kv, board: string, v: Viewport) {
  clearTimeout(leaving);
  leaving = setTimeout(() => void readViews(kv).then((all) => {
    const { [board]: was, ...rest } = all;
    if (was && was.x === v.x && was.y === v.y && was.zoom === v.zoom) return;
    return kv.set(VIEWS, Object.fromEntries([...Object.entries(rest).slice(1 - VIEWS_MAX), [board, { x: v.x, y: v.y, zoom: v.zoom }]]));
  }).catch(() => {}), 600);
}

export interface PagesHost {
  kv: Kv | undefined;
  /** The open board, as one key; null while there is none. */
  board: string | null;
  shared: boolean; readOnly: boolean;
  /** Presenting, an earlier version is up, or words are being typed. */
  hidden: boolean;
  layout: () => Layout; doc: Layout["doc"];
  vpRef: { current: Viewport }; shownRef: { current: Viewport };
  stageRef: { current: HTMLDivElement | null }; canvasRef: { current: HTMLCanvasElement | null };
  now: { current: (() => PagesNow) | null };
  idle: () => boolean;
  invalidate: () => void;
  easeTo: (v: Viewport, how?: EaseHow) => void;
  setViewport: (v: Viewport) => void;
  zoomAt: (p: Pt, factor: number) => void;
  setSelection: (ids: ShapeId[]) => void;
  commit: (ops: DocOp[]) => boolean; nextId: () => ShapeId; arrive: (id: ShapeId) => void;
  openBrowser: (url: string, title: string) => void;
  say: (text: string, ok: boolean) => void;
}
export interface BoardPages {
  /** The switch is on: links that come in are pages. */
  on: boolean;
  /** The page the person is at: it has its own way to open it. */
  at: ShapeId | null;
  /** Steps into this page. False for any other shape. */
  open(id: ShapeId): boolean;
  /** The person put these on the board here, so they are opened for their picture. */
  mine(urls: readonly string[]): void;
  /** After each paint of the board. */
  painted(): void;
  /** The board shows a page and nothing round it: its other furniture makes way. */
  inside: boolean;
  node: ComponentChildren;
}
const REFUSED: Record<Refused, string> = {
  permission: "This page asked for something a page on a board can't have, like the camera. Open it in the Browser for that.",
  "sign-in": "This page asks for a name and a password of its own. Open it in the Browser to sign in.",
  file: "A page on a board can't take files. Open it in the Browser for that.",
  download: "A page on a board can't download. Open it in the Browser for that.",
};

export function useBoardPages(host: PagesHost): BoardPages {
  const live = useRef(host);
  live.current = host;
  const [on, setOn] = useState(() => { try { return pagesLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => mini.on("settings", (s) => setOn(pagesLab(s))), []);
  const cards = useMemo(() => new Map([...host.doc].flatMap(([id, s]) => { const p = on ? pageOf(s) : null; return p ? [[id, p] as const] : []; })), [host.doc, on]);
  const cardsRef = useRef(cards);
  cardsRef.current = cards;

  const [at, setAt] = useState<{ id: ShapeId; whole: boolean } | null>(null);
  const [inside, setInside] = useState<ShapeId | null>(null);
  const [note, setNote] = useState<{ text: string; go?: ShapeId } | null>(null);
  const [, again] = useState(0);
  const bar = useRef<HTMLDivElement>(null);
  const noteTimer = useRef<ReturnType<typeof setTimeout>>();
  const tellNote = (text: string, go?: ShapeId) => { clearTimeout(noteTimer.current); setNote(go ? { text, go } : { text }); noteTimer.current = setTimeout(() => setNote(null), NOTE_MS); };
  const st = useRef<{ near: Near | null; in: ShapeId | null; back: Viewport | null; view: string; rest: ReturnType<typeof setTimeout> | undefined; focus: boolean; working: boolean; last: number; off: boolean; seen: boolean }>({ near: null, in: null, back: null, view: "", rest: undefined, focus: false, working: false, last: 0, off: false, seen: true });

  const stage = () => { const s = live.current.stageRef.current; return { w: s?.clientWidth ?? 0, h: s?.clientHeight ?? 0 }; };
  const boxes = function* () { const layout = live.current.layout(); for (const id of cardsRef.current.keys()) { const box = layout.hidden.has(id) ? undefined : layout.bounds(id); if (box) yield { id, box }; } };
  /** What the last paint had of the pages, for as long as it is so: the board's kept picture is then used again while it is moved. */
  const look = useRef<PagesNow | null>(null);
  const self = useMemo((): { shots: Shots; live: Live; photos: Photos } | null => {
    if (!on || !host.kv) return null;
    const shots = createShots({ kv: host.kv, tell: () => { look.current = null; live.current.invalidate(); } });
    const pages = createLive({
      ops: pageOps, shots, still: reducedMotion,
      tell: () => { look.current = null; again((n) => n + 1); live.current.invalidate(); },
      there: (id) => {
        if (!st.current.focus || st.current.in !== id) return;
        st.current.focus = false;
        // Into the page, so the arrows and Space scroll it: a key that does nothing by itself.
        const page = pages.pageId(id);
        if (page) void pageOps.call("input", { id: page, action: "press", key: "Shift" }).catch(() => {});
      },
      leave: (id, l) => {
        const h = live.current, box = h.layout().bounds(id), v = h.vpRef.current;
        if (l.why === "escape") { void actsRef.current.out(); return; }
        if (!box) return;
        const o = onScreen(box, v);
        settleOff();
        if (l.why === "zoom") h.zoomAt({ x: o.x + l.x * o.w, y: o.y + l.y * o.h }, wheelZoom(l.by, platformKind()));
        else h.setViewport({ ...v, x: v.x + l.dx / v.zoom, y: v.y + l.dy / v.zoom });
      },
      link: (id, url) => actsRef.current.link(id, url),
      refused: (_, what) => tellNote(REFUSED[what]),
    });
    const photos = createPhotos({
      ops: pageOps, shots, told: () => { look.current = null; if (st.current.near) again((n) => n + 1); live.current.invalidate(); },
      may: () => st.current.seen && live.current.board !== null && !live.current.hidden && live.current.idle() && !st.current.off,
      want: () => {
        const v = live.current.vpRef.current, s = stage(), mx = v.x + s.w / 2 / v.zoom, my = v.y + s.h / 2 / v.zoom, all: { page: BoardPage; far: number }[] = [];
        for (const { id, box } of boxes()) { const page = cardsRef.current.get(id); if (page && shots.known(page.url)?.own) all.push({ page, far: Math.hypot(box.x + box.w / 2 - mx, box.y + box.h / 2 - my) }); }
        return all.sort((a, b) => a.far - b.far).map((a) => a.page);
      },
    });
    look.current = null;
    return { shots, live: pages, photos };
  }, [on, host.kv]);
  useEffect(() => () => { if (self) { clearTimeout(st.current.rest); self.photos.close(); self.live.close(); self.shots.close(); } }, [self]);

  /** The working page gives way to its picture, now. */
  const settleOff = () => { if (st.current.working) { st.current.working = false; self?.live.aim(null); } };
  /** Nothing of Canvas's own lies where the page would. */
  const clear = (on: Rect): boolean => {
    const c = live.current.canvasRef.current, app = c?.closest(".canvas-app");
    if (!c || !app) return false;
    const o = c.getBoundingClientRect(), x = o.left + on.x, y = o.top + on.y;
    for (const el of Array.from(app.ownerDocument.querySelectorAll<HTMLElement>(OVER))) {
      if (bar.current?.contains(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width && r.height && r.left < x + on.w && r.right > x && r.top < y + on.h && r.bottom > y && getComputedStyle(el).visibility !== "hidden") return false;
    }
    return true;
  };
  /** The board stands still: the page the person is at works, if it can. */
  const settle = () => {
    const h = live.current, s = st.current, near = s.near, v = h.vpRef.current;
    if (!self || !h.board) return;
    if (h.shownRef.current !== v && (h.shownRef.current.x !== v.x || h.shownRef.current.zoom !== v.zoom)) { rest(); return; }
    const dpr = window.devicePixelRatio || 1, big: string[] = [], size = stage();
    for (const { id, box } of boxes()) { const o = onScreen(box, v), p = cardsRef.current.get(id); if (p && o.w * dpr > 220 && o.x < size.w && o.y < size.h && o.x + o.w > 0 && o.y + o.h > 0) big.push(p.url); }
    if (h.kv && cardsRef.current.size) leaveView(h.kv, h.board, s.in && s.back ? s.back : v);
    void self.shots.near(big);
    self.photos.kick();
    const page = near && cardsRef.current.get(near.id), box = near && h.layout().bounds(near.id), c = h.canvasRef.current;
    if (!near || !page || !box || !c || s.off || h.hidden || !s.seen || !h.idle()) { settleOff(); return; }
    const o = onScreen(box, v);
    if (!wholly(o, size) || !self.shots.known(page.url)?.own) { settleOff(); return; }
    if (!clear(o)) { settleOff(); rest(400); return; }
    const r = c.getBoundingClientRect();
    s.working = true;
    self.live.aim({ id: near.id, page, on: { x: r.left + o.x, y: r.top + o.y, w: o.w, h: o.h } });
  };
  const rest = (ms = REST_MS) => { clearTimeout(st.current.rest); st.current.rest = setTimeout(() => settleRef.current(), ms); };
  const settleRef = useRef(settle);
  settleRef.current = settle;

  const painted = () => {
    const h = live.current, s = st.current;
    if (!self) return;
    const v = h.vpRef.current, size = stage(), near = h.hidden || !h.board ? null : nearPage(boxes(), v, size), box = near && h.layout().bounds(near.id);
    // The bar goes with the picture on its way, as the card does.
    const el = bar.current;
    if (el && box) {
      const o = onScreen(box, h.shownRef.current), x = Math.round(Math.max(4, o.x)), y = Math.round(Math.max(4, o.y - el.offsetHeight - 6));
      el.style.transform = `translate(${x}px, ${y}px)`; el.style.width = `${Math.round(Math.min(size.w - 4, o.x + o.w) - x)}px`;
    }
    const view = `${v.x},${v.y},${v.zoom},${size.w},${size.h}|${near?.id ?? ""}|${box ? `${box.x},${box.y},${box.w},${box.h}` : ""}`;
    if (view === s.view) return;
    s.view = view;
    s.near = near;
    // Moved: the picture under the page is what moves.
    settleOff();
    if (s.in && near?.id !== s.in) { s.in = null; setInside(null); }
    setAt((was) => (was?.id === near?.id && was?.whole === near?.whole ? was : near ? { id: near.id, whole: near.whole } : null));
    rest();
  };
  const now = (): PagesNow => {
    const s = self, near = st.current.near, at = near ? live.current.doc.get(near.id) ?? null : null, opening = !!near && s?.live.state(near.id) === "opening", reduced = reducedMotion(), was = look.current;
    if (was && !was.moving && was.at === at && was.opening === opening && was.reduced === reduced) { was.now = Date.now(); return was; }
    const next: PagesNow = {
      picture: (u, z) => s?.shots.get(u, z) ?? null, known: (u) => s?.shots.known(u) ?? null, turned: (u) => s?.shots.turned(u) ?? null, under: (u) => s?.photos.under(u) ?? false,
      at, opening, reduced, now: Date.now(), moving: false,
    };
    look.current = next;
    return next;
  };
  host.now.current = self ? now : null;

  const step = (id: ShapeId, ms = STEP_MS): boolean => {
    const h = live.current, page = cardsRef.current.get(id), box = h.layout().bounds(id), size = stage();
    if (!self || !page || !box || !size.w) return false;
    const s = st.current;
    if (!s.in) s.back = { ...h.vpRef.current };
    self.shots.own([page.url]);
    s.in = id; s.focus = true;
    setInside(id); setNote(null);
    h.setSelection([]);
    h.easeTo(viewAt(box, page.wide, size), { ms, curve: land });
    rest();
    return true;
  };
  const acts = {
    out: async () => {
      const h = live.current, s = st.current, id = s.in ?? s.near?.id;
      if (!id) return;
      await self?.live.last(id);
      const box = h.layout().bounds(id), size = stage(), back = s.in ? s.back : null;
      s.in = null; s.back = null; s.focus = false;
      setInside(null);
      settleOff();
      if (box) h.easeTo(back && onScreen(box, back).w < size.w * 0.9 ? back : viewOut(box, size), { ms: STEP_MS, curve: land });
      h.setSelection([id]);
      h.canvasRef.current?.focus({ preventScroll: true });
    },
    /** To the page beside this one, in its row. */
    go: async (by: 1 | -1) => {
      const h = live.current, s = st.current, id = s.in ?? s.near?.id, layout = h.layout();
      if (!id) return;
      const row = rowOf(id, new Map([...boxes()].map(({ id, box }) => [id, { box, parent: String(layout.tree.parents.get(id) ?? "root") }]))), next = row[row.indexOf(id) + by];
      if (!next) return;
      await self?.live.last(id);
      step(next);
    },
    link: (id: ShapeId, url: string) => {
      const h = live.current, layout = h.layout(), box = layout.bounds(id), t = Date.now();
      if (h.shared || h.readOnly || !box) { h.openBrowser(url, ""); return; }
      // One press opens one page: a page that asks for more is not followed.
      if (t - st.current.last < 1200) return;
      st.current.last = t;
      const there = [...boxes()].find((b) => cardsRef.current.get(b.id)?.url === url);
      if (there) { tellNote("That page is on this board already.", there.id); return; }
      const spot: Rect = { x: box.x, y: box.y + box.h + PAGE_CARD.over, w: box.w, h: box.h };
      while (layout.seen(spot).some((o) => { const b = layout.bounds(o), s = layout.doc.get(o); return !!b && s?.kind !== "frame" && s?.kind !== "connector" && b.x < spot.x + spot.w && b.x + b.w > spot.x && b.y < spot.y + spot.h && b.y + b.h > spot.y; })) spot.y += box.h + PAGE_CARD.over;
      // In the same frame while it fits there.
      const parent = layout.tree.parents.get(id) ?? "root", frame = parent === "root" ? null : layout.bounds(parent as ShapeId), inFrame = !!frame && spot.y + spot.h <= frame.y + frame.h, to = inFrame ? parent : "root";
      const kids = layout.tree.children.get(to) ?? [], lastKid = kids[kids.length - 1], pos = between((lastKid && (layout.doc.get(lastKid) as { parent?: { pos?: string } } | undefined)?.parent?.pos) || null, null);
      const p = toLocal(layout, to, { x: spot.x, y: spot.y }), made = h.nextId(), shape = pageShape({ url } as Link, p, { id: to, pos }, { w: box.w, h: box.h });
      if (!shape || !h.commit([{ op: "create", id: made, shape: shape as Shape }])) { h.openBrowser(url, ""); return; }
      self?.shots.own([url]);
      h.arrive(made);
      tellNote("That link is now a page under this one.", made);
    },
    keep: (id: ShapeId) => {
      const s = self?.live.now(id), source = s && linkSource({ url: s.url, title: s.title } as Link);
      if (!s || source?.kind !== "page" || !live.current.commit([{ op: "update", id, patch: { source, text: linkText(s.url, source.title) } }])) { tellNote("That address can't be kept on a board."); return; }
      self?.shots.own([source.url]);
      live.current.say("The card opens this page now. Undo takes it back.", true);
    },
  };
  const actsRef = useRef(acts);
  actsRef.current = acts;

  // The pages of this board: what the device has of them is read at once, and one that went is let go.
  useEffect(() => {
    if (!self) return;
    let over = false;
    const v = host.vpRef.current, size = stage(), far = (b: Rect) => Math.hypot(b.x + b.w / 2 - v.x - size.w / 2 / v.zoom, b.y + b.h / 2 - v.y - size.h / 2 / v.zoom);
    // The ones in sight first, so the board fills from where the person looks.
    const near = [...boxes()].sort((a, b) => far(a.box) - far(b.box)).flatMap(({ id }) => { const p = cards.get(id); return p ? [p] : []; });
    void self.shots.open(near).then(() => { if (!over) { self.photos.kick(); rest(); } });
    host.invalidate();
    return () => { over = true; };
  }, [self, cards]);
  // A board of pages opens where it was left, also after Mini was closed. A link to a shape, or a hand on the board, wins.
  const back = useRef<string | null>(null), some = cards.size > 0;
  useEffect(() => {
    const { board, kv } = live.current;
    if (!self || !board || !some || !kv || back.current === board) return;
    back.current = board;
    const was = live.current.vpRef.current;
    void readViews(kv).then((views) => { const v = views[board]; if (v && live.current.board === board && live.current.vpRef.current === was) live.current.setViewport(v); });
  }, [self, host.board, some]);
  const had = useRef<ReadonlyMap<ShapeId, BoardPage>>(new Map());
  useEffect(() => { for (const id of had.current.keys()) if (!cards.has(id)) self?.live.drop(id); had.current = cards; }, [cards, self]);
  useEffect(() => () => { const s = st.current; s.in = null; s.back = null; s.near = null; s.view = ""; s.working = false; setInside(null); setAt(null); for (const id of had.current.keys()) self?.live.drop(id); }, [host.board, self]);
  useEffect(() => { if (host.hidden) settleOff(); st.current.view = ""; host.invalidate(); }, [host.hidden]);
  useEffect(() => mini.on("visibility", (v) => { st.current.seen = v !== false; if (v === false) settleOff(); else rest(); }), [self]);
  // The pane moved in Mini's window, or its size changed.
  useEffect(() => mini.on("rect", () => { settleOff(); rest(); }), [self]);
  // While a page is there Canvas may put something of its own over it: a message, a bar. Then the page is a picture until that has gone.
  const working = !!at && self?.live.state(at.id) === "here";
  useEffect(() => {
    if (!working) return;
    const look = () => { const n = st.current.near, box = n && live.current.layout().bounds(n.id); if (box && !clear(onScreen(box, live.current.vpRef.current))) { settleOff(); rest(300); } };
    // As it is put there, and again a moment later: a menu can grow into place.
    const seen = typeof MutationObserver === "function" ? new MutationObserver(look) : null, t = setInterval(look, 300);
    seen?.observe(document.body, { childList: true, subtree: true });
    return () => { seen?.disconnect(); clearInterval(t); };
  }, [working]);
  // In a page, with the keyboard on the board: the arrows go along the row, Enter into the page and Escape out.
  useEffect(() => {
    if (!inside) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.isComposing) return;
      const t = e.target as Element | null, own = t === live.current.canvasRef.current || t === document.body, inBar = !!bar.current?.contains(t);
      if (!own && !inBar) return;
      if (e.key === "Escape") void actsRef.current.out();
      else if (e.key === "ArrowLeft" || e.key === "ArrowRight") void actsRef.current.go(e.key === "ArrowLeft" ? -1 : 1);
      else if (own && e.key === "Enter") { const p = self?.live.pageId(inside); if (p) void pageOps.call("input", { id: p, action: "press", key: "Shift" }).catch(() => {}); }
      else return;
      e.preventDefault(); e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [inside, self]);
  useEffect(() => {
    if (!self) return;
    const one = (c: CommandContext) => (c.selection.length === 1 && pageOf(c.doc.get(c.selection[0] as ShapeId)) ? c.selection[0] : undefined);
    const strangers = () => [...cardsRef.current.values()].filter((p) => !self.shots.known(p.url)?.own).map((p) => p.url);
    const offs = [
      commands.register({ id: "page.open", label: "Go into this page", shortcut: "Enter", keywords: ["web", "live", "zoom", "site"], enabled: (c) => !c.presenting && !!one(c), run: (c) => { const id = one(c); if (id) step(id); } }),
      commands.register({ id: "page.pictures", label: "Get pictures of the pages here", keywords: ["web", "thumbnail", "preview", "site"], enabled: () => strangers().length > 0, run: () => { self.shots.own(strangers()); self.photos.kick(); } }),
      commands.register({ id: "page.forget", label: "Remove page pictures from this device", keywords: ["web", "clear", "thumbnail", "privacy"], enabled: () => cardsRef.current.size > 0, run: () => void self.shots.clear().then(() => live.current.say("The pictures of web pages are off this device.", true)) }),
    ];
    return () => { for (const o of offs) o(); };
  }, [self]);

  const page = at && cards.get(at.id), state = at && self ? self.live.state(at.id) : null, seen = at && self?.live.now(at.id), known = page && self?.shots.known(page.url);
  const row = at && inside ? rowOf(at.id, new Map([...boxes()].map(({ id, box }) => [id, { box, parent: String(host.layout().tree.parents.get(id) ?? "root") }]))) : [], place = at ? row.indexOf(at.id) : -1;
  return {
    on: !!self, at: at?.id ?? null, inside: inside !== null, painted,
    open: (id) => step(id),
    mine: (urls) => { self?.shots.own(urls); self?.photos.kick(); },
    node: self && at && page && !host.hidden ? (
      <PageBar key={at.id} barRef={bar} page={page} title={seen?.title || known?.title || page.title} address={seen?.url ?? known?.to ?? page.url} state={state} why={self.live.why(at.id) ?? null} note={note}
        inside={inside === at.id} prev={place > 0 ? () => void acts.go(-1) : null} next={place >= 0 && place < row.length - 1 ? () => void acts.go(1) : null}
        moved={!!seen && state !== "opening" && seen.url.split("#")[0] !== page.url.split("#")[0] && !host.readOnly} onKeep={() => acts.keep(at.id)}
        onIn={() => step(at.id)} onOut={() => void acts.out()} onBrowser={() => host.openBrowser(seen?.url ?? page.url, seen?.title ?? page.title)} onAgain={() => self.live.again(at.id)} onGo={(id) => { setNote(null); step(id); }} place={host.invalidate} />
    ) : null,
  };
}
