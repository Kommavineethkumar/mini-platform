// See Word, Excel, sound and video (Labs, Files' labsKinds) against the real host: documents read as pages, sheets and slides,
// a sound and a video played inside the app's sandbox, Find, and files Files keeps closed. The files are never written.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { check, done, setup, snap } from "./lib.mjs";

let t = await setup();
const APP = "dev.mini.files", ON = { labsKinds: true };
/** Two seconds of one colour, VP8. */
const VIDEO = "GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAALDEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHYTbuMU6uEElTDZ1OsggEfTbuMU6uEHFO7a1OsggKt7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsirXsYMPQkBNgI1MYXZmNjAuMTYuMTAwV0GNTGF2ZjYwLjE2LjEwMESJiECfQAAAAAAAFlSua8KuAQAAAAAAADnXgQFzxYj4bsaIFYqI/5yBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhB3NZQDgirCCAUC6gbSagQISVMNn/HNzoGPAgGfImkWjh0VOQ09ERVJEh41MYXZmNjAuMTYuMTAwc3PWY8CLY8WI+G7GiBWKiP9nyKFFo4dFTkNPREVSRIeUTGF2YzYwLjMxLjEwMiBsaWJ2cHhnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjAyLjAwMDAwMDAwMAAfQ7Z1QQfngQCjQKCBAACAkA8AnQEqQAG0AABHCIWFiIWEiAICAnWqA/gCBoaE9waBZJ9r25snOHsnOHsnOHsnOHsnOHsnOHsnOHsnOHsnOHsnOHsnOHsnOHsnOHsnOHsnOHsnOHsnOHsnOHsnOHsnOHsnOHsnOHsnOHsnOHsnOHsnOHsnOHsnOHsnOHsnOHsnOHsnLgD+/SFF/9QZ8gz5Bn6qX/z8zu3F/OYAo6GBAfQAMQMAARAQABgAGFgv9Bf6BgYACIAEM1+tck+VgACjnYED6ACxAgABEBAAGAAYWC/0AAiABDNfrXJPlYAAo52BBdwAsQIAARAQABgAGFgv9AAIgAQzX61yT5WAABxTu2uRu4+zgQC3iveBAfGCAaDwgQM=";

const TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = TABLE[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
/** An Office file from its parts. */
const zip = (parts) => {
  const out = [], list = [];
  let at = 0;
  for (const [path, text] of Object.entries(parts)) {
    const name = Buffer.from(path), raw = Buffer.from(text), data = deflateRawSync(raw), l = Buffer.alloc(30), c = Buffer.alloc(46);
    l.writeUInt32LE(0x04034b50, 0); c.writeUInt32LE(0x02014b50, 0); c.writeUInt32LE(at, 42);
    for (const [b, o] of [[l, 0], [c, 2]]) { b.writeUInt16LE(8, 8 + o); b.writeUInt32LE(crc(raw), 14 + o); b.writeUInt32LE(data.length, 18 + o); b.writeUInt32LE(raw.length, 22 + o); b.writeUInt16LE(name.length, 26 + o); }
    out.push(l, name, data); list.push(c, name); at += 30 + name.length + data.length;
  }
  const dir = Buffer.concat(list), e = Buffer.alloc(22), n = Object.keys(parts).length;
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(n, 8); e.writeUInt16LE(n, 10); e.writeUInt32LE(dir.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...out, dir, e]);
};
const O = "http://schemas.openxmlformats.org", R = `xmlns:r="${O}/officeDocument/2006/relationships"`;
const rels = (all) => `<Relationships xmlns="${O}/package/2006/relationships">${all.map(([id, type, target]) => `<Relationship Id="${id}" Type="${O}/officeDocument/2006/relationships/${type}" Target="${target}"/>`).join("")}</Relationships>`;

