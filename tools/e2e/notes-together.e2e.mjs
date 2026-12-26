// What a note can hold, all in one note and in a running app: a cover and an icon, a box, a drawing, columns, a part of another
// note, a formula and a diagram. Read, written, alone on the screen and as slides. MINI_SHOTS keeps the looks.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", t = await setup(), missing = [];
const act = async (action, input) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  const body = await r.json();
  assert.equal(body.status, "ok", JSON.stringify(body));
  return body.output;
};
const LISBON = `# A week in Lisbon

> [!tip] Before we go
> The night train sells out **three weeks** ahead.

## Where we sleep

Our sketch of the way from the station:



## Two plans

> [!columns]
> **If it is dry**
>
> - [ ] Castle, early
> - [ ] Boat to Cacilhas
>
> ---
>
> **If it rains**
>
> - [ ] Tile museum
> - [ ] Long lunch

## What it costs

![[Money#Shared]]

Each of us pays $\\frac{420 + 85}{4}$ euros.

## Who does what

\`\`\`mermaid
flowchart LR
  A[Anna books] --> B[Ben pays]
  B --> C[We go]
\`\`\`
`;
const settings = { labsQuickInsert: true, labsFormat: true, labsPictures: true, labsNoteLook: true, labsPrint: true, labsFindInNote: true, labsNoteParts: true };
const open = async (id, more = {}) => { const o = await t.open(APP, { onPage: (p) => p.on("response", (r) => { if (r.status() === 404) missing.push(`${r.url()} ${(r.request().postData() ?? "").slice(0, 80)}`); }), settings, w: 1180, h: 860, ...more, params: { noteId: id, ...more.params } }); await o.frame.waitForSelector(more.params?.mode === "preview" ? ".preview" : "textarea.body"); return o; };

try {
  if (t.host.install) { await t.host.install("dev.mini.files"); await t.host.install(APP); }
  await act("notes.create.v1", { text: "# Money\n\n## Shared\n\n| What | Cost |\n| --- | ---: |\n| Flat | 420 |\n| Trams | 85 |" });
  const { id } = await act("notes.create.v1", { text: LISBON, look: { icon: "🚋", cover: "gradient:dawn" } });
  const text = async () => (await act("notes.get.v1", { id })).note.text;

  const { page, frame } = await open(id);
  await check("the / menu shows ten rows at most, and the rest in place", async () => {
    await frame.evaluate(() => { const ta = document.querySelector("textarea.body"), at = ta.value.indexOf("station:\n\n") + 10; ta.focus(); ta.setSelectionRange(at, at); });
    await page.keyboard.type("/"); await page.waitForTimeout(150);
    const rows = frame.locator('[role="listbox"] [role="option"]');
    assert.ok(await rows.count() <= 10, String(await rows.count()));
    await snap(page, "together-slash");
    assert.ok(await rows.count() > 0, "it is open");
    // Scrolled words are never under the icon.
    const top = await frame.evaluate(() => ({ icon: document.querySelector(".note-top-icon").getBoundingClientRect().bottom, words: document.querySelector("textarea.body").getBoundingClientRect().top, scrolled: document.querySelector("textarea.body").scrollTop }));
    assert.ok(top.scrolled === 0 || top.icon <= top.words + 1, JSON.stringify(top));
    await page.keyboard.press("ArrowUp"); await page.keyboard.press("Enter"); await page.waitForTimeout(150);
    await snap(page, "together-slash-more");
    assert.ok(await rows.count() > 14, String(await rows.count()));
    await page.keyboard.press("Escape"); await page.keyboard.press("Backspace");
  });
  // Pictures are kept by the Files app, which only the real host has (pass --binary, or MINI_E2E_BINARY).
  if (t.host.install) await check("a drawing is made where the caret is", async () => {
    await page.keyboard.type("/draw"); await page.waitForTimeout(150); await page.keyboard.press("Enter");
    const stage = frame.locator(".draw-stage");
    await stage.waitFor();
    const b = await stage.boundingBox(), way = (pts) => pts.map(([x, y]) => [b.x + x, b.y + y]);
    for (const pts of [way([[120, 200], [200, 120], [280, 200], [280, 300], [120, 300], [120, 200]]), way([[300, 260], [420, 230], [560, 280], [700, 220]])]) {
      await page.mouse.move(...pts[0]); await page.mouse.down();
      for (const p of pts.slice(1)) await page.mouse.move(...p, { steps: 8 });
      await page.mouse.up();
    }
    await snap(page, "together-draw");
    await frame.locator(".draw-page").getByRole("button", { name: /^(Done|Add|Add to note|Put in note|Save)/ }).first().click();
    await stage.waitFor({ state: "detached" });
    for (let i = 0; i < 40 && !/station:\n\n!\[/.test(await text()); i++) await page.waitForTimeout(100);
    assert.match(await text(), /station:\n\n!\[[^\]]*\]\([^)]+\)/);
  });
  await check("the More menu shows ten rows at most", async () => {
    await frame.locator('.editor-actions button[aria-label="More"]').click();
    assert.ok(await frame.locator('[role^="menuitem"]').count() <= 10, String(await frame.locator('[role^="menuitem"]').count()));
    await snap(page, "together-more");
    await page.keyboard.press("Escape");
  });
  await check("the writing mode opens and closes with its key", async () => {
    await frame.locator("textarea.body").focus();
    await page.keyboard.press("ControlOrMeta+Shift+Period");
    await frame.locator(".calm-bar").waitFor();
    await page.waitForTimeout(300); await snap(page, "together-calm");
    await page.keyboard.press("Escape");
    await frame.locator(".calm-bar").waitFor({ state: "detached" });
  });
  await check("it is presented with its key: each part a slide, the columns side by side", async () => {
    const was = await text();
    await frame.locator("textarea.body").focus();
    await page.keyboard.press("ControlOrMeta+Shift+Comma");
    await frame.locator(".show-stage").waitFor();
    for (const n of [1, 2, 3, 4, 5]) { await page.waitForTimeout(350); await snap(page, `together-slide-${n}`); await page.keyboard.press("ArrowRight"); }
    await page.keyboard.press("Escape");
    await frame.locator(".show-stage").waitFor({ state: "detached" });
    assert.equal(await text(), was);
  });
  await page.close();

  await Promise.all([["wide-light", {}], ["wide-dark", { theme: "dark" }], ["narrow-light", { w: 390, h: 860 }], ["narrow-dark", { theme: "dark", w: 390, h: 860 }]].map(([name, more]) => check(`it is read: ${name}`, async () => {
    const o = await open(id, { ...more, h: 1900, params: { mode: "preview" } });
    for (const one of [".rich-box", ".md-columns", ".live-part", ".rich-math", ".rich-diagram", ...(t.host.install ? [".preview img[src]"] : [])]) await o.frame.locator(one).first().waitFor();
    await o.page.waitForTimeout(300);
    assert.ok(await o.frame.locator(".preview").evaluate((el) => el.scrollWidth - el.clientWidth) <= 1);
    await snap(o.page, `together-${name}`);
    await o.page.close();
  })));
} finally { await t.close(); }
// The dev host does not have the list of waiting actions, which Chrome writes down as a failure of its own.
done(t.errors.filter((e) => !e.includes("404 (Not Found)") || missing.some((m) => !m.includes("actions.invoke/list"))));
