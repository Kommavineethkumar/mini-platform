// End-to-end check of Files' lab "Go through photos" (`labsPhotos`) against the real Mini host: a real folder, real pixels, real copies.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS. The photos are drawn by the page itself.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files", ROW = "Look through photos", DIR = "Lisbon in May";
try {
  assert.ok(t.host.install, "labs-photos.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const folder = join(t.host.workspace, DIR);
  mkdirSync(folder, { recursive: true });
  const open = async (opts = {}) => {
    const v = await t.open(APP, { w: 1180, h: 800, settings: { labsPhotos: true }, ...opts });
    await v.frame.getByText(DIR).first().dblclick();
    return v;
  };
  /** A sun over a hill, `hue` telling one scene from another, as a JPEG of a phone's shape. */
  const draw = (page, hue, shift) => page.evaluate(([h, dx]) => {
    const c = document.createElement("canvas"); c.width = 1600; c.height = 1200;
    const g = c.getContext("2d"); g.fillStyle = `hsl(${h} 60% 75%)`; g.fillRect(0, 0, 1600, 1200);
    g.fillStyle = `hsl(${h + 40} 45% 35%)`; g.beginPath(); g.ellipse(500 + (h * 7) % 700 + dx, 1250, 800, 520, 0, 0, 7); g.fill();
    g.fillStyle = "white"; g.beginPath(); g.arc(1200 - (h * 3) % 900 + dx, 260, 110, 0, 7); g.fill();
    return c.toDataURL("image/jpeg", 0.9).split(",")[1];
  }, [hue, shift]);
  {
    const v = await t.open(APP, {});
    const shots = [...Array.from({ length: 10 }, (_, i) => [`PXL_202605${i < 5 ? "01" : "02"}_1${i % 5}1500.jpg`, i * 36, 0]), ...[0, 6, 12].map((dx, i) => [`PXL_20260502_18300${i}.jpg`, 130, dx])];
    for (const [name, hue, dx] of shots) writeFileSync(join(folder, name), Buffer.from(await draw(v.page, hue, dx), "base64"));
    await v.page.close();
  }
  await check("switch off: neither the row nor the line", async () => {
    const { page, frame } = await open({ settings: {} });
    await frame.getByRole("button", { name: "More", exact: true }).click();
    await frame.getByRole("menuitem", { name: "Open Trash" }).waitFor();
    assert.equal(await frame.getByText(ROW).count(), 0);
    await page.close();
  });
  await check("one key each, a stack compared, copies made, one Undo", async () => {
    const { page, frame } = await open();
    await frame.getByRole("button", { name: ROW }).click();
    await frame.getByRole("button", { name: /^3 photos of the same moment/ }).waitFor({ timeout: 20000 });
    await snap(page, "photos-rows");
    await frame.getByRole("button", { name: "Choose the good ones" }).click();
    for (let i = 0; i < 10; i++) { await page.keyboard.press(i % 3 ? "l" : "k"); await page.waitForTimeout(120); }
    await frame.getByText("3 of the same moment").waitFor();
    await page.keyboard.press("2");
    await snap(page, "photos-stack");
    await page.keyboard.press("k");
    await frame.getByText("You have been through all 13 photos").waitFor();
    assert.equal(existsSync(join(folder, "Kept photos")), false);
    await snap(page, "photos-finish");
    await frame.getByRole("button", { name: "Copy 5 photos" }).click();
    await frame.locator(".pick-grow", { hasText: "Copied 5 photos to “Kept photos”." }).waitFor();
    assert.equal(readdirSync(join(folder, "Kept photos")).length, 5);
    await frame.getByRole("button", { name: "Undo" }).click();
    await frame.locator(".pick-grow", { hasText: "Moved the 5 copies to Trash" }).waitFor();
    assert.equal(existsSync(join(folder, "Kept photos")), false);
    assert.equal(readdirSync(folder).length, 13);
    await page.close();
  });
  for (const [theme, w, h] of [["dark", 1180, 800], ["light", 380, 740]]) await check(`looks right: ${theme}, ${w} px`, async () => {
    const { page, frame } = await open({ theme, w, h });
    await frame.getByRole("button", { name: ROW }).click();
    await frame.getByRole("button", { name: /^3 photos of the same moment/ }).waitFor({ timeout: 20000 });
    await page.waitForTimeout(800);
    await snap(page, `photos-${theme}-${w}`);
    await page.close();
  });
} finally {
  await t.close();
}
done(t.errors);
