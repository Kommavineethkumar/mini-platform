// End-to-end check of Check-ins against the real host: real built package (packages/.local/dev.mini.checkin.minipkg), real worker.js,
// real storage.kv, sandboxed iframe, CSP. Run: node tools/e2e/checkin.e2e.mjs --binary target/release/mini
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
/** A real `mini portal` on loopback (the binary the host is), with Alice, her organisation, a workspace and a project, and the
 *  host's account connected to it. Returns what the org checks need and a `stop`. */
async function startOrg(host) {
  const dir = mkdtempSync(join(tmpdir(), "mini-checkin-org-"));
  mkdirSync(join(dir, "home"), { recursive: true });
  const port = await freePort(), url = `http://127.0.0.1:${port}`;
  let log = "";
  const p = spawn(host.binary, ["portal", "--data", join(dir, "data"), "--listen", `127.0.0.1:${port}`], { env: { ...process.env, HOME: join(dir, "home"), MINI_PORTAL_RATE_LIMIT: "off" }, stdio: ["ignore", "pipe", "pipe"] });
  p.stdout.on("data", (d) => { log += d; }); p.stderr.on("data", (d) => { log += d; });
  const stop = async () => { if (p.exitCode === null) { p.kill("SIGTERM"); await new Promise((r) => { p.once("exit", r); setTimeout(r, 5000); }); } rmSync(dir, { recursive: true, force: true }); };
  try {
    for (const deadline = Date.now() + 20000; !/Mini portal running at/.test(log); await new Promise((r) => setTimeout(r, 100))) if (p.exitCode !== null || Date.now() > deadline) throw new Error(`mini portal did not start:\n${log.slice(-1500)}`);
    const pcall = async (method, path, token, body) => {
      const r = await fetch(`${url}/portal/v1${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      const text = await r.text(); if (!r.ok) throw new Error(`portal ${method} ${path}: ${r.status} ${text.slice(0, 300)}`);
      return JSON.parse(text);
    };
    const run = Date.now().toString(36);
    const code = /Setup code:\s*([A-Z0-9-]{20,})/.exec(log)?.[1];
    if (code) await pcall("POST", "/auth/register", null, { email: `op-${run}@checkin-e2e.test`, name: "Operator", password: randomBytes(12).toString("base64url"), setupCode: code });
    const alice = { email: `alice-${run}@checkin-e2e.test`, name: "Alice", password: randomBytes(12).toString("base64url") };
    const reg = await pcall("POST", "/auth/register", null, alice);
    const A = (method, path, body) => pcall(method, path, reg.token, body);
    const org = (await A("POST", "/orgs", { name: `acme-${run}`, slug: `acme-${run}` })).org.id;
    const workspace = (await A("POST", `/orgs/${org}/workspaces`, { name: "Research" })).workspace.id;
    const project = (await A("POST", `/workspaces/${workspace}/projects`, { name: `Atlas ${run}` })).project.id;
    const hcall = async (method, path, body) => {
      const r = await fetch(host.url + path, { method, headers: { Authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await r.text(); if (!r.ok) throw new Error(`host ${method} ${path}: ${r.status} ${text.slice(0, 300)}`);
      return JSON.parse(text);
    };
    const acct = await hcall("POST", "/api/v1/accounts", { portalUrl: url, ...alice });
    const wsId = `${acct.id}/${workspace}`;
    for (const deadline = Date.now() + 30000; ; await new Promise((r) => setTimeout(r, 300))) {
      const ctx = await hcall("GET", "/api/v1/contexts");
      const a = ctx.accounts.find((x) => x.id === acct.id);
      if (a?.status === "online" && a.orgs.some((o) => o.id === org && o.workspaces.some((w) => w.id === wsId))) break;
      if (Date.now() > deadline) throw new Error("Alice's account did not come online with the workspace");
    }
    await hcall("PUT", "/api/v1/contexts/active", { account: acct.id, org, workspace: wsId, project });
    // The scope Mini's shell sends an app that is open in this project (ui/shell/src/state/collabScope.ts), for the shared checklist.
    const me = (await A("GET", "/me")).user;
    const collab = {
      kind: "project", key: `j:${acct.id}/${org}/${wsId}/${project}`, account: acct.id, orgId: org, workspaceId: wsId, projectId: project,
      label: { workspace: "Research", org: `acme-${run}`, project: `Atlas ${run}` }, role: "owner",
      capabilities: { canRead: true, canWrite: true, canArrange: true, isPersonal: false }, self: { id: me.id, name: "Alice" },
    };
    return { A, context: { account: acct.id, org, workspace: wsId, project }, collab, workspace, project, stop };
  } catch (e) { await stop(); throw e; }
}

const t = await setup();
const bad = [];
try {
  const { page, frame: first } = await t.open("dev.mini.checkin", { w: 900, h: 900 });
  let frame = first;
  page.on("response", (r) => { if (r.status() === 404) bad.push(`${r.url()} ${(r.request().postData() ?? "").slice(0, 200)}`); });
  const body = () => frame.evaluate(() => document.body.textContent);

  await check("opens on Check-ins with an empty feed", async () => {
    await frame.getByText("No check-ins yet.").waitFor({ timeout: 15000 });
    await frame.getByText("Recent check-ins").waitFor();
    await snap(page, "checkin-empty");
  });

  await check("posting a check-in lists it in the feed and clears the form", async () => {
    await frame.getByLabel("Completed").fill("Shipped the importer");
    await frame.getByLabel("Up next").fill("Write the docs");
    await frame.getByLabel("Blockers").fill("Waiting on design review");
    await frame.getByRole("button", { name: "Post check-in" }).click();
    await frame.getByText("Shipped the importer").first().waitFor({ timeout: 10000 });
    const text = await body();
    assert.match(text, /Write the docs/);
    assert.match(text, /Waiting on design review/);
    assert.doesNotMatch(await frame.getByLabel("Completed").inputValue(), /importer/, "the form is cleared after posting");
  });

  await check("a second check-in with a different health is listed first", async () => {
    await frame.getByLabel("Completed").fill("Fixed flaky test");
    await frame.getByLabel("Health").selectOption({ label: "At risk" }).catch(async () => { await frame.getByLabel("Health").selectOption("at_risk"); });
    await frame.getByRole("button", { name: "Post check-in" }).click();
    await frame.getByText("Fixed flaky test").first().waitFor({ timeout: 10000 });
    const articles = await frame.locator("article.entry").allInnerTexts();
    assert.ok(articles.length >= 2, `two entries, got ${articles.length}`);
    assert.match(articles[0], /Fixed flaky test/);
    assert.match(articles[0], /at risk/i);
    await snap(page, "checkin-feed");
  });

  await check("check-ins persist across a reload", async () => {
    await page.reload();
    frame = await (await page.waitForSelector("#frame", { timeout: 30000 })).contentFrame();
    await frame.getByText("Fixed flaky test").first().waitFor({ timeout: 20000 });
    assert.equal(await frame.locator("article.entry").count(), 2);
  });

  await check("Draft from my tasks without Team board installed says so, instead of failing silently", async () => {
    await frame.getByRole("button", { name: "Draft from my tasks" }).click();
    await frame.waitForFunction(() => document.querySelector('[role="alert"], .banner, .notice, [role="status"]')?.textContent?.trim(), null, { timeout: 15000 });
    assert.match(await body(), /Board tasks aren’t available here/);
  });

  await check("Release gates: local milestone, sign-offs add/tick/persist", async () => {
    await frame.getByRole("tab", { name: "Release gates" }).click();
    await snap(page, "checkin-gates");
    await frame.getByRole("textbox", { name: "Local milestone" }).fill("Beta");
    await frame.getByRole("button", { name: "Add milestone" }).click();
    await frame.getByRole("heading", { name: "Sign-offs" }).waitFor({ timeout: 10000 });
    const add = frame.getByRole("button", { name: "Add sign-off" });
    assert.equal(await add.isDisabled(), true, "nothing to add yet");
    await frame.getByPlaceholder("QA smoke pass").fill("QA smoke pass");
    await add.click();
    await frame.getByText("QA smoke pass").first().waitFor({ timeout: 10000 });
    assert.equal(await frame.getByPlaceholder("QA smoke pass").inputValue(), "");
    await frame.getByRole("checkbox", { name: /QA smoke pass/ }).click();
    await frame.getByText(/Reviewed by/).first().waitFor({ timeout: 10000 });
    // Without the Board nobody can say whether its tasks are done, so the signed-off milestone is not called ready or not ready.
    await frame.getByText("Readiness not confirmed").waitFor({ timeout: 10000 });
  });

  await check("milestone and sign-off survive a reload", async () => {
    await page.reload();
    frame = await (await page.waitForSelector("#frame", { timeout: 30000 })).contentFrame();
    await frame.getByRole("tab", { name: "Release gates" }).click();
    await frame.getByLabel("Milestone").first().waitFor({ timeout: 15000 });
    await frame.getByText("QA smoke pass").first().waitFor({ timeout: 15000 });
    assert.equal(await frame.getByRole("checkbox", { name: /QA smoke pass/ }).isChecked(), true);
  });

  await check("Weekly check in a personal workspace explains that it needs a project in an organisation", async () => {
    await frame.getByRole("tab", { name: "Weekly check" }).click();
    await frame.getByText(/needs a project in a team workspace/).waitFor({ timeout: 10000 });
    await snap(page, "checkin-weekly");
  });

  // An organisation workspace with a project: a real portal, Alice signed in on the host, the project's own check-in feed,
  // Release gates from the project's milestones, and the recurring Weekly check.
  let org;
  try {
    org = await startOrg(t.host);
    const ctx = org.context;
    const w = await t.open("dev.mini.checkin", { w: 900, h: 900, context: ctx, collab: org.collab, fresh: true });
    let of = w.frame;
    w.page.on("response", (r) => { if (r.status() >= 400) void r.text().then((b) => bad.push(`${r.status()} ${r.url()} ${(r.request().postData() ?? "").slice(0, 200)} -> ${b.slice(0, 300)}`)).catch(() => bad.push(`${r.status()} ${r.url()}`)); });
    const reopen = async () => { await w.page.reload(); of = await (await w.page.waitForSelector("#frame", { timeout: 30000 })).contentFrame(); };
    await check("a project's check-in feed starts empty, takes a check-in and keeps it across a reload", async () => {
      await of.getByText("No check-ins yet.").waitFor({ timeout: 20000 });
      await of.getByLabel("Completed").fill("Shipped the exporter");
      await of.getByLabel("Up next").fill("Ship the importer");
      await of.getByRole("button", { name: "Post check-in" }).click();
      await of.getByText("Shipped the exporter").first().waitFor({ timeout: 15000 });
      await reopen();
      await of.getByText("Shipped the exporter").first().waitFor({ timeout: 20000 });
    });
    await check("Release gates list the project's milestones, and a sign-off on the shared checklist survives a reload", async () => {
      await org.A("POST", `/projects/${org.project}/milestones`, { title: "Beta", dueDate: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10) });
      await reopen();
      await of.getByRole("tab", { name: "Release gates" }).click();
      await of.getByText("Beta").first().waitFor({ timeout: 20000 });
      await of.getByPlaceholder("QA smoke pass").fill("QA smoke pass");
      await of.getByRole("button", { name: "Add to the checklist" }).click();
      await of.getByRole("button", { name: "Sign off “QA smoke pass”" }).click({ timeout: 15000 });
      await of.getByText(/^You signed, /).first().waitFor({ timeout: 15000 });
      await reopen();
      await of.getByRole("tab", { name: "Release gates" }).click();
      await of.getByRole("button", { name: "Take back your word on “QA smoke pass”" }).waitFor({ timeout: 20000 });
    });
    await check("Weekly check previews, schedules, runs and publishes only on approval", async () => {
      await of.getByRole("tab", { name: "Weekly check" }).click();
      await of.getByRole("region", { name: "Recurring project check" }).waitFor({ timeout: 20000 });
      await snap(w.page, "checkin-weekly-org");
      await of.getByLabel("Time zone").fill("Europe/Berlin");
      await of.getByRole("button", { name: "Preview" }).click();
      await of.getByRole("region", { name: "Preview" }).waitFor({ timeout: 20000 });
      await of.getByRole("button", { name: "Schedule" }).click();
      await of.getByRole("button", { name: "Run this week now" }).click({ timeout: 20000 });
      await of.getByRole("button", { name: "Approve and publish" }).click({ timeout: 20000 });
      await of.getByText(/Published/).first().waitFor({ timeout: 20000 });
    });
    t.errors.splice(0, t.errors.length, ...t.errors.filter((e) => !/Permissions policy violation/i.test(e)));
  } catch (e) { await check("an organisation workspace with a project is set up", async () => { throw e; }); }
  finally { await org?.stop(); }

  // Expected console line: the borrowed fake shell's iframe has no clipboard permission. Team board is deliberately not installed:
  // the view says so in words (checked above) and makes no request for its task-list action, so no 404 is seen at all.
  t.errors.splice(0, t.errors.length, ...t.errors.filter((e) => !/Permissions policy violation/i.test(e)));
  assert.deepEqual(bad, [], `requests answered 4xx/5xx: ${bad.join(", ")}`);
} finally { await t.close(); }
done(t.errors);
