// Snoozing a row of the inbox, as pure functions (no signals, no fetch): what is away and until when, what is back, and how the
// list is read from the core settings. `inboxSnoozes.ts` keeps the list.
//
// One rule: a snoozed row is away until its time, or until something new arrives about the same work, whichever is first. Then it
// is back as an unread row, also when it had been read, and stays so until the person opens it or marks it read. A task that was
// finished or went to somebody else meanwhile does not come back.
import { snoozeChoices, snoozeLabel } from "./sidebarModel";
import { bare, workKey, type InboxItem, type InboxNote } from "./inboxLogic";

/** The core setting the list is kept in, for this person on this computer. */
export const SNOOZES_KEY = "inbox.snoozes";
/** The most snoozes kept: the ones made first go first. */
export const SNOOZES_MAX = 100;
/** The Portal answers with the latest 100 notifications: a snoozed one may be older than those by the time it is due. */
export const NOTES_KEPT = 100;
const HOUR = 3_600_000;

export interface Snooze {
  /** The newest notification about the work when it was snoozed, without its text. What is newer than this ends the snooze. */
  item: InboxItem;
  until: number;
  /** When it was snoozed. */
  at: number;
}

export const snoozeKey = (s: Pick<Snooze, "item">): string => workKey(s.item);

const time = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const text = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 400;
/** The stored list, with anything that is not a snooze left out, each piece of work once, the last one made first. */
export function parseSnoozes(raw: unknown): Snooze[] {
  if (!Array.isArray(raw)) return [];
  const out = new Map<string, Snooze>();
  for (const r of raw as { item?: Partial<InboxItem>; until?: unknown; at?: unknown }[]) {
    const it = r?.item, n = it?.note as Partial<InboxNote> | undefined;
    if (!it || !n || !time(r.until) || !time(r.at) || !text(it.key) || !text(it.account) || !text(it.org) || !text(n.id) || !text(n.kind) || !time(n.createdAt)) continue;
    const s = { item: it as InboxItem, until: r.until, at: r.at }, k = snoozeKey(s);
    if ((out.get(k)?.at ?? Number.NEGATIVE_INFINITY) < s.at) out.set(k, s);
  }
  return [...out.values()].sort((a, b) => b.at - a.at).slice(0, SNOOZES_MAX);
}

/** Snooze the work these notifications are about (`rows`, at least one). */
export function snoozeOf(rows: readonly InboxItem[], until: number, at: number): Snooze {
  const newest = rows.reduce((a, b) => (b.note.createdAt > a.note.createdAt ? b : a));
  return { item: { ...newest, note: { ...newest.note, body: "" } as InboxNote }, until, at };
}
export const withSnooze = (list: readonly Snooze[], s: Snooze): Snooze[] => parseSnoozes([s, ...list.filter((x) => snoozeKey(x) !== snoozeKey(s))]);
export const withoutSnooze = (list: readonly Snooze[], key: string): Snooze[] => list.filter((s) => snoozeKey(s) !== key);

/** The rows with what is snoozed taken out, soonest first beside it, and the work that is back. */
export function putAway(items: readonly InboxItem[], snoozes: readonly Snooze[], now: number): { here: InboxItem[]; away: { snooze: Snooze; rows: InboxItem[] }[]; back: ReadonlySet<string> } {
  const back = new Set<string>(), away: { snooze: Snooze; rows: InboxItem[] }[] = [];
  if (!snoozes.length) return { here: [...items], away, back };
  const byWork = new Map<string, InboxItem[]>();
  for (const it of items) { const w = workKey(it); byWork.set(w, [...(byWork.get(w) ?? []), it]); }
  for (const s of snoozes) {
    const w = snoozeKey(s), rows = byWork.get(w);
    if (!rows) continue;
    // Done or with somebody else meanwhile: nothing to bring back.
    if (rows.every((i) => i.note.readAt !== null) && rows.some((i) => i.note.settled)) continue;
    const newer = rows.some((i) => i.note.readAt === null && i.note.createdAt > s.item.note.createdAt);
    if (!newer && now < s.until) { away.push({ snooze: s, rows }); byWork.delete(w); continue; }
    back.add(w);
    if (rows.some((i) => i.note.readAt === null)) continue;
    const newest = rows.reduce((a, b) => (b.note.createdAt > a.note.createdAt ? b : a));
    byWork.set(w, rows.map((i) => (i === newest ? { ...i, note: { ...i.note, readAt: null } } : i)));
  }
  return { here: [...byWork.values()].flat(), away: away.sort((a, b) => a.snooze.until - b.snooze.until), back };
}

/** The snoozed notifications of an organisation that are older than all a full answer holds. One missing from a shorter answer is gone: the person can no longer see what it is about. */
export function beyond(incoming: readonly InboxItem[], snoozes: readonly Snooze[], account: string, org: string): InboxItem[] {
  if (incoming.length < NOTES_KEPT) return [];
  const oldest = Math.min(...incoming.map((i) => i.note.createdAt)), there = new Set(incoming.map((i) => i.key));
  return snoozes.map((s) => s.item).filter((i) => i.account === account && bare(i.org) === bare(org) && i.note.createdAt < oldest && !there.has(i.key));
}

/** The next moment a snooze ends, or null. */
export function nextDue(snoozes: readonly Snooze[], now: number): number | null {
  const ahead = snoozes.map((s) => s.until).filter((t) => t > now);
  return ahead.length ? Math.min(...ahead) : null;
}

export interface Until { id: string; words: string; at: string; until: number }
/** When to have it back: in an hour, then the times the sidebar snoozes a tab to. */
export function untilChoices(now: number): Until[] {
  const WORDS = { tonight: "Tonight", tomorrow: "Tomorrow", weekend: "Weekend", nextweek: "Next week" };
  return [{ id: "hour", words: "In an hour", at: "", until: now + HOUR }, ...snoozeChoices(now).map((c) => ({ id: c.id, words: WORDS[c.id], at: c.hint, until: c.until }))];
}

/** "until 11:30", "until tonight", "until tomorrow", "until Mon 9:00". */
export const untilWords = (until: number, now: number): string => `until ${snoozeLabel(until, now).replace(/^Today /, "").replace(/^To/, "to")}`;
/** "Launch plan is back", "Launch plan and 2 more are back". */
export const backWords = (title: string, more: number): string => (more ? `${title} and ${more} more are back` : `${title} is back`);
