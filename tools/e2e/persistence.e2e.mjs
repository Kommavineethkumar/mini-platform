#!/usr/bin/env node
// Every app keeps its data when Mini quits and opens again (wave 2, Task 10), on the real binary.
//
//   node tools/e2e/persistence.e2e.mjs [--binary target/debug/mini] [--app <id>]... [--out DIR]
//
// One case per app in packages/.local/catalog.json that has a persistence row in docs/release/EVIDENCE.md. Each case runs alone on its
// own temporary profile (tools/e2e/lib.mjs `setup`, `mini serve --dev`): it opens the app in a Chrome window, creates data
// through the app's own UI in its frame, waits for the app's saved signal or for the data to be in the host's store (an app
// action polled until it answers; never a fixed sleep), and then "Mini quits": the Chrome window closes and `mini serve --dev`
// is sent SIGTERM (`stop()` waits for it to exit). The host starts again on the same profile (`restart()`), a fresh Chrome
// window (an empty browser profile: nothing the page kept in localStorage survives) opens the app again, and the case asserts
// the data is visible in the app's UI. This is not the desktop app's own quit path: crates/mini-desktop is not exercised.
// Apps with no data of their own (no storage capability) get a case that proves that on the installed app and that the app
// opens again after the restart. Editor, Terminal and Notes layout reopening is reopen.e2e.mjs's; the Notes case here proves
// note content. A retired app gets a `hidden` case (no app is opened) that proves on the real binary it cannot be reached; a row
// this harness cannot reach gets a `blocked` case that asserts the reason and is reported as blocked.
//
// --app <id> (repeatable; `notes` or `dev.mini.notes`) runs only those cases. One line per case with its duration; exit code
// 0 when every case passed. Results, with the load average at start and end: <out>/persistence-report.json.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { loadavg, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setup } from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const val = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback; };
const out = resolve(val("--out", process.env.MINI_SHOTS ?? join(tmpdir(), "mini-persistence")));
mkdirSync(out, { recursive: true });
const wanted = process.argv.flatMap((a, i, all) => (all[i - 1] === "--app" ? [a.startsWith("dev.mini.") ? a : `dev.mini.${a}`] : []));
const binary = val("--binary", process.env.MINI_E2E_BINARY);
if (!binary) { console.error("persistence: --binary <path to mini> is required (the real host is what keeps the data)"); process.exit(2); }

class CaseFailed extends Error {}
const fail = (msg) => { throw new CaseFailed(msg); };
/** A unique, readable token for the data a case creates, so the check after the restart cannot match something else. */
const token = (what) => `${what} ${Math.random().toString(36).slice(2, 8)}`;

