// What Mini offers to somebody who may look at a team's place but not change it (a viewer, or a guest of the organisation): not the
// actions that write to that place, which the Portal would only refuse once they are filled in. A manifest has no field that says
// so, so it is read from the action's id, as `backstage.ts` does. Everything a person keeps for themselves stays: a note, a to-do,
// a day of their own. So does everything in a workspace of their own. An app's personal copy changes what its views show and not
// where its actions write, so only what an app begins in its own view (`mayMake`) asks about it.
import { computed } from "@preact/signals";
import { sidebarCreateLabel } from "@mini/types";
import * as MINI from "@mini/types/appIds";
import { isForTheClock } from "./backstage";
import { resolveCollabScope, scopeFor } from "./collabScope";
import { shellAppActions } from "./nativeAppMenu";
import { contexts } from "./store";
import { bareId, type Me } from "@mini/briefs/answer";

/** The least an action has to say about itself. A launcher command names one by its id alone. */
type Named = { id: string };

/** Board's tasks are the place's own (crates/mini-portal/src/perm.rs, `WriteTasks`), and a request made with a form is one of them. */
const TASKS = /^teamboard\.(task\.(create|update|comment)|request\.send|launcher\.forms)\.v/;
/** A check-in is the project's; one posted outside a project is the person's own. */
const CHECKIN = /^checkin\.post\.v/;
/** The status a person tells their team is their workspace's, also while they look at a project (state/teamStatus.ts). */
const STATUS = /^platform\.team\.status\.(set|clear)\.v/;
/** A message to a teammate goes through the organisation: a viewer of one place may still write one, and a guest may not. */
const MESSAGE = /^platform\.team\.(message\.(send|correct|takeback)|cover\.note)\.v/;
/** What else is written for the team: comments, questions, decisions, the shelf, words, goals, polls, look backs, meetings and who has what. */
const TEAM = /^platform\.team\.(discussion\.(join|reply|decide|undecide|resolve)|question\.(ask|answer|close|reopen)|task\.ask|item\.(handover|done)|shelf\.(keep|remove)|words\.explain|goal\.(add|link)|poll\.(ask|answer)|lookback\.note|meeting\.(invite|answer|move|cancel))\.v/;

/** What an app writes in the lists a team shares: chores, costs, the Browser's reading list, watched pages and short links, a meeting's points. */
const APPS_FOR_TEAM = /^(chores\.team\.(add|change)|sharedcosts\.team\.(cost\.(add|update)|payment\.add)|browser\.(page\.(sendTeammate|teamAdd|teamWatch|teamLink|pointOut|outOfDate)|site\.teamNote)|schedule\.meeting\.point\.(add|undo)|capital\.promote\.teamboard)\.v/;
/** A page for the whole organisation: anybody in it, also with view only, and not its guests. */
const PAGE = /^portal\.page\.(publish|takeDown)\.v/;
/** Kept only in a workspace of the person's own, and refused to everybody in a team's: the sessions, boards and goals on this device. */
const OWN_PLACE = /^(creative\.(idea\.add|session\.start|cards\.add|card\.(change|edit))|canvas\.notes\.add|checkin\.(goal\.say|highlight\.set)|teamboard\.import)\.v/;

/** What Notes begins in its view. `notes.create.v1` saves a note of the person's own, whatever the view shows. */
const NEW_NOTE = /^notes\.new\.v/;
/** Apps whose "New" makes in the place their view shows. Every other app's is the person's own, to share or not. */
const MAKES_IN_VIEW: ReadonlySet<string> = new Set([MINI.notes, MINI.teamboard, MINI.creative]);

const front = computed(() => scopeFor(contexts.value, "team"));
const workspace = computed(() => { const tree = contexts.value; return tree ? scopeFor({ ...tree, active: { ...tree.active, project: undefined } }, "team") : null; });
/** The person's roles in one organisation, as the host lists them. */
export const rolesIn = (account: string | undefined, org: string | undefined): Me | undefined =>
  (account && org ? contexts.value?.accounts.find((a) => a.id === account)?.orgs.find((o) => bareId(o.id) === bareId(org)) : undefined);
const guest = computed(() => { const at = contexts.value?.active; return rolesIn(at?.account, at?.org)?.role === "guest"; });

/** May the person add to what the team has in the place in front? True in a workspace of their own, and while no place is known. */
export const mayWriteInFront = (): boolean => front.value?.capabilities.canWrite !== false;

/** May the person make something new in this app here? A personal copy is their own, and they may. */
export const mayMake = (appId: string): boolean => !MAKES_IN_VIEW.has(appId) || resolveCollabScope(appId)?.capabilities.canWrite !== false;
/** What an app's "New" is called, or null when it has none or the person may not use it here. */
export const newLabel = (app: { id: string; manifest: { capabilities?: unknown } }): string | null => (mayMake(app.id) ? sidebarCreateLabel(app.manifest) : null);

/** May the person run this here? True for everything that writes to no team, and while no place is known. Follows the place and the role. What only Mini's schedule may start is nobody's to run. */
export function mayRun({ id }: Named): boolean {
  if (isForTheClock(id)) return false;
  if (CHECKIN.test(id)) return front.value?.kind !== "project" || front.value.capabilities.canWrite;
  if (STATUS.test(id)) return workspace.value?.capabilities.canWrite !== false;
  if (MESSAGE.test(id) || PAGE.test(id)) return !guest.value;
  if (OWN_PLACE.test(id)) return !front.value || front.value.kind === "personal";
  if (NEW_NOTE.test(id)) return mayMake(MINI.notes);
  return !(TASKS.test(id) || TEAM.test(id) || APPS_FOR_TEAM.test(id)) || mayWriteInFront();
}

/** `actions` without the ones the person cannot use here: the very same list when that is all of them. */
export function runnable<T extends Named>(actions: readonly T[]): T[] {
  return actions.every(mayRun) ? (actions as T[]) : actions.filter(mayRun);
}

/** The installed apps' actions that the person can use here. */
export const usableAppActions = computed(() => runnable(shellAppActions.value));
