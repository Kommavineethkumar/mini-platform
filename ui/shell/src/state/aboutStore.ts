// What people of the workspace in front wrote about themselves (aboutPeople.ts has the rules): reading it, writing one's own, and the
// dialog "Meet your team". It is the workspace's, also from a project in it, so nobody writes it twice.
//
// It is read when something needs it: the command bar opens, somebody is welcomed or has joined, or the dialog is up. Then it is kept live.
import { computed, effect, signal, untracked } from "@preact/signals";
import type { CollabScope, MiniEvent } from "@mini/types";
import { aboutId, aboutValue, cleanSaid, parseAbout, saysNothing, type About, type Said } from "./aboutPeople";
import { readCoreRoom, writeCoreRoom } from "./coreRooms";
import { NotKept, whyNotKept, type Kept } from "./firstStepsStore";
import { eventIn } from "./itemDiscussions";
import { CORE } from "./layout";
import type { Member } from "./newHere";
import { PREVIEW } from "./packPreview";
import { randomWord } from "./starterValues";
import { connection, eventTaps, paletteOpen, toast } from "./store";
import { statusScope } from "./teamStatus";
import { askable } from "./whoToAskStore";

const session = `about-${randomWord(12)}`;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The workspace whose people these are. */
export const teamScope = statusScope;

// ------------------------------------------------------------------ reading

const placeOf = (scope: CollabScope | null): string | null => (scope?.self && scope.account ? JSON.stringify([scope.account, scope.self.id, scope.key]) : null);
const read = signal<{ place: string; all: About[]; people: Member[]; /** What stands in this person's place and is no words of theirs: over which their own goes. */ over: number;
  /** What is written in their place, whole: the Portal keeps the hours and the time zone of their profile there too. */ mine: Record<string, unknown> | null } | null>(null);
const here = computed(() => { const r = read.value; return r && r.place === placeOf(teamScope.value) ? r : null; });
/** What is written, by those who are still in the workspace. Null until it was read. */
export const abouts = computed<About[] | null>(() => here.value?.all ?? null);
/** Everybody in the workspace. Null until they were read. */
export const crew = computed<Member[] | null>(() => here.value?.people ?? null);
export const aboutOf = (id: string): About | undefined => abouts.value?.find((a) => a.who === id);
export const aboutFailed = signal(false);
/** The person wrote nothing here yet, and may. False while nobody can tell. */
export const notSaidYet = computed(() => { const s = teamScope.value, all = abouts.value; return !!s?.self && s.capabilities.canWrite && !!all && !all.some((a) => a.who === s.self?.id); });

let askedAt = 0, turn = 0;
const AGAIN_MS = 10 * 60_000;
export async function lookAbout(again = false): Promise<void> {
  const scope = teamScope.peek(), place = placeOf(scope);
  if (!scope || !place || connection.peek() !== "online" || (!again && read.peek()?.place === place && Date.now() - askedAt < AGAIN_MS)) return;
  const mine = ++turn;
  try {
    const [doc, who] = await Promise.all([readCoreRoom(scope, "about"), askable(scope)]);
    if (mine !== turn) return;
    const known = new Map(who.people.map((p) => [p.userId, p.name.trim()]));
    // Somebody who left is not shown any more. Where the list of people did not come through, nobody is taken for gone.
    const all = (doc?.entries ?? []).flatMap((e) => parseAbout(e) ?? []).filter((a) => !who.whole || known.has(a.who)).map((a) => ({ ...a, name: known.get(a.who) || a.name }));
    const mineNow = doc?.entries.find((e) => e.id === aboutId(scope.self?.id ?? "")), own = mineNow?.by === scope.self?.id;
    read.value = { place, all, people: who.people, over: mineNow && (!own || !parseAbout(mineNow)) ? mineNow.seq : 0, mine: own && isObj(mineNow?.value) ? mineNow.value : null }; askedAt = Date.now(); aboutFailed.value = false;
  } catch { if (mine === turn) aboutFailed.value = true; }
}
function onEvent(ev: MiniEvent): void {
  const scope = teamScope.peek();
  if (scope && read.peek()?.place === placeOf(scope) && ev.type === "portal.collab.ops" && isObj(ev.target) && ev.target.id === `${CORE}/about` && eventIn(ev, scope)) void lookAbout(true);
}
let stops: (() => void)[] | null = null;
/** Once per window. Nothing is read until something needs it. */
export function wireAbout(): void {
  if (stops || PREVIEW) return;
  eventTaps.add(onEvent);
  stops = [() => eventTaps.delete(onEvent), effect(() => { if (paletteOpen.value) untracked(() => void lookAbout()); })];
}

