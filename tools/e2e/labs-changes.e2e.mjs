// Editor, Labs "See what you changed" (`labsChanges`): marks in the margin since the file was opened, in a real browser.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const ws = t.host.workspace, APP = "dev.mini.editor", on = { labsChanges: true };
mkdirSync(join(ws, "src"));
// biome-ignore lint/suspicious/noTemplateCurlyInString: words typed into a file
const BOOKED = "\nconst left = TABLES - bookings.length - 1;\nconsole.info(`Booked table ${table}, ${left} left`);";
const code = `// Stall bookings for the spring market.
import { read, save } from "./store";

export interface Booking {
  name: string;
  table: number;
  paid: boolean;
}

const TABLES = 24;

/** The first free table, or nothing when the row is full. */
export function freeTable(bookings: Booking[]): number | undefined {
  const taken = new Set(bookings.map((b) => b.table));
  for (let n = 1; n <= TABLES; n++) {
    if (!taken.has(n)) return n;
  }
  return undefined;
}

export async function book(name: string): Promise<Booking> {
  const bookings = await read();
  const table = freeTable(bookings);
  if (table === undefined) throw new Error("Every table is taken.");
  const booking = { name, table, paid: false };
  await save([...bookings, booking]);
  return booking;
}

export async function markPaid(name: string): Promise<void> {
  const bookings = await read();
  await save(bookings.map((b) => (b.name === name ? { ...b, paid: true } : b)));
}
`;
const FILE = "src/bookings.ts";
writeFileSync(join(ws, FILE), code);
writeFileSync(join(ws, "src/long.ts"), Array.from({ length: 10_000 }, (_, i) => (i % 5 ? `  stall(${i}, "row ${i % 7}");` : "// a row")).join("\n"));
const openIt = async (path, o) => {
  const { page, frame } = await t.open(APP, { w: 1100, h: 720, params: { path }, ...o });
  await frame.waitForSelector(".cm-content");
  return { page, frame };
};
const doc = async (f) => (await f.locator(".cm-line").allTextContents()).join("\n");
const counted = (f, n) => (n ? f.waitForSelector(`.ed-changes-count:text-is("${n}")`) : f.waitForFunction(() => !document.querySelector(".ed-changes-count")));
const line = (f, words) => f.locator(`.cm-line:has-text("${words}")`).first();
const edit = async (page, frame) => {
  await line(frame, "const TABLES").click(); await page.keyboard.press("End"); await page.keyboard.press("ArrowLeft"); await page.keyboard.press("Backspace"); await page.keyboard.press("Backspace"); await page.keyboard.type("30");
  await line(frame, "if (table === undefined)").click(); await page.keyboard.press("End"); await page.keyboard.press("Shift+Home"); await page.keyboard.press("Shift+Home"); await page.keyboard.press("Backspace"); await page.keyboard.press("Backspace");
  await line(frame, "await save([...bookings, booking]);").click(); await page.keyboard.press("End"); await page.keyboard.type(BOOKED);
};

