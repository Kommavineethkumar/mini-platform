// The real Spending beside this app: its own worker on a host of its own, reached the way `ctx.invoke` reaches it. Only the actions
// this app's manifest names are there.
import { createTestHost, type TestActionHandler } from "@mini/sdk/testing";
import spendingManifest from "../../spending/manifest.json";
import spending from "../../spending/src/worker";
import manifest from "../manifest.json";

export function spendingBeside(currency = "INR") {
  const host = createTestHost({ manifest: spendingManifest, kv: { book: { v: 1, currency, scale: currency === "JPY" ? 0 : 2 } } });
  const app = { on: true, failAfter: Infinity };
  const allowed = manifest.capabilities.flatMap((c) => ("actions" in c ? c.actions ?? [] : []));
  const gone = () => Object.assign(new Error("No installed app provides that here."), { code: "not_found" });
  const answer = (action: string): TestActionHandler => async (input) => {
    if (!app.on) throw gone();
    if (action !== "spending.linked.v1" && app.failAfter-- <= 0) throw new Error("Spending did not answer.");
    return host.run(spending, action, input, { actor: { kind: "app", appId: manifest.id } });
  };
  const run = <T>(action: string, input: unknown = {}) => host.run<T>(spending, action, input);
  type Row = { id: string; date: string; what: string; amount: number; category: string; addedBy?: string };
  return {
    app, run, actions: Object.fromEntries(allowed.map((a) => [a, answer(a)])),
    /** Everything in it, oldest first: "2026-12-05 Rent 25000 Bills". */
    async rows(): Promise<string[]> { return (await run<{ entries: Row[] }>("spending.search.v1", { query: "from bills", limit: 2500 })).entries.map((e) => `${e.date} ${e.what} ${e.amount} ${e.category}`).reverse(); },
    async entries(): Promise<Row[]> { return (await run<{ entries: Row[] }>("spending.search.v1", { query: "bills" })).entries; },
  };
}
