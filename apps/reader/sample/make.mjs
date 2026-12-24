// Makes the Reader's sample document, src/sample/reading-in-mini.pdf: `node sample/make.mjs`. Four pages that teach by being used:
// each paragraph names one thing the Reader does and asks for it on that very paragraph. The words are Mini's own.
// A small PDF writer with no package: standard fonts (nothing embedded), selectable text, an outline, links, a table and a
// figure drawn with lines. Nothing in it is compressed or binary, so the same words always give the same bytes (test/sample.test.ts).
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const W = 595, H = 640, LEFT = 74, RIGHT = 521, TOP = 72;
const INK = "0.11 0.11 0.13", SOFT = "0.40 0.40 0.44", ACCENT = "0.70 0.13 0.19", RULE = "0.82 0.82 0.85", WASH = "0.965 0.955 0.955";

/** Advance widths of the standard Helvetica and Helvetica-Bold, characters 32 to 126, in thousandths of the size. */
const REGULAR = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
/** The few characters beyond ASCII the words use: their WinAnsi byte and widths. */
const EXTRA = { "’": [0x92, 222, 278], "“": [0x93, 333, 500], "”": [0x94, 333, 500], "·": [0xb7, 278, 278] };
const advance = (ch, bold) => EXTRA[ch]?.[bold ? 2 : 1] ?? (bold ? BOLD : REGULAR)[ch.charCodeAt(0) - 32];
export const widthOf = (text, size, bold = false) => [...text].reduce((n, ch) => {
  const w = advance(ch, bold);
  if (w === undefined) throw new Error(`No width for “${ch}” in “${text}”`);
  return n + w;
}, 0) * size / 1000;
const literal = (text) => `(${[...text].map((ch) => (EXTRA[ch] ? `\\${EXTRA[ch][0].toString(8)}` : /[\\()]/.test(ch) ? `\\${ch}` : ch)).join("")})`;

// ---- the words ---------------------------------------------------------------------------------------------------------
// `*…*` is bold. {lanterns} becomes the number of times the word is on the pages, so the document is never wrong about itself.
const PAGES = [
  [
    { title: "Reading in Mini" },
    { lead: "Four short pages to practise on. Each paragraph tells you one thing you can do, and you can do it on that very paragraph." },
    { contents: [["Find your way", 1], ["Find a word", 2], ["Keep what matters", 3], ["Read a long document in three passes", 4]] },
    { h: "Find your way" },
    { p: "The bar at the top holds the page number, the zoom and the contents. It slips away while you read. Move the pointer to the top of the page and it comes back." },
    { tryIt: "Press *S* to open the contents, choose “Find a word”, then come back here." },
    { p: "The four rows above are links, like the ones in a report or a paper. When a link takes you to another page, Reader remembers where you were, so a detour never costs you your place." },
    { tryIt: "Click “Keep what matters” in the rows above. Then press “Back to page 1” near the bottom of the window." },
  ],
  [
    { h: "Find a word" },
    { p: "Long documents hide small things. One word is repeated across these four pages: lantern. You could look for each lantern by eye, or let Reader light them all at once." },
    { tryIt: "Press */* and type lantern. Reader finds {lanterns} and lists each one with the words around it. Press *Enter* to go to the next." },
    { h: "Make it easy on your eyes" },
    { p: "Pages are drawn exactly as their author made them, which is not always how you want to read them late in the evening. The colours can change while the file stays as it is. The words can also leave the page behind and flow to fit a narrow window." },
    { tryIt: "Press *T* to change the colours. Press *R* for the reading view, and *R* again to come back to the pages." },
    { p: "Reader keeps the place where you stopped in every PDF from your workspace folder. Open the same one next week and it opens at the same page." },
    { tryIt: "Press *G*, type 3 and press *Enter* to go to the next part." },
  ],
  [
    { h: "Keep what matters" },
    { p: "A passage is only useful if you can find it again. Select a sentence in this paragraph with the pointer, as you would in any text. Then open More, the three dots in the bar, and see where it can go." },
    { tryIt: "Select the first sentence above, open *More* and choose “Save selection to Notes”. The note says which document and page it came from." },
    { caption: "Table 1. Where a passage can go" },
    { table: [["You want to", "Choose", "You get"], ["Keep it for later", "Save selection to Notes", "A note with the words and the page"], ["Understand it", "Ask the Agent about this selection", "An explanation in a chat"], ["Quote it in your writing", "Copy citation", "The words, the title and the page"], ["Send it to someone", "Copy, then paste", "Whole paragraphs, no broken lines"]] },
    { p: "A quotation without its page is a lantern without a flame: everyone can see that you had one, and nobody can use it. Copy citation puts the title and the page beside the words, so that whoever reads them can check." },
    { tryIt: "Select the sentence about the lantern, open *More*, choose “Copy citation” and paste it into a message." },
  ],
  [
    { h: "Read a long document in three passes" },
    { p: "This page is worth keeping. Few long documents need to be read from the first line to the last. Three passes over the same pages usually get you further, and sooner." },
    { step: "Look around.", p: "Read the contents, the headings, and the first and last page. Leave with one question, such as “What does this ask me to decide?” The question is your lantern for the rest." },
    { step: "Follow the question.", p: "Search for the words in it and read only around what you find. Save each passage that answers it, and skip what does not." },
    { step: "Check the passage that matters.", p: "Go back to the one everything else rests on. Read it slowly, with the paragraphs on either side, and cite it with its page." },
    { figure: true },
    { caption: "Figure 1. How much of twelve pages each pass reads" },
    { tryIt: "Select one of the three passes, open *More* and choose “Ask the Agent about this selection”." },
    { p: "Ready for one of your own? Open *More* and choose “Open file”, or drop a PDF onto this window." },
  ],
];
const allText = PAGES.flat().map((b) => JSON.stringify(b)).join(" ");
/** How often the practice word is on the pages. */
export const LANTERNS = (allText.match(/lantern/gi) ?? []).length - (allText.match(/\{lanterns\}/g) ?? []).length;

