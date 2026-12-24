// End-to-end check of Files' lab "Photos of papers to a PDF" (`labsPapers`) against the real Mini host: a real folder, real pixels,
// a real PDF on disk. `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS. The photos are drawn by the page itself.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files", ROW = "Make a PDF from photos…";
try {
  assert.ok(t.host.install, "labs-papers.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const folder = join(t.host.workspace, "14 Harbour Row");
  mkdirSync(folder, { recursive: true });
  const open = async (opts = {}) => {
    const v = await t.open(APP, { w: 1100, h: 780, settings: { labsPapers: true }, ...opts });
    await v.frame.getByText("14 Harbour Row").first().dblclick();
    return v;
  };
  /** A white sheet with lines of print, leaning on a brown table, as a JPEG. */
  const draw = (page, turn) => page.evaluate((lean) => {
    const c = document.createElement("canvas"); c.width = 900; c.height = 1200;
    const g = c.getContext("2d"); g.fillStyle = "#7c5030"; g.fillRect(0, 0, 900, 1200);
    g.translate(450, 600); g.rotate(lean); g.fillStyle = "#eceae4"; g.fillRect(-300, -424, 600, 848); g.fillStyle = "#222";
    for (let y = -350; y < 250; y += 26) for (let x = -240; x < 230; x += 60) g.fillRect(x, y, 48, 9);
    return c.toDataURL("image/jpeg", 0.9).split(",")[1];
  }, turn);
  {
    const v = await t.open(APP, {});
    for (const [name, lean] of [["IMG_2041.jpg", 0.06], ["IMG_2042.jpg", -0.09]]) writeFileSync(join(folder, name), Buffer.from(await draw(v.page, lean), "base64"));
    await v.page.close();
  }

  await check("switch off: the folder's menu is as before", async () => {
    const { page, frame } = await open({ settings: {} });
    await frame.getByRole("button", { name: "More", exact: true }).click();
    await frame.getByRole("menuitem", { name: "Open Trash" }).waitFor();
    assert.equal(await frame.getByRole("menuitem", { name: ROW }).count(), 0);
    await page.close();
  });
  await check("finds both papers, makes one PDF beside them, and Undo takes it back", async () => {
    const { page, frame } = await open();
    await frame.getByRole("button", { name: "More", exact: true }).click();
    await frame.getByRole("menuitem", { name: ROW }).click();
    await frame.getByRole("button", { name: "Make PDF, 2 pages" }).waitFor({ timeout: 20000 });
    assert.equal(await frame.getByText("Whole photo").count(), 0);
    await snap(page, "papers-light-wide");
    await frame.getByRole("button", { name: "Make PDF, 2 pages" }).click();
    await frame.getByText("Your PDF is ready").waitFor({ timeout: 30000 });
    const pdf = readFileSync(join(folder, "14 Harbour Row.pdf")).toString("latin1");
    assert.match(pdf, /^%PDF-1\.4/); assert.match(pdf, /\/Count 2 /);
    await frame.getByRole("button", { name: "Undo" }).click();
    await frame.getByText("Your PDF is ready").waitFor({ state: "detached" });
    await page.waitForTimeout(500);
    assert.deepEqual(readdirSync(folder).sort(), ["IMG_2041.jpg", "IMG_2042.jpg"]);
    await page.close();
  });
  for (const [theme, w, h] of [["dark", 1100, 780], ["light", 380, 740]]) await check(`looks right: ${theme}, ${w} px`, async () => {
    const { page, frame } = await open({ theme, w, h });
    await frame.getByRole("button", { name: "More", exact: true }).click();
    await frame.getByRole("menuitem", { name: ROW }).click();
    await frame.getByRole("button", { name: "Make PDF, 2 pages" }).waitFor({ timeout: 20000 });
    await frame.getByRole("button", { name: /^Page 1 of 2/ }).click();
    await frame.getByRole("button", { name: /^Top left corner/ }).waitFor();
    await snap(page, `papers-corners-${theme}-${w > 600 ? "wide" : "narrow"}`);
    await page.close();
  });
} finally { await t.close(); }
done(t.errors);
