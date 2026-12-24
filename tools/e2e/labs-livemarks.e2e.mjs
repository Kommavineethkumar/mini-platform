// "Text that looks like what it means" (labs, Notes `labsLiveMarks`) against the real built package and host: the drawn letters
// stand exactly where the text box has its own (compared picture against picture, and place by place), at many widths and text
// sizes, with and without a scroll bar; typing in a 50,000 character note; and every way back to the plain text box.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsLiveMarks: true };
// Chrome started by a script hides scroll bars; here they take room as on Windows.
const launch = chromium.launch.bind(chromium);
chromium.launch = (o) => launch({ ...o, ignoreDefaultArgs: ["--hide-scrollbars"] });
const t = await setup({ chrome: ["--disable-lcd-text"] });
const act = async (action, input) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  const body = await r.json();
  assert.equal(body.status, "ok", JSON.stringify(body));
  return body.output;
};
const value = (frame) => frame.locator("textarea.body").inputValue();
const live = (frame, want = true) => frame.waitForFunction((w) => (document.querySelector("textarea.body")?.dataset.live !== undefined) === w, want);
const letters = (frame) => frame.evaluate(() => document.querySelector(".live-sheet").textContent);
const same = async (frame) => assert.equal(await letters(frame), `${await value(frame)}\n`);

const plan = `# Spring open studio

We open the studio to neighbours on the **first weekend of March**. Maya looks after the guest list, Theo looks after the *lights*, and the studio stays open until nine. #studio/spring

## Before the weekend

- [x] Print the [map of the studio](https://studio.example/map)
- [ ] Ask the bakery next door about bread, see [[Suppliers]]
- [ ] Borrow twelve chairs from the library #errands
- Budget is ~~400~~ 350, kept in \`budget.csv\`

### Who does what

| Name | Looks after |
| --- | --- |
| Maya | Guests and **the door** |
| Theo | Lights, [[Lamp plan]] |

> The rooms open one after another, so nobody has to queue on the stairs.

\`\`\`sh
# print the labels
labels --size a6 guests.csv
\`\`\`

#### Afterwards

1. Return the chairs
2. Thank everyone who helped
`;
const odd = `# Odd letters: *kerned* **AVATAR** To. Wa, "Ty"

**To** and *Wa* AV**AV**AV T\`o\`T V~~A~~V [To](https://a.example/Ty)To #Va, [[AV Ta]]. **«W»**, f**i**, ffi, _Yo_ __Va__ 1**1**1
مرحبا **بالعالم** في [[ملاحظة]] و#tag ثم [رابط](https://a.example) نص طويل نص طويل نص طويل نص طويل نص طويل نص طويل نص طويل
今日は**東京**で会いましょう。\`コード\`と[[ノート]]、そして#tagと[地図](https://a.example/m)。長い文章が続きますので折り返しも確認できますね、もう少しだけ続きます。
👩‍👩‍👧 **👍🏽 yes** 🇮🇹 #trip 🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉
\t- [ ] one\ttab **two**\ttabs\t\t#three
- [x] ${"supercalifragilistic".repeat(12)}**${"expialidocious".repeat(9)}** end
https://a.example/${"path/".repeat(60)}
हिन्दी **में** और ภาษา**ไทย**ที่ไม่มีช่องว่างระหว่างคำและยาวมากพอที่จะขึ้นบรรทัดใหม่ในหน้าต่างแคบ ๆ
> quoted **words**      with   spaces at the end                                                                                                          
- a\u00a0**b**\u00a0c\u200b[[d]] a-b-**c**-d/e/\`f\`/g
`;
const prose = "The Studio plan for the week, with the **names** of the people who bring the chairs, the *lamps* and the bread, see [[Suppliers]] #week. ";
const long = `# Long note\n\n${Array.from({ length: 380 }, (_, i) => (i % 40 === 0 ? `## Part ${i / 40 + 1}` : i % 9 === 0 ? `- [${i % 2 ? "x" : " "}] ${prose}` : `${i + 1}. ${prose}`)).join("\n")}\n`;

