// "Run for a list": the same recipe once for each of several values (ten addresses, a column of names). What is read from
// the pasted text, which recipes it is offered for, how a finished run counts and the table to copy. The runs themselves go
// one at a time through `api.run`, as Run does (ui/RunList.tsx), so every rule and approval of a single run holds for each.
//
// Offered for recipes that are steps only. A prompt hands over to a chat, and in the background it would be up to fifty
// agent runs, each reading and deciding for itself with nobody watching: those stay one at a time.
//
// Pure: no DOM, no calls.
import { type Recipe, type RecipeInput, type RunRecord, resolveInputs, runFailed, stepName } from "./core";
import { isQuestion } from "./question";
import { readable } from "./readable";

/** The most runs one list makes. */
export const LIST_MAX = 50;
/** The most a list holds: the ones past the first runs wait, and are offered when those are done. */
export const LIST_ALL = LIST_MAX * 2;
/** `resolveInputs` cuts a value here; a list says so instead. */
const MAX_VALUE = 4000;
const MAX_TEXT = 200_000;

/** The inputs that can change from run to run: anything typed, but not one that is a list already. */
export const listInputs = (recipe: Pick<Recipe, "inputs">): RecipeInput[] => recipe.inputs.filter((i) => i.type !== "choice" && !i.multiline);

/** The one that most likely changes: an address or a path, else the first that must be filled in. */
export function likelyInput(recipe: Pick<Recipe, "inputs">): RecipeInput | undefined {
  const all = listInputs(recipe);
  return all.find((i) => i.type !== "text" && i.required) ?? all.find((i) => i.required) ?? all[0];
}

/**
 * Is a list offered for this recipe? `why` is there when the person could expect it and it is refused.
 *
 * A step that asks first needs the person's own yes at every run (core.ts `RecipeStep.ask`). One yes for fifty runs is not
 * that, and running without the step would do half of what was asked fifty times, so these recipes are refused.
 */
export function listOffer(recipe: Recipe): { offered: boolean; why?: string } {
  if (!listInputs(recipe).length || recipe.prompt.trim() || !recipe.steps.length) return { offered: false };
  const asks = recipe.steps.find((s) => s.ask);
  if (asks) return { offered: false, why: `It can’t run for a list: “${stepName(asks)}” asks you first, at every run.` };
  const asked = recipe.steps.find(isQuestion);
  if (asked) return { offered: false, why: `It can’t run for a list: “${stepName(asked)}” waits for your answer, at every run.` };
  // The Browser keeps one page per watch ID and refuses a second one, so every run after the first would fail. With no ID it
  // goes by the page's address.
  if (recipe.steps.some((s) => s.action === "browser.page.compare.v1" && s.input?.watchId)) return { offered: false, why: "It can’t run for a list: each page needs a short name of its own." };
  if (recipe.steps.some((s) => s.action === "focus.session.start.v1")) return { offered: false, why: "It can’t run for a list: only one focus block runs at a time." };
  return { offered: true };
}

export interface ListItem { value: string; /** What to call it, for a thing another app handed over; else its value says it. */ name?: string; inputs: Record<string, string> }
export interface ListPlan {
  items: ListItem[];
  blank: number;
  repeated: number;
  /** Values that can't be used, with their line (1-based). */
  bad: { line: number; value: string; why: string }[];
  /** The text can't be read as one list. */
  problem?: string;
  /** One line with commas in it: these, if the commas separate values. The person says so. */
  byCommas?: string[];
}

