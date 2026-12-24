// The actions that bring chores in from a file and take them out again. What a file means is in files.ts; its text is read here
// again, whatever the window showed.
import { type Found, leftParts, short } from "@mini/bring/found";
import { icsFile } from "@mini/bring/ics";
import type { WorkerCtx } from "@mini/sdk/worker";
import { type Chore, compareRows, problem, readChore, rowOf } from "./core";
import { localDay } from "./days";
import { choreEvents, choresCsv, CSV_CHARS_MAX, type Field, type FileChoices, type FileRead, planChores, readChoresFile, REASONS, ROWS_MAX } from "./files";
import { capital } from "./glances";
import type { Undo } from "./worker";

export interface LastImport { id: string; name: string; count: number; at: number }
interface FileInput extends FileChoices { text: string }
export type FileActions = {
  "chores.export.v1": { input: { format?: "csv" | "ics" }; output: { name: string; text: string; count: number } };
  "chores.import.preview.v1": { input: FileInput; output: Found & { columns: string[]; used: Record<Field, number>; dayFirst: boolean; dayExample?: { text: string; date: string } } };
  "chores.import.v1": { input: FileInput & { name?: string }; output: { id: string; added: number; alreadyHere: number; leftOut: number; message: string; undo?: Undo } };
  "chores.import.undo.v1": { input: { id: string }; output: { removed: number; message: string } };
  "chores.import.last.v1": { input: Record<string, never>; output: { last?: LastImport } };
};

const IMPORTS = "imports";
const IMPORTS_KEPT = 5;
const TRIES = 5;
/** Each chore with a mark of how it came in, so that what was done or changed since is told apart. */
interface Kept extends LastImport { chores: [string, string][] }
type Values = Record<string, unknown>;

const isObj = (v: unknown): v is Values => typeof v === "object" && v !== null && !Array.isArray(v);
function readKept(v: unknown): Kept[] {
  const files: unknown[] = isObj(v) && Array.isArray(v.files) ? v.files : [];
  return files.flatMap((f) => (isObj(f) && typeof f.id === "string" && typeof f.name === "string" && typeof f.count === "number" && typeof f.at === "number" && Array.isArray(f.chores)
    ? [{ id: f.id, name: f.name, count: f.count, at: f.at, chores: f.chores.filter((c): c is [string, string] => Array.isArray(c) && typeof c[0] === "string" && typeof c[1] === "string") }] : []));
}
/** The same chore gives the same short mark (FNV-1a), whatever order its fields come back from storage in. */
function markOf(c: Chore): string {
  const text = JSON.stringify(Object.entries({ ...c, logNotes: Object.entries(c.logNotes).sort(), putOff: c.putOff ? [c.putOff.to, c.putOff.from] : null }).sort(([a], [b]) => (a < b ? -1 : 1)));
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}
export const choresWord = (n: number): string => (n === 1 ? "1 chore" : `${n} chores`);

