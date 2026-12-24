// Save what's on this page (Labs, `labsCollect`): the hand in the page. The page itself asks its site for a file it links to, as it does when
// the person presses the link: with the person's own sign-in there, and under the site's own rules. What a page may not read (a file kept
// on another site that does not share it, one its rules close, one drawn in pieces) stays out of reach, and nothing here goes around that.
// Bytes come out in parts, and no more than a few parts wait in the page. Its answers are untrusted. Pure: strings and readers.

/** The largest file kept in one go; a larger one is for the Browser's own downloads. */
export const MAX_FILE = 200 * 1024 * 1024;
/** Bytes that come out in one answer: as base64 they stay under the 1 MiB a page may answer at once. A multiple of three, so that parts join. */
export const PART = 720 * 1024;
/** What waits in the page at most before the site is asked for more. */
const HOLD = 16 * PART;
/** Small pictures for the grid: their longest side. */
export const THUMB = 360;

const lit = (v: unknown) => JSON.stringify(v).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029").replace(/</g, "\\u003c");
const NAME = (id: string) => lit(`__mini_${id.replace(/[^a-z0-9]/gi, "")}`);

/** Put the hand in the page, once. Answers whether it is there. */
export const handScript = (id: string): string => String.raw`(() => {
  const K = ${NAME(id)};
  if (window[K]) return true;
  const jobs = new Map(), facts = [], thumbs = [], lines = { f: { q: [], n: 0 }, t: { q: [], n: 0 } };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const same = (u) => { try { return new URL(u).origin === location.origin; } catch { return false; } };
  const head = (r) => ({ st: r.status, ok: r.ok, t: String(r.headers.get("content-type") || "").slice(0, 200), n: Number(r.headers.get("content-length")) || 0, m: Date.parse(r.headers.get("last-modified") || "") || 0, d: String(r.headers.get("content-disposition") || "").slice(0, 600) });
  const run = (line, work) => { const next = () => { while (line.n < 4 && line.q.length) { line.n++; const x = line.q.shift(); work(x).catch(() => {}).then(() => { line.n--; next(); }); } }; next(); };
  const look = async ([i, u]) => {
    const c = new AbortController(), t = setTimeout(() => c.abort(), 8000);
    try { facts.push([i, head(await fetch(u, { method: "HEAD", signal: c.signal, credentials: "same-origin" }))]); } catch { facts.push([i, { no: 1 }]); } finally { clearTimeout(t); }
  };
  const draw = (img) => {
    const w = img.naturalWidth || 300, h = img.naturalHeight || 200, k = Math.min(1, ${THUMB} / Math.max(w, h)), cv = document.createElement("canvas");
    cv.width = Math.max(1, Math.round(w * k)); cv.height = Math.max(1, Math.round(h * k));
    const x = cv.getContext("2d"); x.fillStyle = "#fff"; /* style-ok: white ground under a see-through picture drawn as a JPEG, not a Mini surface */ x.fillRect(0, 0, cv.width, cv.height); x.drawImage(img, 0, 0, cv.width, cv.height);
    return [cv.toDataURL("image/jpeg", .74), w, h];
  };
  const small = async ([i, u]) => {
    const there = [...document.images].find((e) => (e.currentSrc === u || e.src === u) && e.complete && e.naturalWidth > 0);
    if (there) { try { thumbs.push([i, ...draw(there)]); return; } catch { /* another site's: ask for it as one that may be read */ } }
    await new Promise((done) => {
      const e = new Image(); const t = setTimeout(() => { e.src = ""; no(); }, 12000);
      const no = () => { clearTimeout(t); thumbs.push([i, ""]); done(); };
      if (!same(u)) e.crossOrigin = "anonymous";
      e.onload = () => { clearTimeout(t); try { thumbs.push([i, ...draw(e)]); } catch { thumbs.push([i, ""]); } done(); };
      e.onerror = no; e.src = u;
    });
  };
  const get = (i, u) => {
    const c = new AbortController(), j = { s: "wait", q: [], have: 0, got: 0, h: null, stop: () => c.abort() };
    jobs.set(i, j);
    fetch(u, { signal: c.signal, credentials: "same-origin" }).then(async (r) => {
      j.h = head(r);
      if (!r.ok) { j.s = "bad"; c.abort(); return; }
      if (j.h.n > ${MAX_FILE}) { j.s = "big"; c.abort(); return; }
      j.s = "go";
      const rd = r.body.getReader();
      for (;;) {
        while (j.have > ${HOLD}) await wait(20);
        const { done, value } = await rd.read();
        if (done) break;
        j.q.push(value); j.have += value.length; j.got += value.length;
        if (j.got > ${MAX_FILE}) { j.s = "big"; j.q = []; c.abort(); return; }
      }
      j.s = "end";
    }).catch(() => { if (j.s === "wait" || j.s === "go") j.s = "no"; });
  };
  const read = (i, max) => {
    const j = jobs.get(i);
    if (!j) return null;
    const take = j.have >= max ? max : j.s === "end" ? j.have : 0, all = new Uint8Array(take); let at = 0;
    while (at < take) { const q = j.q[0], n = Math.min(q.length, take - at); all.set(q.subarray(0, n), at); at += n; if (n === q.length) j.q.shift(); else j.q[0] = q.subarray(n); }
    j.have -= take;
    let bin = ""; for (let k = 0; k < take; k += 32768) bin += String.fromCharCode.apply(null, all.subarray(k, k + 32768));
    return { s: j.s, h: j.h, got: j.got, left: j.have, b: btoa(bin) };
  };
  Object.defineProperty(window, K, { configurable: true, enumerable: false, value: {
    look: (l) => { lines.f.q.push(...l); run(lines.f, look); }, small: (l) => { lines.t.q.push(...l); run(lines.t, small); },
    take: () => { let n = 0, k = 0; while (k < thumbs.length && k < 60 && (n += thumbs[k][1].length) < 700000) k++; const t = thumbs.splice(0, Math.max(k, thumbs.length ? 1 : 0)); return { f: facts.splice(0, 100), t, left: lines.f.q.length + lines.f.n + lines.t.q.length + lines.t.n + thumbs.length + facts.length }; },
    get, read, drop: (i) => { const j = jobs.get(i); if (j) { j.stop(); j.q = []; jobs.delete(i); } }, off: () => { lines.f.q = []; lines.t.q = []; for (const j of jobs.values()) j.stop(); jobs.clear(); delete window[K]; },
  } });
  return true;
})()`;
const ask = (id: string, call: string) => `(() => { const h = window[${NAME(id)}]; return h ? JSON.stringify(h.${call} ?? null) : null; })()`;
/** Ask the site about files without loading them, and draw small pictures. Both answer through `takeScript`. */
export const lookScript = (id: string, list: readonly (readonly [number, string])[]): string => ask(id, `look(${lit(list)})`);
export const smallScript = (id: string, list: readonly (readonly [number, string])[]): string => ask(id, `small(${lit(list)})`);
export const takeScript = (id: string): string => ask(id, "take()");
export const getScript = (id: string, n: number, url: string): string => ask(id, `get(${Math.floor(n)}, ${lit(url)})`);
export const readScript = (id: string, n: number, max = PART): string => ask(id, `read(${Math.floor(n)}, ${Math.floor(max)})`);
export const dropScript = (id: string, n: number): string => ask(id, `drop(${Math.floor(n)})`);
export const offScript = (id: string): string => ask(id, "off()");

