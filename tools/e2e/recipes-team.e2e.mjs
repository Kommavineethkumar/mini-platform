// Recipes a team shares, for real: one `mini portal` and four `mini serve` hosts. Sam and Kim are members, Lee may only look, and Ada
// works alone. First the app's own room code (apps/recipes/src/teamRecipes.ts) runs in Node on each host through the real SDK; then
// Recipes is opened in the real shell in Chromium: Sam shares a recipe, Kim adds a copy and runs it, Sam shares a newer version, Kim
// takes it, and Sam stops. Without a browser the second part is skipped and the exit code is 2.
//   CHROME=/path/to/chromium node tools/e2e/recipes-team.e2e.mjs [--binary target/debug/mini] [--out DIR]
// Needs packages/.local/dev.mini.{recipes,notes}.minipkg (node tools/build-js.mjs).
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const val = (name, or) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : or; };
const binary = resolve(val("--binary", process.env.MINI_E2E_BINARY ?? join(root, "target/debug/mini")));
const out = resolve(val("--out", join(tmpdir(), "mini-recipes-team")));
const APP = "dev.mini.recipes", files = [APP, "dev.mini.notes"].map((id) => join(root, "packages/.local", `${id}.minipkg`));
for (const f of files) if (!existsSync(f)) { console.error(`${f} is missing: run node tools/build-js.mjs`); process.exit(2); }
const tmp = mkdtempSync(join(tmpdir(), "mini-recipes-team-"));
mkdirSync(out, { recursive: true });

