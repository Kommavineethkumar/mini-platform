// Fill in and sign: what stays on this device, in the Reader's own storage for this workspace: forms still being filled in, the
// details typed into earlier ones, and a signature only when the person asked for that. No action, tool, widget or context of the
// Reader reads any of it, so no agent and no other app can. A draft never holds a signature itself, only that one stood there.
import { mini } from "@mini/sdk";
import type { Item, Filled, SignItem, Value } from "./items";
import { MAX_ITEMS } from "./items";
import { readDetails, type Detail } from "./details";
import { readLook, type Look } from "./look";
import { MOST_KEY, pathPart } from "../pathKey";
import { cleanText, MAX_SIZE, MIN_SIZE } from "./text";

export type Which = "signature" | "initials";
export type Signatures = Partial<Record<Which, Look>>;
export interface Draft { filled: Filled; at: number; /** Places a signature stood that is not kept here, so it has to be put there again. */ unsigned: number; /** Those places as they were kept: they go once the form is kept again. */ places: readonly unknown[] }
/** A form as storage has it. */
export interface Packed { values: Record<string, unknown>; items: readonly unknown[] }

const PREFIX = "mini.reader.fill.v1", MAX_DRAFTS = 200, MAX_QUIET = 200, MAX_BYTES = 900_000;
export interface FillKv {
  get<T>(key: string, workspace?: string): Promise<T | undefined>;
  set(key: string, value: unknown, workspace?: string): Promise<void>;
  delete(key: string, workspace?: string): Promise<void>;
  list(prefix?: string, workspace?: string): Promise<string[]>;
  compareExchange?(key: string, expected: unknown, next: unknown, workspace?: string): Promise<boolean | undefined>;
}
const same = (a: Look, b: Look | undefined) => !!b && JSON.stringify(a) === JSON.stringify(b);

/** What goes into storage for a form being filled in. */
export function packDraft(filled: Filled, kept: Signatures, secret: ReadonlySet<string>): Packed {
  const items = filled.items.map((i) => (i.kind === "sign" ? { ...i, look: same(i.look, kept[i.as]) ? "kept" : null } : i));
  return { values: Object.fromEntries(Object.entries(filled.values).filter(([k]) => !secret.has(k))), items };
}
const canon = (v: unknown): string => JSON.stringify(v, (_, o: unknown) => (o && typeof o === "object" && !Array.isArray(o) ? Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1))) : o)) ?? "";
const idOf = (i: unknown): unknown => (i as { id?: unknown } | null)?.id;
/**
 * What is stored next where another window fills in the same form. `base`: what `ours` was when it was last kept, so what changed since is
 * ours and goes on top, and what the other window did meanwhile stays. Null: nothing is left.
 */
export function joined(stored: unknown, base: Packed, ours: Packed): Packed | null {
  const r = (stored && typeof stored === "object" ? stored : {}) as Partial<Packed>, theirs: Packed = { values: r.values && typeof r.values === "object" ? r.values : {}, items: Array.isArray(r.items) ? r.items : [] };
  const pick = <T,>(o: T | undefined, b: T | undefined, t: T | undefined): T | undefined => (canon(o) === canon(b) ? t : o);
  const values = Object.fromEntries([...new Set([...Object.keys(theirs.values), ...Object.keys(ours.values)])].flatMap((k) => { const v = pick(ours.values[k], base.values[k], theirs.values[k]); return v === undefined ? [] : [[k, v]]; }));
  const by = (all: readonly unknown[]) => new Map(all.map((i) => [idOf(i), i])), [o, b, t] = [by(ours.items), by(base.items), by(theirs.items)];
  const items = [...new Set([...o.keys(), ...t.keys()])].flatMap((id) => { const i = pick(o.get(id), b.get(id), t.get(id)); return i === undefined ? [] : [i]; });
  return Object.keys(values).length || items.length ? { values, items } : null;
}
const NONE: Packed = { values: {}, items: [] };

