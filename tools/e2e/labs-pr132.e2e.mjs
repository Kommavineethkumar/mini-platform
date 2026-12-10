#!/usr/bin/env node
// Labs round twenty-two (PR #132), in a running Mini: the real `mini serve --dev` host, the built shell in headless
// Chrome, and Notes, the Browser and the Agent installed from their packages.
//
//   tidesnooze  Requests wait for an answer: off, a request's notice can be closed; on (with Tide), it cannot, it says how
//               long it has waited, Snooze takes it away without answering, a reload brings it back, and an answer given
//               elsewhere while it is snoozed leaves nothing behind. With Tide off the Labs page says it does nothing yet.
//   premended   This app stopped: a page left blank by an error gets the three-part card with Reload; a second stop after
//               the reload says "again"; dismissing the small note first does not hide it; off, the old panel.
//   copycall    A pasted `mini call` line: off, the bar searches as usual; on, one row that opens the form with the line's
//               values and asks before it runs; a line that chains is refused with a reason.
//   registry    The Labs page after the merge with main: every lab has one row, this round's switch sits where the
//               registry puts it, and the switches main gained meanwhile are there and off.
//
// The requests are raised the way the Agent raises them: a call sent to the host with the Agent's own token. The person's
// part (the Labs switches, Snooze, Reload, the pasted line) is pressed and typed in the shell.
// Scrolling a lent pane needs two windows and is in labs-core-1.e2e.mjs (LABS=paper).
//
// From the repository root, after `scripts/build.sh --headless --debug`, `pnpm build:ui` and `pnpm build:apps`:
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile MINI_SHOTS=/tmp/labs-shots \
//     node tools/e2e/labs-pr132.e2e.mjs --binary target/debug/mini --packages-dir packages
import { openFeature } from "./labs-settings.mjs";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { check, done, snap, startRealHost } from "./lib.mjs";

const opt = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const binary = opt("binary") ?? process.env.MINI_E2E_BINARY;
assert.ok(binary, "Pass --binary <path to a headless mini>");
assert.ok(process.env.MINI_DEV_UI, "Set MINI_DEV_UI to the built shell (ui/shell/dist)");
const only = (process.env.LABS ?? "").split(",").filter(Boolean);
const wants = (id) => !only.length || only.includes(id);
const MOD = process.platform === "darwin" ? "Meta" : "Control";
const BOOM = "boom from the live check";

const AGENT = "dev.mini.agent";
const host = await startRealHost(resolve(binary), opt("packages-dir") ? resolve(opt("packages-dir")) : undefined);
const errors = [];
/** Console and page errors seen since the last `watch()`. */
let seen = [];
const watch = () => { seen = []; };
const quiet = (what) => assert.deepEqual(seen, [], `${what}: errors in the page while the lab was on`);