const W = `xmlns:w="${O}/wordprocessingml/2006/main"`;
const run = (text) => text.split("*").map((part, i) => `<w:r>${i % 2 ? "<w:rPr><w:b/></w:rPr>" : ""}<w:t xml:space="preserve">${part}</w:t></w:r>`).join("");
const p = (text, style = "", level) => `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ""}${level === undefined ? "" : `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="1"/></w:numPr>`}</w:pPr>${run(text)}</w:p>`;
const row = (cells, head) => `<w:tr>${head ? "<w:trPr><w:tblHeader/></w:trPr>" : ""}${cells.map((c) => `<w:tc>${p(c)}</w:tc>`).join("")}</w:tr>`;
const lvl = (i, fmt, text) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/></w:lvl>`;
const LEASE = zip({
  "[Content_Types].xml": "<Types/>",
  "word/document.xml": `<w:document ${W}><w:body>${p("Studio lease, 14 Harbour Street", "Title")}${p("This agreement is made on *1 March 2026* between Amara Okafor, the owner, and Linden Studio, the tenant.")}${p("The space", "H1", 0)}${p("The tenant rents the ground floor, the yard and two parking places.", "", 1)}${p("The kitchen on the first floor may be used on weekdays:", "", 1)}${p("before noon, by both", "", 2)}${p("after noon, by the tenant alone", "", 2)}${p("Rent and costs", "H1", 0)}${p("Rent is due on the first working day of the month.", "", 1)}<w:tbl>${row(["What", "Each month", "From"], true)}${row(["Rent", "€1,240.00", "1 March 2026"])}${row(["Heating", "€96.00", "1 March 2026"])}</w:tbl>${p("Notice", "H1", 0)}${p("Either side may end the lease with three months of notice, in writing.", "", 1)}</w:body></w:document>`,
  "word/styles.xml": `<w:styles ${W}><w:style w:styleId="Title"><w:name w:val="Title"/></w:style><w:style w:styleId="H1"><w:name w:val="heading 1"/></w:style></w:styles>`,
  "word/numbering.xml": `<w:numbering ${W}><w:abstractNum w:abstractNumId="0">${lvl(0, "decimal", "%1.")}${lvl(1, "decimal", "%1.%2")}${lvl(2, "lowerLetter", "(%3)")}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
});

