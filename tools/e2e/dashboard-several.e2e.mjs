// Several dashboards in Mini's own shell on the real host: made, gone between, a widget moved, a request from an action put on the one
// that is not on screen, deleted with Undo, and the last one open again after a reload. The first stays under its old key all along.
//
//   MINI_E2E_BINARY=target/release/mini node tools/e2e/dashboard-several.e2e.mjs      (or: ... --binary target/release/mini)
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.dashboard";
const t = await setup();
if (!t.host.install) { console.error("dashboard-several.e2e.mjs needs the real host: pass --binary or set MINI_E2E_BINARY"); process.exit(2); }
const invoke = async (action, input) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  const j = await r.json(); if (!r.ok) throw new Error(`${action}: ${r.status} ${JSON.stringify(j)}`); return j.output;
};
const list = (dashboard) => invoke("dashboard.widgets.list.v1", dashboard ? { dashboard } : {});
const until = async (what, fn, ms = 10000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`never: ${what}`); await new Promise((r) => setTimeout(r, 150)); } };
const frameOf = (page) => until("the Dashboard's frame", async () => { const f = page.frames().find((x) => !x.isDetached() && x.url().includes(`/apps/${APP}/`)); return f && (await f.locator(".grid").count().catch(() => 0)) ? f : null; }, 30000);

try {
  await t.host.install("dev.mini.notes");
  const { page } = await t.open(APP, { shell: "Dashboard", w: 1240, h: 820 });
  let f = await frameOf(page);
  const button = (name, exact = true) => f.getByRole("button", { name, exact });
  const tabs = () => f.getByRole("tab").allTextContents();
  const front = () => f.getByRole("tab", { selected: true }).textContent();
  let first;

  await check("with one dashboard there are no tabs, and New dashboard is in the bar's menu", async () => {
    first = (await until("its first save", async () => { const l = await list(); return l.widgets.length ? l : null; })).widgets.map((w) => w.id);
    assert.equal(await f.getByRole("tab").count(), 0);
    await f.locator(".bar").getByRole("button", { name: "More", exact: true }).click();
    await f.getByRole("menuitem", { name: "New dashboard…" }).click();
    await f.getByRole("dialog", { name: "New dashboard" }).waitFor();
  });

  await check("a ready-made one uses what is installed, says what it goes without, and the first is as it was", async () => {
    const study = f.getByRole("radio", { name: /^Study/ });
    assert.match(await study.getAttribute("aria-label"), /Without Countdowns, Flashcards/);
    await study.click();
    await snap(page, "dashboard-several-new");
    await button("Create dashboard").click();
    await until("the new tab in front", async () => (await f.getByRole("tab").count()) === 2 && (await front()) === "Study");
    const both = await list("Overview");
    assert.deepEqual(both.dashboards.map((d) => d.name), ["Overview", "Study"]);
    assert.deepEqual(both.widgets.map((w) => w.id), first);
    await until("the one in front noted as the last open", async () => (await list()).dashboard.name === "Study");
    await snap(page, "dashboard-several-tabs");
  });

  await check("a widget goes to the other one from its menu, and Undo has it back", async () => {
    const here = (await list("Study")).widgets.length;
    const tile = f.locator(".grid section[data-kind=app]").first();
    await tile.hover();
    await tile.getByRole("button", { name: /^More for/ }).click();
    await f.getByRole("menuitem", { name: "Move or copy to…" }).click();
    await button("Move to Overview").click();
    await until("it is there", async () => (await list("Overview")).widgets.length === first.length + 1 && (await list("Study")).widgets.length === here - 1);
    await button("Undo").click();
    await until("it is back", async () => (await list("Overview")).widgets.length === first.length && (await list("Study")).widgets.length === here);
  });

  await check("an action puts a widget on the one that is not on screen", async () => {
    const { id } = await invoke("dashboard.tile.add.v1", { kind: "widget", app: APP, widget: "clock", dashboard: "overview" });
    await until("the clock on Overview", async () => (await list("Overview")).widgets.some((w) => w.id === id));
    assert.equal(await front(), "Study");
    await assert.rejects(invoke("dashboard.tile.add.v1", { kind: "widget", app: APP, widget: "clock", dashboard: "Garden" }), /“Overview” and “Study”/);
  });

  await check("the keys: arrows in the tabs, a digit anywhere, and the last one open is open after a reload", async () => {
    await f.getByRole("tab", { name: "Study" }).focus();
    await page.keyboard.press("ArrowLeft");
    await until("Overview in front", async () => (await front()) === "Overview");
    await page.keyboard.press("2");
    await until("Study in front", async () => (await front()) === "Study");
    await page.waitForTimeout(400);
    await page.reload();
    f = await frameOf(page);
    await until("the tabs", async () => (await f.getByRole("tab").count()) === 2);
    assert.equal(await front(), "Study");
  });

  await check("deleting the first leaves the other where an older Mini looks, and Undo has both", async () => {
    await f.getByRole("tab", { name: "Overview" }).click({ button: "right" });
    await f.getByRole("menuitem", { name: "Delete dashboard" }).click();
    await until("one is left", async () => (await f.getByRole("tab").count()) === 0 && !(await list()).dashboards);
    await button("Undo").click();
    await until("both are back", async () => (await f.getByRole("tab").count()) === 2);
    assert.deepEqual(await tabs(), ["Overview", "Study"]);
    assert.equal((await list("Overview")).widgets.length, first.length + 1);
  });
} finally {
  await t.close();
}
// The Agent is not installed here, so its lists are answered 404; the page's console says each of those once. The preloads are of the page this check stands in.
done(t.errors.filter((e) => !/Failed to load resource: .*404|preload/.test(e)));
