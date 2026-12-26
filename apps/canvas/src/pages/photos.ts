// The first pictures of pages just put on a board (docs/design/canvas-pages.md). Each is opened beside the window, in a private page
// that is signed in to nothing and can reach nothing on the person's own network, its picture taken, and closed. A few at a time, those
// in sight first. Only for pages the person put there or opened themselves: an address that came another way (a teammate's, a file's)
// is not asked for until they say so.
import { goneWords } from "./live";
import type { PageEvent, PageOps } from "./ops";
import type { BoardPage } from "./page";
import { PAGE_STATE, readState } from "./pageScript";
import { drawing, type Drawing, type Shots } from "./shots";

export const AT_ONCE = 3;
const SIZE = { w: 1280, h: 800 }, OPEN_MS = 15_000, REST_MS = 700;
/** A page that could not be opened is tried again after this long. */
export const AGAIN_AFTER_MS = 24 * 3_600_000;

export interface PhotosHost { ops: PageOps; shots: Shots; /** The pages without a picture, those in sight first. */ want: () => readonly BoardPage[]; /** Nobody is looking, or the switch is off: nothing is opened. */ may: () => boolean; told?: () => void; now?: () => number; draw?: Drawing; rest?: number }

export function createPhotos({ ops, shots, want, may, told, now = Date.now, draw = drawing, rest = REST_MS }: PhotosHost) {
  const under = new Set<string>(), waits = new Map<string, (e: PageEvent) => void>();
  let over = false, done = 0;
  /** What a page said before anyone waited for it: a small one can be there before its id is. */
  const early = new Map<string, PageEvent>();
  const off = ops.on((e) => {
    if (e.event === "loaded" || e.event === "loadError") { const w = waits.get(e.id); if (w) w(e); else if (under.size) early.set(e.id, e); }
    else if (!waits.has(e.id)) return;
    else if (e.event === "permission") void ops.call("answerPermission", { id: e.id, requestId: e.requestId, allow: false }).catch(() => {});
    else if (e.event === "authRequest") void ops.call("answerAuth", { id: e.id, requestId: e.requestId, cancel: true }).catch(() => {});
    else if (e.event === "dialog") void ops.call("answerDialog", { id: e.id, requestId: e.requestId, accept: e.kind === "alert" }).catch(() => {});
    else if (e.event === "download" && e.awaitsAnswer) void ops.call("answerDownload", { id: e.id, downloadId: e.downloadId, allow: false }).catch(() => {});
  });
  const take = async (page: BoardPage) => {
    let id = "";
    try {
      id = (await ops.create({ url: page.url, bounds: { x: -(SIZE.w + 2000), y: 0, ...SIZE }, visible: true, private: true, stayOut: { ownNetwork: true } })).id;
      const how = await new Promise<PageEvent | null>((r) => { const was = early.get(id); early.clear(); if (was) { waits.set(id, () => {}); r(was); return; } const t = setTimeout(() => r(null), OPEN_MS); waits.set(id, (e) => { clearTimeout(t); r(e); }); });
      if (over) return;
      if (how?.event === "loadError") { shots.keep(page.url, { gone: goneWords(how.error) }, { device: true }); return; }
      await new Promise((r) => setTimeout(r, rest));
      const s = readState(await ops.eval(id, PAGE_STATE).catch(() => null)), data = s ? await ops.capture(id) : null;
      if (over) return;
      if (!s || !data) { shots.keep(page.url, { gone: goneWords() }, { device: true }); return; }
      shots.keep(page.url, { ...(s.title ? { title: s.title } : {}), gone: undefined, door: s.secret } as never, s.secret ? { device: true, bare: true } : { device: true, picture: await draw.decode(data) });
      done++;
    } catch { if (!over) shots.keep(page.url, { gone: goneWords() }, { device: false }); } finally {
      waits.delete(id);
      if (id) void ops.call("close", { id }).catch(() => {});
      under.delete(page.url);
      told?.();
      kick();
    }
  };
  const kick = () => {
    if (over || !may()) return;
    for (const p of want()) {
      if (under.size >= AT_ONCE) return;
      const k = shots.known(p.url);
      if (under.has(p.url) || shots.has(p.url) || !shots.asked(p.url) || k?.door || (k?.gone && now() - k.at < AGAIN_AFTER_MS)) continue;
      under.add(p.url);
      void take(p);
    }
  };
  return { kick, busy: () => under.size, done: () => done, under: (url: string) => under.has(url), close: () => { over = true; off(); for (const id of waits.keys()) void ops.call("close", { id }).catch(() => {}); } };
}
export type Photos = ReturnType<typeof createPhotos>;
