// What a session led to on the Schedule: when its follow-up is ("Plan a follow-up", nextJobs.ts), and when what one of its cards says
// is planned ("Send to…" on a card). Schedule keeps on such an event the way back to here, and answers which ones it has
// (`schedule.origin.events.v1`); PlanChips.tsx shows them. Pure, apart from the two calls to the host at the end.
//
// Only the device an event was made on knows where it came from. So the first person whose own Schedule says so puts the event in
// the session's room (planItems.ts), and everyone else asks their Schedule for it by its id. An Only me event is never put there: it
// shows to its maker alone, from the answer.
import { mini } from "@mini/sdk";
import { inPlace, openedIn, type TaskPlace } from "./cardTasks";
import { CARD_ID } from "./landing";
import { dateText, type Entry, type Item, type Person } from "./model";
import { PLAN_TITLE_MAX, planId, plannedProblem, type PlanItem } from "./planItems";

export const SCHEDULE_APP = "dev.mini.schedule";
export const ORIGIN_EVENTS = "schedule.origin.events.v1";
const APP_ID = "dev.mini.creative";
/** How many ids one ask can name. */
const ASK_MAX = 50;
const READ_MS = 15_000;

/** An event as it shows here. `card`: the card it was made from, none for the session's follow-up. `mine`: an Only me event. */
export interface Plan { event: string; start: number; end: number; title?: string; card?: string; mine?: true }
/** One event of an answer. `made`: this person's own Schedule knows it was made from here. */
interface Heard extends Plan { made: boolean }
export interface PlanAnswer { events: ReadonlyMap<string, Heard>; /** It would hold every event that was asked for. */ whole: boolean; /** The events the room had when it was asked, each with when it was written there. */ asked: ReadonlyMap<string, number> }

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** What Schedule answered for this session, or null when it is not an answer. */
export function readPlans(answer: unknown, session: string, asked: readonly PlanItem[] = []): PlanAnswer | null {
  const r = rec(answer), events = new Map<string, Heard>();
  if (!r || !Array.isArray(r.events)) return null;
  for (const x of r.events) {
    const e = rec(x), back = rec(e?.params), card = back?.card;
    if (!e || typeof e.id !== "string" || !e.id || !Number.isSafeInteger(e.start) || !Number.isSafeInteger(e.end) || (e.end as number) <= (e.start as number)) continue;
    // One that says it is from elsewhere, or from what is no card, is not this session's.
    if (back && (back.session !== session || (card !== undefined && !(typeof card === "string" && CARD_ID.test(card))))) continue;
    const title = typeof e.title === "string" ? e.title.replace(/\s+/g, " ").trim().slice(0, PLAN_TITLE_MAX) : "";
    events.set(e.id, { event: e.id, start: e.start as number, end: e.end as number, made: !!back, ...(title ? { title } : {}), ...(card ? { card: card as string } : {}), ...(e.private === true ? { mine: true } : {}) });
  }
  return { events, whole: r.incomplete !== true, asked: new Map(asked.map((p) => [p.event, p.at])) };
}

export const keptPlans = (entries: readonly Entry<Item>[]): PlanItem[] => entries.flatMap((e) => (e.value.t === "planned" ? [e.value] : []));
/** The ones to ask about: with more than one ask can name, those whose time is latest. */
export const toAsk = (kept: readonly PlanItem[]): PlanItem[] => [...kept].sort((a, b) => b.start - a.start).slice(0, ASK_MAX);

/**
 * The events to show, soonest first: what the room has, at the time this person's Schedule gives, with the ones only that Schedule
 * knows. One that a whole answer does not have is gone for this person. Without an answer, and for one its maker has written again
 * since, the room's own words stand. `has`: the card is still on the board.
 */
export function plansOf(kept: readonly PlanItem[], said: PlanAnswer | null, has: (card: string) => boolean, now: number): Plan[] {
  const out = new Map<string, Plan>();
  for (const { event, card, title, start, end, at } of kept) {
    const asked = said?.asked.get(event), h = asked === undefined || asked === at ? said?.events.get(event) : undefined;
    if (!h && said?.whole && asked === at) continue;
    out.set(event, { event, start: h?.start ?? start, end: h?.end ?? end, title: h?.title ?? title, ...(card ? { card } : {}), ...(h?.mine ? { mine: true } : {}) });
  }
  for (const { made, ...h } of said?.events.values() ?? []) if (made && !out.has(h.event)) out.set(h.event, h);
  return [...out.values()].filter((p) => p.end > now && (!p.card || has(p.card))).sort((a, b) => a.start - b.start || (a.event < b.event ? -1 : 1));
}

export interface PlanWrite { id: string; value: PlanItem; ifSeq: number }
/**
 * What this person puts in the room after an answer: an event others can see that their own Schedule says was made from here and the
 * room does not have, once; and theirs again when its title or times are others now.
 */
export function planWrites(said: PlanAnswer, get: (id: string) => { value: Item; seq: number; pending?: boolean } | undefined, me: Person, now: number): PlanWrite[] {
  return [...said.events.values()].flatMap((h): PlanWrite[] => {
    if (!h.made || h.mine || !h.title || (h.card && get(h.card)?.value.t !== "card")) return [];
    const id = planId(h.event), there = get(id), was = there?.value;
    if (there && (there.pending || was?.t !== "planned" || was.by.id !== me.id || (was.title === h.title && was.start === h.start && was.end === h.end))) return [];
    const card = was?.t === "planned" ? was.card : h.card;
    const value: PlanItem = { t: "planned", event: h.event, ...(card ? { card } : {}), title: h.title, start: h.start, end: h.end, by: { id: me.id, name: me.name }, at: now };
    return plannedProblem({ ...value }) === null ? [{ id, value, ifSeq: there?.seq ?? 0 }] : [];
  });
}

/** "Thu, Dec 31, 3:00 PM", as this person's days and clock read, with the year only when it is not this one. */
export function planTime(at: number, now = Date.now(), locale?: string): string {
  const year = new Date(at).getFullYear() !== new Date(now).getFullYear();
  return dateText(at, { weekday: "short", month: "short", day: "numeric", ...(year ? { year: "numeric" as const } : {}), hour: "numeric", minute: "2-digit" }, locale);
}
/** What a summary says of the follow-up: its time, once others can see it too. */
export const nextLine = (followUps: readonly Plan[]): string => { const p = followUps.find((x) => !x.mine); return p ? `Next: ${planTime(p.start)}` : ""; };

// ------------------------------------------------------------------ the host

/** Asks this person's Schedule, in the session's own place. */
export async function askPlans(place: TaskPlace, session: string, asked: readonly PlanItem[]): Promise<PlanAnswer | null> {
  const input = { app: APP_ID, params: { session }, ...(asked.length ? { ids: asked.map((p) => p.event) } : {}) };
  return readPlans(await mini.call<unknown>(ORIGIN_EVENTS, input, { ...inPlace(place), timeoutMs: READ_MS }), session, asked);
}

/** Opens Schedule at the event, on the day it is on here. False when it could not. */
export function openPlan(place: TaskPlace, p: Plan): boolean {
  const d = new Date(p.start), two = (n: number) => String(n).padStart(2, "0");
  const day = `${String(d.getFullYear()).padStart(4, "0")}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  try { mini.ui.openView({ app: SCHEDULE_APP, view: "main", params: { eventId: p.event, day }, ...openedIn(place) }); return true; } catch { return false; }
}