// ---- laying them out ---------------------------------------------------------------------------------------------------
/** Words with their weight; a bold span may end inside a word ("*S*," keeps its comma beside it). */
function words(text) {
  const out = [];
  let bold = false;
  for (const w of text.replace("{lanterns}", String(LANTERNS)).split(" ")) {
    const runs = [];
    w.split("*").forEach((part, i) => { if (i) bold = !bold; if (part) runs.push([part, bold]); });
    out.push(runs);
  }
  return out;
}
const runWidth = (runs, size) => runs.reduce((n, [t, b]) => n + widthOf(t, size, b), 0);
function wrap(text, size, room, first = []) {
  const lines = [[...first]];
  let used = first.reduce((n, w) => n + runWidth(w, size) + widthOf(" ", size), 0);
  for (const w of words(text)) {
    const need = runWidth(w, size);
    if (used + need > room && lines.at(-1).length) { lines.push([]); used = 0; }
    lines.at(-1).push(w);
    used += need + widthOf(" ", size);
  }
  return lines;
}

function layPage(blocks, number) {
  const out = [], links = [], heads = [];
  let y = TOP;
  const rect = (x, top, w, h, fill) => out.push(`${fill} rg ${x} ${H - top - h} ${w} ${h} re f`);
  const rule = (x1, x2, at, ink = RULE, w = 0.75) => out.push(`${ink} RG ${w} w ${x1} ${H - at} m ${x2} ${H - at} l S`);
  /** One line of runs as one text object, its spaces inside the strings, so selecting and copying read as typed. */
  const line = (ws, x, base, size, ink = INK, allBold = false) => {
    const runs = [];
    ws.forEach((w, i) => { if (i) { const last = runs.at(-1); if (last) last[0] += " "; } for (const [t, b] of w) { const bold = b || allBold, last = runs.at(-1); if (last && last[1] === bold) last[0] += t; else runs.push([t, bold]); } });
    out.push(`BT ${ink} rg ${x} ${(H - base).toFixed(2)} Td ${runs.map(([t, b]) => `/${b ? "F2" : "F1"} ${size} Tf ${literal(t)} Tj`).join(" ")} ET`);
  };
  const say = (text, x, base, size, ink, bold) => line(words(text).map((w) => w), x, base, size, ink, bold);
  const para = (text, { x = LEFT, size = 11, lead = 17, ink = INK, first = [], room = RIGHT - x } = {}) => {
    for (const l of wrap(text, size, room, first)) { line(l, x, y + size, size, ink); y += lead; }
  };
  for (const b of blocks) {
    if (b.title) { say(b.title, LEFT, y + 28, 30, INK, true); y += 44; }
    else if (b.lead) { para(b.lead, { size: 13, lead: 20, ink: SOFT }); y += 14; }
    else if (b.contents) {
      for (const [text, page] of b.contents) {
        rule(LEFT, RIGHT, y);
        say(text, LEFT, y + 18, 11, INK, false);
        say(String(page), RIGHT - widthOf(String(page), 11), y + 18, 11, SOFT, false);
        links.push({ rect: [LEFT, H - y - 27, RIGHT, H - y], page });
        y += 27;
      }
      rule(LEFT, RIGHT, y); y += 30;
    } else if (b.h) {
      if (y > TOP) y += 12;
      heads.push({ text: b.h, y });
      say(b.h, LEFT, y + 17, 18, INK, true); y += 32;
    } else if (b.tryIt) {
      const from = y, inner = LEFT + 14;
      y += 8;
      para(b.tryIt, { x: inner, room: RIGHT - inner - 12, first: [[["Try", true]], [["it:", true]]] });
      y += 5;
      out.splice(-wrap(b.tryIt, 11, RIGHT - inner - 12, [[["Try", true]], [["it:", true]]]).length, 0, `${WASH} rg ${LEFT} ${H - y} ${RIGHT - LEFT} ${y - from} re f`, `${ACCENT} rg ${LEFT} ${H - y} 2.5 ${y - from} re f`);
      y += 18;
    } else if (b.caption) { say(b.caption, LEFT, y + 10, 9.5, SOFT, true); y += 22; }
    else if (b.table) {
      const at = [LEFT, LEFT + 118, LEFT + 284];
      b.table.forEach((row, r) => {
        rule(LEFT, RIGHT, y, r === 1 ? SOFT : RULE);
        row.forEach((cell, c) => say(cell, at[c], y + 15, 9.5, r ? INK : SOFT, !r));
        y += 23;
      });
      rule(LEFT, RIGHT, y); y += 22;
    } else if (b.step) {
      const n = `${blocks.filter((x) => x.step).indexOf(b) + 1}.`;
      say(n, LEFT, y + 11, 11, ACCENT, true);
      para(b.p, { x: LEFT + 20, first: b.step.split(" ").map((w) => [[w, true]]) });
      y += 8;
    } else if (b.figure) {
      // Twelve pages, three times: the parts each pass reads are filled.
      y += 6;
      const passes = [["Look around", [1, .25, .25, .25, .25, .25, .25, .25, .25, .25, .25, 1]], ["Follow the question", [0, 0, .5, 0, .7, 0, 0, .4, 0, .6, 0, 0]], ["Check the passage", [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0]]];
      for (const [name, read] of passes) {
        say(name, LEFT, y + 19, 9.5, INK, false);
        read.forEach((share, i) => {
          const x = LEFT + 126 + i * 27;
          if (share) rect(x, y, 20, 26 * share, ACCENT);
          out.push(`${SOFT} RG 0.75 w ${x} ${H - y - 26} 20 26 re S`);
        });
        y += 38;
      }
      y += 2;
    } else if (b.p) { para(b.p); y += 9; }
  }
  if (y > H - 60) throw new Error(`Page ${number} is too long: ${y}`);
  say(String(number), RIGHT - widthOf(String(number), 9), H - 40, 9, SOFT, false);
  return { stream: out.join("\n"), links, heads };
}

