// A close-up: one idea of the work, drawn low down. How rows lie on a disk, how many readers share a job, what a batch saves, what a
// sample would miss, numbers side by side. An agent names the kind and gives real values; this reads them, forgives small slips, works
// out what can be worked out, and draws. An agent never sends a drawing, so a small model can fill one in as well as a large one.
import { amount, num } from "./amounts";
import { crate, esc } from "./art";
import type { Measure } from "./card";
import { C, PAPER } from "./palette";
import { rightToLeft, wrap } from "./wrap";

export type Closeup =
  | { is: "table"; columns: string[]; rows: string[][]; use?: string[]; by?: "rows" | "columns" }
  | { is: "lanes"; count: number; label?: string; safe?: number; into?: string }
  | { is: "batches"; total: number; size: number; unit?: string }
  | { is: "sample"; take: number; oneIn: number; unit?: string }
  | { is: "bars"; items: [name: string, amount: number][]; unit?: string; pick?: string; /** A line that none, or all, should pass. */ limit?: { name: string; at: number } };
export type CloseupKind = Closeup["is"];

/** What the guide says of each kind: when to use it, and an example an agent can copy. */
export const CLOSEUPS: Readonly<Record<CloseupKind, { for: string; example: string }>> = {
  table: { for: "records and their fields: what is read, and what is left alone. by is rows when a record is kept together, columns when a field is", example: '{"is": "table", "by": "columns", "columns": ["order", "date", "total"], "rows": [["1041", "Nov 3", "$48"], ["1042", "Nov 3", "$15"]], "use": ["date", "total"]}' },
  lanes: { for: "work shared by several at once, up to 24, and how many are safe", example: '{"is": "lanes", "count": 8, "safe": 10, "label": "Readers", "into": "Loader"}' },
  batches: { for: "many small things carried in groups; Mini works out the number of trips", example: '{"is": "batches", "total": 2300000, "size": 50000, "unit": "rows"}' },
  sample: { for: "checking a few of many; Mini works out how often the check would notice a mistake", example: '{"is": "sample", "take": 3000, "oneIn": 1000, "unit": "orders"}' },
  bars: { for: "two to six numbers side by side, with a limit if there is one. unit may be a sign like $", example: '{"is": "bars", "items": {"Buffet": 6840, "Plated": 9360}, "unit": "$", "limit": {"name": "Budget", "at": 9000}, "pick": "Buffet"}' },
};
export const CLOSEUP_KINDS = Object.keys(CLOSEUPS) as CloseupKind[];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const clip = (v: unknown, most: number): string => (typeof v === "string" || typeof v === "number" ? String(v).replace(/\s+/g, " ").trim() : "").slice(0, most);
/** A number, however it was written: 50000, "50,000", "50k rows", "2.3 million". */
export function count(v: unknown): number {
  if (typeof v === "number") return v;
  const n = amount(v), big = /\d\s*(k|thousand|m|million|b|billion)\b/i.exec(String(v ?? ""))?.[1]?.[0]?.toLowerCase();
  return big === "k" || big === "t" ? n * 1e3 : big === "m" ? n * 1e6 : big === "b" ? n * 1e9 : n;
}
const ALSO: Readonly<Record<string, CloseupKind>> = { rows: "table", columns: "table", records: "table", workers: "lanes", threads: "lanes", parallel: "lanes", batch: "batches", crates: "batches", chart: "bars", bar: "bars", compare: "bars", numbers: "bars", check: "sample" };

