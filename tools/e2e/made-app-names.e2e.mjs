// A teammate named with "@" in a note of a record that an app made in Builder shares (docs/design/made-app-links.md, "Named in a
// note"), for real: one `mini portal`, Mini's own window for Asha, and Ben and Priya on headless hosts. Asha writes notes the way the
// app does; what the Portal then holds for Ben and Priya is read as them.
//   pnpm build && cargo build -p mini && xvfb-run -a -s "-screen 0 1440x900x24" node tools/e2e/made-app-names.e2e.mjs
// Not exercised: the press on the notice, and the app's own form (its write is made with the same SDK).
import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadTs } from "../team-window.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
process.env.MINI_E2E_BINARY ??= join(root, "target/debug/mini");
const APP = "acme.garden", tmp = mkdtempSync(join(tmpdir(), "mini-app-names-"));
const TABLES = { customers: { one: "customer", title: "name", fields: { name: "text!", stage: "choice: New | Regular", notes: "long" } } };
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Garden care</title></head><body><main class="page"><h1>Garden care</h1><ul id="list" class="list"></ul></main>
<script type="application/json" data-mini-tables>${JSON.stringify(TABLES)}</script><script>mini.table("customers").onChange(() => {});</script></body></html>`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const must = (ok, message) => { if (!ok) throw new Error(message); };
let failed = 0;
const check = async (name, fn) => { const t = Date.now(); try { await fn(); console.log(`ok   ${name} (${Date.now() - t} ms)`); } catch (e) { failed++; console.log(`FAIL ${name}: ${e.message}`); } };

/** The package Builder itself makes. */
async function makePackage() {
  const vite = await import(createRequire(join(root, "apps/builder/package.json")).resolve("vite").replace(/index\.cjs$/, "dist/node/index.js"));
  const server = await vite.createServer({ configFile: false, root: join(root, "apps/builder"), logLevel: "error", server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } });
  try {
    const { installPackage } = await server.ssrLoadModule("/src/core/package.ts");
    const { withApp } = await server.ssrLoadModule("/src/core/app/history.ts");
    const { draftOf } = await server.ssrLoadModule("/src/core/blueprints.ts");
    const app = { html: PAGE, header: { name: "Garden care", description: "Customers.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} };
    const file = join(tmp, "garden.minipkg");
    writeFileSync(file, installPackage(withApp({ ...draftOf("focus"), id: APP, name: "Garden care", publisherId: "acme", publisherName: "Acme" }, app)));
    return file;
  } finally { await server.close(); }
}

let t;
try {
  const file = await makePackage();
  const { team } = await loadTs("tools/e2e/two-people.ts");
  t = await team({ people: [{ name: "Asha", window: true }, "Ben", "Priya"], apps: [] });
  const asha = t.of("Asha"), ben = t.of("Ben"), priya = t.of("Priya");
  await asha.call("PUT", "/settings", { onboarding: { done: true } });
  for (const p of [asha, ben, priya]) await p.install(file);
  const actions = await asha.call("GET", "/actions"), of = (actions.actions ?? actions).find((a) => a.appId === APP && a.output?.["x-record"]);
  const key = of?.output["x-record"].team;
  must(key, "the app says no team for its records");
  const own = (await asha.mini(APP)).collab, room = await own.room(`${key}.t-customers`), MADE = Date.now();
  // What the app writes when its records are shared: from then on the Portal keeps what a record was.
  await (await own.room(`${key}.sharing`)).update("sharing", { on: true, by: { id: asha.id, name: "Asha" }, at: MADE });
  const record = (id, notes, more = {}) => ({ id, name: `Customer ${id}`, stage: "New", notes, createdAt: MADE, updatedAt: Date.now(), addedBy: "Asha", addedById: asha.id, ...more });
  /** What came to somebody from these notes: every message of theirs that says a field's name first. */
  const got = async (p) => {
    const all = (await p.call("GET", `/portal/${p.account}/orgs/${encodeURIComponent(t.org)}/conversations`)).conversations, out = [];
    for (const c of all) for (const m of (await p.call("GET", `/portal/${p.account}/orgs/${encodeURIComponent(t.org)}/conversations/${encodeURIComponent(c.id)}/messages`)).messages ?? []) if (/Notes: /.test(m.body)) out.push({ kind: c.kind, title: c.title, body: m.body });
    return out;
  };
  /** The notices the Portal keeps for somebody. */
  const inbox = async (p) => (await p.call("GET", `/portal/${p.account}/orgs/${encodeURIComponent(t.org)}/notifications`)).notifications ?? [];
  const until = async (what, fn, ms = 25_000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await wait(500); } };
  await wait(6000);

  await check("Ben, named in a note, hears of it once, and Priya does not", async () => {
    await room.update("c1", record("c1", "Ask @Ben about the gate."));
    await until("Ben's message", async () => (await got(ben)).length > 0);
    const [m] = await got(ben), rows = await inbox(ben);
    console.log(`     ${JSON.stringify(m)}\n     ${JSON.stringify(rows.map((r) => [r.kind, r.title, r.body]))}`);
    must(m.body.includes(`@{user:${ben.id}}`), "the message does not name Ben");
    must(rows.length === 1, `Ben has ${rows.length} notices`);
    must((await inbox(priya)).length === 0, "Priya was told");
  });
  await check("the same words saved again, and another field changed, tell nobody", async () => {
    await room.update("c1", record("c1", "Ask @Ben about the gate."));
    await room.update("c1", record("c1", "Ask @Ben about the gate.", { stage: "Regular" }));
    await wait(9000);
    must((await got(ben)).length === 1 && (await inbox(ben)).length === 1, "Ben was told again");
  });
  await check("Priya, added to the same note, hears of it, and Ben does not hear again", async () => {
    await room.update("c1", record("c1", "Ask @Ben about the gate. @Priya has the key."));
    await until("Priya's notice", async () => (await inbox(priya)).length === 1);
    await wait(3000);
    must((await inbox(ben)).length === 1, `Ben has ${JSON.stringify((await inbox(ben)).map((r) => r.body))}`);
  });
  await check("one note that names both: each has one notice, and nobody a second one of the same record", async () => {
    await room.update("c2", record("c2", "- @Ben and @Priya, please call them together."));
    await until("their notices", async () => (await inbox(ben)).length > 1 && (await inbox(priya)).length > 1);
    await wait(3000);
    for (const p of [ben, priya]) must((await inbox(p)).length === 2, `${p.name} has ${JSON.stringify((await inbox(p)).map((r) => r.body))}`);
  });
  await check("kept to chosen people: Ben, who may open the records, is told directly, and Priya, who may not, hears nothing", async () => {
    const sharing = await own.room(`${key}.sharing`);
    await sharing.update("roles", { all: "none", owner: { id: asha.id, name: "Asha" } });
    await sharing.update(`role-${ben.id}`, { can: "edit", name: "Ben" });
    await room.update("c3", record("c3", "@Ben and @Priya, a quiet word."));
    await until("Ben's notice", async () => (await inbox(ben)).length > 2);
    await wait(3000);
    const last = (await inbox(ben))[0];
    console.log(`     ${JSON.stringify([last.title, last.body])}`);
    must((await inbox(priya)).length === 2 && !JSON.stringify(await got(priya)).includes("quiet word"), "Priya was told");
  });
} catch (e) { failed++; console.log(`FAIL setup: ${e.stack}`); }
finally { await t?.end(); rmSync(tmp, { recursive: true, force: true }); }
console.log(failed ? `${failed} failed` : "All passed");
process.exit(failed ? 1 : 0);
