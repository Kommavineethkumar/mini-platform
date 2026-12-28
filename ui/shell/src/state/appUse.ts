// Whether people use an app that was made with the Builder (docs/design/builder-team-apps.md, "Whether it is used"): once a day, when one
// is open in a team's place, this window tells the Portal so, and the Portal keeps numbers and no names. Somebody who does not show
// teammates what they have open (state/peopleHere.ts) is not counted, and nothing is sent before that choice is known.
import { effect } from "@preact/signals";
import { HostError, api } from "../api/client";
import { sharedFromBuilder } from "./builderHook";
import { activeTeamScope } from "./itemDiscussions";
import { showOpen } from "./peopleHere";
import { appById, connection, layout } from "./store";

const KEY = "mini.appUse.v1";
/** The Portal counts by its own day, which is UTC. */
const today = (): string => new Date().toISOString().slice(0, 10);
let sent: { day: string; done: string[] } | null = null;
function read(): { day: string; done: string[] } {
  const day = today();
  if (!sent) try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (v && typeof v === "object" && "day" in v && "done" in v && typeof v.day === "string" && Array.isArray(v.done)) sent = { day: v.day, done: v.done.filter((x): x is string => typeof x === "string") };
  } catch { /* no storage: it is counted once by the Portal all the same */ }
  if (sent?.day !== day) sent = { day, done: [] };
  return sent;
}
const keep = (): void => { try { localStorage.setItem(KEY, JSON.stringify(sent)); } catch { /* no storage */ } };
const under = new Set<string>();

/** Tell of the apps that are open now. Each goes once a day; one that the Portal did not take for want of a connection goes again. */
export function countOpen(): void {
  const account = activeTeamScope.peek()?.account;
  if (!account || showOpen.peek() !== true || connection.peek() !== "online" || document.visibilityState === "hidden") return;
  for (const id of new Set(layout.peek().items.map((i) => i.appId))) {
    const app = appById.peek().get(id), key = `${account} ${id}`;
    if (!app?.enabled || !sharedFromBuilder(app) || read().done.includes(key) || under.has(key)) continue;
    under.add(key);
    const took = () => { read().done.push(key); keep(); };
    // Not shared there, or a Portal that does not count: there is nothing to tell it today.
    void api.portal(account, "POST", `packages/${encodeURIComponent(id)}/use`).then(took, (e: unknown) => { if (e instanceof HostError && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429) took(); }).finally(() => under.delete(key));
  }
}
let wired = false;
export function wireAppUse(): void {
  if (wired) return;
  wired = true;
  effect(() => { void [layout.value, activeTeamScope.value, showOpen.value, connection.value, appById.value]; countOpen(); });
  // A window that stays open over midnight, or comes back into view.
  setInterval(countOpen, 30 * 60_000);
  document.addEventListener("visibilitychange", countOpen);
}
export function resetAppUseForTests(): void { sent = null; under.clear(); }

// ------------------------------------------------------------------ what whoever made it reads

/** A week of use: how many people, or 1 or 2 of them, which is all that is said then. */
export interface Week { from: number; people: number; few: boolean }
export interface AppUse { /** This week so far, up to yesterday. Null on its first day. */ now: Week | null; /** Whole weeks, the newest first. */ weeks: Week[] }
/** How many weeks the picture shows. */
export const WEEKS = 8;
function weekOf(v: unknown): Week | null {
  if (!v || typeof v !== "object" || !("from" in v) || typeof v.from !== "number" || !Number.isFinite(v.from)) return null;
  const few = "few" in v && v.few === true, people = "people" in v && typeof v.people === "number" && v.people > 0 ? Math.floor(v.people) : 0;
  return { from: v.from, people, few };
}
/** Read the answer of the Portal, the newest week first. */
export function useOf(raw: unknown): AppUse {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}, weeks = (Array.isArray(r.weeks) ? r.weeks : []).map(weekOf).filter((w) => w !== null);
  return { now: weekOf(r.now), weeks: weeks.sort((a, b) => b.from - a.from).slice(0, WEEKS) };
}
/** Null: it is not shared through this Portal. "old": this Portal does not count. */
export async function readUse(account: string, appId: string): Promise<AppUse | null | "old"> {
  try { return useOf(await api.portal<unknown>(account, "GET", `packages/${encodeURIComponent(appId)}/use`)); } catch (e) {
    if (!(e instanceof HostError) || (e.status !== 404 && e.status !== 405)) throw e;
    const h = await api.portal<{ features?: unknown }>(account, "GET", "health").catch(() => null);
    return h && !(Array.isArray(h.features) && h.features.includes("app.use")) ? "old" : null;
  }
}
const people = (w: Week): string => (w.few ? "fewer than 3 people" : w.people ? `${w.people} people` : "nobody");
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
/** What the numbers say, in one or two sentences. */
export function useWords(u: AppUse): string {
  const [last, before] = u.weeks, now = u.now && (u.now.people || u.now.few) ? u.now : null;
  if (!last) return now ? `${cap(people(now))} opened it so far this week.` : "Nothing to count yet. Today's use shows here from tomorrow.";
  return `${cap(people(last))} opened it last week${before ? `, ${people(before)} the week before` : ""}.${now ? ` ${cap(people(now))} so far this week.` : ""}`;
}
