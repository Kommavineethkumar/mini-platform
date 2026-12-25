// The working pages of a board (docs/design/canvas-pages.md). One page works at a time, over its card; a few more are kept as they
// were, out of sight, so going back to one is at once. The rest of the board is pictures (shots.ts).
//
// The page is a view of the system's that lies over the board, and the system can't cut it at the board's edge or move it with the
// board between two frames. So it is there only while the board stands still and all of the page is in sight; its picture, which is
// always drawn under it, is what moves. To change from the one to the other without a flash the page is first set, at its final size,
// beside the window, a picture of it taken there and drawn on its card, and then the page itself put over that same picture.
import type { Rect, ShapeId } from "../model";
import { whole, type PageEvent, type PageOps } from "./ops";
import type { BoardPage } from "./page";
import { PAGE_STATE, QUIET, readState, scrollScript, type PageState } from "./pageScript";
import { drawing, type Drawing, type Shots } from "./shots";

/** How many pages are kept open, the working one included. One with something typed in it is let go last. */
export const WARM = 3, WARM_TYPED = 6;
/** Out of sight and untouched this long, a page is let go. Its picture, and how far it was scrolled, stay. */
export const SLEEP_AFTER_MS = 10 * 60_000;
/** The soft change from a page's picture to the page. */
export const FADE_MS = 160;
const LOOK_MS = 120, SNAP_MS = 3000, OPEN_MS = 12_000, REST_MS = 220;
/** Beside the window, never in it: laid out and drawn at its size, and seen by nobody. */
const away = (r: Rect): Rect => ({ ...r, x: -(r.w + 2000) });

export type Refused = "permission" | "sign-in" | "file" | "download";
export interface LiveHost {
  ops: PageOps; shots: Shots;
  /** Something the bar or the board shows changed. */
  tell: () => void;
  /** The person meant the board. */
  leave: (id: ShapeId, l: NonNullable<PageState["leave"]>) => void;
  /** A link in the page that asks for a window of its own. */
  link: (id: ShapeId, url: string) => void;
  /** The page asked for what a page on a board does not give. It was told no. */
  refused: (id: ShapeId, what: Refused) => void;
  /** It is over its card, for the keyboard. */
  there: (id: ShapeId) => void;
  still: () => boolean;
  now?: () => number; draw?: Drawing;
}
export type LiveState = "opening" | "here" | "aside" | "gone";
export interface Aim { id: ShapeId; page: BoardPage; /** Its card in this frame, in CSS pixels. */ on: Rect }
interface Page { of: ShapeId; page: BoardPage; id: string; at: "away" | "over" | "hidden"; on: Rect; zoom: number; loaded: boolean; gone: string | null; seen: PageState | null; shot: { y: number; url: string; at: number } | null; used: number; opened: Promise<boolean> | null; over: boolean }

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const same = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
export const goneWords = (error?: string): string => (/dns|resolve|host|name/i.test(error ?? "") ? "This address can't be found." : /tls|cert|ssl/i.test(error ?? "") ? "This site's security could not be checked." : "This page can't be opened now.");

