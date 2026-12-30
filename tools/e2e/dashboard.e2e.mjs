// End-to-end check of the Dashboard in Mini's own shell on the real host: real built package (packages/.local/dev.mini.dashboard.minipkg),
// real worker, sandboxed iframe, the host's key-value store. Everything a person does is done through the page: typing, clicking,
// reloading, restarting the host. Notes is installed so there is something real to put on a tile.
//
//   MINI_E2E_BINARY=target/release/mini node tools/e2e/dashboard.e2e.mjs      (or: ... --binary target/release/mini)
//
// Console: the Agent is not installed here, so the Dashboard's inbox asks the host for agent.conversations.list.v1,
// agent.runs.list.v1 and agent.ready.v1 and gets 404 "not_found". That is the host's designed answer; those three requests are the only failed requests
// allowed, they are checked by name, and their console lines are taken out of the error list. Anything else stays an error.
import assert from "node:assert/strict";
import { check as rawCheck, done, setup, snap } from "./lib.mjs";
import { renderedText } from "./rendered-text.mjs";

const APP = "dev.mini.dashboard";
const t = await setup();
if (!t.host.install) { console.error("dashboard.e2e.mjs needs the real host: pass --binary or set MINI_E2E_BINARY"); process.exit(2); }

let page, frame;
const failed = [];
const watch = (pg) => pg.on("response", async (r) => {
  if (r.status() < 400) return;
  let body = ""; try { body = r.request().postData() ?? ""; } catch { /* gone */ }
  failed.push({ status: r.status(), url: r.url(), body });
});

const invoke = async (action, input) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  const j = await r.json(); if (!r.ok) throw new Error(`${action}: ${r.status} ${JSON.stringify(j)}`); return j.output;
};

/** The Dashboard's frame inside Mini's shell page (after a reload the old one is detached). */
const dashFrame = async (page) => {
  const deadline = Date.now() + 30000;
  for (;;) {
    const f = page.frames().find((x) => !x.isDetached() && x.url().includes(`/apps/${APP}/`));
    if (f) { await f.waitForSelector("#app > *", { timeout: 15000 }); return f; }
    if (Date.now() > deadline) throw new Error("the Dashboard frame never appeared");
    await page.waitForTimeout(150);
  }
};
const openDash = async (opts = {}) => {
  const { page, frame } = await t.open(APP, { shell: "Dashboard", w: 1240, h: 800, onPage: watch, ...opts });
  return { page, frame };
};

// What is on the grid: [{ kind, label }] in reading order, without what is still fading out (`data-exit`, the kit's listMotion.ts).
const tiles = (f) => f.locator(".grid section[data-id]").evaluateAll((els) => els.filter((e) => !e.closest("[data-exit]")).map((e) => ({ id: e.dataset.id, kind: e.dataset.kind, label: e.getAttribute("aria-label") })));
const labels = async (f) => (await tiles(f)).map((x) => x.label.replace(/, (small|medium|large|extra large), \d+ of \d+(\. .*)?$/s, ""));
const status = (f, re, timeout = 8000) => f.waitForFunction((src) => [...document.querySelectorAll("[aria-live]")].some((e) => new RegExp(src).test(e.textContent ?? "")), re.source, { timeout });
const editMode = async (f, on) => {
  const inEdit = (await f.getByRole("button", { name: "Done", exact: true }).count()) > 0;
  if (on && !inEdit) await f.getByRole("button", { name: "Edit", exact: true }).click();
  if (!on && inEdit) await f.getByRole("button", { name: "Done", exact: true }).click();
  await f.getByRole("button", { name: on ? "Done" : "Edit", exact: true }).waitFor();
};
/** What is needed less often waits behind More while the Dashboard is edited. */
const more = async (f, name) => { await f.getByRole("toolbar", { name: "Edit dashboard" }).getByRole("button", { name: "More", exact: true }).click(); await f.getByRole("menuitem", { name }).click(); };
const dialog = (f, name) => f.getByRole("dialog", { name });
/** A failed check must not leave a dialog open over the next one. */
const check = (name, fn) => rawCheck(name, async () => {
  try { await fn(); } catch (e) { for (let i = 0; i < 3; i++) await frame?.locator("body").press("Escape").catch(() => undefined); throw e; }
});
/** Poll until `fn` returns truthy (the grid renders a beat after the status line is announced). */
const until = async (fn, what, ms = 8000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await new Promise((r) => setTimeout(r, 100)); } };
const settle = async (page, ms = 700) => { await page.waitForTimeout(ms); };

