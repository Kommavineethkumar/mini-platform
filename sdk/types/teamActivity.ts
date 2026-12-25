// What an entry of a team's "What changed" may say, as pure functions (docs/design/collaboration-framework.md, "What changed").
// The shell writes the room and shows the list (ui/shell/src/state/teamActivityLogic.ts); apps that show a workspace or project
// read it by the same rules.
//
// Any teammate's Mini can write the room, so each field is checked. Who did it and when are the Portal's own stamps on the entry:
// one that says another person than its stamp counts for nothing, so nobody can say what somebody else did.
import { CORE_APP, type CoreEntry } from "./coreRoom";
import { ID, actor, time, type Actor } from "./discussionIndex";
import { shortHash } from "./itemDiscussion";
import { parseDid, parseSharedItem, type SharedItem } from "./sharedItem";

/** The different things one entry says were done: the last ones. */
export const DID_KEPT = 2;

/** What Mini itself says was done, beside what apps say (`mini.shared.did`). */
export const DID_SHELF = "put it on the team shelf";
export const DID_ITS_DISCUSSION = "resolved its discussion";
export const DID_STOPPED = "stopped sharing it";
export const didHandOver = (to: string): string => parseDid(`handed it to ${to}`) ?? "handed it over";

/** What one person last did to one item. */
export interface ActivityEntry extends SharedItem {
  id: string;
  app: string;
  view?: string;
  by: Actor;
  /** When, by the Portal's clock. */
  at: number;
  /** In a few words each, oldest first; empty for a change nobody described. */
  did: readonly string[];
  /** The entry's place in the room: later changes have higher ones, on every computer. */
  seq: number;
}

/** One entry for an item and a person: the same in every window of theirs. */
export const activityId = (app: string, key: string, person: string): string => shortHash(`${app}\u0000${key}\u0000${person}`);

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * What stands in the room where a person took an item of theirs back (`mini.shared.gone`), under the item's `discussionEntryId`: every
 * line about it with a lower `seq` counts no more. It says neither which item nor what it was called.
 */
export const TAKEN_BACK = { v: 1, taken: true } as const;
export const isTakenBack = (value: unknown): boolean => isObj(value) && value.v === 1 && value.taken === true;

/** An entry as a teammate wrote it, or null when any part that matters is not usable. */
export function parseActivity(e: CoreEntry): ActivityEntry | null {
  const v = e.value;
  if (!isObj(v) || v.v !== 1 || typeof v.app !== "string" || !ID.test(v.app) || v.app === CORE_APP) return null;
  const item = parseSharedItem(v), by = actor(v.by, v.byName), at = time(e.at);
  if (!item || !by || at === null || by.id !== e.by || e.id !== activityId(v.app, item.key, by.id)) return null;
  const did = (Array.isArray(v.did) ? v.did.slice(-DID_KEPT) : []).map(parseDid).filter((d) => d !== undefined);
  return { id: e.id, app: v.app, key: item.key, title: item.title, by, at, did, seq: e.seq, ...(typeof v.view === "string" && ID.test(v.view) ? { view: v.view } : {}) };
}
