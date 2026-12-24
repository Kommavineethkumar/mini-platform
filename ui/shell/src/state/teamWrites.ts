// What Mini offers to somebody who may look at a team's place but not change it (a viewer, or a guest of the organisation): not the
// actions that write to that place, which the Portal would only refuse once they are filled in. A manifest has no field that says
// so, so it is read from the action's id, as `backstage.ts` does. Everything a person keeps for themselves stays: a note, a to-do,
// a day of their own. So does everything in a workspace of their own. An app's personal copy changes what its views show and not
// where its actions write, so it is not asked about here.
import { computed } from "@preact/signals";
import { scopeFor } from "./collabScope";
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

const front = computed(() => scopeFor(contexts.value, "team"));
const workspace = computed(() => { const tree = contexts.value; return tree ? scopeFor({ ...tree, active: { ...tree.active, project: undefined } }, "team") : null; });
/** The person's roles in one organisation, as the host lists them. */
export const rolesIn = (account: string | undefined, org: string | undefined): Me | undefined =>
  (account && org ? contexts.value?.accounts.find((a) => a.id === account)?.orgs.find((o) => bareId(o.id) === bareId(org)) : undefined);
const guest = computed(() => { const at = contexts.value?.active; return rolesIn(at?.account, at?.org)?.role === "guest"; });

/** May the person run this here? True for everything that writes to no team, and while no place is known. Follows the place and the role. */
export function mayRun({ id }: Named): boolean {
  if (CHECKIN.test(id)) return front.value?.kind !== "project" || front.value.capabilities.canWrite;
  if (STATUS.test(id)) return workspace.value?.capabilities.canWrite !== false;
  if (MESSAGE.test(id)) return !guest.value;
  return !(TASKS.test(id) || TEAM.test(id)) || front.value?.capabilities.canWrite !== false;
}

/** `actions` without the ones the person cannot use here: the very same list when that is all of them. */
export function runnable<T extends Named>(actions: readonly T[]): T[] {
  return actions.every(mayRun) ? (actions as T[]) : actions.filter(mayRun);
}

/** The installed apps' actions that the person can use here. */
export const usableAppActions = computed(() => runnable(shellAppActions.value));