export function createLive(host: LiveHost) {
  const { ops, shots } = host, now = host.now ?? Date.now, draw = host.draw ?? drawing;
  const pages = new Map<ShapeId, Page>();
  let aim: Aim | null = null, turn = 0, over = false, timer: ReturnType<typeof setTimeout> | undefined;
  const quiet = (p: Promise<unknown>) => void p.catch(() => {});
  const call = (p: Page, op: string, args: Record<string, unknown> = {}) => ops.call(op, { id: p.id, ...args });

  /** What stays of a page on this device when it is put aside. */
  const remember = (p: Page) => {
    const s = p.seen;
    if (!s) return;
    const door = s.secret, to = s.url !== p.page.url && /^https?:/.test(s.url) ? s.url : undefined;
    shots.keep(p.page.url, { own: true, ...(s.title ? { title: s.title } : {}), y: s.y, to, door, gone: undefined } as never, { device: true, bare: door || !p.shot });
  };
  const close = (p: Page) => { if (p.over) return; p.over = true; if (pages.get(p.of) === p) pages.delete(p.of); if (p.id) quiet(call(p, "close")); };
  const aside = (p: Page) => {
    if (p.at !== "over") return;
    p.at = "hidden"; p.used = now();
    // Its picture is drawn under it already, so it can go at once.
    quiet(call(p, "hide")); quiet(ops.eval(p.id, QUIET));
    remember(p);
  };
  const room = () => {
    const idle = [...pages.values()].filter((p) => p.at !== "over" && p.of !== aim?.id).sort((a, b) => a.used - b.used);
    for (const p of idle.filter((p) => !p.seen?.typed)) { if (pages.size < WARM) return; close(p); }
    for (const p of idle) { if (pages.size < WARM_TYPED) return; close(p); }
  };

  const look = async (p: Page): Promise<PageState | null> => {
    const s = readState(await ops.eval(p.id, PAGE_STATE).catch(() => null));
    if (s && !p.over) p.seen = s;
    return s;
  };
  const snap = async (p: Page): Promise<boolean> => {
    const y = p.seen?.y ?? 0, url = p.seen?.url ?? p.page.url, data = await ops.capture(p.id).catch(() => null);
    if (!data || p.over || over) return false;
    try { const pic = await draw.decode(data); if (p.over || over) { pic.close?.(); return false; } shots.sharp(p.page.url, pic); } catch { return false; }
    p.shot = { y, url, at: now() };
    return true;
  };

  const open = async (p: Page): Promise<boolean> => {
    const known = shots.known(p.page.url);
    try { p.id = (await ops.create({ url: known?.to ?? p.page.url, bounds: away(p.on), visible: true })).id; } catch (e) { p.gone = e instanceof Error && /limit|too many/i.test(e.message) ? "Too many pages are open. Close some and try again." : goneWords(); host.tell(); return false; }
    if (p.over || over) { quiet(call(p, "close")); return false; }
    quiet(call(p, "zoom", { factor: p.zoom }));
    const began = now();
    // Ready when its words are there: a page that goes on loading pictures works meanwhile.
    for (;;) {
      await wait(LOOK_MS);
      if (p.over || over) return false;
      if (p.gone) return false;
      const s = await look(p);
      if (s && (p.loaded || now() - began > 2500)) break;
      if (now() - began > OPEN_MS) { if (s) break; p.gone = "This page is taking too long to open."; host.tell(); return false; }
    }
    if (known?.y) { quiet(ops.eval(p.id, scrollScript(known.y))); await wait(REST_MS); await look(p); }
    return !p.over;
  };

  /** Puts the aimed page over its card. */
  const bring = async (a: Aim) => {
    const mine = ++turn, on = whole(a.on), zoom = on.w / a.page.wide;
    let p = pages.get(a.id);
    if (p && (p.page.url !== a.page.url || p.gone)) { if (p.gone && p.page.url === a.page.url) return; close(p); p = undefined; }
    if (!p) { room(); p = { of: a.id, page: a.page, id: "", at: "away", on, zoom, loaded: false, gone: null, seen: null, shot: null, used: now(), opened: null, over: false }; pages.set(a.id, p); host.tell(); }
    p.opened ??= open(p);
    if (!(await p.opened) || over || p.over) { host.tell(); return; }
    // The board moved on while it opened: it waits out of sight, as it is.
    if (mine !== turn) { if (p.at === "away" && aim?.id !== p.of) { p.at = "hidden"; quiet(call(p, "hide")); } return; }
    if (p.at === "over" && same(p.on, on) && p.zoom === zoom) return;
    const y = p.seen?.y ?? 0, sized = p.zoom !== zoom || p.on.w !== on.w;
    p.at = "away"; p.on = on;
    try {
      await call(p, "setBounds", { bounds: away(on) });
      if (p.zoom !== zoom) { p.zoom = zoom; await call(p, "zoom", { factor: zoom }); }
      await call(p, "show");
      if (sized && y > 0) await ops.eval(p.id, scrollScript(y));
      await wait(sized ? 90 : 34);
      if (mine === turn) await look(p);
      if (mine === turn) await snap(p);
      if (mine === turn && !host.still()) await wait(FADE_MS);
      if (mine !== turn || over || p.over) { if (!p.over && p.at === "away" && aim?.id !== p.of) { p.at = "hidden"; quiet(call(p, "hide")); } return; }
      await call(p, "setBounds", { bounds: on });
      quiet(call(p, "show", { front: true }));
      if (mine !== turn) { quiet(call(p, "hide")); p.at = "hidden"; return; }
      p.at = "over"; p.used = now();
      host.there(p.of); host.tell();
      later(LOOK_MS);
    } catch { p.at = "hidden"; quiet(call(p, "hide")); }
  };
  const later = (ms: number) => { clearTimeout(timer); if (!over) timer = setTimeout(() => void follow(), ms); };
  /** While it works: what the person does there, and a picture never older than a moment. */
  const follow = async () => {
    const p = aim && pages.get(aim.id);
    if (!p || p.at !== "over") return;
    const was = p.seen, s = await look(p);
    if (over || p.over || p.at !== "over") return;
    if (s?.leave) { host.leave(p.of, s.leave); if (p.at !== "over") return; }
    if (s && (s.title !== was?.title || s.url !== was?.url)) host.tell();
    const rests = !!s && s.y === was?.y;
    if (s && rests && (s.y !== p.shot?.y || s.url !== p.shot.url || now() - p.shot.at > SNAP_MS)) await snap(p);
    if (aim?.id === p.of) later(LOOK_MS);
  };
  const sleeper = setInterval(() => { for (const p of [...pages.values()]) if (p.at === "hidden" && now() - p.used > SLEEP_AFTER_MS && !p.seen?.typed) close(p); }, 60_000);

  const off = ops.on((e: PageEvent) => {
    const p = [...pages.values()].find((q) => q.id && q.id === e.id);
    if (over || !p) return;
    const ask = e.requestId ?? "";
    switch (e.event) {
      case "loaded": p.loaded = true; if (p.gone) { p.gone = null; host.tell(); } break;
      case "newWindow": if (e.url && p.at === "over" && /^https?:/.test(e.url)) host.link(p.of, e.url); break;
      case "loadError": case "closed": case "hibernated": {
        // A page that fails after it was here (a press on a link that leads nowhere) shows what the system says of it.
        if (e.event === "loadError" && p.at === "over") break;
        if (e.event === "loadError") { p.gone = goneWords(e.error); if (!p.seen) shots.keep(p.page.url, { gone: p.gone }, { device: true }); } else close(p);
        host.tell();
        break;
      }
      case "permission": quiet(call(p, "answerPermission", { requestId: ask, allow: false })); host.refused(p.of, "permission"); break;
      case "authRequest": quiet(call(p, "answerAuth", { requestId: ask, cancel: true })); host.refused(p.of, "sign-in"); break;
      case "dialog": quiet(call(p, "answerDialog", { requestId: ask, accept: e.kind === "alert" || e.kind === "beforeunload" })); break;
      case "fileChooser": quiet(call(p, "answerFileChooser", { requestId: ask, cancel: true })); host.refused(p.of, "file"); break;
      case "download": if (e.state === "started" && e.awaitsAnswer && e.downloadId) { quiet(call(p, "answerDownload", { downloadId: e.downloadId, allow: false })); host.refused(p.of, "download"); } break;
    }
  });

  return {
    /** This page works now, here; null: none does. Said again whenever the board has come to rest. */
    aim(a: Aim | null): void {
      if (over) return;
      const was = aim;
      aim = a;
      for (const p of pages.values()) if (p.at === "over" && p.of !== a?.id) aside(p);
      if (!a) { if (was) { turn++; clearTimeout(timer); const p = pages.get(was.id); if (p?.at === "away" && p.seen) { p.at = "hidden"; quiet(call(p, "hide")); } host.tell(); } return; }
      const p = pages.get(a.id);
      if (p?.at === "over" && same(p.on, whole(a.on)) && p.page.url === a.page.url) return;
      if (p) aside(p);
      void bring(a);
    },
    /** Its picture is the page as it is this moment, before the board takes it away. */
    async last(id: ShapeId): Promise<void> { const p = pages.get(id); if (p?.at === "over") { await look(p); await snap(p); } },
    state(id: ShapeId): LiveState | null { const p = pages.get(id); return !p ? null : p.gone ? "gone" : p.at === "over" ? "here" : !p.seen || p.at === "away" ? "opening" : "aside"; },
    /** Why it is gone, in words. */
    why: (id: ShapeId): string | null => pages.get(id)?.gone ?? null,
    /** The page as it says it is. */
    now: (id: ShapeId): PageState | null => pages.get(id)?.seen ?? null,
    pageId: (id: ShapeId): string | null => pages.get(id)?.id || null,
    again(id: ShapeId): void { const p = pages.get(id); if (p) close(p); if (aim?.id === id) void bring(aim); },
    /** Its card is off the board. */
    drop(id: ShapeId): void { const p = pages.get(id); if (p) { if (p.at === "over") aside(p); close(p); } },
    count: () => pages.size,
    close(): void { if (over) return; for (const p of [...pages.values()]) { if (p.at === "over") aside(p); close(p); } over = true; clearTimeout(timer); clearInterval(sleeper); off(); },
  };
}
export type Live = ReturnType<typeof createLive>;
