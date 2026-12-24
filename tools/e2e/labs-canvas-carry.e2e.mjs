import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

// Canvas Labs "Copy to another workspace" (labsCarry) in Mini's own shell with real workspaces: the switch off, the sheet and its words, a
// whole board and one frame copied, the copy opened where it went, the board it came from untouched, and an app that tries by itself refused.
//
//   MINI_SHOTS=/tmp/shots node tools/e2e/labs-canvas-carry.e2e.mjs --binary target/debug/mini
//
// Needs Chrome, and the packed Canvas built into the binary (`pnpm build`, then `cargo build -p mini`).
// Written on a machine with no Chrome (2026-12-24) and not run yet: expect to correct a selector or two on its first run, then take this
// line out. The half without a browser, labs-canvas-carry.api.e2e.mjs, was run there and passes.
const APP = "dev.mini.canvas", ROW = /^Copy to another workspace/;
const MOD = process.platform === "darwin" ? "Meta" : "Control";
const t = await setup();
if (!t.host.install) { await t.close(); throw new Error("labs-canvas-carry needs the real host: pass --binary target/debug/mini"); }
const consoleOk = (e) => /Failed to load resource/.test(e); // the shell asks about apps that are not installed
const api = async (method, path, body, token = t.host.shellToken) => {
  const r = await fetch(`${t.host.url}/api/v1/${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
};

try {
  await t.host.install(APP);
  const work = await api("POST", "local/workspaces", { name: "Work" });
  await api("POST", "local/workspaces", { name: "Garden club" });
  const others = (await api("GET", "contexts")).local.filter((w) => w.id !== t.host.workspaceId).map((w) => w.name);

  const { page, frame: first } = await t.open(APP, { w: 1240, h: 640, shell: "Canvas" });
  let frame = first;
  const canvas = () => frame.getByRole("img", { name: /^Canvas with/ });
  const shapes = async (n) => { await frame.waitForFunction((want) => document.querySelector("canvas")?.getAttribute("aria-label") === `Canvas with ${want} shapes`, n, { timeout: 10000 }); };
  const count = async () => Number(/\d+/.exec((await canvas().getAttribute("aria-label")) ?? "")?.[0]);
  const more = async () => {
    await frame.getByRole("button", { name: "More", exact: true }).click();
    await frame.getByRole("menuitem", { name: "More…" }).click();
    await frame.getByRole("menuitem", { name: "Board history" }).waitFor();
  };
  const sheet = page.locator(".copy-sheet");
  const workspaceNow = async () => (await api("GET", "contexts")).active.workspace;
  /** The Canvas on screen now: a switch of workspace brings another frame. */
  const canvasFrame = async (gone) => {
    for (let i = 0; i < 100; i++) {
      const f = page.frames().find((x) => x !== gone && !x.isDetached() && x.url().includes(`/apps/${APP}/`));
      if (f && (await f.locator("canvas").count().catch(() => 0))) return f;
      await page.waitForTimeout(100);
    }
    throw new Error("no Canvas after the switch");
  };

  await frame.getByRole("button", { name: /^Retro/ }).first().click();
  await frame.waitForFunction(() => /[1-9]/.test(document.querySelector("canvas")?.getAttribute("aria-label") ?? ""));
  const made = await count();

  await check("switch off: neither menu has the row", async () => {
    await more();
    assert.equal(await frame.getByRole("menuitem", { name: ROW }).count(), 0);
    await page.keyboard.press("Escape");
  });

  await api("PUT", `apps/${APP}/settings`, { labsCarry: true });
  await check("the sheet asks where to, and says what goes along and what stays; Escape copies nothing", async () => {
    await more();
    await frame.getByRole("menuitem", { name: ROW }).click();
    await sheet.waitFor();
    assert.deepEqual(await sheet.locator(".copy-to .mini-radio > span:last-child").allTextContents(), others.map((n) => `${n}Personal`));
    await sheet.getByText("Links to notes, chats and PDFs").waitFor();
    await sheet.getByRole("button", { name: "Copy board" }).and(page.locator(":enabled")).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.matches(".copy-to input:checked")), true, "the chosen workspace has the keyboard");
    await snap(page, "sheet-wide-light");
    await page.emulateMedia({ colorScheme: "dark" });
    await snap(page, "sheet-wide-dark");
    const size = page.viewportSize();
    await page.setViewportSize({ width: 420, height: 800 });
    await snap(page, "sheet-narrow-dark");
    await page.emulateMedia({ colorScheme: "light" });
    await snap(page, "sheet-narrow-light");
    await page.setViewportSize(size);
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
    assert.equal(await page.evaluate(() => document.activeElement?.tagName), "IFRAME", "the keyboard is back in Canvas");
  });

  await check("the arrows choose, Enter copies, and Open it goes to the copy in that workspace", async () => {
    await more();
    await frame.getByRole("menuitem", { name: ROW }).click();
    await sheet.getByRole("button", { name: "Copy board" }).and(page.locator(":enabled")).waitFor();
    const at = others.indexOf("Work");
    for (let i = 0; i < at; i++) await page.keyboard.press("ArrowDown");
    assert.equal(await sheet.locator(".copy-to .mini-radio:has(input:checked) > span:last-child").textContent(), "WorkPersonal");
    await page.keyboard.press("Enter");
    await sheet.waitFor({ state: "detached" });
    await page.getByText("Copied to Work.", { exact: true }).first().waitFor();
    assert.equal(await workspaceNow(), t.host.workspaceId, "copying does not move the window");
    await snap(page, "toast-light");
    await page.getByRole("button", { name: "Open it", exact: true }).click();
    frame = await canvasFrame(first);
    await shapes(made);
    assert.equal(await workspaceNow(), work.id);
    assert.equal(await frame.locator(".board-name").textContent(), "Copy of e2e");
    await page.waitForTimeout(400);
    await snap(page, "arrived-wide-light");
    await page.emulateMedia({ colorScheme: "dark" });
    await snap(page, "arrived-wide-dark");
    const size = page.viewportSize();
    await page.setViewportSize({ width: 420, height: 800 });
    await snap(page, "arrived-narrow-dark");
    await page.emulateMedia({ colorScheme: "light" });
    await snap(page, "arrived-narrow-light");
    await page.setViewportSize(size);
  });

  await check("it is still there after a reload, and the board there before is empty as it was", async () => {
    await page.reload();
    frame = await canvasFrame();
    await shapes(made);
    await page.getByRole("complementary", { name: "Sidebar" }).getByText("Work", { exact: true }).first().waitFor();
  });

  await check("the board it came from is as it was, and a frame goes under its own name, twice", async () => {
    const was = frame;
    await api("PUT", "contexts/active", { workspace: t.host.workspaceId });
    frame = await canvasFrame(was);
    await shapes(made);
    for (const name of ["Went well", "Went well 2"]) {
      // Through the command menu, with the frame picked in Layers.
      if (!(await frame.locator("ul.layers").count())) { await frame.getByRole("button", { name: "More", exact: true }).click(); await frame.getByRole("menuitem", { name: "Layers" }).click(); }
      await frame.locator("ul.layers li button", { hasText: "Frame: Went well" }).first().click();
      await canvas().focus();
      await page.keyboard.press(`${MOD}+j`);
      await page.keyboard.type("Copy selection to another");
      await page.keyboard.press("Enter");
      await sheet.getByRole("button", { name: "Copy frame" }).and(page.locator(":enabled")).waitFor();
      await sheet.getByText("Work", { exact: true }).click();
      if (name === "Went well") await snap(page, "sheet-frame-light");
      await sheet.getByRole("button", { name: "Copy frame" }).click();
      await sheet.waitFor({ state: "detached" });
      await page.getByRole("button", { name: "Open it", exact: true }).last().waitFor();
      if (name === "Went well") { await page.getByRole("button", { name: "Open it", exact: true }).last().click(); const old = frame; frame = await canvasFrame(old); await shapes(3); assert.equal(await frame.locator(".board-name").textContent(), name); await api("PUT", "contexts/active", { workspace: t.host.workspaceId }); frame = await canvasFrame(frame); await shapes(made); }
    }
    const kept = await api("POST", "actions/invoke", { action: "canvas.widget.boards.v1", context: { workspace: work.id } });
    assert.match(JSON.stringify(kept.output), /Went well/);
  });

  await check("a right-click on shapes has the row behind its More…", async () => {
    const b = await canvas().boundingBox();
    await canvas().focus();
    await page.keyboard.press(`${MOD}+a`);
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2, { button: "right" });
    await frame.getByRole("menuitem", { name: "More…" }).click();
    await frame.getByRole("menuitem", { name: ROW }).waitFor();
    await snap(page, "menu-light");
    await page.keyboard.press("Escape");
  });

  await check("Canvas itself can't put a board anywhere: the host names the app, and the worker refuses it", async () => {
    const { token } = await api("POST", `apps/${APP}/token`, {});
    const call = (as) => api("POST", "actions/invoke", { action: "canvas.board.receive.v1", input: { board: "canvas.copy.sneaky", title: "Sneaky", shapes: "{}" }, context: { workspace: work.id } }, as);
    await assert.rejects(call(token), /Only you can copy a board here/);
    await assert.rejects(call(), /could not be read/); // the person is let through to the next check
  });
} finally { await t.close(); }
done(t.errors.filter((e) => !consoleOk(e)));
