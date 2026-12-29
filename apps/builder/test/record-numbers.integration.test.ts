// Numbers for the shared records of an app made in Builder, with a real Portal and a real Mini for each person. Skipped without
// MINI_E2E_BINARY (tools/e2e/two-people.ts says how to run it).
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { openTeamRecords, type RecordStore, type TeamRecords } from "../../../sdk/js/src/teamRecords";
import { team, until } from "../../../tools/e2e/two-people";
import { withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import { installPackage } from "../src/core/package";

const APP = "local.invoices";
/** The private side is not what this test is about. */
const nothing: RecordStore = { load: async () => [], set: async () => {}, remove: async () => {}, subscribe: () => () => {}, readOnly: false };
const html = `<!doctype html><html><head><title>Invoices</title></head><body><main></main><script type="application/json" data-mini-tables>${JSON.stringify({ invoices: { one: "invoice", title: "client", fields: { number: "numbered: INV-0001", client: "text!" } } })}</script><script>mini.table("invoices").all();</script></body></html>`;

it.skipIf(!process.env.MINI_E2E_BINARY)("numbers for shared records are given once, to two who add at the same moment, to one who was offline and to one who may only add", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [] }), opened: TeamRecords[] = [];
  const dir = mkdtempSync(join(tmpdir(), "numbers-")), file = join(dir, "invoices.minipkg");
  try {
    writeFileSync(file, installPackage(withApp({ ...draftOf("focus"), id: APP, name: "Invoices" }, { html, header: { name: "Invoices", description: "Invoices.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} })));
    for (const who of ["Asha", "Ben"]) await t.of(who).install(file);
    const open = async (who: string) => {
      const p = t.of(who), m = await p.mini(APP);
      const r = await openTeamRecords({
        kv: m.kv, scope: () => m.collab.scope(), workspace: () => p.context.workspace, appId: () => APP, onScope: () => () => {},
        request: (method, path, body) => m.request(method, path, body), hostEvent: (type, cb) => m.on(type, cb),
      }, { key: "k5z9", tables: ["invoices"], mine: () => nothing, numbers: { invoices: { lead: "INV-", width: 4, first: 1 } } });
      opened.push(r);
      await r.checked;
      return r;
    };
    const asha = await open("Asha"), ben = await open("Ben");
    await asha.share({ copy: false });
    await until("the shared records", () => ben.state().shared);
    await ben.join();
    const numbers = async (r: TeamRecords) => (await r.store("invoices").load()).map((x) => String(x.value["~:no"] ?? "")).sort();
    const want = (n: number) => Array.from({ length: n }, (_, i) => `INV-${String(i + 1).padStart(4, "0")}`);
    await Promise.all([asha, ben].flatMap((r, p) => [1, 2, 3, 4, 5].map((n) => r.store("invoices").set(`${p}-${n}`, { client: `C${n}`, createdAt: Date.now() + n }))));
    for (const r of [asha, ben]) await until("ten numbers", async () => (await numbers(r)).join() === want(10).join(), 40_000);
    const byId = async (r: TeamRecords) => Object.fromEntries((await r.store("invoices").load()).map((x) => [x.id, x.value["~:no"]]));
    expect(await byId(ben)).toEqual(await byId(asha));
    // One that is removed takes its number with it.
    const last = Object.entries(await byId(asha)).find(([, n]) => n === "INV-0010")?.[0] ?? "";
    await asha.store("invoices").remove(last);
    await ben.store("invoices").set("next", { client: "Next", createdAt: Date.now() });
    await until("the next number", async () => (await byId(asha)).next === "INV-0011", 40_000);
    // Written with no connection: no number until it is back, and then the one that is free.
    await t.of("Ben").offline();
    await ben.store("invoices").set("train", { client: "From the train", createdAt: Date.now() }).catch(() => {});
    await asha.store("invoices").set("desk", { client: "At the desk", createdAt: Date.now() });
    await until("Asha's number", async () => (await byId(asha)).desk === "INV-0012", 40_000);
    expect((await byId(ben)).train).toBeUndefined();
    await t.of("Ben").online();
    for (const r of [asha, ben]) await until("the number of the one from the train", async () => (await byId(r)).train === "INV-0013", 60_000);
    // From now on everybody else may add, and change only what is theirs.
    await asha.setRole({ can: "add" });
    await until("Ben's new role", () => ben.may("add", "invoices") && !ben.may("edit", "invoices", "desk"), 40_000);
    await ben.store("invoices").set("mine", { client: "Ben's own", createdAt: Date.now() });
    for (const r of [asha, ben]) await until("the number of Ben's own", async () => (await byId(r)).mine === "INV-0014", 40_000);
  } finally { for (const r of opened) r.close(); await t.end(); rmSync(dir, { recursive: true, force: true }); }
}, 180_000);