try {
  await t.host.install("dev.mini.notes");
  await invoke("notes.create.v1", { text: "# Weekly plan\nship the sdk" });
  await invoke("notes.create.v1", { text: "Groceries\nmilk eggs" });

  ({ page, frame } = await openDash());
  const reopen = async () => { await page.reload(); frame = await dashFrame(page); await settle(page, 500); };

  // ── First look ────────────────────────────────────────────────────────────────────────────────────────────────
  await check("opens with a greeting, the date, the composer, Needs you, Recent activity and Quick links", async () => {
    await frame.getByRole("heading", { name: /^Good (morning|afternoon|evening)$/ }).waitFor();
    await frame.getByPlaceholder("Ask the Agent, or write something down…").waitFor();
    await frame.getByText("No requests to decide").waitFor();
    await frame.getByText("Quick links").first().waitFor();
    await frame.getByText("Recent activity").first().waitFor();
    const l = await labels(frame);
    for (const want of ["Needs you", "Recent activity", "Quick links"]) assert.ok(l.includes(want), `${want} tile missing in ${l}`);
    await snap(page, "dashboard-default");
  });

  await check("the Notes widget Pinned notes shows an honest empty state, not an error, when nothing is pinned", async () => {
    const tile = frame.locator(".grid section[data-id]", { hasText: "Pinned notes" });
    if (!(await tile.count())) return; // the shell did not add it on this run; nothing to say about it
    const text = await renderedText(tile);
    assert.ok(!/couldn.t|failed|error/i.test(text), `Pinned notes shows an error-like text: ${text}`);
  });

  await check("the setup checklist starts with nothing done and Quick links lists the shell's places", async () => {
    await frame.getByRole("button", { name: /^Finish setting up\s*0 of \d done$/ }).waitFor();
    for (const n of ["Agent", "Library", "Requests", "Activity", "Map", "Settings"]) await frame.locator(".lk, [role=listitem]", { hasText: new RegExp(`^${n}$`) }).first().waitFor();
  });

  // ── Ask the Agent ─────────────────────────────────────────────────────────────────────────────────────────────
  const ready = async () => Number(/(\d) of \d done/.exec(await renderedText(frame.locator("body")))?.[1] ?? NaN);
  await check("an empty question does nothing", async () => {
    const box = frame.getByPlaceholder("Ask the Agent, or write something down…");
    await box.press("Enter");
    await page.waitForTimeout(300);
    assert.equal(await renderedText(frame.locator(".g-status")), "", "an empty question must not produce a status");
  });

  await check("with no Agent installed, asking says so and keeps what was typed", async () => {
    const box = frame.getByPlaceholder("Ask the Agent, or write something down…");
    const before = await ready();
    await box.fill("What did I plan for this week?");
    await box.press("Enter");
    await status(frame, /The Agent isn.t installed/);
    assert.equal(await box.inputValue(), "What did I plan for this week?", "the question is given back, not lost");
    assert.equal(await ready(), before, "a refused question must not tick the checklist");
  });

  // The test shell has no one answering intents, so with the Agent installed the question stays "Asking the Agent…" (the real shell
  // answers it); what is checkable here is that the ask goes out instead of being refused: no "isn't installed", and the words stay in
  // the box until Mini says they arrived.
  const GOING = /Asking the Agent|Opened the Agent with your question|Sent to the Agent|Waiting for your approval/;
  await check("with the Agent installed, a typed question goes out instead of being refused, and stays in the box until it arrived", async () => {
    await t.host.install("dev.mini.agent");
    await reopen(); // the shell remounts the page when the app set changes; start from a settled one
    const box = frame.getByPlaceholder("Ask the Agent, or write something down…");
    await box.fill("What did I plan for this week?");
    await box.press("Enter");
    await status(frame, GOING);
    if (/Asking the Agent/.test(await renderedText(frame.locator(".g-status")))) assert.equal(await box.inputValue(), "What did I plan for this week?", "nothing says it arrived yet, so the question is still there");
    assert.ok(!/isn.t installed/.test(await renderedText(frame.locator("body"))), "an installed Agent must not be reported missing");
  });

  await check("a suggestion chip sends its text (the status is announced, never the not-installed refusal)", async () => {
    // The suggestions stand under an empty box: put the question of the check before away (and the chooser it may have opened).
    await page.keyboard.press("Escape");
    await frame.getByPlaceholder("Ask the Agent, or write something down…").fill("");
    // Record every status the page announces: a cancelled or answered ask clears it again within moments.
    await frame.evaluate(() => {
      const seen = [];
      window.__seen = seen;
      new MutationObserver(() => { for (const e of document.querySelectorAll("[aria-live]")) if (e.textContent) seen.push(e.textContent); }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    // A new Mini suggests other questions than one in use, and the first of those shows what the Agent can do instead of asking it.
    await frame.getByRole("group", { name: "Suggestions" }).getByRole("button").last().click();
    await frame.waitForFunction(() => window.__seen.some((x) => /Asking the Agent/.test(x)), null, { timeout: 8000 });
    const seen = await frame.evaluate(() => window.__seen);
    assert.ok(!seen.some((x) => /isn.t installed|Couldn.t reach/.test(x)), `unexpected refusal: ${seen.join(" | ")}`);
    // The answer comes in a panel beside the Dashboard. Closed again, the Dashboard has the whole width, as before.
    await page.getByRole("button", { name: "Close agent panel" }).first().click();
  });

  await check("the setup checklist can be dismissed, and stays dismissed after a reload", async () => {
    await frame.getByRole("button", { name: "Hide this card" }).click();
    await frame.getByText("Finish setting up").waitFor({ state: "detached" });
    await reopen();
    assert.equal(await frame.getByText("Finish setting up").count(), 0);
  });

  // ── Edit mode and the catalog ────────────────────────────────────────────────────────────────────────────────
  await check("Edit opens the widget catalog; search narrows it and an empty search says so", async () => {
    await editMode(frame, true);
    await frame.getByRole("complementary", { name: "Widget catalog" }).waitFor();
    const add = (name) => frame.getByRole("button", { name: `Add ${name}`, exact: true }).first();
    await add("Clock and date").waitFor();
    await frame.getByPlaceholder("Search widgets").fill("clock");
    await add("Clock and date").waitFor();
    await frame.getByRole("button", { name: "Add Needs you", exact: true }).waitFor({ state: "detached" });
    await frame.getByPlaceholder("Search widgets").fill("zzzzqq");
    await frame.getByText(/No widgets match/).waitFor();
    await frame.getByPlaceholder("Search widgets").fill("");
    await add("Needs you").waitFor();
    await snap(page, "dashboard-edit-catalog");
  });

  await check("Add puts a widget on the dashboard and says so", async () => {
    const before = await labels(frame);
    assert.ok(!before.includes("Clock and date"));
    await frame.getByRole("button", { name: "Add Clock and date", exact: true }).click();
    await status(frame, /Clock and date added to your dashboard\./);
    await until(async () => (await labels(frame)).includes("Clock and date"), "the Clock tile on the grid");
  });

  await check("Edit widget opens a panel with size, theme and tint; the size is announced, a tint is applied and Reset look undoes it", async () => {
    await frame.getByRole("button", { name: "Edit widget Clock and date", exact: true }).click();
    const panel = frame.getByTestId("edit-widget"), size = (s) => panel.getByRole("tablist", { name: "Size" }).getByRole("tab", { name: s, exact: true });
    await panel.waitFor();
    await size("M").click();
    await status(frame, /Clock and date: size M\./);
    assert.equal(await size("M").getAttribute("aria-selected"), "true");
    await size("S").click();
    await status(frame, /Clock and date: size S\./);
    assert.equal(await size("S").getAttribute("aria-selected"), "true");
    await panel.getByRole("button", { name: "More look options" }).click();
    await panel.getByRole("radio", { name: "Green" }).click();
    await status(frame, /Clock and date: green tint\./);
    assert.equal(await panel.getByRole("radio", { name: "Green" }).getAttribute("aria-checked"), "true");
    await panel.getByRole("button", { name: "Reset look" }).click();
    await status(frame, /Clock and date: default look\./);
    await panel.getByRole("button", { name: "Done", exact: true }).click();
    await panel.waitFor({ state: "detached" });
  });

  await check("a widget is removed with its trash button, and added back from the catalog", async () => {
    await frame.getByRole("button", { name: "Remove Clock and date", exact: true }).click();
    await status(frame, /Clock and date removed\./);
    assert.ok(!(await labels(frame)).includes("Clock and date"));
    await frame.getByRole("button", { name: "Add Clock and date", exact: true }).click();
    await status(frame, /Clock and date added to your dashboard\./);
  });

  await check("Escape leaves edit mode; the arrangement survives a reload", async () => {
    await frame.locator("body").press("Escape");
    await frame.getByRole("button", { name: "Edit", exact: true }).waitFor();
    const want = await labels(frame);
    await reopen();
    assert.deepEqual(await labels(frame), want);
    assert.ok(want.includes("Clock and date"));
  });

  // ── Build a widget ──────────────────────────────────────────────────────────────────────────────────────────
  await check("Build widget: pick a read-only action, run it, see its output, show it as a list, name it, add it", async () => {
    await editMode(frame, true);
    await more(frame, "Build widget…");
    const d = dialog(frame, "Build a widget");
    await d.waitFor();
    await d.getByPlaceholder("Search actions").fill("notes.list");
    await d.getByRole("option", { name: /List notes/ }).first().click();
    await d.getByRole("button", { name: "Run and see the output" }).click();
    await d.getByText("Raw output").waitFor();
    assert.match(await renderedText(d.locator("pre, textarea").first()).catch(() => "") + (await renderedText(d)), /Weekly plan/);
    await d.locator("button", { hasText: /^List$/ }).click();
    await d.getByRole("textbox", { name: /Which list in the output/ }).fill("$.notes").catch(() => undefined);
    await d.getByPlaceholder("My widget").fill("My notes list");
    await snap(page, "dashboard-builder");
    await d.getByRole("button", { name: "Add to dashboard" }).click();
    await d.waitFor({ state: "detached" });
    assert.ok((await labels(frame)).includes("My notes list"), `built tile missing in ${await labels(frame)}`);
  });
  await check("the built widget shows the notes it read and survives a reload", async () => {
    await editMode(frame, false);
    const tile = () => frame.locator(".grid section[data-id]", { hasText: "My notes list" });
    await tile().locator(".wv-title", { hasText: "Weekly plan" }).waitFor();
    await tile().locator(".wv-title", { hasText: "Groceries" }).waitFor();
    await reopen();
    await tile().locator(".wv-title", { hasText: "Weekly plan" }).waitFor();
  });
  await check("the built widget picks up a new note when it is refreshed", async () => {
    await invoke("notes.create.v1", { text: "Brand new idea\nfrom the host" });
    await frame.getByRole("button", { name: "Refresh My notes list", exact: true }).click();
    await frame.locator(".grid section[data-id]", { hasText: "My notes list" }).locator(".wv-title", { hasText: "Brand new idea" }).waitFor();
  });
  await check("Build widget reports a missing choice instead of adding an empty tile", async () => {
    await editMode(frame, true);
    await more(frame, "Build widget…");
    const d = dialog(frame, "Build a widget");
    await d.waitFor();
    const before = (await labels(frame)).length;
    await d.getByRole("button", { name: "Add to dashboard" }).click({ trial: true }).catch(() => undefined);
    const add = d.getByRole("button", { name: "Add to dashboard" });
    const disabled = await add.isDisabled();
    if (!disabled) { await add.click(); await page.waitForTimeout(500); }
    assert.equal((await labels(frame)).length, before, "nothing may be added before an action is picked");
    await d.getByRole("button", { name: "Cancel" }).click();
    await d.waitFor({ state: "detached" });
  });

  // ── Export, import, reset, layouts ───────────────────────────────────────────────────────────────────────────
  let exported = "";
  await check("Export shows the dashboard as JSON with its widgets", async () => {
    await more(frame, "Export or import…");
    const d = dialog(frame, "Export or import");
    await d.waitFor();
    exported = await d.getByRole("textbox", { name: "Dashboard JSON" }).inputValue();
    const doc = JSON.parse(exported);
    assert.equal(doc.format, "mini.dashboard/v1");
    assert.ok(JSON.stringify(doc).includes("My notes list"), "the built widget travels in the export");
    await d.getByRole("button", { name: "Copy" }).waitFor();
    await d.getByRole("button", { name: "Download file" }).waitFor();
    await d.getByRole("button", { name: "Close" }).click();
    await d.waitFor({ state: "detached" });
  });

  await check("Import refuses text that is not a dashboard, with a reason, and does not change anything", async () => {
    const before = await labels(frame);
    await more(frame, "Export or import…");
    const d = dialog(frame, "Export or import");
    await d.getByRole("tab", { name: "Import" }).click();
    const replace = d.getByRole("button", { name: "Replace my dashboard" });
    assert.ok(await replace.isDisabled(), "nothing to import yet");
    await d.getByRole("textbox", { name: /paste it here/i }).fill("this is not json");
    await d.getByRole("alert").waitFor();
    assert.ok((await renderedText(d.getByRole("alert"))).trim().length > 5, "the refusal must say why");
    assert.ok(await replace.isDisabled());
    await d.getByRole("textbox", { name: /paste it here/i }).fill(JSON.stringify({ format: "mini.dashboard/v1", widgets: "nope" }));
    await d.getByRole("alert").waitFor();
    await snap(page, "dashboard-import-error");
    await d.getByRole("button", { name: "Cancel" }).click();
    await d.waitFor({ state: "detached" });
    assert.deepEqual(await labels(frame), before);
  });

  await check("Reset asks first; Keep my dashboard changes nothing; Use the default puts the default back", async () => {
    const before = await labels(frame);
    await more(frame, "Reset…");
    let d = dialog(frame, "Start over with the default dashboard?");
    await d.waitFor();
    await d.getByRole("button", { name: "Keep my dashboard" }).click();
    await d.waitFor({ state: "detached" });
    assert.deepEqual(await labels(frame), before);
    await more(frame, "Reset…");
    d = dialog(frame, "Start over with the default dashboard?");
    await d.getByRole("button", { name: "Use the default" }).click();
    await d.waitFor({ state: "detached" });
    const after = await labels(frame);
    assert.ok(!after.includes("My notes list") && !after.includes("Clock and date"), `reset left ${after}`);
    assert.ok(after.includes("Needs you") && after.includes("Quick links"));
  });

  await check("Import of the earlier export brings the built widget and the clock back", async () => {
    await more(frame, "Export or import…");
    const d = dialog(frame, "Export or import");
    await d.getByRole("tab", { name: "Import" }).click();
    await d.getByRole("textbox", { name: /paste it here/i }).fill(exported);
    await d.getByRole("status").filter({ hasText: /^Ready:/ }).waitFor();
    await d.getByRole("button", { name: "Replace my dashboard" }).click();
    await d.waitFor({ state: "detached" });
    const l = await labels(frame);
    assert.ok(l.includes("My notes list") && l.includes("Clock and date"), `import gave ${l}`);
  });

  await check("a layout preset replaces the arrangement (Minimal), and Default brings the standard one back", async () => {
    await more(frame, "Layouts…");
    let d = dialog(frame, "Choose a layout");
    await d.waitFor();
    await d.getByRole("button", { name: "Use the Minimal layout" }).click();
    await d.waitFor({ state: "detached" });
    const min = await labels(frame);
    assert.equal(min.length, 3, `Minimal should be 3 tiles, got ${min}`);
    assert.ok(!min.includes("My notes list"));
    await snap(page, "dashboard-minimal");
    await more(frame, "Layouts…");
    d = dialog(frame, "Choose a layout");
    await d.getByRole("button", { name: "Use the Default layout" }).click();
    await d.waitFor({ state: "detached" });
    assert.ok((await labels(frame)).length > min.length);
  });

  await check("Add Today and Bots adds the briefing cards to the current arrangement", async () => {
    const before = await labels(frame);
    await more(frame, "Layouts…");
    const d = dialog(frame, "Choose a layout");
    await d.getByRole("button", { name: "Add Today and Bots" }).click();
    await d.waitFor({ state: "detached" });
    const after = await labels(frame);
    assert.ok(after.length > before.length, `nothing added: ${after}`);
    assert.ok(after.includes("Today"), `Today missing in ${after}`);
    for (const b of before) assert.ok(after.includes(b), `${b} was lost`);
  });

  // ── Persistence across a host restart ─────────────────────────────────────────────────────────────────────────
  await check("the arrangement is the host's, not the page's: it is the same after the host restarts and a fresh browser opens it", async () => {
    await editMode(frame, false);
    const want = await labels(frame);
    await page.close(); // a page left open would log the restart as console errors
    await t.host.restart();
    const again = await openDash({ fresh: true });
    page = again.page; frame = again.frame;
    await settle(page, 800);
    assert.deepEqual(await labels(frame), want);
    assert.equal(await frame.getByText("Finish setting up").count(), 0, "a dismissed checklist stays dismissed");
  });

  // ── Console ──────────────────────────────────────────────────────────────────────────────────────────────────
  await check("the only failed requests were the three to the Agent, answered 404 because the Agent is not installed", async () => {
    assert.ok(failed.length > 0, "expected the inbox asks to be refused");
    for (const f of failed) {
      assert.equal(f.status, 404, `${f.status} ${f.url} ${f.body}`);
      assert.match(f.body, /"action":"agent\.((conversations|runs)\.list|ready)\.v1"/, `unexpected failed request ${f.url} ${f.body}`);
    }
    // Those requests also log one console error each: drop exactly that many, keep everything else.
    let drop = failed.length;
    for (let i = t.errors.length - 1; i >= 0 && drop > 0; i--) if (/Failed to load resource: .*404/.test(t.errors[i])) { t.errors.splice(i, 1); drop--; }
  });
} finally {
  await t.close();
}
// Chrome's notes on the shell page's own stylesheet preload, and on focus in a frame of another origin, say nothing about the Dashboard.
done(t.errors.filter((e) => !/preload|focus-without-user-activation/.test(e)));