try {
  await check("switch off: the margin and the More menu as before", async () => {
    const { page, frame } = await openIt(FILE, { fresh: true });
    await line(frame, "const TABLES").click(); await page.keyboard.press("End"); await page.keyboard.type(" "); await page.waitForTimeout(400);
    assert.equal(await frame.locator(".cm-changes, .cm-change, .ed-changes-count").count(), 0);
    await frame.click('[aria-label="More"]');
    assert.equal(await frame.locator('[role="menuitem"]:has-text("change")').count(), 0);
    await page.keyboard.press("Escape"); await page.keyboard.press("ControlOrMeta+z"); await page.waitForTimeout(700);
    await page.close();
  });

  const { page, frame } = await openIt(FILE, { settings: on });
  await check("marks for added, changed and removed lines, each its own shape", async () => {
    await counted(frame, null);
    await edit(page, frame);
    await counted(frame, "3 changes");
    assert.deepEqual(await frame.evaluate(() => ["added", "changed", "removed"].map((k) => document.querySelectorAll(`.cm-change-${k}`).length)), [2, 1, 1]);
    await page.mouse.move(600, 20);
    await snap(page, "changes-light-wide");
  });

  await check("kept across Save", async () => {
    await page.keyboard.press("ControlOrMeta+s");
    await frame.waitForSelector(".status .sb.saved");
    await counted(frame, "3 changes");
    assert.match(readFileSync(join(ws, FILE), "utf8"), /TABLES = 30/);
  });

  await check("a press on a mark shows what was there; Copy and Put it back, one Undo step", async () => {
    await frame.click(".cm-change-changed");
    await frame.waitForSelector('.ed-was h2:text-is("Line 10 changed")');
    assert.equal(await frame.locator(".ed-was pre").textContent(), "const TABLES = 24;");
    await snap(page, "changes-light-card");
    await frame.click('.ed-was button:has-text("Put it back")');
    assert.match(await doc(frame), /TABLES = 24;/);
    await counted(frame, "2 changes");
    await page.keyboard.press("ControlOrMeta+z");
    assert.match(await doc(frame), /TABLES = 30;/);
    await counted(frame, "3 changes");
    await frame.click(".cm-change-removed");
    await frame.waitForSelector(".ed-was");
    assert.match(await frame.locator(".ed-was pre").textContent(), /if \(table === undefined\) throw/);
    await snap(page, "changes-light-removed");
    await page.keyboard.press("Escape");
    await frame.waitForFunction(() => !document.querySelector(".ed-was"));
    assert.ok(await frame.evaluate(() => document.activeElement?.classList.contains("cm-content")), "back in the text");
  });

  await check("from the keyboard: Alt+F5 goes round, Tab reaches Put it back, Enter does it", async () => {
    await page.keyboard.press("ControlOrMeta+Home");
    const at = async () => { await page.waitForTimeout(150); return frame.locator(".ed-was h2").textContent(); };
    await page.keyboard.press("Alt+F5"); assert.equal(await at(), "Line 10 changed");
    await page.keyboard.press("Alt+F5"); assert.match(await at(), /^1 line removed after line 23/);
    await page.keyboard.press("Alt+F5"); assert.match(await at(), /^Lines 26–27 added/);
    await page.keyboard.press("Shift+Alt+F5"); assert.match(await at(), /^1 line removed/);
    for (let i = 0; i < 8; i++) { await page.keyboard.press("Tab"); if (await frame.evaluate(() => document.activeElement?.textContent === "Put it back")) break; }
    await page.keyboard.press("Enter");
    await page.waitForTimeout(150);
    assert.match(await doc(frame), /const table = freeTable\(bookings\);\n {2}if \(table === undefined\) throw new Error\("Every table is taken."\);\n {2}const booking/);
    await counted(frame, "2 changes");
  });

  await check("More: next change, and start again from here", async () => {
    await frame.click('[aria-label="More"]');
    await page.waitForTimeout(200);
    await snap(page, "changes-light-more");
    await frame.click('[role="menuitem"]:has-text("Start again from here")');
    await counted(frame, null);
    assert.equal(await frame.locator(".cm-change").count(), 0);
  });

  await check("typing in a 10,000-line file stays quick, and far edits stay small", async () => {
    await page.keyboard.press("ControlOrMeta+s"); await frame.waitForSelector(".status .sb.saved");
    await frame.click('.trow:has-text("src")').catch(() => {});
    if (!(await frame.locator('.trow:has-text("long.ts")').count())) await frame.click('.trow:has-text("src")');
    await frame.click('.trow:has-text("long.ts")');
    await frame.waitForSelector('.tab[aria-selected="true"]:has-text("long.ts")');
    await frame.click(".cm-content");
    await page.keyboard.press("ControlOrMeta+End"); await page.keyboard.type("\n// the last row");
    await page.keyboard.press("ControlOrMeta+Home"); await page.keyboard.type("// first\n");
    await counted(frame, "2 changes");
    const slow = await frame.evaluate(async () => {
      const v = document.querySelector(".cm-content"), long = [];
      const o = new PerformanceObserver((l) => { for (const e of l.getEntries()) long.push(e.duration); });
      o.observe({ entryTypes: ["longtask"] });
      v.focus();
      for (let i = 0; i < 60; i++) { document.execCommand("insertText", false, "x"); await new Promise((r) => setTimeout(r, 25)); }
      o.disconnect();
      return Math.max(0, ...long);
    });
    console.log(`       longest task while typing: ${Math.round(slow)} ms`);
    assert.ok(slow < 200, `longest task ${slow} ms`);
  });
  await page.close();

  await check("dark, and narrow", async () => {
    writeFileSync(join(ws, FILE), code);
    const d = await openIt(FILE, { settings: on, theme: "dark" });
    await d.frame.waitForSelector(".cm-content");
    await d.frame.click('.tab button.name:has-text("bookings.ts")');
    await edit(d.page, d.frame); await counted(d.frame, "3 changes");
    await d.page.keyboard.press("Alt+F5"); await d.frame.waitForSelector(".ed-was");
    await snap(d.page, "changes-dark-wide");
    await d.page.keyboard.press("Escape");
    await d.page.keyboard.press("ControlOrMeta+s"); await d.frame.waitForSelector(".status .sb.saved");
    await d.page.close();
    writeFileSync(join(ws, FILE), code);
    const n = await openIt(FILE, { settings: on, w: 420, theme: "light" });
    await n.frame.click('.tab button.name:has-text("bookings.ts")');
    await edit(n.page, n.frame); await counted(n.frame, "3 changes");
    await snap(n.page, "changes-narrow-text");
    await n.frame.click(".cm-change-added");
    await n.frame.waitForSelector(".ed-was");
    await snap(n.page, "changes-narrow");
  });
} finally { await t.close(); }
done(t.errors);
