// Editor Labs "Go to a part of the file" (labsParts) against a running host: ⌘⇧O over real files, seeing each place, Enter and
// Escape, the More menu, a narrow pane, and the switch off.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const put = (name, text) => { const to = join(t.host.workspace, name); mkdirSync(dirname(to), { recursive: true }); writeFileSync(to, text); };
const para = "We meet in the small hall and keep it short. Bring what you have, even if it is a sketch.\n\n";
const HANDBOOK = `# Volunteer handbook\n\n${para}## Before the day\n\n${para.repeat(4)}### What to bring\n\n${para.repeat(3)}### Getting there\n\n${para.repeat(3)}## On the day\n\n${para.repeat(4)}### Opening the doors\n\n${para.repeat(3)}### The welcome table\n\n${para.repeat(3)}### Questions people ask\n\n${para.repeat(3)}## Afterwards\n\n${para.repeat(3)}### Tidying up\n\n${para.repeat(3)}### Thank-you notes\n\n${para}`;
put("handbook.md", HANDBOOK);
put("src/bookings.ts", `import { db } from "./db";

export interface Booking { id: string; room: string; seats: number }
export type Status = "asked" | "agreed" | "cancelled";

const LIMIT = 80;

export class Bookings {
  private rows = new Map<string, Booking>();

  constructor(private readonly room: string) {}

  add(b: Booking): boolean {
    const fits = (seats: number) => this.taken() + seats <= LIMIT;
    if (!fits(b.seats)) return false;
    this.rows.set(b.id, b);
    return true;
  }

  taken(): number {
    let n = 0;
    for (const b of this.rows.values()) n += b.seats;
    return n;
  }

  onChange = (id: string) => db.touch(this.room, id);
}

export function freeSeats(b: Bookings): number {
  return LIMIT - b.taken();
}

export const label = (s: Status): string => (s === "agreed" ? "Booked" : "Not yet");
`);
put("src/theme.css", ".card { padding: 8px; }\n@media (max-width: 400px) {\n  .card { padding: 4px; }\n}\n");
put("package.json", '{\n  "name": "fair",\n  "scripts": { "build": "vite build" },\n  "dependencies": {}\n}\n');

const panel = (f) => f.locator(".qo.parts:not([data-exit])"); // not the picture of one that fades away
const openFile = async (f, name) => { await f.locator(`.trow[title="${name}"]`).click(); await f.locator(`.tabs [data-on="true"][title="${name}"]`).waitFor(); };
const names = (f) => panel(f).locator(".res .n").allTextContents();
// A line far from what shows is not in the page at all.
const inSight = async (f, text) => await f.locator(".cm-line", { hasText: text }).count() > 0 && f.locator(".cm-line", { hasText: text }).first().evaluate((el) => {
  const l = el.getBoundingClientRect(), p = document.querySelector(".qo.parts")?.getBoundingClientRect(), s = document.querySelector(".cm-scroller").getBoundingClientRect();
  return l.top >= s.top && l.bottom <= s.bottom && !(p && l.bottom > p.top && l.top < p.bottom && l.left + 60 > p.left);
});
const scrollTop = (f) => f.locator(".cm-scroller").evaluate((el) => el.scrollTop);

await check("switch off: the keys and the menu are as they were", async () => {
  const { page, frame } = await t.open("dev.mini.editor", { params: { path: "handbook.md" } });
  await frame.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+Shift+o");
  await page.waitForTimeout(200);
  assert.equal(await panel(frame).count(), 0);
  await frame.getByRole("button", { name: "More", exact: true }).click();
  await frame.getByRole("menuitem", { name: "Find in files" }).waitFor();
  assert.equal(await frame.getByRole("menuitem", { name: /Go to a part/ }).count(), 0);
  await page.close();
});