/** A draft read back: anything not shaped as one is left out. */
export function openDraft(raw: unknown, kept: Signatures): Draft | null {
  const { values, items, at } = (raw ?? {}) as { values?: unknown; items?: unknown; at?: unknown };
  if (!raw || typeof raw !== "object") return null;
  const good: Record<string, Value> = {};
  if (values && typeof values === "object") for (const [k, v] of Object.entries(values).slice(0, 5000)) if (typeof v === "string" || typeof v === "boolean" || (Array.isArray(v) && v.every((s) => typeof s === "string"))) good[k] = v as Value;
  const places: unknown[] = [];
  const list = (Array.isArray(items) ? items.slice(0, MAX_ITEMS) : []).flatMap((raw): Item[] => {
    const i = raw as Record<string, unknown> | null;
    if (!i || typeof i.id !== "string" || !Number.isInteger(i.page) || ![i.x, i.y, i.w, i.h].every((n) => Number.isFinite(n))) return [];
    const base = { id: i.id, page: i.page as number, x: i.x as number, y: i.y as number, w: i.w as number, h: i.h as number };
    if (i.kind === "text" && typeof i.text === "string" && typeof i.size === "number" && i.size >= MIN_SIZE && i.size <= MAX_SIZE) {
      const cells = Array.isArray(i.cells) && i.cells.length <= 200 && i.cells.every((c) => Number.isFinite(c?.x) && Number.isFinite(c?.w)) ? { cells: i.cells as { x: number; w: number }[] } : {};
      return [{ ...base, kind: "text", text: cleanText(i.text), size: i.size, ...cells, ...(typeof i.label === "string" ? { label: i.label } : {}) }];
    }
    if (i.kind === "mark") return [{ ...base, kind: "mark", mark: i.mark === "cross" ? "cross" : "tick" }];
    if (i.kind === "sign") {
      const as: SignItem["as"] = i.as === "initials" ? "initials" : "signature", look = i.look === "kept" ? kept[as] : undefined;
      if (look) return [{ ...base, kind: "sign", as, look }];
      places.push(raw);
    }
    return [];
  });
  return Object.keys(good).length || list.length || places.length ? { filled: { values: good, items: list }, at: typeof at === "number" ? at : 0, unsigned: places.length, places } : null;
}

function looksOf(raw: unknown): Signatures {
  const r = raw as Record<string, unknown> | null | undefined, out: Signatures = {};
  for (const k of ["signature", "initials"] as const) { const l = readLook(r?.[k]); if (l) out[k] = l; }
  return out;
}
export class FillStore {
  constructor(private readonly kv: FillKv | null, private readonly workspace: string) {}
  static here(): FillStore {
    let kv: FillKv | null = null, workspace = "";
    try { kv = mini.kv as unknown as FillKv; workspace = mini.context?.workspace ?? ""; } catch { /* a test, or no host: nothing is kept */ }
    return new FillStore(kv, workspace);
  }
  private key(part: string): string { return `${PREFIX}:${part}:${encodeURIComponent(this.workspace)}`; }
  /** The part of a draft's name, no longer than the host takes (pathKey.ts). `doc` is as `documentKey` makes it. */
  private draftPart(doc: string): string {
    const room = MOST_KEY - this.key("draft:").length;
    return `draft:${doc.length <= room ? doc : pathPart(decodeURIComponent(doc), room)}`;
  }
  /** Rejects when storage does not answer: a form, a signature or details that were not read must not be written over as if there were none. */
  private async read(part: string): Promise<unknown> { return this.kv?.get(this.key(part), this.workspace || undefined); }
  private readonly known = new Set<string>();
  /** Puts what `fn` makes of what is stored now in its place, asked again when another window wrote in between; undefined takes it away. Null: it could not be kept. */
  private async change<T>(part: string, fn: (raw: unknown) => T | undefined): Promise<{ now: T | undefined } | null> {
    const { kv } = this, ws = this.workspace || undefined, key = this.key(part);
    if (!kv) return null;
    try {
      for (let i = 0; i < 6; i++) {
        const raw = await kv.get<unknown>(key, ws), now = fn(raw), swapped = kv.compareExchange ? await kv.compareExchange(key, raw ?? undefined, now, ws) : undefined;
        if (swapped === undefined) { if (now === undefined) await kv.delete(key, ws); else await kv.set(key, now, ws); }
        if (swapped !== false) return { now };
      }
    } catch { /* storage is full, or away */ }
    return null;
  }
  private async write(part: string, v: unknown): Promise<boolean> {
    if (!this.kv) return false;
    try { if (v === undefined) await this.kv.delete(this.key(part), this.workspace || undefined); else await this.kv.set(this.key(part), v, this.workspace || undefined); return true; } catch { return false; }
  }

