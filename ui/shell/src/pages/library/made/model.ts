// The apps people in a workspace or project made: the ones ready to use (shared there, so they are in the catalogue) and the ones still in the
// making (shown to the team from Builder, apps/builder/src/core/teamApps.ts). Pure, unit tested.
// A draft's card was written by a teammate's app: every field is checked, and one that is not under its writer's own name is left out.
import type { CollabScope } from "@mini/types";
import type { CoreEntry } from "../../../state/coreRooms";
import { memberOf, type Around, type Member } from "../collections/members";
import { isShared, isSharedByMe, type RichEntry } from "../logic";
import type { WithSaved } from "../savedCatalog";

export type Entry = WithSaved<RichEntry>;

/** An app shared in the workspace or project on screen. */
export interface MadeApp {
  id: string;
  name: string;
  about: string;
  /** Who shares it, by name; empty when the Portal gave none. */
  by: string;
  mine: boolean;
  /** The version offered now. */
  version: string;
  entry: Entry;
  /** How it stands on this Mini: here, with an update, to add, or not to be had and why. */
  member: Member;
  /** It was retired here: nothing new comes, and it is offered only for the records in it. */
  retired?: boolean;
}

/** An app someone shows to the team while it is being made. */
export interface MadeDraft {
  /** Its entry in the room, which is what Builder opens it by. */
  key: string;
  name: string;
  about: string;
  by: string;
  mine: boolean;
  /** When this version was shown. */
  at: number;
  number: number;
  /** What its maker asks the team. */
  question: string;
  /** Its icon as it came, checked by whoever draws it (faces.ts). */
  mark?: unknown;
}

/** The apps shared here, by name. The catalogue is already the one of the workspace on screen; another account's are not this team's. */
export function madeHere(around: Around, scope: Pick<CollabScope, "account">, tree: Parameters<typeof isSharedByMe>[1]): MadeApp[] {
  const seen = new Set<string>(), out: MadeApp[] = [];
  for (const e of around.entries) {
    if (!isShared(e) || e.source !== `portal:${scope.account}` || seen.has(e.packageId)) continue;
    seen.add(e.packageId);
    out.push({ id: e.packageId, name: e.name, about: e.summary || e.description || "", by: e.publisher, mine: isSharedByMe(e, tree), version: e.version, entry: e, member: memberOf(e.packageId, around) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** An app that was retired here, as its page shows it: nothing new comes, and what they have of it still opens. */
export const madeRetired = (e: Entry, around: Around, tree: Parameters<typeof isSharedByMe>[1]): MadeApp =>
  ({ id: e.packageId, name: e.name, about: e.description || "", by: e.publisher, mine: isSharedByMe(e, tree), version: e.version, entry: e, member: memberOf(e.packageId, { ...around, entries: [e] }), retired: true });

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** Someone's words on one line, with nothing in them that a screen cannot show, never ending in half a character. */
const line = (v: unknown, most: number): string => (typeof v === "string" ? Array.from(v.replace(/[\p{Cc}\u2028\u2029\s]+/gu, " ").trim()).slice(0, most).join("").trimEnd() : "");
const KEY = /^app~[A-Za-z0-9_-]{1,80}~[A-Za-z0-9_-]{1,80}$/;
/** The most that are read: a room is written by others. */
const MOST = 200;

/** The drafts in the entries of Builder's room, newest first. A version someone suggests for another's app stays in Builder, with that app. */
export function madeDrafts(entries: readonly CoreEntry[], me: string | undefined): MadeDraft[] {
  const out: MadeDraft[] = [];
  for (const e of entries) {
    if (out.length === MOST) break;
    if (!KEY.test(e.id) || !e.by || e.id.slice(e.id.lastIndexOf("~") + 1) !== e.by) continue;
    const v: unknown = e.value;
    if (!isObj(v) || v.v !== 1 || v.of !== undefined) continue;
    const number = typeof v.number === "number" && Number.isSafeInteger(v.number) && v.number > 0 ? v.number : 1;
    out.push({ key: e.id, name: line(v.name, 80) || "Untitled app", about: line(v.about, 200), by: line(v.by, 60) || "A teammate", mine: e.by === me, at: e.at ?? 0, number, question: line(v.question, 160), ...(v.mark === undefined ? {} : { mark: v.mark }) });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** Whether every word of `query` is in the app's name, what it is for, who made it or the projects it is in. */
export function matchesMade(a: Pick<MadeApp, "name" | "about" | "by">, query: string, projects: readonly string[] = []): boolean {
  const text = [a.name, a.about, a.by, ...projects].join(" ").toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => text.includes(w));
}
