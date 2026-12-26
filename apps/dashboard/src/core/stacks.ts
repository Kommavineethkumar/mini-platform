// Widget stacks: several widgets share one spot on the grid, and one of them is in front. Pure: who is in a stack, the edits
// (each returns a new doc, or the same one when nothing changes), and the rule that says which widget is in front and why.
// A stack is nothing but the same `stack` id on its tiles: the first of them in the dashboard's order holds the spot, and the
// order of the dots is the order of the tiles. ui/Stack.tsx draws it; the store saves it with the rest of the dashboard.
import { isPart, partAt, type Part } from "./dayparts";
import type { Doc, Instance } from "./types";

/** More than this in one spot is a list nobody flips through. */
export const MAX_STACK = 6;
/** "Due soon": within the hour, or up to an hour late. */
export const SOON_MS = 60 * 60_000;
/** "Changed": what it shows became different in the last ten minutes. */
export const CHANGED_MS = 10 * 60_000;
const STACK_ID = /^[\w-]{1,100}$/;

// ---------------------------------------------------------------- who is in a stack
/** The tiles that share `id`'s spot, in order (itself included), or null when it has a spot of its own. */
export function stackOf(items: readonly Instance[], id: string): Instance[] | null {
  const key = items.find((i) => i.id === id)?.stack;
  if (!key) return null;
  const members = items.filter((i) => i.stack === key);
  return members.length > 1 ? members : null;
}

/** Every stack on the dashboard, by its id, each in order. */
export function stacksOf(items: readonly Instance[]): Map<string, Instance[]> {
  const out = new Map<string, Instance[]>();
  for (const i of items) if (i.stack) out.set(i.stack, [...(out.get(i.stack) ?? []), i]);
  for (const [k, v] of out) if (v.length < 2) out.delete(k);
  return out;
}

/** The tiles that hold a spot on the grid: every tile with a spot of its own, and of each stack the first. */
export function spotHolders<T extends { id: string; stack?: string }>(items: readonly T[]): T[] {
  const count = new Map<string, number>(), seen = new Set<string>();
  for (const i of items) if (i.stack) count.set(i.stack, (count.get(i.stack) ?? 0) + 1);
  return items.filter((i) => { if (!i.stack || (count.get(i.stack) ?? 0) < 2) return true; if (seen.has(i.stack)) return false; seen.add(i.stack); return true; });
}

/** What is stored about a stack on a tile that was read from storage or pasted: only what is valid. */
export function readStack(raw: Record<string, unknown>): Pick<Instance, "stack" | "stackPin" | "stackWhen"> {
  if (typeof raw.stack !== "string" || !STACK_ID.test(raw.stack)) return {};
  return { stack: raw.stack, ...(raw.stackPin === true ? { stackPin: true } : {}), ...(isPart(raw.stackWhen) ? { stackWhen: raw.stackWhen } : {}) };
}

const bare = (i: Instance): Instance => { const { stack: _s, stackPin: _p, stackWhen: _w, ...rest } = i; return rest; };

/**
 * Keep the stacks honest: a stack of one is a tile again, a stack holds at most MAX_STACK (the rest get a spot of their own),
 * only one tile of a stack is pinned, and every tile of a stack has the size of its first. Returns the same list when all is well.
 */
export function tidyStacks(items: readonly Instance[]): Instance[] {
  const count = new Map<string, number>(), first = new Map<string, Instance>(), pinned = new Set<string>(), seen = new Map<string, number>();
  for (const i of items) if (i.stack) { count.set(i.stack, (count.get(i.stack) ?? 0) + 1); if (!first.has(i.stack)) first.set(i.stack, i); }
  let changed = false;
  const out = items.map((i) => {
    if (!i.stack) { if (i.stackPin || i.stackWhen) { changed = true; return bare(i); } return i; }
    const n = (seen.get(i.stack) ?? 0) + 1;
    seen.set(i.stack, n);
    if ((count.get(i.stack) ?? 0) < 2 || n > MAX_STACK) { changed = true; return bare(i); }
    let next = i;
    if (i.stackPin) { if (pinned.has(i.stack)) { const { stackPin: _p, ...rest } = next; next = rest; } pinned.add(i.stack); }
    const size = first.get(i.stack)?.size ?? i.size;
    if (next.size !== size) next = { ...next, size };
    if (next !== i) changed = true;
    return next;
  });
  // A cap can leave a stack of one behind: once more settles it.
  return changed ? tidyStacks(out) : (items as Instance[]);
}

