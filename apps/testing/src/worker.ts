// Tests without its view: running a saved collection for the person, and the lists and the widget Mini draws. It reads what the
// view saved (which holds no secret) and sends through the same code the view does (core/run.ts).
//
// Page checks in a collection are run by the Browser, asked with the person's own press behind the call (core/pages.ts).
//
// Agents get none of it for now: what someone tests, and a press that reaches a server, are the person's own (`forPerson`).
import type { LauncherAnswer } from "@mini/types";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { noteRun } from "./core/history";
import { isPractice, practiceShop } from "./core/practice";
import { labelOf } from "./core/address";
import { sender } from "./core/older";
import { type Invoke, pageRunner } from "./core/pages";
import { type Deps, type Outcome, runAll, summary } from "./core/run";
import { overAll, runRows, saysRows } from "./core/rows";
import { changeBook, changeWatch, dropTime, loadBooks, loadCollections, loadTables, loadValues, loadWatches, saveTable } from "./core/store";
import { APP_ID, type Collection, type WireAnswer, newId } from "./core/types";
import { runWatch } from "./core/watch";
import { type Row, collectionsList, findCollection, noCollection, resultsList, setsScreen, testsWidget } from "./core/widgets";

export interface RunInput { collection: string }
export interface RunOutput { message: string; passed: number; total: number; ok: boolean; requests: { name: string; passed: boolean }[] }
export type TestingActions = {
  "testing.collections.v1": { input: Record<string, never>; output: ReturnType<typeof collectionsList> };
  "testing.results.v1": { input: Record<string, never>; output: ReturnType<typeof resultsList> };
  "testing.run.v1": { input: RunInput; output: RunOutput };
  "testing.watch.run.v1": { input: { collection: string }; output: { ran: boolean; told: boolean } };
  "testing.launcher.sets.v1": { input: Record<string, never>; output: LauncherAnswer };
  "testing.widget.tests.v1": { input: { limit?: number }; output: ReturnType<typeof testsWidget> };
};

type Who = { kind?: string; appId?: string } | undefined;
/** The person (the shell, a widget, the command line), Mini itself, or this app's own view, with no agent's run behind the call. */
export const forPerson = (actor: Who, task: unknown): boolean => !(typeof task === "string" && task) && (actor?.kind === "user" || actor?.kind === "system" || (actor?.kind === "app" && actor.appId === APP_ID));
const byAgent = (actor: Who, task: unknown): boolean => actor?.kind === "agent" || actor?.kind === "external" || (typeof task === "string" && task !== "");

const refused = (message: string): Error => Object.assign(new Error(message), { code: "forbidden" });
function need(ctx: WorkerCtx, what: string): void {
  if (forPerson(ctx.actor as Who, ctx.task)) return;
  throw refused(byAgent(ctx.actor as Who, ctx.task) ? `Agents cannot ${what} yet. Ask the person to open Tests.` : `Other apps cannot ${what} yet. Open Tests to do it.`);
}

const rows = async (ctx: WorkerCtx): Promise<Row[]> => {
  const list = await loadCollections(ctx.cap), books = await loadBooks(ctx.cap, list.map((c) => c.id));
  return list.map((c) => ({ c, book: books[c.id] ?? { runs: [], last: {} } }));
};
const named = (c: Collection) => c.requests.map((r) => ({ id: r.id, name: labelOf(r) }));

