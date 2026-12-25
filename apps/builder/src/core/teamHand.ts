// Handing an app over (docs/design/builder-team-apps.md, "Handing an app over"): its maker says that someone else can carry on with it, a
// teammate takes it on and makes it from there as an app of their own, and the team finds theirs in the place of the first one.
//
// In the same room as the apps shown (teamApps.ts), under the same rule: every id ends with the account that wrote the entry, and one
// that Portal says someone else wrote is left out. So only its maker can offer an app, and nobody can take one on for another person.
import type { CollabEntry } from "@mini/types";
import { isTeamKey } from "./app/team";
import type { TeamApp } from "./teamApps";
import { TEAM_KEY } from "./teamBase";
import { isRecord, line, ownerOf, words } from "./teamText";

/** The most that the note to whoever carries on may say, in characters. */
export const MAX_HAND_NOTE = 600;
const OFFLINE = "You're offline. Carry on with it once you're connected, so that two people don't.";

export interface TeamHand {
  /** What the maker wants the next one to know. */
  note: string;
  at: number;
  /** The key under which the team shares this app's records, so that the next app opens the same ones (core/app/team.ts). */
  records?: string;
  /** Who carries on: the first one who took it. `app` once they show theirs. */
  next?: { by: string; mine: boolean; at: number; key: string; app?: TeamApp };
}
export interface TeamHands {
  /** Where an app stands that its maker hands over; undefined while they make it themselves. */
  hand(key: string): TeamHand | undefined;
  /** The app that this one carries on from, and who made that. */
  handedFrom(key: string): { key: string; by: string; mine: boolean } | undefined;
  /** Say that someone else can carry on with one's own app. */
  offerHand(key: string, note: string, records?: string): Promise<void>;
  /** Make it oneself after all. Not once a teammate who carries on shows theirs. */
  keepHand(key: string): Promise<void>;
  /** Carry on with a teammate's app, in this project of one's own. Fails when someone else was first. */
  takeHand(key: string, projectId: string): Promise<void>;
  /** Give it back: it waits for someone again. */
  leaveHand(key: string): Promise<void>;
}

export interface HandValue { v: 1; app: string; by: string; note?: string; records?: string }
/** `as` is the key that the next app has, or will have, among the apps shown. */
export interface TakeValue { v: 1; app: string; by: string; as: string }

function readHand(raw: unknown): HandValue | undefined {
  if (!isRecord(raw) || raw.v !== 1 || typeof raw.app !== "string" || !TEAM_KEY.test(raw.app)) return undefined;
  const note = words(raw.note, MAX_HAND_NOTE);
  return { v: 1, app: raw.app, by: line(raw.by, 60), ...(note ? { note } : {}), ...(isTeamKey(raw.records) ? { records: raw.records } : {}) };
}
function readTake(raw: unknown): TakeValue | undefined {
  if (!isRecord(raw) || raw.v !== 1 || typeof raw.app !== "string" || !TEAM_KEY.test(raw.app) || typeof raw.as !== "string" || !TEAM_KEY.test(raw.as)) return undefined;
  return { v: 1, app: raw.app, by: line(raw.by, 60), as: raw.as };
}
/** An entry about handing over, checked; undefined when it is not one. */
export const readHandEntry = (id: string, raw: unknown): HandValue | TakeValue | undefined => (id.startsWith("hand~") ? readHand(raw) : id.startsWith("take~") ? readTake(raw) : undefined);

interface Room { readonly status: string; entries(): CollabEntry<unknown>[]; get(id: string): CollabEntry<unknown> | undefined; batch(ops: { op: "del"; id: string }[]): Promise<unknown>; update(id: string, value: HandValue | TakeValue): Promise<unknown>; remove(id: string): Promise<unknown> }
interface Here { room: Room; me: string; called: string; keyOf(projectId: string): string; list(): TeamApp[]; run(work: () => Promise<unknown>): Promise<void> }