// ---------------------------------------------------------------- edits
const put = (d: Doc, items: Instance[]): Doc => { const tidy = tidyStacks(items); return JSON.stringify(tidy) === JSON.stringify(d.items) ? d : { ...d, items: tidy, edited: true }; };

/** `id` moves onto `onto`'s spot: it joins that stack (or the two make one), takes its size and stands last in it. */
export function stackTogether(d: Doc, id: string, onto: string): Doc {
  const a = d.items.find((i) => i.id === id), b = d.items.find((i) => i.id === onto);
  if (!a || !b || a === b || (a.stack && a.stack === b.stack)) return d;
  const key = b.stack ?? `st_${b.id}`.slice(0, 100);
  if (d.items.filter((i) => i.stack === key).length >= MAX_STACK) return d;
  const rest = d.items.filter((i) => i.id !== id).map((i) => (i.id === onto && !i.stack ? { ...i, stack: key } : i));
  let last = -1;
  rest.forEach((i, n) => { if (i.stack === key) last = n; });
  rest.splice(last + 1, 0, { ...bare(a), stack: key, size: b.size });
  return put(d, rest);
}

/** `id` gets a spot of its own again, right after the stack it was in. */
export function unstackOne(d: Doc, id: string): Doc {
  const a = d.items.find((i) => i.id === id);
  if (!a?.stack) return d;
  const rest = d.items.filter((i) => i.id !== id);
  let last = -1;
  rest.forEach((i, n) => { if (i.stack === a.stack) last = n; });
  rest.splice(last + 1, 0, bare(a));
  return put(d, rest);
}

/** Every tile of `id`'s stack gets a spot of its own, in the stack's order. */
export function unstackAll(d: Doc, id: string): Doc {
  const key = d.items.find((i) => i.id === id)?.stack;
  return key ? put(d, d.items.map((i) => (i.stack === key ? bare(i) : i))) : d;
}

/** Pin `id` in front of its stack, or let the stack choose again. One pin a stack: pinning takes the pin from the others. */
export function pinInStack(d: Doc, id: string, on: boolean): Doc {
  const a = d.items.find((i) => i.id === id);
  if (!a?.stack || !!a.stackPin === on) return d;
  return put(d, d.items.map((i) => {
    if (i.stack !== a.stack) return i;
    const { stackPin: _p, ...rest } = i;
    return i.id === id && on ? { ...rest, stackPin: true } : rest;
  }));
}

/** The part of the day `id` comes forward in (null: whenever it matters). */
export function setStackWhen(d: Doc, id: string, part: Part | null): Doc {
  const a = d.items.find((i) => i.id === id);
  if (!a?.stack || (a.stackWhen ?? null) === part) return d;
  return put(d, d.items.map((i) => { if (i.id !== id) return i; const { stackWhen: _w, ...rest } = i; return part ? { ...rest, stackWhen: part } : rest; }));
}

/** Move `id` one place earlier (-1) or later (1) among the tiles of its stack. The spot stays where it is. */
export function moveInStack(d: Doc, id: string, delta: 1 | -1): Doc {
  const members = stackOf(d.items, id);
  if (!members) return d;
  const at = members.findIndex((i) => i.id === id), other = members[at + delta];
  if (!other) return d;
  const x = d.items.findIndex((i) => i.id === id), y = d.items.findIndex((i) => i.id === other.id);
  const items = d.items.slice();
  [items[x], items[y]] = [items[y], items[x]];
  return put(d, items);
}

