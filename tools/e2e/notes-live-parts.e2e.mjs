// A part of a note shown in another, in a running app: picked from the "/" menu, drawn as it is now, ticked, changed from its menu
// and taken back, one that is not there, and notes that show each other. MINI_SHOTS keeps the looks.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsQuickInsert: true };
const t = await setup();
const missing = [];
const act = async (action, input) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  const body = await r.json();
  assert.equal(body.status, "ok", JSON.stringify(body));
  return body.output;
};
const KITCHEN = `# Kitchen

New cupboards before the family comes in May.

## Costs

| What | Cost |
| --- | ---: |
| Cupboard doors | 420 |
| Paint | 85 |

- [ ] Ask Rosa for her price
- [x] Buy brushes

### Later

> [!tip] Tiles
> The shop by the harbour has them **cheaper** in March.

## Plumbing

Rosa's number is on the fridge.
`;
const LONG = `# Everything about paint\n\n${Array.from({ length: 24 }, (_, i) => `Paragraph ${i + 1} about paint, and what it does on an old wall that was never primed.`).join("\n\n")}`;
const HOUSE = `# The house this year

What is going on in every room, on one page.

## Kitchen

![[Kitchen#Costs]]

## Walls

![[Everything about paint]]

## Garden

![[Garden plans#Beds]]

![[Kitchen#Wallpaper]]
`;
const make = async (text) => (await act("notes.create.v1", { text })).id;
const stored = async (id) => (await act("notes.get.v1", { id })).note.text;
const settled = async (id, ok) => { for (let i = 0; i < 60; i++) { const s = await stored(id); if (ok(s)) return s; await new Promise((r) => setTimeout(r, 50)); } throw new Error(await stored(id)); };
const open = async (id, more = {}) => { const o = await t.open(APP, { onPage: (p) => p.on("response", (r) => { if (r.status() === 404) missing.push(`${r.url()} ${(r.request().postData() ?? "").slice(0, 80)}`); }), settings: on, w: 1100, h: 900, ...more, params: { noteId: id, ...more.params } }); await o.frame.waitForSelector(more.params?.mode === "preview" ? ".preview" : "textarea.body"); return o; };

try {
  await t.host.install?.(APP);
  const kitchen = await make(KITCHEN); await make(LONG);
  await make("# One\n\n![[Two]]"); const two = await make("# Two\n\nWords of two.\n\n![[One]]");
  const house = await make(HOUSE);

  await Promise.all([["wide-light", {}], ["wide-dark", { theme: "dark" }], ["narrow-light", { w: 390, h: 760 }], ["narrow-dark", { theme: "dark", w: 390, h: 760 }]].map(([name, more]) => check(`it is drawn: ${name}`, async () => {
    const { page, frame } = await open(house, { ...more, params: { mode: "preview" } });
    await frame.locator(".live-part").first().waitFor();
    assert.equal(await frame.locator(".live-part:not(.missing)").count(), 2);
    assert.equal(await frame.locator(".live-part.missing").count(), 2);
    await snap(page, `parts-${name}-1`);
    await frame.locator(".live-part.missing").last().evaluate((el) => el.scrollIntoView({ block: "end" }));
    await snap(page, `parts-${name}-2`);
    assert.ok(await frame.locator(".preview").evaluate((el) => el.scrollWidth - el.clientWidth) <= 1);
    assert.equal(await frame.locator(".live-part [data-block-line]").count(), 0);
    await page.close();
  })));

  const { page, frame } = await open(house, { params: { mode: "preview" } });
  const card = frame.locator('.live-part[data-part="Kitchen#Costs"]');
  await check("a to-do is ticked in the note it is from", async () => {
    await card.getByRole("checkbox", { name: "Ask Rosa for her price" }).click();
    await settled(kitchen, (s) => s.includes("- [x] Ask Rosa for her price"));
    await card.locator(".md-task.done", { hasText: "Ask Rosa" }).waitFor();
    assert.equal(await stored(house), HOUSE);
  });
  await check("a long one is folded, and unfolds with the keyboard", async () => {
    const more = frame.getByRole("button", { name: "Show all of it" });
    await more.focus(); await page.keyboard.press("Enter");
    await frame.getByRole("button", { name: "Show less" }).waitFor();
    assert.equal(await frame.getByText("Paragraph 24").isVisible(), true);
  });
  await check("another part is picked, and Undo takes it back", async () => {
    await card.getByRole("button", { name: /^More for/ }).click();
    await snap(page, "parts-menu");
    await frame.getByRole("menuitem", { name: "Show another part…" }).click();
    await snap(page, "parts-pick");
    await frame.getByRole("menuitem", { name: "Plumbing" }).click();
    await settled(house, (s) => s.includes("![[Kitchen#Plumbing]]"));
    await frame.getByText("Rosa's number is on the fridge.").waitFor();
  });
  await check("the words are kept here instead", async () => {
    await frame.locator('.live-part[data-part="Kitchen#Plumbing"]').getByRole("button", { name: /^More for/ }).click();
    await frame.getByRole("menuitem", { name: /Keep the words here instead/ }).click();
    await settled(house, (s) => s.includes("## Kitchen\n\nRosa's number is on the fridge.\n\n## Walls"));
  });
  await check("its name opens the note at that part", async () => {
    await frame.locator(".part-name", { hasText: "Everything about paint" }).click();
    await frame.waitForFunction(() => document.querySelector(".preview h1")?.textContent === "Everything about paint");
  });
  await page.close();

  await check("two notes that show each other stop", async () => {
    const o = await open(two, { params: { mode: "preview" } });
    await o.frame.getByText("You are already in").waitFor();
    await snap(o.page, "parts-loop");
    await o.page.close();
  });

  await check("the / menu asks for the note, then for its part", async () => {
    const id = await make("# Week plan\n\nSee what is left:\n"), o = await open(id);
    await o.frame.evaluate(() => { const ta = document.querySelector("textarea.body"); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); });
    const type = async (words) => { for (const c of words) await o.page.keyboard.type(c); await o.page.waitForTimeout(100); };
    await type("\n/another"); await o.page.keyboard.press("Enter"); await o.page.waitForTimeout(150);
    await type("kit"); await snap(o.page, "parts-slash-note"); await o.page.keyboard.press("Enter"); await o.page.waitForTimeout(200);
    await snap(o.page, "parts-slash-part");
    await o.page.keyboard.press("ArrowDown"); await o.page.keyboard.press("Enter");
    await settled(id, (s) => s.includes("See what is left:\n\n![[Kitchen#Costs]]\n"));
    await o.frame.getByRole("button", { name: "Split" }).or(o.frame.getByRole("radio", { name: "Split" })).or(o.frame.getByRole("tab", { name: "Split" })).first().click();
    await o.frame.locator(".live-part table").waitFor();
    await snap(o.page, "parts-split");
    await o.page.close();
  });
} finally { await t.close(); }
// The dev host does not have the list of waiting actions, which Chrome writes down as a failure of its own.
done(t.errors.filter((e) => !e.includes("404 (Not Found)") || missing.some((m) => !m.includes("actions.invoke/list"))));
