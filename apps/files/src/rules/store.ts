// Folder rules (Labs): the page's side. It reads and changes the rules as they are stored now, and lets the worker do the work.
import { mini } from "@mini/sdk";
import { changeValue } from "../flags/store";
import { NAMES_KEY, readNames, type Names } from "../flags/model";
import { readRules, readRun, readStates, RULES_KEY, RUN_PREFIX, STATE_KEY, storedRules, type Rule, type Run, type States } from "./model";

export interface Held { rules: Rule[]; states: States; names: Names }
export async function loadRules(workspace: string | undefined): Promise<Held> {
  const [rules, states, names] = await Promise.all([mini.kv.get(RULES_KEY, workspace), mini.kv.get(STATE_KEY, workspace), mini.kv.get(NAMES_KEY, workspace)]);
  return { rules: readRules(rules), states: readStates(states), names: readNames(names) };
}
export const changeRules = (workspace: string | undefined, next: (rules: Rule[]) => Rule[]): Promise<boolean> => changeValue(mini.kv, workspace, RULES_KEY, (was) => storedRules(was, next(readRules(was))));
/** What the rules did, the newest first. */
export async function loadRuns(workspace: string | undefined): Promise<Run[]> {
  const rows = mini.kv.getPrefix ? (await mini.kv.getPrefix(RUN_PREFIX, 200, workspace)).map((row) => row.value) : await Promise.all((await mini.kv.list(RUN_PREFIX, workspace)).map((key) => mini.kv.get(key, workspace)));
  return rows.flatMap((row): Run[] => { const run = readRun(row); return run ? [run] : []; }).sort((a, b) => b.at - a.at);
}
export const newId = (): string => `rule_${crypto.randomUUID()}`;
