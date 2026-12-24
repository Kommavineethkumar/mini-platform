// Terminal Labs "Time left, and a time to run it later" (labsRunTime) against a running host, with real shells and the real Schedule:
// what a run teaches, the words of the status pill, a command put on the Schedule from More, its event pressed there, and the command
// waiting at the prompt of its folder. Nothing runs before Enter.
//
//   node tools/e2e/labs-runtime.e2e.mjs --binary target/debug/mini
//
// The learning is real (a 6 second script, run twice). The longer commands get a made-up past in Terminal's own storage, so that the
// check does not take the minutes they would.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.terminal", SCHEDULE = "dev.mini.schedule", USUAL = "runtime/usual/v1", PLANS = "runtime/plans/v1";
const HOME = mkdtempSync(join(tmpdir(), "mini-runtime-home-"));
for (const f of [".bashrc", ".bash_profile"]) writeFileSync(join(HOME, f), "PS1='\\W $ '\nHISTFILE=\n");
Object.assign(process.env, { HOME, SHELL: "/bin/bash" });
const t = await setup();
if (!t.host.install) { await t.close(); throw new Error("labs-runtime needs the real host: pass --binary target/debug/mini"); }

const call = async (method, path, body, token = t.host.shellToken) => {
  const r = await fetch(`${t.host.url}/api/v1/${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
};
const until = async (what, fn, ms = 10_000) => { const end = Date.now() + ms; let last; for (;;) { last = await fn().catch((e) => String(e)); if (last === true) return; if (Date.now() > end) throw new Error(`${what}: ${JSON.stringify(last)?.slice(0, 1500)}`); await new Promise((r) => setTimeout(r, 100)); } };
const W = t.host.workspace, SHOP = join(W, "shop");
mkdirSync(SHOP);
writeFileSync(join(SHOP, "package.json"), '{"name":"shop","version":"1.0.0"}\n');
for (const [name, secs] of [["check", 6], ["release", 90], ["pack", 90], ["docs", 90]]) writeFileSync(join(SHOP, `${name}.sh`), `echo "${name}: working"\nsleep ${secs}\necho "${name}: ready"\n`);

const screen = (f) => f.evaluate(() => [...document.querySelectorAll(".pane-term:not(.hidden) .xterm-rows > div")].map((r) => r.textContent.replace(/\u00a0/g, " ").trimEnd()).join("\n"));
const shows = (f, words) => until(`the terminal shows ${words}`, async () => { const s = await screen(f); return (typeof words === "string" ? s.includes(words) : words.test(s)) || s; });
const type = async (page, line) => { await page.keyboard.type(line); await page.keyboard.press("Enter"); };
const pill = (f) => f.locator(".cmdpill");
/** The pill's words as they show: the hidden ones beside them only hold its width. */
const saysPill = (f, words) => until(`the pill says ${words}`, async () => { const s = await pill(f).evaluate((el) => (el.querySelector(".rt-left > span") ?? el).textContent, null, { timeout: 500 }); return words.test(s) || s; }, 25_000);
const menu = async (f, name) => { await f.getByRole("button", { name: "More", exact: true }).click(); await f.getByRole("menuitem", { name }).click(); };
const rows = async (page, f) => { await f.getByRole("button", { name: "More", exact: true }).click(); const all = await f.getByRole("menuitem").allTextContents(); await page.keyboard.press("Escape"); return all.join(" | "); };
/** A terminal with its prompt, in the shop's folder. */
const start = async (o = {}) => {
  const { settings = {}, ...rest } = o;
  const { page, frame } = await t.open(APP, { w: 1000, h: 600, settings: { labsRunTime: true, renderer: "dom", ...settings }, ...rest });
  await frame.getByRole("button", { name: /^New tab/ }).click();
  await shows(frame, /\$ ?$/m);
  // A tab of the check before may still be going away.
  await until("the new terminal has the keyboard", async () => { await frame.locator(".pane-term:visible").last().click({ timeout: 500 }).catch(() => {}); return frame.evaluate(() => document.activeElement.classList.contains("xterm-helper-textarea")); });
  await type(page, "cd shop");
  await shows(frame, "shop $");
  return { page, frame };
};
const frameOf = async (page, app) => { let f; await until(`${app} is on screen`, async () => { for (const x of page.frames()) { if (!x.url().includes(`/apps/${app}/`) || new URL(x.url()).searchParams.get("view") !== "main") continue; const el = await x.frameElement(); if (await el.isVisible()) { f = x; return true; } } return page.frames().map((x) => x.url()).join(" "); }, 20_000); return f; };

try {
  await t.host.install(APP);
  await t.host.install(SCHEDULE);
  const token = (await call("POST", `apps/${APP}/token`, {})).token;
  const kv = async (op, args) => (await call("POST", `cap/storage.kv/${op}`, args, token));
  const stored = async (key) => (await kv("get", { key }))?.value ?? null;

  await check("off: no row, nothing learned and nothing read", async () => {
    const asked = [];
    const { page, frame } = await start({ settings: { labsRunTime: false }, onPage: (p) => p.on("request", (r) => { if (/storage\.kv|actions\.invoke/.test(r.url())) asked.push(`${r.url()} ${r.postData()}`); }) });
    await type(page, "echo hello");
    await shows(frame, /^hello/m);
    assert.doesNotMatch(await rows(page, frame), /Plan/);
    assert.equal(asked.filter((x) => /runtime\/|actions\.invoke/.test(x)).length, 0);
    await page.close();
  });

  let cwd = "";
  await check("two runs of a command teach how long it takes, and what is kept does not say which one it was", async () => {
    const { page } = await start();
    for (let i = 1; i <= 2; i++) {
      await type(page, "sh check.sh");
      await until(`run ${i} is kept`, async () => { const b = await stored(USUAL); return b?.runs?.[0]?.secs.length === i || b; }, 12_000);
    }
    const kept = await stored(USUAL);
    assert.deepEqual(kept.runs.map((r) => r.secs.every((s) => s === 6 || s === 7)), [true]);
    assert.doesNotMatch(JSON.stringify(kept), /check|shop/);
    cwd = SHOP;
    const key = (command) => createHash("sha256").update(`${kept.salt}\0${cwd}\0${command}`).digest("hex").slice(0, 24);
    assert.equal(kept.runs[0].key, key("sh check.sh"), "the folder and the command are the key");
    await kv("set", { key: USUAL, value: { ...kept, runs: [
      { key: key("sh release.sh"), secs: [240, 251, 250, 262, 248] }, { key: key("sh pack.sh"), secs: [21, 22, 21] }, { key: key("sh docs.sh"), secs: [120, 300, 540] }, ...kept.runs,
    ] } });
    await page.close();
  });

  await check("the pill: about how much is left, a range when the runs differ, and longer than usual; light", async () => {
    const { page, frame } = await start();
    await type(page, "sh pack.sh");
    await saysPill(frame, /Running 0:0\d · about \d0 s left/);
    await snap(page, "pill-seconds-light");
    const w1 = (await pill(frame).boundingBox()).width;
    await saysPill(frame, /less than 10 s left/);
    assert.equal((await pill(frame).boundingBox()).width, w1, "the pill keeps its width");
    await saysPill(frame, /longer than usual/);
    assert.equal((await pill(frame).boundingBox()).width, w1, "the pill keeps its width");
    await snap(page, "pill-longer-light");
    await page.keyboard.press("Control+c");
    await until("it stopped", async () => /Failed|Stopped/.test(await pill(frame).textContent()));
    await type(page, "sh docs.sh");
    await saysPill(frame, /usually 2 to 9 min/);
    await snap(page, "pill-range-light");
    await page.keyboard.press("Control+c");
    await page.waitForTimeout(300);
    await type(page, "sh release.sh");
    await saysPill(frame, /about 4 min left/);
    assert.match(await pill(frame).getAttribute("aria-label"), /Usually takes 4 min 10 s, from its last 5 runs/);
    await snap(page, "pill-minutes-light");
    assert.equal((await stored(USUAL)).runs.find((r) => r.secs[0] === 21).secs.length, 3, "a stopped run teaches nothing");
    await page.keyboard.press("Control+c");
    await page.close();
  });

  for (const [name, o] of [["dark", { theme: "dark" }], ["dock-light", { slot: "dock", w: 380, h: 560 }], ["dock-dark", { slot: "dock", w: 380, h: 560, theme: "dark" }]]) {
    await check(`the pill and the dialog: ${name}`, async () => {
      const { page, frame } = await start(o);
      await type(page, "sh release.sh");
      await saysPill(frame, /about 4 min left/i);
      await snap(page, `pill-${name}`);
      await menu(frame, "Plan the last command…");
      const dialog = frame.getByRole("dialog", { name: "Plan a command" });
      await dialog.locator(".rt-card b").first().waitFor();
      assert.equal(await dialog.getByLabel("Command", { exact: true }).inputValue(), "sh release.sh");
      assert.equal(await dialog.getByRole("radio", { name: "5 min", exact: true }).getAttribute("aria-checked"), "true");
      await snap(page, `plan-${name}`);
      await dialog.getByText("Another time").click();
      await dialog.getByLabel("Day", { exact: true }).last().waitFor();
      await dialog.getByLabel("Command", { exact: true }).fill("deploy --token abc123");
      await dialog.getByText(/holds a password or a key/).waitFor();
      assert.equal(await dialog.getByRole("button", { name: "Add to Schedule" }).isDisabled(), true);
      await snap(page, `plan-other-${name}`);
      await page.keyboard.press("Escape");
      await page.keyboard.press("Control+c");
      await page.close();
    });
  }

  await check("in Mini: plan it, see it in Schedule, press it there, and find it at the prompt of its folder", async () => {
    await call("PUT", `apps/${APP}/settings`, { labsRunTime: true, renderer: "dom" });
    const { page, frame } = await t.open(APP, { shell: "Terminal", w: 1300, h: 760 });
    await frame.getByRole("button", { name: /^New tab/ }).click();
    await shows(frame, /\$ ?$/m);
    await frame.locator(".pane-term:visible").first().click();
    await type(page, "cd shop"); await shows(frame, "shop $");
    await type(page, "sh release.sh");
    await saysPill(frame, /about 4 min left/);
    await snap(page, "mini-running");
    await page.keyboard.press("Control+c");
    await menu(frame, "Plan the last command…");
    const dialog = frame.getByRole("dialog", { name: "Plan a command" });
    const card = dialog.locator(".rt-card:has(b)").first();
    await card.waitFor();
    await card.click();
    await snap(page, "mini-plan");
    await dialog.getByRole("button", { name: "Add to Schedule" }).click();
    await page.getByText(/^Planned for /).first().waitFor({ timeout: 15_000 });
    assert.equal(await dialog.count(), 0);
    await snap(page, "mini-planned");
    const [plan] = await stored(PLANS);
    assert.ok(plan.eventId && plan.version, "the plan knows its event");
    await page.getByRole("button", { name: "Show", exact: true }).click();
    const schedule = await frameOf(page, SCHEDULE);
    const event = schedule.getByRole("button", { name: /Run sh release\.sh/ }).first();
    await event.waitFor();
    await event.click();
    await schedule.getByText("For a command in Terminal:").waitFor();
    await snap(page, "mini-event");
    const tabs = await frame.getByRole("tab").count();
    await schedule.locator(".about-open").click();
    const back = await frameOf(page, APP);
    await until("a new tab", async () => (await back.getByRole("tab").count()) === tabs + 1);
    await shows(back, "shop $ sh release.sh");
    await page.waitForTimeout(600);
    assert.doesNotMatch(await screen(back), /release: working/, "it waits for Enter");
    await snap(page, "mini-at-prompt");

    await menu(back, "Planned commands…");
    const list = back.getByRole("dialog", { name: "Planned commands" });
    await list.getByText("sh release.sh").waitFor();
    await snap(page, "mini-list");
    await page.emulateMedia({ colorScheme: "dark" });
    await snap(page, "mini-list-dark");
    await list.getByRole("button", { name: "Remove sh release.sh" }).click();
    await list.getByText("Removed, and taken off your Schedule.").waitFor();
    assert.deepEqual(await stored(PLANS), []);
    await snap(page, "mini-list-empty");
    await list.getByText("Close", { exact: true }).click();
    assert.doesNotMatch(await rows(page, back), /Planned commands/);

    // Once more, taken back from the message.
    await menu(back, /Plan (the last|a) command…/);
    await dialog.getByLabel("Command", { exact: true }).fill("make docs");
    await card.waitFor();
    await dialog.getByRole("button", { name: "Add to Schedule" }).click();
    await page.getByRole("button", { name: "Undo", exact: true }).last().click();
    await page.getByText("Taken off your Schedule").first().waitFor();
    assert.deepEqual(await stored(PLANS), []);
    await page.close();
  });

  await check("without Schedule there is nothing to plan with, and the time left is still said", async () => {
    await call("POST", `apps/${SCHEDULE}/disable`, {});
    const { page, frame } = await start();
    await type(page, "sh release.sh");
    await saysPill(frame, /about 4 min left/);
    assert.doesNotMatch(await rows(page, frame), /Plan/);
    await page.keyboard.press("Control+c");
    await page.close();
  });
} finally {
  await t.close();
  rmSync(HOME, { recursive: true, force: true });
}
// Mini's own page preloads a stylesheet its frames do not use.
done(t.errors.filter((e) => !/was preloaded using link preload|A preload for|Blocked autofocusing|focus-without-user-activation|status of 404/.test(e)));
