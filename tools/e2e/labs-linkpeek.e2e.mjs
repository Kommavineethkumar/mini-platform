// Looking at a linked note without leaving yours (part of Labs "How your notes connect", Notes setting `labsConnections`), against
// the built package and host: off, links only open; on, a card on resting, Space, Mod+Enter and a long press, with the note as Notes
// draws it, a chain with Back, a to-do ticked with Undo, a missing note, a heading, narrow, low, dark and reduced motion.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsConnections: true };
const t = await setup();
const act = async (action, input = {}) => {
  const r = await (await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) })).json();
  assert.equal(r.status, "ok", JSON.stringify(r));
  return r.output;
};
const ids = {};
const make = async (text) => { const { id } = await act("notes.create.v1", { text }); ids[text.split("\n")[0].replace(/^# /, "")] = id; return id; };
const textOf = async (name) => (await act("notes.get.v1", { id: ids[name] })).note.text;
const until = async (what, ok) => { for (let i = 0; i < 60; i++) { if (await ok()) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail(what); };

const NOTES = [
  "# Lake house booking\n\nSix rooms, paid to the end of the month. #travel\n\n## Keys\n\nThe keys are with the neighbour, in the blue house by the gate. Ring twice.\n\n## Rooms\n\n| Room | Beds | For |\n| --- | --- | --- |\n| Loft | 2 | Ana, Ravi |\n| Garden | 2 | Theo, Maya |\n| Lake | 3 | The drivers |\n\n## House rules\n\n- No shoes upstairs\n- Lights out on the pier by eleven\n- Take the bins to the road on Sunday\n\n> Please leave it as you found it.\n\nThe boat shed is open until six. Ask for the small key. The two canoes are for anyone who can swim, and the rowing boat is for the neighbour.\n\nThe heating comes on by itself at six in the morning and goes off at ten. If it is cold, there is wood behind the house and a box of matches over the stove.\n\n## Who to call\n\nThe [[Lakeside caterer]] knows the owner.",
  "# Packing list\n\nWhat each of us brings. #travel #offsite\n\n- [ ] Rain jackets\n- [x] Two extension leads\n- [ ] The good coffee\n\nRooms are in [[Lake house booking]], two to a room.",
  "# Lakeside caterer\n\nThey can cook for twelve, and asked for a head count by the first of the month.\n\nPrices are per person, with one vegetarian choice.",
  `# ${"A very long title that goes on and on "}untilawordthatneverbreaksanywhere\n\nShort.`,
  "# Empty one",
  "# Team offsite\n\nTwo days by the lake, twelve people. What to bring is in the [[Packing list]], and the food comes from the [[Lakeside caterer]], who need numbers a week ahead.\n\n- The house: [[Lake house booking]]\n- How to get in: [[Lake house booking#House rules|the rules of the house]]\n- Still to write: [[Coach times]]\n- Not begun: [[Empty one]]\n\nWe leave at nine. Last year we took the coach from the north gate, which was slower than the train and cost more. Bring something to read, and a coat for the evenings on the pier.\n\nAsk [[Packing list|what is packed]] before you leave.",
];
const view = (o = {}) => t.open(APP, { settings: on, params: { noteId: ids["Team offsite"] }, w: 1100, h: 700, ...o });
const mode = async (frame, name) => { await frame.waitForSelector("textarea.body, .preview"); await frame.locator(".editor .mini-seg button", { hasText: name }).click(); };
const link = (frame, words) => frame.locator(".preview .md-wiki", { hasText: words }).first();
const title = (frame) => frame.locator(".link-peek h3").textContent();
const shown = (frame, name) => frame.waitForFunction((x) => document.querySelector(".link-peek[data-ready] h3")?.textContent === x, name);
const none = (frame) => frame.waitForFunction(() => !document.querySelector(".link-peek"));
/** The card is inside the window and clear of the link. */
const clear = async (frame, words) => {
  const r = await frame.evaluate((w) => {
    const c = document.querySelector(".link-peek").getBoundingClientRect(), l = [...document.querySelectorAll(".preview .md-wiki")].find((e) => e.textContent.includes(w)).getBoundingClientRect();
    return { in: c.left >= 0 && c.top >= 0 && c.right <= innerWidth && c.bottom <= innerHeight, off: c.bottom <= l.top || c.top >= l.bottom || c.right <= l.left || c.left >= l.right, wide: document.querySelector(".link-peek").scrollWidth <= c.width };
  }, words);
  assert.deepEqual(r, { in: true, off: true, wide: true });
};

try {
  await t.host.install?.(APP);
  for (const text of NOTES) await make(text);

  await check("off: a link only opens its note", async () => {
    const { page, frame } = await view({ settings: {} });
    await mode(frame, "Preview");
    await link(frame, "Packing list").hover();
    await page.waitForTimeout(1200);
    assert.equal(await frame.locator(".link-peek").count(), 0);
    assert.equal(await link(frame, "Packing list").getAttribute("title"), "Open “Packing list”");
    await link(frame, "Packing list").focus();
    await page.keyboard.press("Space");
    await frame.waitForFunction(() => document.querySelector(".preview h1")?.textContent === "Packing list");
    await page.close();
  });

  const { page, frame } = await view();
  await mode(frame, "Preview");
  const away = () => page.mouse.move(120, 690, { steps: 4 });

  await check("resting: comes after a moment, stays while the pointer is on it, and goes", async () => {
    await link(frame, "Packing list").hover();
    await page.waitForTimeout(250);
    assert.equal(await frame.locator(".link-peek").count(), 0);
    await shown(frame, "Packing list");
    await clear(frame, "Packing list");
    assert.match(await frame.locator(".link-peek .peek-name p").textContent(), /^Edited .+#travel#offsite$/);
    assert.equal(await frame.locator(".link-peek input[type=checkbox]").count(), 3);
    assert.equal(await frame.evaluate(() => document.activeElement?.closest(".link-peek")), null);
    await snap(page, "hover-light");
    await frame.locator(".link-peek .peek-text").hover();
    await page.waitForTimeout(500);
    assert.equal(await title(frame), "Packing list");
    await away(); await none(frame);
  });

  await check("a pointer passing by, a key and a scroll bring nothing", async () => {
    await link(frame, "Packing list").hover(); await page.waitForTimeout(150); await away(); await page.waitForTimeout(900);
    assert.equal(await frame.locator(".link-peek").count(), 0);
    await link(frame, "Packing list").hover(); await page.waitForTimeout(200); await page.keyboard.press("ArrowDown"); await page.waitForTimeout(900);
    assert.equal(await frame.locator(".link-peek").count(), 0);
    await away();
  });

  await check("a to-do is ticked from the card, and Undo puts it back", async () => {
    await link(frame, "Packing list").hover(); await shown(frame, "Packing list");
    await frame.locator(".link-peek .mini-check", { hasText: "Rain jackets" }).click();
    await until("ticked", async () => /- \[x\] Rain jackets/.test(await textOf("Packing list")));
    await frame.waitForFunction(() => document.querySelector(".link-peek .md-task")?.classList.contains("done"));
    assert.match(await frame.locator(".links-notice p").textContent(), /Ticked “Rain jackets” in “Packing list”\./);
    await snap(page, "ticked-light");
    await frame.locator(".links-notice button", { hasText: "Undo" }).click();
    await until("back", async () => /- \[ \] Rain jackets/.test(await textOf("Packing list")));
    await away(); await none(frame);
  });

  await check("reading on in the card, and back to where one was", async () => {
    await link(frame, "Lake house").hover(); await shown(frame, "Lake house booking");
    await snap(page, "table-light");
    await frame.locator(".link-peek .peek-text").evaluate((e) => { e.scrollTop = e.scrollHeight; });
    const top = await frame.locator(".link-peek .peek-text").evaluate((e) => e.scrollTop);
    await frame.locator(".link-peek .md-wiki").click();
    await shown(frame, "Lakeside caterer");
    assert.equal(await frame.locator(".preview h1").textContent(), "Team offsite");
    await snap(page, "chain-light");
    await frame.locator('.link-peek [aria-label^="Back to"]').click();
    await shown(frame, "Lake house booking");
    assert.ok(Math.abs(await frame.locator(".link-peek .peek-text").evaluate((e) => e.scrollTop) - top) < 3);
    await away(); await none(frame);
  });

  await check("a link that names a heading starts there, and opens there", async () => {
    await link(frame, "the rules of the house").hover(); await shown(frame, "Lake house booking");
    const off = await frame.evaluate(() => [...document.querySelectorAll(".link-peek h2")].find((h) => h.textContent === "House rules").getBoundingClientRect().top - document.querySelector(".link-peek .peek-text").getBoundingClientRect().top);
    assert.ok(off >= 0 && off < 14, String(off));
    await snap(page, "heading-light");
    await away(); await none(frame);
    const v = await view({ h: 420 });
    await mode(v.frame, "Preview");
    await link(v.frame, "the rules of the house").hover(); await shown(v.frame, "Lake house booking");
    await v.frame.locator(".link-peek button", { hasText: "Open" }).click();
    await v.frame.waitForFunction(() => { const p = document.querySelector(".preview"), h = [...p.querySelectorAll("h2")].find((e) => e.textContent === "House rules"); return !document.querySelector(".link-peek") && h && p.scrollTop > 0 && Math.abs(h.getBoundingClientRect().top - p.getBoundingClientRect().top) < 30; });
    await v.page.close();
  });

  await check("a missing note: said, and made the way its link makes it", async () => {
    await link(frame, "Coach times").hover(); await shown(frame, "Coach times");
    assert.match(await frame.locator(".link-peek .peek-make").textContent(), /No note has this title yet\./);
    await snap(page, "missing-light");
    await frame.locator(".link-peek button", { hasText: "Create it" }).click();
    await frame.waitForSelector('[role="dialog"]:has-text("Coach times"), [role="alertdialog"]:has-text("Coach times")');
    await page.keyboard.press("Escape"); await away(); await none(frame);
    await page.waitForTimeout(400);
  });

  await check("the keyboard: Space opens it and goes in, Tab stays in it, Escape comes back to the link", async () => {
    await link(frame, "Packing list").focus();
    await page.keyboard.press("Space"); await shown(frame, "Packing list");
    assert.equal(await frame.evaluate(() => document.activeElement?.className), "peek-text");
    assert.equal(await frame.locator(".link-peek").getAttribute("role"), "dialog");
    await page.mouse.move(120, 690); await page.waitForTimeout(500);
    assert.equal(await title(frame), "Packing list");
    await snap(page, "keys-light");
    for (let i = 0; i < 9; i++) { await page.keyboard.press("Tab"); assert.ok(await frame.evaluate(() => !!document.activeElement?.closest(".link-peek"))); }
    await page.keyboard.press("Escape"); await none(frame);
    assert.equal(await frame.evaluate(() => document.activeElement?.dataset.to), "Packing list");
    await page.keyboard.press("Space"); await shown(frame, "Packing list");
    await page.keyboard.press("Enter");
    await frame.waitForFunction(() => document.querySelector(".preview h1")?.textContent === "Packing list");
    await none(frame);
  });
  await page.close();

  await check("while writing: Mod+Enter in a link, and the caret is where it was after Escape", async () => {
    const v = await view();
    const ta = v.frame.locator("textarea.body");
    await ta.waitFor();
    await ta.evaluate((e) => { e.focus(); const i = e.value.indexOf("Lakeside caterer") + 3; e.setSelectionRange(i, i); });
    await v.page.keyboard.press("ControlOrMeta+Enter"); await shown(v.frame, "Lakeside caterer");
    await snap(v.page, "write-light");
    await v.page.keyboard.press("Escape"); await none(v.frame);
    assert.ok(await ta.evaluate((e) => document.activeElement === e && e.selectionStart === e.value.indexOf("Lakeside caterer") + 3));
    const before = await ta.inputValue();
    await ta.evaluate((e) => { e.setSelectionRange(20, 20); });
    await v.page.keyboard.press("ControlOrMeta+Enter"); await v.page.waitForTimeout(400);
    assert.equal(await v.frame.locator(".link-peek").count(), 0);
    assert.equal(await ta.inputValue(), before);
    await v.page.close();
  });

  await check("a long press on a touch screen opens it, and letting go opens nothing", async () => {
    const v = await view({ w: 420, h: 700, onPage: async (p) => { const c = await p.context().newCDPSession(p); await c.send("Emulation.setTouchEmulationEnabled", { enabled: true }); } });
    await mode(v.frame, "Preview");
    const c = await v.page.context().newCDPSession(v.page), at = await link(v.frame, "Packing list").boundingBox();
    const points = [{ x: at.x + at.width / 2, y: at.y + at.height / 2 }];
    await c.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points });
    await shown(v.frame, "Packing list");
    await c.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await v.page.waitForTimeout(500);
    assert.equal(await title(v.frame), "Packing list");
    assert.equal(await v.frame.locator(".preview h1").textContent(), "Team offsite");
    await snap(v.page, "touch-light");
    await v.frame.locator('.link-peek [aria-label="Close"]').click(); await none(v.frame);
    await v.page.close();
  });

  await check("narrow, low, dark, and beside the other bars", async () => {
    for (const [name, o, how, words] of [
      ["narrow-300", { w: 300, h: 620 }, "Preview", "Lake house"], ["narrow-dark", { w: 340, h: 620, theme: "dark" }, "Preview", "Packing list"],
      ["low", { w: 700, h: 360 }, "Preview", "Lakeside"], ["wide-dark", { theme: "dark" }, "Preview", "Lake house"], ["missing-dark", { theme: "dark" }, "Preview", "Coach times"],
      ["split-dark", { theme: "dark", settings: { ...on, labsFormat: true, labsLiveMarks: true, labsPictures: true } }, "Split", "Packing list"], ["above-light", { h: 480 }, "Preview", "what is packed"], ["empty-light", {}, "Preview", "Empty one"],
    ]) {
      const v = await view(o);
      await mode(v.frame, how);
      await link(v.frame, words).scrollIntoViewIfNeeded();
      await v.page.waitForTimeout(200);
      await link(v.frame, words).hover();
      await v.frame.waitForSelector(".link-peek[data-ready]");
      await clear(v.frame, words);
      await snap(v.page, name);
      await v.page.close();
    }
  });

  await check("reduced motion: it is there at once", async () => {
    const v = await view({ onPage: (p) => p.emulateMedia({ reducedMotion: "reduce" }) });
    await mode(v.frame, "Preview");
    await link(v.frame, "Packing list").hover(); await shown(v.frame, "Packing list");
    assert.equal(await v.frame.locator(".link-peek").evaluate((e) => getComputedStyle(e).animationName), "none");
    await v.page.close();
  });

  await check("a long title and a note past the listed 200", async () => {
    await make(`# Long links\n\n[[${NOTES[3].split("\n")[0].slice(2).trim()}]] and [[Lakeside caterer]]`);
    for (let i = 0; i < 210; i += 10) await Promise.all(Array.from({ length: 10 }, (_, j) => act("notes.create.v1", { text: `# Filler ${i + j}\n\nWords.` })));
    const v = await view({ params: { noteId: ids["Long links"] } });
    await mode(v.frame, "Preview");
    await link(v.frame, "A very long").hover(); await v.frame.waitForFunction(() => document.querySelector(".link-peek[data-ready] h3")?.textContent.startsWith("A very long"));
    await v.frame.waitForSelector(".link-peek .peek-text"); await clear(v.frame, "A very long"); await snap(v.page, "long-title-light");
    await v.page.mouse.move(120, 690, { steps: 4 }); await none(v.frame);
    await link(v.frame, "Lakeside").hover(); await v.frame.waitForSelector(".link-peek .peek-text"); assert.match(await v.frame.locator(".link-peek .peek-text").textContent(), /cook for twelve/);
    await v.page.close();
  });
} finally { await t.close(); }
done(t.errors);
