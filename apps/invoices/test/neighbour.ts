// The real Spending beside this app: its own worker on a host of its own, reached the way `ctx.invoke` reaches it. Only the actions
// this app's manifest names are there.
import { createTestHost, type TestActionHandler } from "@mini/sdk/testing";
import spendingManifest from "../../spending/manifest.json";
import spending from "../../spending/src/worker";
import manifest from "../manifest.json";

export function spendingBeside(currency = "EUR") {
  const host = createTestHost({ manifest: spendingManifest, kv: { book: { v: 1, currency, scale: 2 } } });
  const app = { on: true, /** From before it took money in from other apps. */ old: false, asked: [] as string[] };
  const allowed = manifest.capabilities.flatMap((c) => ("actions" in c ? c.actions ?? [] : [])).filter((a) => a.startsWith("spending."));
  const answer = (action: string): TestActionHandler => async (input) => {
    app.asked.push(action);
    if (!app.on) throw Object.assign(new Error("No installed app provides that here."), { code: "not_found" });
    const { income, ...known } = input as { income?: boolean };
    return host.run(spending, action, app.old ? known : { ...known, ...(income === undefined ? {} : { income }) }, { actor: { kind: "app", appId: manifest.id } });
  };
  type Row = { id: string; date: string; what: string; amount: number };
  const run = <T>(action: string, input: unknown = {}) => host.run<T>(spending, action, input);
  const income = async (): Promise<Row[]> => (await run<{ entries: Row[] }>("spending.income.list.v1", { year: 2026 })).entries;
  return {
    app, run, income, actions: Object.fromEntries(allowed.map((a) => [a, answer(a)])),
    /** The money that came in, newest first: "2026-12-05 Acorn, invoice 2026-001 40". */
    rows: async (): Promise<string[]> => (await income()).map((e) => `${e.date} ${e.what} ${e.amount}`),
  };
}
