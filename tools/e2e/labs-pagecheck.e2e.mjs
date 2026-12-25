// Page checks (Labs, the Browser's `labsPageChecks`) against the real host with the Chromium engine: a person records a sign-up on a
// small site, with real mouse and keyboard on the engine's own page, and the check is run again, made to fail, repaired, called the
// way another app calls it, edited, renamed, copied, deleted and brought back, saved to a file and opened, and all run at once. Not in gate-list.txt: it needs the built shell, the packed apps and a Chrome:
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile MINI_ENGINE_NO_SANDBOX=1 CHROME=/path/to/chrome [MINI_SHOTS=dir] \
//   node tools/e2e/labs-pagecheck.e2e.mjs --binary target/debug/mini --packages-dir packages/.local
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { chromePath } from "../chrome-path.mjs";
import { browserMenuRow, check, done, setup } from "./lib.mjs";

process.env.MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM ??= chromePath();
const argOf = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const SHOTS = process.env.MINI_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const BROWSER = "dev.mini.browser", CHROMIUM = "dev.mini.engine.chromium";

// The site. `site` is what changes between runs, as a real site would between two releases.
const site = { create: "Create account", createId: "create", createTag: "button", broken: false, slow: 0 };
const signups = [];
const CSS = `<style>body{font:16px/1.5 system-ui;margin:0;color:#1d2433;background:#f6f7f9}header{padding:18px 40px;background:#fff;border-bottom:1px solid #e3e6ec;display:flex;gap:24px;align-items:center}header b{font-size:18px}header a{color:#3b4a66;text-decoration:none}main{max-width:460px;margin:36px auto;background:#fff;border:1px solid #e3e6ec;border-radius:12px;padding:28px 32px}h1{font-size:24px;margin:0 0 18px}label{display:block;margin:14px 0 4px;font-size:14px;color:#44506a}input[type=text],input[type=email],input[type=password],select{width:100%;box-sizing:border-box;padding:9px 11px;font:inherit;border:1px solid #c9cfdb;border-radius:8px;background:#fff}.t{display:flex;gap:8px;align-items:center}button{margin-top:18px;padding:10px 18px;font:600 15px system-ui;border:0;border-radius:8px;background:#2454d6;color:#fff}li{display:flex;justify-content:space-between;align-items:center;padding:10px 0;border-bottom:1px solid #eef0f4;list-style:none}li button{margin:0;padding:6px 12px;background:#eef1f7;color:#1d2433}ul{padding:0;margin:0}</style>`;
const html = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>${CSS}</head><body><header><b>Harbour Books</b><a href="/">Home</a><a href="/people">People</a></header>${body}</body></html>`;
const signup = () => html("Join Harbour Books", `<main><h1>Join Harbour Books</h1><form method="post" action="/join">
  <label for="em">Email</label><input id="em" name="email" type="email">
  <label for="pw">Password</label><input id="pw" name="password" type="password">
  <label for="pl">Plan</label><select id="pl" name="plan"><option>Reader</option><option>Family</option><option>Library</option></select>
  <label class="t"><input type="checkbox" name="ok"> I agree to the terms</label>
  <${site.createTag} type="submit" id="${site.createId}">${site.create}</${site.createTag}></form></main>${site.broken ? "<script>setTimeout(function(){ console.error('Payment script failed to load: 503'); }, 50)</script>" : ""}`);
const people = html("People", `<main><h1>People</h1><ul id="who">${["Ada", "Bob", "Cy"].map((n) => `<li><span>${n}</span><button onclick="if(confirm('Remove ${n}?'))this.closest('li').remove()">Remove</button></li>`).join("")}</ul></main>`);
const srv = createServer(async (q, s) => {
  const u = new URL(q.url, "http://x"), send = (body) => { s.writeHead(200, { "content-type": "text/html" }); s.end(body); };
  if (site.slow) await new Promise((r) => setTimeout(r, site.slow));
  if (u.pathname === "/join" && q.method === "POST") {
    let raw = ""; for await (const c of q) raw += c;
    signups.push(Object.fromEntries(new URLSearchParams(raw)));
    s.writeHead(303, { location: "/welcome" }); return s.end();
  }
  if (u.pathname === "/join") return send(signup());
  if (u.pathname === "/people") return send(people);
  if (u.pathname === "/welcome") { const w = signups.at(-1) ?? {}; return send(html("Welcome", `<main><h1>Welcome, ${String(w.email ?? "you").split("@")[0]}</h1><p>Your ${w.plan ?? "Reader"} plan is ready.</p></main>`)); }
  if (u.pathname === "/favicon.ico") { s.writeHead(204); return s.end(); }
  if (u.pathname === "/") return send(html("Harbour Books", `<main><h1>Harbour Books</h1><p><a href="/join">Join</a></p></main>`));
  s.statusCode = 404; s.end("no");
});
await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
const base = `http://localhost:${srv.address().port}`;

