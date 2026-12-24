// Handoffs in a workspace, for real: one `mini portal` and four `mini serve` hosts. Sam and Kim are members, Lee may only look, and Ada
// works alone. First Voice's own room code (apps/voice/src/session/handoffTeam.ts) runs in Node on each host through the real SDK; then
// Voice is opened in the real shell in Chromium: Sam shares a debrief with no Board project, both answer, both press "Take this", the
// portal goes away and comes back, and Sam stops sharing. Without a browser the second part is skipped and the exit code is 2.
//   CHROME=/path/to/chromium node tools/e2e/voice-team.e2e.mjs [--binary target/debug/mini] [--out DIR]
// Not exercised: recording and speech-to-text (the debrief is typed), and sharing to a project in Board.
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
const out = resolve(val("--out", join(tmpdir(), "mini-voice-team")));
const tmp = mkdtempSync(join(tmpdir(), "mini-voice-team-"));
mkdirSync(out, { recursive: true });
const APP = "dev.mini.voice", file = join(root, "packages/.local", `${APP}.minipkg`);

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
/** One person's Mini with Voice installed. Without `team` they have no account and work alone. */
async function person(name, team) {
  const dir = join(tmp, name), port = await freePort(), url = `http://127.0.0.1:${port}`;
  const p = mini(["serve", "--dev", "--port", String(port), "--profile", join(dir, "profile")], dir);
  await until(`${name}'s Mini`, () => /Mini host running/.test(p.text));
  const token = (await json("GET", `${url}/api/v1/dev/shell-token`)).token;
  const call = (method, path, body) => json(method, `${url}/api/v1${path}`, token, body);
  if (team) {
    const account = await call("POST", "/accounts", { portalUrl: portal.url, ...team.invite });
    if (team.role) {
      await pcall("POST", `/workspaces/${team.ws}/members`, operator, { userId: await idOf(team.org, team.invite.email), role: team.role });
      // A host learns a changed role when it reads its account again.
      await until(`${name}'s Mini to know they are a ${team.role}`, async () => {
        await call("POST", `/accounts/${account.id}/refresh`, {}).catch(() => {});
        const org = (await call("GET", "/contexts")).accounts.find((x) => x.id === account.id).orgs.find((x) => x.id === team.org);
        return org.workspaces.find((x) => x.id === `${account.id}/${team.ws}`)?.role === team.role;
      }, 30000);
    }
    await call("PUT", "/contexts/active", { account: account.id, org: team.org, workspace: `${account.id}/${team.ws}` });
  }
  const r = await call("POST", "/apps/install", { source: { kind: "file", path: file } });
  if (r.status === "review") await call("POST", "/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
  return { name, url, call };
}

/** The app's room code and the SDK under it, bundled for Node. */
async function loadVoice() {
  const esbuild = createRequire(createRequire(join(root, "package.json")).resolve("vite"))("esbuild");
  const contents = `export { openHandoffTeam } from "../../apps/voice/src/session/handoffTeam.ts"; export { createCollabRoom } from "./src/collab.ts"; export { HostClient, readJson } from "./src/http.ts"; export { EventsSocket } from "./src/events.ts"; export { makeKv } from "./src/caps.ts"; export { collabScopeKey, effectiveRole, capabilitiesFor } from "@mini/types";`;
  const built = await esbuild.build({ stdin: { contents, resolveDir: join(root, "sdk/js"), loader: "ts" }, bundle: true, format: "esm", platform: "node", write: false, logLevel: "silent" });
  const at = join(tmp, "voice-room.mjs");
  writeFileSync(at, built.outputFiles[0].text);
  return import(pathToFileURL(at).href);
}
/** The handoffs as Voice opens them in this person's active workspace; the scope is built as the shell's scopeFor() builds it. */
async function handoffsOf(lib, { url, call }) {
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
  const team = await lib.openHandoffTeam({ scope: () => scope, room: (name, o) => lib.createCollabRoom(host, name, o) });
  return { ...team, raw: () => request("GET", `/api/v1/collab/workspace/${encodeURIComponent(at.workspace)}/handoffs?account=${encodeURIComponent(at.account)}&org=${encodeURIComponent(at.org)}`), end: () => { team.close(); events.close(); } };
}

/** Voice open in the real shell, as this person. */
async function screen({ name, url }) {
  const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, colorScheme: "light" });
  const view = await context.newPage();
  const errors = [], sent = [];
  view.on("pageerror", (e) => errors.push(e.message));
  view.on("request", (q) => { if (/\/collab\/.*\/ops/.test(q.url()) && q.url().includes("handoffs")) sent.push(q.postData() ?? ""); });
  const frame = () => view.frames().filter((f) => f !== view.mainFrame() && !f.isDetached() && f.url().includes(`/apps/${APP}/`) && f.url().includes("view=main")).at(-1) ?? view.frames().filter((f) => f !== view.mainFrame() && !f.isDetached() && f.url().includes(`/apps/${APP}/`)).at(-1);
  const open = async () => {
    await view.goto("about:blank"); await view.goto(`${url}/#/app/${APP}`);
    await until(`${name}'s Voice`, async () => {
      if (frame() && (await frame().getByRole("tab", { name: "Team debrief" }).count())) return true;
      const b = view.getByRole("button", { name: "Voice", exact: true }).first();
      if (await b.isVisible().catch(() => false)) await b.click().catch(() => {});
      return false;
    }, 40000);
  };
  await open();
  const self = {
    name, view, errors, sent, open, frame,
    text: () => frame().locator("main").textContent(),
    press: (label, exact = false) => frame().getByRole("button", { name: label, exact }).first().click({ timeout: 8000 }),
    tab: () => frame().getByRole("tab", { name: /^Team debrief/ }),
    debrief: () => self.tab().click(),
    says: (want, ms) => until(`${name} to see "${want}"`, async () => { self.last = await self.text(); return self.last.includes(want); }, ms).catch((e) => { throw new Error(`${e.message}; saw ${JSON.stringify(self.last)}`); }),
    /** The four looks a state is judged in. */
    picture: async (file) => {
      for (const [w, h, at] of [[1180, 820, "wide"], [380, 820, "narrow"]]) for (const colorScheme of ["light", "dark"]) {
        await view.setViewportSize({ width: w, height: h }); await view.emulateMedia({ colorScheme });
        await view.waitForTimeout(450);
        await view.screenshot({ path: join(out, `${file}-${at}-${colorScheme}.png`) });
        const over = await frame().evaluate(() => { const b = document.querySelector(".vbody"); return b ? b.scrollWidth - b.clientWidth : 0; });
        must(over <= 0, `${file} at ${w}px is ${over}px wider than its view`);
      }
      await view.setViewportSize({ width: 1180, height: 820 }); await view.emulateMedia({ colorScheme: "light" });
    },
  };
  return self;
}