/** The box's own letters against the drawn ones, with every colour and line taken off, as two pictures: how many pixels differ. */
async function apart(page, frame) {
  const box = frame.locator(".panes");
  const style = await frame.addStyleTag({ content: `
    .live-sheet, .live-sheet * { color: var(--ink) !important; -webkit-text-stroke: 0 !important; text-decoration: none !important; background: none !important; box-shadow: none !important; }
    .live-sheet > div::before { display: none !important; }
    textarea.body { caret-color: transparent !important; }` });
  const drawn = await box.screenshot({ animations: "disabled" });
  const own = await frame.addStyleTag({ content: "textarea.body[data-live] { -webkit-text-fill-color: var(--ink) !important; } .live-layer { visibility: hidden !important; }" });
  const plain = await box.screenshot({ animations: "disabled" });
  for (const s of [style, own]) await s.evaluate((el) => el.remove());
  if (process.env.DUMP) { const { writeFileSync } = await import("node:fs"); globalThis.k = (globalThis.k ?? 0) + 1; writeFileSync(`/tmp/d${globalThis.k}a.png`, drawn); writeFileSync(`/tmp/d${globalThis.k}b.png`, plain); }
  return page.evaluate(async ([a, b]) => {
    const read = async (src) => { const i = new Image(); i.src = `data:image/png;base64,${src}`; await i.decode(); const c = new OffscreenCanvas(i.width, i.height).getContext("2d"); c.drawImage(i, 0, 0); return { w: i.width, h: i.height, d: c.getImageData(0, 0, i.width, i.height).data }; };
    const x = await read(a), y = await read(b), { w, h } = x;
    const inked = ({ d }) => { const on = new Uint8Array(w * h); for (let i = 0; i < on.length; i++) on[i] = Math.abs(d[i * 4] - d[0]) + Math.abs(d[i * 4 + 1] - d[1]) + Math.abs(d[i * 4 + 2] - d[2]) > 180 ? 1 : 0; return on; };
    const p = inked(x), q = inked(y);
    let ink = 0, alone = 0;
    const near = (on, i) => { for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (on[i + dy * w + dx]) return true; return false; };
    for (let i = w + 1; i < p.length - w - 1; i++) { if (q[i]) ink++; if ((p[i] && !near(q, i)) || (q[i] && !near(p, i))) alone++; }
    return { alone, ink };
  }, [drawn.toString("base64"), plain.toString("base64")]);
}
/** Every letter of every row against the same row in one piece: the furthest any of them stands from its place, in pixels. */
const drift = (frame) => frame.evaluate(() => {
  const sheet = document.querySelector(".live-sheet"), rows = [...sheet.children], twin = document.createElement("div");
  twin.className = "live-twin"; twin.append(...rows.map((r) => { const d = document.createElement("div"); d.textContent = r.textContent; return d; })); sheet.append(twin);
  const places = (el) => { const out = [], walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), at = el.getBoundingClientRect(); for (let n = walk.nextNode(); n; n = walk.nextNode()) for (let i = 0; i < n.length; i++) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); const b = r.getBoundingClientRect(); out.push([b.left - at.left, b.top - at.top]); } return out; };
  let far = 0, count = 0;
  rows.forEach((r, k) => { const a = places(r), b = places(twin.children[k]); a.forEach((p, i) => { count++; far = Math.max(far, Math.abs(p[0] - b[i][0]), Math.abs(p[1] - b[i][1])); }); });
  twin.remove();
  return { far, count, bare: rows.filter((r) => !r.firstElementChild && /\*\*|\[\[|\]\(/.test(r.textContent)).length };
});
/** A press on a drawn letter, asked of the text box: does the caret go where that letter is in the note? */
const presses = (frame, step = 7) => frame.evaluate((by) => {
  const ta = document.querySelector("textarea.body"), box = ta.getBoundingClientRect(), wrong = [];
  let at = 0, asked = 0;
  for (const row of document.querySelector(".live-sheet").children) {
    const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) for (let i = 0; i < n.length; i++, at++) {
      if (at % by || !/[a-zA-Z0-9]/.test(n.data[i])) continue;
      const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1);
      const b = r.getBoundingClientRect();
      if (b.width < 3 || b.top < box.top + 2 || b.bottom > box.bottom - 2) continue;
      const hit = document.caretPositionFromPoint(b.left + b.width * 0.25, b.top + b.height / 2);
      asked++;
      if (hit?.offsetNode !== ta || hit.offset !== at) wrong.push([at, hit?.offset, row.textContent.slice(0, 30)]);
    }
  }
  return { asked, wrong };
}, step);