/** The close-up in what an agent sent, or a sentence it can act on. */
export function readCloseup(v: unknown): Closeup | string {
  if (!isObj(v)) return `closeup must be an object, like ${CLOSEUPS.bars.example}.`;
  const said = String(v.is ?? v.type ?? v.kind ?? "").trim().toLowerCase();
  const is = (Object.hasOwn(CLOSEUPS, said) ? said : Object.hasOwn(ALSO, said) ? ALSO[said] : "") as CloseupKind | "";
  const wants = (kind: CloseupKind, what: string): string => `closeup ${kind} needs ${what}, like ${CLOSEUPS[kind].example}.`;
  if (is === "table") {
    const rows = (Array.isArray(v.rows) ? v.rows : []).slice(0, 6), first = rows[0];
    const columns = (Array.isArray(v.columns) ? v.columns : isObj(first) ? Object.keys(first) : []).slice(0, 8).map((c) => clip(isObj(c) ? c.name ?? c.title : c, 16)).filter(Boolean);
    if (columns.length < 2) return wants("table", "columns, two at least");
    const cells = rows.map((r) => columns.map((c, i) => clip(Array.isArray(r) ? r[i] : isObj(r) ? r[c] : "", 16)));
    const low = new Map(columns.map((c) => [c.toLowerCase(), c]));
    const use = [...new Set((Array.isArray(v.use) ? v.use : v.use == null ? [] : [v.use]).flatMap((u) => low.get(clip(u, 16).toLowerCase()) ?? []))];
    return { is, columns, rows: cells, ...(use.length ? { use } : {}), by: /^col/i.test(String(v.by ?? (said === "columns" ? said : ""))) ? "columns" : "rows" };
  }
  if (is === "lanes") {
    const n = count(v.count), safe = count(v.safe ?? v.max ?? v.limit);
    if (!(n >= 1)) return wants("lanes", "count, a number from 1");
    return { is, count: Math.min(24, Math.round(n)), ...(safe >= 1 ? { safe: Math.round(safe) } : {}), ...(clip(v.label, 20) ? { label: clip(v.label, 20) } : {}), ...(clip(v.into, 20) ? { into: clip(v.into, 20) } : {}) };
  }
  if (is === "batches") {
    const total = count(v.total), size = count(v.size);
    if (!(total >= 1) || !(size >= 1)) return wants("batches", "total and size, two numbers");
    return { is, total: Math.round(total), size: Math.round(Math.min(size, total)), ...(clip(v.unit, 16) ? { unit: clip(v.unit, 16) } : {}) };
  }
  if (is === "sample") {
    const take = count(v.take ?? v.size), oneIn = count(v.oneIn ?? v.one_in ?? v.in);
    if (!(take >= 1) || !(oneIn >= 2)) return wants("sample", "take and oneIn, two numbers");
    return { is, take: Math.round(take), oneIn: Math.round(oneIn), ...(clip(v.unit, 16) ? { unit: clip(v.unit, 16) } : {}) };
  }
  if (is === "bars") {
    const raw: [unknown, unknown][] = isObj(v.items) ? Object.entries(v.items) : (Array.isArray(v.items) ? v.items : []).map((x): [unknown, unknown] => (Array.isArray(x) ? [x[0], x[1]] : isObj(x) ? [x.name ?? x.label ?? x.title, x.value ?? x.amount ?? x.count] : [undefined, undefined]));
    const items = raw.map(([k, n]): [string, number] => [clip(k, 22), count(n)]).filter(([k, n]) => k && n >= 0 && Number.isFinite(n)).slice(0, 6), pick = clip(v.pick, 22);
    if (items.length < 2) return wants("bars", "items, two names with a number each at least");
    const line = isObj(v.limit) ? { name: clip(v.limit.name ?? v.limit.label, 22) || "Limit", at: count(v.limit.at ?? v.limit.value) } : { name: "Limit", at: count(v.limit) };
    return { is, items, ...(clip(v.unit, 44) ? { unit: clip(v.unit, 44) } : {}), ...(items.some(([k]) => k === pick) ? { pick } : {}), ...(line.at > 0 && Number.isFinite(line.at) ? { limit: line } : {}) };
  }
  return `closeup has the kind "${said.slice(0, 30)}". Use one of: ${CLOSEUP_KINDS.join(", ")}.`;
}

export interface CloseupLook {
  font: string;
  dark?: boolean;
  /** Nothing moves: for a reader who asked for that, and for a page that is read. */
  still?: boolean;
  lang?: string;
}
export interface Drawing { svg: string; w: number; h: number; /** The same in words, for a screen reader. */ words: string }

const W = 640, PAD = 24;
/** Lists read best with everything on one line, so a word that is too long is cut with a dot at its end. */
const fitted = (t: string, w: number, size: number, weight: number, measure: Measure): string => {
  if (measure(t, size, weight) <= w) return t;
  let s = [...t];
  while (s.length > 1 && measure(`${s.join("")}…`, size, weight) > w) s = s.slice(0, -1);
  return `${s.join("").trimEnd()}…`;
};
/** How often a check of `take` would notice a mistake that sits in one of `oneIn`, in percent. */
export const noticed = (take: number, oneIn: number): number => (1 - (1 - 1 / Math.max(2, oneIn)) ** Math.max(0, take)) * 100;
export const trips = (total: number, size: number): number => Math.ceil(total / Math.max(1, size));

