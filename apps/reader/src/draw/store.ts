// Draw on the pages: what stays on this device. One value for each PDF, by its path, in the Reader's own storage for the workspace,
// and one small one for the colours and widths used last. A change is put on top of what is there now (two windows may have the same
// PDF open), and a mark that cannot be read, from a newer Reader, stays with the rest. No action, tool, widget or context reads any of it.
import { isUnread, leftOut } from "../stored";
import { drawKey } from "./key";
import { MAX_POINTS, packed, unpacked } from "./ink";
import { FIRST_PENS, NOTE_MOST, isColour, isShape, noteText, WIDTHS, type Family, type Mark, type Marks, type Pens } from "./marks";

export interface DrawKv {
  get<T>(key: string, workspace?: string): Promise<T | undefined>;
  set(key: string, value: unknown, workspace?: string): Promise<void>;
  delete?(key: string, workspace?: string): Promise<void>;
  compareExchange?(key: string, expected: unknown, next: unknown, workspace?: string): Promise<boolean>;
}
const pensKey = (workspace: string): string => `mini.reader.drawpens.v1:${encodeURIComponent(workspace)}`;
/** One value of storage takes 1 MB. */
export const MAX_BYTES = 900_000, MAX_MARKS = 5000;

type Row = Record<string, unknown>;
export function packMark(m: Mark): Row {
  const base = { id: m.id, k: m.kind, p: m.page, c: m.colour, w: m.width };
  return m.kind === "note" ? { ...base, x: m.x, y: m.y, n: m.w, t: m.text } : "points" in m ? { ...base, d: packed(m.points) } : { ...base, b: [m.x0, m.y0, m.x1, m.y1] };
}
const place = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) < 20_000;
function openMark(raw: unknown): Mark | null {
  const r = (raw && typeof raw === "object" ? raw : {}) as Row, { id, k, p, c, w } = r;
  if (typeof id !== "string" || !id || id.length > 60 || typeof k !== "string" || !Number.isSafeInteger(p) || (p as number) < 1 || !isColour(c) || typeof w !== "number" || !(w > 0 && w <= 60)) return null;
  const base = { id, page: p as number, colour: c, width: w };
  if (k === "note") return place(r.x) && place(r.y) && place(r.n) && r.n > 0 && r.n <= NOTE_MOST && typeof r.t === "string" && w >= 5 ? { ...base, kind: k, x: r.x, y: r.y, w: r.n, text: noteText(r.t) } : null;
  if (k === "pen" || k === "marker") { const points = typeof r.d === "string" && r.d.length <= MAX_POINTS * 12 ? unpacked(r.d) : null; return points && { ...base, kind: k, points }; }
  if (isShape(k) && Array.isArray(r.b) && r.b.length === 4 && r.b.every(place)) { const [x0, y0, x1, y1] = r.b as [number, number, number, number]; return { ...base, kind: k, x0, y0, x1, y1 }; }
  return null;
}
/** What was kept, each mark checked on its own. */
export function readMarks(stored: unknown): Mark[] {
  const r = (stored && typeof stored === "object" ? stored : {}) as { v?: unknown; marks?: unknown }, seen = new Set<string>(), out: Mark[] = [];
  if (r.v !== 1 || !Array.isArray(r.marks)) return out;
  for (const raw of r.marks) { if (out.length >= MAX_MARKS) break; const m = openMark(raw); if (m && !seen.has(m.id)) { seen.add(m.id); out.push(m); } }
  return out;
}
const same = (a: Mark, b: Mark | undefined): boolean => a === b || (!!b && JSON.stringify(packMark(a)) === JSON.stringify(packMark(b)));
/**
 * What is stored next. `base` is what these marks were when they were last kept, so what changed since is ours and goes on top, and
 * what another window did meanwhile stays. Throws when what is stored is no list of marks (stored.ts). Undefined: nothing is left.
 */
export function merged(stored: unknown, base: Marks, ours: Marks): { v: 1; marks: Row[] } | undefined {
  const theirs = readMarks(stored), rest = leftOut(stored, "marks", theirs.map((m) => m.id)) as Row[];
  const was = new Map(base.map((m) => [m.id, m])), there = new Map(theirs.map((m) => [m.id, m])), mine = new Set(ours.map((m) => m.id)), out: Mark[] = [];
  for (const m of ours) {
    const old = was.get(m.id), now = there.get(m.id);
    if (!old || !same(m, old)) out.push(m); // new, or changed here
    else if (now) out.push(now); // changed there, or not at all
  }
  for (const m of theirs) if (!mine.has(m.id) && !was.has(m.id)) out.push(m);
  return out.length || rest.length ? { v: 1, marks: [...out.map(packMark), ...rest] } : undefined;
}
const sizes = new WeakMap<Mark, number>();
/** How much of storage a mark takes, in bytes. */
export function sizeOf(m: Mark): number {
  let n = sizes.get(m);
  if (n === undefined) { n = new TextEncoder().encode(JSON.stringify(packMark(m))).length + 1; sizes.set(m, n); }
  return n;
}
/** Whether these can all be kept. */
export const fits = (all: Marks): boolean => all.length <= MAX_MARKS && all.reduce((n, m) => n + sizeOf(m), 20) <= MAX_BYTES;

export function readPens(raw: unknown): Pens {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<Family, { colour?: unknown; width?: unknown }>>, out = { ...FIRST_PENS };
  for (const f of ["pen", "marker", "note"] as const) { const p = r[f]; if (p && isColour(p.colour) && (WIDTHS[f] as readonly unknown[]).includes(p.width)) out[f] = { colour: p.colour, width: p.width as number }; }
  return out;
}

export type Kept = "yes" | "no" | "unread";
export class DrawStore {
  constructor(private readonly kv: DrawKv | null, private readonly workspace: string) {}
  private get ws(): string | undefined { return this.workspace || undefined; }
  /** Rejects when storage cannot be read now. */
  async load(path: string): Promise<{ marks: Mark[]; unread: boolean }> {
    const raw = await this.kv?.get<unknown>(drawKey(this.workspace, path), this.ws), marks = readMarks(raw);
    let unread = false;
    try { leftOut(raw, "marks", marks.map((m) => m.id)); } catch { unread = true; }
    return { marks, unread };
  }
  async keep(path: string, base: Marks, ours: Marks): Promise<Kept> {
    const { kv, ws } = this, key = drawKey(this.workspace, path);
    if (!kv || !path) return "no";
    try {
      for (let i = 0; i < 6; i++) {
        const raw = await kv.get<unknown>(key, ws), next = merged(raw, base, ours);
        if (next && JSON.stringify(next).length > MAX_BYTES * 1.1) return "no";
        if (next === undefined && (raw === undefined || raw === null)) return "yes";
        const swapped = kv.compareExchange ? await kv.compareExchange(key, raw ?? undefined, next, ws) : undefined;
        if (swapped === undefined) { if (next) await kv.set(key, next, ws); else if (kv.delete) await kv.delete(key, ws); else await kv.set(key, { v: 1, marks: [] }, ws); return "yes"; }
        if (swapped) return "yes";
      }
      return "no";
    } catch (e) { return isUnread(e) ? "unread" : "no"; }
  }
  async pens(): Promise<Pens> { try { return readPens(await this.kv?.get(pensKey(this.workspace), this.ws)); } catch { return FIRST_PENS; } }
  async keepPens(p: Pens): Promise<void> { try { await this.kv?.set(pensKey(this.workspace), p, this.ws); } catch { /* the first colours come back next time */ } }
}
