// The actions that bring bills in from a file and take them out again. worker.ts gives them its storage; what a file means is in
// files.ts. Nothing the window worked out is trusted: the file's own text comes here and is read again.
import { cutShort, type Found, leftParts, short } from "@mini/bring/found";
import { icsFile } from "@mini/bring/ics";
import type { WorkerCtx } from "@mini/sdk/worker";
import { type Bill, isCancelled, problem } from "./core";
import { currencyOf } from "@mini/types/currencies";
import { dateText, localDay } from "./days";
import { billEvents, billsCsv, CSV_CHARS_MAX, type Field, type FileChoices, type FileRead, planBills, readBillsFile, REASONS, ROWS_MAX } from "./files";
import { type Cash, plainMoney } from "@mini/sdk/money";
import { billOut, billsWord, byWhen } from "./outlook";
import type { Undo } from "./worker";

export interface LastImport { id: string; name: string; count: number; at: number }
interface FileInput extends FileChoices { text: string }
export type FileActions = {
  "bills.export.v1": { input: { format?: "csv" | "ics" }; output: { name: string; text: string; count: number } };
  "bills.import.preview.v1": { input: FileInput; output: Found & { columns: string[]; used: Record<Field, number>; dayFirst: boolean; dayExample?: { text: string; date: string } } };
  "bills.import.v1": { input: FileInput & { name?: string }; output: { id: string; added: number; alreadyHere: number; leftOut: number; message: string; undo?: Undo } };
  "bills.import.undo.v1": { input: { id: string }; output: { removed: number; message: string } };
  "bills.import.last.v1": { input: Record<string, never>; output: { last: LastImport | null } };
};

/** What the actions need of the worker's storage. */
export interface Store {
  readAll(ctx: WorkerCtx): Promise<{ bills: Bill[]; cash: Cash; decided: boolean }>;
  /** The same, for adding to it: refused when the currency that is kept cannot be read. */
  toChange(ctx: WorkerCtx): Promise<{ bills: Bill[]; cash: Cash; decided: boolean }>;
  values(ctx: WorkerCtx, keys: string[]): Promise<Record<string, unknown>>;
  /** Writes only if what was read is still there, all of it or nothing. */
  swap(ctx: WorkerCtx, seen: Record<string, unknown>, checks: string[], entries: Record<string, unknown>, deleteKeys?: string[]): Promise<boolean>;
  writeBook(cash: Cash): unknown;
  newId(): string;
  /** Where the currency is kept, and what a bill's key begins with. */
  book: string; bill: string;
}

const IMPORTS = "imports";
const IMPORTS_KEPT = 5;
const TRIES = 5;
interface Kept extends LastImport { ids: string[]; /** The currency before, when the file brought its own. */ before?: unknown }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
function readKept(v: unknown): Kept[] {
  const files: unknown[] = isObj(v) && Array.isArray(v.files) ? v.files : [];
  return files.flatMap((f) => (isObj(f) && typeof f.id === "string" && typeof f.name === "string" && typeof f.count === "number" && typeof f.at === "number" && Array.isArray(f.ids)
    ? [{ id: f.id, name: f.name, count: f.count, at: f.at, ids: f.ids.filter((i): i is string => typeof i === "string"), ...(f.before === undefined ? {} : { before: f.before }) }] : []));
}

function readInput(input: FileInput | undefined): { text: string; choices: FileChoices } {
  if (typeof input?.text !== "string") throw problem("text must be the content of a CSV file.");
  if (input.text.length > CSV_CHARS_MAX) throw problem("This file is too large for a list of bills. Choose one below 1 MB.");
  return { text: input.text, choices: { ...(isObj(input.columns) ? { columns: input.columns } : {}), ...(typeof input.dayFirst === "boolean" ? { dayFirst: input.dayFirst } : {}) } };
}

