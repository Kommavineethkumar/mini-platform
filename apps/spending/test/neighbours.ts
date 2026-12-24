// The real Bills and Shared costs beside this app: each its own worker on a host of its own, reached the way `ctx.invoke` reaches
// them. They write into this app as they do in Mini, and only the actions each manifest names are there.
import { createTestHost, type TestActionHandler } from "@mini/sdk/testing";
import billsManifest from "../../bills/manifest.json";
import bills, { type Actions as Bills } from "../../bills/src/worker";
import sharedManifest from "../../sharedcosts/manifest.json";
import shared, { type Actions as Shared } from "../../sharedcosts/src/worker";
import manifest from "../manifest.json";
import spending, { type Actions } from "../src/worker";

type Worker = Parameters<ReturnType<typeof createTestHost>["run"]>[0];
interface App { manifest: typeof billsManifest | typeof sharedManifest | typeof manifest; worker: Worker }
const allowed = (m: App["manifest"]): string[] => m.capabilities.flatMap((c) => ("actions" in c ? c.actions ?? [] : []));

/** Three apps that reach each other, on the 20th of December 2026. */
export function threeApps(money: { spending?: string; bills?: string } = {}) {
  const off = new Set<string>(), now = new Date(2026, 11, 20, 10);
  const refuse = (code: string, message: string) => Object.assign(new Error(message), { code });
  const reach = (from: App["manifest"]): Record<string, TestActionHandler> => Object.fromEntries(allowed(from).map((action) => [action, async (input) => {
    const to = action.startsWith("bills.") ? "bills" : action.startsWith("sharedcosts.") ? "shared" : action.startsWith("spending.") ? "spending" : "";
    if (!to || off.has(to)) throw refuse("not_found", "No installed app provides that here.");
    if (off.has(`${to}:no`)) throw refuse("capability_not_granted", "Not allowed.");
    return hosts[to as keyof typeof hosts].run({ bills, shared, spending }[to as "bills"] as Worker, action, input, { actor: { kind: "app", appId: from.id } });
  }]));
  const book = (currency: string) => ({ book: { v: 1, currency, scale: currency === "JPY" ? 0 : 2 } });
  const hosts = {
    spending: createTestHost({ manifest, now, kv: money.spending === "" ? {} : book(money.spending ?? "INR"), actions: reach(manifest) }),
    bills: createTestHost({ manifest: billsManifest, now, kv: book(money.bills ?? "INR"), actions: reach(billsManifest) }),
    shared: createTestHost({ manifest: sharedManifest, now, actions: reach(sharedManifest) }),
  };
  const restore = hosts.spending.clock.install();
  return {
    off, hosts, restore,
    spend: <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]) => hosts.spending.run(spending, action, input) as Promise<Awaited<Actions[K]["output"]>>,
    bill: <K extends keyof Bills & string>(action: K, input: Bills[K]["input"]) => hosts.bills.run(bills, action, input) as Promise<Awaited<Bills[K]["output"]>>,
    share: <K extends keyof Shared & string>(action: K, input: Shared[K]["input"]) => hosts.shared.run(shared, action, input) as Promise<Awaited<Shared[K]["output"]>>,
  };
}
