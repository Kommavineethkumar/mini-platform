// End-to-end check of Files' lab "Clear out copies" (`labsCopies`) against the real Mini host: real worker, real folder on disk.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files";
try {
  assert.ok(t.host.install, "labs-copies.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const ws = t.host.workspace;
  const put = (p, body) => { mkdirSync(join(ws, p, ".."), { recursive: true }); writeFileSync(join(ws, p), body); };
  const bytes = (kb, seed) => { const b = Buffer.alloc(kb * 1024); for (let i = 0; i < b.length; i++) b[i] = (i * seed + (i >> 8)) & 255; return b; };
  const has = (p) => existsSync(join(ws, p));
  const fill = () => {
    put("Suppliers/Price list 2026.pdf", bytes(740, 29));
    put("Suppliers/Old/Price list 2026 (copy).pdf", bytes(740, 29));
    put("Menus/Summer menu.pdf", bytes(410, 31));
    put("Menus/Print/Summer menu copy.pdf", bytes(410, 31));
    put("Spring fair/Plan.md", "# Spring fair\n\nWe print [this menu](../Menus/Print/Summer%20menu%20copy.pdf).\n");
  };
  fill();
  const open = async (opts = {}) => {
    const v = await t.open(APP, { w: 1100, h: 760, settings: { labsCopies: true }, ...opts });
    await v.frame.waitForSelector(".file-row", { timeout: 20000 });
    return v;
  };
  const sheet = (f) => f.getByRole("dialog", { name: "Copies in Workspace" });
  const find = async (f) => { await f.getByRole("button", { name: "More", exact: true }).click(); await f.getByRole("menuitem", { name: "Find copies…" }).click(); await sheet(f).getByRole("region", { name: "Exactly the same" }).waitFor(); };

  await check("switch off: the More menu is as before", async () => {
    const { page, frame } = await open({ settings: {} });
    await frame.getByRole("button", { name: "More", exact: true }).click();
    await frame.getByRole("menuitem", { name: "Open Trash" }).waitFor();
    assert.equal(await frame.getByRole("menuitem", { name: "Find copies…" }).count(), 0);
    await page.close();
  });
  await check("keeps the linked copy, clears the rest, and Undo puts them back on disk", async () => {
    const { page, frame } = await open();
    await find(frame);
    await sheet(frame).getByText("Linked from Plan.md").waitFor();
    await snap(page, "copies-light-wide");
    await sheet(frame).getByRole("button", { name: "Move 2 copies to Trash" }).click();
    await frame.getByText("Moved 2 items to Trash.").first().waitFor();
    assert.deepEqual([has("Menus/Summer menu.pdf"), has("Menus/Print/Summer menu copy.pdf"), has("Suppliers/Old/Price list 2026 (copy).pdf")], [false, true, false]);
    await frame.getByRole("button", { name: "Undo" }).click();
    await frame.getByText("Put back 2 items.").first().waitFor();
    assert.ok(has("Menus/Summer menu.pdf") && has("Suppliers/Old/Price list 2026 (copy).pdf"));
    await page.close();
  });
  await check("a set whose kept file is gone by then is left alone", async () => {
    const { page, frame } = await open();
    await find(frame);
    unlinkSync(join(ws, "Suppliers/Price list 2026.pdf"));
    await sheet(frame).getByRole("button", { name: "Move 2 copies to Trash" }).click();
    await frame.getByText("Moved 1 of 2 items to Trash.").first().waitFor();
    assert.ok(has("Suppliers/Old/Price list 2026 (copy).pdf"));
    await page.close();
    fill();
  });
  for (const [theme, w, h] of [["dark", 1100, 760], ["light", 420, 720]]) await check(`looks right: ${theme}, ${w} px`, async () => {
    const v = await open({ theme, w, h });
    await find(v.frame);
    await snap(v.page, `copies-${theme}-${w > 600 ? "wide" : "narrow"}`);
    await v.page.close();
  });
} finally { await t.close(); }
done(t.errors);
