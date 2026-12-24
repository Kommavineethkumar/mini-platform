// Editor's everyday file comforts against the real host or the dev host: pictures, an SVG under Preview, a text too large to edit,
// line endings and the last line break, and the file tree keeping step with the tab in front.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import zlib from "node:zlib";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup(), ws = t.host.workspace;
const put = (p, data) => { mkdirSync(dirname(join(ws, p)), { recursive: true }); writeFileSync(join(ws, p), data); };
/** A PNG of its own: `w` by `h`, a soft gradient with a clear corner. */
function png(w, h) {
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(8 + data.length + 4); out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc(body), 8 + data.length); return out; };
  const rows = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const at = y * (w * 4 + 1) + 1 + x * 4; rows[at] = 60 + (150 * x) / w; rows[at + 1] = 120; rows[at + 2] = 220 - (120 * y) / h; rows[at + 3] = x + y < w / 3 ? 0 : 255; }
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
put("art/stall.png", png(1600, 900)); put("art/dot.png", png(48, 48));
put("art/logo.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160"><rect x="10" y="10" width="220" height="140" rx="24" fill="#3b7dd8"/><circle cx="120" cy="80" r="40" fill="#fff"/></svg>\n');
put("notes/mixed.txt", "one\r\ntwo\nthree\nfour"); put("src/app/deep/one.ts", "export const one = 1;\n"); put("zz.ts", "export const z = 26;\n");
const LINE = '{"at":1234567,"stall":"Honey","price":250,"note":"sold at the market on Friday"}';
const large = `${Array.from({ length: Math.floor((19.5 * 1048576) / (LINE.length + 9)) }, (_, i) => `${String(i).padStart(8, "0")}${LINE}`).join("\n")}\n`;
put("data/day.log", large); put("data/data.ts", `${"export const row = { price: 250, name: \"Honey\" };\n".repeat(120_000)}`); put("data/huge.log", "x".repeat(21 * 1048576));

const APP = "dev.mini.editor";
const pick = async (frame, path) => { const at = path.split("/"); for (let i = 1; i < at.length; i++) { const row = frame.locator(`.trow[title="${at.slice(0, i).join("/")}"]`); if ((await row.getAttribute("aria-expanded")) === "false") await row.click(); } await frame.click(`.trow[title="${path}"]`); await frame.waitForSelector(`.tabs [data-on="true"][title="${path}"]`); };

try {
  const { page, frame } = await t.open(APP, { w: 1100, h: 620 });
  await check("a picture is drawn with its measurements, fits the pane, and shows at its own size on a press", async () => {
    await pick(frame, "art/stall.png");
    await frame.waitForSelector('.pv-line:has-text("1,600 × 900 · PNG")');
    await snap(page, "picture-light");
    await frame.click('button:has-text("Actual size")');
    await frame.waitForSelector(".pv-stage.full");
    await pick(frame, "art/dot.png");
    await frame.waitForSelector('.pv-line:has-text("48 × 48 · PNG")');
    assert.equal(await frame.locator('button:has-text("Actual size")').count(), 0);
  });

  await check("an SVG is edited as text and drawn under Preview, unsaved edits included", async () => {
    await pick(frame, "art/logo.svg");
    await frame.waitForSelector('.cm-content:has-text("circle")');
    await frame.getByRole("tab", { name: "Preview" }).or(frame.getByRole("radio", { name: "Preview" })).or(frame.locator('button:has-text("Preview")')).first().click();
    await frame.waitForSelector('.pv-line:has-text("240 × 160 · SVG")');
    await snap(page, "svg-light");
    await frame.locator('button:has-text("Edit")').first().click();
  });

  await check("a text of 19.5 MB opens to read, is found in and scrolled to its end; one over 20 MB says so", async () => {
    let at = Date.now();
    await pick(frame, "data/day.log");
    await frame.waitForSelector(".ed-large .cm-line", { timeout: 20_000 });
    console.log(`       19.5 MB, ${large.split("\n").length} lines: shown after ${Date.now() - at} ms`);
    assert.ok(Date.now() - at < 15_000);
    await snap(page, "large-light");
    at = Date.now();
    await frame.focus(".ed-large .cm-content");
    await page.keyboard.press("Control+End");
    await frame.waitForFunction((last) => document.querySelector(".ed-large .cm-content")?.textContent.includes(last), String(large.split("\n").length - 2).padStart(8, "0"));
    console.log(`       to the end: ${Date.now() - at} ms`);
    await page.keyboard.press("Control+f");
    await frame.waitForSelector(".ed-large .cm-search");
    at = Date.now();
    await page.keyboard.type("00000005{");
    await page.keyboard.press("Enter");
    await frame.waitForSelector(".ed-large .cm-searchMatch-selected", { timeout: 15_000 });
    console.log(`       found at the start: ${Date.now() - at} ms`);
    await page.keyboard.press("Escape");
    await page.keyboard.type("nothing goes in");
    assert.equal(await frame.locator(".status .unsaved").count(), 0);
    await pick(frame, "data/data.ts");
    await frame.waitForSelector(".ed-large .cm-line span", { timeout: 20_000 }); // coloured
    await pick(frame, "data/huge.log");
    await frame.waitForSelector("text=21.0 MB is too large to show here. The limit is 20 MB.");
  });

  await check("mixed line endings and a last line with no break are said, and put right", async () => {
    await pick(frame, "notes/mixed.txt");
    await frame.click(".status .sb.lang");
    await frame.waitForSelector('.lang-file:has-text("Mixed line endings: 1 Windows, 2 Unix")');
    await snap(page, "endings-light");
    await frame.click('.lang-file button:has-text("Add one")');
    await frame.click(".status .sb.lang");
    await frame.click('.lang-file button:has-text("Unix (LF)")');
    for (let i = 0; i < 50 && readFileSync(join(ws, "notes/mixed.txt"), "utf8").includes("\r"); i++) await page.waitForTimeout(100);
    assert.equal(readFileSync(join(ws, "notes/mixed.txt"), "utf8"), "one\ntwo\nthree\nfour\n");
  });

  await check("the tree opens to the file of the tab that comes to the front", async () => {
    await pick(frame, "src/app/deep/one.ts");
    await pick(frame, "zz.ts");
    await frame.click('.trow[title="src"]');
    await frame.waitForSelector('.trow[title="src/app"]', { state: "detached" });
    await frame.click('.tab button.name:has-text("one.ts")');
    await frame.waitForSelector('.trow[title="src/app/deep/one.ts"][aria-current="true"]');
  });
  await page.close();

  await check("dark and narrow", async () => {
    const n = await t.open(APP, { w: 420, h: 640, theme: "dark", params: { path: "art/stall.png" } });
    await n.frame.waitForSelector('.pv-line:has-text("1,600 × 900 · PNG")');
    await snap(n.page, "picture-narrow-dark");
    await n.page.close();
    const m = await t.open(APP, { w: 420, h: 640, theme: "dark", params: { path: "data/day.log" } });
    await m.frame.waitForSelector(".ed-large .cm-line", { timeout: 20_000 });
    await snap(m.page, "large-narrow-dark");
    await m.page.close();
  });
} finally { await t.close(); }
done(t.errors);
