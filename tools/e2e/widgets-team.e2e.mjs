// Widgets in a team, on the real host with the real packages: one `mini portal`, and Alice, Bob and Cara each at a computer of their own
// (three hosts and profiles), in one organisation with one workspace and two projects. What people do with the widgets in their sidebar:
// a task given shows at the other person and is ticked there, also twice in the same moment; an Undo is refused once a teammate was ahead;
// a widget set to another project adds there; the calendar with shared and own events, and Join; a release beside the check-ins; chores,
// subscriptions and belongings the team shares; Portal's own three widgets; someone who may only look; the Portal gone for a while and
// back; signed out and in again; and someone taken out of the workspace, who keeps nothing of it. No browser is needed: what an app keeps
// of the team's lists is written by the SDK's own room code, with that app's token, as its page does.
//   node tools/e2e/widgets-team.e2e.mjs --binary target/debug/mini      (needs packed apps, `pnpm build`; about 35 seconds)
// The packages have to be the ones the binary was built with (`--packages DIR` names another folder than packages/.local): the host takes
// any other for somebody else's app, and the Portal lets no app finish a task for a person.
// KEEP=1 leaves everything up (the addresses are printed) to look at. Not tried here: the shell that draws the cards; that it reads them
// again on the host's word is ui/shell/src/state/widgetNews.ui.test.ts.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { check, done, startRealHost } from "./lib.mjs";
import { startOrg } from "./org-rig.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const at = process.argv.indexOf("--binary"), binary = at > 0 ? process.argv[at + 1] : process.env.MINI_E2E_BINARY;
const from = process.argv.indexOf("--packages"), packages = from > 0 ? resolve(process.argv[from + 1]) : undefined;
if (!binary) { console.log("widgets-team needs the real host: pass --binary target/debug/mini"); process.exit(1); }
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, ask, ms = 15000) => { for (const end = Date.now() + ms; ; await pause(150)) { const got = await ask().catch(() => undefined); if (got) return got; if (Date.now() > end) throw new Error(`waited in vain for: ${what}`); } };
const MIN = 60_000, DAY = 86_400_000;
const day = (n) => { const d = new Date(Date.now() + n * DAY); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

// The SDK's rooms, as an app's page has them.
const tmp = mkdtempSync(join(tmpdir(), "mini-widgets-team-"));
const { build } = createRequire(createRequire(join(root, "package.json")).resolve("vite"))("esbuild");
const built = await build({ stdin: { contents: `export { createCollabRoom } from "./collab"; export { makeKv } from "./caps";`, resolveDir: join(root, "sdk/js/src"), loader: "ts" }, bundle: true, format: "esm", platform: "node", write: false, logLevel: "error" });
writeFileSync(join(tmp, "sdk.mjs"), built.outputFiles[0].text);
const { createCollabRoom, makeKv } = await import(pathToFileURL(join(tmp, "sdk.mjs")).href);

const APPS = ["teamboard", "schedule", "checkin", "chores", "bills", "belongings", "portal"];
/** Someone at their computer. */
function person(host, { context, collab, person: who }) {
  const call = async (method, path, body, token = host.shellToken) => {
    const r = await fetch(`${host.url}/api/v1${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const json = await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error(json?.error?.message ?? `${method} ${path}: ${r.status}`), { status: r.status, code: json?.error?.code, detail: json?.error?.detail });
    return json;
  };
  const looked = new Map();
  /** The widget as the shell reads it: `{status, data, error}`. The host answers one forced run a second. */
  const state = async (app, widget, input) => {
    const key = `${app}/${widget}/${JSON.stringify(input ?? {})}`, wait = (looked.get(key) ?? 0) + 1100 - Date.now();
    if (wait > 0) await pause(wait);
    looked.set(key, Date.now());
    return call("POST", "/widgets/read", { app: `dev.mini.${app}`, widget, force: true, ...(input ? { input } : {}) });
  };
  const see = async (...a) => { const s = await state(...a); assert.equal(s.status, "ok", `${a[0]}/${a[1]}: ${s.status} ${s.error ?? ""}`); return s.data; };
  const run = async (action, input = {}) => { const r = await call("POST", "/actions/invoke", { action, input }); assert.equal(r.status, "ok", `${action}: ${JSON.stringify(r.error ?? r).slice(0, 300)}`); return r.output; };
  const press = (a, more) => run(a.id, { ...a.input, ...more });
  /** Opens an app in a project: its rooms are read and kept on this computer. `write`: what the person does there. */
  const open = async (app, room, project, write = {}) => {
    const id = `dev.mini.${app}`, { token } = await call("POST", `/apps/${id}/token`, {});
    const scope = { ...collab, projectId: project, key: collab.key.replace(/[^/]*$/, project) };
    const request = (method, path, body) => call(method, path.replace(/^\/api\/v1/, ""), body, token);
    const kv = makeKv({ request, cap: (cap, op, args) => request("POST", `/api/v1/cap/${cap}/${op}`, args ?? {}) }, { cacheTtlMs: 0 });
    const off = () => () => {};
    const r = await createCollabRoom({ kv, request, scope: () => scope, workspace: () => scope.workspaceId, appId: () => id, post() {}, onScope: off, onLocal: off, hostEvent: off, onVisibility: off }, room);
    await until(`${who.name}'s ${app}`, async () => r.status === "live");
    // What Chores, Bills and Belongings keep beside a room of theirs (teamCopy.ts `keepMe`).
    if (["chores", "bills", "belongings"].includes(app)) await kv.set(`me:${scope.key}`, { v: 1, id: who.id, on: day(0), in: "Atlas" });
    for (const [key, value] of Object.entries(write)) await r.batch([{ op: "set", id: key, value }]);
    await pause(250);
    r.close();
  };
  const go = (project) => call("PUT", "/contexts/active", { ...context, project });
  return { name: who.name, me: { id: who.id, name: who.name }, who, host, context, call, state, see, run, press, open, go };
}
const titled = (d, words) => d.items?.find((i) => i.title === words);
const titles = (d) => (d.items ?? []).map((i) => i.title);
const buttons = (d) => [...(d.actions ?? []), ...(d.items ?? []).flatMap((i) => [i.action, ...(i.more ?? [])])].filter(Boolean).map((a) => a.label);

const hosts = await Promise.all([1, 2, 3].map(() => startRealHost(binary, packages)));
let org;
try {
  await Promise.all(hosts.map(async (h) => { for (const a of APPS) await h.install(`dev.mini.${a}`); }));
  const others = (await person(hosts[0], { person: {} }).call("GET", "/apps")).filter((a) => APPS.includes(a.id.slice(9)) && a.source !== "local").map((a) => a.manifest.name);
  if (others.length) console.log(`  note  not the packages this binary was built with: ${others.join(", ")}. Ticks on a team's board are refused below for that reason alone.`);
  org = await startOrg(hosts[0]);
  const alice = person(hosts[0], org), bob = person(hosts[1], await org.join(hosts[1], "Bob")), cara = person(hosts[2], await org.join(hosts[2], "Cara"));
  const atlas = org.project, beacon = (await org.A("POST", `/workspaces/${org.workspace}/projects`, { name: "Beacon" })).project.id;
  const mine = (p, input) => p.see("teamboard", "my-open", input), due = (p, input) => p.see("teamboard", "due-soon", input);

  await check("a task Alice gives Bob shows in his widget; he ticks it there, she sees it, and her computer is told at once", async () => {
    const told = new Promise((yes) => {
      const ws = new WebSocket(`${alice.host.url.replace("http", "ws")}/api/v1/events?token=${alice.host.shellToken}`);
      ws.onmessage = (m) => { const e = JSON.parse(m.data); if (e.type === "portal.invalidate" && e.appId === "dev.mini.teamboard" && e.scopes.includes("tasks")) { yes(true); ws.close(); } };
      setTimeout(() => { yes(false); ws.close(); }, 10_000).unref();
    });
    await alice.run("teamboard.task.create.v1", { title: "Write the launch text", assignee: "Bob", due: "tomorrow" });
    // What the shell reads the widgets on screen again on (ui/shell/src/state/widgetNews.ts).
    assert.equal(await told, true);
    assert.deepEqual([(await mine(alice)).kind, titles(await mine(bob))], ["empty", ["Write the launch text"]]);
    const hers = titled(await due(alice), "Write the launch text");
    assert.equal(hers.subtitle, "Due tomorrow · Bob");
    assert.deepEqual([hers.action, hers.more], [undefined, undefined], "a colleague's task has no buttons");
    const row = titled(await mine(bob), "Write the launch text");
    assert.equal(row.action.label, "Mark done");
    await bob.press(row.action);
    assert.equal((await mine(bob)).kind, "empty");
    assert.equal((await due(alice)).kind, "empty");
    await bob.press(row.action.undo);
    assert.deepEqual(titles(await due(alice)), ["Write the launch text"]);
  });

  await check("two people press the same tick in the same moment: both are done, and one Undo brings it back", async () => {
    await alice.run("teamboard.task.create.v1", { title: "Order chairs", due: "today" });
    const [a, b] = (await Promise.all([due(alice), due(bob)])).map((d) => titled(d, "Order chairs").action);
    assert.deepEqual((await Promise.all([alice.press(a), bob.press(b)])).map((r) => r.task.column), ["Done", "Done"]);
    // And a third from a card drawn before: it is so already, so there is nothing to take back.
    assert.equal((await bob.press(b)).undo, null);
    await alice.press(a.undo);
    await bob.press(b.undo);
    assert.ok(titled(await due(bob), "Order chairs"));
  });

  await check("an Undo, or a press on an old card, that a teammate was ahead of changes nothing and says why", async () => {
    const row = titled(await due(bob), "Order chairs"), id = row.id, later = row.more.find((m) => m.label === "Move to tomorrow");
    await bob.press(row.action);
    await alice.run("teamboard.task.update.v1", { id, column: "Doing", due: day(20) });
    for (const a of [row.action.undo, row.action]) await assert.rejects(bob.press(a), { code: "conflict", message: "A teammate moved this task in the meantime, so it stays where they put it." });
    await assert.rejects(bob.press(later), { code: "conflict", message: "A teammate changed the date in the meantime, so theirs stays." });
    assert.equal(titled(await due(bob, { days: 30 }), "Order chairs").subtitle.endsWith("· Doing"), true);
  });

  await check("set to another project, a widget shows that one and adds there, and offers no Undo a teammate could lose by", async () => {
    assert.deepEqual((await bob.run("teamboard.widget.boards.v1")).choices.map((c) => c.label), ["Beacon"]);
    const there = await mine(bob, { project: beacon });
    assert.deepEqual([there.kind, there.chosen], ["empty", { text: "Beacon" }]);
    const added = await bob.press(there.add, { [there.add.field]: "Buy the banner" });
    assert.deepEqual([added.task.column, added.task.assignee, added.undo], ["To do", "Bob", undefined]);
    assert.deepEqual(titles(await mine(bob, { project: beacon })), ["Buy the banner"]);
    assert.equal(titled(await mine(bob), "Buy the banner"), undefined);
    const soon = await due(alice, { project: beacon, days: 3 });
    await alice.press(soon.add, { [soon.add.field]: "Book the hall" });
    const row = titled(await due(bob, { project: beacon, days: 3 }), "Book the hall");
    assert.equal(row.subtitle, "Due today");
    // A press in a widget of another project reaches that one, not the one in front.
    await bob.press(row.action);
    assert.equal(titled(await due(alice, { project: beacon, days: 3 }), "Book the hall"), undefined);
    const board = await org.A("GET", `/projects/${beacon}/board`);
    assert.deepEqual(board.tasks.map((t) => [t.title, t.column]).sort(), [["Book the hall", "done"], ["Buy the banner", "todo"]]);
  });

  await check("Up next: a shared event at everyone, Only me at one, each calendar on its own, and Join while it can be joined", async () => {
    const now = Date.now(), meeting = (title, start, more) => ({ title, kind: "meeting", start, end: start + 30 * MIN, host: alice.me, attendees: [bob.me], ...more });
    await alice.open("schedule", "schedule", atlas, { sync: meeting("Team sync", now + 3 * MIN, { link: "https://meet.example.test/sync" }) });
    await bob.open("schedule", "schedule", atlas);
    const { token } = await bob.call("POST", "/apps/dev.mini.schedule/token", {});
    await bob.call("POST", "/cap/storage.kv/set", { key: "collab/v1/p/schedule-private/e/own", value: { value: meeting("Call the dentist", now + 90 * MIN, { host: bob.me, attendees: [] }), seq: 1, by: bob.me.id, at: now } }, token);
    const all = await bob.see("schedule", "next");
    assert.deepEqual(all.items.map((i) => [i.title, i.private]), [["Team sync", false], ["Call the dentist", true]]);
    assert.deepEqual([all.actions.map((a) => a.label), all.glance.text], [["Join"], "Next in 3 min"]);
    assert.deepEqual([titles(await bob.see("schedule", "next", { calendar: "shared" })), titles(await bob.see("schedule", "next", { calendar: "mine" }))], [["Team sync"], ["Call the dentist"]]);
    assert.deepEqual(titles(await alice.see("schedule", "next")), ["Team sync"]);
  });

  await check("Check-ins: what a teammate wrote, and how far the project's next release is", async () => {
    await bob.run("checkin.post.v1", { done: "Shipped the exporter", blockers: "Waiting for the logo", health: "at_risk" });
    const { milestone } = await org.A("POST", `/projects/${atlas}/milestones`, { title: "Beta", dueDate: day(14) });
    const parts = await Promise.all(["Pack the build", "Tell the press"].map((title) => alice.run("teamboard.task.create.v1", { title, assignee: "me" })));
    for (const { task } of parts) await org.A("PATCH", `/tasks/${task.id}`, { milestoneId: milestone.id });
    const line = async () => titled(await alice.see("checkin", "latest"), "Beta").subtitle;
    assert.deepEqual([titled(await alice.see("checkin", "latest"), "Bob").subtitle, await line()], ["At risk · Waiting for the logo", "0 of 2 tasks complete"]);
    await alice.press(titled(await mine(alice), "Pack the build").action);
    assert.equal(await line(), "1 of 2 tasks complete");
    const d = await alice.see("checkin", "latest");
    assert.deepEqual([d.add, d.footer.text], [undefined, "Write a check-in"], "no box: everyone in the project would read it");
  });

  await check("chores, subscriptions and belongings of the team stand above for whoever they wait for, and nobody is told there are none", async () => {
    await alice.open("chores", "chores", atlas, { "c:dishes": { v: 1, name: "Empty the dishwasher", every: 1, unit: "day", log: [day(-3)] } });
    await alice.open("bills", "subscriptions", atlas, { "s:fonts": { kind: "sub", name: "Font licence", amount: 9900, currency: "EUR", every: 1, unit: "year", start: day(10), owner: bob.me } });
    await alice.open("belongings", "equipment", atlas, { "i:camera": { kind: "item", name: "Camera", owner: alice.me, holder: { ...bob.me, since: day(-5), back: day(1) } } });
    await bob.open("chores", "chores", atlas, { [`t:dishes:${bob.me.id}`]: { name: "Bob", since: Date.now() - DAY } });
    await Promise.all([[bob, "bills", "subscriptions"], [bob, "belongings", "equipment"], [cara, "chores", "chores"], [cara, "bills", "subscriptions"], [cara, "belongings", "equipment"]].map(([p, app, room]) => p.open(app, room, atlas)));
    const [chores, bills, things] = await Promise.all([bob.see("chores", "due"), bob.see("bills", "upcoming"), bob.see("belongings", "coming")]);
    assert.deepEqual([chores.items[0].title, /^Your turn/.test(chores.items[0].subtitle), chores.items[0].action], ["Empty the dishwasher", true, undefined]);
    assert.deepEqual([bills.items[0].title, /^Keep or cancel it by/.test(bills.items[0].subtitle), bills.glance.text], ["Font licence", true, "1 waiting for you"]);
    assert.deepEqual([things.items[0].title, /^Due back/.test(things.items[0].subtitle)], ["Camera", true]);
    const words = async (app, w) => (await cara.see(app, w)).empty?.text;
    assert.deepEqual([await words("chores", "due"), await words("bills", "upcoming"), await words("belongings", "coming")],
      ["None of the team's chores wait for you.", "None of the team's subscriptions wait for you.", "Nothing the team shares waits for you."]);
  });

  await check("Portal's widgets: what waits for a decision at the owner, the organisation and the projects", async () => {
    await org.A("POST", `/orgs/${org.context.org}/agent-requests`, { summary: "Send the newsletter", risk: "high" });
    const waits = await alice.see("portal", "approvals");
    assert.deepEqual([titles(waits), waits.glance.text, waits.items[0].private], [["Send the newsletter"], "1 waiting", true]);
    // One of somebody else's requests is not a member's to see.
    assert.equal((await bob.see("portal", "approvals")).kind, "empty");
    const hers = await alice.see("portal", "organisation"), seen = Object.fromEntries(hers.items.map((i) => [i.title, i.badge]));
    assert.deepEqual([seen.Members, seen["Approvals waiting"], seen.Teams, hers.value, hers.subtitle], ["3", "1", "1", 1, "to review"]);
    const his = await bob.see("portal", "organisation");
    assert.deepEqual([titles(his), his.value, his.subtitle], [["Teams"], 1, "team"]);
    assert.deepEqual(titles(await bob.see("portal", "projects")).map((t) => t.split(" ")[0]).sort(), ["Atlas", "Beacon"]);
  });

  await check("someone who may only look sees the same rows and no button that would be refused", async () => {
    await org.A("POST", `/workspaces/${org.workspace}/members`, { userId: cara.me.id, role: "viewer" });
    await alice.run("teamboard.task.create.v1", { title: "Call the printer", due: "today" });
    for (const input of [undefined, { project: beacon }]) for (const d of [await due(cara, input), await mine(cara, input)]) assert.deepEqual([d.add, buttons(d)], [undefined, []]);
    assert.ok(titled(await due(cara), "Call the printer"));
    assert.deepEqual(buttons(await cara.see("checkin", "latest")), []);
    await assert.rejects(cara.run("teamboard.task.create.v1", { title: "Not mine to add" }), { code: "forbidden" });
  });

  await check("the Portal gone for a while: each card keeps what it said and says that it is old; back, they go on", async () => {
    const team = [["teamboard", "due-soon"], ["checkin", "latest"], ["portal", "approvals"], ["portal", "organisation"], ["portal", "projects"]];
    const before = []; for (const [app, w] of team) before.push(titles(await alice.see(app, w)));
    await org.halt();
    for (const [i, [app, w]] of team.entries()) {
      const s = await alice.state(app, w);
      assert.deepEqual([s.status, titles(s.data)], ["error", before[i]]);
      // The shell and the Dashboard say what stands before the colon.
      assert.match(s.error, /^Could not reach the portal: /);
    }
    // What this computer keeps goes on as it is.
    assert.ok(titled(await alice.see("schedule", "next"), "Team sync"));
    assert.equal((await bob.see("chores", "due")).items[0].title, "Empty the dishwasher");
    await assert.rejects(alice.run("teamboard.task.create.v1", { title: "While away" }), { code: "upstream_error" });
    await org.resume();
    for (const [i, [app, w]] of team.entries()) assert.deepEqual(titles(await alice.see(app, w)), before[i]);
  });

  await check("signed out, a widget asks to sign in again; signed in, it goes on", async () => {
    const { token } = await (await fetch(`${org.url}/portal/v1/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: cara.who.email, password: cara.who.password }) })).json();
    await fetch(`${org.url}/portal/v1/me/sessions/revoke-others`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
    for (const [app, w] of [["teamboard", "due-soon"], ["portal", "projects"]]) { const s = await cara.state(app, w); assert.deepEqual([s.status, /^Sign in again: /.test(s.error)], ["error", true]); }
    await org.connect(cara.host, { ...cara.who, token });
    assert.ok(titled(await due(cara), "Call the printer"));
  });

  await check("a project that is gone: a widget set to it says so and shows the board in front", async () => {
    const { project } = await org.A("POST", `/workspaces/${org.workspace}/projects`, { name: "Short lived" });
    assert.deepEqual((await due(bob, { project: project.id })).chosen, { text: "Short lived" });
    await org.A("DELETE", `/projects/${project.id}`);
    const d = await due(bob, { project: project.id });
    assert.deepEqual([d.chosen, d.add.input.project, !!titled(d, "Call the printer")], [{ gone: "project" }, undefined, true]);
  });

  await check("someone taken out of the workspace keeps nothing of it in any widget, and what was set to its project says it is not there", async () => {
    await org.A("DELETE", `/workspaces/${org.workspace}/members/${bob.me.id}`);
    await until("Bob's Mini to leave the workspace", async () => !(await bob.call("GET", "/contexts")).active.account);
    const words = /Atlas|Beacon|printer|launch text|Order chairs|banner|Team sync|exporter|logo|dishwasher|Font|Camera|newsletter/;
    for (const [app, w, input] of [["teamboard", "my-open"], ["teamboard", "due-soon"], ["schedule", "next"], ["checkin", "latest"], ["chores", "due"], ["bills", "upcoming"], ["belongings", "coming"], ["portal", "approvals"], ["portal", "organisation"], ["portal", "projects"], ["teamboard", "due-soon", { project: atlas }]]) {
      const s = await bob.state(app, w, input);
      assert.equal(s.status, "ok", `${app}/${w}: ${s.error}`);
      assert.doesNotMatch(JSON.stringify(s.data), words, `${app}/${w}`);
      if (input) assert.deepEqual(s.data.chosen, { gone: "project" });
      if (app === "portal") assert.equal(s.data.empty.text, "Open a team workspace to see this, or connect an account.");
    }
  });
  if (process.env.KEEP) { console.log("Left up:", JSON.stringify({ portal: org.url, alice: alice.host.url, bob: bob.host.url, cara: cara.host.url })); await new Promise((r) => { process.once("SIGTERM", r); process.once("SIGINT", r); }); }
} catch (e) { await check("the organisation and its people are set up", async () => { throw e; }); }
finally {
  await Promise.allSettled(hosts.map((h) => h.close()));
  await org?.stop();
  rmSync(tmp, { recursive: true, force: true });
}
done();
