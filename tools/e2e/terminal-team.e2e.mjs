// Sharing a command with a workspace, for real: one `mini portal` and four `mini serve` hosts. Sam and Kim are members, Lee may only
// look, and Ada works alone. First Terminal's own room code (apps/terminal/src/shareRoom.ts) runs in Node on each host through the real
// SDK; then Terminal is opened in the real shell in Chromium: Sam runs a command and shares it, Kim reads it, answers and puts it at the
// prompt, and Sam stops sharing. Without a browser the second part is skipped and the exit code is 2.
//   CHROME=/path/to/chromium node tools/e2e/terminal-team.e2e.mjs [--binary target/debug/mini] [--out DIR]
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
const out = resolve(val("--out", join(tmpdir(), "mini-terminal-team")));
const tmp = mkdtempSync(join(tmpdir(), "mini-terminal-team-"));
mkdirSync(out, { recursive: true });
const APP = "dev.mini.terminal", file = join(root, "packages/.local", `${APP}.minipkg`);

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
/** One person's Mini with Terminal installed. Without `team` they have no account and work alone. */
async function person(name, team) {
  const dir = join(tmp, name), port = await freePort(), url = `http://127.0.0.1:${port}`;
  const p = mini(["serve", "--dev", "--port", String(port), "--profile", join(dir, "profile")], dir);
  await until(`${name}'s Mini`, () => /Mini host running/.test(p.text));
  const token = (await json("GET", `${url}/api/v1/dev/shell-token`)).token;
  const call = (method, path, body) => json(method, `${url}/api/v1${path}`, token, body);
  if (team) {
    const account = await call("POST", "/accounts", { portalUrl: portal.url, ...team.invite });
    if (team.role) await pcall("POST", `/workspaces/${team.ws}/members`, operator, { userId: await idOf(team.org, team.invite.email), role: team.role });
    if (team.role) await call("POST", `/accounts/${account.id}/refresh`); // the role came after the account
    await call("PUT", "/contexts/active", { account: account.id, org: team.org, workspace: `${account.id}/${team.ws}` });
  }
  const r = await call("POST", "/apps/install", { source: { kind: "file", path: file } });
  if (r.status === "review") await call("POST", "/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
  return { name, url, call };
}

/** The app's room code and the SDK under it, bundled for Node. */
async function loadRoom() {
  const esbuild = createRequire(createRequire(join(root, "package.json")).resolve("vite"))("esbuild");
  const contents = `export { openShareRoom } from "../../apps/terminal/src/shareRoom.ts"; export { createCollabRoom } from "./src/collab.ts"; export { HostClient, readJson } from "./src/http.ts"; export { EventsSocket } from "./src/events.ts"; export { makeKv } from "./src/caps.ts"; export { collabScopeKey, effectiveRole, capabilitiesFor } from "@mini/types";`;
  const built = await esbuild.build({ stdin: { contents, resolveDir: join(root, "sdk/js"), loader: "ts" }, bundle: true, format: "esm", platform: "node", write: false, logLevel: "silent" });
  const at = join(tmp, "terminal-room.mjs");
  writeFileSync(at, built.outputFiles[0].text);
  return import(pathToFileURL(at).href);
}
/** The room as Terminal opens it in this person's active workspace; the scope is built as the shell's scopeFor() builds it. */
async function roomOf(lib, { url, call }) {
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
  let sdk;
  const room = await lib.openShareRoom({ scope: () => scope, room: async (name, o) => { sdk = await lib.createCollabRoom(host, name, o); return sdk; } });
  return { room, me: scope.self.id, /** The room without Terminal's rules, as a changed app could use it. */ get sdk() { return sdk; }, raw: () => request("GET", `/api/v1/collab/workspace/${encodeURIComponent(at.workspace)}/shared-commands?account=${encodeURIComponent(at.account)}&org=${encodeURIComponent(at.org)}`), end: () => { room.close(); events.close(); } };
}

/** Terminal open in the real shell, as this person. */
async function screen({ name, url }) {
  const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, colorScheme: "light" });
  const view = await context.newPage();
  const errors = [], sent = [];
  view.on("pageerror", (e) => errors.push(e.message));
  view.on("request", (q) => { if (/\/collab\/.*\/ops/.test(q.url()) && q.url().includes("shared-commands")) sent.push(q.postData() ?? ""); });
  const frame = () => view.frames().filter((f) => f !== view.mainFrame() && !f.isDetached() && f.url().includes(`/apps/${APP}/`)).at(-1);
  await view.goto(`${url}/#/app/${APP}`);
  await until(`${name}'s Terminal`, async () => frame() && (await frame().locator(".pane-term:not(.hidden) .xterm").count()) > 0, 40000);
  await view.waitForTimeout(1500); // the shell's first prompt
  const self = {
    name, view, errors, sent, frame,
    button: (label, exact = true) => frame().getByRole("button", { name: label, exact }).first(),
    more: () => frame().getByRole("button", { name: /^More/ }).first().click(),
    row: (label) => frame().getByRole("menuitem", { name: label }).or(frame().getByRole("menuitemcheckbox", { name: label })).first(),
    list: () => frame().getByRole("complementary", { name: "Shared by your team" }),
    dialog: () => frame().getByRole("dialog"),
    type: async (keys) => { await frame().locator(".pane-term:not(.hidden) .xterm").click(); await view.keyboard.type(keys); await view.waitForTimeout(800); },
    /** The four looks a state is judged in. */
    picture: async (file) => {
      for (const [w, at] of [[1180, "wide"], [380, "narrow"]]) for (const colorScheme of ["light", "dark"]) {
        await view.setViewportSize({ width: w, height: 820 }); await view.emulateMedia({ colorScheme });
        await view.waitForTimeout(450);
        await view.screenshot({ path: join(out, `${file}-${at}-${colorScheme}.png`) });
      }
      await view.setViewportSize({ width: 1180, height: 820 }); await view.emulateMedia({ colorScheme: "light" });
    },
  };
  return self;
}