// ------------------------------------------------------------------ one's own

/** What the person wrote last, in any workspace, so that the next one starts from it. Kept on this computer, for each person. */
const LAST_KEY = "mini.about.mine.v1";
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
const whoIs = (scope: CollabScope): string => JSON.stringify([scope.account, scope.self?.id]);
function lastBook(): Record<string, unknown> { try { const v: unknown = JSON.parse(ls?.getItem(LAST_KEY) ?? "{}"); return isObj(v) ? v : {}; } catch { return {}; } }
export function lastSaid(scope: CollabScope): { at: string; said: Said } | null {
  const l = lastBook()[whoIs(scope)];
  return isObj(l) && typeof l.at === "string" && !saysNothing(cleanSaid(l.said)) ? { at: l.at, said: cleanSaid(l.said) } : null;
}
function noteLast(scope: CollabScope, said: Said | null): void {
  const { [whoIs(scope)]: _was, ...rest } = lastBook();
  try { ls?.setItem(LAST_KEY, JSON.stringify(said ? { ...rest, [whoIs(scope)]: { at: scope.label.workspace, said: cleanSaid(said) } } : rest)); } catch { /* the next workspace starts from nothing */ }
}

/** Hours and the time zone that came from the person's profile stay the profile's when they write here: the Portal shows them there, and
 *  tells no guest. Hours taken away leave the time zone. */
export function withProfile(value: Record<string, unknown>, was: Record<string, unknown> | null | undefined): Record<string, unknown> {
  if (was?.hoursFrom !== "profile") return value;
  const zone = isObj(was.hours) ? was.hours.zone : was.zone;
  return isObj(value.hours) ? { ...value, hoursFrom: "profile" } : typeof zone === "string" ? { ...value, zone, hoursFrom: "profile" } : value;
}

/** Keep what the person says of themselves; nothing at all takes it away. `was`: what it was written from. Throws `NotKept` with the reason. */
export async function keepAbout(scope: CollabScope, said: Said, was: About | null): Promise<Kept> {
  const me = scope.self, empty = saysNothing(said);
  try {
    if (!me || teamScope.peek()?.key !== scope.key) throw new NotKept("Another workspace is in front now. Close this and open it again there.");
    const id = aboutId(me.id), ifSeq = was?.seq ?? here.peek()?.over ?? 0;
    const mine = (await writeCoreRoom(scope, "about", session, [empty ? { op: "del", id, ifSeq } : { op: "set", id, value: withProfile(aboutValue(said, me.name || "A teammate"), here.peek()?.mine), ifSeq }]))?.applied[0];
    await lookAbout(true);
    if (!mine) throw new NotKept("You changed this somewhere else while it was open here. Save again to put this in its place.");
    noteLast(scope, empty ? null : said);
    // Taken away, it counts as not there: Portal puts it back over 0.
    return { seq: empty ? 0 : mine.seq, was: was?.value ?? null };
  } catch (e) { throw whyNotKept(e, scope); }
}
/** Put it back as it was, unless it was changed since. */
export async function undoAbout(scope: CollabScope, kept: Kept): Promise<void> {
  const id = aboutId(scope.self?.id ?? "");
  try {
    const r = await writeCoreRoom(scope, "about", session, [kept.was ? { op: "set", id, value: kept.was, ifSeq: kept.seq } : { op: "del", id, ifSeq: kept.seq }]);
    if (r?.applied.length) noteLast(scope, kept.was ? cleanSaid(kept.was) : null);
    toast(r?.applied.length ? "What you say about yourself is as it was" : "You have changed it since, so it stays as it is");
    void lookAbout(true);
  } catch (e) { toast(whyNotKept(e, scope).message, { icon: "warn" }); }
}

// ------------------------------------------------------------------ the dialog

/** Whose team the dialog shows; null when it is closed. `who`: the teammate it opens at. `write`: it opens at one's own words. */
export const teamSheet = signal<{ scope: CollabScope; who?: string; write?: boolean } | null>(null);
export function openTeam(at: { who?: string; write?: boolean } = {}, scope = teamScope.peek()): void { if (scope?.self) { teamSheet.value = { scope, ...at }; void lookAbout(true); } }
export const closeTeam = (): void => { teamSheet.value = null; };

/** For tests: forget everything this window holds. */
export function resetAboutForTests(): void { for (const s of stops ?? []) s(); stops = null; read.value = null; teamSheet.value = null; aboutFailed.value = false; askedAt = 0; turn++; }
