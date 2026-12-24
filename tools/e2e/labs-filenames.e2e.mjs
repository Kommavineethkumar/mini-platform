// End-to-end check of Files' lab "Names from what is inside" (`labsNames`) against the real Mini host: real worker, real files.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files";
try {
  assert.ok(t.host.install, "labs-names.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const desk = join(t.host.workspace, "Shop papers");
  mkdirSync(desk, { recursive: true });
  const invoice = "ACME SUPPLIES LTD\n12 Harbour Road\n\nINVOICE\n\nInvoice number: AC-1042\nInvoice date: 14 March 2026\n";
  for (const [name, text] of Object.entries({
    "2026-01-09 harbour road rent.txt": "x", "2026-02-03 bay bakery statement.txt": "x", "scan0012.txt": invoice, "Untitled 3.md": "# Opening checklist\n",
    "document(4).csv": "Name,Mon\nSam,1\n", "Untitled 4.md": "# Oven notes for spring\n", "Handbook.md": "[Ovens](Untitled%204.md)",
  })) writeFileSync(join(desk, name), text);
  const before = readdirSync(desk).sort();
  const open = async (opts = {}) => {
    const v = await t.open(APP, { w: 1100, h: 760, settings: { labsNames: true }, ...opts });
    await v.frame.getByRole("option", { name: "Shop papers" }).click();
    await v.frame.locator(".file-row", { hasText: "scan0012.txt" }).waitFor({ timeout: 20000 });
    return v;
  };
  const suggest = async (f) => { await f.getByRole("button", { name: "More", exact: true }).click(); await f.getByRole("menuitem", { name: "Suggest better names…" }).click(); const s = f.getByRole("dialog", { name: "Suggest better names" }); await s.getByLabel("New name for scan0012.txt").waitFor(); return s; };
  const line = (f) => f.locator('[data-mini-region="file-column/job-result"]');

  await check("switch off: nothing in the menu", async () => {
    const { page, frame } = await open({ settings: {} });
    await frame.getByRole("button", { name: "More", exact: true }).click();
    await frame.getByRole("menuitem", { name: "Open Trash" }).waitFor();
    assert.equal(await frame.getByRole("menuitem", { name: /better names/ }).count(), 0);
    await page.close();
  });

  await check("offers names in the folder's own style, renames for real, and one Undo puts the old ones back", async () => {
    const { page, frame } = await open();
    const sheet = await suggest(frame);
    assert.equal(await sheet.getByLabel("New name for scan0012.txt").inputValue(), "2026-03-14 acme supplies invoice");
    assert.equal(await sheet.getByRole("checkbox", { name: "Rename Untitled 4.md" }).isChecked(), false);
    await snap(page, "names-light-wide");
    await sheet.getByLabel("New name for Untitled 3.md").fill("opening and closing");
    await sheet.getByRole("button", { name: "Rename 2" }).click();
    await line(frame).getByText("Renamed 2 items.").waitFor({ timeout: 20000 });
    assert.equal(readFileSync(join(desk, "2026-03-14 acme supplies invoice.txt"), "utf8"), invoice);
    assert.ok(readdirSync(desk).includes("opening and closing.md"));
    await line(frame).getByRole("button", { name: "Undo" }).click();
    await line(frame).getByText("Put back 2 items.").waitFor({ timeout: 20000 });
    assert.deepEqual(readdirSync(desk).sort(), before);
    await page.close();
  });

  for (const [theme, w, h] of [["dark", 1100, 760], ["light", 360, 700], ["dark", 360, 700]]) {
    await check(`looks right: ${theme}, ${w} px`, async () => {
      const v = await open({ theme, w, h });
      await suggest(v.frame);
      await snap(v.page, `names-${theme}-${w > 600 ? "wide" : "narrow"}`);
      await v.page.close();
    });
  }
} finally { await t.close(); }
done(t.errors);
