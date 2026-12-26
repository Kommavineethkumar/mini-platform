// "Go on with the rest": the things of a recipe's last list that did not run, kept until they do, so that a list closed part
// way goes on later. Kept beside the list's runs (listRuns.ts, `KEY.listRest`), in this workspace on this device, and gone with
// them: with the recipe, when another list starts, or when nothing is left. No action reads it.
//
// The view writes all of a list before its first run. The worker takes a thing out as its run begins (`begun`) and lets go of it
// once that run is kept. So a thing in `items` never began, and one in `begun` without a kept run may or may not have finished:
// the person is told so, and only they can run it again. Values that hold a secret (keepSafe.ts) are never written: that thing
// stays in the list by its number alone, and is counted.
//
// Pure: no storage and no DOM.
import { definitionDigest } from "@mini/sdk/runs";
import type { Recipe, RunRecord } from "./core";
import { runFailed } from "./core";
import { holdsSecret } from "./keepSafe";
import { secretInput } from "./lastAnswers";
import type { lastList } from "./listRuns";
import { type ListItem, type ListRow, rowsIn } from "./runList";

/** One thing: its place in the list (from 0), and its inputs apart from the ones that are the same for all. */
export interface RestItem { n: number; value: string; name?: string; inputs: Record<string, string> }
export interface ListRest {
  v: 1; id: string; at: number;
  /** How many things the list has. */
  of: number;
  /** What the recipe was, and the workspace and project it ran in: another one and the rest can't go on. */
  what: string; place: string;
  same: Record<string, string>;
  items: RestItem[]; begun: RestItem[];
  /** The places of the things that are not kept. */
  lost: number[];
  /** The inputs that hold what teammates answered. */
  fromTeam?: string[];
}

/** The most kept of one list, in characters. What is over it counts as not kept. */
const KEEP_MOST = 200_000;

export const markOf = (text: string): string => definitionDigest(text);

