// What a recipe's sheet says before a run: that its part for the agent has no model yet, which app must be open for its steps,
// and what it leaves behind. Worked out from its own steps and what the host lists, never from its description. Pure.
import { OWN_ACTIONS, type Recipe, type SideEffect, allowed, mayRun } from "./core";
import { usesAgent } from "./gallery";

/** An action as the host lists it (the parts used here). */
export interface Listed { id: string; appId?: string; appName?: string; title?: string; sideEffect?: SideEffect; handler?: string }

/** `model` is null while it is not known, and then nothing is said to be missing. */
export const needsModel = (r: Pick<Recipe, "prompt">, model: boolean | null): boolean => model === false && usesAgent(r);

/** The apps whose page must be open for a step to be answered (the Browser reads a page only in its own window). */
export function openAppsOf(r: Pick<Recipe, "steps">, actions: readonly Listed[]): string[] {
  const byId = new Map(actions.map((a) => [a.id, a]));
  const apps = r.steps.flatMap((s) => { const a = byId.get(s.action); return a?.handler === "ui" && a.appId ? [a.appId] : []; });
  return [...new Set(apps)];
}

/** The common changes, in words of their own. */
const LEAVES: Record<string, string> = {
  "notes.create.v1": "a new note in Notes",
  "notes.copy.v1": "a new note in Notes",
  "notes.append.v1": "text in a note in Notes",
  "files.copy.v1": "a copy in Files",
  "files.write.many.v1": "new files in Files",
  "files.tidy.apply.v1": "files moved to other folders",
  "recipes.run.v1": "what the recipe it runs changes",
  "browser.open.v1": "new tabs in the Browser",
  "browser.page.compare.v1": "the page's words, kept in the Browser to compare next time",
  "focus.session.start.v1": "a focus timer that runs",
  "teamboard.task.create.v1": "a new task on the Board",
  "teamboard.task.comment.v1": "a comment on a Board task, after asking you",
};

const joined = (l: string[]): string => (l.length < 2 ? l[0] ?? "" : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`);
const upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * What a run leaves behind, in one line: from the steps (they will run) and, for the agent's part, from the actions it may use
 * and the recipe's mode allows. "" when the host's list does not say enough to tell.
 */
export function leavesBehind(r: Pick<Recipe, "steps" | "prompt" | "actions" | "mode">, listed: readonly Listed[]): string {
  if (!listed.length) return "";
  const agent = usesAgent(r), actions: readonly Listed[] = [...listed, ...OWN_ACTIONS];
  // A step or an allowed action the host doesn't list (its app isn't here) could change anything: then nothing is claimed. A step
  // the run goes on without is passed over, and changes nothing.
  if (r.steps.some((s) => s.onFail !== "carry" && !actions.some((a) => a.id === s.action))) return "";
  if (agent && r.actions.some((p) => !actions.some((a) => allowed([p], a.id)))) return "";
  const said: string[] = [];
  const add = (a: Listed) => {
    if (a.id === "platform.notify.v1") return; // Said once and gone.
    if (!LEAVES[a.id] && (a.sideEffect === "none" || a.handler === "ui")) return;
    const words = LEAVES[a.id] ?? `what “${a.title ?? a.id}” changes${a.appName ? ` in ${a.appName}` : ""}`;
    if (!said.includes(words)) said.push(words);
  };
  for (const s of r.steps) { const a = actions.find((x) => x.id === s.action); if (a) add(a); }
  if (agent) {
    // An action that goes outside or deletes waits for a yes in Ask mode, so it can still happen: only Read rules it out.
    for (const a of actions) if (allowed(r.actions, a.id) && (r.mode !== "read" || mayRun("read", a.sideEffect))) add(a);
  }
  if (said.length > 3) said.splice(2, said.length - 2, `${said.length - 2} more changes`);
  if (agent) return said.length ? `${upper(joined(said))}. You see the answer in the Agent.` : "Only an answer in the Agent. Nothing else is changed.";
  return said.length ? `${upper(joined(said))}.` : "Nothing is changed or kept.";
}
