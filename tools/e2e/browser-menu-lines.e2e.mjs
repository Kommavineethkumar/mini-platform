// The Browser's More menu, in Mini's own window on the real Chromium engine: with every group opened, a row's name stays on one line, in
// the window's top band and in the Browser's own bar (a narrow window). Only a row with a second text under its name is taller. Needs the
// built shell, the packed apps and the Chromium the engine pack names:
//   MINI_DEV_UI=$PWD/ui/shell/dist CHROME=/path/to/chrome [MINI_SHOTS=dir] node tools/e2e/browser-menu-lines.e2e.mjs --binary target/debug/mini
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chromePath } from "../chrome-path.mjs";
import { check, done, setup, snap } from "./lib.mjs";

process.env.MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM ??= chromePath();
const srv = createServer((_q, s) => { s.writeHead(200, { "content-type": "text/html" }); s.end("<!doctype html><title>Ledger</title><h1>Ledger</h1><p>The tide is kept here.</p>"); });
await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
const t = await setup();
try {
  assert.ok(t.host.install, "browser-menu-lines.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  for (const a of ["dev.mini.browser", "dev.mini.engine.chromium"]) await t.host.install(a);
  await fetch(t.host.url + "/api/v1/settings", { method: "PUT", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ "browser.engine": "dev.mini.engine.chromium" }) });
  const { page, frame } = await t.open("dev.mini.browser", { shell: "Browser", w: 1360, h: 960 });
  await page.getByRole("button", { name: "Skip for now" }).click({ timeout: 2500 }).catch(() => {});
  await page.getByRole("button", { name: /^Address|Search or type an address/ }).first().click();
  const field = page.getByRole("combobox", { name: "Address and search" }).first();
  await field.fill(`http://localhost:${srv.address().port}/`); await page.waitForTimeout(400); await field.press("Enter");
  await frame.locator("canvas.eng-canvas:visible").first().waitFor({ timeout: 20000 });

  const wrapped = async (where, shot) => {
    // The rows past the first few come with the "More…" row.
    const rest = where.getByRole("menuitem", { name: /^More…$/ });
    if (await rest.count()) { await rest.first().click(); await page.waitForTimeout(300); }
    const heads = where.locator("[role=menu] button[aria-expanded]"), names = await heads.evaluateAll((b) => b.map((x) => x.textContent ?? ""));
    assert.ok(names.includes("For developers"), `the groups are there: ${names.join(", ")}`);
    const tall = [];
    for (const name of names) {
      const head = heads.filter({ hasText: name }).first();
      if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
      await page.waitForTimeout(300);
      // Two lines when the last line of the name starts well under the first.
      tall.push(...await where.locator("[role=menu] .mi").evaluateAll((rows) => rows.filter((r) => !r.querySelector(".mi-sub")).filter((r) => {
        const words = document.createRange(); words.selectNodeContents(r);
        const tops = [...words.getClientRects()].filter((c) => c.width > 1).map((c) => c.top);
        return Math.max(...tops) - Math.min(...tops) > 10;
      }).map((r) => r.textContent)));
      if (name === "For developers") await snap(page, shot);
    }
    return [...new Set(tall)];
  };
  await check("in the top band every row's name is on one line", async () => {
    await page.getByRole("button", { name: "More", exact: true }).first().click(); await page.waitForTimeout(400);
    assert.deepEqual(await wrapped(page, "menu-lines-band"), []);
    await page.keyboard.press("Escape");
  });
  await check("in the Browser's own bar, in a narrow window, too", async () => {
    await page.setViewportSize({ width: 520, height: 960 }); await page.waitForTimeout(800);
    await frame.getByRole("button", { name: "More", exact: true }).first().click(); await page.waitForTimeout(400);
    assert.deepEqual(await wrapped(frame, "menu-lines-bar"), []);
  });
} finally { await t.close(); srv.close(); }
done(t.errors);
