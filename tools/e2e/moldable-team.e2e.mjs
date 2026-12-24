// Notebook pages a team edits together, for real: one `mini portal` and four `mini serve` hosts. Sam and Kim are members, Lee may only
// look, and Ada works alone. First Moldable's own room code (apps/moldable/src/teamBook.ts) runs in Node on each host through the real
// SDK; then Moldable is opened in the real shell in Chromium: Sam shares a copy, both write in it, a script runs only on a press, the
// portal goes away and comes back, and Sam removes the page while Kim has it open. Without a browser the second part is skipped and
// the exit code is 2.
//   pnpm --filter @mini-app/moldable build && node tools/pack-apps.mjs --apps moldable
//   CHROME=/path/to/chromium node tools/e2e/moldable-team.e2e.mjs [--binary target/debug/mini] [--out DIR]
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
const out = resolve(val("--out", join(tmpdir(), "mini-moldable-team")));
const tmp = mkdtempSync(join(tmpdir(), "mini-moldable-team-"));
mkdirSync(out, { recursive: true });
const APP = "dev.mini.moldable", ROOM = "notebook-pages", file = join(root, "packages/.local", `${APP}.minipkg`);

const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const until = async (what, fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { let v, e; try { v = await fn(); } catch (x) { e = x; } if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}${e ? `: ${e.message}` : ""}`); await new Promise((r) => setTimeout(r, 100)); } };
const must = (ok, message) => { if (!ok) throw new Error(message); };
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
const idOf = async (org, email) => { const m = (await pcall("GET", `/orgs/${org}/members`, operator)).members.find((x) => (x.email ?? x.user?.email) === email); return m.userId ?? m.user?.id ?? m.id; };
/** One person's Mini with Moldable installed. Without `team` they have no account and work alone. */
async function person(name, team) {
  const dir = join(tmp, name), port = await freePort(), url = `http://127.0.0.1:${port}`;
  const p = mini(["serve", "--dev", "--port", String(port), "--profile", join(dir, "profile")], dir);
  await until(`${name}'s Mini`, () => /Mini host running/.test(p.text));
  const token = (await json("GET", `${url}/api/v1/dev/shell-token`)).token;
  const call = (method, path, body) => json(method, `${url}/api/v1${path}`, token, body);
  if (team) {
    const account = await call("POST", "/accounts", { portalUrl: portal.url, ...team.invite });
    if (team.role) await pcall("POST", `/workspaces/${team.ws}/members`, operator, { userId: await idOf(team.org, team.invite.email), role: team.role });
    await call("PUT", "/contexts/active", { account: account.id, org: team.org, workspace: `${account.id}/${team.ws}` });
  }
  const r = await call("POST", "/apps/install", { source: { kind: "file", path: file } });
  if (r.status === "review") await call("POST", "/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
  return { name, url, call };
}

/** The app's room code and the SDK under it, bundled for Node. */
async function loadBook() {
  const esbuild = createRequire(createRequire(join(root, "package.json")).resolve("vite"))("esbuild");
  const contents = `export { openTeamBook } from "../../apps/moldable/src/teamBook.ts"; export { createCollabRoom } from "./src/collab.ts"; export { HostClient, readJson } from "./src/http.ts"; export { EventsSocket } from "./src/events.ts"; export { makeKv } from "./src/caps.ts"; export { collabScopeKey, effectiveRole, capabilitiesFor } from "@mini/types";`;
  const built = await esbuild.build({ stdin: { contents, resolveDir: join(root, "sdk/js"), loader: "ts" }, bundle: true, format: "esm", platform: "node", write: false, logLevel: "silent" });
  const at = join(tmp, "team-book.mjs");
  writeFileSync(at, built.outputFiles[0].text);
  return import(pathToFileURL(at).href);
}
/** The shared pages as Moldable opens them in this person's active workspace; the scope is built as the shell's scopeFor() builds it. */
async function bookOf(lib, { url, call }) {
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
  const book = await lib.openTeamBook({ room: (name, o) => lib.createCollabRoom(host, name, o) });
  return {
    book,
    words: (id) => book.page(id)?.snippets.map((s) => s.source),
    raw: async () => JSON.stringify(await request("GET", `/api/v1/collab/workspace/${encodeURIComponent(at.workspace)}/${ROOM}?account=${encodeURIComponent(at.account)}&org=${encodeURIComponent(at.org)}`)),
    end: async () => { await book.close(); events.close(); },
  };
}

/** Moldable's Notebook open in the real shell, as this person. */
async function screen({ name, url }) {
  const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, colorScheme: "light" });
  const view = await context.newPage();
  const errors = [], sent = [];
  view.on("pageerror", (e) => errors.push(e.message));
  view.on("request", (q) => { if (/\/collab\/.*\/ops/.test(q.url()) && q.url().includes(ROOM)) sent.push(q.postData() ?? ""); });
  const frame = () => view.frames().filter((f) => f !== view.mainFrame() && !f.isDetached() && f.url().includes(`/apps/${APP}/`)).at(-1);
  await view.goto(`${url}/#/app/${APP}`);
  await until(`${name}'s Moldable`, async () => {
    if (frame() && (await frame().getByRole("tab", { name: "Notebook" }).count())) return true;
    const b = view.getByRole("button", { name: "Moldable", exact: true }).first();
    if (await b.isVisible().catch(() => false)) await b.click().catch(() => {});
    return false;
  }, 40000);
  await frame().getByRole("tab", { name: "Notebook" }).click();
  const self = {
    name, view, errors, sent, frame,
    nav: () => frame().locator("nav[aria-label=Pages]").innerText(),
    main: () => frame().locator(".sf-main").innerText(),
    says: (want, where = "main", ms = 20000) => until(`${name} to see "${want}"`, async () => { self.last = await self[where](); return self.last.includes(want); }, ms).catch((e) => { throw new Error(`${e.message}; saw ${JSON.stringify(self.last)}`); }),
    press: (label) => frame().getByRole("button", { name: label, exact: true }).first().click({ timeout: 8000 }),
    more: async (label) => { await frame().locator('.sf-toolbar [aria-label="More"]').click(); await frame().getByRole("menuitem", { name: label }).click(); },
    page: (title) => frame().locator('nav[aria-label=Pages] [role="option"]').filter({ hasText: title }).last().click(),
    /** The script field of the nth snippet that has one. */
    script: (n = 0) => frame().locator(".sf-snip textarea").nth(n),
    /** The four looks a state is judged in. */
    picture: async (as) => {
      for (const [w, at] of [[1180, "wide"], [380, "narrow"]]) for (const colorScheme of ["light", "dark"]) {
        await view.setViewportSize({ width: w, height: 820 }); await view.emulateMedia({ colorScheme });
        await view.waitForTimeout(450);
        await view.screenshot({ path: join(out, `${as}-${at}-${colorScheme}.png`) });
        const over = await frame().evaluate(() => { const b = document.querySelector(".sf-main"); return b ? b.scrollWidth - b.clientWidth : 0; });
        must(over <= 0, `${as} at ${w}px is ${over}px wider than its view`);
      }
      await view.setViewportSize({ width: 1180, height: 820 }); await view.emulateMedia({ colorScheme: "light" });
    },
  };
  return self;
}