const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const until = async (what, fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { let v, e; try { v = await fn(); } catch (x) { e = x; } if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}${e ? `: ${e.message}` : ""}`); await new Promise((r) => setTimeout(r, 100)); } };
const must = (ok, message) => { if (!ok) throw new Error(message); };
const refused = async (go) => { try { await go(); } catch (e) { return e.message; } throw new Error("it was let through"); };
const procs = [];
function mini(args, home) {
  mkdirSync(home, { recursive: true });
  const p = spawn(binary, args, { env: { ...process.env, MINI_KEYSTORE: "keyfile", MINI_HOME: home, MINI_LOG_DIR: join(home, "logs") }, stdio: ["ignore", "pipe", "pipe"] });
  p.text = "";
  for (const s of [p.stdout, p.stderr]) s.on("data", (d) => { p.text += d; });
  procs.push(p);
  return p;
}
const end = (p) => new Promise((r) => { if (p.exitCode !== null || p.signalCode) return r(); p.once("exit", r); p.kill("SIGTERM"); setTimeout(() => p.kill("SIGKILL"), 5000).unref(); });
const json = async (method, url, token, body) => {
  const r = await fetch(url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${new URL(url).pathname}: ${r.status} ${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : null;
};
class NoBrowser extends Error {}
let failed = 0, skipped = "";
const check = async (name, fn) => { const t = Date.now(); try { await fn(); console.log(`ok   ${name} (${Date.now() - t} ms)`); } catch (e) { failed++; console.log(`FAIL ${name}: ${e.message}`); } };

const portal = { data: join(tmp, "portal"), port: await freePort() };
portal.url = `http://127.0.0.1:${portal.port}`;
const startPortal = async () => { portal.p = mini(["portal", "--data", portal.data, "--listen", `127.0.0.1:${portal.port}`], join(tmp, "portal-home")); await until("the portal", () => /Mini portal running at/.test(portal.p.text)); };
const pcall = (method, path, token, body) => json(method, `${portal.url}/portal/v1${path}`, token, body);

let browser, operator;
/** One person's Mini with Recipes, and Notes for its step. Without `team` they have no account and work alone. */
async function person(name, team) {
  const dir = join(tmp, name), port = await freePort(), url = `http://127.0.0.1:${port}`;
  const p = mini(["serve", "--dev", "--port", String(port), "--profile", join(dir, "profile")], dir);
  await until(`${name}'s Mini`, () => /Mini host running/.test(p.text));
  const token = (await json("GET", `${url}/api/v1/dev/shell-token`)).token;
  const call = (method, path, body) => json(method, `${url}/api/v1${path}`, token, body);
  if (team) {
    const account = await call("POST", "/accounts", { portalUrl: portal.url, ...team.invite });
    if (team.role) {
      const m = (await pcall("GET", `/orgs/${team.org}/members`, operator)).members.find((x) => (x.email ?? x.user?.email) === team.invite.email);
      await pcall("POST", `/workspaces/${team.ws}/members`, operator, { userId: m.userId ?? m.user?.id, role: team.role });
    }
    await call("PUT", "/contexts/active", { account: account.id, org: team.org, workspace: `${account.id}/${team.ws}` });
  }
  for (const path of files) {
    const r = await call("POST", "/apps/install", { source: { kind: "file", path } });
    if (r.status === "review") await call("POST", "/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
  }
  const save = (recipe) => call("POST", "/actions/invoke", { action: "recipes.save.v1", input: { recipe } });
  return { name, url, call, save };
}

/** The app's room code and the SDK under it, bundled for Node. */
async function loadRecipes() {
  const esbuild = createRequire(createRequire(join(root, "package.json")).resolve("vite"))("esbuild");
  const contents = `export * from "../../apps/recipes/src/teamRecipes.ts"; export { validateRecipe } from "../../apps/recipes/src/core.ts"; export { createCollabRoom } from "./src/collab.ts"; export { HostClient, readJson } from "./src/http.ts"; export { EventsSocket } from "./src/events.ts"; export { makeKv } from "./src/caps.ts"; export { collabScopeKey, effectiveRole, capabilitiesFor } from "@mini/types";`;
  const built = await esbuild.build({ stdin: { contents, resolveDir: join(root, "sdk/js"), loader: "ts" }, bundle: true, format: "esm", platform: "node", write: false, logLevel: "silent", alias: { "@mini/sdk/runs": join(root, "sdk/js/src/runs.ts"), "@mini/sdk": join(root, "sdk/js/src/index.ts") } });
  const at = join(tmp, "recipes-room.mjs");
  writeFileSync(at, built.outputFiles[0].text);
  return import(pathToFileURL(at).href);
}
/** The shared recipes as the app opens them in this person's active workspace; the scope is built as the shell's scopeFor() builds it. */
async function sharedOf(lib, { url, call }) {
  const appToken = (await call("POST", `/apps/${APP}/token`, {})).token;
  const tree = await call("GET", "/contexts"), at = tree.active;
  const acct = tree.accounts.find((x) => x.id === at.account), org = acct.orgs.find((x) => x.id === at.org), ws = org.workspaces.find((x) => x.id === at.workspace);
  const ids = { account: at.account, orgId: at.org, workspaceId: at.workspace }, role = lib.effectiveRole({ org: org.role, workspace: ws.role }, "workspace");
  const scope = { kind: "workspace", key: lib.collabScopeKey("workspace", ids), ...ids, label: { workspace: ws.name, org: org.name }, role, capabilities: lib.capabilitiesFor(role, "workspace"), self: { id: acct.user.id, name: acct.user.name } };
  const client = new lib.HostClient(url, appToken, (u, i) => fetch(u, i));
  const request = async (method, path, body) => lib.readJson(await client.raw(method, path, body));
  const caller = { request, cap: (c, op, args) => request("POST", `/api/v1/cap/${c}/${op}`, args ?? {}), capStream() { throw new Error("not used"); }, fetch: (p, i) => client.fetch(p, i) };
  const events = new lib.EventsSocket(() => client.wsUrl("/api/v1/events"), WebSocket);
  const host = { kv: lib.makeKv(caller), scope: () => scope, onScope: () => () => {}, workspace: () => at.workspace, appId: () => APP, request, post: () => {}, onLocal: () => () => {}, hostEvent: (t, cb) => events.subscribe(t, cb), onVisibility: () => () => {} };
  const room = await lib.openTeamRecipes({ scope: () => scope, room: (name, o) => lib.createCollabRoom(host, name, o) });
  const path = `/api/v1/collab/workspace/${encodeURIComponent(at.workspace)}/${lib.TEAM_ROOM}`, q = `account=${encodeURIComponent(at.account)}&org=${encodeURIComponent(at.org)}`;
  return { ...room, me: acct.user.id, raw: () => request("GET", `${path}?${q}`), put: (ops) => request("POST", `${path}/ops?${q}`, { ops, session: "e2e" }), end: () => { room.close(); events.close(); } };
}

/** Recipes open in the real shell, as this person. */
async function screen({ name, url }) {
  const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, colorScheme: "light" });
  const view = await context.newPage();
  const errors = [], sent = [];
  view.on("pageerror", (e) => errors.push(e.message));
  view.on("request", (q) => { if (/\/collab\/.*recipe-library\/ops/.test(q.url())) sent.push(q.postData() ?? ""); });
  const frame = () => view.frames().filter((f) => f !== view.mainFrame() && !f.isDetached() && f.url().includes(`/apps/${APP}/`) && !f.url().includes("view=sidebar")).at(-1);
  await view.goto(`${url}/#/app/${APP}`);
  await until(`${name}'s Recipes`, async () => {
    if (frame() && (await frame().getByRole("tab", { name: /^Recipes/ }).count())) return true;
    const b = view.getByRole("button", { name: "Recipes", exact: true }).first();
    if (await b.isVisible().catch(() => false)) await b.click().catch(() => {});
    return false;
  }, 40000);
  const self = {
    name, view, errors, sent, frame,
    // biome-ignore lint/performance/useDomNodeTextContent: what the person can see, not what the page holds
    text: () => frame().locator("body").innerText(),
    says: (want, ms) => until(`${name} to see "${want}"`, async () => { self.last = await self.text(); return self.last.includes(want); }, ms).catch((e) => { throw new Error(`${e.message}; saw ${JSON.stringify(self.last?.slice(0, 1500))}`); }),
    tab: (label) => frame().getByRole("tab", { name: label }).click(),
    card: (title) => frame().locator(".rc-card").filter({ hasText: title }).first().click(),
    press: (label) => frame().getByRole("button", { name: label, exact: true }).last().click({ timeout: 8000 }),
    pick: async (label) => { await self.press("More for this recipe"); await frame().getByRole("menuitem", { name: label }).click(); },
    /** The four looks a state is judged in. */
    picture: async (at) => {
      for (const [width, size] of [[1180, "wide"], [380, "narrow"]]) for (const colorScheme of ["light", "dark"]) {
        await view.setViewportSize({ width, height: 820 }); await view.emulateMedia({ colorScheme });
        await view.waitForTimeout(450);
        await view.screenshot({ path: join(out, `${at}-${size}-${colorScheme}.png`) });
        const over = await frame().evaluate(() => Math.max(0, ...[...document.querySelectorAll(".rc-scroll, .mini-sheet .db, .mini-dialog .db")].map((b) => b.scrollWidth - b.clientWidth)));
        must(over <= 0, `${at} at ${width}px is ${over}px wider than its view`);
      }
      await view.setViewportSize({ width: 1180, height: 820 }); await view.emulateMedia({ colorScheme: "light" });
    },
  };
  return self;
}