const ADDRESS = /^https?:\/\/\S+$/i;
/** `example.com/page`, as a spreadsheet often has it. */
const BARE_ADDRESS = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?::\d{1,5})?(?:[/?#]\S*)?$/i;
const isAddress = (s: string) => ADDRESS.test(s) || BARE_ADDRESS.test(s);
const cells = (line: string, by: string) => line.split(by).map((c) => c.trim()).filter(Boolean);

/** The values of one line of addresses: several when every part of it is an address, else the only cell that is one. */
function addresses(line: string): string[] {
  const parts = line.split(/[\s,;]+/).filter(Boolean);
  if (parts.length && parts.every(isAddress)) return parts;
  const found = line.includes("\t") ? cells(line, "\t").filter(isAddress) : [];
  return found.length === 1 ? found : [line];
}

/** What makes two addresses the same page: `https://Example.com` and `https://example.com/`. */
function sameAs(input: RecipeInput, value: string): string {
  if (input.type !== "url") return value;
  try { return new URL(value).href; } catch { return value; }
}

/** Read the pasted text as one value per line, checked the way a run checks its inputs. */
export function planList(input: RecipeInput, text: string): Omit<ListPlan, "items"> & { values: string[] } {
  const plan: ReturnType<typeof planList> = { values: [], blank: 0, repeated: 0, bad: [] };
  if (text.length > MAX_TEXT) return { ...plan, problem: `That is more than a list can hold. Paste up to ${LIST_ALL} values.` };
  // A copied column ends with an empty line: blank lines are counted only between values.
  const lines = text.replace(/\r\n?/g, "\n").replace(/^(?:[^\S\n]*\n)+/, "").trimEnd().split("\n");
  const filled = lines.filter((l) => l.trim());
  const only = filled.length === 1 ? filled[0] : undefined;
  if (!filled.length) return plan;
  let read: (line: string) => string[] = (line) => [line];
  if (input.type === "url") read = addresses;
  else if (only?.includes("\t")) read = (line) => cells(line, "\t"); // a row copied from a spreadsheet
  else if (filled.some((l) => cells(l, "\t").length > 1)) return { ...plan, problem: "This has more than one column. Paste only the column that changes." };
  else if (only) {
    const parts = cells(only, ",");
    if (parts.length > 1) plan.byCommas = parts;
  }
  const seen = new Set<string>();
  lines.forEach((line, n) => {
    if (!line.trim()) { plan.blank++; return; }
    for (const raw of read(line)) {
      let value = raw.trim();
      if (input.type === "url" && !ADDRESS.test(value) && BARE_ADDRESS.test(value)) value = `https://${value}`;
      const key = sameAs(input, value);
      if (seen.has(key)) { plan.repeated++; continue; }
      seen.add(key);
      let why = value.length > MAX_VALUE ? `${input.label} is too long.` : "";
      if (!why) try { resolveInputs({ inputs: [input] } as Recipe, { [input.name]: value }); } catch (e) { why = (e as Error).message; }
      if (why) plan.bad.push({ line: n + 1, value, why });
      else plan.values.push(value);
    }
  });
  return plan;
}

/** Every run's inputs. Throws, as a run does, when one of the inputs that stay the same is missing or wrong. */
export function listItems(recipe: Recipe, name: string, same: Record<string, string>, values: string[]): ListItem[] {
  return values.map((value) => ({ value, inputs: resolveInputs(recipe, { ...same, [name]: value }) }));
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "12 runs, one after another. Left out: 1 repeated, 2 blank lines." Empty while there is nothing to say. */
export function planLine(p: Pick<ListPlan, "blank" | "repeated" | "bad"> & { values: string[] }): string {
  const n = p.values.length;
  const out = [p.repeated ? `${p.repeated} repeated` : "", p.blank ? count(p.blank, "blank line") : "", p.bad.length ? `${p.bad.length} that can’t be used` : ""].filter(Boolean);
  if (!n && !out.length) return "";
  const runs = n > LIST_ALL ? `${n} values are too many: a list can hold up to ${LIST_ALL}. Take ${n - LIST_ALL} out.` : n > LIST_MAX ? `${n} values. It runs for the first ${LIST_MAX}, then you can go on with the other ${n - LIST_MAX}.` : n > 1 ? `${n} runs, one after another.` : n ? "1 run." : "Nothing to run.";
  return `${runs}${out.length ? ` Left out: ${out.join(", ")}.` : ""}`;
}

// ---------------------------------------------------------------- the runs

/** `unsure`: it had begun when the list was closed, and no more is known (listRest.ts). `left`: not run, because the list was stopped before it. `next`: not run yet, because a list makes only so many runs at a time. */
export type RowState = "waiting" | "running" | "done" | "partly" | "failed" | "left" | "next" | "unsure";
export interface ListRow extends ListItem { state: RowState; run?: RunRecord; why?: string; /** Its place in the list, where the rows are not all of it (listRest.ts). */ n?: number; /** Its inputs are not here: a run from before, to read and undo. */ past?: true }

export const ROW_WORD: Record<RowState, string> = { waiting: "Waiting", running: "Running", done: "Done", partly: "Partly done", failed: "Failed", left: "Not run", next: "Not run yet", unsure: "May have run" };

/** A list as it starts: the first ones wait for their run, the others for the next time. */
export const firstRows = (items: readonly ListItem[]): ListRow[] => items.map((x, i) => ({ ...x, state: i < LIST_MAX ? "waiting" : "next" }));
/** The rows of `state` waiting to run (again), as many as a list runs at a time. The others stay as they are. */
export function rowsAgain(rows: readonly ListRow[], state: RowState): ListRow[] {
  let room = LIST_MAX;
  return rows.map((r) => (r.state === state && !r.past && room-- > 0 ? { ...(r.n === undefined ? {} : { n: r.n }), value: r.value, ...(r.name ? { name: r.name } : {}), inputs: r.inputs, state: "waiting" } : r));
}

/** A row after its run. Partly done: a step was left out on purpose (the recipe's mode, say), so trying again changes nothing. */
export function rowAfter(row: ListItem & { n?: number }, run: RunRecord): ListRow {
  const state: RowState = runFailed(run) ? "failed" : run.status === "partial" ? "partly" : "done";
  return { ...(row.n === undefined ? {} : { n: row.n }), value: row.value, ...(row.name ? { name: row.name } : {}), inputs: row.inputs, state, run, ...(state === "done" ? {} : { why: run.summary.replace(/^Failed: /, "") }) };
}

export const rowsIn = (rows: readonly ListRow[], ...states: RowState[]): number => rows.filter((r) => states.includes(r.state)).length;

/** "8 done, 2 failed". */
export function listLine(rows: readonly ListRow[]): string {
  const parts = ([["done", "done"], ["partly", "partly done"], ["failed", "failed"], ["unsure", "may have run"], ["left", "not run"], ["next", "not run yet"]] as const).flatMap(([s, w]) => { const n = rowsIn(rows, s); return n ? [`${n} ${w}`] : []; });
  return parts.join(", ") || "Nothing ran";
}

const SAYS_NOTHING = new Set(["ok", "success", "done"]);
/** The last thing a run gave back that can be read, in one line: a title, a text, or its few plain fields. Secrets are left out (readable.ts). */
export function gave(run: RunRecord | undefined, max = 500): string {
  for (const s of [...(run?.steps ?? [])].reverse()) {
    if (s.status !== "ok" || s.output === undefined) continue;
    const o = s.output as Record<string, unknown> | null;
    const own = typeof o === "object" && o !== null && !Array.isArray(o) ? (["title", "text", "markdown", "summary"].map((k) => o[k]).find((v) => typeof v === "string" && v.trim())) : undefined;
    // What it made or changed has a name: "Daily log" says more than "Created: No".
    if (own === undefined && s.made?.name) return s.made.name;
    const n = readable(own ?? s.output);
    const line = n.kind === "text" ? n.text
      : n.kind === "list" ? count(n.items.length + n.more, "item")
      : n.kind === "rows" ? n.rows.flatMap((r) => (!r.muted && r.node.kind === "text" && !SAYS_NOTHING.has(r.key) ? [`${r.label}: ${r.node.text}`] : [])).slice(0, 4).join(", ")
      : "";
    const flat = line.replace(/\s+/g, " ").trim();
    if (flat) return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
  }
  return "";
}

/** A cell a spreadsheet would read as a formula gets an apostrophe in front: what a run gives back can come from any page. */
const cell = (s: string): string => {
  const flat = s.replace(/\s+/g, " ").trim();
  return /^[=+\-@]/.test(flat) && !/^[+-]?[\d.,]+%?$/.test(flat) ? `'${flat}` : flat;
};

/** The results for a spreadsheet: columns by tabs, a row on each line. */
export function resultsTable(label: string, rows: readonly ListRow[]): string {
  const body = rows.map((r) => [r.name ?? r.value, ROW_WORD[r.state], r.why ?? "", gave(r.run)]);
  const head = [label, "Result", "What happened", "What it gave"];
  const used = head.map((_, c) => c < 2 || body.some((r) => r[c]));
  return [head, ...body].map((r) => r.filter((_, c) => used[c]).map(cell).join("\t")).join("\n");
}