export function restOfList(recipe: Recipe, items: readonly ListItem[], o: { id: string; at: number; what: string; place: string; fromTeam: readonly string[] }): ListRest {
  const first = items[0]?.inputs ?? {};
  const same = Object.fromEntries(Object.entries(first).filter(([k, v]) => items.every((i) => i.inputs[k] === v)));
  const label = new Map(recipe.inputs.map((i) => [i.name, i]));
  const secret = ([name, v]: [string, string]) => { const i = label.get(name); return !!v && (holdsSecret(name, v) || (!!i && secretInput(i))); };
  const none = Object.entries(same).some(secret), rest: ListRest = { v: 1, id: o.id, at: o.at, of: items.length, what: markOf(o.what), place: markOf(o.place), same: none ? {} : same, items: [], begun: [], lost: [], ...(o.fromTeam.length ? { fromTeam: [...o.fromTeam] } : {}) };
  let size = JSON.stringify(rest).length;
  items.forEach((x, n) => {
    const inputs = Object.fromEntries(Object.entries(x.inputs).filter(([k]) => !(k in same)));
    const item: RestItem = { n, value: x.value, ...(x.name ? { name: x.name } : {}), inputs }, long = JSON.stringify(item).length;
    if (none || size + long > KEEP_MOST || holdsSecret("", x.value) || holdsSecret("", x.name ?? "") || Object.entries(inputs).some(secret)) rest.lost.push(n);
    else { rest.items.push(item); size += long; }
  });
  return rest;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const texts = (v: unknown): v is Record<string, string> => isObj(v) && Object.values(v).every((x) => typeof x === "string");
const isItem = (v: unknown): v is RestItem => isObj(v) && Number.isInteger(v.n) && typeof v.value === "string" && (v.name === undefined || typeof v.name === "string") && texts(v.inputs);

/** What storage gave back, checked. */
export function readRest(raw: unknown): ListRest | null {
  if (!isObj(raw) || raw.v !== 1 || typeof raw.id !== "string" || !Number.isFinite(raw.at) || !Number.isInteger(raw.of) || typeof raw.what !== "string" || typeof raw.place !== "string" || !texts(raw.same)) return null;
  if (!Array.isArray(raw.items) || !raw.items.every(isItem) || !Array.isArray(raw.begun) || !raw.begun.every(isItem) || !Array.isArray(raw.lost) || !raw.lost.every(Number.isInteger)) return null;
  return raw as unknown as ListRest;
}

// ---------------------------------------------------------------- as its runs go (worker.ts)

/** The list as the run of thing `n` begins. `ran`: it had begun already, so it must not begin again by itself. Null: nothing is kept of this list. */
export function begins(raw: unknown, id: string, n: number): { rest: ListRest; ran: boolean } | null {
  const rest = readRest(raw);
  if (rest?.id !== id) return null;
  const item = rest.items.find((i) => i.n === n), lost = rest.lost.includes(n);
  if (!item && !lost) return { rest, ran: true };
  const keep = item ?? { n, value: "", inputs: {} };
  return { rest: { ...rest, items: rest.items.filter((i) => i !== item), lost: rest.lost.filter((l) => l !== n), begun: [...rest.begun, keep] }, ran: false };
}
/** The list once the run of thing `n` is kept. */
export function ended(raw: unknown, id: string, n: number): ListRest | undefined {
  const rest = readRest(raw);
  return rest?.id === id && rest.begun.some((i) => i.n === n) ? { ...rest, begun: rest.begun.filter((i) => i.n !== n) } : undefined;
}
export const nothingLeft = (raw: unknown): boolean => { const r = readRest(raw); return !!r && !r.items.length && !r.begun.length && !r.lost.length; };
/** May thing `n`, which had begun, run again without the person saying so? Only after a run that is kept and failed ("Try again"). */
export const mayRunAgain = (runs: readonly RunRecord[], id: string, n: number): boolean => { const last = runs.find((r) => r.list?.id === id && r.list.n === n); return !!last && runFailed(last); };
export const LIST_RAN = "This one was started already, in another window, so it did not run again.";

// ---------------------------------------------------------------- coming back to it

export interface BackTo { id: string; at: number; rows: ListRow[]; /** The rest, when some of it is left or may not have finished. */ rest?: ListRest; }

/** The last list as rows: what ran, what may have, and what did not. */
export function backTo(last: ReturnType<typeof lastList>, raw: unknown): BackTo | null {
  const rest = readRest(raw);
  if (!rest || (last && last.id !== rest.id && last.at > rest.at)) return last;
  const ran = last?.id === rest.id ? last.rows : [], has = new Set(ran.map((r) => r.n));
  const row = (i: RestItem, state: ListRow["state"]): ListRow => ({ n: i.n, value: `${rest.id} ${i.n}`, name: i.name ?? (i.value || "One that is not kept"), inputs: { ...rest.same, ...i.inputs }, state });
  const begun = rest.begun.filter((i) => !has.has(i.n)).map((i) => ({ ...row(i, "unsure"), ...(i.value ? {} : { past: true as const }) })), items = rest.items.map((i) => row(i, "left"));
  const rows = [...ran, ...begun, ...items].sort((a, b) => (a.n ?? 0) - (b.n ?? 0));
  if (!rows.length && !rest.lost.length) return null;
  return { id: rest.id, at: rest.at, rows, ...(begun.length || items.length || rest.lost.length ? { rest } : {}) };
}

/** "12 of 40 done, 2 failed". */
export function doneLine(rows: readonly ListRow[], of: number): string {
  const failed = rowsIn(rows, "failed");
  return `${rowsIn(rows, "done", "partly")} of ${of} done${failed ? `, ${failed} failed` : ""}`;
}
/** Said of the ones that had begun when the list was closed. Empty when there is none. */
export function unsureLine(rows: readonly ListRow[]): string {
  const of = rows.filter((r) => r.state === "unsure"), one = of[0];
  return !one ? "" : of.length === 1 ? `“${one.name ?? one.value}” had started when the list was closed, and may or may not have finished.` : `${of.length} had started when the list was closed, and may or may not have finished.`;
}
/** Said of the ones whose values were not kept. */
export const lostLine = (n: number): string => (!n ? "" : n === 1 ? "1 did not run and is not kept, because it is very long or looks like it holds a password or a key. Run it by itself." : `${n} did not run and are not kept, because they are very long or look like they hold a password or a key. Start a new list with those.`);
/** Why the rest can't go on here, or nothing. */
export const cantGoOn = (rest: ListRest, what: string, place: string): string =>
  rest.place !== markOf(place) ? "This list was started in another project. Go on with it there."
  : rest.what !== markOf(what) ? "The recipe changed since, so the rest can’t go on. Start a new list with the ones that did not run." : "";
