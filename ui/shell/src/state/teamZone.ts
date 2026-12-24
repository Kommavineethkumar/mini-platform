// Teammates' own time of day (docs/design/collaboration-framework.md, "Their time of day"): this computer's time zone goes beside the
// person's status in the workspace in front, and theirs are read with it (teamStatus.ts has the room). The rules are teamZoneLogic.ts.
//
// It follows "Show teammates what I have open": off, or not read yet, nothing is written, and turning it off takes back what this
// computer wrote anywhere. Nothing is written for somebody alone either. It is written when it is another than the one that stands
// there, and never because it changed there: two computers of one person in two places do not take turns.
import { computed, effect, signal, untracked } from "@preact/signals";
import type { CollabScope } from "@mini/types";
import { knownZone, zoneEntryId, zoneValue } from "@mini/types/teamZone";
import { HostError } from "../api/client";
import { aboutOf } from "./aboutStore";
import { scopeFor } from "./collabScope";
import { writeCoreRoom } from "./coreRooms";
import { PREVIEW } from "./packPreview";
import { showOpen } from "./peopleHere";
import { selfWindowId } from "./runtimeBus";
import { connection, contexts } from "./store";
import { reachable } from "./teamShelf";
import { company } from "./teamSize";
import { heardZone, sameStatusPlace, statusClock, statusRoomKey, statusScope, statusZones } from "./teamStatus";
import { oddSays, thereNow, type There } from "./teamZoneLogic";

// ---------------------------------------------------------------- reading

/** By person, only where the time differs from here. Worked out once for each tick of the status clock, which stands still while the window is hidden. */
const times = computed<ReadonlyMap<string, There>>(() => {
  const now = statusClock.value, me = statusScope.value?.self?.id;
  return new Map([...statusZones.value.values()].flatMap((z) => { const there = z.who === me ? null : thereNow(z.zone, now, undefined, aboutOf(z.who)?.hours); return there ? [[z.who, there] as const] : []; }));
});
/** What time it is for a teammate of the workspace in front; undefined when it is about the same as here, or not known. */
export const theirTime = (userId: string): There | undefined => times.value.get(userId);
/** "It is 23:40 for Priya.", for a choice about people in `scope`; "" when it is an ordinary hour for all of them, or another workspace's. */
export const oddHourHint = (scope: CollabScope | undefined, people: readonly { id: string; name: string }[]): string =>
  (sameStatusPlace(scope) ? oddSays(people.map((p) => ({ name: p.name, there: theirTime(p.id) }))) : "");

// ---------------------------------------------------------------- where this computer wrote it

const TOLD_KEY = "mini.zone.told.v1";
const TOLD_MAX = 100;
type Place = [account: string, org: string, workspace: string];
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
const same = (a: Place, b: Place) => a.every((x, i) => x === b[i]);
const placeOf = (s: CollabScope): Place => [s.account ?? "", s.orgId ?? "", s.workspaceId];

function told(): Place[] {
  try {
    const v: unknown = JSON.parse(ls?.getItem(TOLD_KEY) ?? "[]");
    return (Array.isArray(v) ? v : []).filter((p): p is Place => Array.isArray(p) && p.length === 3 && p.every((x) => typeof x === "string"));
  } catch { return []; }
}
function keepTold(places: Place[]): void {
  try { if (places.length) ls?.setItem(TOLD_KEY, JSON.stringify(places.slice(-TOLD_MAX))); else ls?.removeItem(TOLD_KEY); } catch { /* only the place in front is taken back */ }
}
const scopeOf = ([account, org, workspace]: Place): CollabScope | null => { const tree = contexts.peek(); return tree ? scopeFor({ ...tree, active: { account, org, workspace } }, "team") : null; };

// ---------------------------------------------------------------- writing

const session = `zone-${selfWindowId()}`.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 100);
const shown = signal(false);
/** This computer's zone. It is looked at again with the status clock: somebody may have landed. */
const myZone = computed(() => { void statusClock.value; return knownZone(new Intl.DateTimeFormat().resolvedOptions().timeZone); });
const refused = (e: unknown): boolean => e instanceof HostError && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429;

/** What is under way, or was refused: asking again would change nothing. */
let tried = new Set<string>();

async function write(scope: CollabScope, me: string, zone: string | null): Promise<void> {
  const key = JSON.stringify([scope.key, zone]), place = placeOf(scope), id = zoneEntryId(me);
  if (tried.has(key)) return;
  tried.add(key);
  // Noted before it is sent, so that a Mini closed in between still takes it back.
  if (zone) keepTold([...told().filter((p) => !same(p, place)), place]);
  try {
    const seq = (await writeCoreRoom(scope, "status", session, [zone ? { op: "set", id, value: zoneValue(zone) } : { op: "del", id }]))?.applied[0]?.seq;
    if (seq === undefined) return;
    heardZone(scope, id, zone ? { id, who: me, zone, seq } : null, seq);
    if (!zone) keepTold(told().filter((p) => !same(p, place)));
    tried.delete(key);
  } catch (e) {
    // Out of reach is tried again when the window is shown, or the Portal is back. Refused: there is nothing of theirs left to take away.
    if (!refused(e)) tried.delete(key); else if (!zone) keepTold(told().filter((p) => !same(p, place)));
  }
  // Turned off, or on again, while it was on its way.
  if (!!zone !== (showOpen.peek() === true)) settle();
}

/** Off: nobody is told any more, wherever this computer told it, and in the workspace in front also when another one of theirs did. */
function takeBack(): void {
  const front = statusScope.peek(), mine = front?.self && statusZones.peek().get(zoneEntryId(front.self.id));
  const all = told(), places = front && mine && !all.some((p) => same(p, placeOf(front))) ? [...all, placeOf(front)] : all;
  for (const p of places) {
    const scope = scopeOf(p), me = scope?.self?.id;
    if (scope && me && scope.kind === "workspace" && reachable(scope)) void write(scope, me, null);
  }
}

/** Write, take back, or leave as it is. */
function settle(): void {
  if (showOpen.peek() === false) { takeBack(); return; }
  const scope = statusScope.peek(), me = scope?.self?.id, zone = myZone.peek();
  if (!scope || !me || !zone || !showOpen.peek() || !company.peek() || !scope.capabilities.canWrite || !reachable(scope) || statusRoomKey.peek() !== scope.key) return;
  if (statusZones.peek().get(zoneEntryId(me))?.zone !== zone) void write(scope, me, zone);
}

let stops: (() => void)[] | null = null;
/** Once per window, with `wireStatus` and `wireAlone`. */
export function wireZone(): void {
  if (stops || PREVIEW || typeof document === "undefined") return;
  const seen = () => { shown.value = document.visibilityState !== "hidden"; };
  seen();
  document.addEventListener("visibilitychange", seen);
  stops = [
    () => document.removeEventListener("visibilitychange", seen),
    // What it depends on, and not the entries: those are only looked at.
    effect(() => {
      void [showOpen.value, statusScope.value, statusRoomKey.value, company.value, myZone.value, connection.value];
      if (shown.value) untracked(settle);
    }),
  ];
}

/** For tests: stop, and forget what was tried. */
export function resetZoneForTests(): void { for (const s of stops ?? []) s(); stops = null; tried = new Set(); }