try {
  await t.host.install?.(APP);
  await act("notes.create.v1", { text: "# Suppliers\n\nBread, chairs and lamps." });
  const { id } = await act("notes.create.v1", { text: plan });
  const { id: oddId } = await act("notes.create.v1", { text: odd });
  const { id: longId } = await act("notes.create.v1", { text: long });

  await check("off: the text box is all there is", async () => {
    const { page, frame } = await t.open(APP, { params: { noteId: id }, w: 1100, h: 760 });
    await frame.waitForSelector("textarea.body");
    assert.equal(await frame.locator(".live-layer, textarea[data-live]").count(), 0);
    await snap(page, "off-light");
    await page.close();
  });
  await check("light and dark, wide and narrow", async () => {
    for (const [theme, w] of [["light", 1100], ["dark", 1100], ["light", 380], ["dark", 380]]) {
      const { page, frame } = await t.open(APP, { params: { noteId: id }, settings: on, theme, w, h: 860 });
      await live(frame); await same(frame);
      await snap(page, `${w === 380 ? "narrow" : "wide"}-${theme}`);
      await page.close();
    }
  });
  await check("the drawn letters are the box's letters, dot for dot, at every width and text size", async () => {
    const { page, frame } = await t.open(APP, { params: { noteId: oddId }, settings: on, w: 1100, h: 860 });
    await live(frame); await same(frame);
    let ink = 0, asked = 0, worst = 0, bare = 0;
    for (const [what, opts] of [["1100", {}], ["1037", { w: 1037 }], ["700", { w: 700 }], ["380", { w: 380 }], ["larger text", { w: 900, scale: 1.3 }], ["smaller text", { w: 900, scale: 0.9 }]]) {
      await page.locator("#frame").evaluate((f, w) => { f.style.width = `${w}px`; }, opts.w ?? 1100);
      await frame.evaluate((s) => document.documentElement.style.setProperty("--text-scale", s), String(opts.scale ?? 1));
      await page.waitForTimeout(400);
      await live(frame);
      const d = await drift(frame);
      worst = Math.max(worst, d.far); bare += d.bare;
      assert.ok(d.far < 1, `${what}: ${JSON.stringify(d)}`);
      for (const part of [0, 0.5, 1]) {
        await frame.locator("textarea.body").evaluate((ta, p) => { ta.scrollTop = p * (ta.scrollHeight - ta.clientHeight); }, part);
        await page.waitForTimeout(80);
        const r = await apart(page, frame), press = await presses(frame);
        ink += r.ink; asked += press.asked;
        assert.ok(r.ink > 1000 && press.asked > 20, `nothing to compare at ${what}`);
        assert.deepEqual(press.wrong, [], what);
        assert.ok(r.alone <= r.ink / 5000, `${what}, ${part} of the way down: ${r.alone} of ${r.ink} dots of ink stand alone`);
      }
    }
    await snap(page, "odd-letters");
    console.log(`    ${ink} dots of ink and ${asked} presses compared; the furthest letter is ${worst.toFixed(3)} px from its place; lines drawn in one piece: ${bare}`);
    await page.close();
  });
  await check("scrolled, split, and with the find bar's marks: the drawn letters stay on the box's", async () => {
    const { page, frame } = await t.open(APP, { params: { noteId: longId }, settings: { ...on, labsFindInNote: true }, w: 1100, h: 760 });
    await live(frame);
    await frame.click("textarea.body");
    await page.mouse.wheel(0, 9000);
    await page.waitForTimeout(400);
    const at = () => frame.evaluate(() => [document.querySelector("textarea.body").scrollTop, document.querySelector(".live-layer").scrollTop]);
    let [a, b] = await at();
    assert.ok(a > 5000 && a === b, `${a} ${b}`);
    assert.deepEqual((await presses(frame, 5)).wrong, []);
    await page.keyboard.press("Control+End"); await page.waitForTimeout(200);
    [a, b] = await at(); assert.ok(a > 9000 && a === b, `${a} ${b}`);
    await live(frame);
    assert.deepEqual((await presses(frame, 3)).wrong, []);
    await frame.click('[aria-label="Editor mode"] >> text=Split');
    await page.waitForTimeout(700);
    await live(frame); await same(frame);
    assert.deepEqual((await presses(frame, 5)).wrong, []);
    await snap(page, "split-light");
    await frame.click('[aria-label="Editor mode"] >> text=Write');
    await live(frame);
    await page.keyboard.press("Control+f"); await page.keyboard.type("chairs");
    await frame.waitForSelector(".find-count:has-text(' of ')");
    await snap(page, "find-light");
    await page.close();
  });

  await check("typing, Undo, Enter and pasting are drawn at once; what changes a line below is redrawn too", async () => {
    const { page, frame } = await t.open(APP, { params: { noteId: id }, settings: on, w: 1100, h: 760 });
    await live(frame);
    const look = (n) => frame.evaluate((k) => document.querySelector(".live-sheet").children[k].className, n);
    await frame.click("textarea.body");
    await page.keyboard.press("Control+Home");
    await page.keyboard.type("Hello **you**"); await page.keyboard.press("Enter");
    await same(frame);
    assert.deepEqual([await look(0), await look(1)], ["h1", "h1"]);
    await page.keyboard.type("```"); await page.keyboard.press("Enter");
    await same(frame);
    assert.deepEqual([await look(1), await look(2), await look(4)], ["code first", "code", "code"]);
    for (let i = 0; i < 40 && (await value(frame)) !== plan; i++) await page.keyboard.press("Control+z");
    assert.equal(await value(frame), plan);
    await same(frame);
    assert.deepEqual([await look(0), await look(2), await look(4)], ["h1", "", "h2"]);
    await page.waitForTimeout(1200);
    await page.close();
  });

  await check("words being composed show at once, underlined, and stay when they are done", async () => {
    const { page, frame } = await t.open(APP, { params: { noteId: id }, settings: on, w: 1100, h: 760 });
    await live(frame);
    await frame.click("textarea.body");
    await frame.locator("textarea.body").evaluate((ta) => { const at = ta.value.indexOf("neighbours"); ta.setSelectionRange(at, at); });
    const cdp = await page.context().newCDPSession(page);
    const say = async (text) => { await cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length }); await page.waitForTimeout(60); };
    for (const w of ["に", "にほ", "日本"]) { await say(w); await same(frame); assert.equal(await frame.locator(".live-sheet .ime").textContent(), w); }
    await snap(page, "composing-light");
    await cdp.send("Input.insertText", { text: "日本" }); await page.waitForTimeout(100);
    await same(frame);
    assert.equal(await frame.locator(".live-sheet .ime").count(), 0);
    assert.ok((await value(frame)).includes("to 日本neighbours"));
    await page.keyboard.press("Control+z"); await page.waitForTimeout(1200);
    await page.close();
  });

  await check("a 50,000 character note: a key costs about as much as before", async () => {
    const typing = (frame, at, key) => frame.locator("textarea.body").evaluate(async (ta, [from, k]) => {
      ta.focus({ preventScroll: true }); ta.setSelectionRange(from, from);
      const took = [];
      // From the key to everything laid out, the measuring before the next paint included.
      for (let i = 0; i < 60; i++) {
        let t1 = 0; requestAnimationFrame(() => { t1 = performance.now(); });
        const t0 = performance.now(); document.execCommand("insertText", false, k); document.body.offsetHeight; const key = performance.now() - t0;
        const frame = await new Promise((r) => requestAnimationFrame(() => { document.body.offsetHeight; r(performance.now() - t1); }));
        took.push(key + frame); await new Promise((r) => setTimeout(r, 5));
      }
      for (let i = 0; i < 60; i++) document.execCommand("delete");
      took.sort((a, b) => a - b);
      return { mid: took[30], worst: took[59] };
    }, [at, key]);
    const say = (r) => `${r.mid.toFixed(1)} ms (worst ${r.worst.toFixed(1)})`;
    const { page, frame } = await t.open(APP, { params: { noteId: longId }, w: 1100, h: 680 });
    await frame.waitForSelector("textarea.body");
    const size = (await value(frame)).length;
    assert.ok(size > 50_000);
    const before = await typing(frame, 1200, "a");
    await page.waitForTimeout(1200); await page.close();
    const v = await t.open(APP, { params: { noteId: longId }, settings: on, w: 1100, h: 680 });
    await live(v.frame);
    const after = await typing(v.frame, 1200, "a"), late = await typing(v.frame, size - 300, "a");
    await same(v.frame);
    const fence = await v.frame.locator("textarea.body").evaluate((ta) => {
      ta.setSelectionRange(0, 0);
      const t0 = performance.now(); document.execCommand("insertText", false, "```\n"); document.body.offsetHeight; const took = performance.now() - t0;
      document.execCommand("undo"); return took;
    });
    await same(v.frame);
    console.log(`    ${size} characters. A key: ${say(before)} without; ${say(after)} with, ${say(late)} at the end; opening a code block over all of it: ${fence.toFixed(1)} ms`);
    assert.ok(after.mid < before.mid + 8 && late.mid < before.mid + 8, "typing is slower");
    await v.page.waitForTimeout(1500);
    await live(v.frame);
    const d = await drift(v.frame);
    console.log(`    ${d.count} letters, the furthest ${d.far.toFixed(3)} px from its place, ${d.bare} lines in one piece`);
    assert.ok(d.far < 1);
    await v.page.close();
  });

  await check("forced colours and paper: the box paints its own letters and nothing is drawn over it", async () => {
    const { page, frame } = await t.open(APP, { params: { noteId: id }, settings: on, w: 1100, h: 760 });
    await live(frame);
    const seen = () => frame.evaluate(() => [getComputedStyle(document.querySelector("textarea.body")).webkitTextFillColor, getComputedStyle(document.querySelector(".live-sheet > div")).visibility]);
    assert.deepEqual(await seen(), ["rgba(0, 0, 0, 0)", "visible"]);
    for (const media of [{ forcedColors: "active" }, { forcedColors: "none", media: "print" }]) {
      await page.emulateMedia(media);
      const [fill, drawn] = await seen();
      assert.ok(fill !== "rgba(0, 0, 0, 0)" && drawn === "hidden", JSON.stringify([media, fill, drawn]));
      if (media.forcedColors === "active") await snap(page, "forced");
    }
    await page.emulateMedia({ forcedColors: "none", media: "screen" });
    assert.deepEqual(await seen(), ["rgba(0, 0, 0, 0)", "visible"]);
    await page.close();
  });

  await check("contrast: words 4.5:1 or more, marks 3:1 or more, also where words are chosen", async () => {
    for (const theme of ["light", "dark"]) {
      const { page, frame } = await t.open(APP, { params: { noteId: id }, settings: on, theme, w: 1100, h: 860 });
      await live(frame);
      const seen = await frame.evaluate(() => {
        const c = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
        const dot = (...colours) => { c.clearRect(0, 0, 1, 1); for (const k of colours) { c.fillStyle = k; c.fillRect(0, 0, 1, 1); } return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); };
        const lum = (rgb) => { const [r, g, b] = rgb.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
        const ground = getComputedStyle(document.querySelector(".editor")).backgroundColor, out = {};
        const chosen = getComputedStyle(document.querySelector("textarea.body"), "::selection").backgroundColor;
        for (const el of document.querySelectorAll(".live-sheet > div, .live-sheet span")) {
          if (![...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) continue;
          const grounds = [ground];
          for (let p = el; p && !p.classList.contains("live-sheet"); p = p.parentElement) { grounds.splice(1, 0, getComputedStyle(p).backgroundColor); if (p.classList.contains("code")) grounds.splice(1, 0, getComputedStyle(p, "::before").backgroundColor); }
          const cs = getComputedStyle(el), key = el.closest(".m, .n") ? "marks" : `${el.closest(".live-sheet > div").className}/${el.className}`;
          const r = ratio(dot(...grounds, cs.color), dot(...grounds)), s = ratio(dot(...grounds, chosen, cs.color), dot(...grounds, chosen));
          const was = out[key] ?? [99, 99]; out[key] = [Math.min(was[0], r), Math.min(was[1], s)];
        }
        return out;
      });
      const low = Object.entries(seen).filter(([k, [r]]) => r < (k === "marks" ? 3 : 4.5));
      const words = Object.entries(seen).filter(([k]) => k !== "marks").map(([k, v]) => [k, ...v]);
      const least = (i) => words.reduce((a, b) => (b[i] < a[i] ? b : a));
      console.log(`    ${theme}: marks ${seen.marks.map((v) => v.toFixed(2)).join(", chosen ")}; words at least ${least(1)[1].toFixed(2)} (${least(1)[0]}), chosen ${least(2)[2].toFixed(2)} (${least(2)[0]})`);
      assert.deepEqual(low, []);
      await frame.locator("textarea.body").evaluate((ta) => { ta.focus(); ta.setSelectionRange(60, 420); });
      await snap(page, `chosen-${theme}`);
      await page.close();
    }
  });

  await check("a browser that does not space letters across pieces, and rounds lines another way: both are put right", async () => {
    // Room at the end of a piece makes Chrome shape each on its own, as Safari does. And each line stands a 64th of a pixel
    // taller than the box's (24.89), as in a browser that rounds a line's height its own way.
    const other = async (noteId) => {
      const v = await t.open(APP, { params: { noteId }, settings: on, w: 1100, h: 860 });
      await live(v.frame);
      await v.frame.addStyleTag({ content: ".live-sheet span:not(.live-try) { padding-right: .016px; } .live-sheet > div { line-height: 24.91px; }" });
      await v.frame.evaluate(() => document.documentElement.style.setProperty("--text-scale", "1.01"));
      await v.page.waitForTimeout(1200);
      await live(v.frame);
      return v;
    };
    const { page, frame } = await other(oddId);
    const put = await frame.locator('.live-sheet span[style*="margin"]').count(), d = await drift(frame);
    console.log(`    ${put} places put right; the furthest letter ${d.far.toFixed(3)} px from its place; lines drawn in one piece: ${d.bare}`);
    assert.ok(put > 3 && d.far < 1);
    const v = await other(longId);
    await v.frame.locator("textarea.body").evaluate((ta) => { ta.scrollTop = ta.scrollHeight - ta.clientHeight - 60; });
    await v.page.waitForTimeout(500); await live(v.frame);
    const rows = await v.frame.evaluate(() => document.querySelector(".live-layer").scrollTop - document.querySelector("textarea.body").scrollTop), press = await presses(v.frame, 3);
    console.log(`    ${rows.toFixed(2)} px taken out near the end of a long note`);
    assert.ok(Math.abs(rows) > 3 && press.asked > 30); assert.deepEqual(press.wrong, []);
    await v.page.close();
    await page.close();
  });
} finally {
  await t.close();
}
done(t.errors);
