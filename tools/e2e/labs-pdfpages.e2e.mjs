// End-to-end check of Files' lab "Join and split PDFs" (`labsPdfPages`) against the real Mini host: real worker, real PDFs on disk,
// opened, arranged and written by a real browser, then read back with pdf-lib. `--binary <mini>` or MINI_E2E_BINARY; pictures go
// to MINI_SHOTS.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const { PDFDocument, StandardFonts, rgb, PDFName, PDFString, PDFRawStream, decodePDFRawStream } = createRequire(new URL("../../apps/files/package.json", import.meta.url))("pdf-lib");
const t = await setup();
const APP = "dev.mini.files";
const INK = rgb(.12, .16, .2), QUIET = rgb(.42, .46, .5), SEA = rgb(.11, .36, .42);

const TEXTS = {
  "The rooms": "The tenant rents the ground floor studio at 14 Quay Street, with the yard behind it, from 1 March for two years. The store room on the first floor is not part of it.",
  "Rent and costs": "The rent is 1,150 a month, paid on the first working day. Water is included. Heating and electricity are not, and are read from the meters twice a year.",
  Repairs: "The landlord repairs the roof, the outer walls and the boiler. The tenant keeps the inside in the state it was handed over, apart from ordinary wear.",
  "Keys and access": "Four keys are handed over with the rooms. The landlord comes in only after asking, with a day of notice, or at once when there is water where it should not be.",
  "Noise and hours": "Machines run from eight to seven on working days. The yard is quiet after ten in the evening, on market days too.",
  Insurance: "The landlord insures the building. The tenant insures what is in it, and tells the landlord which company within a month.",
  Notice: "Either side may end the lease with three months of notice, in writing, to the end of a month.",
};
async function lease(pages) {
  const doc = await PDFDocument.create(), serif = await doc.embedFont(StandardFonts.TimesRoman), bold = await doc.embedFont(StandardFonts.TimesRomanBold), sans = await doc.embedFont(StandardFonts.Helvetica);
  const parts = Object.entries(TEXTS);
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([595.28, 841.89]);
    let y = 760;
    if (i === 0) {
      page.drawRectangle({ x: 0, y: 700, width: 595.28, height: 142, color: SEA });
      page.drawText("Studio lease", { x: 64, y: 752, size: 34, font: bold, color: rgb(1, 1, 1) });
      page.drawText("14 Quay Street, ground floor", { x: 64, y: 724, size: 13, font: sans, color: rgb(.85, .93, .94) });
      y = 640;
    }
    for (let k = 0; k < (i === 0 ? 2 : 1 + (i % 3)); k++) {
      const [title, body] = parts[(i * 2 + k) % parts.length];
      page.drawText(`${i + 1}.${k + 1}  ${title}`, { x: 64, y, size: 17, font: bold, color: SEA });
      page.drawText(`${body} ${body}`, { x: 64, y: y - 26, size: 11.5, lineHeight: 17, maxWidth: 467, font: serif, color: INK });
      y -= 190;
    }
    if (i % 4 === 1) for (let r = 0; r < 5; r++) {
      const row = [["Cost", "A month", "Who pays"], ["Rent", "1,150", "Tenant"], ["Water", "included", "Landlord"], ["Heating", "about 90", "Tenant"], ["Rubbish", "14", "Tenant"]][r];
      page.drawRectangle({ x: 64, y: 180 - r * 24, width: 467, height: 24, borderColor: QUIET, borderWidth: .6, ...(r ? {} : { color: rgb(.89, .93, .94) }) });
      for (const [c, words] of row.entries()) page.drawText(words, { x: 74 + c * 156, y: 188 - r * 24, size: 11, font: sans, color: INK });
    }
    page.drawText(`Studio lease, page ${i + 1} of ${pages}`, { x: 64, y: 40, size: 9, font: sans, color: QUIET });
  }
  const [first, last] = [doc.getPage(0), doc.getPage(pages - 1)];
  first.node.set(PDFName.of("Annots"), doc.context.obj([
    { Type: "Annot", Subtype: "Link", Rect: [64, 100, 300, 120], Border: [0, 0, 0], Dest: [last.ref, "Fit"] },
    { Type: "Annot", Subtype: "Link", Rect: [64, 60, 300, 80], Border: [0, 0, 0], A: { S: "URI", URI: PDFString.of("https://example.com/rules") } },
  ]));
  return Buffer.from(await doc.save());
}
async function form() {
  const doc = await PDFDocument.create(), sans = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold), page = doc.addPage([595.28, 841.89]);
  page.drawText("House rules", { x: 64, y: 750, size: 24, font: bold, color: INK });
  page.drawText("Read and kept by", { x: 64, y: 690, size: 12, font: sans, color: INK });
  const field = doc.getForm().createTextField("name");
  field.setText("Juno Okafor");
  field.addToPage(page, { x: 180, y: 680, width: 240, height: 26, borderColor: QUIET, borderWidth: 1 });
  return Buffer.from(await doc.save());
}
async function plan() {
  const doc = await PDFDocument.create(), sans = await doc.embedFont(StandardFonts.HelveticaBold), page = doc.addPage([841.89, 595.28]);
  page.drawRectangle({ x: 90, y: 90, width: 460, height: 400, borderColor: INK, borderWidth: 6 });
  page.drawRectangle({ x: 580, y: 90, width: 170, height: 400, color: rgb(.84, .92, .87), borderColor: INK, borderWidth: 2 });
  page.drawLine({ start: { x: 320, y: 90 }, end: { x: 320, y: 300 }, thickness: 4, color: INK });
  for (const [words, x, y] of [["Studio, 42 m\u00b2", 230, 390], ["Store", 180, 190], ["Kitchen", 400, 190], ["Yard", 640, 290]]) page.drawText(words, { x, y, size: 20, font: sans, color: INK });
  return Buffer.from(await doc.save());
}
/** A paper photographed by a scanner, as a JPEG. `side`: it lay on its side. */
const painter = await t.browser.newPage();
const paper = async (title, lines, side = false) => Buffer.from(await painter.evaluate(async ({ title, lines, side }) => {
  const c = document.createElement("canvas"), W = 1240, H = 1754; c.width = side ? H : W; c.height = side ? W : H;
  const x = c.getContext("2d");
  if (side) { x.translate(0, W); x.rotate(-Math.PI / 2); }
  x.fillStyle = "#e6e2da"; x.fillRect(0, 0, W, H); x.translate(20, 14); x.rotate(.012); x.fillStyle = "#faf8f2"; x.fillRect(0, 0, W - 44, H - 40);
  x.fillStyle = "#23303a"; x.font = "600 72px Georgia, serif"; x.fillText(title, 110, 200);
  x.font = "36px Georgia, serif"; lines.forEach((words, i) => { x.fillText(words, 110, 330 + i * 74); x.fillStyle = "#cfcabd"; x.fillRect(110, 350 + i * 74, 960, 2); x.fillStyle = "#23303a"; });
  x.strokeStyle = "#1c5b8a"; x.lineWidth = 7; x.beginPath(); x.moveTo(700, 1450); x.bezierCurveTo(760, 1330, 800, 1560, 850, 1420); x.bezierCurveTo(900, 1360, 930, 1500, 1040, 1410); x.stroke();
  const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", .86)), bytes = new Uint8Array(await blob.arrayBuffer());
  let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s);
}, { title, lines, side }), "base64");
const METER = ["Taken on 28 February", "Water  00412", "Electricity  18 226", "Heating  7 014"], ROOMS = ["Studio: one mark by the door", "Yard: the gate sticks", "Sink: fine", "Keys handed over: 4"];
async function scan(jpegs) {
  const doc = await PDFDocument.create();
  for (const jpeg of jpegs) { const image = await doc.embedJpg(jpeg), page = doc.addPage([image.width * .48, image.height * .48]); page.drawImage(image, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() }); }
  return Buffer.from(await doc.save());
}

