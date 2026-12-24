// "Check-in" on the paired phone (docs/design/collaboration-framework.md, "Who is here"): a check-in for the project in front, started
// from the person's own tasks. The pure part that the phone (ui/CheckinCard.tsx) and the computer's shell
// (ui/shell/src/state/phoneCheckin.ts) share.
//
// The computer publishes it in its Remote state as one more status item (`CHECKIN_STATUS`), so it reaches paired phones and nothing
// else. The phone sends back `focus_app {appId: "core", viewId: "checkin", openIfClosed: false, params}`: the host marks it as from a
// paired phone and refuses it from one that may only read. The Check-ins app on the computer writes the draft and posts.
import { plain, written } from "./runcard";

export const CHECKIN_STATUS = "core.checkin";
export const CHECKIN_VIEW = "checkin";
export const CHECKIN_TEXT_MAX = 2000;

export const HEALTHS = [{ value: "on_track", label: "On track" }, { value: "at_risk", label: "At risk" }, { value: "off_track", label: "Off track" }] as const;
export type Health = (typeof HEALTHS)[number]["value"];
export const PARTS = ["done", "next", "blockers"] as const;
export type Words = Record<(typeof PARTS)[number], string>;

export interface CheckinDraft extends Words {
  health: Health;
  /** What it went by, like "Since your last check-in: 2 finished". */
  from: string;
}
export interface CheckinLast { cmd: string; ok: boolean; say: string }
export interface CheckinDigest {
  v: 1;
  /** Made up on the computer for the project in front, so a check-in meant for one project never reaches another. */
  place: string;
  /** The project, by name. */
  where: string;
  /** From the person's tasks, once the phone asked for it. */
  draft: CheckinDraft | null;
  last: CheckinLast | null;
}
export type CheckinPress = { press: "draft" } | ({ press: "post"; health: Health } & Words);
export type CheckinWire = { checkin: 1; place: string; /** This press's own id, so a retried or doubled command acts once. */ cmd: string } & CheckinPress;

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const ID = /^[A-Za-z0-9_-]{1,40}$/;
const id = (v: unknown): v is string => typeof v === "string" && ID.test(v);
const health = (v: unknown): v is Health => HEALTHS.some((h) => h.value === v);
const wordsOf = (v: Record<string, unknown>): Words => ({ done: written(v.done, CHECKIN_TEXT_MAX), next: written(v.next, CHECKIN_TEXT_MAX), blockers: written(v.blockers, CHECKIN_TEXT_MAX) });
export const saysNothing = (w: Words): boolean => PARTS.every((p) => !w[p].trim());

export const checkinCommand = (params: CheckinWire) => ({ op: "focus_app" as const, appId: "core", viewId: CHECKIN_VIEW, openIfClosed: false, target: "host" as const, params });

/** A press read back on the computer. Only this shape; anything else is ignored. */
export function parseCheckinWire(raw: unknown): CheckinWire | null {
  if (!isObj(raw) || raw.checkin !== 1 || !id(raw.place) || !id(raw.cmd)) return null;
  const base = { checkin: 1 as const, place: raw.place, cmd: raw.cmd };
  if (raw.press === "draft") return { ...base, press: "draft" };
  const words = wordsOf(raw);
  return raw.press === "post" && health(raw.health) && !saysNothing(words) ? { ...base, press: "post", health: raw.health, ...words } : null;
}

/** A draft as the Check-ins app gives it (`checkin.draft.v1`) or as it crossed the host and the relay. */
export function readDraft(raw: unknown): CheckinDraft | null {
  if (!isObj(raw)) return null;
  const h = raw.health ?? raw.suggestedHealth;
  return { ...wordsOf(raw), health: health(h) ? h : "on_track", from: plain(raw.from, 200) };
}

export const checkinItem = (d: CheckinDigest) => ({ appId: CHECKIN_STATUS, appName: "Check-in", icon: "check", checkin: d });

/** Read back defensively (it crossed the host and the relay). Null when it is not one. */
export function parseCheckinDigest(raw: unknown): CheckinDigest | null {
  if (!isObj(raw) || raw.v !== 1 || !id(raw.place)) return null;
  const l = raw.last, last = isObj(l) && id(l.cmd) ? { cmd: l.cmd, ok: l.ok === true, say: plain(l.say, 200) } : null;
  return { v: 1, place: raw.place, where: plain(raw.where, 80), draft: readDraft(raw.draft), last };
}

/** Split the computer's status items into this and the rest. */
export function takeCheckinDigest<T>(items: readonly T[]): { digest: CheckinDigest | null; rest: T[] } {
  let digest: CheckinDigest | null = null;
  const rest: T[] = [];
  for (const it of items) {
    if (isObj(it) && it.appId === CHECKIN_STATUS) { digest ??= parseCheckinDigest(it.checkin); continue; }
    rest.push(it);
  }
  return { digest, rest };
}