/** A new size for one tile of a stack is the size of the spot: all of them take it. */
export function sizeStack<S extends Instance["size"]>(items: readonly Instance[], id: string, size: S): Instance[] {
  const key = items.find((i) => i.id === id)?.stack;
  return items.map((i) => (i.id === id || (key && i.stack === key) ? { ...i, size } : i));
}

/** An order of the tiles that are drawn, made whole: where a stack's front tile goes, the whole stack goes, in its own order. */
export function wholeOrder(items: readonly Instance[], order: readonly string[]): string[] {
  const by = new Map(items.map((i) => [i.id, i])), stacks = stacksOf(items), done = new Set<string>(), out: string[] = [];
  for (const id of order) {
    const key = by.get(id)?.stack, members = key ? stacks.get(key) : undefined;
    for (const m of members ? members.map((i) => i.id) : [id]) if (!done.has(m)) { done.add(m); out.push(m); }
  }
  return out;
}

// ---------------------------------------------------------------- which one is in front
/** What a tile has to show now. */
export type Standing = "content" | "empty" | "loading" | "error";
export interface Facts { standing: Standing; /** Something in it is due, late, running or waiting for the person now. */ now?: boolean; /** When what it shows last became different (ms). */ changedAt?: number }
/** Why a tile is in front, strongest first. */
export type Why = "pinned" | "chosen" | "held" | "now" | "time" | "changed" | "content" | "order";

/** One plain sentence for each reason. */
export const WHY_WORDS: Record<Why, string> = {
  pinned: "Pinned in front.",
  chosen: "You picked this one for now.",
  held: "Staying in front while you use it.",
  now: "In front because something here is due or waiting now.",
  time: "In front because you set it for this part of the day.",
  changed: "In front because it changed a few minutes ago.",
  content: "In front because the others have nothing to show now.",
  order: "In front because it is first in the stack.",
};

/** The same in a word or two, for the strip of a large tile. */
export const WHY_SHORT: Record<Why, string> = { pinned: "Pinned", chosen: "Your pick", held: "In use", now: "Due now", time: "For this time of day", changed: "Just changed", content: "Has something to show", order: "First in the stack" };
/** After a press or a key in the tile in front, it stays in front this long: a row ticked off must not make the stack flip under the hand. */
export const HOLD_MS = 20_000;

/** How much of the strip a tile of each size has room for: small is the dots alone, medium adds the arrows and the pin, large and extra large the reason in words too. */
export function stripFor(size: Instance["size"]): { arrows: boolean; pin: boolean; reason: boolean } {
  return size === "s" ? { arrows: false, pin: false, reason: false } : size === "m" ? { arrows: true, pin: true, reason: false } : { arrows: true, pin: true, reason: true };
}

/** What a whole stack has to show: every tile still loading, every tile empty, or something else. */
export function stackStanding(members: readonly Instance[], facts: (id: string) => Facts): "loading" | "empty" | "mixed" {
  const all = members.map((m) => facts(m.id).standing);
  return all.every((s) => s === "loading") ? "loading" : all.every((s) => s === "empty") ? "empty" : "mixed";
}

const STANDING: Record<Standing, number> = { content: 100, empty: 20, loading: 10, error: 0 };
const urgentTint = (t: unknown) => t === "warn" || t === "danger";
const soon = (at: unknown, now: number) => typeof at === "number" && Number.isFinite(at) && at <= now + SOON_MS && at >= now - SOON_MS;

/** What an app's or a custom widget's data says: whether there is anything in it, and whether something is due or running now. */
export function dataFacts(data: unknown, now: number): { empty: boolean; now: boolean } {
  if (typeof data !== "object" || data === null) return { empty: true, now: false };
  const d = data as { kind?: unknown; value?: unknown; items?: unknown; series?: unknown; rows?: unknown; markdown?: unknown; progress?: unknown; endsAt?: unknown; glance?: { tint?: unknown } };
  const items = Array.isArray(d.items) ? (d.items as { endsAt?: unknown; since?: unknown; tint?: unknown }[]).filter((i) => typeof i === "object" && i !== null) : [];
  const has = (v: unknown) => Array.isArray(v) && v.length > 0;
  const empty = d.kind === "empty" || (d.value === undefined && !items.length && !has(d.series) && !has(d.rows) && !d.markdown && !d.progress);
  const urgent = soon(d.endsAt, now) || urgentTint(d.glance?.tint) || items.some((i) => soon(i.endsAt, now) || (typeof i.since === "number" && i.since <= now) || urgentTint(i.tint));
  return { empty, now: !empty && urgent };
}