/** What a PDF on disk holds: for each page its turn and its words. */
async function read(path) {
  const doc = await PDFDocument.load(readFileSync(path)), text = (page) => {
    const held = page.node.get(PDFName.of("Contents")), got = doc.context.lookup(held), all = got instanceof PDFRawStream ? [got] : got?.asArray?.().map((ref) => doc.context.lookup(ref)) ?? [];
    const raw = all.map((stream) => Buffer.from(decodePDFRawStream(stream).decode()).toString("latin1")).join("\n");
    return [...raw.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)].map(([, hex]) => Buffer.from(hex, "hex").toString("latin1")).join(" ");
  };
  return { doc, pages: doc.getPages().map((page) => ({ turn: page.getRotation().angle, words: text(page), w: Math.round(page.getWidth()), h: Math.round(page.getHeight()), links: page.node.Annots()?.size() ?? 0 })) };
}
const footers = (all) => all.pages.map(({ words }) => Number(/page (\d+) of/.exec(words)?.[1] ?? 0));

try {
  assert.ok(t.host.install, "labs-pdfpages.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const ws = t.host.workspace;
  const put = (p, body) => { mkdirSync(join(ws, p, ".."), { recursive: true }); writeFileSync(join(ws, p), body); };
  const at = (p) => join(ws, p), making = () => readdirSync(ws).filter((name) => name.startsWith(".mini-making"));
  const leasePdf = await lease(12);
  put("Studio lease.pdf", leasePdf);
  put("Handover scan.pdf", await scan([await paper("Meter reading", METER), await paper("Room by room", ROOMS, true)]));
  put("Floor plan.pdf", await plan());
  put("House rules.pdf", await form());
  put("Receipt.jpg", await paper("Paint and brushes", ["White, 10 l  64.00", "Brushes  12.50", "Paid by card"]));
  put("Notes.md", "# Notes\n\nCall about the gate.\n");
  put("Letters/Welcome letter.pdf", await lease(1));
  put("Broken.pdf", "%PDF-1.4\nthis was cut off");
  put("Locked statement.pdf", Buffer.concat([Buffer.from("%PDF-1.6\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n3 0 obj\n<< /Filter /Standard /V 4 /R 4 /P -44 >>\nendobj\ntrailer\n<< /Root 1 0 R /Encrypt 3 0 R /Size 4 >>\nstartxref\n0\n%%EOF")]));
  if (process.env.MINI_PDFS) for (const name of readdirSync(process.env.MINI_PDFS)) if (name.endsWith(".pdf")) put(`More/${name}`, readFileSync(join(process.env.MINI_PDFS, name)));
  await painter.bringToFront();

  const open = async (opts = {}) => {
    const v = await t.open(APP, { w: 1100, h: 780, settings: { labsPdfPages: true, labsPick: true }, ...opts });
    await v.frame.waitForSelector(".file-row", { timeout: 20000 });
    return v;
  };
  const row = (f, name) => f.locator(".file-list .file-row", { has: f.locator(".file-name", { hasText: new RegExp(`^${name.replace(/[().]/g, "\\$&")}$`) }) });
  const dialog = (f, name = /Arrange pages|Join into one PDF/) => f.getByRole("dialog", { name });
  const tiles = (f) => f.locator(".pp-tile"), numbers = (f) => f.locator(".pp-under > strong").allInnerTexts();
  const pictured = (f, n) => f.waitForFunction((n) => document.querySelectorAll(".pp-turn > img").length >= n, n, { timeout: 30000 });
  const arrange = async (f, name) => {
    await row(f, name).click();
    await f.getByRole("button", { name: `More for ${name}` }).click();
    await f.getByRole("menuitem", { name: "Arrange pages…" }).click();
    await dialog(f).waitFor({ timeout: 20000 });
  };
  const save = async (f, label = "Save as a new PDF") => { await dialog(f).getByRole("button", { name: label, exact: true }).click(); };

  await check("switch off: nothing new in the menu", async () => {
    const { page, frame } = await open({ settings: {} });
    await row(frame, "Studio lease.pdf").click();
    await frame.getByRole("button", { name: "More for Studio lease.pdf" }).click();
    await frame.getByRole("menuitem", { name: "Rename file" }).waitFor();
    assert.equal(await frame.getByRole("menuitem", { name: "Arrange pages…" }).count(), 0);
    await page.close();
  });

  const { page, frame } = await open();
  await check("a PDF opens with its pages side by side, and the pages have the keyboard", async () => {
    const began = Date.now();
    await arrange(frame, "Studio lease.pdf");
    await tiles(frame).first().waitFor();
    console.log(`       open in ${Date.now() - began} ms`);
    assert.equal(await tiles(frame).count(), 12);
    await pictured(frame, 12);
    console.log(`       drawn in ${Date.now() - began} ms`);
    assert.ok(await frame.evaluate(() => document.activeElement.classList.contains("pp-list")));
    assert.match(await tiles(frame).nth(2).getAttribute("aria-label"), /^Page 3 of 12, “3\.1 Noise and hours/);
    assert.ok(await dialog(frame).getByRole("button", { name: "Save as a new PDF" }).isDisabled(), "nothing changed yet");
    await snap(page, "pdfpages-open-light-wide");
  });
  await check("press, Shift and Ctrl choose; turning and taking out show at once; Undo takes each back", async () => {
    await tiles(frame).nth(1).click();
    await tiles(frame).nth(3).click({ modifiers: ["Shift"] });
    await tiles(frame).nth(6).click({ modifiers: ["Control"] });
    await dialog(frame).getByText("4 chosen").waitFor();
    await dialog(frame).getByRole("button", { name: "Turn right" }).click();
    assert.match(await tiles(frame).nth(1).getAttribute("aria-label"), /turned right/);
    await page.keyboard.press("Control+z");
    assert.doesNotMatch(await tiles(frame).nth(1).getAttribute("aria-label"), /turned/);
    await tiles(frame).nth(4).click();
    await dialog(frame).getByRole("button", { name: "Take out" }).click();
    assert.deepEqual((await numbers(frame)).slice(3, 7), ["4", "Out", "5", "6"]);
    await tiles(frame).nth(0).click();
    await tiles(frame).nth(2).click({ modifiers: ["Shift"] });
    await page.waitForTimeout(350);
    await snap(page, "pdfpages-chosen-light-wide");
  });
  await check("dragging shows the gap and moves the chosen pages together; Escape lets go", async () => {
    const from = await tiles(frame).nth(1).boundingBox(), to = await tiles(frame).nth(9).boundingBox();
    const go = async () => { await page.mouse.move(from.x + 60, from.y + 60); await page.mouse.down(); await page.mouse.move(to.x + 20, to.y + 80, { steps: 8 }); };
    await go();
    await snap(page, "pdfpages-drag-light-wide");
    assert.ok(await frame.locator(".pp-line").isVisible());
    await page.keyboard.press("Escape"); await page.mouse.up();
    assert.equal(await dialog(frame).count(), 1);
    assert.match(await tiles(frame).nth(0).getAttribute("aria-label"), /1\.1 The rooms/);
    await go(); await page.mouse.up();
    assert.match(await tiles(frame).nth(6).getAttribute("aria-label"), /1\.1 The rooms|14 Quay/);
    await page.waitForTimeout(300);
    await snap(page, "pdfpages-moved-light-wide");
  });
  await check("it is saved beside the PDF, in that order, with its text; the PDF itself is untouched; Undo moves it to Trash", async () => {
    await save(frame);
    await dialog(frame).waitFor({ state: "detached", timeout: 20000 });
    const got = await read(at("Studio lease pages.pdf"));
    assert.deepEqual(footers(got), [4, 6, 7, 8, 9, 1, 2, 3, 10, 11, 12]);
    assert.ok(readFileSync(at("Studio lease.pdf")).equals(leasePdf));
    assert.deepEqual(making(), []);
    await page.getByText(/Saved Studio lease pages\.pdf, 11 pages/).waitFor();
    await snap(page, "pdfpages-saved-light-wide");
    await frame.locator(".file-list").focus();
    await page.waitForTimeout(400);
    await page.keyboard.press("Control+z");
    await row(frame, "Studio lease pages.pdf").waitFor({ state: "detached" });
    assert.equal(existsSync(at("Studio lease pages.pdf")), false);
  });
  await check("chosen pages go into a PDF of their own, and the sheet stays for the next part; a link to a page left behind is said", async () => {
    await arrange(frame, "Studio lease.pdf");
    await tiles(frame).nth(2).click(); await tiles(frame).nth(4).click({ modifiers: ["Shift"] });
    await dialog(frame).getByRole("button", { name: "Save chosen pages as…" }).click();
    assert.equal(await dialog(frame).getByLabel("Name for the 3 pages you chose").inputValue(), "Studio lease pages 3-5");
    await snap(page, "pdfpages-only-light-wide");
    await save(frame, "Save 3 pages");
    await dialog(frame).getByText("Saved Studio lease pages 3-5.pdf, 3 pages.").waitFor({ timeout: 20000 });
    assert.deepEqual(footers(await read(at("Studio lease pages 3-5.pdf"))), [3, 4, 5]);
    await snap(page, "pdfpages-part-light-wide");
    await dialog(frame).locator(".pp-notice").getByRole("button", { name: "Undo", exact: true }).click();
    await row(frame, "Studio lease pages 3-5.pdf").waitFor({ state: "detached" });
    await tiles(frame).nth(0).click();
    await dialog(frame).getByRole("button", { name: "Save this page as…" }).click();
    await save(frame, "Save this page");
    await dialog(frame).getByText("Saved Studio lease page 1.pdf, 1 page. 1 link to pages that are not in it was left out.").waitFor({ timeout: 20000 });
    const got = await read(at("Studio lease page 1.pdf"));
    assert.equal(got.pages[0].links, 1);
    await page.keyboard.press("Escape"); // lets go of the page
    await page.keyboard.press("Escape");
    await dialog(frame).waitFor({ state: "detached" });
  });
  await check("all by keyboard: arrows, Shift, Space, turn, move, take out", async () => {
    await arrange(frame, "Studio lease.pdf");
    await tiles(frame).first().waitFor();
    for (const key of ["End", "Shift+ArrowLeft", "Alt+ArrowLeft", "Home", "Space", "r", "ArrowRight"]) await page.keyboard.press(key);
    // 11 and 12 went one place back and stayed chosen, 1 joined them and all three turned.
    assert.deepEqual((await frame.locator(".pp-was").allInnerTexts()), ["was 11", "was 12", "was 10"]);
    await page.keyboard.press("Escape");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Delete");
    assert.equal((await numbers(frame))[2], "Out");
    await dialog(frame).getByLabel("Name of the new PDF").fill("Lease in my order");
    await page.keyboard.press("Enter");
    await dialog(frame).waitFor({ state: "detached", timeout: 20000 });
    const got = await read(at("Lease in my order.pdf"));
    assert.deepEqual(footers(got), [1, 2, 4, 5, 6, 7, 8, 9, 11, 12, 10]);
    assert.deepEqual(got.pages.map(({ turn }) => turn), [90, 0, 0, 0, 0, 0, 0, 0, 90, 90, 0]);
  });
  await check("a scan on its side stands up, saved without packing it again", async () => {
    await arrange(frame, "Handover scan.pdf");
    await pictured(frame, 2);
    await tiles(frame).nth(1).click();
    await dialog(frame).getByRole("button", { name: "Turn right" }).click();
    await page.waitForTimeout(300);
    await snap(page, "pdfpages-scan-light-wide");
    await save(frame);
    await dialog(frame).waitFor({ state: "detached", timeout: 20000 });
    const got = await read(at("Handover scan pages.pdf"));
    assert.deepEqual(got.pages.map(({ turn }) => turn), [0, 90]);
    assert.ok(readFileSync(at("Handover scan pages.pdf")).length < readFileSync(at("Handover scan.pdf")).length * 1.02);
  });
  await check("several picked files join: each has its mark and name, what can't go in is said, pages come in at a place", async () => {
    await row(frame, "Studio lease.pdf").click({ modifiers: ["Control"] });
    for (const name of ["Floor plan.pdf", "House rules.pdf", "Receipt.jpg", "Locked statement.pdf", "Broken.pdf", "Notes.md"]) await row(frame, name).click({ modifiers: ["Control"] });
    await snap(page, "pdfpages-picked-light-wide");
    await frame.getByRole("button", { name: "Join into one PDF…" }).click();
    await tiles(frame).first().waitFor({ timeout: 20000 });
    assert.equal(await tiles(frame).count(), 15);
    await dialog(frame).getByText(/2 files are not in here\. .*Locked statement\.pdf: It is protected with a password/).waitFor();
    await dialog(frame).getByText(/Notes\.md is not in here/).waitFor();
    await pictured(frame, 8);
    await snap(page, "pdfpages-join-light-wide");
    await dialog(frame).getByRole("button", { name: "Dismiss message" }).click();
    await dialog(frame).getByRole("button", { name: "Larger pages" }).click();
    await page.waitForTimeout(300);
    await snap(page, "pdfpages-large-light-wide");
    await dialog(frame).getByRole("button", { name: "Larger pages" }).click();
    await tiles(frame).nth(0).click();
    await dialog(frame).getByRole("button", { name: "Add pages…" }).click();
    const picker = frame.getByRole("dialog", { name: "Add pages" });
    await picker.getByRole("button", { name: "Letters" }).click();
    await picker.getByRole("button", { name: /Welcome letter\.pdf/ }).click();
    await snap(page, "pdfpages-add-light-wide");
    await picker.getByRole("button", { name: "Add pages", exact: true }).click();
    await picker.waitFor({ state: "detached" });
    await frame.waitForFunction(() => document.querySelectorAll(".pp-tile").length === 16);
    assert.match(await tiles(frame).nth(1).getAttribute("aria-label"), /^Page 2 of 16, Welcome letter\.pdf, p\. 1/);
    await dialog(frame).getByRole("button", { name: /^●|Broken|Floor plan\.pdf/ }).first().waitFor();
    await save(frame);
    await dialog(frame).waitFor({ state: "detached", timeout: 20000 });
    const name = readdirSync(ws).find((one) => / joined\.pdf$/.test(one)), got = await read(at(name));
    assert.equal(got.pages.length, 16);
    const field = got.doc.getForm().getTextField("name");
    assert.equal(field.getText(), "Juno Okafor", "the form can still be filled in");
  });
  await check("what can't be used says why; leaving with changes asks once", async () => {
    await frame.getByRole("listbox", { name: "Files and folders" }).focus();
    await page.keyboard.press("Escape");
    await arrange(frame, "Locked statement.pdf");
    await dialog(frame).getByText(/^It is protected with a password/).waitFor();
    await snap(page, "pdfpages-locked-light-wide");
    await dialog(frame).getByRole("button", { name: "Close" }).last().click();
    await arrange(frame, "Studio lease.pdf");
    await tiles(frame).first().waitFor();
    await page.keyboard.press("Delete");
    await page.keyboard.press("Escape");
    await dialog(frame).getByText(/^Leave without saving\?/).waitFor();
    await snap(page, "pdfpages-leave-light-wide");
    await page.keyboard.press("Escape");
    await dialog(frame).getByRole("button", { name: "Save as a new PDF" }).waitFor();
    await page.keyboard.press("Escape");
    await dialog(frame).getByRole("button", { name: "Leave without saving" }).click();
    await dialog(frame).waitFor({ state: "detached" });
    assert.equal(await frame.evaluate(() => document.activeElement?.getAttribute("aria-label")), "More for Studio lease.pdf");
    await page.close();
  });
  await check("500 pages and a PDF over 10 MB: only pages near the screen are drawn, and nothing half made is left", async () => {
    put("Long/Year of letters.pdf", await lease(500));
    const big = [];
    for (let i = 0; i < 28; i++) big.push(Buffer.concat([(await paper(`Sheet ${i + 1}`, ROOMS)), Buffer.alloc(700_000, 65 + i)]));
    put("Long/Scans.pdf", await scan(big));
    const v = await open({ params: { folder: "Long" } });
    let began = Date.now();
    await arrange(v.frame, "Year of letters.pdf");
    await tiles(v.frame).first().waitFor({ timeout: 30000 });
    console.log(`       500 pages open in ${Date.now() - began} ms`);
    await pictured(v.frame, 8);
    assert.ok(await v.frame.locator(".pp-turn > img").count() < 80);
    began = Date.now();
    await v.page.keyboard.press("End");
    await v.page.keyboard.press("Alt+ArrowUp");
    console.log(`       two keys in ${Date.now() - began} ms`);
    await v.frame.waitForFunction(() => document.querySelector(".pp-tile[data-cursor] img"), undefined, { timeout: 20000 });
    await snap(v.page, "pdfpages-500-light-wide");
    began = Date.now();
    await save(v.frame);
    await dialog(v.frame).waitFor({ state: "detached", timeout: 60000 });
    console.log(`       500 pages saved in ${Date.now() - began} ms`);
    assert.equal((await read(at("Long/Year of letters pages.pdf"))).pages.length, 500);
    began = Date.now();
    await arrange(v.frame, "Scans.pdf");
    await tiles(v.frame).first().waitFor({ timeout: 60000 });
    console.log(`       ${(readFileSync(at("Long/Scans.pdf")).length / 1048576).toFixed(0)} MB open in ${Date.now() - began} ms`);
    await v.page.keyboard.press("Delete");
    began = Date.now();
    await save(v.frame);
    await dialog(v.frame).waitFor({ state: "detached", timeout: 60000 });
    console.log(`       saved in ${Date.now() - began} ms`);
    const got = await read(at("Long/Scans pages.pdf"));
    assert.equal(got.pages.length, 27);
    assert.deepEqual(readdirSync(at("Long")).filter((name) => name.startsWith(".")), []);
    await v.page.close();
  });
  for (const [theme, w, h] of [["dark", 1100, 780], ["light", 380, 760], ["dark", 380, 760]]) await check(`looks right: ${theme}, ${w} px`, async () => {
    const v = await open({ theme, w, h }), size = `${theme}-${w}`;
    for (const name of ["Studio lease.pdf", "Handover scan.pdf", "Floor plan.pdf"]) await row(v.frame, name).click({ modifiers: ["Control"] });
    await v.frame.getByRole("button", { name: "Join into one PDF…" }).click();
    await tiles(v.frame).first().waitFor({ timeout: 20000 });
    await tiles(v.frame).nth(1).locator("[data-tick]").click({ force: true });
    await tiles(v.frame).nth(2).click({ modifiers: ["Shift"] });
    await pictured(v.frame, 4);
    await v.page.keyboard.press("Delete");
    await v.page.waitForTimeout(400);
    await snap(v.page, `pdfpages-${size}`);
    assert.ok(await v.frame.evaluate(() => { const d = document.querySelector(".pp-dialog"); return d.scrollWidth <= d.clientWidth && [...d.querySelectorAll(".pp-scroll, .pp-bar, .df")].every((e) => e.scrollWidth <= e.clientWidth); }), "nothing runs over sideways");
    await v.page.close();
  });
} finally { await t.close(); }
done(t.errors);
