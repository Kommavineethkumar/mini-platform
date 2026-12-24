// Daily and weekly digests (design 6.5). A finished day's tasks are rolled into one item, and a finished week's days
// into another, so what was done stays findable after the tasks themselves have lapsed (30 days). Pure: the engine
// calls these from its sweep and from every path that forgets a task.
//
// A digest's text is always rebuilt from its `parts`, never written by hand or by a model, so removing a part
// removes its words: forgetting a task, or deleting the chat it came from, also takes it out of every digest.
import { deepCopy } from "../copy";
import { DAY, type MemoryConfig } from "./config";
import type { Digest, DigestPart, MemoryItem, Shard } from "./types";

/** Tasks one day's digest lists (kept ones first, then the earliest). */
export const DAY_PARTS = 12;
/** Tasks one week's digest lists, taken in turn from each of its days. */
export const WEEK_PARTS = 24;
/** Characters of a task's request a digest keeps. */
export const PART_TEXT = 100;
/** A digest's `detail` stays within the size of any other item's. */
const DETAIL = 400;
const WEEK = 7 * DAY;

/** Start of the day holding `t`, for a zone `tz` minutes east of UTC. */
export function dayStart(t: number, tz = 0): number {
  const off = tz * 60_000;
  return Math.floor((t + off) / DAY) * DAY - off;
}

/** Start of the ISO week (Monday) holding `t`. */
export function weekStart(t: number, tz = 0): number {
  const d = dayStart(t, tz);
  const dow = new Date(d + tz * 60_000).getUTCDay();
  return d - ((dow + 6) % 7) * DAY;
}

/** The date a day or week starts on, as the person's calendar shows it. */
export const dayLabel = (t: number, tz = 0): string => new Date(t + tz * 60_000).toISOString().slice(0, 10);

/** A digest's two lines, from its parts alone. */
export function renderDigest(d: Digest, tz = 0): { text: string; detail?: string } {
  const text = d.period === "day" ? `Tasks on ${dayLabel(d.from, tz)}` : `Tasks in the week of ${dayLabel(d.from, tz)}`;
  let detail = "";
  let shown = 0;
  for (const p of d.parts) {
    const next = detail ? `${detail}; ${p.text}` : p.text;
    if (next.length > DETAIL - 12) break;
    detail = next;
    shown++;
  }
  if (shown < d.parts.length) detail += `${detail ? "; " : ""}+${d.parts.length - shown} more`;
  return { text, ...(detail ? { detail } : {}) };
}

const clip = (s: string): string => s.replace(/\s+/g, " ").trim().slice(0, PART_TEXT);
const chatsOf = (parts: readonly DigestPart[]): string[] => [...new Set(parts.flatMap((p) => p.chats))];
/** A digest never mixes workspaces, organisations or Rooms (Customs, labs): it is seen wherever the tasks in it were. */
const home = (i: MemoryItem): string => `${i.origin?.org ?? ""}\u0000${i.origin?.workspace ?? ""}\u0000${i.origin?.project ?? ""}\u0000${i.room ?? ""}`;
/** A task whose request was hidden when it was recorded says nothing worth keeping. */
const usable = (i: MemoryItem): boolean => i.type === "episode" && !i.digest && i.status === "active" && !!i.text && !i.text.startsWith("(");

function group(items: MemoryItem[], start: (i: MemoryItem) => number): Map<string, { from: number; items: MemoryItem[] }> {
  const out = new Map<string, { from: number; items: MemoryItem[] }>();
  for (const i of items) {
    const from = start(i);
    const key = `${from}\u0000${home(i)}`;
    const g = out.get(key) ?? { from, items: [] };
    g.items.push(i);
    out.set(key, g);
  }
  return out;
}

function digestItem(d: Digest, src: MemoryItem[], expiresAt: number, id: string, now: number, tz: number): MemoryItem {
  const first = src[0];
  return {
    id,
    type: "episode",
    ...renderDigest(d, tz),
    scope: first.scope,
    ...(first.scopeId ? { scopeId: first.scopeId } : {}),
    author: "agent",
    source: { kind: "run", at: now },
    chats: chatsOf(d.parts),
    origin: deepCopy(first.origin ?? {}),
    createdAt: d.to,
    updatedAt: d.to,
    validFrom: d.from,
    uses: 0,
    importance: Math.max(...src.map((i) => i.importance)),
    status: "active",
    pinned: false,
    expiresAt,
    digest: d,
    ...(first.room ? { room: first.room, ...(first.roomName ? { roomName: first.roomName } : {}) } : {}),
  };
}

/**
 * Roll every finished day that has tasks into a daily digest, and every finished week that has daily digests into a
 * weekly one. Each day and week is rolled once: `shard.rolled` holds the time up to which that has been done, so a
 * digest the person forgot is not rebuilt from tasks that are still around, and two engines that disagree about the
 * time zone (the app's page and its worker) never roll the same task twice. Returns the digests added (already placed
 * at the front of the shard).
 */
