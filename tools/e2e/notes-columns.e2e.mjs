// Text in columns, in a running app: made from the "/" menu and with "Turn into", drawn side by side and one under the other
// where there is no room, its widths and one more column from its menu. MINI_SHOTS keeps the looks.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", t = await setup(), missing = [];
const act = async (action, input) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  const body = await r.json();
  assert.equal(body.status, "ok", JSON.stringify(body));
  return body.output;
};
const TRIP = `# Two ways to Lisbon

> [!columns]
> ## By train
>
> Slower, and you see the coast.
>
> - [ ] Book the night train
> - [x] Find the timetable
>
> ---
>
> ## By plane
>
> Two hours, and a bus at each end.
>
> > [!warning]
> > One bag only.

Either way we are there on Friday.

> [!columns|1:2:1]
> **Morning**
>
> Castle
>
> ---
>
> **Afternoon**
>
> | Where | Cost |
> | --- | ---: |
> | Tile museum | 8 |
> | Tram 28 | 3 |
>
> ---
>
> **Evening**
>
> Fado, if anyone is awake
`;
const make = async (text) => (await act("notes.create.v1", { text })).id;
const stored = async (id) => (await act("notes.get.v1", { id })).note.text;
const settled = async (id, ok) => { for (let i = 0; i < 60; i++) { const s = await stored(id); if (ok(s)) return s; await new Promise((r) => setTimeout(r, 50)); } throw new Error(JSON.stringify(await stored(id))); };
const open = async (id, more = {}) => { const o = await t.open(APP, { onPage: (p) => p.on("response", (r) => { if (r.status() === 404) missing.push(`${r.url()} ${(r.request().postData() ?? "").slice(0, 80)}`); }), settings: { labsQuickInsert: true, labsFormat: true }, w: 1100, h: 860, ...more, params: { noteId: id, ...more.params } }); await o.frame.waitForSelector(more.params?.mode === "preview" ? ".preview" : "textarea.body"); return o; };
const tops = (l) => l.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));

try {
  await t.host.install?.(APP);
  const trip = await make(TRIP);
  await Promise.all([["wide-light", {}], ["wide-dark", { theme: "dark" }], ["narrow-light", { w: 390, h: 760 }], ["narrow-dark", { theme: "dark", w: 390, h: 760 }]].map(([name, more]) => check(`it is drawn: ${name}`, async () => {
    const { page, frame } = await open(trip, { ...more, params: { mode: "preview" } });
    await frame.locator(".md-columns").first().waitFor();
    const at = await tops(frame.locator(".md-columns").first().locator(".column"));
    assert.equal(at.length, 2);
    assert.equal(at[0] === at[1], name.startsWith("wide"), at.join());
    assert.ok(await frame.locator(".preview").evaluate((el) => el.scrollWidth - el.clientWidth) <= 1);
    await snap(page, `columns-${name}`);
    await page.close();
  })));

  const { page, frame } = await open(trip, { params: { mode: "preview" } }), first = frame.locator(".md-columns").first();
  await check("a to-do in a column is ticked", async () => {
    await first.getByRole("checkbox", { name: "Book the night train" }).click();
    await settled(trip, (s) => s.includes("> - [x] Book the night train"));
  });
  await check("one is made wider with the keyboard, and the same again", async () => {
    await first.getByRole("button", { name: "Change these columns" }).focus();
    await page.keyboard.press("Enter");
    await frame.locator(".mi", { hasText: "First one wider" }).waitFor();
    await snap(page, "columns-menu");
    await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter");
    await settled(trip, (s) => s.includes("> [!columns|2:1]\n"));
    const wide = await first.locator(".column").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
    assert.ok(wide[0] > wide[1] * 1.8, wide.join());
    await page.keyboard.press("Enter"); await page.keyboard.press("Home"); await page.keyboard.press("Enter");
    await settled(trip, (s) => s.includes("> [!columns]\n> ## By train"));
  });
  await check("a column is added at the end", async () => {
    await first.hover(); await first.getByRole("button", { name: "Change these columns" }).click();
    await frame.getByRole("menuitem", { name: "Add a column" }).click();
    await settled(trip, (s) => s.includes("> > One bag only.\n>\n> ---\n>\n> New column\n\nEither way"));
    assert.equal(await first.locator(".column").count(), 3);
    await snap(page, "columns-three");
  });
  await page.close();

  await check("the / menu writes them, and the caret is in the first", async () => {
    const id = await make("# Plan\n\n"), o = await open(id);
    const type = async (words) => { for (const c of words) await o.page.keyboard.type(c); await o.page.waitForTimeout(100); };
    await o.frame.evaluate(() => { const ta = document.querySelector("textarea.body"); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); });
    await type("/col"); await snap(o.page, "columns-slash"); await o.page.keyboard.press("Enter"); await type("Left");
    for (let i = 0; i < 4; i++) await o.page.keyboard.press("ArrowDown");
    await o.page.keyboard.press("End"); await type("Right");
    await settled(id, (s) => s.includes("> [!columns]\n> Left\n>\n> ---\n>\n> Right"));
    await o.page.close();
  });
  await check("Turn into puts chosen lines side by side", async () => {
    const id = await make("# Week\n\n## Mon\n\nSwim\n\n## Tue\n\nRest"), o = await open(id);
    await o.frame.evaluate(() => { const ta = document.querySelector("textarea.body"); ta.focus(); ta.setSelectionRange(8, 8); });
    await o.page.keyboard.press("Control+Shift+End");
    const turn = o.frame.getByRole("button", { name: /Turn into/ }).first();
    await turn.waitFor(); await turn.click();
    await o.frame.getByText("Columns", { exact: true }).click();
    await settled(id, (s) => s === "# Week\n\n> [!columns]\n> ## Mon\n>\n> Swim\n>\n> ---\n>\n> ## Tue\n>\n> Rest");
    await snap(o.page, "columns-turned");
    await o.page.close();
  });
} finally { await t.close(); }
// The dev host does not have the list of waiting actions, which Chrome writes down as a failure of its own.
done(t.errors.filter((e) => !e.includes("404 (Not Found)") || missing.some((m) => !m.includes("actions.invoke/list"))));