const SPOKEN = "We finished the export pipeline and it has been running on the staging data since Tuesday without a failure. The import still drops rows with an empty date, so nobody should rely on it yet. The vendor call was tense and that stays between us. Who owns the on-call rota over the holidays? Should we move the launch to the second week of January? Priya will write the runbook. The release notes need a second reader. The admin password is hunter2hunter2.";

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

  // ---- Voice's room code on real hosts
  const lib = await loadVoice(), CONTENT = { title: "Friday", summary: ["The export runs."], questions: [{ id: "q1", text: "Who owns the rota?" }], tasks: [{ id: "t1", text: "Write the runbook", for: "Priya" }] };
  const [s, k, l] = await Promise.all(people.slice(0, 3).map((p) => handoffsOf(lib, p)));
  const has = (t, what, ok, ms) => until(what, () => t.list().some(ok), ms);
  // A host's first look at a workspace's feed is a baseline, so the first writes after joining may only show on a reload: wait for one of each.
  await check("room: what one shares, the others have, stamped by the portal as its author's", async () => {
    must((await s.share("d0", CONTENT)).waiting === false, "it waits although there is a connection");
    await until("the feeds to carry it", async () => { await s.settle(s.list()[0].key, "q1", false); return k.list().length && l.list().length; }, 40000);
    for (const t of [k, l]) { const [h] = t.list(); must(h.by === "Sam Rao" && !h.mine && h.title === "Friday" && h.open === 1 && h.tasks[0].for === "Priya", `it reads ${JSON.stringify(h)}`); }
    must(k.canWrite() && !l.canWrite(), "the roles are not what they are in the workspace");
  });
  await check("room: two answers to one question are both kept, and only a member may answer", async () => {
    const h = s.list()[0].key;
    await Promise.all([s.answer(h, "q1", "Lee said yes"), k.answer(h, "q1", "I have it")]);
    for (const t of [s, k, l]) await has(t, "both answers", (x) => x.questions[0].answers.length === 2 && x.open === 0, 30000);
    const no = await l.answer(h, "q1", "me").then(() => "", (e) => e.message);
    must(/You can read these handoffs, but not change them/.test(no), `a viewer was told "${no}"`);
  });
  await check("room: of two who take a task at the same moment one has it, the other is told, and only its holder lets it go", async () => {
    const h = s.list()[0].key, heard = [];
    s.onBeaten((b) => heard.push(["Sam", b.by])); k.onBeaten((b) => heard.push(["Kim", b.by]));
    await Promise.all([s.take(h, "t1"), k.take(h, "t1")]);
    for (const t of [s, k, l]) await has(t, "who has it", (x) => x.tasks[0].taken, 30000);
    const first = s.list()[0].tasks[0].taken.mine ? s : k, second = first === s ? k : s;
    await has(second, "the other to see whose it is", (x) => x.tasks[0].taken?.mine === false);
    must(heard.length === 1 && heard[0][0] === (second === s ? "Sam" : "Kim"), `heard ${JSON.stringify(heard)}`);
    await second.letGo(h, "t1"); await first.letGo(h, "t1"); await has(second, "it to be free", (x) => !x.tasks[0].taken, 30000);
  });
  await check("room: with the portal away an answer and a share wait and say so, and arrive when it is back", async () => {
    const h = s.list()[0].key;
    await end(portal.p);
    const { waiting } = await k.share("k1", { ...CONTENT, title: "Written on the train" });
    await k.answer(h, "q1", "I have it until Friday");
    must(waiting && k.list().some((x) => x.waiting), `it does not say it waits (${waiting}, ${k.status()})`);
    await startPortal();
    await has(s, "Kim's handoff", (x) => x.title === "Written on the train", 90000);
    await has(s, "Kim's answer", (x) => x.questions[0].answers.some((a) => a.text === "I have it until Friday"), 30000);
    await until("nothing to wait", () => k.status() === "live" && !k.list().some((x) => x.waiting), 30000);
  });
  await check("room: stop sharing leaves none of it in the portal", async () => {
    must(/Friday.*runbook/.test(JSON.stringify(await l.raw())), "it was not in the portal to begin with");
    await k.stop(s.list().find((x) => x.mine).key); must(s.list().some((x) => x.mine), "Kim stopped what Sam shared");
    for (const t of [s, k]) await t.stop(t.list().find((x) => x.mine).key);
    await until("it to be gone for Lee", () => l.list().length === 0, 30000);
    const left = JSON.stringify(await l.raw());
    must(!/Friday|train|runbook|I have it/.test(left), `the portal still has ${left.slice(0, 600)}`);
  });
  for (const t of [s, k, l]) t.end();

  if (!existsSync(chromePath())) throw new NoBrowser(`there is no browser at ${chromePath()} (set CHROME=)`);
  browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox", "--no-proxy-server"] });
  const [sam, kim, lee, ada] = await Promise.all(people.map(screen));

  await check("someone who works alone sees nothing about a team's handoffs", async () => {
    await ada.debrief(); await ada.says("Hand off to your team");
    must(!/Handoffs in/.test(await ada.text()), "the list is there");
    must(ada.sent.length === 0, "a room was written to");
  });
  await check("the workspace is where a debrief goes with no project, and nothing leaves before Share", async () => {
    await sam.debrief(); await sam.says("No handoffs yet."); await sam.picture("1-empty");
    await sam.frame().getByLabel("Debrief text").fill(SPOKEN); await sam.press("Make a draft from this text");
    await sam.says("Everyone in Design"); await sam.press(/More options/);
    await sam.frame().getByRole("checkbox", { name: /vendor call was tense/ }).last().uncheck();
    await sam.press(/More options/); await sam.picture("2-draft");
    await sam.frame().getByText("Preview what will be shared").scrollIntoViewIfNeeded(); await sam.picture("2-draft-end");
    await sam.press("Preview what will be shared"); await sam.says("Exactly what Design will receive"); await sam.picture("3-preview");
    must(!/tense|hunter2/.test(await sam.frame().getByLabel("Preview").textContent()), "the preview shows what was removed");
    must(sam.sent.length === 0, `sent before Share: ${sam.sent}`);
  });
  await check("Share sends the preview and nothing that was removed or looked sensitive; Kim has it at once, and Lee", async () => {
    await kim.says("Talk to Mini"); await kim.view.waitForTimeout(1500);
    await sam.press("Share with the workspace"); await sam.says("Shared with Design. The recording and draft are gone.");
    must(sam.sent.length > 0 && !/tense|hunter2|password/i.test(sam.sent.join("\n")), `the room was sent ${sam.sent}`);
    await until("the dot on Kim's tab", async () => /new handoff/.test(await kim.tab().textContent()), 15000);
    await kim.picture("4-new-on-the-way-in");
    await kim.debrief(); await kim.says("2 open questions"); await kim.picture("5-list");
    await lee.debrief(); await lee.says("You can read these handoffs."); await lee.picture("5-list-viewer");
  });
  await check("both answer the same question and neither is lost; Sam settles the other", async () => {
    await kim.press(/^Debrief .*Sam Rao/); await kim.says("From Sam Rao"); await sam.press(/^Debrief .*Sam Rao/);
    await kim.picture("6-open");
    await kim.press("Answer “Who owns"); await sam.press("Answer “Who owns");
    await kim.frame().getByRole("textbox").fill("I have it until the second of January, then it goes to Priya."); await kim.picture("7-answering");
    await sam.frame().getByRole("textbox").fill("Lee said yes for the first week.");
    await Promise.all([kim.press("Share answer"), sam.press("Share answer")]);
    for (const p of [kim, sam]) { await p.says("I have it until"); await p.says("Lee said yes"); await p.says("Answered"); }
    await sam.press("Mark as settled: “Should we"); await kim.says("Settled");
  });
  await check("both press Take this at once: one has it on both screens, and the other can take it once it is let go", async () => {
    const label = "Take “Priya will write the runbook”";
    await Promise.all([kim, sam].map((p) => p.press(label)));
    const mine = async (p) => /You took this/.test(await p.text());
    await until("one of them to have it", async () => (await mine(kim)) !== (await mine(sam)) && /Rao took this/.test(await ((await mine(kim)) ? sam : kim).text()));
    const [first, second] = (await mine(kim)) ? [kim, sam] : [sam, kim];
    must(/took this first\./.test(await second.text()), "the second is not told");
    await second.picture("8-taken-first"); await first.picture("8-mine");
    await first.press("Let go of “Priya"); await second.press(label); await first.says(`${second.name} Rao took this`);
    await lee.press(/^Debrief .*Sam Rao/); await lee.says("I have it until"); await lee.picture("9-viewer");
    must((await lee.frame().locator(".ho-page button").count()) === 1, "Lee is offered something to press");
  });
  await check("with the portal away an answer waits and says so, and arrives when it is back", async () => {
    await end(portal.p);
    await kim.says("You are offline", 60000);
    await kim.press("Change your answer to"); await kim.frame().getByRole("textbox").fill("I have it until the third."); await kim.press("Share answer");
    await kim.says("waiting for a connection"); await kim.picture("10-offline");
    await startPortal();
    await sam.says("I have it until the third.", 90000);
    await until("Kim's to stop waiting", async () => !/waiting for a connection|You are offline/.test(await kim.text()), 30000);
  });
  await check("Sam stops sharing: it goes for everyone, and Kim, who has it open, is told", async () => {
    await sam.press("Stop sharing", true); await sam.frame().getByRole("alertdialog").waitFor(); await sam.picture("11-stop");
    await sam.frame().getByRole("alertdialog").getByRole("button", { name: "Stop sharing" }).click();
    await sam.says("You stopped sharing"); await kim.says("This handoff is no longer shared.", 15000); await kim.picture("12-gone");
    await kim.press("All handoffs"); await kim.says("No handoffs yet."); await kim.open(); await kim.debrief(); await kim.says("No handoffs yet.");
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