export function rollDigests(shard: Shard, cfg: MemoryConfig, now: number, newId: () => string, tz = 0): MemoryItem[] {
  const made: MemoryItem[] = [];
  const today = dayStart(now, tz);
  const thisWeek = weekStart(now, tz);
  const doneDay = shard.rolled?.day ?? -Infinity;
  const doneWeek = shard.rolled?.week ?? -Infinity;

  // A shard holds its newest item first, which settles the order of tasks recorded in the same instant.
  const place = new Map(shard.items.map((i, n) => [i.id, n]));
  const earlier = (a: MemoryItem, b: MemoryItem) => a.createdAt - b.createdAt || (place.get(b.id) ?? 0) - (place.get(a.id) ?? 0);
  const tasks = shard.items.filter((i) => usable(i) && i.createdAt >= doneDay && dayStart(i.createdAt, tz) < today);
  const days = [...group(tasks, (i) => dayStart(i.createdAt, tz)).values()].sort((a, b) => a.from - b.from);
  for (const g of days) {
    const picked = [...g.items].sort((a, b) => Number(!!b.kept) - Number(!!a.kept) || earlier(a, b)).slice(0, DAY_PARTS).sort(earlier);
    const parts = picked.map((i): DigestPart => ({ id: i.id, chats: [...i.chats], text: clip(i.text) }));
    const d: Digest = { period: "day", from: g.from, to: g.from + DAY, parts };
    made.push(digestItem(d, picked, d.to + cfg.keptDays * DAY, newId(), now, tz));
  }

  /** When a daily digest's day began; 0 for an item that is not a digest (none reaches the weekly roll-up). */
  const dayOf = (i: MemoryItem): number => i.digest?.from ?? 0;
  const daily = [...shard.items, ...made].filter((i) => i.digest?.period === "day" && i.status === "active" && i.digest.from >= doneWeek && weekStart(i.digest.from, tz) < thisWeek);
  const weeks = [...group(daily, (i) => weekStart(dayOf(i), tz)).values()].sort((a, b) => a.from - b.from);
  for (const g of weeks) {
    const byDay = [...g.items].sort((a, b) => dayOf(a) - dayOf(b));
    // One task from each day in turn, so a busy Monday does not push the rest of the week out.
    const parts: DigestPart[] = [];
    for (let n = 0; parts.length < WEEK_PARTS && byDay.some((i) => (i.digest?.parts.length ?? 0) > n); n++) {
      for (const i of byDay) {
        const p = i.digest?.parts[n];
        if (p && parts.length < WEEK_PARTS) parts.push({ id: p.id, chats: [...p.chats], text: p.text });
      }
    }
    if (!parts.length) continue;
    const d: Digest = { period: "week", from: g.from, to: g.from + WEEK, parts };
    made.push(digestItem(d, byDay, d.to + cfg.digestWeeklyDays * DAY, newId(), now, tz));
  }

  shard.rolled = { day: Math.max(doneDay, today), week: Math.max(doneWeek, thisWeek) };
  if (made.length) shard.items.unshift(...[...made].reverse());
  return made;
}

/**
 * Take tasks out of every digest in the shard: the ones named in `ids`, and (when `chat` is given) the ones only that
 * chat produced. Other chats' share of a part stays, minus the chat's id, and so do the tasks in `keep` (ones the
 * engine is keeping, such as a pinned task). `forget: false` only detaches the chat. A
 * digest the person pinned keeps its lines when a chat goes, like any pinned note. A digest left with no parts is
 * deleted, with its change log entries. Returns true when the shard changed.
 */
export function dropParts(shard: Shard, o: { ids?: ReadonlySet<string>; chat?: string; forget?: boolean; keep?: ReadonlySet<string> }, tz = 0): boolean {
  let changed = false;
  const gone = new Set<string>();
  for (const i of shard.items) {
    const d = i.digest;
    if (!d) continue;
    const forget = o.forget !== false && !i.pinned;
    let touched = false;
    const parts: DigestPart[] = [];
    for (const p of d.parts) {
      if (o.ids?.has(p.id)) {
        touched = true;
        continue;
      }
      if (o.chat !== undefined && p.chats.includes(o.chat)) {
        touched = true;
        if (forget && !o.keep?.has(p.id) && p.chats.every((c) => c === o.chat)) continue;
        parts.push({ ...p, chats: p.chats.filter((c) => c !== o.chat) });
        continue;
      }
      parts.push(p);
    }
    if (!touched) continue;
    changed = true;
    if (!parts.length) {
      gone.add(i.id);
      continue;
    }
    d.parts = parts;
    const r = renderDigest(d, tz);
    i.text = r.text;
    i.detail = r.detail;
    i.chats = chatsOf(parts);
  }
  if (gone.size) {
    shard.items = shard.items.filter((i) => !gone.has(i.id));
    shard.log = shard.log.filter((e) => !gone.has(e.itemId));
  }
  return changed;
}

/**
 * Digests that recall leaves out because something more exact still says the same: a day whose tasks are all still
 * kept one by one, a week whose tasks are all in those or in a day's digest. Once the tasks lapse, the digest answers.
 */
export function shadowed(items: readonly MemoryItem[]): Set<string> {
  const tasks = new Set<string>();
  for (const i of items) if (i.type === "episode" && !i.digest && i.status === "active") tasks.add(i.id);
  const inDays = new Set<string>();
  const out = new Set<string>();
  for (const i of items) {
    if (i.digest?.period !== "day") continue;
    if (i.digest.parts.every((p) => tasks.has(p.id))) out.add(i.id);
    if (i.status === "active") for (const p of i.digest.parts) inDays.add(p.id);
  }
  for (const i of items) {
    if (i.digest?.period === "week" && i.digest.parts.every((p) => tasks.has(p.id) || inDays.has(p.id))) out.add(i.id);
  }
  return out;
}