const { page, frame } = await t.open("dev.mini.editor", { settings: { labsParts: true }, w: 1100, h: 620, params: { path: "handbook.md" } });
await check("headings: moving shows each place, Escape goes back to the caret and scroll", async () => {
  await frame.locator(".cm-line", { hasText: "## Before the day" }).click();
  await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown");
  const before = [await frame.locator(".status").textContent(), await scrollTop(frame)];
  await page.keyboard.press("ControlOrMeta+Shift+o");
  await panel(frame).waitFor();
  assert.equal(await panel(frame).locator('[aria-selected="true"] .n').textContent(), "Before the day");
  assert.equal(await scrollTop(frame), before[1]);
  for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(200);
  assert.ok(await inSight(frame, "Questions people ask"));
  await snap(page, "headings-light");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  assert.deepEqual([await frame.locator(".status").textContent(), await scrollTop(frame)], before);
  await page.keyboard.type("!");
  await frame.locator(".sb.unsaved").waitFor();
  await page.keyboard.press("ControlOrMeta+z");
});
await check("typing filters, Enter goes there and the keyboard is in the text", async () => {
  await page.keyboard.press("ControlOrMeta+Shift+o");
  await panel(frame).locator("input").pressSequentially("thank");
  await page.waitForTimeout(100);
  assert.equal((await names(frame))[0], "Thank-you notes", JSON.stringify(await names(frame)));
  await page.keyboard.press("Enter");
  await page.waitForTimeout(150);
  assert.equal(await panel(frame).count(), 0);
  assert.ok(await inSight(frame, "Thank-you notes"));
  assert.equal(await frame.locator(".cm-activeLine").textContent(), "### Thank-you notes");
  await page.keyboard.press("End"); await page.keyboard.type(" and cards");
  await page.keyboard.press("ControlOrMeta+s");
  await frame.locator(".sb.saved").waitFor();
  assert.match(readFileSync(join(t.host.workspace, "handbook.md"), "utf8"), /### Thank-you notes and cards\n/);
});
await check("from the More menu: functions, classes and types of a TypeScript file", async () => {
  await frame.locator('.trow[title="src"]').click();
  await openFile(frame, "src/bookings.ts");
  await frame.getByRole("button", { name: "More", exact: true }).click();
  await frame.getByRole("menuitem", { name: /Go to a part/ }).waitFor();
  await snap(page, "menu");
  await frame.getByRole("menuitem", { name: /Go to a part/ }).click();
  await panel(frame).waitFor();
  assert.deepEqual(await names(frame), ["Booking", "Status", "Bookings", "constructor", "add", "fits", "taken", "onChange", "freeSeats", "label"]);
  await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown");
  await snap(page, "code-light");
  await panel(frame).locator("input").pressSequentially("ta");
  await snap(page, "code-filter");
  await panel(frame).locator(".res", { hasText: "taken" }).click();
  assert.match(await frame.locator(".cm-activeLine").textContent(), /taken\(\): number/);
});
await check("selectors and keys", async () => {
  await openFile(frame, "src/theme.css");
  await page.keyboard.press("ControlOrMeta+Shift+o");
  await panel(frame).locator(".res").first().waitFor();
  assert.deepEqual(await names(frame), [".card", "@media (max-width: 400px)", ".card"]);
  await page.keyboard.press("Escape");
  await openFile(frame, "package.json");
  await page.keyboard.press("ControlOrMeta+Shift+o");
  await panel(frame).locator(".res").first().waitFor();
  assert.deepEqual(await names(frame), ["name", "scripts", "dependencies"]);
  await page.keyboard.press("Escape");
});
await page.close();

await check("dark, wide", async () => {
  const d = await t.open("dev.mini.editor", { settings: { labsParts: true }, theme: "dark", w: 1100, h: 620, params: { path: "src/bookings.ts", line: 14 } });
  await d.frame.locator('.tabs [data-on="true"][title="src/bookings.ts"]').waitFor();
  await d.page.waitForTimeout(400);
  await d.page.keyboard.press("ControlOrMeta+Shift+o");
  await panel(d.frame).waitFor();
  assert.equal(await panel(d.frame).locator('[aria-selected="true"] .n').textContent(), "fits");
  await snap(d.page, "code-dark");
  await d.page.close();
});
for (const theme of ["light", "dark"]) await check(`narrow, ${theme}: the place stays in sight above the list, at the end of the file too`, async () => {
  const d = await t.open("dev.mini.editor", { settings: { labsParts: true }, theme, w: 420, h: 620, params: { path: "handbook.md", line: 1 } });
  await d.frame.locator('.tabs [data-on="true"][title="handbook.md"]').waitFor();
  await d.page.waitForTimeout(400);
  await d.page.keyboard.press("ControlOrMeta+Shift+o");
  await panel(d.frame).waitFor();
  for (let i = 0; i < 10; i++) {
    await d.page.keyboard.press("ArrowDown");
    if (i === 3) { await d.page.waitForTimeout(150); assert.ok(await inSight(d.frame, "On the day") || await inSight(d.frame, "Opening the doors")); await snap(d.page, `narrow-${theme}`); }
  }
  await d.page.waitForTimeout(150);
  assert.ok(await inSight(d.frame, "Thank-you notes"));
  await d.page.keyboard.press("Enter");
  await d.page.waitForTimeout(150);
  assert.ok(await inSight(d.frame, "Thank-you notes"));
  await d.page.close();
});

await t.close();
done(t.errors);
