// End-to-end check of Files' lab "Make a PDF smaller" (`labsSmallPdf`) against the real Mini host: a real heavy PDF in a real
// folder, made lighter in the app's worker, a real copy on disk. `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files", ROW = "Make it smaller…", W = 1240, H = 1754;
/** A scanned page with nothing packed: grey paper with a little grain and lines of ink. */
function scan() {
  const dots = Buffer.alloc(W * H * 3);
  let seed = 7;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const ink = y % 44 < 16 && x > 120 && x < W - 120 && y > 120 && y < H - 120 && ((x >> 3) * 2654435761 + (y / 44 | 0) * 97) % 7 < 3;
    dots.fill((ink ? 40 : 236) + (seed >> 16) % 9, (y * W + x) * 3, (y * W + x) * 3 + 3);
  }
  return dots;
}
function pdf() {
  const dots = scan(), draw = "q 595 0 0 842 0 0 cm /P Do Q BT /F 9 Tf 40 20 Td (Signed by both) Tj ET";
  return Buffer.concat([
    Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Count 1 /Kids [3 0 R] >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /XObject << /P 5 0 R >> /Font << /F << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >>\nendobj\n4 0 obj\n<< /Length ${draw.length} >>\nstream\n${draw}\nendstream\nendobj\n5 0 obj\n<< /Type /XObject /Subtype /Image /Width ${W} /Height ${H} /BitsPerComponent 8 /ColorSpace /DeviceRGB /Length ${dots.length} >>\nstream\n`),
    dots, Buffer.from("\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>"),
  ]);
}
try {
  assert.ok(t.host.install, "labs-smallpdf.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const folder = join(t.host.workspace, "Flat application");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "Lease.pdf"), pdf());
  const open = async (opts = {}) => {
    const v = await t.open(APP, { w: 1100, h: 820, settings: { labsSmallPdf: true }, ...opts });
    await v.frame.getByText("Flat application").first().dblclick();
    await v.frame.getByRole("option", { name: "Lease.pdf" }).click({ button: "right" });
    return v;
  };

  await check("switch off: the menu is as before", async () => {
    const { page, frame } = await open({ settings: {} });
    await frame.getByRole("menuitem").first().waitFor();
    assert.equal(await frame.getByRole("menuitem", { name: ROW }).count(), 0);
    await page.close();
  });
  await check("a heavy scan gets a light copy beside it, and Undo takes it back", async () => {
    const { page, frame } = await open();
    await frame.getByRole("menuitem", { name: ROW }).click();
    const save = frame.getByRole("button", { name: "Save a smaller copy" });
    await frame.getByRole("button", { name: /^Compare before and after/ }).waitFor({ timeout: 30000 });
    await snap(page, "smallpdf-light-wide");
    await save.click();
    await frame.getByRole("button", { name: "Undo" }).waitFor({ timeout: 30000 });
    const copy = join(folder, "Lease (smaller).pdf");
    assert.match(readFileSync(copy).toString("latin1"), /^%PDF-1\.\d/);
    assert.ok(statSync(copy).size < statSync(join(folder, "Lease.pdf")).size / 10);
    await frame.getByRole("button", { name: "Undo" }).click();
    await page.waitForTimeout(800);
    assert.deepEqual(readdirSync(folder), ["Lease.pdf"]);
    await page.close();
  });
  for (const [theme, w, h] of [["dark", 1100, 820], ["light", 380, 740]]) await check(`looks right: ${theme}, ${w} px`, async () => {
    const { page, frame } = await open({ theme, w, h });
    await frame.getByRole("menuitem", { name: ROW }).click();
    await frame.getByRole("button", { name: /^Compare before and after/ }).click({ timeout: 30000 });
    await page.waitForTimeout(1500);
    await snap(page, `smallpdf-${theme}-${w > 600 ? "wide" : "narrow"}`);
    await page.close();
  });
} finally { await t.close(); }
done(t.errors);