export function fileActions(store: Store) {
  const today = (): string => localDay(Date.now());
  const say = (cash: Cash) => (amount: number, about: boolean): string => `${about ? "about " : ""}${plainMoney(Math.round(amount * 10 ** cash.scale), cash)}`;
  function read(input: FileInput | undefined, app: { bills: Bill[]; cash: Cash }): FileRead {
    const { text, choices } = readInput(input), file = readBillsFile(text, choices, { cash: app.cash, empty: app.bills.length === 0 }, today(), store.newId);
    if (!file.columns.length) throw problem("This file is empty.");
    if (file.bills.length + file.left.length > ROWS_MAX) throw problem(`This file has more than ${ROWS_MAX.toLocaleString("en")} rows, so it is most likely not a list of bills.`);
    return file;
  }

  return {
    async "bills.export.v1"(input: { format?: "csv" | "ics" }, ctx: WorkerCtx) {
      const format = input?.format ?? "csv", day = today(), { bills, cash } = await store.readAll(ctx);
      if (format !== "csv" && format !== "ics") throw problem("format is csv or ics.");
      if (format === "ics") {
        const events = billEvents(bills, cash, day, say(cash));
        return { name: `bills-${day}.ics`, text: icsFile(events), count: events.length };
      }
      const order = new Map(bills.map((b) => [b.id, billOut(b, cash, day)] as const));
      const sorted = [...bills].sort((a, b) => { const x = order.get(a.id), y = order.get(b.id); return x && y ? byWhen(x, y) : 0; });
      return { name: `bills-${day}.csv`, text: billsCsv(sorted, cash, day), count: bills.length };
    },

    async "bills.import.preview.v1"(input: FileInput, ctx: WorkerCtx) {
      const day = today(), app = await store.readAll(ctx), file = read(input, app), plan = planBills(file, app.bills), { cash } = file;
      const rows = plan.adds.map((b) => ({ b, o: billOut(b, cash, day) })), known = plan.known;
      const missing = file.used.name < 0 || file.used.amount < 0;
      const notes = [
        file.unclosedAt ? cutShort(file.unclosedAt) : "",
        known ? (known === 1 ? "1 is already here, so it is not added again." : `${known} are already here, so they are not added again.`) : "",
        cash.code !== app.cash.code && plan.adds.length ? `Amounts will be in ${currencyOf(cash.code).name}, as in this file.` : "",
        ...plan.renamed.slice(0, 3).map(([from, to]) => `You have a bill called “${from}” with another amount, so this one is added as “${to}”.`),
        plan.renamed.length > 3 ? `${plan.renamed.length - 3} more get a number after their name for the same reason.` : "",
        file.unsaid && plan.adds.length ? `${file.unsaid === file.bills.length ? "The file does not" : `${file.unsaid} ${file.unsaid === 1 ? "row does" : "rows do"} not`} say how often they are paid, so they count as every month.` : "",
        file.undated && plan.adds.length ? `${file.undated === 1 ? "1 has" : `${file.undated} have`} no day, so the first payment is counted from today.` : "",
        plan.cut ? `${plan.cut === 1 ? "1 long name is" : `${plan.cut} long names are`} cut to 60 letters.` : "",
        file.unused.length && plan.adds.length ? `These columns do not come along: ${file.unused.slice(0, 6).map((c) => short(c, 30)).join(", ")}${file.unused.length > 6 ? ` and ${file.unused.length - 6} more` : ""}.` : "",
      ].filter(Boolean);
      return {
        adds: rows.length, message: missing ? "Choose which columns hold the name and the amount." : rows.length ? `${billsWord(rows.length)} to add.` : "Nothing to add.",
        sample: rows.slice(0, 5).map(({ b, o }) => [b.name, o.next ? dateText(o.next, day) : isCancelled(b) ? "cancelled" : "ended", o.howOften, say(cash)(o.amount, o.changesEachTime)]),
        notes, ...leftParts(plan.left, REASONS), columns: file.columns.map((c) => short(c, 60)), used: file.used, dayFirst: file.dayFirst, ...(file.dayUnclear && file.used.due >= 0 ? { dayExample: file.dayUnclear } : {}),
      };
    },

    async "bills.import.v1"(input: FileInput & { name?: string }, ctx: WorkerCtx) {
      const at = Date.now(), id = store.newId(), name = short(typeof input?.name === "string" ? input.name : "", 80) || "a file";
      for (let i = 0; i < TRIES; i++) {
        const app = await store.toChange(ctx), file = read(input, app), plan = planBills(file, app.bills);
        const known = plan.known ? ` ${plan.known === 1 ? "1 was" : `${plan.known} were`} here already.` : "";
        if (!plan.adds.length) return { id: "", added: 0, alreadyHere: plan.known, leftOut: plan.left.length, message: `Nothing was added.${known}` };
        const seen = await store.values(ctx, [store.book, IMPORTS]), moved = file.cash.code !== app.cash.code;
        const kept: Kept = { id, name, count: plan.adds.length, at, ids: plan.adds.map((b) => b.id), ...(moved ? { before: seen[store.book] ?? null } : {}) };
        // At most 300 bills, so all of it fits one write: it is there whole or not at all.
        const entries: Record<string, unknown> = Object.fromEntries(plan.adds.map((b) => [store.bill + b.id, b]));
        entries[IMPORTS] = { v: 1, files: [kept, ...readKept(seen[IMPORTS])].slice(0, IMPORTS_KEPT) };
        if (moved || !app.decided) entries[store.book] = store.writeBook(file.cash);
        if (await store.swap(ctx, seen, [store.book, IMPORTS], entries)) {
          const added = plan.adds.length;
          return { id, added, alreadyHere: plan.known, leftOut: plan.left.length, message: `Added ${billsWord(added)} from ${name}.${known}`, undo: { action: "bills.import.undo.v1", input: { id }, title: `Take back the ${billsWord(added)} from ${name}`.slice(0, 80) } };
        }
      }
      throw problem("Your bills were changed from another place at the same moment. Try again.", "conflict");
    },

    async "bills.import.undo.v1"(input: { id: string }, ctx: WorkerCtx) {
      const id = input?.id;
      for (let i = 0; i < TRIES; i++) {
        const head = await store.values(ctx, [IMPORTS, store.book]), files = readKept(head[IMPORTS]), file = files.find((f) => f.id === id);
        if (!file) throw problem("That import can no longer be taken back.", "not_found");
        const app = await store.readAll(ctx), keys = file.ids.map((x) => store.bill + x), seen = { ...head, ...(await store.values(ctx, keys)) };
        // Every change of a bill counts up from the 1 it came in with.
        const gone = keys.filter((k) => { const v = seen[k]; return isObj(v) && v.rev === 1; });
        const rest = files.filter((f) => f !== file), entries: Record<string, unknown> = { [IMPORTS]: { v: 1, files: rest } }, deleteKeys = [...gone];
        if (file.before !== undefined && gone.length === app.bills.length) { if (file.before === null) deleteKeys.push(store.book); else entries[store.book] = file.before; }
        if (!(await store.swap(ctx, seen, [IMPORTS, store.book, ...gone], entries, deleteKeys))) continue;
        const stayed = file.ids.length - gone.length;
        return { removed: gone.length, message: `${gone.length ? `Took back ${billsWord(gone.length)}` : "Nothing was taken back"} from ${file.name}.${stayed ? ` ${stayed === 1 ? "1 you changed or deleted since was left as it is." : `${stayed} you changed or deleted since were left as they are.`}` : ""}` };
      }
      throw problem("Your bills were changed from another place at the same moment. Try again.", "conflict");
    },

    async "bills.import.last.v1"(_input: Record<string, never>, ctx: WorkerCtx) {
      const [file] = readKept((await store.values(ctx, [IMPORTS]))[IMPORTS]);
      return { last: file ? { id: file.id, name: file.name, count: file.count, at: file.at } : null };
    },
  };
}