export function drawCloseup(c: Closeup, look: CloseupLook, measure: Measure): Drawing {
  const p = PAPER[look.dark ? "dark" : "light"], ink = look.dark ? "#0b0c0f" : C.ink, cell = look.dark ? "#34363f" : "#f1f2f6", out: string[] = [];
  const say = (n: number): string => { try { return n.toLocaleString(look.lang ?? "en-US", { maximumFractionDigits: 1 }); } catch { return String(n); } };
  const text = (x: number, y: number, t: string, size: number, weight = 400, fill: string = p.text, end = ""): void => {
    out.push(`<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${size}" font-weight="${weight}" fill="${fill}"${end ? ` text-anchor="${end}"` : ""}${rightToLeft(t) ? ' direction="rtl"' : ""}>${esc(t)}</text>`);
  };
  /** What comes in one after the other. `i` is its turn. */
  const turn = (i: number, body: string): string => (look.still ? body : `<g class="in" style="animation-delay:${Math.round(i)}ms">${body}</g>`);
  const box = (x: number, y: number, w: number, h: number, r: number, fill: string, more = ""): string => `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(0, w).toFixed(1)}" height="${h.toFixed(1)}" rx="${r}" fill="${fill}"${more}/>`;
  let h = 0, words = "";

  if (c.is === "table") {
    const n = c.columns.length, gap = 6, cw = (W - 2 * PAD - gap * (n - 1)) / n, rh = 32, top = PAD + 26, by = c.by === "columns";
    const used = (name: string): boolean => !c.use?.length || c.use.includes(name);
    c.columns.forEach((name, i) => { text(PAD + i * (cw + gap) + 8, PAD + 12, fitted(name, cw - 12, 15, 700, measure), 15, 700, used(name) ? p.text : p.quiet); });
    const one = (r: number, i: number): string => {
      const on = !!c.use?.length && used(c.columns[i]), x = PAD + i * (cw + gap), y = top + r * (rh + (by ? 0 : gap));
      const before = out.length;
      text(x + 8, y + 21, fitted(c.rows[r][i], cw - 14, 15, on ? 700 : 400, measure), 15, on ? 700 : 400, on ? "#0b2b18" : p.quiet);
      const words = out.splice(before).join("");
      return `${by ? "" : box(x - (i ? gap / 2 + 0.5 : 0), y, cw + (i ? gap / 2 + 0.5 : 0) + (i < n - 1 ? gap / 2 + 0.5 : 0), rh, 7, on ? "#8be0b4" : cell)}${words}`;
    };
    const rows = c.rows.length || 1;
    // Kept together by record: a row is one block. Kept together by field: a column is.
    if (by) c.columns.forEach((name, i) => { const on = !!c.use?.length && used(name); out.push(turn(i * 90, `${box(PAD + i * (cw + gap), top, cw, rows * rh + 4, 10, on ? "#8be0b4" : cell)}${c.rows.map((_, r) => one(r, i)).join("")}`)); });
    else c.rows.forEach((_, r) => { out.push(turn(r * 110, c.columns.map((_name, i) => one(r, i)).join(""))); });
    h = top + rows * (rh + (by ? 0 : gap)) + (by ? 4 : -gap) + PAD;
    words = `${by ? "Each column is kept together" : "Each row is kept together"}: ${c.columns.join(", ")}.${c.use?.length ? ` Used here: ${c.use.join(", ")}.` : ""}`;
  } else if (c.is === "lanes") {
    const tall = Math.min(34, 260 / c.count), top = PAD + 30, mid = top + (tall * c.count) / 2, end = W - PAD - 118, over = (i: number): boolean => c.safe !== undefined && i >= c.safe, bad = c.safe !== undefined && c.count > c.safe;
    text(PAD, PAD + 13, `${say(c.count)} ${c.label ?? "at once"}`, 19, 700);
    if (c.safe !== undefined) text(W - PAD, PAD + 13, bad ? `${say(c.count - c.safe)} more than is safe` : `Up to ${say(c.safe)} is safe`, 15, 600, bad ? (look.dark ? "#ffbfb2" : "#a32210") : p.quiet, "end");
    for (let i = 0; i < c.count; i++) {
      const y = top + i * tall + tall / 2, fill = over(i) ? C.tom : C.sun, line = over(i) ? C.tom : C.blue, w = Math.min(12, tall * 0.42), d = `M${PAD + 96} ${y.toFixed(1)}C${PAD + 240} ${y.toFixed(1)} ${end - 160} ${(mid + (y - mid) * 0.3).toFixed(1)} ${end} ${(mid + (y - mid) * 0.12).toFixed(1)}`;
      out.push(turn(i * 60, `${box(PAD, y - tall * 0.42, 92, tall * 0.84, Math.min(8, tall * 0.3), fill)}${tall > 15 ? `<text x="${PAD + 46}" y="${(y + Math.min(5, tall * 0.2)).toFixed(1)}" text-anchor="middle" font-size="${Math.min(14, tall * 0.58).toFixed(1)}" font-weight="700" fill="${C.ink}">${i + 1}</text>` : ""}<path d="${d}" fill="none" stroke="${line}" stroke-width="${w.toFixed(1)}" stroke-linecap="round"/><path class="go" d="${d}" fill="none" stroke="${C.white}" stroke-opacity=".75" stroke-width="${(w * 0.34).toFixed(1)}" stroke-linecap="round" stroke-dasharray="2 20"/>`));
    }
    out.push(box(end, mid - 30, 118, 60, 14, ink));
    text(end + 59, mid + 6, fitted(c.into ?? "Together", 102, 16, 700, measure), 16, 700, C.lit, "middle");
    h = top + Math.max(tall * c.count, 64) + PAD;
    words = `${say(c.count)} ${c.label ?? "at once"}${c.into ? ` into ${c.into}` : ""}${c.safe !== undefined ? `, ${bad ? `${say(c.count - c.safe)} more than is safe` : `${say(c.safe)} would be safe`}` : ""}.`;
  } else if (c.is === "batches") {
    const n = trips(c.total, c.size), unit = c.unit ?? "", shown = Math.min(n, 240), many = n > 60, s = many ? 9 : 22, step = many ? 14.5 : 29, per = Math.floor((W - 2 * PAD) / step), top = PAD + 84;
    out.push(crate(PAD, PAD, 60));
    text(PAD + 76, PAD + 26, `${say(c.size)} ${unit}`.trim(), 22, 700);
    text(PAD + 76, PAD + 50, "in each trip", 15, 400, p.quiet);
    text(W - PAD, PAD + 26, `${say(n)} ${n === 1 ? "trip" : "trips"}`, 22, 700, p.text, "end");
    text(W - PAD, PAD + 50, `for ${say(c.total)}${unit ? ` ${unit}` : ""}`, 15, 400, p.quiet, "end");
    for (let i = 0; i < shown; i++) { const x = PAD + (i % per) * step, y = top + Math.floor(i / per) * step; out.push(turn(Math.min(1400, i * (many ? 5 : 22)), many ? box(x, y, s, s, 2, C.tom) : crate(x, y, s))); }
    h = top + Math.ceil(shown / per) * step + PAD - 6;
    if (n > shown) { text(PAD, h + 4, `${say(shown)} of them fit here.`, 14, 400, p.quiet); h += 22; }
    words = `${say(c.total)} ${unit} in groups of ${say(c.size)} is ${say(n)} ${n === 1 ? "trip" : "trips"}.`;
  } else if (c.is === "sample") {
    const hit = noticed(c.take, c.oneIn), k = hit > 99.5 ? 100 : Math.min(99, Math.round(hit)), unit = c.unit ? ` ${c.unit}` : "", step = (W - 2 * PAD) / 20, top = PAD + 62;
    text(PAD, PAD + 16, `Checking ${say(c.take)}${unit}`, 22, 700);
    text(PAD, PAD + 42, k === 100 ? `notices a mistake in 1 of ${say(c.oneIn)} almost every time` : `notices a mistake in 1 of ${say(c.oneIn)} about ${k} times in 100`, 16, 400, p.quiet);
    for (let i = 0; i < 100; i++) out.push(turn(i * 9, `<circle cx="${(PAD + (i % 20) * step + step / 2).toFixed(1)}" cy="${top + Math.floor(i / 20) * 26 + 12}" r="8.5" fill="${i < k ? C.leaf : C.tom}"/>`));
    h = top + 5 * 26 + PAD;
    words = `A check of ${say(c.take)}${unit} would notice a mistake in 1 of ${say(c.oneIn)} about ${k} times in 100.`;
  } else {
    const most = Math.max(...c.items.map(([, n]) => n), c.limit?.at ?? 0, 1e-9), rh = 58, long = (c.unit?.length ?? 0) > 14, wide = W - 2 * PAD;
    const amountOf = (n: number): string => (!c.unit || long ? say(n) : /^\p{Sc}$/u.test(c.unit) ? `${c.unit}${say(n)}` : `${say(n)} ${c.unit}`);
    let y = PAD;
    if (long) { text(PAD, y + 12, fitted(`In ${c.unit}`, wide, 15, 400, measure), 15, 400, p.quiet); y += 30; }
    const top = y, x = c.limit ? PAD + wide * (c.limit.at / most) : 0;
    c.items.forEach(([name, n], i) => {
      const over = c.limit !== undefined && n > c.limit.at;
      text(PAD, y + 14, fitted(name, 340, 16, 600, measure), 16, 600);
      text(W - PAD, y + 14, amountOf(n), 16, 700, p.text, "end");
      out.push(turn(i * 140, box(PAD, y + 22, Math.max(6, wide * num(n / most, 0, 0, 1)), 20, 6, over ? C.tom : c.pick === name ? C.leaf : C.blue)));
      y += rh;
    });
    if (c.limit) {
      const label = `${c.limit.name}: ${amountOf(c.limit.at)}`, end = x > W / 2;
      for (let i = 0; i < c.items.length; i++) out.push(`<path d="M${x.toFixed(1)} ${top + i * rh + 20}v24" stroke="${p.text}" stroke-width="3" stroke-linecap="round"/>`);
      text(x, y + 10, label, 15, 600, p.text, end ? "end" : "");
      y += 26;
    }
    h = y - 14 + PAD;
    words = `${c.items.map(([k, n]) => `${k}: ${amountOf(n)}`).join(". ")}.${c.limit ? ` ${c.limit.name}: ${amountOf(c.limit.at)}.` : ""}`;
  }
  h = Math.round(h);
  const move = look.still ? "" : "<style>.in{animation:i .5s cubic-bezier(.22,1,.36,1) both}@keyframes i{from{opacity:0;transform:translateY(10px)}}.go{animation:g 1s linear infinite}@keyframes g{to{stroke-dashoffset:-22}}@media(prefers-reduced-motion:reduce){.in,.go{animation:none}}</style>";
  return { w: W, h, words, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${h}" viewBox="0 0 ${W} ${h}" font-family="${esc(look.font)}">${move}${box(1, 1, W - 2, h - 2, 20, p.paper, ` stroke="${p.edge}" stroke-width="2"`)}${out.join("")}</svg>` };
}

/** A few lines of the real thing: a query, a command, a formula. */
export function drawCode(code: string, look: CloseupLook, measure: Measure): Drawing {
  const lines = code.replace(/\t/g, "  ").split("\n").slice(0, 6).flatMap((l) => (measure(l, 16, 400) * 1.15 <= W - 2 * PAD ? [l] : wrap(l, (W - 2 * PAD) / 1.15, (s) => measure(s, 16, 400)))).slice(0, 8);
  const h = 26 + lines.length * 24;
  return { w: W, h, words: code, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${h}" viewBox="0 0 ${W} ${h}">${box0(h, look.dark)}${lines.map((l, i) => `<text x="20" y="${30 + i * 24}" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="16" fill="#cfe0ff" xml:space="preserve">${esc(l)}</text>`).join("")}</svg>` };
}
const box0 = (h: number, dark = false): string => `<rect x="1" y="1" width="${W - 2}" height="${h - 2}" rx="14" fill="${dark ? "#0b0c0f" : C.ink}" stroke="${dark ? "#34363f" : C.ink}" stroke-width="2"/>`;