try {
  await startPortal();
  const code = /Setup code:\s*([A-Z0-9-]{20,})/.exec(portal.p.text)?.[1];
  const pw = () => randomBytes(12).toString("base64url");
  operator = (await pcall("POST", "/auth/register", null, { email: "op@e2e.test", name: "Operator", password: pw(), setupCode: code })).token;
  const org = (await pcall("POST", "/orgs", operator, { name: "Acme", slug: "acme" })).org.id;
  const ws = (await pcall("POST", `/orgs/${org}/workspaces`, operator, { name: "Garden" })).workspace.id;
  const team = async (name, role) => { const email = `${name.toLowerCase()}@e2e.test`; return { org, ws, role, invite: { email, name, password: pw(), inviteToken: (await pcall("POST", `/orgs/${org}/invites`, operator, { email, role: "member", workspaceIds: [ws] })).token } }; };
  const teams = await Promise.all([team("Sam"), team("Kim"), team("Lee", "viewer")]);
  const people = await Promise.all([person("Sam", teams[0]), person("Kim", teams[1]), person("Lee", teams[2]), person("Ada")]);

  // ---- the app's room code on real hosts
  const lib = await loadRecipes();
  const recipe = (over = {}) => ({ ...lib.validateRecipe({
    id: "digest", title: "Friday digest", description: "Finds the week's notes and sums them up in five lines", icon: "note", category: "notes", mode: "ask", prompt: "Sum these up in five lines",
    inputs: [{ name: "q", label: "About", type: "text", default: "the quarterly numbers" }], actions: ["notes.search.v1"], apps: ["dev.mini.notes"],
    steps: [{ action: "notes.search.v1", label: "Find this week's notes", input: { query: "{{q}}", apiKey: "sk-live-abcdefghijklmnop" } }], ...over,
  }), createdAt: 1700000000001, updatedAt: 1700000000002 });
  const [s, k, l] = await Promise.all(people.slice(0, 3).map((p) => sharedOf(lib, p)));
  const key = lib.teamKey("digest", s.me);
  // A host's first look at a workspace's feed is a baseline, so the first write after joining may only show with the next one.
  await check("room: what Sam shares, Kim and Lee have, stamped by the portal as Sam's", async () => {
    await s.share(recipe(), { defaults: false });
    await until("the feeds to carry it", async () => { await s.share(recipe(), { defaults: false }); return k.list().length && l.list().length; }, 40000);
    for (const r of [k, l]) { const [t] = r.list(); must(t.key === key && t.by === "Sam" && !t.mine && t.opened.recipe.title === "Friday digest" && t.at > 1.7e12, `it reads ${JSON.stringify(t)}`); }
    must(s.list()[0].mine && k.canWrite() && !l.canWrite(), "the roles are not what they are in the workspace");
  });
  await check("room: neither values, keys nor times of the recipe left Sam's device", async () => {
    const all = JSON.stringify(await l.raw());
    must(all.includes("Friday digest"), "the portal does not have it");
    for (const x of ["quarterly", "sk-live", "1700000000001", "1700000000002"]) must(!all.includes(x), `the portal has ${x}`);
  });
  await check("room: Kim shares a recipe of the same id beside it; a recipe put under Sam's name is not believed", async () => {
    await k.share(recipe({ title: "Kim's digest" }), { defaults: true });
    await until("both", () => s.list().length === 2, 30000);
    await k.put([{ op: "set", id: `recipe~other~${s.me}`, value: { v: 1, kind: "recipe", by: "Sam", file: JSON.parse(JSON.stringify((await k.raw()).entries[`recipe~digest~${k.me}`].value.file)) } }]);
    await until("the portal to have it", async () => `recipe~other~${s.me}` in (await s.raw()).entries);
    await k.share(recipe({ title: "Kim's digest", description: "Changed" }), { defaults: true });
    await until("Kim's change", () => s.list().some((t) => t.opened.recipe.description === "Changed"), 30000);
    must(s.list().length === 2 && l.list().length === 2, `there are ${s.list().map((t) => t.key)}`);
  });
  await check("room: Lee may look, and the portal lets nothing of Lee's in", async () => {
    must(/not change it/.test(await refused(() => l.share(recipe(), { defaults: true }))), "Lee is not told why");
    must(/403/.test(String((await l.put([{ op: "del", id: `recipe~${key}` }]).catch((e) => e.status ?? e.message)))), "the portal let Lee's change in");
  });
  await check("room: who ran it last is a name and a time, and goes when Sam stops", async () => {
    await k.ran(key);
    const ran = (await until("Sam to see it", () => s.list().find((t) => t.key === key)?.ran, 30000));
    must(ran.by === "Kim" && !ran.mine && Math.abs(Date.now() - ran.at) < 60000, `it reads ${JSON.stringify(ran)}`);
    const kept = (await s.raw()).entries[`ran~${key}`].value;
    must(Object.keys(kept).sort().join() === "at,by,kind,v", `it holds ${Object.keys(kept)}`);
  });
  await check("room: shared with the portal away, it waits, and gets there when the portal is back", async () => {
    await end(portal.p);
    await k.share(recipe({ id: "train", title: "Written on the train" }), { defaults: true });
    must(k.list().some((t) => t.waiting && t.opened.recipe.title === "Written on the train"), `it does not say it waits (${k.status()})`);
    await startPortal();
    await until("Sam to have it", () => s.list().some((t) => t.opened.recipe.title === "Written on the train"), 90000);
    await until("nothing to wait", () => !k.list().some((t) => t.waiting), 30000);
  });
  await check("room: a recipe too long for the room is refused before it is sent", async () => {
    const steps = Array.from({ length: 10 }, (_, i) => ({ action: "notes.create.v1", label: `Step ${i}`, input: { text: "é".repeat(4000) } }));
    must(/too big|more than/.test(await refused(() => s.share(recipe({ id: "big", steps, actions: ["notes.create.v1"] }), { defaults: true }))), "it is not said why");
  });
  await check("room: stopping leaves nothing of the recipe in the portal, and takes only one's own", async () => {
    await s.stop(key);
    for (const t of k.list().filter((x) => x.mine)) await k.stop(t.key);
    await k.put([{ op: "del", id: `recipe~other~${s.me}` }]);
    await until("it to be gone for Lee", () => l.list().length === 0, 30000);
    const left = JSON.stringify(await l.raw());
    must(!/Friday|digest"|Sum these|train"/.test(left), `the portal still has ${left.slice(0, 600)}`);
  });
  for (const r of [s, k, l]) r.end();

  // ---- the app, in the real shell. Its recipe asks no agent, so that it runs with no model.
  const shown = (query) => recipe({ prompt: "", steps: [{ action: "notes.search.v1", label: "Find this week's notes", input: { query } }] });
  for (const p of [people[0], people[3]]) await p.save(shown("{{q}}"));
  if (!existsSync(chromePath())) throw new NoBrowser(`there is no browser at ${chromePath()} (set CHROME=)`);
  browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox", "--no-proxy-server"] });
  const [sam, kim, lee, ada] = await Promise.all(people.map(screen));
  await check("someone who works alone sees nothing of a team", async () => {
    must((await ada.frame().getByRole("tab").allInnerTexts()).every((t) => !t.startsWith("Shared")), "there is a Shared tab");
    await ada.card("Friday digest"); await ada.says("What it does");
    must(!/share|team/i.test(await ada.text()), "the sheet speaks of sharing");
  });
  await check("an empty library says what to do, and what goes is on screen before Share is pressed", async () => {
    await sam.tab(/^Shared/); await sam.says("Nothing shared yet"); await sam.picture("1-empty");
    await lee.tab(/^Shared/); await lee.says("When someone in Garden shares a recipe"); await lee.picture("1-empty-viewer");
    await sam.tab(/^Recipes/); await sam.card("Friday digest");
    await sam.pick(/Share with the team/); await sam.says("What teammates see"); await sam.picture("2-share");
    must(sam.sent.length === 0, "something was sent before Share");
    await sam.press("Share recipe"); await sam.says("Shared with Garden."); await sam.picture("3-shared");
    must(!sam.sent.join().includes("quarterly"), "a value went along");
  });
  await check("Kim looks it over, adds a copy and runs it; Sam sees who ran it only because Kim said so", async () => {
    await kim.tab(/^Shared/); await kim.says("Shared by Sam", 40000); await kim.picture("4-library");
    await kim.card("Friday digest"); await kim.says("Nothing is kept or run until you add it."); await kim.picture("5-look");
    await kim.frame().getByText("Show Garden when I run it").click();
    await kim.press("Add to my recipes"); await kim.says("Added from Sam’s shared recipe. Garden sees when you run it."); await kim.picture("6-copy");
    must(kim.sent.length === 0, "adding a copy told the team something");
    await kim.press("Run"); await sam.press("Close"); await sam.tab(/^Shared/); await sam.says("Kim ran it", 40000); await sam.picture("7-ran");
  });
  await check("a newer version waits for Kim, says what changes, and is taken with one press", async () => {
    await people[0].save(shown("{{q}} this week"));
    await sam.view.reload(); await until("Sam's Recipes again", async () => (await sam.frame()?.getByRole("tab", { name: /^Recipes/ }).count()) > 0, 40000);
    await sam.tab(/^Recipes/); await sam.card("Friday digest"); await sam.says("without your latest changes"); await sam.picture("8-author-changed");
    await sam.press("Share the changes…"); await sam.press("Share the changes");
    await kim.says("Sam shared a newer version of this.", 40000); await kim.press("See what changed");
    await kim.says("What would change in your copy"); await kim.picture("9-newer");
    await kim.press("Update my copy"); await kim.says("Added from Sam’s shared recipe.");
  });
  await check("Sam stops sharing while Lee looks at it; Kim keeps the copy", async () => {
    await lee.card("Friday digest"); await lee.says("Shared by Sam");
    await sam.pick(/Stop sharing/); await sam.says("Copies people already added stay theirs"); await sam.picture("10-stop"); await sam.press("Stop sharing");
    await lee.says("Sam stopped sharing this.", 40000); await lee.picture("11-gone");
    must((await kim.text()).includes("Friday digest"), "Kim lost the copy");
  });
  await check("no page errors in any window", async () => { const all = [sam, kim, lee, ada].flatMap((p) => p.errors.map((e) => `${p.name}: ${e}`)); must(all.length === 0, all.join(" / ")); });
} catch (e) {
  if (e instanceof NoBrowser) skipped = e.message; else { failed++; console.log(`FAIL setup: ${e.stack}`); }
} finally {
  await browser?.close();
  await Promise.all(procs.map(end));
  rmSync(tmp, { recursive: true, force: true });
}
console.log(`\n${failed ? `${failed} failed` : "all passed"}${skipped ? ` · the windows were not checked: ${skipped}` : ` · pictures in ${out}`}`);
process.exit(failed ? 1 : skipped ? 2 : 0);
