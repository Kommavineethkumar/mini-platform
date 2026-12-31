// The real Spending beside Cookbook: its own worker on a host of its own, reached the way `ctx.invoke` reaches it. Only the actions
// that Cookbook's manifest names are there.
import { createTestHost, type TestActionHandler } from "@mini/sdk/testing";
import spendingManifest from "../../spending/manifest.json";
import spending from "../../spending/src/worker";
import manifest from "../manifest.json";

export function spendingBeside(currency = "EUR") {
  const host = createTestHost({ manifest: spendingManifest, kv: { book: { v: 1, currency, scale: currency === "JPY" ? 0 : 2 } } });
  /** `loses`: Spending does what it is asked, and its answer to an entry never arrives. */
  const app = { on: true, loses: false };
  const allowed = manifest.capabilities.flatMap((c) => ("actions" in c ? c.actions ?? [] : [])).filter((a) => a.startsWith("spending."));
  const answer = (action: string): TestActionHandler => async (input) => {
    if (!app.on) throw Object.assign(new Error("No installed app provides that here."), { code: "not_found" });
    const out = await host.run(spending, action, input, { actor: { kind: "app", appId: manifest.id } });
    if (app.loses && action === "spending.add.v1") throw new Error("Spending did not answer.");
    return out;
  };
  const run = <T>(action: string, input: unknown = {}) => host.run<T>(spending, action, input);
  type Row = { id: string; date: string; what: string; amount: number; currency: string; category: string };
  const entries = async (): Promise<Row[]> => (await run<{ entries: Row[] }>("spending.search.v1", { query: "groceries", limit: 100 })).entries;
  return { app, run, entries, actions: Object.fromEntries(allowed.map((a) => [a, answer(a)])), rows: async (): Promise<string[]> => (await entries()).map((e) => `${e.date} ${e.what} ${e.amount} ${e.currency} ${e.category}`) };
}