// The host refuses to start an engine whose pack is more than some weeks behind Chrome's security updates (ER1). The engine here is
// the Chrome in CHROME, not the pack's download, and it only opens this script's own localhost pages from a profile that is thrown
// away, so the script installs a copy of the pack dated today, as crates/mini-host/tests/engines.rs does. Nothing of it is kept.
const { unzipSync, zipSync, strFromU8, strToU8 } = createRequire(new URL("../../sdk/js/package.json", import.meta.url))("fflate");
const from = resolve(argOf("packages-dir", "packages/.local")), packageDir = mkdtempSync(join(tmpdir(), "mini-pagecheck-"));
process.once("exit", () => rmSync(packageDir, { recursive: true, force: true }));
for (const a of [BROWSER, "dev.mini.agent"]) copyFileSync(join(from, `${a}.minipkg`), join(packageDir, `${a}.minipkg`));
const pack = unzipSync(readFileSync(join(from, `${CHROMIUM}.minipkg`))), packManifest = JSON.parse(strFromU8(pack["manifest.json"]));
packManifest.engine.minUpstream = new Date().toISOString().slice(0, 10);
pack["manifest.json"] = strToU8(JSON.stringify(packManifest));
writeFileSync(join(packageDir, `${CHROMIUM}.minipkg`), zipSync(pack));

const t = await setup({ packageDir });
const call = async (method, path, body, token = t.host.shellToken) => {
  const r = await fetch(t.host.url + path, { method, headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const x = await r.text();
  try { return JSON.parse(x); } catch { return x; }
};
const act = (action, input, token) => call("POST", "/api/v1/actions/invoke", { action, input, context: { workspace: t.host.workspaceId } }, token);
const until = async (what, fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) assert.fail(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 200)); } };

