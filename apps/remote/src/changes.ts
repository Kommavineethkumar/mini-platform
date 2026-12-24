// "What your team did" on the paired phone (docs/design/collaboration-framework.md, "What changed"): what teammates did to the things
// of the workspace or project in front, what is new since the person last looked, and one press to have a thing open on the computer.
// The pure part that the phone (ui/Changes.tsx) and the computer's shell (ui/shell/src/state/phoneChanges.ts) share.
//
// The computer publishes it in its Remote state as one more status item (`CHANGES_STATUS`), so it reaches paired phones and nothing
// else. The phone sends back `focus_app {appId: "core", viewId: "changes", openIfClosed: false, params}`: the host marks it as from a
// paired phone and refuses it from one that may only read. A press names a thing the phone was shown, never one of its own.
import { plain } from "./runcard";

export const CHANGES_STATUS = "core.changes";
export const CHANGES_VIEW = "changes";
export const CHANGES_MAX = 20;
/** People named under one thing; the rest are counted. */
export const WHO_MAX = 3;

export interface Change {
  /** Made up on the computer: nothing of the thing's key is in it. */
  id: string;
  title: string;
  /** Its app, by name. */
  app: string;
  /** Newest first: a teammate, and the words that go on from their name. */
  who: { name: string; did: string }[];
  /** How many more did something to it. */
  more?: number;
  at: number;
  /** Since the person last looked, here or on the computer. */
  fresh?: true;
  /** Why it does not open on the computer. */
  off?: string;
}
export interface ChangesLast { cmd: string; ok: boolean; say: string }
export interface ChangesDigest {
  v: 1;
  /** Made up on the computer for the place in front, so a press meant for one team never reaches another. */
  place: string;
  where: string;
  /** What is new first. */
  items: Change[];
  /** How many more there are on the computer. */
  more: number;
  /** Up to where the list goes, for "seen". */
  head: number;
  /** The computer cannot reach the team now: there may be newer ones. */
  old?: true;
  last: ChangesLast | null;
}
export type ChangesPress = { press: "open"; id: string } | { press: "seen"; head: number };
export type ChangesWire = { changes: 1; place: string; /** This press's own id, so a retried or doubled command acts once. */ cmd: string } & ChangesPress;

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const ID = /^[A-Za-z0-9_-]{1,40}$/;
const id = (v: unknown): v is string => typeof v === "string" && ID.test(v);
const count = (v: unknown): number => (typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : 0);

export const changesCommand = (params: ChangesWire) => ({ op: "focus_app" as const, appId: "core", viewId: CHANGES_VIEW, openIfClosed: false, target: "host" as const, params });

/** A press read back on the computer. Only this shape; anything else is ignored. */
export function parseChangesWire(raw: unknown): ChangesWire | null {
  if (!isObj(raw) || raw.changes !== 1 || !id(raw.place) || !id(raw.cmd)) return null;
  const base = { changes: 1 as const, place: raw.place, cmd: raw.cmd };
  if (raw.press === "open") return id(raw.id) ? { ...base, press: "open", id: raw.id } : null;
  return raw.press === "seen" && count(raw.head) ? { ...base, press: "seen", head: count(raw.head) } : null;
}

export const changesItem = (d: ChangesDigest) => ({ appId: CHANGES_STATUS, appName: "What your team did", icon: "history", changes: d });

/** Read back defensively (it crossed the host and the relay). Null when it is not one. */
export function parseChangesDigest(raw: unknown): ChangesDigest | null {
  if (!isObj(raw) || raw.v !== 1 || !id(raw.place)) return null;
  const items = (Array.isArray(raw.items) ? raw.items : []).slice(0, CHANGES_MAX).flatMap((i): Change[] => {
    if (!isObj(i) || !id(i.id)) return [];
    const title = plain(i.title, 200), off = plain(i.off, 120), more = count(i.more);
    const who = (Array.isArray(i.who) ? i.who : []).slice(0, WHO_MAX).flatMap((w) => {
      const name = isObj(w) ? plain(w.name, 80) : "", did = isObj(w) ? plain(w.did, 200) : "";
      return name && did ? [{ name, did }] : [];
    });
    return title && who.length ? [{ id: i.id, title, app: plain(i.app, 60), who, at: count(i.at), ...(more ? { more } : {}), ...(i.fresh === true ? { fresh: true as const } : {}), ...(off ? { off } : {}) }] : [];
  });
  const l = raw.last, last = isObj(l) && id(l.cmd) ? { cmd: l.cmd, ok: l.ok === true, say: plain(l.say, 240) } : null;
  return { v: 1, place: raw.place, where: plain(raw.where, 80), items, more: count(raw.more), head: count(raw.head), ...(raw.old === true ? { old: true as const } : {}), last };
}

/** "Launch plan and 2 more are new", for the row at rest. */
export function newSays(d: ChangesDigest): string {
  const fresh = d.items.filter((i) => i.fresh), [first] = fresh;
  if (!first) return "Nothing new since you looked";
  // With a full list of new things there may be more behind it.
  return fresh.length === 1 ? `${first.title} is new` : `${first.title} and ${d.more && fresh.length === d.items.length ? "at least " : ""}${fresh.length - 1} ${fresh.length === 2 ? "other" : "others"} are new`;
}

/** Split the computer's status items into this and the rest. */
export function takeChangesDigest<T>(items: readonly T[]): { digest: ChangesDigest | null; rest: T[] } {
  let digest: ChangesDigest | null = null;
  const rest: T[] = [];
  for (const it of items) {
    if (isObj(it) && it.appId === CHANGES_STATUS) { digest ??= parseChangesDigest(it.changes); continue; }
    rest.push(it);
  }
  return { digest, rest };
}
