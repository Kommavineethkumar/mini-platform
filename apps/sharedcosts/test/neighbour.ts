// The real Spending beside this app: its own worker on a host of its own, reached the way `ctx.invoke` reaches it. Only the actions
// this app's manifest names are there.
import { createTestHost, type TestActionHandler } from "@mini/sdk/testing";
import spendingManifest from "../../spending/manifest.json";
import spending from "../../spending/src/worker";
import manifest from "../manifest.json";

export function spendingBeside(currency = "INR") {
  const host = createTestHost({ manifest: spendingManifest, kv: { book: { v: 1, currency, scale: 2 } } });
  const app = { on: true, failAfter: Infinity };
  const allowed = manifest.capabilities.flatMap((c) => ("actions" in c ? c.actions ?? [] : []));
  const gone = () => Object.assign(new Error("No installed app provides that here."), { code: "not_found" });
  const answer = (action: string): TestActionHandler => async (input) => {
    if (!app.on) throw gone();
    if (action !== "spending.linked.v1" && app.failAfter-- <= 0) throw new Error("Spending did not answer.");
    return host.run(spending, action, input, { actor: { kind: "app", appId: manifest.id } });
  };
  const run = <T>(action: string, input: unknown = {}) => host.run<T>(spending, action, input);
  type Row = { id: string; date: string; what: string; amount: number; category: string; note?: string };
  const entries = async (): Promise<Row[]> => (await run<{ entries: Row[] }>("spending.search.v1", { query: "from shared costs", limit: 2500 })).entries;
  return {
    app, run, entries, actions: Object.fromEntries(allowed.map((a) => [a, answer(a)])),
    /** Everything this app wrote, oldest first: "2026-12-20 Dinner 312.5". */
    async rows(): Promise<string[]> { return (await entries()).map((e) => `${e.date} ${e.what} ${e.amount}`).reverse(); },
  };
}