  async signatures(): Promise<Signatures> {
    return looksOf(await this.read("signature"));
  }
  /** Keeps one of the two, or takes it away, and leaves the other as it is kept now: it may have been made in another window. Null: it could not be kept. */
  async keepSignature(as: Which, look: Look | undefined): Promise<Signatures | null> {
    const done = await this.change("signature", (raw) => { const { [as]: _old, ...rest } = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>, now = look ? { ...rest, [as]: look } : rest; return Object.keys(now).length ? now : undefined; });
    return done && looksOf(done.now);
  }

  async details(): Promise<Detail[]> { return readDetails(await this.read("details")); }
  /** Changes the details on top of what is kept now, so another window's stay. What is kept then, or null when it could not be. */
  async changeDetails(fn: (d: Detail[]) => Detail[]): Promise<Detail[] | null> {
    const done = await this.change("details", (raw) => { const now = fn(readDetails(raw)); return now.length ? now : undefined; });
    return done && (done.now ?? []);
  }
  /** Whether details are kept when a copy is saved: only once the person has ticked it. */
  async learns(): Promise<boolean> { return (await this.read("learn").catch(() => false)) === true; }
  setLearns(on: boolean): Promise<boolean> { return this.write("learn", on ? true : undefined); }

  async draft(doc: string, kept: Signatures): Promise<Draft | null> { return doc ? openDraft(await this.read(this.draftPart(doc)), kept) : null; }
  /** Keeps a form as far as it is filled in, on top of what another window kept of it since `base`; false when it could not be. */
  async keepDraft(doc: string, packed: Packed | null, now = Date.now(), base: Packed = NONE): Promise<boolean> {
    const { kv } = this, ws = this.workspace || undefined;
    if (!doc || !kv) return false;
    const key = this.key(this.draftPart(doc));
    try {
      for (let i = 0; i < 6; i++) {
        const raw = await kv.get<unknown>(key, ws), left = joined(raw, base, packed ?? NONE), next = left && { ...left, at: now };
        if (next && new TextEncoder().encode(JSON.stringify(next)).length > MAX_BYTES) return false;
        if (!next && (raw === undefined || raw === null)) return true;
        const swapped = kv.compareExchange ? await kv.compareExchange(key, raw ?? undefined, next ?? undefined, ws) : undefined;
        if (swapped === false) continue;
        if (swapped === undefined) { if (next) await kv.set(key, next, ws); else await kv.delete(key, ws); }
        if (next && !this.known.has(doc)) { this.known.add(doc); void this.tidy(); }
        return true;
      }
    } catch { /* storage is full, or away */ }
    return false;
  }
  /** The form's draft at the first of these names that has one: a PDF that was moved had another name. It is at `doc` from now on. */
  async moved(doc: string, before: readonly string[]): Promise<void> {
    const ws = this.workspace || undefined;
    if (!this.kv || !doc || await this.read(this.draftPart(doc))) return;
    for (const old of before) {
      const raw = await this.read(this.draftPart(old));
      if (!raw) continue;
      await this.kv.set(this.key(this.draftPart(doc)), raw, ws);
      await this.kv.delete(this.key(this.draftPart(old)), ws);
      return;
    }
  }
  /** Only the newest drafts stay. */
  private async tidy(): Promise<void> {
    try {
      const mine = `:${encodeURIComponent(this.workspace)}`, keys = (await this.kv?.list(`${PREFIX}:draft:`, this.workspace || undefined) ?? []).filter((k) => k.endsWith(mine));
      if (keys.length <= MAX_DRAFTS) return;
      const dated = await Promise.all(keys.map(async (k) => ({ k, at: Number((await this.kv?.get<{ at?: number }>(k, this.workspace || undefined))?.at) || 0 })));
      for (const { k } of dated.sort((a, b) => b.at - a.at).slice(MAX_DRAFTS)) await this.kv?.delete(k, this.workspace || undefined);
    } catch { /* next time */ }
  }

  /** PDFs whose offer the person put away. */
  async quiet(doc: string): Promise<boolean> { const q = await this.read("quiet").catch(() => null); return Array.isArray(q) && q.includes(doc); }
  async hush(doc: string): Promise<void> { const q = await this.read("quiet").catch(() => null); await this.write("quiet", [doc, ...(Array.isArray(q) ? q.filter((d) => typeof d === "string" && d !== doc) : [])].slice(0, MAX_QUIET)); }
}

/** One PDF, by where it is and what it is: the same form in another folder is another form to fill in. */
export const documentKey = (path: string, name: string, fingerprint: string, size: number): string => encodeURIComponent(`${path || `computer/${name}`}#${fingerprint}#${size}`);