const getMany = async (ctx: WorkerCtx, keys: string[]): Promise<Values> => (await ctx.cap<{ values?: Values }>("storage.kv", "getMany", { keys })).values ?? {};
const swap = async (ctx: WorkerCtx, seen: Values, keys: readonly string[], entries: Values, deleteKeys: string[] = []): Promise<boolean> =>
  (await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", { checks: Object.fromEntries(keys.map((k) => [k, Object.hasOwn(seen, k) ? { present: true, value: seen[k] } : { present: false }])), entries, deleteKeys })).swapped === true;
const elsewhere = (): Error => problem("Your chores were changed from another place at the same moment. Try again.", "conflict");

/** The United States and the Philippines write the month first. The worker knows only the time zone. */
function monthFirstHere(): boolean {
  try { return /^(?:America\/(?:New_York|Chicago|Denver|Los_Angeles|Phoenix|Detroit|Anchorage|Indiana|Kentucky|Boise)|Pacific\/Honolulu|Asia\/Manila)/.test(new Intl.DateTimeFormat().resolvedOptions().timeZone); } catch { return false; }
}

export function fileActions(store: { readAll: (ctx: WorkerCtx) => Promise<Chore[]>; newId: (n?: number) => string; /** What a chore's key begins with. */ key: string }) {
  function read(input: FileInput | undefined): FileRead {
    if (typeof input?.text !== "string") throw problem("text must be the content of a CSV file.");
    if (input.text.length > CSV_CHARS_MAX) throw problem("This file is too large for a list of chores. Choose one below 1 MB.");
    let made = 0;
    const file = readChoresFile(input.text, { ...(isObj(input.columns) ? { columns: input.columns } : {}), ...(typeof input.dayFirst === "boolean" ? { dayFirst: input.dayFirst } : {}) }, localDay(Date.now()), !monthFirstHere(), () => store.newId(made++));
    if (!file.columns.length) throw problem("This file is empty.");
    if (file.chores.length + file.left.length > ROWS_MAX) throw problem(`This file has more than ${ROWS_MAX.toLocaleString("en")} rows, so it is most likely not a list of chores.`);
    return file;
  }

  return {
    async "chores.export.v1"(input: { format?: "csv" | "ics" }, ctx: WorkerCtx) {
      const format = input?.format ?? "csv", day = localDay(Date.now()), all = await store.readAll(ctx);
      if (format !== "csv" && format !== "ics") throw problem("format is csv or ics.");
      if (format === "ics") { const events = choreEvents(all, day); return { name: `chores-${day}.ics`, text: icsFile(events), count: events.length }; }
      const sorted = all.map((c) => ({ c, row: rowOf(c, day) })).sort((a, b) => compareRows(a.row, b.row)).map((x) => x.c);
      return { name: `chores-${day}.csv`, text: choresCsv(sorted), count: all.length };
    },

    async "chores.import.preview.v1"(input: FileInput, ctx: WorkerCtx) {
      const day = localDay(Date.now()), file = read(input), plan = planChores(file, await store.readAll(ctx)), n = plan.adds.length, missing = file.used.name < 0 || file.used.often < 0;
      const notes = [
        plan.known ? (plan.known === 1 ? "1 is already here, so it is not added again." : `${plan.known} are already here, so they are not added again.`) : "",
        ...plan.renamed.slice(0, 3).map(([from, to]) => `There is more than one “${from}”, so this one is added as “${to}”.`),
        plan.renamed.length > 3 ? `${plan.renamed.length - 3} more get their place after their name for the same reason.` : "",
        n && file.undone ? `${file.undone === 1 ? "1 does" : `${file.undone} do`} not say when it was last done, so ${file.undone === 1 ? "it is" : "they are"} due now.` : "",
        n && file.people ? "Chores has no people, so who does it is kept in the notes." : "",
        plan.cut ? `${plan.cut === 1 ? "1 long name is" : `${plan.cut} long names are`} cut to 80 letters.` : "",
        n && file.unused.length ? `These columns do not come along: ${file.unused.slice(0, 6).map((c) => short(c, 30)).join(", ")}${file.unused.length > 6 ? ` and ${file.unused.length - 6} more` : ""}.` : "",
      ].filter(Boolean);
      return {
        adds: n, message: missing ? "Choose which columns hold the name and how often." : n ? `${choresWord(n)} to add.` : "Nothing to add.",
        sample: plan.adds.slice(0, 5).map((c) => { const r = rowOf(c, day); return [c.name, r.rhythm, capital(r.when)]; }),
        notes, ...leftParts(plan.left, REASONS), columns: file.columns.map((c) => short(c, 60)), used: file.used, dayFirst: file.dayFirst, ...(file.dayUnclear && file.used.last >= 0 ? { dayExample: file.dayUnclear } : {}),
      };
    },

    async "chores.import.v1"(input: FileInput & { name?: string }, ctx: WorkerCtx) {
      const file = read(input), at = Date.now(), id = store.newId(), name = short(typeof input.name === "string" ? input.name : "", 80) || "a file";
      for (let i = 0; i < TRIES; i++) {
        const plan = planChores(file, await store.readAll(ctx)), added = plan.adds.length, known = plan.known ? ` ${plan.known === 1 ? "1 was" : `${plan.known} were`} here already.` : "";
        if (!added) return { id: "", added, alreadyHere: plan.known, leftOut: plan.left.length, message: `Nothing was added.${known}` };
        const seen = await getMany(ctx, [IMPORTS]), kept: Kept = { id, name, count: added, at, chores: plan.adds.map((c) => [c.id, markOf(c)]) };
        // At most 300 chores, so all of it fits one write: it is there whole or not at all.
        const entries: Values = { ...Object.fromEntries(plan.adds.map((c) => [store.key + c.id, c])), [IMPORTS]: { v: 1, files: [kept, ...readKept(seen[IMPORTS])].slice(0, IMPORTS_KEPT) } };
        if (await swap(ctx, seen, [IMPORTS], entries)) {
          return { id, added, alreadyHere: plan.known, leftOut: plan.left.length, message: `Added ${choresWord(added)} from ${name}.${known}`, undo: { action: "chores.import.undo.v1", input: { id }, title: `Take back the ${choresWord(added)} from ${name}`.slice(0, 80) } };
        }
      }
      throw elsewhere();
    },

    async "chores.import.undo.v1"(input: { id: string }, ctx: WorkerCtx) {
      for (let i = 0; i < TRIES; i++) {
        const head = await getMany(ctx, [IMPORTS]), files = readKept(head[IMPORTS]), file = files.find((f) => f.id === input?.id);
        if (!file) throw problem("That import can no longer be taken back.", "not_found");
        const seen = { ...head, ...(await getMany(ctx, file.chores.map(([id]) => store.key + id))) };
        const gone = file.chores.filter(([id, mark]) => { const c = readChore(seen[store.key + id]); return c && markOf(c) === mark; }).map(([id]) => store.key + id);
        if (!(await swap(ctx, seen, [IMPORTS, ...gone], { [IMPORTS]: { v: 1, files: files.filter((f) => f !== file) } }, gone))) continue;
        const stayed = file.chores.length - gone.length;
        return { removed: gone.length, message: `${gone.length ? `Took back ${choresWord(gone.length)} from ${file.name}.` : "Nothing was taken back."}${stayed ? ` ${stayed === 1 ? "1 you did, changed or deleted since was left as it is." : `${stayed} you did, changed or deleted since were left as they are.`}` : ""}` };
      }
      throw elsewhere();
    },

    async "chores.import.last.v1"(_input: Record<string, never>, ctx: WorkerCtx) {
      const [f] = readKept((await getMany(ctx, [IMPORTS]))[IMPORTS]);
      return f ? { last: { id: f.id, name: f.name, count: f.count, at: f.at } } : {};
    },
  };
}