// ---- writing the file --------------------------------------------------------------------------------------------------
/** The PDF, in plain ASCII throughout, so the build can carry it as text. */
export function makeSample() {
  const pages = PAGES.map((blocks, i) => layPage(blocks, i + 1));
  const objs = [undefined, "", "", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"];
  const add = (body) => objs.push(body) - 1;
  const pageRefs = pages.map(() => add(""));
  const dest = (page, top = H) => `[${pageRefs[page - 1]} 0 R /XYZ 0 ${top} null]`;
  pages.forEach((p, i) => {
    const content = add(`<< /Length ${p.stream.length} >>\nstream\n${p.stream}\nendstream`);
    const annots = p.links.map((l) => add(`<< /Type /Annot /Subtype /Link /Rect [${l.rect.join(" ")}] /Border [0 0 0] /Dest ${dest(l.page)} >>`));
    objs[pageRefs[i]] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${content} 0 R${annots.length ? ` /Annots [${annots.map((a) => `${a} 0 R`).join(" ")}]` : ""} >>`;
  });
  const outline = objs.length;
  const heads = pages.flatMap((p, i) => p.heads.map((h) => ({ ...h, page: i + 1 })));
  add(`<< /Type /Outlines /First ${outline + 1} 0 R /Last ${outline + heads.length} 0 R /Count ${heads.length} >>`);
  heads.forEach((h, i) => add(`<< /Title ${literal(h.text)} /Parent ${outline} 0 R /Dest ${dest(h.page, H - h.y + 24)}${i ? ` /Prev ${outline + i} 0 R` : ""}${i < heads.length - 1 ? ` /Next ${outline + i + 2} 0 R` : ""} >>`));
  const info = add("<< /Title (Reading in Mini) /Author (Mini) /Subject (A sample document to practise on) >>");
  objs[1] = `<< /Type /Catalog /Pages 2 0 R /Outlines ${outline} 0 R /Lang (en-GB) >>`;
  objs[2] = `<< /Type /Pages /Kids [${pageRefs.map((r) => `${r} 0 R`).join(" ")}] /Count ${pageRefs.length} >>`;
  let file = "%PDF-1.4\n";
  const at = [];
  for (let i = 1; i < objs.length; i++) { at[i] = file.length; file += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
  const xref = file.length;
  file += `xref\n0 ${objs.length}\n0000000000 65535 f \n${at.slice(1).map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return file;
}

export const SAMPLE_FILE = fileURLToPath(new URL("../src/sample/reading-in-mini.pdf", import.meta.url));
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = makeSample();
  writeFileSync(SAMPLE_FILE, file);
  console.log(`${SAMPLE_FILE}: ${file.length} bytes, ${PAGES.length} pages, ${LANTERNS} × lantern`);
}