export function teamHands({ room, me, called, keyOf, list, run }: Here): TeamHands {
  const handId = (key: string) => `hand~${key}~${ownerOf(key)}`, takeId = (key: string) => `take~${key}~${me}`;
  const name = (id: string, by: string) => (id === me ? "You" : by || "A teammate");
  const offer = (key: string) => {
    const e = room.get(handId(key)), v = e && e.by === ownerOf(key) ? readHand(e.value) : undefined;
    return e && v?.app === key ? { e, v } : undefined;
  };
  /** Who took it on, first come first: an entry under its writer's name, for an app of their own, since it was last offered. Nobody takes
   *  on their own app. One that waits to be sent has this computer's time, which says nothing about before and after. */
  const takes = (key: string, since = 0) => room.entries().flatMap((e) => {
    const v = e.id === `take~${key}~${e.by}` && e.by !== ownerOf(key) ? readTake(e.value) : undefined;
    return v?.app === key && ownerOf(v.as) === e.by && (e.pending || e.at >= since) ? [{ e, v }] : [];
  }).sort((a, b) => a.e.at - b.e.at || a.e.id.localeCompare(b.e.id));
  const remove = async (id: string) => { if (room.get(id)) await run(() => room.remove(id)); };
  const hand = (key: string): TeamHand | undefined => {
    const o = offer(key), first = o && takes(key, o.e.at)[0], app = first && list().find((a) => a.key === first.v.as);
    return o && {
      note: o.v.note ?? "", at: o.e.at, ...(o.v.records ? { records: o.v.records } : {}),
      ...(first ? { next: { by: name(first.e.by, first.v.by), mine: first.e.by === me, at: first.e.at, key: first.v.as, ...(app ? { app } : {}) } } : {}),
    };
  };
  return {
    hand,
    handedFrom(key) {
      for (const e of room.entries()) {
        const v = e.id.startsWith("take~") ? readTake(e.value) : undefined;
        if (v?.as !== key || hand(v.app)?.next?.key !== key) continue;
        const maker = ownerOf(v.app);
        return { key: v.app, by: name(maker, offer(v.app)?.v.by ?? ""), mine: maker === me };
      }
      return undefined;
    },
    async offerHand(key, note, records) {
      if (ownerOf(key) !== me || !list().some((a) => a.key === key)) return;
      const said = words(note, MAX_HAND_NOTE);
      await run(() => room.update(handId(key), { v: 1, app: key, by: called, ...(said ? { note: said } : {}), ...(isTeamKey(records) ? { records } : {}) }));
    },
    async keepHand(key) {
      if (ownerOf(key) !== me || !room.get(handId(key))) return;
      const next = hand(key)?.next;
      if (next?.app) throw new Error(`${next.by} already shows theirs in its place.`);
      await run(() => room.batch([handId(key), ...takes(key).map((t) => t.e.id)].map((id) => ({ op: "del", id }))));
    },
    async takeHand(key, projectId) {
      const now = hand(key);
      if (!now) throw new Error("This app isn't looking for someone any more.");
      if (ownerOf(key) === me || (now.next && !now.next.mine)) throw new Error(now.next ? `${now.next.by} already carries on with this app.` : "This app is yours already.");
      if (room.status !== "live") throw new Error(OFFLINE);
      await run(() => room.update(takeId(key), { v: 1, app: key, by: called, as: keyOf(projectId) }));
      // The connection went at that moment: it only waits here, and somebody else can be first.
      if (room.get(takeId(key))?.pending) { await remove(takeId(key)); throw new Error(OFFLINE); }
      // Two people can press at the same moment: the one the team heard from first has it.
      // And its maker can have kept it at that moment.
      const first = hand(key)?.next;
      if (first?.mine) return;
      await remove(takeId(key));
      throw new Error(first ? `${first.by} was just before you, and carries on with this app.` : "Its maker kept it just now, so it isn't looking for someone any more.");
    },
    leaveHand: (key) => remove(takeId(key)),
  };
}

/** The apps for the list: one that a teammate carries on with gives its place to theirs, once that is there. */
export const withoutHanded = (apps: readonly TeamApp[], hands: Pick<TeamHands, "hand">): TeamApp[] => apps.filter((a) => !hands.hand(a.key)?.next?.app);
