// End-to-end check of Files' lab "Where the space goes" (`labsSpace`) against the real Mini host: real worker, real folder on disk.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files";
try {
  assert.ok(t.host.install, "labs-space.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const ws = t.host.workspace;
  const put = (p, body) => { mkdirSync(join(ws, p, ".."), { recursive: true }); writeFileSync(join(ws, p), body); };
  const bytes = (kb, seed) => { const b = Buffer.alloc(Math.round(kb * 1024)); for (let i = 0; i < b.length; i++) b[i] = (i * seed + (i >> 8)) & 255; return b; };
  put("Photos/Spring market/stall front.jpg", bytes(1840, 7));
  put("Photos/Spring market/tasting table.jpg", bytes(1510, 11));
  put("Photos/Shop window.jpg", bytes(920, 13));
  put("Photos/Team lunch.jpg", bytes(610, 17));
  put("Recordings/Interview, harbour cafe.m4a", bytes(3300, 19));
  put("Recordings/Interview, bakery.m4a", bytes(2100, 23));
  put("Suppliers/Price list 2026.pdf", bytes(740, 29));
  put("Suppliers/Old/Price list 2026 (copy).pdf", bytes(740, 29));
  put("Menus/Summer menu.pdf", bytes(410, 31));
  put("Menus/Print/Summer menu final.pdf", bytes(410, 31));
  put("Menus/Winter menu.pdf", bytes(380, 37));
  put("Orders.csv", `date,item,count\n${"2026-04-02,paper bags,200\n".repeat(3200)}`);
  put("Workshop agenda.md", "# Workshop agenda\n\n- 9:30 Welcome\n- 10:00 What we learned this spring\n");
  put(".env", "SECRET=1");
  put(".cache/page.bin", bytes(300, 3));
  mkdirSync(join(ws, "Shared"), { recursive: true });
  symlinkSync(ws, join(ws, "Shared", "back to the top"));

  const open = async (opts = {}) => {
    const v = await t.open(APP, { w: 1100, h: 760, settings: { labsSpace: true }, ...opts });
    await v.frame.waitForSelector(".file-row", { timeout: 20000 });
    return v;
  };
  const more = (f) => f.getByRole("button", { name: "More", exact: true });
  const space = async (f) => { await more(f).click(); await f.getByRole("menuitem", { name: "What takes up space" }).click(); await f.getByText("Biggest files").waitFor(); await f.getByText("Comparing files").waitFor({ state: "detached" }); };
  const sheet = (f) => f.getByRole("dialog", { name: "What takes up space" });
  /** The names once they are these: a row that leaves fades out first. */
  const namesAre = async (f, label, want) => { for (const end = Date.now() + 4000; ;) { const now = await names(f, label); if (now.length === want || Date.now() > end) { assert.equal(now.length, want, now.join(", ")); return; } await new Promise((r) => setTimeout(r, 50)); } };
  const names = (f, label) => sheet(f).getByRole("region", { name: label }).locator(".space-name").allInnerTexts();

  await check("switch off: the More menu is as before", async () => {
    const { page, frame } = await open({ settings: {} });
    await more(frame).click();
    await frame.getByRole("menuitem", { name: "Open Trash" }).waitFor();
    assert.equal(await frame.getByRole("menuitem", { name: "What takes up space" }).count(), 0);
    await page.close();
  });

  const { page, frame } = await open();
  await check("sums the folder, does not follow a link round in a circle, and says what it left out", async () => {
    await space(frame);
    assert.deepEqual((await names(frame, "What is in Workspace")).slice(0, 4), ["Recordings", "Photos", "Suppliers", "Menus"]);
    await sheet(frame).getByText("Not counted: 1 hidden item, 1 blocked item and 1 link.").waitFor();
    await sheet(frame).getByText("12.7 MB in 13 files", { exact: true }).waitFor();
    await snap(page, "space-top-light-wide");
  });
  await check("goes into a folder with the keyboard and back", async () => {
    await sheet(frame).getByRole("button", { name: /^Go into Photos/ }).focus();
    await page.keyboard.press("Enter");
    assert.deepEqual(await names(frame, "What is in Photos"), ["Spring market", "Shop window.jpg", "Team lunch.jpg"]);
    await sheet(frame).getByRole("button", { name: /^Go into Spring market/ }).click();
    await snap(page, "space-inside-light-wide");
    await sheet(frame).getByRole("navigation", { name: "Path" }).getByRole("button", { name: "Workspace", exact: true }).click();
  });
  await check("finds the same picture or PDF kept twice; Trash and Undo work on disk", async () => {
    const same = sheet(frame).getByRole("region", { name: "The same file more than once" });
    assert.deepEqual(await names(frame, "The same file more than once"), ["Suppliers/Old/Price list 2026 (copy).pdf", "Suppliers/Price list 2026.pdf", "Menus/Print/Summer menu final.pdf", "Menus/Summer menu.pdf"]);
    await same.scrollIntoViewIfNeeded();
    await same.getByRole("button", { name: "More for Price list 2026 (copy).pdf" }).click();
    await frame.getByRole("menuitem", { name: "Move to Trash" }).waitFor();
    await snap(page, "space-same-light-wide");
    await frame.getByRole("menuitem", { name: "Move to Trash" }).click();
    await sheet(frame).getByRole("button", { name: "Undo" }).waitFor();
    assert.ok(!existsSync(join(ws, "Suppliers/Old/Price list 2026 (copy).pdf")));
    await namesAre(frame, "The same file more than once", 2);
    await snap(page, "space-undo-light-wide");
    await sheet(frame).getByRole("button", { name: "Undo" }).click();
    await sheet(frame).getByRole("button", { name: "Undo" }).waitFor({ state: "detached" });
    assert.ok(readFileSync(join(ws, "Suppliers/Old/Price list 2026 (copy).pdf")).equals(bytes(740, 29)));
    await namesAre(frame, "The same file more than once", 4);
  });
  await check("opens a file in its folder", async () => {
    await sheet(frame).getByRole("region", { name: "Biggest files" }).getByRole("button", { name: "Interview, harbour cafe.m4a", exact: false }).first().click();
    await sheet(frame).waitFor({ state: "detached" });
    await frame.locator(".preview-title h2", { hasText: "Interview, harbour cafe.m4a" }).waitFor();
    assert.deepEqual((await frame.locator(".file-list .file-name").allTextContents()).sort(), ["Interview, bakery.m4a", "Interview, harbour cafe.m4a"]);
    await page.close();
  });

  for (const [theme, w, h] of [["dark", 1100, 760], ["light", 420, 720], ["dark", 420, 720]]) {
    await check(`looks right: ${theme}, ${w} px`, async () => {
      const v = await open({ theme, w, h });
      await space(v.frame);
      await snap(v.page, `space-top-${theme}-${w > 600 ? "wide" : "narrow"}`);
      await sheet(v.frame).locator(".space-same").last().scrollIntoViewIfNeeded();
      await snap(v.page, `space-lower-${theme}-${w > 600 ? "wide" : "narrow"}`);
      await v.page.close();
    });
  }

  await check("a big folder: many files are counted in a few seconds", async () => {
    for (let d = 0; d < 60; d++) for (let i = 0; i < 50; i++) put(`Big/part ${d}/sheet ${i}.csv`, `n,${d},${i}\n`);
    const v = await open();
    const began = Date.now();
    await space(v.frame);
    console.log(`       3,000 more files in ${Date.now() - began} ms`);
    await sheet(v.frame).getByText("12.8 MB in 3,013 files", { exact: true }).waitFor();
    await v.page.close();
  });
} finally { await t.close(); }
done(t.errors);
