// Labs, round twenty-four (PR #143), in a running Mini: the real `mini serve --dev` host, the built shell in headless
// Chrome, and Notes, the Browser and the Agent installed from their packages.
//
//   tide        a request's toast shows the card's four cells and offers Approve in place; off, the plain toast.
//   premended   a window that cannot reach Mini's host draws the full-window card, asks again and comes back by itself.
//   bar         an action run from the bar leaves one Undo row; a press runs it once and it is gone.
//   touch       the Library's app page draws the map of what the app asks for; off, the plain list.
//   recall      Privacy's "Keep titles too" is off, writes its key only when turned on, and takes it out again.
//
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile MINI_SHOTS=/tmp/labs-shots \
//     node tools/e2e/labs-round24.e2e.mjs --binary target/debug/mini --packages-dir packages/.local
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { check, done, snap, openLibrary, openSettingsTab, startRealHost, openLabsTab } from "./lib.mjs";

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
  const openLabs = async (id) => {
    await openShell();
    await openLabsTab(page);
    await row(id).locator('button[role="switch"]:not([disabled])').waitFor();
  };
  const isOn = async (id) => (await sw(id).getAttribute("aria-checked")) === "true";
  /** Turn a lab on or off with its switch on the Labs page, which must be open. */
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
  const deny = (id) => api("POST", `requests/${id}/decide`, { decision: "deny" });
  /** Request notices: the ones that offer an answer (Review, Answer, Approve). */
  const asks = page.locator(".mini-toast:not(.hidden)").filter({ has: page.getByRole("button", { name: /^(Review|Answer|Allow once)$/ }) });
  const settle = (ms = 500) => delay(ms);
  const stored = (key) => page.evaluate((k) => localStorage.getItem(k), key);
  const statusOf = async (id) => (await api("GET", `requests/${id}`)).status;

  if (wants("tide")) {
    await check("tide off: a request's toast shows no cells, and answers as it did before the round", async () => {
      await openLabs("tide");
      assert.equal(await isOn("tide"), true, "on by default");
      await setLab("tide", false);
      const id = await raise();
      await asks.first().waitFor();
      assert.equal(await page.locator(".tide-cells").count(), 0, "no cells");
      await snap(page, "labs-round24-tide-off");
      await deny(id);
      await until("the notice to leave", async () => (await asks.count()) === 0);
    });
    await check("tide on: the toast shows What, Where, Cost and Undo, and Approve only with all four", async () => {
      await setLab("tide", true);
      const id = await raise();
      await asks.first().waitFor();
      const cells = asks.first().locator(".tide-cells");
      await cells.waitFor();
      const l1 = (await cells.locator(".tide-cells-l1").textContent()) ?? "", l2 = (await cells.locator(".tide-cells-l2").textContent()) ?? "";
      assert.match(l1, /What: .+Where: .+/s, `line 1 names What and Where: ${l1}`);
      assert.match(l2, /Cost: .+Undo: .+/s, `line 2 names Cost and Undo: ${l2}`);
      for (const c of [".tide-cells-l1", ".tide-cells-l2"]) {
        const cut = await cells.locator(c).evaluate((el) => el.scrollWidth > el.clientWidth + 1);
        assert.equal(cut, false, `${c} is drawn whole, not cut`);
      }
      await snap(page, "labs-round24-tide-on");
      const approve = asks.first().getByRole("button", { name: "Allow once", exact: true });
      console.log(`       tide: "${l1.trim()}" / "${l2.trim()}"; Approve offered: ${(await approve.count()) > 0}`);
      if (await approve.count()) {
        await delay(900); // past the click-through guard
        await approve.click();
        await until("the request to be answered", async () => (await statusOf(id)) !== "pending");
        assert.match(await statusOf(id), /allow|approved|granted/, "approved by the press");
      } else {
        assert.ok(await asks.first().getByRole("button", { name: "Review", exact: true }).count(), "Review in its place");
        await deny(id);
      }
      await until("the notice to leave", async () => (await asks.count()) === 0);
    });
    await check("tide on: a press on Approve as the toast appears answers nothing; a later one does", async () => {
      const id = await raise();
      const approve = asks.first().getByRole("button", { name: "Allow once", exact: true });
      await approve.waitFor();
      await approve.click({ force: true }); // it is drawn disabled while the guard lasts, which an ordinary click would wait out
      await delay(300);
      assert.equal(await statusOf(id), "pending", "inside the click-through guard nothing is answered");
      await delay(700);
      await approve.click();
      await until("the request to be answered", async () => (await statusOf(id)) !== "pending");
      await until("the notice to leave", async () => (await asks.count()) === 0);
    });
    await check("tide on: a request answered elsewhere takes its toast, and its Approve, away", async () => {
      const id = await raise();
      await asks.first().locator(".tide-cells").waitFor();
      await deny(id);
      await until("the notice to leave", async () => (await asks.count()) === 0);
      assert.notEqual(await statusOf(id), "pending");
    });
    await check("tide turned off while a toast is up: the cells and Approve leave it, and it is on again after a reload", async () => {
      const id = await raise();
      await asks.first().locator(".tide-cells").waitFor();
      await setLab("tide", false);
      await until("the cells to leave", async () => (await page.locator(".tide-cells").count()) === 0);
      assert.equal(await statusOf(id), "pending", "nothing was answered by the switch");
      await deny(id);
      await setLab("tide", true);
      await openLabs("tide");
      assert.equal(await isOn("tide"), true, "kept over a reload");
    });
  }

  if (wants("premended")) {
    const cut = () => page.route("**/api/v1/**", (r) => r.abort());
    const card = page.locator('[data-testid="host-lost"]');
    await check("premended on (as shipped): a window that cannot reach the host draws the card, and comes back by itself", async () => {
      await openLabs("premended");
      assert.equal(await isOn("premended"), true, "on by default");
      const mark = errors.length;
      await cut();
      await page.reload();
      await card.waitFor({ timeout: 20000 });
      const text = (await card.textContent()) ?? "";
      assert.match(text, /Mini cannot reach its host/);
      assert.match(text, /What happened/);
      assert.match(text, /What is safe/);
      assert.ok(await card.getByRole("button", { name: /Try again|Trying again/ }).count(), "one button");
      await snap(page, "labs-round24-premended-card");
      await page.unroute("**/api/v1/**");
      await page.locator('.sb-foot button[aria-label="Settings"]').waitFor({ timeout: 30000 });
      assert.equal(await card.count(), 0, "the card is gone once the host answers");
      errors.length = mark; watch(); // the refused calls were this check's own doing
    });
    await check("premended off: the old line, no card; and the lab goes back on", async () => {
      await openLabs("premended");
      await setLab("premended", false);
      const mark = errors.length;
      await cut();
      await page.reload();
      await page.locator(".boot[role=alert]").waitFor({ timeout: 20000 });
      assert.equal(await card.count(), 0, "no card with the lab off");
      await snap(page, "labs-round24-premended-off");
      await page.unroute("**/api/v1/**");
      await page.reload();
      await page.locator('.sb-foot button[aria-label="Settings"]').waitFor({ timeout: 30000 });
      errors.length = mark; watch();
      await openLabs("premended");
      await setLab("premended", true);
    });
  }

  if (wants("touch")) {
    const openNotes = async () => {
      await openShell();
      await openLibrary(page);
      await page.locator('.lib-open[title="Notes"]').first().click();
      await page.getByRole("dialog").first().waitFor();
      await settle(600);
    };
    await check("touch on (as shipped): the Library's app page draws the map, and nothing on it can be pressed", async () => {
      await openNotes();
      const map = page.locator('[data-testid="listing-touch"] [data-testid="capability-map"]');
      await map.waitFor();
      assert.equal(await map.getAttribute("data-mode"), "review");
      assert.ok(await map.locator('.cmap-tile[data-state="lit"]').count(), "something is lit");
      assert.equal(await map.locator("button.cmap-tile").count(), 0, "no tile is a button");
      assert.equal(await page.locator('[data-testid="listing-diff"]').count(), 0, "no update on offer, so nothing said about one");
      await snap(page, "labs-round24-touch-listing");
      await page.keyboard.press("Escape");
    });
    await check("touch off: the plain list, no map", async () => {
      await openLabs("touch");
      await setLab("touch", false);
      await openNotes();
      assert.equal(await page.locator('[data-testid="listing-touch"]').count(), 0);
      assert.ok(await page.getByRole("dialog").first().getByText("What it can do", { exact: true }).count(), "the plain list");
      await page.keyboard.press("Escape");
      await openLabs("touch");
      await setLab("touch", true);
    });
  }

  if (wants("recall")) {
    const KEY = "mini.layoutRecall.titles.v1";
    /** Privacy and data, with the line the layout history waits behind opened. */
    const privacy = async () => {
      await openSettingsTab(page, "Privacy and security", "Privacy and data");
      await settle(1500);
      const closed = page.locator('details:not([open]):has([data-setting="layout-history-titles"]) > summary');
      for (let n = await closed.count(); n > 0; n--) await closed.first().click();
      await settle(400);
    };
    const titles = page.locator('[data-setting="layout-history-titles"]');
    await check("recall off (as shipped): Privacy shows no layout history and no title switch", async () => {
      await openLabs("recall");
      assert.equal(await isOn("recall"), false, "off on a fresh profile");
      await privacy();
      assert.equal(await titles.count(), 0);
      assert.equal(await stored(KEY), null);
    });
    await check("recall on: Keep titles too is off, kept only by a press, over a reload, and taken out again", async () => {
      await openLabs("recall");
      await setLab("recall", true);
      await privacy();
      const sw2 = titles.locator('button[role="switch"]');
      await sw2.waitFor();
      assert.equal(await sw2.getAttribute("aria-checked"), "false", "off until the person turns it on");
      assert.equal(await stored(KEY), null, "nothing written while off");
      await sw2.focus();
      await page.keyboard.press("Space");
      await until("the switch to read on", async () => (await sw2.getAttribute("aria-checked")) === "true");
      assert.equal(await stored(KEY), "1");
      await snap(page, "labs-round24-recall-titles");
      await openLabs("recall");
      await privacy();
      assert.equal(await sw2.getAttribute("aria-checked"), "true", "kept over a reload");
      await sw2.click();
      await until("the switch to read off", async () => (await sw2.getAttribute("aria-checked")) === "false");
      assert.equal(await stored(KEY), null, "the key is gone");
      assert.doesNotMatch((await stored("mini.layoutRecall.v1")) ?? "", /"title"/, "no title left in the record");
      await openLabs("recall");
      await setLab("recall", false);
    });
  }

  if (wants("bar")) {
    const TITLE = "Round24 undo probe";
    const listed = async () => JSON.stringify(await api("POST", "actions/invoke", { action: "notes.list.v1", input: {}, waitMs: 20000 }));
    const bar = page.locator(".palette");
    const openBar = async (text = "") => {
      for (let i = 0; i < 3 && (await bar.count()); i++) { await page.keyboard.press("Escape"); await settle(250); }
      await page.keyboard.press(`${MOD}+k`);
      await bar.locator("input[role='combobox']").waitFor();
      if (text) await bar.locator("input[role='combobox']").fill(text);
      await settle(700);
    };
    const undoRows = () => bar.locator(".pal-list [role='option']").filter({ hasText: /^Undo / });
    const create = async () => {
      await openBar(TITLE);
      await bar.locator(".pal-list [role='option']").filter({ hasText: /^Save a quick note/ }).first().click();
      await until("the note to exist", async () => (await listed()).includes(TITLE));
      await settle(600);
    };
    await check("bar on (as shipped): creating a note from the bar leaves one Undo row, and nothing is undone until a press", async () => {
      await openShell();
      await create();
      await openBar();
      await undoRows().first().waitFor();
      assert.equal(await undoRows().count(), 1, "one undo");
      console.log(`       bar: "${((await undoRows().first().textContent()) ?? "").replace(/\s+/g, " ")}"`);
      await snap(page, "labs-round24-bar-undo");
      await page.keyboard.press("Escape");
      await settle(400);
      assert.ok((await listed()).includes(TITLE), "opening and closing the bar undid nothing");
    });
    await check("bar: the Undo row waits for a second press, undoes once, and is gone, over a reload too", async () => {
      await openBar();
      await undoRows().first().click();
      await settle(700);
      assert.ok((await listed()).includes(TITLE), "choosing the row deletes nothing by itself");
      const go = bar.locator(".pal-confirm").getByRole("button", { name: /^Run / });
      await go.waitFor();
      await snap(page, "labs-round24-bar-undo-confirm");
      await go.click();
      await until("the note to go", async () => !(await listed()).includes(TITLE));
      await settle(500);
      await openBar();
      // The delete that undid the note answers with its own way back (Restore from Trash): still one row, a different one.
      const left = await undoRows().allInnerTexts();
      assert.ok(left.length <= 1, "never more than one undo");
      assert.ok(left.every((t) => !/to Trash/.test(t)), `the used undo is gone: ${left.join(" | ")}`);
      console.log(`       bar, after the undo: ${left.length ? `"${left[0].replace(/\s+/g, " ")}"` : "no row"}`);
      await page.keyboard.press("Escape");
    });
    await check("bar: an undo does not outlive the window (a reload forgets it), and off there is none", async () => {
      await create();
      await openShell();
      await openBar();
      assert.equal(await undoRows().count(), 0, "kept in memory only");
      await page.keyboard.press("Escape");
      assert.ok((await listed()).includes(TITLE), "the note stays");
      await openLabs("bar");
      await setLab("bar", false);
      await openShell();
      await create().catch(() => {});
      await openBar();
      assert.equal(await undoRows().count(), 0, "no undo with the lab off");
      await page.keyboard.press("Escape");
      await openLabs("bar");
      await setLab("bar", true);
    });
  }
} catch (e) {
  errors.push(`harness: ${e?.stack ?? e}`);
} finally {
  await browser?.close();
  await host.close();
}
done(errors);