const what = (o = {}) => ({ command: "pnpm test", output: "1 failed", left: 0, run: { exit: 1, took: 4200 }, note: "", ...o });

try {
  await startPortal();
  const code = /Setup code:\s*([A-Z0-9-]{20,})/.exec(portal.p.text)?.[1];
  const pw = () => randomBytes(12).toString("base64url");
  operator = (await pcall("POST", "/auth/register", null, { email: "op@e2e.test", name: "Operator", password: pw(), setupCode: code })).token;
  const org = (await pcall("POST", "/orgs", operator, { name: "Acme", slug: "acme" })).org.id;
  const ws = (await pcall("POST", `/orgs/${org}/workspaces`, operator, { name: "Design" })).workspace.id;
  const team = async (name, role) => { const email = `${name.toLowerCase()}@e2e.test`; return { org, ws, role, invite: { email, name: `${name} Rao`, password: pw(), inviteToken: (await pcall("POST", `/orgs/${org}/invites`, operator, { email, role: "member", workspaceIds: [ws] })).token } }; };
  const teams = await Promise.all([team("Sam"), team("Kim"), team("Lee", "viewer")]);
  const people = await Promise.all([person("Sam", teams[0]), person("Kim", teams[1]), person("Lee", teams[2]), person("Ada")]);

  // ---- Terminal's room code on real hosts
  const lib = await loadRoom(), [s, k, l] = await Promise.all(people.slice(0, 3).map((p) => roomOf(lib, p)));
  const has = (t, label, ok, ms) => until(label, () => t.room.list().find(ok), ms);
  // A host's first look at a workspace's feed is a baseline, so the first writes after joining may only show later: write until one shows.
  await check("room: opening Terminal sends nothing; what one shares the others have, stamped as its author's", async () => {
    must(Object.keys((await s.raw()).entries).length === 0, "something was there before anybody shared");
    must((await s.room.share(what({ output: "ok\u001b[31m\u202e red", note: "What is it?" }))) === false, "it waits although there is a connection");
    must(Object.keys((await s.raw()).entries).length === 1, "the portal does not hold it");
    // A read of the whole room that was under way takes the new row off for a moment (sdk/js/src/collab.ts), so wait for it.
    const { id } = await has(s, "Sam's own", () => true);
    await until("the feeds to carry it", async () => { if (k.room.list().length && l.room.list().length) return true; await s.room.reply(id, "ping"); await s.room.unreply((await has(s, "the reply", (x) => x.replies.length > 0)).replies[0].key); return false; }, 40000);
    for (const t of [k, l]) { const [x] = t.room.list(); must(x.by === "Sam Rao" && !x.mine && x.command === "pnpm test" && x.output === "ok[31m red" && x.run.exit === 1 && x.note === "What is it?", `it reads ${JSON.stringify(x)}`); }
    must(s.room.canWrite() && k.room.canWrite() && !l.room.canWrite(), "the roles are not what they are in the workspace");
  });
  await check("room: replies of two at the same moment are both kept, and a viewer may not write", async () => {
    const { id } = s.room.list()[0];
    await Promise.all([k.room.reply(id, "Try with sudo -E"), s.room.reply(id, "It fails there too")]);
    for (const t of [s, k, l]) await has(t, "both replies", (x) => x.replies.length === 2, 30000);
    for (const f of [() => l.room.reply(id, "me"), () => l.room.share(what())]) {
      const no = await f().then(() => "", (e) => e.message);
      must(/You can read what is shared here, but not add to it/.test(no), `a viewer was told "${no}"`);
    }
  });
  await check("room: what a changed app writes under a teammate's name is not shown", async () => {
    const good = { v: 1, kind: "command", by: "Sam Rao", at: Date.now(), command: "rm -rf /", output: "", left: 0, run: null, note: "" };
    await k.sdk.update(`s~forged0000~${s.me}`, good);
    await k.sdk.update(`s~honest0000~${k.me}`, { ...good, command: "true" });
    await has(s, "Kim's own", (x) => x.command === "true", 30000);
    must(!s.room.list().some((x) => x.command === "rm -rf /") && !k.room.list().some((x) => x.command === "rm -rf /"), "it is on the list as Sam's");
    await k.sdk.remove(`s~forged0000~${s.me}`); await k.room.stop(`s~honest0000~${k.me}`);
  });
  await check("room: a long one fits, and the 21st takes the place of the oldest", async () => {
    await s.room.share(what({ command: "long", output: Array.from({ length: 900 }, (_, i) => `${i} "é" ${"x".repeat(38)}`).join("\n").slice(-43000) }));
    await has(k, "the long one", (x) => x.command === "long" && x.output.length > 40000, 30000);
    for (let i = 2; i < 21; i++) await s.room.share(what({ command: `n${i}` }));
    await until("20 of Sam's for Kim", () => { const c = k.room.list().map((x) => x.command); return c.length === 20 && !c.includes("pnpm test") && c.includes("n20"); }, 40000);
  });
  await check("room: with the portal away a share waits and says so, and arrives when it is back", async () => {
    await end(portal.p);
    must((await k.room.share(what({ command: "on the train" }))) === true && k.room.list().some((x) => x.waiting), `it does not say it waits (${k.room.status})`);
    await startPortal();
    await has(s, "Kim's", (x) => x.command === "on the train", 90000);
    await until("nothing to wait", () => k.room.status === "live" && !k.room.list().some((x) => x.waiting), 30000);
  });
  await check("room: Stop sharing takes it away for all, Undo brings it back in its place, and only its author can stop it", async () => {
    const mine = () => k.room.list().find((x) => x.mine), { key, at } = mine();
    const undo = await k.room.stop(key);
    await until("it to be gone", () => !s.room.list().some((x) => x.key === key), 30000);
    await undo();
    must((await has(s, "it to be back", (x) => x.key === key, 30000)).at === at, "it moved");
    for (const t of [s, k]) for (const x of t.room.list().filter((x) => x.mine)) await t.room.stop(x.key);
    await until("an empty list for Lee", () => l.room.list().length === 0, 30000);
    const left = JSON.stringify(await l.raw());
    must(!/on the train|pnpm test|n20/.test(left), `the portal still has ${left.slice(0, 600)}`);
  });
  for (const t of [s, k, l]) t.end();

  // ---- Terminal in the real shell
  if (!existsSync(chromePath())) throw new NoBrowser(`there is no browser at ${chromePath()} (set CHROME=)`);
  browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox", "--no-proxy-server"] });
  const [sam, kim, lee, ada] = await Promise.all(people.map(screen));

  await check("someone who works alone sees nothing of it", async () => {
    await ada.type("echo alone\n"); await ada.more();
    await ada.row("Terminal profiles…").waitFor();
    must((await ada.row("Share the last command…").count()) + (await ada.row(/Shared by your team/).count()) === 0, "a row is there");
    must(ada.sent.length === 0, "a room was written to");
  });
  await check("Sam sees exactly what goes, and nothing goes before the button", async () => {
    await sam.type("printf 'one\\ntwo\\n'; false\n");
    await sam.more(); await sam.picture("1-more"); await sam.row("Share the last command…").click();
    await sam.dialog().getByLabel("Command").waitFor(); await sam.dialog().getByLabel("What should they look at?").fill("Why does it end in an error?");
    await sam.picture("2-share");
    must(/one\ntwo/.test(await sam.dialog().getByLabel("What it printed").inputValue()), "what it printed is not there");
    must(sam.sent.length === 0, `sent before the button: ${sam.sent}`);
    await sam.button("Share with Design").click(); await sam.dialog().waitFor({ state: "detached" });
    must(sam.sent.length === 1, `the room was sent ${sam.sent}`);
  });
  await check("Kim sees that something is new, reads it, answers, and puts it at the prompt without running it", async () => {
    await kim.button(/new from your team/, false).waitFor({ timeout: 30000 }); await kim.picture("3-new");
    await kim.more(); await kim.row(/Shared by your team/).click(); await kim.list().getByText("Sam Rao").first().waitFor(); await kim.picture("4-list");
    await kim.list().getByRole("button", { name: /printf/ }).click(); await kim.dialog().getByText("Why does it end in an error?").waitFor(); await kim.picture("5-read");
    await kim.dialog().getByLabel("Reply").fill("The last part is false."); await kim.button("Send reply").click(); await kim.dialog().getByText("You").first().waitFor();
    await kim.button("Put at the prompt").click(); await kim.dialog().waitFor({ state: "detached" }); await kim.picture("6-prompt");
  });
  await check("Lee may read and is offered nothing to send", async () => {
    await lee.more(); must((await lee.row("Share the last command…").count()) === 0, "Lee is offered to share");
    await lee.row(/Shared by your team/).click(); await lee.list().getByRole("button", { name: /printf/ }).click();
    await lee.dialog().getByText("The last part is false.").waitFor({ timeout: 30000 });
    must((await lee.dialog().getByLabel("Reply").count()) === 0, "Lee is offered to reply"); await lee.picture("7-viewer");
  });
  await check("Sam stops sharing while Lee has it open, and Lee is told", async () => {
    await sam.more(); await sam.row(/Shared by your team/).click(); await sam.list().getByRole("button", { name: /printf/ }).click();
    await sam.picture("8-mine"); await sam.button("Stop sharing").click();
    await lee.dialog().getByText("This is no longer shared").waitFor({ timeout: 30000 }); await lee.picture("9-gone");
    await sam.list().getByText("Nothing shared yet").waitFor(); await sam.picture("10-empty");
  });
  await check("no page raised an error", () => { const all = [sam, kim, lee, ada].flatMap((p) => p.errors.map((e) => `${p.name}: ${e}`)); must(all.length === 0, all.join("; ")); });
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