async function api(host, method, path, body) {
  const r = await fetch(`${host.url}${path}`, { method, headers: { authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  if (!r.ok) fail(`${method} ${path}: ${r.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

/** Run an app action on the host as the shell does (how a case reads what the app has stored, without a fixed sleep). */
async function invoke(host, action, input = {}) {
  const r = await api(host, "POST", "/api/v1/actions/invoke", { action, input, waitMs: 20000 });
  if (r.status !== "ok") fail(`${action}: ${JSON.stringify(r).slice(0, 300)}`);
  return r.output;
}

/**
 * The person in Requests, for apps whose capability is asked per use (Vault's `vault`): the host holds each such
 * call as a pending request until it is decided (POST /api/v1/requests/{id}/decide, what the shell's Requests view
 * sends). Allows the app's requests once each, across the restart, until `stop()`.
 */
function approveOnce(host, appId) {
  let on = true;
  const done = (async () => {
    while (on) {
      try {
        for (const r of await api(host, "GET", "/api/v1/requests?status=pending")) {
          if (JSON.stringify(r.actor ?? {}).includes(appId) || r.appId === appId) await api(host, "POST", `/api/v1/requests/${r.id}/decide`, { decision: "allow_once" });
        }
      } catch {
        // The host is restarting or closing; try again on the next tick.
      }
      await new Promise((ok) => setTimeout(ok, 150));
    }
  })();
  return { stop: async () => { on = false; await done; } };
}

/** Local pages for the Browser case: each path answers with its own title. Same port before and after the restart. */
async function pageServer() {
  const srv = createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end(`<!doctype html><title>Persisted ${q.url.slice(1)}</title><h1>${q.url.slice(1)}</h1>`); });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  return { base: `http://127.0.0.1:${srv.address().port}`, close: () => new Promise((ok) => srv.close(ok)) };
}
let pages;

/** Poll `fn` until it returns something truthy (the stored state the case waits for). Fails with `what` after `ms`. */
async function until(what, fn, ms = 10000) {
  const end = Date.now() + ms;
  let last;
  for (;;) {
    try { last = await fn(); if (last) return last; } catch (e) { last = e; }
    if (Date.now() > end) fail(`timed out waiting for ${what} (last: ${last instanceof Error ? last.message : JSON.stringify(last)?.slice(0, 200)})`);
    await new Promise((r) => setTimeout(r, 150));
  }
}

/** Capabilities that keep data somewhere (an app with none of these has nothing of its own to bring back). */
const STORING = new Set(["storage.kv", "storage.person", "vault", "host.fs", "host.git", "checkpoints", "collab.messages", "portal.api"]);

/** The memory limit as System Monitor shows it beside what Mini uses: "limit 2.5 GB". */
async function limitShown(frame) {
  const words = await frame.getByRole("list", { name: "Your limits" }).getByText(/^limit /).first().textContent({ timeout: 15000 });
  return words.trim();
}

/** An app with no data of its own: the installed manifest asks for exactly `caps`, none of which stores anything. */
const noData = (row, caps, where) => ({
  row, persisted: `nothing: no data of its own (${where})`, kind: "none",
  async create({ host, app }) {
    const got = (await api(host, "GET", `/api/v1/apps/${app}`)).manifest.capabilities.map((c) => c.id).sort();
    if (JSON.stringify(got) !== JSON.stringify([...caps].sort())) fail(`installed capabilities ${JSON.stringify(got)}, expected ${JSON.stringify(caps)}`);
    const stores = got.filter((c) => STORING.has(c));
    if (stores.length) fail(`asks for storing capabilities ${stores.join(", ")}`);
    return null;
  },
  async check() { /* the app opened again on the restarted host; there is nothing of its own to compare */ },
});

/**
 * A retired app that must not be reachable (rulings.md rule 3). Every way into an app goes through the host: the
 * sidebar, Library and palette list the host's installed apps (GET /api/v1/apps) and its catalog (GET /api/v1/catalog);
 * a deep link (`?pop=<app>/<view>`) and a direct route open only an installed app (GET /api/v1/apps/<id>), and an app
 * becomes installed only from a package (POST /api/v1/apps/install). Each is asserted on the real binary, and the
 * mechanism (no entry in packages/.local/catalog.json, no package in packages/.local/) is asserted on disk.
 */
const hidden = (row, id, mechanism) => {
  const unreachable = async (host) => {
    const catalog = JSON.parse(readFileSync(join(here, "../../packages/.local/catalog.json"), "utf8"));
    if (JSON.stringify(catalog).includes(`"${id}"`)) fail(`${id} is listed in packages/.local/catalog.json`);
    if (existsSync(join(here, `../../packages/.local/${id}.minipkg`))) fail(`packages/.local/${id}.minipkg exists`);
    if (JSON.stringify(await api(host, "GET", "/api/v1/catalog")).includes(`"${id}"`)) fail(`${id} is in the host's catalog (Library, palette)`);
    if (JSON.stringify(await api(host, "GET", "/api/v1/apps")).includes(`"${id}"`)) fail(`${id} is installed (sidebar, palette, deep link)`);
    const raw = (method, path, body) => fetch(`${host.url}${path}`, { method, headers: { authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body && JSON.stringify(body) });
    const direct = await raw("GET", `/api/v1/apps/${id}`);
    if (direct.status !== 404) fail(`GET /api/v1/apps/${id} answered ${direct.status}, expected 404 (direct route, deep link)`);
    const install = await raw("POST", "/api/v1/apps/install", { source: { kind: "catalog", packageId: id } });
    if (install.ok) fail(`installing ${id} from the catalog succeeded (${install.status})`);
  };
  return {
    row, kind: "hidden", persisted: `nothing: hidden (${mechanism})`, hidden: true,
    async create({ host }) { await unreachable(host); return null; },
    async check({ host }) { await unreachable(host); },
  };
};

/**
 * Voice's target picker: the kit Listbox (a button named "Talk to <chosen row>" that opens a listbox of rows), once its
 * session provider is up and the Agent's bots are listed (more than "Your main agent"; with no bots there is no picker). Returns the button; the row it
 * shows is its text. Opens the list to count the rows and closes it again.
 */
async function voiceTarget(frame) {
  const picker = frame.getByRole("button", { name: /^Talk to\b/ });
  await picker.waitFor({ timeout: 20000 });
  const deadline = Date.now() + 20000;
  for (;;) {
    const rows = await openTargetList(frame, picker);
    const n = await rows.count();
    await picker.press("Escape");
    await rows.first().waitFor({ state: "detached", timeout: 5000 });
    if (n > 1) return picker;
    if (Date.now() > deadline) fail(`Voice's Talk to list still has ${n} row(s) after 20s: the Agent's bots never arrived`);
    await frame.waitForTimeout(500);
  }
}

/**
 * Open the Talk to list and return its rows. A popover closes by itself when the page loses focus or the window blurs
 * (ui/kit/src/components.tsx Popover, the popup registry), which a loaded machine does now and then: a person would
 * just open it again, so do that, but only when it is closed (a click on an open picker would close it).
 */
async function openTargetList(frame, picker) {
  const rows = frame.getByRole("listbox", { name: "Talk to" }).getByRole("option");
  for (let attempt = 1; ; attempt++) {
    if ((await picker.getAttribute("aria-expanded")) !== "true") await picker.click();
    try { await rows.first().waitFor({ timeout: 3000 }); return rows; }
    catch (e) { if (attempt >= 4) throw e; }
  }
}

/** The Browser's active tab is at `url`: the address bar holds it whole in its title, and the page itself is open. */
async function browserShows(frame, url) {
  await frame.waitForSelector(`input[aria-label="Address and search"][title="${url}"]`);
  await frame.waitForSelector(`iframe[src="${url}"]`);
}

/** The row a Listbox button currently shows. */
const shownRow = (picker) => picker.locator(".t").textContent();

/** Creative opens on its list of sessions (or on the last one): open `session` from wherever the view starts. */
async function openCreativeSession(frame, session) {
  const heading = frame.getByRole("heading", { name: session });
  const entry = frame.getByRole("button", { name: session }).or(frame.getByRole("link", { name: session }));
  await heading.or(entry).first().waitFor();
  if (!(await heading.isVisible())) await entry.first().click();
  await heading.waitFor();
}

/** The Canvas Layers list names a text shape by its first line: wait for the canvas to load, open Layers, find it. */
async function canvasLayer(frame, text) {
  await frame.getByRole("tablist", { name: "Tool" }).waitFor({ timeout: 15000 });
  const layers = frame.getByRole("list", { name: "Layers" });
  if (!(await layers.isVisible())) {
    await frame.getByRole("button", { name: "More", exact: true }).click();
    await frame.getByRole("menuitem", { name: "Layers", exact: true }).click();
  }
  await layers.getByRole("button", { name: `Text: ${text}`, exact: true }).waitFor({ timeout: 10000 });
}

/** One case per app. `create` makes the data through the UI and waits until it is stored; `check` finds it in the UI after the restart. */
const CASES = {
  "dev.mini.notes": {
    row: "AP-60", persisted: "each note's text (storage.kv, the notes list and the open note)", kind: "storage.kv",
    async create({ frame }) {
      const title = token("Persisted note");
      await frame.click('button[aria-label="New note"]');
      await frame.fill("textarea.body", `# ${title}\nkept across a restart`);
      await frame.waitForSelector("text=Saved");
      return { title };
    },
    async check({ frame }, { title }) {
      await frame.waitForSelector(`.item .title:has-text("${title}")`);
      await frame.click(`.item:has-text("${title}")`);
      const body = await frame.inputValue("textarea.body");
      if (!body.includes("kept across a restart")) fail(`note body after restart: ${JSON.stringify(body.slice(0, 120))}`);
    },
  },
  "dev.mini.browser": {
    row: "AP-06", persisted: "the open tabs: their order, each tab's address and the active tab (storage.kv browser.tabs); the pages visited (storage.kv browser.history, listed on mini://history). Per-project profiles are not covered", kind: "storage.kv",
    // In Mini's own window the sidebar lists the tabs, so by itself the Browser shows no strip: it is turned on, as its setting does.
    open: { settings: { tabStrip: "always" } },
    async create({ frame, host }) {
      pages ??= await pageServer();
      const urls = ["one", "two", "three"].map((p) => `${pages.base}/${p}-${Math.random().toString(36).slice(2, 6)}`);
      const addr = frame.locator('input[aria-label="Address and search"]');
      for (const [i, url] of urls.entries()) {
        if (i) {
          await frame.getByRole("button", { name: "New tab", exact: true }).click();
          await frame.locator("[role=tab][data-tab-id]").nth(i).waitFor();
        }
        await addr.fill(url);
        await addr.press("Enter");
        await browserShows(frame, url);
      }
      await frame.locator("[role=tab][data-tab-id]").first().click();
      await browserShows(frame, urls[0]);
      await until("the host's browser.tabs to hold the three tabs with the first active", async () => {
        const { tabs } = await invoke(host, "browser.tabs.list.v1");
        return JSON.stringify(tabs.map((t) => t.url)) === JSON.stringify(urls) && tabs.find((t) => t.active)?.url === urls[0];
      });
      // The Browser writes history a moment after a visit (state.ts flushHistory); wait until the host's store has all three.
      await until("the host's browser.history to hold the three pages", async () => {
        const { entries } = await invoke(host, "browser.history.search.v1", { q: "", limit: 50 });
        return urls.every((u) => entries.some((e) => e.url === u));
      });
      return { urls };
    },
    async check({ frame }, { urls }) {
      // A tab names its page's host; its whole address is in the address bar once it is the active one.
      const strip = frame.locator("[role=tab][data-tab-id]");
      await strip.nth(urls.length - 1).waitFor();
      const active = await strip.evaluateAll((els) => els.map((e) => e.getAttribute("aria-selected") === "true"));
      if (JSON.stringify(active) !== JSON.stringify(urls.map((_, i) => i === 0))) fail(`tabs after restart, which is active: ${JSON.stringify(active)}, expected ${urls.length} with the first active`);
      await browserShows(frame, urls[0]);
      for (const [i, url] of [...urls.entries()].slice(1)) { await strip.nth(i).click(); await browserShows(frame, url); }
      // History: the pages visited before the quit are listed on mini://history.
      await frame.getByRole("button", { name: "New tab", exact: true }).click();
      await strip.nth(urls.length).waitFor();
      const addr = frame.locator('input[aria-label="Address and search"]');
      await addr.fill("mini://history");
      await addr.press("Enter");
      await frame.getByRole("heading", { name: "History", exact: true }).waitFor();
      await frame.getByText("3 pages", { exact: true }).waitFor();
      const text = await frame.evaluate(() => document.body.innerHTML);
      const missing = urls.filter((u) => !text.includes(u));
      if (missing.length) fail(`mini://history after restart does not list ${missing.join(", ")}: ${JSON.stringify(text.slice(0, 300))}`);
    },
  },
  "dev.mini.builder": {
    row: "AP-12", persisted: "an app being made and its name (storage.kv, Your apps)", kind: "storage.kv",
    async create({ frame, host }) {
      const name = token("Persisted app");
      // A list needs no model: it opens at once, and is then given a name of its own.
      await frame.getByRole("button", { name: "Start a list" }).click();
      await frame.getByLabel("What is it a list of?").fill("Plants");
      await frame.getByRole("button", { name: "Make the app" }).click();
      await frame.getByRole("button", { name: "More", exact: true }).click();
      await frame.getByRole("menuitem", { name: "About this app" }).click();
      await frame.getByRole("button", { name: "Change name or icon" }).click();
      const dialog = frame.getByRole("dialog", { name: "Name and icon" });
      await dialog.getByLabel("App name").fill(name);
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await dialog.waitFor({ state: "detached" });
      await until("the Drafts widget (builder.widget.drafts.v1) to list the app", async () => JSON.stringify(await invoke(host, "builder.widget.drafts.v1")).includes(name));
      return { name };
    },
    async check({ frame }, { name }) {
      // Builder opens the app that was open; "Apps" goes to the list of all of them.
      await frame.getByText(name, { exact: true }).first().waitFor();
      await frame.getByRole("button", { name: "Apps", exact: true }).click();
      await frame.locator("button.bd-app-open", { hasText: name }).waitFor();
    },
  },
  "dev.mini.capital": {
    row: "AP-21", persisted: "a planned hour and a backlog item (storage.kv through the Capital worker)", kind: "storage.kv", w: 320,
    async create({ frame, host }) {
      const hour = token("Persisted hour"), item = token("Persisted item");
      await frame.locator("#intention").fill(hour);
      await frame.getByRole("button", { name: "Plan hour" }).click();
      await frame.locator("strong", { hasText: hour }).waitFor(); // in the day's timeline, not the chip that offers it again
      await frame.getByRole("button", { name: "Backlog", exact: true }).click();
      await frame.getByLabel("Title", { exact: true }).fill(item);
      await frame.getByLabel("Minutes").fill("15");
      await frame.getByRole("button", { name: "Add to backlog" }).click();
      await frame.getByText(item, { exact: true }).waitFor();
      await until("capital.hour.list.v1 and capital.backlog.list.v1 to hold both", async () =>
        JSON.stringify(await invoke(host, "capital.hour.list.v1")).includes(hour) && JSON.stringify(await invoke(host, "capital.backlog.list.v1")).includes(item));
      return { hour, item };
    },
    async check({ frame }, { hour, item }) {
      await frame.locator("strong", { hasText: hour }).waitFor();
      await frame.getByRole("button", { name: "Backlog", exact: true }).click();
      await frame.getByText(item, { exact: true }).waitFor();
    },
  },
  "dev.mini.focus": {
    row: "AP-49", persisted: "a custom preset and the running session (storage.kv through the Focus worker)", kind: "storage.kv",
    async create({ frame, host }) {
      const name = token("Persisted preset");
      await frame.getByText("Add or remove a length", { exact: true }).click();
      await frame.getByLabel("Name (optional)", { exact: true }).fill(name);
      await frame.getByLabel("Minutes", { exact: true }).fill("35");
      await frame.getByRole("button", { name: "Save", exact: true }).click();
      await frame.locator(`[title="${name}"]`).waitFor();
      await until("focus.presets.list.v1 to hold the preset", async () => JSON.stringify(await invoke(host, "focus.presets.list.v1")).includes(name));
      await frame.getByRole("button", { name: `35m, ${name}`, exact: true }).click();
      await frame.getByRole("button", { name: "Start 35m focus" }).click();
      await frame.getByRole("region", { name: "Focus timer" }).getByRole("heading", { name }).waitFor();
      await until("focus.session.status.v1 to report the running session", async () => JSON.stringify(await invoke(host, "focus.session.status.v1")).includes(name));
      return { name };
    },
    async check({ frame }, { name }) {
      // The running session comes back in the timer; once it is cancelled, the preset is still there.
      await frame.getByRole("region", { name: "Focus timer" }).getByRole("heading", { name }).waitFor();
      await frame.getByRole("button", { name: "Cancel" }).click();
      await frame.getByRole("button", { name: `35m, ${name}`, exact: true }).waitFor();
    },
  },
  "dev.mini.schedule": {
    row: "AP-77", persisted: "an event (storage.kv, the week view)", kind: "storage.kv", w: 1180, h: 760,
    async create({ frame, host }) {
      const title = token("Persisted event");
      const d = new Date(), two = (n) => String(n).padStart(2, "0");
      const day = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
      const dialog = frame.getByRole("dialog");
      await frame.getByRole("button", { name: "New event" }).click();
      await dialog.waitFor();
      await dialog.getByLabel("Title").fill(title);
      await dialog.getByLabel("Date").fill(day);
      await dialog.getByLabel("Starts").fill("23:00");
      await dialog.getByLabel("Ends").fill("23:30");
      await dialog.getByRole("button", { name: "Create event" }).click();
      await dialog.waitFor({ state: "detached" });
      await frame.locator(`.ev-body[aria-label^="${title},"]`).waitFor();
      // The list of the day and not the widget of what is next: run late in the evening, the event is over already.
      await until("schedule.events.list.v1 to show the event", async () => JSON.stringify(await invoke(host, "schedule.events.list.v1", { from: day, to: day })).includes(title));
      return { title };
    },
    async check({ frame }, { title }) {
      await frame.locator(`.ev-body[aria-label^="${title},"]`).waitFor();
    },
  },
  "dev.mini.checkin": {
    row: "AP-24", persisted: "a posted check-in (storage.kv through the Check-ins worker, the Recent check-ins list)", kind: "storage.kv",
    // Runs in a workspace without Team board, as a person who only uses Check-ins would. Before ruling 23 the board
    // load failing hid the saved check-ins ("No check-ins yet" after a restart); App.tsx now loads each source alone.
    async create({ frame }) {
      const done = token("Persisted check-in");
      await frame.getByLabel("Completed").fill(done);
      await frame.getByRole("button", { name: "Post check-in" }).click();
      // The feed entry is the worker's reply to checkin.post.v1, so the write is done once it shows.
      await frame.locator("article.entry", { hasText: done }).waitFor();
      return { done };
    },
    async check({ frame }, { done }) {
      await frame.locator("article.entry", { hasText: done }).waitFor();
    },
  },
  "dev.mini.creative": {
    row: "AP-29", persisted: "a session and the ideas in it (a collab room on storage.kv)", kind: "collab room", w: 1180, h: 760,
    async create({ frame, reader }) {
      const session = token("Persisted session"), idea = token("Persisted idea");
      await frame.getByLabel("New session").fill(session);
      await frame.getByRole("button", { name: "Open session" }).click();
      await frame.getByRole("heading", { name: session }).waitFor();
      const ideas = frame.getByRole("region", { name: "Ideas", exact: true });
      await ideas.getByRole("textbox", { name: "Add an idea" }).fill(idea);
      await ideas.getByRole("button", { name: "Add an idea" }).click();
      await frame.locator(".card", { hasText: idea }).waitFor();
      // Creative has no read action: a second view of the app, which reads the room from the host, must show the idea.
      const second = await reader();
      await openCreativeSession(second.frame, session);
      await second.frame.locator(".card", { hasText: idea }).waitFor({ timeout: 10000 });
      return { session, idea };
    },
    async check({ frame }, { session, idea }) {
      await openCreativeSession(frame, session);
      await frame.locator(".card", { hasText: idea }).waitFor();
    },
  },
  "dev.mini.canvas": {
    row: "AP-15", persisted: "a text shape on the personal canvas (a collab room on storage.kv, the Layers list)", kind: "collab room", w: 1180, h: 760,
    async create({ frame, page, reader }) {
      const text = token("Persisted text");
      await frame.getByRole("tablist", { name: "Tool" }).getByRole("tab", { name: "Text" }).click();
      const box = await frame.locator("canvas").first().boundingBox();
      await page.mouse.click(box.x + 200, box.y + 200);
      // Typed key by key, as a person types: see the progress log for what a one-shot fill did here.
      await frame.getByLabel("Text", { exact: true }).pressSequentially(text, { delay: 20 });
      await frame.getByLabel("Text", { exact: true }).press("Escape");
      await canvasLayer(frame, text);
      // Task 10b: a second box gets its text pasted with the real clipboard the moment it is placed. The box's create was
      // still in flight when the text was sent, and the personal room refused the text as a conflict with the create.
      const pasted = token("Pasted text");
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.evaluate((t) => navigator.clipboard.writeText(t), pasted);
      await frame.getByRole("tablist", { name: "Tool" }).getByRole("tab", { name: "Text" }).click();
      await page.mouse.click(box.x + 200, box.y + 400);
      await frame.getByLabel("Text", { exact: true }).press("ControlOrMeta+V");
      await frame.getByLabel("Text", { exact: true }).press("Escape");
      await canvasLayer(frame, pasted);
      await page.waitForTimeout(1500); // the conflict toast came after the refused send, about a second later
      const toast = (await frame.evaluate(() => document.body.textContent ?? "")).match(/Someone changed[^.]*\./);
      if (toast) throw new Error(`pasting into a new text box showed a conflict: "${toast[0]}"`);
      await canvasLayer(frame, pasted);
      // A second view of the app reads the room from the host: the text is stored, not only drawn.
      const second = (await reader()).frame;
      await canvasLayer(second, text);
      await canvasLayer(second, pasted);
      return { text, pasted };
    },
    async check({ frame }, { text, pasted }) {
      await canvasLayer(frame, text);
      await canvasLayer(frame, pasted);
    },
  },
  "dev.mini.teamboard": {
    row: "AP-83", persisted: "a task on the personal board (storage.kv through the Board worker)", kind: "storage.kv", w: 1180, h: 760,
    async create({ frame, host }) {
      const title = token("Persisted task");
      await frame.getByRole("button", { name: "New task" }).first().click();
      await frame.locator('input[placeholder="Task title"]').fill(title);
      await frame.locator('input[placeholder="Task title"]').press("Enter");
      await frame.getByText(title).first().waitFor();
      await until("teamboard.tasks.list.v1 to hold the task", async () => JSON.stringify(await invoke(host, "teamboard.tasks.list.v1")).includes(title));
      return { title };
    },
    async check({ frame }, { title }) {
      await frame.getByText(title).first().waitFor();
    },
  },
  "dev.mini.recipes": {
    row: "AP-70", persisted: "a recipe the person wrote (storage.kv through the Recipes worker, the Yours list)", kind: "storage.kv",
    async create({ frame, host }) {
      const title = token("Persisted recipe");
      await frame.getByRole("button", { name: "New", exact: true }).click();
      await frame.getByLabel("Title").fill(title);
      await frame.getByLabel("What should the agent do?").fill("Say hello.");
      await frame.getByRole("button", { name: "Save", exact: true }).click();
      await frame.getByText(title).first().waitFor();
      await until("recipes.list.v1 to hold the recipe", async () => JSON.stringify(await invoke(host, "recipes.list.v1")).includes(title));
      return { title };
    },
    async check({ frame }, { title }) {
      await frame.getByText(title).first().waitFor();
    },
  },
  "dev.mini.dashboard": {
    row: "AP-32", persisted: "the dashboard document (storage.kv dashboard.v1): here a link added to the Quick links widget", kind: "storage.kv", w: 1280, h: 860,
    async create({ frame, reader }) {
      const title = token("Persisted link");
      await frame.getByRole("button", { name: "Edit", exact: true }).click();
      await frame.getByRole("button", { name: "Edit widget Quick links" }).click();
      await frame.getByRole("button", { name: "Edit links…" }).click();
      await frame.getByRole("button", { name: "Add link" }).click();
      await frame.getByPlaceholder("Title").last().fill(title);
      await frame.getByPlaceholder("example.com").last().fill("example.com/kept"); // a website link needs its address
      await frame.getByRole("button", { name: "Save", exact: true }).click();
      // "Done" leaves edit mode and flushes the document to storage.
      await frame.getByRole("button", { name: "Done", exact: true }).click();
      await frame.locator(".lk-t", { hasText: title }).waitFor();
      // A second view of the app reads the document from the host: the link is stored, not only shown.
      await (await reader()).frame.locator(".lk-t", { hasText: title }).waitFor({ timeout: 10000 });
      return { title };
    },
    async check({ frame }, { title }) {
      await frame.locator(".lk-t", { hasText: title }).waitFor({ timeout: 10000 });
    },
  },
  "dev.mini.tables": {
    row: "TABLES", persisted: "a cell saved to a CSV file in the workspace folder (host.fs), and one typed after it and not saved (storage.kv)", kind: "host.fs + storage.kv", w: 1000,
    // The file is there before Tables looks through the folder.
    prepare({ host }) {
      const name = `${token("kept").replace(/\s+/g, "-")}.csv`;
      writeFileSync(join(host.workspace, name), "Item,Cost\npear,10\nfig,9\n");
      return { name };
    },
    async create({ frame, host, prepared: { name } }) {
      await frame.getByRole("button", { name }).first().click();
      const type = async (was, text) => { await frame.getByText(was, { exact: true }).first().dblclick(); await frame.page().keyboard.press("ControlOrMeta+a"); await frame.page().keyboard.type(text); await frame.page().keyboard.press("Enter"); };
      await type("pear", "plum");
      await frame.getByRole("button", { name: "Save", exact: true }).click();
      await until("the change to reach the file on disk", async () => readFileSync(join(host.workspace, name), "utf8") === "Item,Cost\nplum,10\nfig,9\n");
      await type("fig", "kiwi");
      await frame.getByText("1 change", { exact: true }).waitFor();
      await new Promise((ok) => setTimeout(ok, 1500)); // changes that are not saved are kept half a second after the last one
      return { name };
    },
    async check({ frame }, { name }) {
      await frame.getByRole("button", { name }).first().click();
      await frame.getByText("plum", { exact: true }).first().waitFor();
      await frame.getByText("kiwi", { exact: true }).first().waitFor();
      await frame.getByText("Your 1 change from last time is back.").waitFor();
    },
  },
  "dev.mini.files": {
    row: "AP-45", persisted: "a file edited in Files (written to the workspace folder through host.fs) and a folder bookmark (storage.kv)", kind: "host.fs + storage.kv", w: 1180, h: 760,
    // A file the person already has in their workspace folder before opening Files (Files has no refresh
    // control, so it is written before the app lists the folder); Files edits it in place.
    prepare({ host }) {
      const folder = token("kept").replace(/\s+/g, "-");
      mkdirSync(join(host.workspace, folder), { recursive: true });
      writeFileSync(join(host.workspace, folder, "plan.md"), "# Plan\nfirst line\n");
      return { folder };
    },
    async create({ frame, host, prepared: { folder } }) {
      const line = token("Edited in Files");
      await frame.getByText(folder, { exact: true }).dblclick();
      // Folder actions are rows of the bar's More.
      await frame.getByRole("button", { name: "More", exact: true }).click();
      await frame.getByRole("menuitem", { name: /^Bookmark this folder/ }).click();
      await frame.getByRole("button", { name: "More", exact: true }).click();
      await frame.getByRole("menuitem", { name: /^Remove folder bookmark/ }).waitFor();
      await frame.page().keyboard.press("Escape");
      await frame.getByText("plan.md", { exact: true }).click();
      await frame.getByRole("button", { name: "Edit", exact: true }).click();
      await frame.getByLabel("Edit plan.md").fill(`# Plan\n${line}\n`);
      await frame.getByRole("button", { name: "Save file" }).click();
      await until("the edit to reach the file on disk", async () => readFileSync(join(host.workspace, folder, "plan.md"), "utf8").includes(line));
      await until("files.bookmark.list.v1 to hold the folder", async () => JSON.stringify(await invoke(host, "files.bookmark.list.v1")).includes(folder));
      return { folder, line };
    },
    async check({ frame }, { folder, line }) {
      // The bookmark is offered as a place in the bar's More, and choosing it shows the edited file.
      await frame.getByRole("button", { name: "More", exact: true }).click();
      await frame.getByRole("menuitem", { name: new RegExp(`^${folder}`) }).click();
      await frame.getByText("plan.md", { exact: true }).click();
      await frame.getByText(line).waitFor({ timeout: 10000 });
    },
  },
  "dev.mini.moldable": {
    row: "AP-55", persisted: "a Notebook page the person made and titled (storage.kv `page:<id>` through the Moldable store)", kind: "storage.kv", w: 1180, h: 760,
    async create({ frame, host, reader }) {
      const title = token("Persisted page");
      await frame.getByRole("tab", { name: "Notebook" }).click();
      await frame.getByRole("button", { name: "New page" }).first().click();
      await frame.getByLabel("Page title").fill(title);
      // The title is autosaved 400 ms after the last keystroke; wait for the worker to list it.
      await until("moldable.pages.list.v1 to hold the page", async () => JSON.stringify(await invoke(host, "moldable.pages.list.v1")).includes(title));
      // A second view of the app lists the page from the host's store, not from this view's memory.
      const second = (await reader()).frame;
      await second.getByRole("tab", { name: "Notebook" }).click();
      await second.getByRole("option", { name: title }).waitFor({ timeout: 10000 });
      return { title };
    },
    async check({ frame }, { title }) {
      await frame.getByRole("tab", { name: "Notebook" }).click();
      await frame.getByRole("option", { name: title }).waitFor({ timeout: 10000 });
    },
  },
  "dev.mini.remote": {
    row: "AP-73", persisted: "the app Remote is kept on and an action pinned to the Touch Bar (storage.kv `remote` prefs and pins)", kind: "storage.kv", w: 1180, h: 760,
    // Remote controls other apps; a person has at least one installed before they pin anything.
    async prepare({ host }) { await host.install("dev.mini.notes"); },
    async create({ frame, host, reader }) {
      await frame.getByRole("button", { name: /Focused app/ }).click();
      await frame.getByRole("option", { name: "Notes", exact: true }).first().click();
      await frame.getByRole("button", { name: /^Staying on this app/ }).waitFor();
      await frame.getByPlaceholder(/^Search \d+ actions$/).fill("List notes"); // only the first few of the app's actions are in sight
      await frame.getByRole("button", { name: "Pin List notes", exact: true }).click();
      await frame.getByRole("button", { name: "Unpin List notes", exact: true }).waitFor();
      await until("remote.widget.status.v1 to hold the pin", async () => JSON.stringify(await invoke(host, "remote.widget.status.v1")).includes('"dev.mini.notes/'));
      const second = (await reader()).frame;
      await second.getByRole("button", { name: "Unpin List notes", exact: true }).waitFor({ timeout: 10000 });
      return {};
    },
    async check({ frame }) {
      // Remote stays on Notes instead of going back to following the active app.
      await frame.getByRole("button", { name: /^Focused app: Notes/ }).waitFor({ timeout: 10000 });
      await frame.getByRole("button", { name: /^Staying on this app/ }).waitFor({ timeout: 10000 });
      await frame.getByRole("button", { name: "Unpin List notes", exact: true }).waitFor({ timeout: 10000 });
    },
  },
  "dev.mini.vault": {
    row: "AP-90", persisted: "a Secure Note saved in Vault (the host's sealed vault through the `vault` capability)", kind: "vault", w: 1180, h: 760,
    // Vault's list and create are asked per use; the person allows each one in Requests.
    prepare({ host }) { return approveOnce(host, "dev.mini.vault"); },
    // The row of the item, not the star beside it ("Favourite <name>").
    async create({ frame, host, reader }) {
      const name = token("Persisted note");
      await frame.getByRole("button", { name: /^(New item|Add first item)$/ }).first().click();
      await frame.getByRole("button", { name: "Secure note", exact: true }).click();
      await frame.getByLabel("Name").fill(name);
      await frame.getByLabel("Secure note").fill(token("secret text"));
      await frame.getByRole("button", { name: "Save item" }).click();
      await frame.getByRole("button", { name: new RegExp(`^${name}`) }).waitFor();
      await until("vault.widget.status.v1 to count the item", async () => JSON.stringify(await invoke(host, "vault.widget.status.v1")).includes("1 item"));
      await (await reader()).frame.getByRole("button", { name: new RegExp(`^${name}`) }).waitFor({ timeout: 10000 });
      return { name };
    },
    async check({ frame }, { name }) {
      await frame.getByRole("button", { name: new RegExp(`^${name}`) }).click({ timeout: 10000 });
      // The secret itself never reaches the app ("Secrets stay in the vault"); the details show the item's metadata.
      const details = frame.getByRole("region", { name: "Item details" });
      await until("the item's details", async () => { const t = (await details.textContent()) ?? ""; return t.includes(name) && t.includes("Secure note"); });
    },
  },
  // Voice keeps the Agent bot it talks to (storage.kv `voice.target`, apps/voice/src/ui/Main.tsx:95). The target
  // selector (Main.tsx:177) is shown once Voice's session provider is up, and that provider is Voice's `session` view,
  // which the real shell's island mounts (ui/shell/src/frame/voice/IslandHost.tsx:316): so Voice is opened in Mini's own
  // shell from its sidebar button (lib.mjs `open` with `shell`), the way a person opens it. The bot is made through the
  // Agent app's own action, as a person does from the Agent app.
  "dev.mini.voice": {
    row: "AP-93", kind: "storage.kv", persisted: "the Agent bot Voice talks to (storage.kv `voice.target`)",
    open: { shell: "Voice", w: 1240, h: 640 },
    async prepare({ host }) {
      await host.install("dev.mini.agent");
      await invoke(host, "agent.bot.create.v1", { title: "Standup bot" });
    },
    async create({ frame, host }) {
      const picker = await voiceTarget(frame);
      const first = await shownRow(picker);
      if (first !== "Your main agent") fail(`a fresh Voice already talks to ${first}, not the main agent`);
      for (let attempt = 1; ; attempt++) {
        const rows = await openTargetList(frame, picker);
        try { await rows.filter({ hasText: "Standup bot" }).first().click({ timeout: 3000 }); break; }
        catch (e) { if (attempt >= 4) throw e; }
      }
      const id = await shownRow(picker);
      if (id !== "Standup bot") fail(`choosing Standup bot left Voice on ${id}`);
      // Voice's own widget reads `voice.target` from the host: the choice is stored before the quit.
      await until("the host stores the chosen bot", async () => JSON.stringify(await invoke(host, "voice.widget.status.v1")).includes("A bot you chose"));
      return id;
    },
    async check({ frame }, id) {
      const picker = await voiceTarget(frame);
      await until(`Voice talks to ${id} again`, async () => (await shownRow(picker)) === id, 10000);
    },
  },
  "dev.mini.voice-island": hidden("AP-96", "dev.mini.voice-island", "Voice Island is retired: not in packages/.local/catalog.json (source folder removed; tools/pack-apps.mjs RETIRED_PACKAGE_IDS)"),
  "dev.mini.engine.chromium": noData("AP-09", ["shell.views"], "apps/browser-chromium/manifest.json:76, shell.views only"),
  "dev.mini.island": noData("AP-52", [], "apps/island/manifest.json:57 `\"capabilities\": []`"),
  "dev.mini.sysmon": {
    row: "AP-80", persisted: "the limits the person set for Mini (storage.kv through the System Monitor worker)", kind: "storage.kv", w: 900, h: 900,
    async create({ frame, host }) {
      const limits = frame.getByRole("region", { name: "Limits" });
      await limits.getByRole("button", { name: "Set limits…" }).click();
      for (const other of ["Processor", "Disk"]) await limits.getByRole("checkbox", { name: other }).uncheck();
      // Not the value that is suggested: that one could come back without having been kept.
      const memory = limits.getByRole("slider", { name: "Memory limit" }), suggested = await memory.inputValue();
      await memory.press("ArrowRight"); await memory.press("ArrowRight");
      if ((await memory.inputValue()) === suggested) fail("the memory limit did not move");
      await limits.getByRole("button", { name: "Turn on", exact: true }).click();
      const shown = await limitShown(frame);
      await until("sysmon.limits.v1 to say that limits are on", async () => (await invoke(host, "sysmon.limits.v1")).on === true);
      return { shown };
    },
    async check({ frame }, { shown }) {
      const now = await limitShown(frame);
      if (now !== shown) fail(`the memory limit came back as ${now}, not ${shown}`);
      if ((await frame.getByRole("list", { name: "Your limits" }).getByRole("listitem").count()) !== 1) fail("a limit that was left out came back");
    },
  },
};

async function runCase(app, c) {
  const s = await setup();
  const errors = s.errors;
  const view = { w: c.w ?? 1000, h: c.h ?? 640, fresh: true, ...(c.open ?? {}) };
  let phase = "open", shown = null;
  /** A second view of the app on the same host, in its own Chrome: what it shows is what the host has stored. */
  const windows = [];
  const reader = async () => { const v = await s.open(app, view); windows.push(v.page.context().browser()); shown = v.frame; return v; };
  let prepared;
  try {
    prepared = c.prepare ? await c.prepare({ host: s.host }) : undefined;
    const first = c.hidden ? {} : await s.open(app, view);
    shown = first.frame;
    phase = "create";
    const data = await c.create({ ...first, host: s.host, app, reader, prepared });
    phase = "quit";
    for (const b of [first.page?.context().browser(), ...windows]) await b?.close();
    await s.host.stop();
    await s.host.restart();
    phase = "reopen";
    const again = c.hidden ? {} : await s.open(app, view);
    shown = again.frame;
    phase = "check";
    await c.check({ ...again, host: s.host, app }, data);
    const crashes = errors.filter((e) => e.includes("pageerror"));
    if (crashes.length) fail(`page errors: ${crashes.slice(0, 3).join(" | ")}`);
    return { ok: true, errors: errors.slice(0, 10) };
  } catch (e) {
    // biome-ignore lint/performance/useDomNodeTextContent: the failure report shows the text a person sees, not hidden nodes.
    const text = await shown?.evaluate(() => document.body.innerText.replace(/\s*\n\s*/g, " | ").slice(0, 400)).catch(() => null);
    return { ok: false, phase, error: `${phase}: ${String(e.message ?? e).split("\n").slice(0, 4).join("\n")}${text ? `\nUI: ${text}` : ""}`, errors: errors.slice(0, 10) };
  } finally {
    await prepared?.stop?.();
    await s.close();
  }
}

const picked = wanted.length ? wanted : Object.keys(CASES);
const unknown = picked.filter((a) => !CASES[a]);
if (unknown.length) { console.error(`persistence: no case for ${unknown.join(", ")}; known: ${Object.keys(CASES).join(", ")}`); process.exit(2); }

const report = { binary, started: new Date().toISOString(), loadStart: loadavg(), cases: [] };
const t0 = Date.now();
for (const app of picked) {
  const c = CASES[app];
  const t = Date.now();
  const r = await runCase(app, c);
  const secs = ((Date.now() - t) / 1000).toFixed(1);
  report.cases.push({ app, row: c.row, kind: c.kind, persisted: c.persisted, seconds: Number(secs), ...r, ...(r.ok && c.blocked ? { blocked: c.blocked } : {}) });
  console.log(`${!r.ok ? "FAIL  " : c.blocked ? "blocked" : "  ok  "} ${c.row} ${app} (${c.kind}) ${secs}s${!r.ok ? `\n        ${r.error.replace(/\n/g, "\n        ")}` : c.blocked ? `\n        ${c.blocked}` : ""}`);
}
await pages?.close();
report.seconds = Math.round((Date.now() - t0) / 1000);
report.loadEnd = loadavg();
const failed = report.cases.filter((r) => !r.ok).length;
const held = report.cases.filter((r) => r.ok && r.blocked).length;
writeFileSync(join(out, "persistence-report.json"), JSON.stringify(report, null, 2));
console.log(`${report.cases.length - failed - held} passed, ${held} blocked, ${failed} failed, ${report.seconds}s, load ${report.loadStart.map((x) => x.toFixed(2)).join(" ")} -> ${report.loadEnd.map((x) => x.toFixed(2)).join(" ")}`);
process.exit(failed ? 1 : 0);