// ---------------------------------------------------------------- what comes back

/** What a site says about a file: how it answered, its type, size, when it last changed and the name it gives it. */
export interface Head { status: number; ok: boolean; type: string; size: number; at: number; name: string }
export interface Taken { facts: [number, Head | null][]; thumbs: [number, { src: string; w: number; h: number } | null][]; left: number }
export interface Piece { state: "wait" | "go" | "end" | "bad" | "big" | "no"; head: Head | null; got: number; left: number; data: string }

const rec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const parsed = (raw: unknown): unknown => { if (typeof raw !== "string") return raw; try { return JSON.parse(raw); } catch { return null; } };
const whole = (v: unknown, max = Number.MAX_SAFE_INTEGER): number => (typeof v === "number" && Number.isFinite(v) && v > 0 && v <= max ? Math.floor(v) : 0);
/** The name a site sends with a file. */
export function sentName(disposition: string): string {
  const star = /filename\*\s*=\s*(?:utf-8|iso-8859-1)''([^;]+)/i.exec(disposition)?.[1];
  if (star) { try { return decodeURIComponent(star.trim()); } catch { /* the plain one */ } }
  const m = /filename\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]+))/i.exec(disposition);
  return (m?.[1]?.replace(/\\(.)/g, "$1") ?? m?.[2] ?? "").trim();
}
function readHead(v: unknown): Head | null {
  if (!rec(v) || v.no) return null;
  const status = whole(v.st, 999);
  return status ? { status, ok: v.ok === true, type: typeof v.t === "string" ? v.t.slice(0, 200) : "", size: whole(v.n), at: whole(v.m, 1e14), name: typeof v.d === "string" ? sentName(v.d.slice(0, 600)) : "" } : null;
}
const THUMB_URL = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
export function readTaken(raw: unknown): Taken | null {
  const v = parsed(raw);
  if (!rec(v) || !Array.isArray(v.f) || !Array.isArray(v.t)) return null;
  const at = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x >= 0;
  return {
    facts: v.f.slice(0, 1000).flatMap((x) => (Array.isArray(x) && at(x[0]) ? [[x[0], readHead(x[1])] as [number, Head | null]] : [])),
    thumbs: v.t.slice(0, 1000).flatMap((x) => (Array.isArray(x) && at(x[0]) ? [[x[0], typeof x[1] === "string" && x[1].length < 400_000 && THUMB_URL.test(x[1]) ? { src: x[1], w: whole(x[2], 1e5), h: whole(x[3], 1e5) } : null] as Taken["thumbs"][number]] : [])),
    left: whole(v.left),
  };
}
export function readPiece(raw: unknown): Piece | null {
  const v = parsed(raw);
  if (!rec(v) || typeof v.s !== "string" || !["wait", "go", "end", "bad", "big", "no"].includes(v.s)) return null;
  const data = typeof v.b === "string" ? v.b : "";
  if (data.length > (PART / 3) * 4 + 4 || data.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) return null;
  return { state: v.s as Piece["state"], head: readHead(v.h), got: whole(v.got), left: whole(v.left), data };
}

/** The first bytes of base64 text. */
export function firstOf(data: string, count: number): number[] {
  try { return [...atob(data.slice(0, Math.ceil(count / 3) * 4))].slice(0, count).map((c) => c.charCodeAt(0)); } catch { return []; }
}
/** What a file's start says that its name does not: a page, or something that runs. */
export function startSays(head: readonly number[]): "page" | "program" | "" {
  const text = String.fromCharCode(...head);
  if (/^(MZ|\x7fELF|#!|\xcf\xfa\xed\xfe|\xce\xfa\xed\xfe|\xfe\xed\xfa[\xce\xcf]|\xca\xfe\xba\xbe)/.test(text)) return "program";
  return /^(\xef\xbb\xbf)?\s*(<!doctype\s+html|<html[\s>])/i.test(text) ? "page" : "";
}
