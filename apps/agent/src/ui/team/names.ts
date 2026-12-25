// The portal's list of who is in a team, asked for once for all that shows a teammate's name. See core/team/names.ts.
import type { CollabScope, Mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { type Names, namesIn } from "../../core/team/names";
import { ShareProblem } from "../../core/team/copy";
import type { Row } from "../../core/team/shared";
import { type Mate, matesIn } from "../../core/team/wants";
import { teamName } from "./rooms";

const FRESH_MS = 10 * 60_000, AGAIN_MS = 60_000;
const bareId = (id: string) => id.slice(id.lastIndexOf("/") + 1);
const held = new WeakMap<Mini, Map<string, { at: number; names: Promise<Names | undefined> }>>();

/** The portal's own answer: the people of the project, or else of the workspace. */
export const membersOf = (mini: Mini, scope: CollabScope): Promise<unknown> => scope.account
  ? mini.portal.request<unknown>(scope.account, "GET", `${scope.projectId ? `/projects/${encodeURIComponent(bareId(scope.projectId))}` : `/workspaces/${encodeURIComponent(bareId(scope.workspaceId))}`}/members`).catch(() => undefined)
  : Promise.resolve(undefined);

/** Who can be asked or told, as the team is now. */
export async function matesFor(mini: Mini, scope: CollabScope): Promise<readonly Mate[]> {
  const people = scope.self?.id ? matesIn(await membersOf(mini, scope), scope.self.id) : null;
  if (!people) throw new ShareProblem(`Mini couldn't get the names of the people in ${teamName(scope)}. Try again.`);
  return people;
}

/** Kept a while, and asked again sooner when there was no answer. */
export function namesFor(mini: Mini, scope: CollabScope, now = Date.now()): Promise<Names | undefined> {
  const all = held.get(mini) ?? new Map<string, { at: number; names: Promise<Names | undefined> }>(), was = all.get(scope.key);
  held.set(mini, all);
  if (was && now - was.at < FRESH_MS) return was.names;
  const mine = { at: now, names: Promise.resolve().then(() => membersOf(mini, scope)).then(namesIn, () => undefined) };
  all.set(scope.key, mine);
  void mine.names.then((names) => { if (!names) mine.at = Math.min(mine.at, now - FRESH_MS + AGAIN_MS); });
  return mine.names;
}

/** The names for what `rows` say, asked for once there are any. Undefined until they came, and where they can't be had. */
export function useNames(mini: Mini, scope: CollabScope | undefined, rows: readonly Row[]): Names | undefined {
  const [names, setNames] = useState<{ of: string; are: Names | undefined }>(), some = rows.length > 0;
  useEffect(() => {
    if (!scope || !some) return;
    let live = true;
    void namesFor(mini, scope).then((are) => { if (live) setNames({ of: scope.key, are }); });
    return () => { live = false; };
  }, [mini, scope?.key, some]);
  return names && names.of === scope?.key ? names.are : undefined;
}
