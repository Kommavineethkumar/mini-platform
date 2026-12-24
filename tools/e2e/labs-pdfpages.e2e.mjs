// End-to-end check of Files' lab "Arrange PDF pages" (`labsPdfPages`) against the real Mini host: real PDFs in a real folder,
// drawn by pdf.js in its worker, a real new PDF on disk. `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files", ROW = "Arrange pages…";
/** A PDF with a line of words on each page. No table: Files finds the pages by looking through it. */
const book = (...pages) => `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Count ${pages.length} /MediaBox [0 0 420 595] /Resources << /Font << /F << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> /Kids [${pages.map((_, i) => `${3 + i * 2} 0 R`).join(" ")}] >>\nendobj\n${pages.map((words, i) => { const draw = words ? `BT /F 22 Tf 40 520 Td (${words}) Tj ET` : ""; return `${3 + i * 2} 0 obj\n<< /Type /Page /Parent 2 0 R /Contents ${4 + i * 2} 0 R >>\nendobj\n${4 + i * 2} 0 obj\n<< /Length ${draw.length} >>\nstream\n${draw}\nendstream\nendobj\n`; }).join("")}trailer\n<< /Root 1 0 R >>`;
try {
  assert.ok(t.host.install, "labs-pdfpages.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const folder = join(t.host.workspace, "Flat application");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "Lease.pdf"), book("Lease agreement", "", "Signed by both"));
  writeFileSync(join(folder, "Statement.pdf"), book("October", "November"));
  const open = async (opts = {}) => {
    const v = await t.open(APP, { w: 1100, h: 780, settings: { labsPdfPages: true, labsPick: true }, ...opts });
    await v.frame.getByText("Flat application").first().dblclick();
    return v;
  };

  await check("switch off: a PDF is shown as before", async () => {
    const { page, frame } = await open({ settings: {} });
    await frame.getByRole("option", { name: "Lease.pdf" }).click();
    await frame.getByRole("button", { name: "Open in Reader" }).waitFor();
    assert.equal(await frame.getByRole("button", { name: ROW }).count(), 0);
    await page.close();
  });
  await check("two PDFs become one, without the empty page, and Undo takes it back", async () => {
    const { page, frame } = await open();
    for (const name of ["Lease.pdf", "Statement.pdf"]) await frame.getByRole("option", { name }).click({ modifiers: ["ControlOrMeta"] });
    await frame.getByRole("button", { name: "More for picked items" }).click();
    await frame.getByRole("menuitem", { name: "Put into one PDF…" }).click();
    await frame.getByText("Page 2 is empty.").waitFor({ timeout: 20000 });
    await snap(page, "pdfpages-light-wide");
    await frame.getByRole("button", { name: "Leave it out" }).click();
    await frame.getByRole("button", { name: "Save as one PDF, 4 pages" }).click();
    await frame.getByText("Your PDF is ready").waitFor({ timeout: 20000 });
    const pdf = readFileSync(join(folder, "Flat application.pdf")).toString("latin1");
    assert.match(pdf, /^%PDF-1\.7/); assert.match(pdf, /\/Count 4\b/); assert.match(pdf, /\(Signed by both\)/);
    await frame.getByRole("button", { name: "Undo" }).click();
    await frame.getByText("Your PDF is ready").waitFor({ state: "detached" });
    await page.waitForTimeout(500);
    assert.deepEqual(readdirSync(folder).sort(), ["Lease.pdf", "Statement.pdf"]);
    await page.close();
  });
  for (const [theme, w, h] of [["dark", 1100, 780], ["light", 380, 740]]) await check(`looks right: ${theme}, ${w} px`, async () => {
    const { page, frame } = await open({ theme, w, h });
    await frame.getByRole("option", { name: "Lease.pdf" }).click();
    await frame.getByRole("button", { name: ROW }).click();
    await frame.getByRole("button", { name: "Page 3 of 3" }).click();
    await frame.getByRole("button", { name: "Keep only this" }).waitFor();
    await snap(page, `pdfpages-${theme}-${w > 600 ? "wide" : "narrow"}`);
    await page.close();
  });
} finally { await t.close(); }
done(t.errors);
