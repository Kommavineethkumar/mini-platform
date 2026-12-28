// Reads what a week brought in the apps that a team made in Builder (madeWeek.ts has the rules), with the access of the person who
// looks: the Portal gives the records it would give them in the app. Nothing of it is written down; it is kept a moment, so that Home
// and the dialog do not both ask.
import type { CollabScope } from "@mini/types";
import type { AppRecordKind } from "@mini/types/appRecords";
import { req } from "../api/client";
import { sharedHere, type Shared } from "./appRecords";
import { readCoreRoom, readTeamRoom, roomClosed, teamRoomPath } from "./coreRooms";
import { changesIn, isQuiet, madeMark, madeWeek, unclear, type MadeChange, type MadeWeek } from "./madeWeek";
import { PROJECT_APPS, workspaceOf } from "./projectApps";
import { placesOf, plainId } from "./projectAppsModel";
import { contexts } from "./store";
import { weekStart } from "./weekRecap";

/** One app and its week, for each kind of record it had something of. */
export interface MadePart { mark: string; app: string; appName: string; kinds: { kind: AppRecordKind; week: MadeWeek }[] }
export interface MadeRead { parts: MadePart[]; /** Some of it did not answer. */ missed: boolean }
export const NO_MADE: MadeRead = { parts: [], missed: false };

const LANES = 4, FRESH_MS = 20_000, /** Of 60 changes each: a very busy week goes by the last change to a record beyond this. */ PAGES = 10;

/** What the Portal keeps of the records in `ids`, back to when the week began. Null where it keeps none. */
async function historyOf(scope: CollabScope, app: string, room: string, ids: ReadonlySet<string>, from: number): Promise<MadeChange[] | null> {
  const out: MadeChange[] = [];
  let before: number | undefined;
  for (let i = 0; i < PAGES; i++) {
    const path = teamRoomPath(scope, app, room, "/past", before ? { before: String(before) } : {});
    if (!path) return null;
    let page: ReturnType<typeof changesIn>;
    try { page = changesIn(await req<unknown>("GET", path)); } catch (e) { if (roomClosed(e)) return null; throw e; }
    out.push(...page.changes.filter((c) => ids.has(c.id)));
    if (page.before === undefined || (page.changes.at(-1)?.at ?? 0) < from) break;
    before = page.before;
  }
  return out;
}

/** The apps the team put into a project (Library, "By project"); everybody in the workspace may read that. */
async function putInto(project: string, team: CollabScope): Promise<ReadonlySet<string>> {
  try { return placesOf((await readCoreRoom(team, PROJECT_APPS))?.entries ?? []).get(plainId(project)) ?? new Set(); } catch (e) { if (roomClosed(e)) return new Set(); throw e; }
}

async function look(at: CollabScope, week: string, only: ReadonlySet<string> | null): Promise<MadeRead> {
  // Made apps share with the whole workspace. A project offers those that were put into it, and somebody who is only in the project has none.
  const project = at.kind === "project" ? at.projectId : undefined, scope = project ? workspaceOf(contexts.peek(), at) : at, start = weekStart(week);
  if (scope?.kind !== "workspace" || !scope.capabilities.canRead || start === null || only?.size === 0) return NO_MADE;
  const [shared, inside] = await Promise.all([sharedHere({ scope, context: { workspace: scope.workspaceId, account: scope.account, org: scope.orgId } }), project && !only ? putInto(project, scope) : null]);
  if (!shared) return { parts: [], missed: true };
  // The place's id on the Portal: in front of it stands what this computer calls the account.
  const place = plainId(project ?? scope.workspaceId), markOf = (s: Shared) => madeMark(place, week, { app: s.kind.app, key: s.key });
  const queue = shared.filter((s) => !inside || inside.has(s.kind.app)).map((s, i) => ({ s, at: i, mark: markOf(s) })).filter((x) => !only || only.has(x.mark)), found: { s: Shared; at: number; mark: string; week: MadeWeek }[] = [];
  let missed = false;
  const lane = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { s, mark } = next, room = `${s.key}.t-${s.kind.table}`;
      try {
        const entries = await readTeamRoom(scope, s.kind.app, room), ids = unclear(s, entries, week);
        const w = madeWeek(s, entries, ids.size ? await historyOf(scope, s.kind.app, room, ids, start) : null, week, Date.now());
        if (!isQuiet(w)) found.push({ s, at: next.at, mark, week: w });
      } catch (e) { if (!roomClosed(e)) missed = true; }
    }
  };
  await Promise.all(Array.from({ length: LANES }, lane));
  const parts = new Map<string, MadePart>();
  for (const { s, mark, week: w } of found.sort((a, b) => a.at - b.at)) {
    const part = parts.get(mark) ?? { mark, app: s.kind.app, appName: s.kind.appName, kinds: [] };
    part.kinds.push({ kind: s.kind, week: w });
    parts.set(mark, part);
  }
  return { parts: [...parts.values()], missed };
}

const kept = new Map<string, { at: number; found: Promise<MadeRead>; got?: MadeRead }>();
const idOf = (scope: CollabScope, week: string, only: readonly string[] | null): string => JSON.stringify([scope.account, scope.self?.id, scope.key, week, only]);
/** A week of the team's apps in a workspace, or of those of a project. `only`: the marks of a recap; null for all of them, to choose from. Never throws. */
export function readMade(scope: CollabScope, week: string, only: readonly string[] | null): Promise<MadeRead> {
  const id = idOf(scope, week, only), have = kept.get(id), now = Date.now();
  if (have && now - have.at < FRESH_MS) return have.found;
  for (const [k, v] of kept) if (now - v.at >= FRESH_MS) kept.delete(k);
  const it: { at: number; found: Promise<MadeRead>; got?: MadeRead } = { at: now, found: look(scope, week, only && new Set(only)).catch(() => ({ parts: [], missed: true })) };
  kept.set(id, it);
  void it.found.then((got) => { if (got.missed) { if (kept.get(id) === it) kept.delete(id); } else it.got = got; });
  return it.found;
}
/** The same, when it was read a moment ago. */
export const madeNow = (scope: CollabScope, week: string, only: readonly string[] | null): MadeRead | null => { const have = kept.get(idOf(scope, week, only)); return have && Date.now() - have.at < FRESH_MS ? (have.got ?? null) : null; };

/** For tests. */
export const resetMadeForTests = (): void => kept.clear();
