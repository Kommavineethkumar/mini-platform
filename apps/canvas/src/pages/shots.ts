// The pictures of the pages on a board (docs/design/canvas-pages.md), kept on this device and nowhere else. Each is held at three
// sizes, so that three hundred pages weigh little: `tiny` for every page, `middle` for the ones large enough on the screen, let go when
// they are out of sight, and `near` for the last few the person was at, as sharp as the page itself.
import type { BoardPage } from "./page";

/** What draws: a canvas or a decoded picture. */
export type Picture = CanvasImageSource & { width: number; height: number; close?: () => void };
export interface Kv { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<unknown>; delete(key: string): Promise<unknown>; getMany?(keys: string[]): Promise<Record<string, unknown>> }

export const TINY = { w: 160, h: 100 } as const, MIDDLE = { w: 640, h: 400 } as const;
/** At most this many of the middle and of the near size are held at once: about 40 and 60 MB. */
export const MIDDLES = 40, NEARS = 4;
/** The most pages kept on the device, the ones seen longest ago going first. */
export const KEPT = 600;
const INDEX = "mini.canvas.pages.v1";
const row = (h: string) => `mini.canvas.pages.p.${h}`, small = (h: string) => `mini.canvas.pages.t.${h}`;

/** What is known of a page beside its picture. */
export interface Known { /** The person opened it from a board on this device, or put it down here: it may be opened without asking again. */ own?: boolean; title?: string; /** How far it was scrolled when the person left it. */ y?: number; /** Where the person went from it, when they left it somewhere else. */ to?: string; at: number; /** It could not be opened. */ gone?: string; /** It asked for a password: what is behind it was not seen. */ door?: boolean }
interface Row extends Known { v: 1; middle?: string }
interface Held { known: Known | null; tiny?: Picture; middle?: Picture; near?: Picture; asked?: boolean; reading?: boolean; seen: number; turned?: { from: Picture | null; at: number } }

