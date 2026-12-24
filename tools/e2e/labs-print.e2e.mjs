// "Print a note" (Labs, Notes `labsPrint`) against the real built package and host: the row and the key, that only the note is on
// the paper in light and dark, and the PDF that paper makes. Headless Chrome has no print window, so the script answers for it.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, shots, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsPrint: true };
const t = await setup();
const act = async (action, input) => {
  const r = await (await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) })).json();
  assert.equal(r.status, "ok", JSON.stringify(r));
  return r.output;
};
const costs = Array.from({ length: 46 }, (_, i) => `| ${["Printed maps", "Bread and coffee", "Folding chairs", "Tape and labels", "Lamp hire", "Paper cups"][i % 6]} ${i + 1} | ${["Maya", "Theo", "Ines"][i % 3]} | ${12 + i * 3} |`).join("\n");
const NOTE = `Spring open studio

We open the studio to neighbours on the first weekend of March. **Maya** looks after the guest list, Theo looks after the lights, and the studio stays open until nine. The plan is on [the street page](https://example.com/plan) #studio

## Before the weekend

- [x] Print the map of the studio
- [ ] Ask the bakery next door about bread and coffee, and whether they can bring it before the doors open at ten
- [ ] Borrow twelve chairs from the library
  - [ ] Two of them for the entrance

> People came for the bread and stayed for the lamps.

1. Doors open at ten
2. Short talk at noon

\`\`\`
dimmer level = 40
\`\`\`

## What it costs

| Item | Who | Cost |
| --- | --- | ---: |
${costs}

## Afterwards

Thank everyone who helped, and leave the room as we found it.
`;
/** Answers for the print window: says it read the page, and keeps what was on it. */
const answer = (frame) => frame.evaluate(() => {
  window.prints = [];
  window.print = () => {
    window.dispatchEvent(new Event("beforeprint"));
    const p = document.querySelector(".note-print");
    window.prints.push({ title: document.title, css: [...document.head.querySelectorAll("style")].at(-1).textContent, html: p.shadowRoot.innerHTML });
  };
});

try {
  await t.host.install(APP);
  const { id } = await act("notes.create.v1", { text: NOTE });

  await check("switch off: More and Ctrl+P are as before", async () => {
    const { page, frame } = await t.open(APP, { w: 1100, h: 700, params: { noteId: id } });
    await frame.waitForSelector("textarea.body"); await answer(frame);
    await frame.click('.editor .bar [aria-label="More"]');
    await frame.locator('[role="menu"]').waitFor();
    assert.equal(await frame.getByText("Print or save as PDF").count(), 0);
    await page.keyboard.press("Escape");
    assert.equal(await frame.evaluate(() => { const e = new KeyboardEvent("keydown", { key: "p", ctrlKey: true, bubbles: true, cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; }), false);
    assert.equal(await frame.evaluate(() => window.prints.length), 0);
    await page.close();
  });

  const { page, frame } = await t.open(APP, { w: 1100, h: 700, theme: "dark", settings: on, params: { noteId: id } });
  await frame.waitForSelector("textarea.body"); await answer(frame);
  let first;
  await check("the row in More puts the note alone on the paper, named after it", async () => {
    await frame.click('.editor .bar [aria-label="More"]');
    await frame.getByText("Print or save as PDF").waitFor();
    await snap(page, "more-dark");
    await frame.getByText("Print or save as PDF").click();
    await frame.waitForFunction(() => window.prints.length === 1);
    first = await frame.evaluate(() => window.prints[0]);
    assert.equal(first.title, "Spring open studio");
    assert.match(first.html, /<h1>Spring open studio<\/h1>/);
    assert.equal(await frame.evaluate(() => getComputedStyle(document.querySelector(".note-print")).display), "none", "it is not seen on the screen");
    await page.emulateMedia({ media: "print" });
    assert.deepEqual(await frame.evaluate(() => [...document.body.children].filter((e) => getComputedStyle(e).display !== "none").map((e) => e.className)), ["note-print"]);
    assert.deepEqual(await frame.evaluate(() => { const s = getComputedStyle(document.body), h = getComputedStyle(document.querySelector(".note-print").shadowRoot.querySelector("h1")); return [s.backgroundColor, h.color, s.overflow]; }), ["rgb(255, 255, 255)", "rgb(17, 17, 17)", "visible"]);
    await page.emulateMedia({ media: "screen" });
  });

  await check("afterwards the note is as it was, and Ctrl+P prints again with what is typed now", async () => {
    await frame.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    assert.equal(await frame.locator(".note-print").count(), 0);
    await frame.locator("textarea.body").press("ControlOrMeta+End");
    await frame.locator("textarea.body").pressSequentially("Lights out at nine.");
    await page.keyboard.press("Control+p");
    await frame.waitForFunction(() => window.prints.length === 2);
    assert.match(await frame.evaluate(() => window.prints[1].html), /Lights out at nine\./);
    await frame.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    await snap(page, "after-dark");
  });
  await page.close();

  await check("the paper makes a clean PDF of a few pages", async () => {
    const p = await t.browser.newPage();
    await p.setContent(`<!doctype html><title>${first.title}</title><style>${first.css}</style><body><p>the app</p><div class="note-print"><template shadowrootmode="open">${first.html}</template></div></body>`);
    const pdf = await p.pdf({ preferCSSPageSize: true, format: "A4", printBackground: true });
    writeFileSync(join(shots, "note.pdf"), pdf);
    const pages = pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g)?.length ?? 0;
    assert.ok(pages >= 2 && pages <= 4, `${pages} pages`);
    await p.close();
  });
} finally { await t.close(); }
done(t.errors);