interface Scored { id: string; score: number; why: Why }
function score(m: Instance, f: Facts, now: number, part: Part): Scored {
  const live = f.standing === "content";
  const urgent = live && !!f.now, timed = m.stackWhen === part, changed = live && f.changedAt !== undefined && now - f.changedAt >= 0 && now - f.changedAt < CHANGED_MS;
  return { id: m.id, score: STANDING[f.standing] + (urgent ? 40 : 0) + (timed ? 20 : 0) + (changed ? 10 : 0), why: urgent ? "now" : timed ? "time" : changed ? "changed" : live ? "content" : "order" };
}

/**
 * The tile a stack would bring forward by itself, and why. The rule, strongest first: a pinned tile; then a tile that has
 * something to show before one that is empty, loading or failed; among those, one with something due or waiting now, then one set
 * for this part of the day, then one that changed in the last ten minutes; a tie goes to the earlier tile.
 */
export function autoFront(members: readonly Instance[], facts: (id: string) => Facts, now: number): { id: string; why: Why } {
  const pinned = members.find((m) => m.stackPin);
  if (pinned) return { id: pinned.id, why: "pinned" };
  const part = partAt(now);
  let best: Scored | null = null, tied = false;
  for (const m of members) {
    const s = score(m, facts(m.id), now, part);
    if (!best || s.score > best.score) { best = s; tied = false; } else if (s.score === best.score) tied = true;
  }
  if (!best) return { id: "", why: "order" };
  // "The others have nothing to show" is only true when they have not: an equal first is first because of its place.
  return { id: best.id, why: best.why === "content" && tied ? "order" : best.why };
}

/** A tile the person flipped to by hand, with what the stack had in front by itself at that moment. */
export interface Flip { id: string; auto: string }

/**
 * The tile in front. A tile flipped to by hand stays until the stack's own choice becomes another one than it was at the flip
 * (something became due, changed, the part of the day turned, or the pin moved): then that one comes forward. Flipping past a
 * pinned tile is a look at the others; the pin is what the stack opens on next time.
 */
export function frontOf(members: readonly Instance[], facts: (id: string) => Facts, now: number, flip?: Flip | null, /** The tile the person is using now: it stays, unless they flipped away from it. */ hold?: string | null): { id: string; why: Why; auto: string } {
  const auto = autoFront(members, facts, now);
  if (hold && hold !== auto.id && (!flip || flip.id === hold) && members.some((m) => m.id === hold)) return { id: hold, why: "held", auto: auto.id };
  if (flip && flip.auto === auto.id && members.some((m) => m.id === flip.id)) return { id: flip.id, why: flip.id === auto.id ? auto.why : "chosen", auto: auto.id };
  return { ...auto, auto: auto.id };
}

/** Notices when what a tile shows becomes different. The first sight of a tile is not a change. */
export class ChangeLog {
  private readonly seen = new Map<string, { ref: unknown; sig: string; at?: number }>();
  /** Tell it what the tile shows now; it answers when that last changed, if it did. */
  note(id: string, data: unknown, now: number): number | undefined {
    const was = this.seen.get(id);
    if (was && was.ref === data) return was.at;
    if (data === undefined) return was?.at;
    let sig = "";
    try { sig = JSON.stringify(data, (k, v) => (k === "updatedAt" ? undefined : v)) ?? ""; } catch { sig = String(now); }
    const at = was && was.sig !== sig ? now : was?.at;
    this.seen.set(id, { ref: data, sig, at });
    return at;
  }
  forget(live: ReadonlySet<string>): void { for (const id of this.seen.keys()) if (!live.has(id)) this.seen.delete(id); }
}