const text = (source) => ({ id: "", kind: "text", source }), script = (source) => ({ id: "", kind: "script", source });

try {
  must(existsSync(file), `no package at ${file}; build and pack Moldable first`);
  await startPortal();
  const code = /Setup code:\s*([A-Z0-9-]{20,})/.exec(portal.p.text)?.[1];
  const pw = () => randomBytes(12).toString("base64url");
  operator = (await pcall("POST", "/auth/register", null, { email: "op@e2e.test", name: "Operator", password: pw(), setupCode: code })).token;
  const org = (await pcall("POST", "/orgs", operator, { name: "Acme", slug: "acme" })).org.id;
  const ws = (await pcall("POST", `/orgs/${org}/workspaces`, operator, { name: "Design" })).workspace.id;
  const team = async (name, role) => { const email = `${name.toLowerCase()}@e2e.test`; return { org, ws, role, invite: { email, name: `${name} Rao`, password: pw(), inviteToken: (await pcall("POST", `/orgs/${org}/invites`, operator, { email, role: "member", workspaceIds: [ws] })).token } }; };
  const teams = await Promise.all([team("Sam"), team("Kim"), team("Lee", "viewer")]);
  const people = await Promise.all([person("Sam", teams[0]), person("Kim", teams[1]), person("Lee", teams[2]), person("Ada")]);

  // ---- Moldable's room code on real hosts
  const lib = await loadBook();
  const [s, k, l] = await Promise.all(people.slice(0, 3).map((p) => bookOf(lib, p)));
  const all = (what, ok, ms = 30000) => Promise.all([s, k, l].map((x) => until(what, () => ok(x), ms)));
  let id, first, second;

  await check("room: a page one shares is there for the others, and a viewer can only read it", async () => {
    id = await s.book.share({ title: "Plan", snippets: [text("one"), script("two\nthree\nfour")] });
    // A host's first look at a workspace's feed is a baseline, so the first write after joining may only show with a later one.
    await until("the feeds to carry it", async () => { s.book.setTitle(id, `Plan ${Date.now() % 1000}`); await s.book.flush(); return k.book.page(id) && l.book.page(id); }, 40000);
    s.book.setTitle(id, "Plan"); await s.book.flush();
    await all("its name", (x) => x.book.page(id)?.title === "Plan" && x.words(id).length === 2);
    [first, second] = s.book.page(id).snippets.map((x) => x.id);
    must(k.book.page(id).by === "Sam Rao" && k.book.canWrite && !l.book.canWrite, "the author or the roles are wrong");
    const no = await l.book.share({ title: "Mine", snippets: [] }).then(() => "", (e) => e.message);
    must(/look at shared pages, but not change them/.test(no), `a viewer was told "${no}"`);
  });
  await check("room: writing in different snippets, and on different lines of one, loses nothing", async () => {
    s.book.write(id, first, "one, by Sam"); s.book.write(id, second, "TWO\nthree\nfour"); k.book.write(id, second, "two\nthree\nFOUR");
    await Promise.all([s.book.flush(), k.book.flush()]);
    await all("both changes", (x) => JSON.stringify(x.words(id)) === JSON.stringify(["one, by Sam", "TWO\nthree\nFOUR"]));
  });
  await check("room: of two who change the same words at once both are kept, in the same order for everyone", async () => {
    s.book.write(id, first, "one from Sam"); k.book.write(id, first, "one from Kim");
    await Promise.all([s.book.flush(), k.book.flush()]);
    await all("three snippets", (x) => x.words(id)?.length === 3);
    await until("one order", () => new Set([s, k, l].map((x) => JSON.stringify(x.words(id)))).size === 1, 30000);
    must(JSON.stringify(s.words(id).slice(0, 2).sort()) === JSON.stringify(["one from Kim", "one from Sam"]), `it reads ${JSON.stringify(s.words(id))}`);
    must([...s.book.notes.values(), ...k.book.notes.values()].filter((n) => /so both are kept/.test(n)).length === 1, "nobody, or both, were told");
  });
  await check("room: who is on the page, and where they write", async () => {
    k.book.at(id, second);
    await until("Kim in the script", () => s.book.writer(id, second)?.name === "Kim Rao" && l.book.people(id).length === 1);
    k.book.at(id);
    await until("Kim out of it", () => !s.book.writer(id, second) && s.book.people(id).length === 1);
  });
  await check("room: with the portal away words wait and say so, and arrive when it is back", async () => {
    await end(portal.p);
    k.book.write(id, second, "from the train"); await k.book.flush();
    await until("Kim's page to wait", () => k.book.status === "offline" && k.book.waiting(id), 60000);
    await startPortal();
    await until("Sam to have it", () => s.words(id).includes("from the train"), 90000);
    await until("nothing to wait", () => k.book.status === "live" && !k.book.waiting(id), 30000);
  });
  await check("room: a page removed is gone for everyone and from the portal, and whoever had it open keeps what they saw", async () => {
    must(/from the train/.test(await l.raw()), "it was not in the portal to begin with");
    k.book.at(id);
    await s.book.removePage(id);
    await until("it to go", () => !k.book.page(id) && !l.book.page(id), 30000);
    const kept = k.book.gone.get(id);
    must(kept?.open && kept.page.snippets.some((x) => x.source === "from the train"), `Kim is left with ${JSON.stringify(kept)}`);
    const left = await l.raw();
    must(!/from the train|one from/.test(left), `the portal still has ${left.slice(0, 600)}`);
  });
  await Promise.all([s, k, l].map((x) => x.end()));

  // ---- the page itself
  if (!existsSync(chromePath())) throw new NoBrowser(`there is no browser at ${chromePath()} (set CHROME=)`);
  browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox", "--no-proxy-server"] });
  const [sam, kim, lee, ada] = await Promise.all(people.map(screen));

  await check("someone who works alone sees nothing about shared pages", async () => {
    await ada.press("New page");
    await ada.says("Untitled", "nav");
    must(!/Shared|Only you/.test(await ada.nav()), "the groups are there");
    must(ada.sent.length === 0, "a room was written to");
  });
  await check("Sam shares a copy, and nothing leaves before the press", async () => {
    await sam.says("Nothing shared yet.", "nav"); await sam.picture("1-empty");
    await sam.press("New page"); await sam.frame().getByLabel("Page title").fill("Launch");
    await sam.frame().locator(".sf-snip textarea").first().fill("Ship on Friday");
    await sam.press("Add snippet"); await sam.frame().getByRole("menuitem", { name: "Script" }).click();
    await sam.script(await sam.frame().locator(".sf-snip textarea").count() - 1).fill("40 + 2");
    await sam.more(/^Share a copy/); await sam.frame().getByRole("dialog").waitFor(); await sam.picture("2-share");
    must(sam.sent.length === 0, `sent before Share: ${sam.sent}`);
    await sam.press("Share the copy"); await sam.says("Everyone in Design sees what you change here."); await sam.picture("3-shared");
    await kim.says("Launch", "nav"); await lee.says("Launch", "nav");
  });
  await check("both write at once, each sees where the other is, and nobody's script runs by itself", async () => {
    await kim.page("Launch"); await kim.says("Scripts run only when you press Run");
    await kim.script().click(); await sam.says("Kim Rao is writing here"); await sam.picture("4-writing");
    await kim.press("Run"); await kim.says("42");
    await sam.script().fill("1 + 1"); await kim.says("Changed since you ran it."); await kim.picture("5-changed");
    must(!/Done in/.test(await sam.main()), "Kim's result reached Sam");
  });
  await check("a viewer reads and runs it, and is offered no change", async () => {
    await lee.page("Launch"); await lee.says("You can read and run it, but not change it."); await lee.picture("6-viewer");
    must((await lee.frame().getByRole("button", { name: "Add snippet" }).count()) === 0, "Lee can add a snippet");
  });
  await check("with the portal away words wait and say so, and arrive when it is back", async () => {
    await end(portal.p);
    await kim.script().fill("7 * 6"); await kim.says("Your changes wait on this device", "main", 60000); await kim.picture("7-offline");
    await startPortal();
    await until("Sam to have it", async () => (await sam.script().inputValue()) === "7 * 6", 90000);
  });
  await check("Sam removes it for everyone, and Kim, who has it open, keeps a copy", async () => {
    await sam.more(/^Remove for everyone/); await sam.frame().getByRole("dialog").waitFor(); await sam.picture("8-remove");
    await sam.press("Remove for everyone"); await kim.says("removed “Launch”"); await kim.picture("9-gone");
    await kim.press("Keep a copy"); await kim.says("Launch", "nav");
    must(/Nothing shared yet/.test(await kim.nav()), "it is still shared");
  });
  await check("no page raised an error", () => { const e = [sam, kim, lee, ada].flatMap((p) => p.errors.map((x) => `${p.name}: ${x}`)); must(e.length === 0, e.join("; ")); });
} catch (e) {
  if (e instanceof NoBrowser) skipped = e.message;
  else { failed++; console.log(`FAIL setup: ${e.stack}`); }
} finally {
  await browser?.close();
  for (const p of procs) await end(p);
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : skipped ? `the room checks passed; NOT RUN: every check of the page, because ${skipped}` : `all passed; pictures in ${out}`);
process.exit(failed ? 1 : skipped ? 2 : 0);