/** A short name for an address: 53 bits of it, so two of a few hundred pages never share one. */
export function nameOf(url: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < url.length; i++) { const c = url.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
const DATA = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
export const readRow = (v: unknown): Row | null => {
  const r = v as Partial<Row> | null;
  if (!r || typeof r !== "object" || r.v !== 1 || typeof r.at !== "number") return null;
  const text = (t: unknown, most: number) => (typeof t === "string" && t.length <= most ? t : undefined);
  const title = text(r.title, 200), to = text(r.to, 4000), gone = text(r.gone, 200), middle = text(r.middle, 900_000);
  return { v: 1, at: r.at, ...(title ? { title } : {}), ...(typeof r.y === "number" && r.y > 0 ? { y: r.y } : {}), ...(to && /^https?:\/\//.test(to) ? { to } : {}), ...(gone ? { gone } : {}), ...(r.door === true ? { door: true } : {}), ...(r.own === true ? { own: true } : {}), ...(middle && DATA.test(middle) ? { middle } : {}) };
};

export interface Drawing { decode(data: string): Promise<Picture>; /** The top of `p`, as wide as asked, cut at the bottom. */ sized(p: Picture, size: { w: number; h: number }): Picture | null; write(p: Picture, quality: number): string | null }
/** In a browser: a canvas for each size. */
export const drawing: Drawing = {
  decode: async (data) => {
    const [head = "", body = ""] = data.split(",", 2);
    return createImageBitmap(new Blob([Uint8Array.from(atob(body), (c) => c.charCodeAt(0))], { type: /^data:([^;]+)/.exec(head)?.[1] ?? "image/jpeg" }));
  },
  sized: (p, { w, h }) => {
    const c = document.createElement("canvas"), g = c.getContext("2d");
    if (!g || !p.width) return null;
    c.width = w; c.height = h;
    g.imageSmoothingQuality = "high";
    // In halves on the way down: one large step leaves letters as dust.
    let from: Picture = p, cut = Math.min(p.height, (p.width * h) / w);
    while (from.width > w * 2.2) {
      const half = document.createElement("canvas"), hg = half.getContext("2d");
      if (!hg) break;
      half.width = Math.round(from.width / 2); half.height = Math.max(1, Math.round(cut / 2));
      hg.imageSmoothingQuality = "high";
      hg.drawImage(from, 0, 0, from.width, cut, 0, 0, half.width, half.height);
      from = half; cut = half.height;
    }
    g.drawImage(from, 0, 0, from.width, cut, 0, 0, w, Math.round((cut * w) / from.width));
    return c;
  },
  write: (p, quality) => { try { const out = (p as HTMLCanvasElement).toDataURL("image/jpeg", quality); return DATA.test(out) ? out : null; } catch { return null; } },
};

export interface ShotsHost { kv: Kv; tell: () => void; now?: () => number; draw?: Drawing }
export type Size = "tiny" | "middle" | "near";

export function createShots({ kv, tell, now = Date.now, draw = drawing }: ShotsHost) {
  const held = new Map<string, Held>();
  let index: Record<string, number> | null = null, over = false;
  const quiet = (p: Promise<unknown>) => void p.catch(() => {});
  const of = (url: string): Held => { const was = held.get(url); if (was) return was; const h: Held = { known: null, seen: 0 }; held.set(url, h); return h; };
  const close = (p: Picture | undefined) => { if (p) setTimeout(() => { p.close?.(); if (typeof HTMLCanvasElement !== "undefined" && p instanceof HTMLCanvasElement) { p.width = 0; p.height = 0; } }, 600); };

  /** Lets go of the pictures of one size past its number, the ones seen longest ago first. */
  const trim = (size: "middle" | "near", most: number) => {
    const have = [...held.values()].filter((h) => h[size]).sort((a, b) => a.seen - b.seen);
    for (const h of have.slice(0, Math.max(0, have.length - most))) { close(h[size]); delete h[size]; }
  };
  let writing: Promise<unknown> = Promise.resolve();
  const note = (...hs: string[]) => { writing = writing.then(async () => {
    index ??= ((await kv.get(INDEX).catch(() => null)) as Record<string, number> | null) ?? {};
    for (const h of hs) index[h] = now();
    const names = Object.keys(index);
    for (const old of names.sort((a, b) => (index as Record<string, number>)[a] - (index as Record<string, number>)[b]).slice(0, Math.max(0, names.length - KEPT))) { delete index[old]; quiet(kv.delete(row(old))); quiet(kv.delete(small(old))); }
    await kv.set(INDEX, index);
  }).catch(() => {}); };

  return {
    /** What is known of a page here, or null while nothing is. */
    known: (url: string): Known | null => held.get(url)?.known ?? null,
    /** Whether the device was asked for this page already. */
    asked: (url: string): boolean => held.get(url)?.asked === true,
    has: (url: string): boolean => !!held.get(url)?.tiny,
    /** The best picture for this size that is held now: a smaller one stands in until the right one is there. */
    get(url: string, size: Size): Picture | null {
      const h = held.get(url);
      if (!h) return null;
      return (size === "near" ? h.near ?? h.middle : size === "middle" ? h.middle ?? h.near : null) ?? h.tiny ?? null;
    },
    /** Reads what this device has of these pages: their tiny pictures, all at once. */
    async open(pages: readonly BoardPage[]): Promise<void> {
      const ask = [...new Set(pages.map((p) => p.url))].filter((u) => !of(u).asked);
      if (!ask.length) return;
      for (const u of ask) of(u).asked = true;
      for (let i = 0; i < ask.length; i += 50) {
        const part = ask.slice(i, i + 50), keys = part.map((u) => small(nameOf(u)));
        const got = kv.getMany ? await kv.getMany(keys).catch(() => ({}) as Record<string, unknown>) : Object.fromEntries(await Promise.all(keys.map(async (k) => [k, await kv.get(k).catch(() => null)] as const)));
        await Promise.all(part.map(async (u, j) => {
          const r = readRow((got as Record<string, unknown>)[keys[j] as string]), h = of(u);
          if (!r || h.known) return;
          const { v: _, middle, ...known } = r;
          h.known = known;
          if (middle) try { const p = await draw.decode(middle); if (!h.tiny && !over) { h.tiny = p; h.turned = { from: null, at: now() }; } } catch { /* taken again */ }
        }));
        if (over) return;
        tell();
      }
    },
    /** These are large on the screen now: their middle pictures are read, and those longest out of sight are let go. */
    async near(urls: readonly string[]): Promise<void> {
      const t = now(), need = urls.slice(0, MIDDLES).filter((u) => { const h = of(u); h.seen = t; return !!h.tiny && !h.middle && !h.reading; });
      for (const u of need) of(u).reading = true;
      for (const u of need) {
        const h = of(u);
        try { const r = readRow(await kv.get(row(nameOf(u)))); if (r?.middle && !h.middle && !over) { h.middle = await draw.decode(r.middle); trim("middle", MIDDLES); tell(); } } catch { /* the tiny one stands in */ }
        h.reading = false;
      }
    },
    /** The page as the person has it now, as sharp as it is. Held in memory, until `keep` makes the small ones of it. */
    sharp(url: string, p: Picture): void {
      const h = of(url), had = h.near ?? h.middle ?? h.tiny ?? null;
      if (h.near) close(h.near);
      h.near = p; h.seen = now(); h.turned = { from: had, at: now() };
      trim("near", NEARS);
      tell();
    },
    /** What is known of a page now, with a new picture of it or the sharp one that is held. `device`: it is written there, small and middle. */
    keep(url: string, known: Partial<Known>, { picture, device, bare }: { picture?: Picture | null; device: boolean; /** Nothing of how it looks is made or written, and what was goes. */ bare?: boolean }): void {
      const h = of(url), p = bare ? null : picture ?? h.near ?? null, first = !h.tiny;
      h.known = { ...h.known, ...known, at: now() }; h.seen = now(); h.asked = true;
      for (const k of ["gone", "door", "to"] as const) if (k in known && !known[k]) delete h.known[k];
      const middle = p && draw.sized(p, MIDDLE), tiny = middle && draw.sized(middle, TINY);
      if (middle) { close(h.middle); h.middle = middle; trim("middle", MIDDLES); }
      if (tiny) { close(h.tiny); h.tiny = tiny; if (first) h.turned = { from: null, at: now() }; }
      if (picture) close(picture);
      if (device) {
        const n = nameOf(url), base = { v: 1 as const, ...h.known }, m = middle ? draw.write(middle, 0.8) : null, t = tiny ? draw.write(tiny, 0.72) : null;
        if (m && t) quiet(kv.set(row(n), { ...base, middle: m }));
        if (bare) quiet(kv.delete(row(n)));
        quiet((async () => { const was = t || bare ? null : readRow(await kv.get(small(n))), had = t ?? was?.middle; await kv.set(small(n), { ...base, ...(had ? { middle: had } : {}) }); })());
        note(n);
      }
      tell();
    },
    /** The person put these on a board here, or asked for them: from now on they are opened without asking. */
    own(urls: readonly string[]): void {
      const fresh = urls.filter((u) => !of(u).known?.own);
      for (const u of fresh) { const h = of(u), n = nameOf(u); h.known = { at: now(), ...h.known, own: true }; quiet((async () => { const was = readRow(await kv.get(small(n))); await kv.set(small(n), { v: 1, at: now(), ...was, own: true }); })()); }
      if (fresh.length) { note(...fresh.map(nameOf)); tell(); }
    },
    /** Takes every page's picture, and what was known of it, off this device. */
    async clear(): Promise<number> {
      await writing;
      const names = Object.keys(index ?? ((await kv.get(INDEX).catch(() => null)) as Record<string, number> | null) ?? {});
      for (const n of names) { quiet(kv.delete(row(n))); quiet(kv.delete(small(n))); }
      quiet(kv.delete(INDEX)); index = {};
      for (const h of held.values()) { close(h.tiny); close(h.middle); close(h.near); }
      const own = [...held].flatMap(([u, h]) => (h.known?.own ? [u] : []));
      held.clear();
      // Which pages are the person's own stays for as long as this board is open: it is not a picture.
      for (const u of own) held.set(u, { known: { own: true, at: now() }, seen: 0, asked: true });
      tell();
      return names.length;
    },
    /** The picture before this one and when it changed, for a soft change from the one to the other. */
    turned: (url: string): { from: Picture | null; at: number } | null => held.get(url)?.turned ?? null,
    /** Takes what is kept of this page off the device. */
    forget(url: string): void { const n = nameOf(url), h = held.get(url); held.delete(url); close(h?.tiny); close(h?.middle); close(h?.near); quiet(kv.delete(row(n))); quiet(kv.delete(small(n))); tell(); },
    /** How many pixels are held, for a measurement. */
    weight: (): { tiny: number; middle: number; near: number; bytes: number } => {
      const out = { tiny: 0, middle: 0, near: 0, bytes: 0 };
      for (const h of held.values()) for (const k of ["tiny", "middle", "near"] as const) { const p = h[k]; if (p) { out[k]++; out.bytes += p.width * p.height * 4; } }
      return out;
    },
    close(): void { over = true; for (const h of held.values()) { close(h.tiny); close(h.middle); close(h.near); } held.clear(); },
  };
}
export type Shots = ReturnType<typeof createShots>;