try {
  for (const a of [BROWSER, CHROMIUM, "dev.mini.agent"]) await t.host.install(a);
  // Full mode and an allow rule for agents: what refuses them below is the feature itself, not a question.
  await call("PUT", "/api/v1/settings", { "agent.mode": "full" });
  for (const actorKind of ["agent", "external"]) await call("POST", "/api/v1/rules", { actorKind, actionPattern: "browser.*", decision: "allow" });
  const chosen = await call("PUT", "/api/v1/settings", { "browser.engine": CHROMIUM });
  assert.equal(chosen.error, undefined, `the Chromium engine can be used: ${JSON.stringify(chosen).slice(0, 300)}`);
  const { page, frame } = await t.open(BROWSER, { shell: "Browser", w: 1360, h: 820 });
  await page.getByRole("button", { name: "Skip for now" }).click({ timeout: 1500 }).catch(() => {});
  const shot = async (name) => { if (SHOTS) { await page.waitForTimeout(350); await page.screenshot({ path: `${SHOTS}/${name}.png` }); } };
  const set = async (v) => { await call("PUT", `/api/v1/apps/${BROWSER}/settings`, { labsPageChecks: v }); await frame.waitForTimeout(1200); };
  const go = async (u) => {
    for (let n = 0; ; n++) {
      await page.keyboard.press("Escape"); await page.waitForTimeout(300);
      await page.getByRole("button", { name: /^Address|Search or type an address/ }).first().click({ timeout: 4000 });
      const field = page.getByRole("combobox", { name: "Address and search" }).first();
      await field.waitFor({ timeout: 4000 }); await field.fill(u); await page.waitForTimeout(400); await field.press("Enter");
      await frame.waitForTimeout(3000);
      if ((await page.getByRole("button", { name: /^Address: localhost/ }).count()) > 0) return;
      if (n === 2) { await shot("did-not-go"); assert.fail(`the Browser did not go to ${u}`); }
    }
  };
  // The engine's page is a canvas: a press is a press on the picture, sent on as real input. Positions are read from a second Chrome
  // page of the same size, so the script never looks inside the engine.
  const canvas = () => frame.locator("canvas.eng-canvas:visible").first();
  const ruler = await t.browser.newPage();
  const at = async (path, pick) => {
    const box = await canvas().boundingBox();
    await ruler.setViewportSize({ width: Math.round(box.width), height: Math.round(box.height) });
    await ruler.goto(base + path);
    const b = await pick(ruler).boundingBox();
    return { x: box.x + b.x + b.width / 2, y: box.y + b.y + b.height / 2 };
  };
  const press = async (path, pick) => { const p = await at(path, pick); await page.mouse.move(p.x, p.y); await page.mouse.click(p.x, p.y); await page.waitForTimeout(450); };
  const more = async (name) => {
    await page.getByRole("button", { name: "More", exact: true }).first().click(); await page.waitForTimeout(400);
    const item = await browserMenuRow(page, name);
    assert.ok(item, `the menu has no ${name}`);
    await item.click({ timeout: 5000 });
  };
  /** Each part builds on the one before, so the first that fails ends the run. */
  const step = async (name, fn) => { let ok = false; await check(name, async () => { try { await fn(); ok = true; } catch (e) { await shot("failed-here"); throw e; } }); if (!ok) throw new Error("the parts after it were not run"); };
  const bar = frame.locator(".pc-bar"), dock = frame.locator(".pc-dock"), said = async () => (await frame.locator(".pc-said").textContent()) ?? "";
  /** The bar shows at once and says that it is getting ready; what is done on the page counts from when it says Recording. By then the page also has its new height. */
  const recording = async () => {
    await frame.locator('.pc-bar[aria-label="Recording a page check"]').waitFor();
    await until("the page to have its new height", () => canvas().evaluate((c) => Math.abs(c.height / devicePixelRatio - c.getBoundingClientRect().height) < 2));
  };
  const steps = () => frame.locator(".pc-say").allTextContents();
  // The Browser's own list: in Mini's window the sidebar has the tabs, and the Browser draws no strip of its own to count.
  const tabCount = async () => (await act("browser.tabs.list.v1", {})).output.tabs.length;

  await step("off, nothing of it is there, and the actions say so", async () => {
    await go(`${base}/join`);
    await page.getByRole("button", { name: "More", exact: true }).first().click(); await page.waitForTimeout(400);
    assert.equal(await browserMenuRow(page, /page check/i), undefined);
    await page.keyboard.press("Escape");
    assert.match(JSON.stringify(await act("browser.checks.list.v1", {})), /Turn on Page checks in Labs first/);
  });

  await step("on, the panel is empty and says what to do", async () => {
    await set(true);
    await more("Page checks");
    await dock.getByText("No page checks yet").waitFor();
    await shot("01-empty");
  });

  await step("a sign-up is recorded as sentences, the password as a place for it", async () => {
    await dock.getByRole("button", { name: "Record a page check" }).click();
    await recording();
    await press("/join", (p) => p.locator("#em")); await page.keyboard.type("ada@example.com", { delay: 25 });
    await until("the field being typed in is named", async () => /Typing in Email/.test(await bar.textContent()));
    await press("/join", (p) => p.locator("#pw")); await page.keyboard.type("correct-horse", { delay: 25 });
    await press("/join", (p) => p.locator("input[type=checkbox]"));
    await until("the tick is a step", async () => /Tick “I agree to the terms”/.test(await bar.textContent()));
    await shot("02-recording");
    await press("/join", (p) => p.locator("#create"));
    await until("the press is a step though it left the page at once", async () => /Create account/.test(await bar.textContent()));
    assert.equal(signups.at(-1)?.email, "ada@example.com");
  });

  await step("Check something here points at a part without using it, and asks what must be true", async () => {
    await frame.waitForTimeout(800);
    await bar.getByRole("button", { name: "Check something here" }).click(); await frame.waitForTimeout(400);
    const p = await at("/welcome", (r) => r.locator("h1"));
    await page.mouse.move(p.x, p.y); await page.waitForTimeout(250); await page.mouse.move(p.x + 2, p.y); await page.waitForTimeout(300);
    await shot("03-pointing");
    await page.mouse.click(p.x, p.y);
    await dock.getByText(/What must be true about “Welcome, ada”/).waitFor();
    await shot("04-choosing");
    await dock.getByRole("button", { name: "Add check" }).click();
    await until("the check is a step", async () => /shows “Welcome, ada”/.test(await bar.textContent()));
  });

  await step("Stop shows the steps to look through; one value becomes a blank; it saves", async () => {
    await bar.getByRole("button", { name: "Stop" }).click();
    await dock.getByText("Look through the steps").waitFor();
    assert.deepEqual(await steps(), [`Open localhost:${new URL(base).port}/join`, "Type “ada@example.com” in Email", "Your password goes here, in Password", "Tick “I agree to the terms”", "Click “Create account”", "Check that the page shows “Welcome, ada”"]);
    await shot("05-review");
    await dock.getByRole("button", { name: "Change step 2" }).click();
    await dock.getByRole("button", { name: /Use a different value each run/ }).click();
    await shot("06-blank");
    await dock.getByRole("button", { name: "Use this name" }).click();
    assert.equal((await steps())[1], "Type your email in Email");
    await dock.getByLabel("Name").fill("Join Harbour Books");
    await dock.getByRole("button", { name: "Save check" }).click();
    await dock.getByRole("button", { name: "Run", exact: true }).waitFor();
  });

  const typePassword = async () => {
    await dock.getByText(/Type your password on the page/).waitFor({ timeout: 25000 });
    await page.waitForTimeout(500);
    await press("/join", (p) => p.locator("#pw")); await page.keyboard.type("correct-horse", { delay: 20 });
    await dock.getByRole("button", { name: "Go on" }).click();
  };
  await step("it runs again in a tab of its own, waits for the password, and passes in one sentence", async () => {
    const before = signups.length, tabsBefore = await tabCount();
    await dock.getByRole("button", { name: "Run", exact: true }).click();
    await dock.getByText(/Type your password on the page/).waitFor({ timeout: 25000 });
    assert.equal(await tabCount(), tabsBefore + 1, "the run has a tab of its own");
    await shot("07-your-turn");
    await typePassword();
    await until("a result", async () => /^Passed in/.test(await said()), 30000);
    await shot("08-passed");
    assert.match(await said(), /^Passed in .*, 6 steps$/);
    assert.equal(signups.length, before + 1);
    assert.equal(signups.at(-1).password, "correct-horse");
  });

  let id;
  await step("another app gets the list and can run it; an agent can do neither", async () => {
    const { output } = await act("browser.checks.list.v1", {});
    id = output.checks[0].id;
    assert.deepEqual({ ...output.checks[0], id: 0, last: { ...output.checks[0].last, at: 0, ms: 0, said: "" } }, { id: 0, name: "Join Harbour Books", startHost: new URL(base).host, steps: 6, inputs: [{ name: "email", default: "ada@example.com" }], last: { ok: true, at: 0, ms: 0, said: "" } });
    // An agent's run in Mini (the Agent app's own token with a task) and an outside assistant (the command line's token, as an agent).
    const { token: agent } = await call("POST", "/api/v1/apps/dev.mini.agent/token", {});
    const cli = JSON.parse(readFileSync(join(dirname(t.host.workspace), "profile", "runtime.json"), "utf8")).cliToken;
    for (const action of ["browser.checks.list.v1", "browser.checks.run.v1", "browser.checks.record.v1"]) {
      const body = { action, input: action.includes("run") ? { id } : {}, context: { workspace: t.host.workspaceId } };
      const inside = JSON.stringify(await call("POST", "/api/v1/cap/actions.invoke/invoke", { ...body, task: "run_pagecheck" }, agent));
      const outside = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${cli}`, "content-type": "application/json", "x-mini-as-agent": "test-assistant" }, body: JSON.stringify(body) }).then((r) => r.text());
      assert.match(inside, /Page checks are the person's own/, `${action}, an agent's run: ${inside.slice(0, 200)}`);
      assert.match(outside, /Page checks are the person's own/, `${action}, an outside assistant: ${outside.slice(0, 200)}`);
    }
    assert.equal(await bar.count(), 0, "nothing started recording");
  });

  await step("a renamed button that kept its id: the check goes on, says so, and offers to take it over", async () => {
    site.create = "Join now";
    await dock.getByRole("button", { name: "Run", exact: true }).click();
    await typePassword();
    await until("a result", async () => /^Passed in/.test(await said()), 40000);
    await dock.getByText("The button is now called “Join now”, still found by its id").first().waitFor();
    await dock.getByText("“Create account” is now called “Join now”. Look for that name from now on?").waitFor();
    await shot("09-repair-offer");
    await dock.getByRole("button", { name: "Update the check" }).click();
    await until("the offer goes", async () => (await dock.getByRole("button", { name: "Update the check" }).count()) === 0);
  });

  await step("a button that is another one now: it fails, names it, marks the place, and keeps a picture with the password covered", async () => {
    Object.assign(site, { create: "Start free trial", createId: "trial-start", broken: true });
    const before = signups.length;
    await dock.getByRole("button", { name: "Run", exact: true }).click();
    await typePassword();
    await until("a result", async () => /^Failed at/.test(await said()), 40000);
    await frame.locator(".pc-shot img").waitFor();
    await frame.waitForTimeout(500);
    await shot("10-failed");
    assert.equal(await said(), "Failed at step 5: could not find a button named “Join now”");
    assert.match(await dock.textContent(), /There is a button “Start free trial”/);
    assert.match(await dock.textContent(), /“Join now” is gone. “Start free trial” is in the same place: use it from now on\?/);
    assert.match(await dock.textContent(), /Payment script failed to load: 503/);
    assert.equal(signups.length, before, "the other button was never pressed");
    await frame.locator(".pc-shot").click(); await frame.waitForTimeout(500); await shot("11-picture");
    await page.keyboard.press("Escape");
    await frame.waitForTimeout(400);
    await dock.getByRole("button", { name: "Copy report" }).click();
    await dock.getByRole("button", { name: "Update the check" }).click(); await frame.waitForTimeout(500);
  });

  await step("an app's run with another value answers step by step, with the value in no sentence", async () => {
    const running = act("browser.checks.run.v1", { id, values: { email: "grace@example.com" } });
    await typePassword();
    const { output: o } = await running;
    // The person's page says "Welcome, grace": the recorded text no longer holds, and the check says exactly that.
    assert.equal(o.ok, false);
    assert.equal(o.said, "Failed at step 6: the page does not show “Welcome, ada”");
    assert.equal(o.steps[5].note, "That place says “Welcome, grace”.");
    assert.equal(o.steps[1].say, "Type your email in Email");
    assert.equal(o.hasPicture, true);
    assert.equal(signups.at(-1).email, "grace@example.com");
  });

  await step("a list with a question of the page's own: Remove, Continue, one row fewer; recorded and run without the person", async () => {
    await dock.getByRole("button", { name: "Close", exact: true }).click();
    await go(`${base}/people`);
    await more("Record a page check"); await recording();
    await press("/people", (p) => p.locator("li button").nth(1));
    await frame.getByRole("dialog").getByRole("button", { name: "Continue" }).click();
    await until("the answer is a step", async () => /Remove Bob\?/.test(await bar.textContent()));
    await bar.getByRole("button", { name: "Check something here" }).click(); await frame.waitForTimeout(500);
    const p = await at("/people", (r) => r.locator("li span").first());
    await page.mouse.move(p.x, p.y); await page.waitForTimeout(200); await page.mouse.click(p.x, p.y);
    await dock.locator("label", { hasText: "Has this many rows" }).click();
    await dock.getByRole("button", { name: "Add check" }).click(); await frame.waitForTimeout(400);
    await bar.getByRole("button", { name: "Stop" }).click();
    await dock.getByText("Look through the steps").waitFor();
    const s = await steps();
    assert.match(s[1], /^Click “Remove” in the row “Bob”$/);
    assert.match(s[2], /^Answer “Remove Bob\?” with Continue$/);
    assert.match(s[3], /^Check that there are 2 rows/);
    await dock.getByRole("button", { name: "Save check" }).click();
    await dock.getByRole("button", { name: "Run", exact: true }).click();
    await until("a result", async () => /^(Passed|Failed)/.test(await said()), 40000);
    await shot("12-people");
    assert.match(await said(), /^Passed in .*, 4 steps$/);
  });

  const rowMenu = async (name, item) => {
    await dock.getByRole("button", { name: `More for ${name}`, exact: true }).click();
    await frame.getByRole("menuitem", { name: item }).click(); await frame.waitForTimeout(300);
  };
  const names = () => frame.locator(".pc-open b").allTextContents();
  const passed = () => until("a result", async () => /^(Passed|Failed|Stopped)/.test(await said()) && !(await dock.getByRole("button", { name: "Stop" }).count()), 60000);
  const back = async () => { await dock.getByRole("button", { name: "All page checks" }).click(); await frame.waitForTimeout(300); };

  await step("run in this tab: the page in front is used, and stays", async () => {
    await back();
    const before = await tabCount();
    await rowMenu("People", "Run in this tab");
    await frame.waitForTimeout(600);
    assert.equal(await tabCount(), before, "no tab was opened");
    await passed();
    await shot("17-this-tab");
    assert.match(await said(), /^Passed in .*, 4 steps$/);
    assert.equal(await tabCount(), before, "and none was closed");
  });

  await step("a second value gets a name, both are asked for, and a run uses both", async () => {
    await back();
    await rowMenu("Join Harbour Books", "Edit steps");
    await dock.getByRole("button", { name: "Change step 6" }).click();
    await dock.getByRole("textbox", { name: "What it must show" }).fill("Welcome, {{first_name}}");
    await shot("18-edit-step");
    await dock.getByRole("button", { name: "Save step" }).click(); await frame.waitForTimeout(400);
    assert.equal((await steps())[5], "Check that the page shows “Welcome, your first name”");
    await dock.getByRole("textbox", { name: "First name" }).fill("ada"); await dock.getByRole("textbox", { name: "Email" }).click(); await frame.waitForTimeout(300);
    await shot("19-usual-values");
    await dock.getByRole("button", { name: "Done" }).click();
    if (!(await dock.getByRole("textbox", { name: "First name" }).isVisible().catch(() => false))) await dock.getByRole("button", { name: /Values for the next run/ }).click();
    assert.equal(await dock.getByRole("textbox", { name: "First name" }).inputValue(), "ada");
    await dock.getByRole("textbox", { name: "Email" }).fill("bo@example.com"); await dock.getByRole("textbox", { name: "First name" }).fill("bo");
    await shot("20-two-values");
    await dock.getByRole("button", { name: "Run", exact: true }).click();
    await typePassword(); await passed();
    assert.match(await said(), /^Passed in .*, 6 steps$/);
    assert.equal(signups.at(-1).email, "bo@example.com");
    assert.doesNotMatch(await frame.locator(".pc-steps").first().textContent(), /bo@example/);
  });

  await step("a step is deleted and comes back", async () => {
    await dock.getByRole("button", { name: "More", exact: true }).click(); await frame.getByRole("menuitem", { name: "Edit steps" }).click();
    const was = await steps();
    await dock.getByRole("button", { name: "Delete step 4" }).click();
    await until("the step goes", async () => (await steps()).length === was.length - 1);
    await shot("21-step-deleted");
    await frame.getByRole("button", { name: "Undo" }).last().click();
    await until("the step is back", async () => JSON.stringify(await steps()) === JSON.stringify(was));
    await dock.getByRole("button", { name: "Done" }).click();
  });

  await step("rename, duplicate, delete and undo", async () => {
    await back();
    await rowMenu("People", "Rename…");
    await shot("22-rename");
    await frame.getByRole("dialog").getByLabel("Name").fill("Remove a person"); await page.keyboard.press("Enter");
    await until("the new name", async () => (await names()).includes("Remove a person"));
    await rowMenu("Remove a person", "Duplicate");
    await until("the copy", async () => (await names()).includes("Remove a person copy"));
    await shot("23-duplicated");
    const facts = () => frame.locator(".pc-item", { hasText: "Join Harbour Books" }).locator(".pc-sub").textContent();
    const had = await facts();
    await rowMenu("Join Harbour Books", "Delete page check");
    await until("it goes", async () => !(await names()).includes("Join Harbour Books"));
    await shot("24-deleted");
    await frame.getByRole("button", { name: "Undo" }).last().click();
    await until("it is back", async () => (await names()).includes("Join Harbour Books"));
    assert.equal((await facts()).split(" ")[0], had.split(" ")[0], "with its results");
  });

  let saved = "";
  await step("saved as a file, opened again as a new check; a file that is no check says so", async () => {
    const [file] = await Promise.all([page.waitForEvent("download", { timeout: 8000 }), rowMenu("Join Harbour Books", "Save as a file")]);
    saved = join(packageDir, "saved.json"); await file.saveAs(saved);
    assert.match(file.suggestedFilename(), /^[\w .-]+\.json$/);
    const text = readFileSync(saved, "utf8");
    assert.doesNotMatch(text, /correct-horse|"last"|project-/);
    await frame.locator(".pc-file").setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from('{"a":1}') });
    await dock.getByRole("alert").waitFor();
    await shot("25-not-a-check");
    await frame.locator(".pc-file").setInputFiles(saved);
    await until("it opens on its steps", async () => (await steps()).length === 6);
    await shot("26-opened");
    await back();
    assert.equal((await names()).filter((n) => /^Join Harbour Books/.test(n)).length, 2);
    await rowMenu("Join Harbour Books", "Delete page check").catch(async () => { await dock.getByRole("button", { name: "More for Join Harbour Books", exact: true }).first().click(); await frame.getByRole("menuitem", { name: "Delete page check" }).click(); });
    await until("one is left", async () => (await names()).filter((n) => /^Join Harbour Books/.test(n)).length === 1);
  });

  await step("Run all goes through every check and says how many passed", async () => {
    await dock.getByRole("button", { name: "Run all" }).click(); await frame.waitForTimeout(700);
    await shot("27-run-all");
    const typed = (async () => { await typePassword().catch(() => {}); })();
    await until("the list with results", async () => (await names()).length === 3, 90000);
    await typed;
    await shot("28-ran-all");
    assert.equal(await frame.getByText("All 3 passed.").count() > 0, true, "said once, for all");
  });

  await step("the switch turned off while recording: no bar, and nothing left on the page", async () => {
    await dock.getByRole("button", { name: "Record a page check" }).click(); await bar.waitFor();
    await set(false);
    await until("the bar goes", async () => (await bar.count()) === 0);
    await set(true);
    await more("Page checks"); await dock.waitFor();
    assert.equal((await names()).length, 3);
  });

  await step("the list, dark, narrow", async () => {
    await shot("13-list");
    await page.emulateMedia({ colorScheme: "dark" }); await page.waitForTimeout(900);
    const lum = await dock.evaluate((el) => { const c = document.createElement("canvas").getContext("2d"); c.fillStyle = getComputedStyle(el).backgroundColor; c.fillRect(0, 0, 1, 1); return c.getImageData(0, 0, 1, 1).data[0]; });
    assert.ok(lum < 80, `the panel is dark (${lum})`);
    await shot("14-list-dark");
    await dock.getByRole("button", { name: /Join Harbour Books/ }).first().click(); await frame.waitForTimeout(700);
    await shot("15-result-dark");
    await page.setViewportSize({ width: 620, height: 900 }); await page.waitForTimeout(900);
    await shot("16-result-narrow");
    await page.setViewportSize({ width: 360, height: 800 }); await page.waitForTimeout(900);
    await shot("29-result-360");
    await dock.getByRole("button", { name: "All page checks" }).click(); await frame.waitForTimeout(300);
    await shot("30-list-360");
  });
} catch (e) { console.log(`       ${e.message}`); } finally {
  const mine = t.errors.filter((e) => !/Failed to load resource|Permissions policy violation/.test(e));
  await t.close();
  srv.close();
  done(mine);
}