export default defineWorker<TestingActions>({
  async "testing.collections.v1"(_input, ctx) {
    need(ctx, "read your tests");
    return collectionsList(await loadCollections(ctx.cap));
  },

  async "testing.results.v1"(_input, ctx) {
    need(ctx, "read your test results");
    return resultsList(await rows(ctx), Date.now());
  },

  async "testing.run.v1"(input, ctx) {
    need(ctx, "run your tests");
    const all = await loadCollections(ctx.cap), c = findCollection(all, typeof input?.collection === "string" ? input.collection : "");
    if (!c) throw Object.assign(new Error(noCollection(all)), { code: "not_found" });
    if (!c.requests.length) throw Object.assign(new Error(`${c.name} has no requests yet. Open Tests to add one.`), { code: "invalid_input" });
    const values = await loadValues(ctx.cap), set = values.sets.find((s) => s.id === values.active) ?? values.sets[0], shop = practiceShop(), mini = sender(ctx.cap), invoke: Invoke = (a, i) => ctx.invoke(a, i), now = () => Date.now();
    const deps: Deps = { now, send: async (w) => (isPractice(w.url) ? shop(w) : mini<WireAnswer>(w)), page: pageRunner(invoke, { now, wait: (ms) => new Promise((r) => setTimeout(r, ms)) }), fillChecks: ctx.settings?.labsRows === true }, setName = values.sets.length > 1 ? set?.name : undefined;
    // Labs, "Run once for each row": the same run the view does for a collection with a table.
    const table = deps.fillChecks ? (await loadTables(ctx.cap, [c.id]))[c.id]?.table : undefined;
    if (table) {
      const outcomes = new Map<string, Outcome>(), grid = await runRows(c, table, set, deps, { cell: (i, j, { answer: _large, ...o }) => { if (o.state !== "passed") outcomes.set(`${i}:${j}`, o); }, stopped: () => false }), all = overAll(outcomes, c, grid.cells, grid.at), { set: _named, ...kept } = grid;
      await saveTable(ctx.cap, c.id, { table, last: { ...kept, ...(setName ? { set: setName } : {}) } });
      await changeBook(ctx.cap, c, (b) => noteRun(b, c, { outcomes: all, ms: grid.ms, at: grid.at, stopped: false, kept: {} }, newId("u"), setName));
      const { head, rest } = saysRows(table, grid.cells, named(c).map((n) => n.name)), passed = all.filter((o) => o.state === "passed").length;
      return { message: `${c.name}: ${head}${rest ? ` ${rest}` : ""}`, passed, total: c.requests.length, ok: passed === c.requests.length, requests: all.map((o) => ({ name: named(c).find((n) => n.id === o.id)?.name ?? "Request", passed: o.state === "passed" })) };
    }
    const res = await runAll(c, set, deps);
    await changeBook(ctx.cap, c, (b) => noteRun(b, c, res, newId("u"), setName));
    const names = named(c), ok = (o: Outcome) => o.state === "passed", passed = res.outcomes.filter(ok).length;
    return { message: `${c.name}: ${summary(names, res.outcomes)}`, passed, total: c.requests.length, ok: passed === c.requests.length, requests: res.outcomes.map((o) => ({ name: names.find((n) => n.id === o.id)?.name ?? "Request", passed: ok(o) })) };
  },

  // Labs, "Run by itself": called by Mini's schedule as this app, and by nobody else. Whether to tell is worked out in core/watch.ts.
  async "testing.watch.run.v1"(input, ctx) {
    const who = ctx.actor as Who, id = typeof input?.collection === "string" ? input.collection : "", none = { ran: false, told: false };
    if (who?.kind !== "app" || who.appId !== APP_ID || ctx.task) throw refused("Only Mini's own schedule does this, at the times you chose in Tests.");
    const c = (await loadCollections(ctx.cap)).find((x) => x.id === id), w = c ? (await loadWatches(ctx.cap, [id]))[id] : undefined;
    // Turned off in Labs, deleted, or stopped: the time goes too, and the view sets it again when it is wanted again.
    if (!c || !w || w.stopped || ctx.settings?.labsWatchTests !== true) { await dropTime(ctx.cap, id); return none; }
    const values = await loadValues(ctx.cap), set = w.set ? values.sets.find((s) => s.id === w.set) : undefined, shop = practiceShop(), mini = sender(ctx.cap);
    const res = await runWatch(c, set, w, { now: () => Date.now(), fillChecks: ctx.settings.labsRows === true, send: async (x) => (isPractice(x.url) ? shop(x) : mini<WireAnswer>(x)) }, (ms) => new Promise((r) => setTimeout(r, ms)));
    if (!(await changeWatch(ctx.cap, id, w, res.watch))) return none;
    if (res.watch.stopped) await dropTime(ctx.cap, id);
    const { result } = res;
    // Every run in the list would push a person's own out of it: only a change is a run there, the rest refresh the marks.
    if (result) await changeBook(ctx.cap, c, (b) => noteRun(b, c, { ...result, stopped: !res.changed }, newId("u"), values.sets.length > 1 ? set?.name : undefined));
    if (res.notice) await ctx.cap("notify", "toast", { text: res.notice.text, action: "Open", view: { viewId: "main", params: { collection: id } }, deliver: true, ...(res.notice.bad ? { tone: "error" } : {}) });
    return { ran: !!result, told: !!res.notice };
  },

  async "testing.launcher.sets.v1"(_input, ctx) {
    need(ctx, "read your tests");
    return setsScreen(await rows(ctx), Date.now());
  },

  async "testing.widget.tests.v1"(input, ctx) {
    const list = byAgent(ctx.actor as Who, ctx.task) ? [] : await rows(ctx);
    return testsWidget(list, Date.now(), APP_ID, Math.max(1, Math.min(20, Number(input?.limit) || 6)));
  },
});