const S = `xmlns="${O}/spreadsheetml/2006/main" ${R}`;
const WHAT = ["Poster printing", "Room hire", "Train tickets", "Translation", "Lunch for the workshop", "Microphone"], WHO = ["Amara", "Jonas", "Priya", "Mateo"];
const said = (ref, text, s = 0) => `<c r="${ref}" t="inlineStr" s="${s}"><is><t>${text}</t></is></c>`;
const budget = (n) => `<row r="1">${["Date", "What", "Who", "Cost", "Share"].map((h, i) => said(`${"ABCDE"[i]}1`, h, 3)).join("")}</row>${Array.from({ length: n }, (_, i) => `<row r="${i + 2}"><c r="A${i + 2}" s="1"><v>${46027 + i}</v></c>${said(`B${i + 2}`, WHAT[i % 6])}${said(`C${i + 2}`, WHO[i % 4])}<c r="D${i + 2}" s="2"><v>${((i * 7919) % 90000) / 100 + 12}</v></c><c r="E${i + 2}" s="4"><v>${((i * 13) % 100) / 100}</v></c></row>`).join("")}`;
const SHEETS = [["Budget", budget(900)], ["People", budget(4)], ["Rooms", `${budget(6)}<row r="8">${said("B8", "The key is with the neighbour")}</row>`], ["Travel", budget(3)], ["Food", budget(5)], ["Day rates", budget(2), "hidden"], ["Archive 2025", ""]];
const BOOK = zip({
  "[Content_Types].xml": "<Types/>",
  "xl/workbook.xml": `<workbook ${S}><sheets>${SHEETS.map(([name, , state], i) => `<sheet name="${name}" sheetId="${i + 1}"${state ? ` state="${state}"` : ""} r:id="r${i}"/>`).join("")}</sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": rels([...SHEETS.map((_, i) => [`r${i}`, "worksheet", `worksheets/sheet${i}.xml`]), ["y", "styles", "styles.xml"]]),
  "xl/styles.xml": `<styleSheet ${S}><numFmts><numFmt numFmtId="164" formatCode="d mmm yyyy"/><numFmt numFmtId="165" formatCode="#,##0.00&quot; €&quot;"/></numFmts><fonts><font/><font><b/></font></fonts><cellXfs><xf numFmtId="0" fontId="0"/><xf numFmtId="164" fontId="0"/><xf numFmtId="165" fontId="0"/><xf numFmtId="0" fontId="1"/><xf numFmtId="9" fontId="0"/></cellXfs></styleSheet>`,
  ...Object.fromEntries(SHEETS.map(([, rows], i) => [`xl/worksheets/sheet${i}.xml`, `<worksheet ${S}><sheetData>${rows}</sheetData></worksheet>`])),
});

const P = `xmlns:p="${O}/presentationml/2006/main" xmlns:a="${O}/drawingml/2006/main" ${R}`;
const shape = (type, lines) => `<p:sp><p:nvSpPr><p:cNvPr id="1" name="x"/><p:cNvSpPr/><p:nvPr><p:ph type="${type}"/></p:nvPr></p:nvSpPr><p:txBody>${lines.map((l) => `<a:p><a:pPr lvl="${l.startsWith(">") ? 1 : 0}"/><a:r><a:t>${l.replace(">", "")}</a:t></a:r></a:p>`).join("")}</p:txBody></p:sp>`;
const SLIDES = [["Spring trip to the coast", ["Linden Studio, April 2026"], ["Welcome everyone. Keep this short."]], ["Where we stay", ["Harbour House, two nights", ">Rooms 4 to 7", ">Breakfast from eight", "Bring boots and a warm coat"], ["Priya has the booking number."]], ["Costs", ["€2,400 for the house"], [], true]];
const DECK = zip({
  "[Content_Types].xml": "<Types/>",
  "ppt/presentation.xml": `<p:presentation ${P}><p:sldIdLst>${SLIDES.map((_, i) => `<p:sldId id="${256 + i}" r:id="r${i}"/>`).join("")}</p:sldIdLst></p:presentation>`,
  "ppt/_rels/presentation.xml.rels": rels(SLIDES.map((_, i) => [`r${i}`, "slide", `slides/slide${i}.xml`])),
  ...Object.fromEntries(SLIDES.flatMap(([title, lines, notes, hidden], i) => [
    [`ppt/slides/slide${i}.xml`, `<p:sld ${P}${hidden ? ' show="0"' : ""}><p:cSld><p:spTree>${shape("title", [title])}${shape("body", lines)}</p:spTree></p:cSld></p:sld>`],
    [`ppt/slides/_rels/slide${i}.xml.rels`, rels([["n", "notesSlide", `../notesSlides/n${i}.xml`]])],
    [`ppt/notesSlides/n${i}.xml`, `<p:notes ${P}><p:cSld><p:spTree>${shape("body", notes)}</p:spTree></p:cSld></p:notes>`],
  ])),
});

/** A quiet hum, 8-bit and 8 kHz: 20 minutes come to 9.6 MB, more than one piece. */
const wav = (seconds) => {
  const n = seconds * 8000, b = Buffer.alloc(44 + n);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write("data", 36); b.writeUInt32LE(n, 40);
  for (let i = 0; i < n; i++) b[44 + i] = 128 + Math.round(8 * Math.sin(i / 6));
  return b;
};
const FILES = { "Studio lease.docx": LEASE, "Workshop budget.xlsx": BOOK, "Spring trip.pptx": DECK, "Call with the owner.wav": wav(1200), "The yard.webm": Buffer.from(VIDEO, "base64"), "Old lease.doc": Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 255]), "Broken.docx": LEASE.subarray(0, 900), "Broken.mp3": Buffer.alloc(5000, 0xfe) };
for (const [name, body] of Object.entries(FILES)) writeFileSync(join(t.host.workspace, name), body);

const pick = (v, name) => v.frame.locator(".file-row", { hasText: name }).click();
const view = async (settings, name, opts = {}) => { const v = await t.open(APP, { w: 1100, h: 700, settings, ...opts }); await pick(v, name); return v; };
const heard = (frame) => frame.locator("audio, video").evaluate((el) => ({ at: el.currentTime, length: el.duration, paused: el.paused, rate: el.playbackRate }));

await check("off: the preview says what it always did", async () => {
  const { page, frame } = await view({}, "Studio lease.docx");
  await frame.getByText("Binary or unreadable file", { exact: false }).first().waitFor();
  assert.equal(await frame.locator(".kd").count(), 0);
  await page.close();
});

await check("a Word document is a page, with its clauses numbered, and Find goes through it", async () => {
  const { page, frame } = await view(ON, "Studio lease.docx");
  await frame.getByRole("heading", { name: "Studio lease, 14 Harbour Street" }).waitFor();
  assert.deepEqual(await frame.locator(".kd-mark").allInnerTexts(), ["1.1", "1.2", "(a)", "(b)", "2.1", "3.1"]);
  await snap(page, "word-light-wide");
  await frame.locator(".pv-scroll").focus();
  await page.keyboard.press("Control+f");
  await page.keyboard.type("tenant");
  await frame.getByText("1 of 3", { exact: true }).waitFor();
  await snap(page, "word-find");
  await page.keyboard.press("Escape");
  // This page lends no clipboard to the app and logs an error when asked, so the older way is what is tried here.
  await frame.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error("not lent")); });
  await frame.getByRole("button", { name: "Copy text" }).click();
  await page.getByText("Copied the text.").first().waitFor();
  await page.close();
});

await check("an Excel workbook: dates, sums, 500 rows of 901, sheets by keyboard and from the menu", async () => {
  const { page, frame } = await view(ON, "Workshop budget.xlsx");
  await frame.getByText("Showing the first 500 rows. 401 more rows are in the file.").waitFor();
  assert.deepEqual((await frame.locator(".kd-grid tbody tr").nth(1).locator("td").allInnerTexts()), ["5 Jan 2026", "Poster printing", "Amara", "12.00 €", "0%"]);
  await snap(page, "excel-light-wide");
  await frame.getByRole("tab", { name: "Budget" }).focus();
  await page.keyboard.press("ArrowRight");
  await frame.locator(".kd-grid tbody tr").nth(4).waitFor();
  assert.equal(await frame.getByRole("tab", { name: "People" }).getAttribute("aria-selected"), "true");
  await frame.getByRole("button", { name: "2 more" }).click();
  await snap(page, "excel-menu");
  await frame.getByRole("menuitem", { name: "Day rates (hidden)" }).click();
  await frame.getByText("This sheet is hidden in Excel.").waitFor();
  assert.equal(await frame.evaluate(() => document.activeElement?.textContent), "2 more", "focus comes back to the button");
  await page.close();
});

await check("Find goes through every sheet of a workbook, to the one a match is in, and back", async () => {
  for (const [theme, w] of [["light", 1100], ["dark", 380]]) {
    const { page, frame } = await view(ON, "Workshop budget.xlsx", { theme, w });
    await frame.getByText("Showing the first 500 rows.").waitFor();
    await frame.locator(".kd-grid").focus();
    await page.keyboard.press("Control+f");
    await page.keyboard.type("neighbour");
    await frame.getByText("1 of 1", { exact: true }).waitFor();
    assert.equal(await frame.getByRole("tab", { name: "Rooms" }).getAttribute("aria-selected"), "true");
    assert.equal(await frame.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Find in this file");
    await snap(page, `excel-find-${theme}-${w}`);
    await frame.getByLabel("Find in this file").fill("microphone");
    await frame.getByText("84 of 84", { exact: true }).waitFor();
    await page.keyboard.press("Enter");
    await frame.getByText("1 of 84", { exact: true }).waitFor();
    assert.equal(await frame.getByRole("tab", { name: "Budget" }).getAttribute("aria-selected"), "true");
    await page.keyboard.press("Shift+Enter");
    await frame.getByText("84 of 84", { exact: true }).waitFor();
    await frame.getByLabel("Find in this file").fill("nobody");
    await frame.getByText("No matches in the rows shown", { exact: true }).waitFor();
    await snap(page, `excel-find-none-${theme}-${w}`);
    await page.close();
  }
});

await check("Find a file looks inside them, says what it read, and opens one at the word", async () => {
  for (const [theme, w] of [["light", 1100], ["dark", 380]]) {
    const { page, frame } = await t.open(APP, { w, h: 700, theme, settings: { ...ON, labsFinder: true } });
    await frame.locator(".file-row", { hasText: "Studio lease.docx" }).waitFor();
    await frame.getByRole("button", { name: "More", exact: true }).click();
    await frame.getByRole("menuitem", { name: "Find a file…" }).click();
    const panel = frame.getByRole("region", { name: "Find a file" });
    await panel.getByRole("combobox").fill("breakfast");
    await panel.locator(".finder-row", { hasText: "Spring trip.pptx" }).waitFor();
    await panel.getByRole("combobox").fill("neighbour");
    const hit = panel.locator(".finder-row", { hasText: "Workshop budget.xlsx" });
    await hit.waitFor();
    await panel.getByText("(3 Word, Excel or PowerPoint)", { exact: false }).waitFor();
    assert.match(await hit.locator(".finder-line").textContent(), /The key is with the neighbour/);
    await snap(page, `finder-office-${theme}-${w}`);
    await hit.click();
    await frame.getByText("1 of 1", { exact: true }).waitFor();
    assert.equal(await frame.getByRole("tab", { name: "Rooms" }).getAttribute("aria-selected"), "true");
    await snap(page, `finder-opened-${theme}-${w}`);
    await page.close();
  }
});

// A fresh host for the rest: one app may watch 16 folders at a time, and each page opened here watches one.
const early = [...t.errors];
await t.close();
t = await setup();
for (const [name, body] of Object.entries(FILES)) writeFileSync(join(t.host.workspace, name), body);

await check("PowerPoint slides are cards with their notes", async () => {
  const { page, frame } = await view(ON, "Spring trip.pptx");
  await frame.getByRole("heading", { name: "Where we stay" }).waitFor();
  assert.equal(await frame.locator(".kd-slide").count(), 3);
  assert.match(await frame.locator(".kd-slide").nth(2).textContent(), /Hidden/);
  await snap(page, "slides-light-wide");
  await page.close();
});

await check("a long sound plays by keyboard, keeps its speed and its place, and stops with the file", async () => {
  const { page, frame } = await view(ON, "Call with the owner.wav");
  await frame.getByText("20:00", { exact: false }).first().waitFor();
  await frame.getByRole("button", { name: "Play", exact: true }).focus();
  await page.keyboard.press("Enter");
  await frame.waitForFunction(() => document.querySelector("audio")?.currentTime > 0.3);
  await frame.getByRole("radio", { name: "1.5×" }).click();
  await frame.getByRole("slider", { name: "Place in the recording" }).focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press("PageUp");
  const now = await heard(frame);
  assert.ok(now.at >= 300 && !now.paused && now.rate === 1.5, JSON.stringify(now));
  await snap(page, "sound-light-wide");
  const el = await frame.locator("audio").elementHandle();
  await pick({ frame }, "Spring trip.pptx");
  await frame.getByRole("heading", { name: "Where we stay" }).waitFor();
  assert.equal(await el.evaluate((a) => a.paused), true, "another file stops it");
  await pick({ frame }, "Call with the owner.wav");
  await frame.getByText(/Carrying on from 5:/).waitFor();
  const back = await heard(frame);
  assert.ok(back.at >= 300 && back.paused && back.rate === 1.5, JSON.stringify(back));
  await snap(page, "sound-carried-on");
  await page.close();
});

await check("a video plays inside the sandbox", async () => {
  const { page, frame } = await view(ON, "The yard.webm");
  await frame.getByText("0:02", { exact: false }).first().waitFor();
  await frame.locator("video").evaluate((v) => { v.muted = true; return v.play(); });
  await frame.waitForFunction(() => document.querySelector("video")?.currentTime > 0.2);
  await snap(page, "video-light-wide");
  await page.close();
});

await check("files Files can't show say why in one sentence", async () => {
  const { page, frame } = await view(ON, "Old lease.doc");
  await frame.getByText("This is an older kind of Word file. Open it in Word and save it as .docx to read it here.").first().waitFor();
  await pick({ frame }, "Broken.docx");
  await frame.getByText("This file is damaged, or is not what its name says.").first().waitFor();
  await pick({ frame }, "Broken.mp3");
  await frame.getByRole("button", { name: "Open with another app" }).waitFor();
  await snap(page, "sound-broken");
  await page.close();
});

await check("dark and narrow", async () => {
  for (const [name, wait] of [["Studio lease.docx", "The space"], ["Workshop budget.xlsx", "Poster printing"], ["Spring trip.pptx", "Where we stay"], ["Call with the owner.wav", "Forward 10 s"]]) for (const w of [1100, 380]) {
    const { page, frame } = await view(ON, name, { theme: w === 1100 ? "dark" : name.endsWith("wav") || name.endsWith("xlsx") ? "dark" : "light", w });
    await frame.getByText(wait).first().waitFor();
    assert.ok(await frame.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${name} at ${w} stays inside the pane`);
    await snap(page, `${name.split(".")[1]}-${w === 1100 ? "dark-wide" : "narrow"}`);
    await page.close();
  }
});

for (const [name, body] of Object.entries(FILES)) assert.ok(readFileSync(join(t.host.workspace, name)).equals(body), `${name} was not touched`);
await t.close();
done([...early, ...t.errors]);