async function raw(method, path, body, token = host.shellToken) {
  const res = await fetch(`${host.url}/api/v1/${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
async function api(method, path, body, token) {
  const r = await raw(method, path, body, token);
  assert.ok(r.status >= 200 && r.status < 300, `${method} ${path} returned ${r.status}: ${JSON.stringify(r.body).slice(0, 200)}`);
  return r.body;
}
async function until(label, predicate, ms = 15000) {
  const deadline = Date.now() + ms;
  for (;;) {
    if (await predicate()) return;
    assert.ok(Date.now() < deadline, `timed out: ${label}`);
    await delay(100);
  }
}

let browser;
try {
  for (const id of ["dev.mini.notes", "dev.mini.browser", AGENT]) await host.install(id);
  const agentToken = (await api("POST", `apps/${AGENT}/token`, { instance: "live" })).token;
  browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(15000);
  const note = (kind, text) => {
    // Chrome's own note that a favicon or a source map is missing says nothing about the lab, and the stop is thrown on purpose.
    if (/favicon|\.map\b/.test(text) || text.includes(BOOM)) return;
    seen.push(`${kind}: ${text}`);
    errors.push(`${kind}: ${text}`);
  };
  page.on("console", (m) => { if (m.type() === "error") note("console", m.text()); });
  page.on("pageerror", (e) => note("page", e.message));

  const openShell = async () => {
    await page.goto(host.url);
    await page.locator('.sb-foot button[aria-label="Settings"]').waitFor();
    await delay(800);
    const skip = page.getByRole("button", { name: "Skip for now" });
    if (await skip.count()) { await skip.click(); await delay(400); }
  };
  const row = (id) => page.locator(`[data-setting="lab-${id}"]`);
  const sw = (id) => row(id).locator('button[role="switch"]');
  const openSetting = async (id) => {
    await openShell();
    await openFeature(page, id);
  };
  const isOn = async (id) => (await sw(id).getAttribute("aria-checked")) === "true";
  /** Use the switch in the open Settings section. */
  const setLab = async (id, on) => {
    if ((await isOn(id)) !== on) await sw(id).click();
    await until(`${id} reads ${on}`, async () => (await isOn(id)) === on);
    await delay(500);
  };

  /** A call by the Agent that the host asks the person about; the waiting request's id comes back. */
  let n = 0;
  async function raise() {
    n += 1;
    const r = await api("POST", "cap/actions.invoke/invoke", { action: "browser.navigate.v1", input: { url: `https://example.com/?live=${n}` }, task: "run_live" }, agentToken);
    assert.equal(r.status, "pending", `the Agent's call waits for an answer: ${JSON.stringify(r).slice(0, 300)}`);
    return r.request;
  }
  const pending = async () => { const r = await api("GET", "requests?status=pending"); return (Array.isArray(r) ? r : r.items ?? r.requests ?? []).map((q) => q.id); };
  const deny = (id) => api("POST", `requests/${id}/decide`, { decision: "deny" });
  /** Request notices: the ones that offer an answer (Review, Answer, Approve). */
  const asks = page.locator(".mini-toast:not(.hidden)").filter({ has: page.getByRole("button", { name: /^(Review|Answer|Approve)$/ }) });

  if (wants("tidesnooze")) {
    let first = "";
    await check("tidesnooze off (as shipped): a request's notice can be closed, offers no Snooze and says nothing of waiting", async () => {
      await openSetting("tidesnooze");
      assert.equal(await isOn("tidesnooze"), false, "off on a fresh profile");
      await openFeature(page, "tide");
      assert.equal(await isOn("tide"), true, "Tide is on, so only this switch decides");
      await openFeature(page, "tidesnooze");
      first = await raise();
      await asks.first().waitFor();
      assert.equal(await asks.count(), 1);
      assert.equal(await asks.getByRole("button", { name: "Snooze", exact: true }).count(), 0, "no Snooze");
      assert.doesNotMatch(await asks.first().textContent(), /waiting/i);
      await asks.first().hover();
      await asks.locator('button[aria-label="Dismiss"]').first().click();
      await until("the notice to close", async () => (await asks.count()) === 0);
      assert.ok((await pending()).includes(first), "closing it answered nothing");
      await snap(page, "labs-pr132-tidesnooze-off");
      await deny(first);
    });

    let second = "";
    await check("tidesnooze on: the notice has no close button, Esc leaves it, and it says how long the request has waited", async () => {
      watch();
      await setLab("tidesnooze", true);
      second = await raise();
      await asks.first().waitFor();
      assert.equal(await asks.count(), 1);
      assert.equal(await asks.locator('button[aria-label="Dismiss"]').count(), 0, "no close button");
      assert.equal(await asks.getByRole("button", { name: "Snooze", exact: true }).count(), 1, "Snooze is offered");
      assert.match(await asks.first().textContent(), /waiting under a minute/);
      await asks.first().hover();
      await page.keyboard.press("Escape");
      await delay(600);
      assert.equal(await asks.count(), 1, "Esc does not put it away");
      await snap(page, "labs-pr132-tidesnooze-on");
      quiet("tidesnooze on");
    });

    await check("tidesnooze: Snooze takes the notice away and answers nothing", async () => {
      watch();
      await asks.getByRole("button", { name: "Snooze", exact: true }).click();
      await until("the notice to leave", async () => (await asks.count()) === 0);
      assert.ok((await pending()).includes(second), "the request still waits");
      await snap(page, "labs-pr132-tidesnooze-snoozed");
      quiet("tidesnooze snoozed");
    });

    await check("tidesnooze over a reload: the switch stays on, and the unanswered request is raised again (a snooze lasts the session)", async () => {
      watch();
      await openSetting("tidesnooze");
      assert.equal(await isOn("tidesnooze"), true, "on after a reload");
      await asks.first().waitFor();
      assert.equal(await asks.locator('button[aria-label="Dismiss"]').count(), 0);
      assert.match(await asks.first().textContent(), /waiting/);
      quiet("tidesnooze reloaded");
    });

    await check("tidesnooze: answered elsewhere while snoozed, nothing comes back", async () => {
      watch();
      await asks.getByRole("button", { name: "Snooze", exact: true }).click();
      await until("the notice to leave", async () => (await asks.count()) === 0);
      await deny(second);
      await until("the host to hold no request", async () => !(await pending()).includes(second));
      await delay(1500);
      assert.equal(await asks.count(), 0, "no notice for an answered request");
      quiet("tidesnooze answered elsewhere");
    });

    await check("tidesnooze on with Tide off: the Labs page says it does nothing yet, and the notice can be closed again", async () => {
      watch();
      await openFeature(page, "tide");
      await setLab("tide", false);
      await openFeature(page, "tidesnooze");
      await row("tidesnooze").getByText("Needs Tide on too, which is off, so it does nothing yet.").waitFor();
      const id = await raise();
      await asks.first().waitFor();
      assert.equal(await asks.getByRole("button", { name: "Snooze", exact: true }).count(), 0, "no Snooze without Tide");
      assert.equal(await asks.locator('button[aria-label="Dismiss"]').count(), 1, "the close button is back");
      await snap(page, "labs-pr132-tidesnooze-needs-tide");
      await deny(id);
      await until("the notice to leave", async () => (await asks.count()) === 0);
      await row("tidesnooze").getByRole("button", { name: "Open Tide in Settings" }).click();
      await sw("tide").waitFor();
      await setLab("tide", true);
      await openFeature(page, "tidesnooze");
      quiet("tidesnooze without Tide");
    });

    await check("tidesnooze off again: a snoozed request is raised straight away, with its close button", async () => {
      const id = await raise();
      await asks.first().waitFor();
      await asks.getByRole("button", { name: "Snooze", exact: true }).click();
      await until("the notice to leave", async () => (await asks.count()) === 0);
      await setLab("tidesnooze", false);
      await asks.first().waitFor();
      assert.equal(await asks.getByRole("button", { name: "Snooze", exact: true }).count(), 0, "no Snooze");
      assert.equal(await asks.locator('button[aria-label="Dismiss"]').count(), 1, "the close button is back");
      await deny(id);
      await until("the notice to leave", async () => (await asks.count()) === 0);
      await openSetting("tidesnooze");
      assert.equal(await isOn("tidesnooze"), false, "off after a reload");
    });
  }

  if (wants("premended")) {
    const card = page.locator('[data-testid="frame-stopped"]');
    const openNotes = async () => {
      await openShell();
      await page.locator('button.app-btn[aria-label="Notes"]:visible').first().click();
      await page.locator("iframe[data-item]").first().waitFor();
      await delay(2500);
    };
    const notes = async () => (await page.locator("iframe[data-item]").first().elementHandle()).contentFrame();
    /** Make the app throw. `blank` empties its page first, as a throw while rendering does. */
    let stops = 0;
    // Each stop has its own words: the app's runtime does not report the same message twice.
    const stop = async (blank) => (await notes()).evaluate(({ blank, text }) => {
      if (blank) document.body.innerHTML = "";
      setTimeout(() => { throw new Error(text); }, 0);
    }, { blank, text: `${BOOM} ${++stops}` });

    await check("premended on (as shipped): an app left blank by an error gets This app stopped, with Reload and its own words behind Details", async () => {
      watch();
      await openNotes();
      assert.equal(await card.count(), 0, "no card over a working app");
      // The small note first, dismissed: a later stop that blanks the page must still be said.
      await stop(false);
      const small = page.locator('.frame-fault button[aria-label="Dismiss"]');
      await small.waitFor();
      await small.click();
      await stop(true);
      await card.waitFor();
      assert.equal(await card.locator('[data-stopped="once"]').count(), 1);
      const text = await card.textContent();
      assert.match(text, /Notes stopped/);
      assert.match(text, /Your other apps keep running/);
      assert.equal(await card.getByRole("button", { name: "Reload" }).count(), 1, "one fix: Reload");
      assert.ok(!text.replace(/\s+/g, " ").includes(BOOM) || (await card.locator("details").count()) > 0, "the app's own words wait behind Details");
      assert.ok(!text.includes("—"), "no em dash");
      await snap(page, "labs-pr132-premended-stopped");
      quiet("premended stopped");
    });

    await check("premended: Reload brings the app back, and a second stop says again", async () => {
      watch();
      await card.getByRole("button", { name: "Reload" }).click();
      await card.waitFor({ state: "detached" });
      await delay(2500);
      await until("Notes to draw again", async () => (await (await notes()).evaluate(() => document.body.querySelectorAll("button,input,textarea").length)) > 0);
      await stop(true);
      await card.waitFor();
      assert.equal(await card.locator('[data-stopped="again"]').count(), 1, "said as a second stop");
      await snap(page, "labs-pr132-premended-again");
      quiet("premended again");
    });

    await check("premended off: the old panel, no three-part card; and on again after a reload", async () => {
      await openSetting("premended");
      assert.equal(await isOn("premended"), true, "on as shipped, and over a reload");
      await setLab("premended", false);
      await openNotes();
      await stop(true);
      await page.getByText("Notes stopped working").waitFor();
      assert.equal(await card.count(), 0, "no This app stopped card with the lab off");
      await snap(page, "labs-pr132-premended-off");
      await openSetting("premended");
      assert.equal(await isOn("premended"), false, "off after a reload");
      await setLab("premended", true);
    });
  }

  if (wants("copycall")) {
    const palette = page.locator(".palette");
    const titles = async () => [await palette.textContent()];
    const type = async (text) => {
      await page.keyboard.press(`${MOD}+k`);
      await palette.waitFor();
      await page.keyboard.insertText(text);
      await delay(800);
    };
    const close = async () => { for (let i = 0; i < 4 && await palette.count(); i++) { await page.keyboard.press("Escape"); await delay(250); } };
    const LINE = `mini call notes.create.v1 '{"text":"Pasted by the live check"}'`;
    const listed = async () => JSON.stringify(await api("POST", "actions/invoke", { action: "notes.list.v1", input: {}, waitMs: 20000 }));

    await check("copycall off (as shipped): a pasted mini call line is searched like any text", async () => {
      await openSetting("copycall");
      assert.equal(await isOn("copycall"), false, "off on a fresh profile");
      await page.keyboard.press("Escape");
      await openShell();
      await type(LINE);
      assert.ok(!(await titles()).some((t) => /pasted line/i.test(t)), "no pasted-line row");
      await close();
    });

    await check("copycall on: the line becomes one row that opens the form with its values and asks before it runs", async () => {
      watch();
      await openSetting("copycall");
      await setLab("copycall", true);
      await openShell();
      await type(LINE);
      const rowItem = palette.locator("button.pal-item", { hasText: "Run the pasted line" });
      await rowItem.first().waitFor();
      assert.equal(await rowItem.count(), 1, "one row");
      await snap(page, "labs-pr132-copycall-row");
      await palette.locator(".pal-pasted").waitFor();
      const values = await palette.locator("input, textarea").evaluateAll((els) => els.map((e) => e.value));
      assert.ok(values.includes("Pasted by the live check"), `the form holds the line's title: ${JSON.stringify(values)}`);
      // Return checks the form, then asks: it must never run the line by itself.
      for (let i = 0; i < 3 && !await palette.locator(".pal-confirm").count(); i++) { await page.keyboard.press("Enter"); await delay(600); }
      await palette.locator(".pal-confirm").waitFor();
      await snap(page, "labs-pr132-copycall-confirm");
      assert.ok(!(await listed()).includes("Pasted by the live check"), "nothing ran before the confirm");
      await close();
      await delay(500);
      assert.ok(!(await listed()).includes("Pasted by the live check"), "leaving the confirm runs nothing");
      quiet("copycall on");
    });

    await check("copycall on: a line that chains is refused with a reason, and an unknown action is named", async () => {
      watch();
      await type("mini call notes.create.v1 '{}' ; rm -rf ~");
      assert.ok((await titles()).some((t) => t.includes("This line does more than one thing")), (await titles()).join(" | "));
      await close();
      await type("mini call nope.none.v1");
      assert.ok((await titles()).some((t) => t.includes("No app in Mini offers nope.none.v1")), (await titles()).join(" | "));
      await snap(page, "labs-pr132-copycall-refused");
      await close();
      quiet("copycall refused");
    });

    await check("copycall over a reload and off again: the switch holds, then the row is gone", async () => {
      await openSetting("copycall");
      assert.equal(await isOn("copycall"), true, "on after a reload");
      await setLab("copycall", false);
      await openShell();
      await type(LINE);
      assert.ok(!(await titles()).some((t) => /pasted line/i.test(t)), "no pasted-line row");
      await close();
    });
  }

  if (wants("registry")) {
    await check("Labs page: this round's switches sit beside the rounds merged since, each row once, in the registry's order", async () => {
      watch();
      await openSetting("tidesnooze");
      const ids = await page.locator('[data-setting^="lab-"]').evaluateAll((els) => els.map((el) => el.getAttribute("data-setting").slice(4)));
      assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], "no lab has two rows");
      const at = (id) => ids.indexOf(id);
      assert.equal(at("tide"), -1, "Tide belongs in Notifications");
      assert.equal(at("tideline"), at("tidesnooze") + 1, "Missed notices follows Requests wait for an answer");
      // The switches main gained while this round was open; each is kept in the host's settings and needs no app beyond the three installed here.
      for (const id of ["tabletrooms", "sayland", "nightcrew", "chromeond", "remotehand"]) {
        assert.ok(at(id) > at("tidesnooze"), `${id} has a row, after this round's`);
        assert.equal(await sw(id).count(), 1, `${id} has one switch`);
        assert.equal(await isOn(id), false, `${id} starts off`);
      }
      console.log(`       ${ids.length} rows on the Labs page with Notes, the Browser and the Agent installed`);
      await snap(page, "pr132-registry-labs-page");
      quiet("Labs page");
    });
  }
} catch (e) {
  errors.push(`harness: ${e?.stack ?? e}`);
} finally {
  await browser?.close();
  await host.close();
}
done(errors);
