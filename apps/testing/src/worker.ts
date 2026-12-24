// Tests without its view: running a saved collection for the person, and the lists and the widget Mini draws. It reads what the
// view saved (which holds no secret) and sends through the same code the view does (core/run.ts).
//
// Agents get none of it for now: what someone tests, and a press that reaches a server, are the person's own (`forPerson`).
import type { LauncherAnswer } from "@mini/types";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { noteRun } from "./core/history";
import { isPractice, practiceShop } from "./core/practice";
import { nameFor } from "./core/address";
import { type Outcome, runAll, summary } from "./core/run";
import { changeBook, loadBooks, loadCollections, loadValues } from "./core/store";
import { APP_ID, type Collection, type WireAnswer, newId } from "./core/types";
import { type Row, collectionsList, resultsList, setsScreen, testsWidget } from "./core/widgets";

export interface RunInput { collection: string }
export interface RunOutput { message: string; passed: number; total: number; ok: boolean; requests: { name: string; passed: boolean }[] }
export type TestingActions = {
  "testing.collections.v1": { input: Record<string, never>; output: ReturnType<typeof collectionsList> };
  "testing.results.v1": { input: Record<string, never>; output: ReturnType<typeof resultsList> };
  "testing.run.v1": { input: RunInput; output: RunOutput };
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
const named = (c: Collection) => c.requests.map((r) => ({ id: r.id, name: r.name || nameFor(r.url) }));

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
    const id = typeof input?.collection === "string" ? input.collection : "", c = (await loadCollections(ctx.cap)).find((x) => x.id === id);
    if (!c) throw Object.assign(new Error("That collection is not in Tests any more."), { code: "not_found" });
    if (!c.requests.length) throw Object.assign(new Error(`${c.name} has no requests yet. Open Tests to add one.`), { code: "invalid_input" });
    const values = await loadValues(ctx.cap), set = values.sets.find((s) => s.id === values.active) ?? values.sets[0], shop = practiceShop();
    const res = await runAll(c, set, { now: () => Date.now(), send: async (w) => (isPractice(w.url) ? shop(w) : ctx.cap<WireAnswer>("net.fetch", "request", w)) });
    await changeBook(ctx.cap, c, (b) => noteRun(b, c, res, newId("u"), values.sets.length > 1 ? set?.name : undefined));
    const names = named(c), ok = (o: Outcome) => o.state === "passed", passed = res.outcomes.filter(ok).length;
    return { message: `${c.name}: ${summary(names, res.outcomes)}`, passed, total: c.requests.length, ok: passed === c.requests.length, requests: res.outcomes.map((o) => ({ name: names.find((n) => n.id === o.id)?.name ?? "Request", passed: ok(o) })) };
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
