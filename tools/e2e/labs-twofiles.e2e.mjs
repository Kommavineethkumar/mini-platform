// Editor, Labs "Keep a second file in view" (`labsTwoFiles`): one file beside the one being written, in a real browser.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const ws = t.host.workspace, APP = "dev.mini.editor", on = { labsTwoFiles: true };
mkdirSync(join(ws, "src")); mkdirSync(join(ws, "data"));
writeFileSync(join(ws, "src/rota.ts"), `// Who stands at which stall, and when.
export interface Shift {
  person: string;
  stall: string;
  from: string;
  to: string;
}

const HOUR = 60;

/** Minutes since midnight for a time such as "09:30". */
export function minutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return (h ?? 0) * HOUR + (m ?? 0);
}

export function lengthOf(shift: Shift): number {
  return minutes(shift.to) - minutes(shift.from);
}

/** The shifts of one person, the earliest first. */
export function shiftsOf(all: Shift[], person: string): Shift[] {
  return all
    .filter((s) => s.person === person)
    .sort((a, b) => minutes(a.from) - minutes(b.from));
}
${Array.from({ length: 30 }, (_, i) => `\nexport const stall${i + 1} = { name: "Stall ${i + 1}", people: ${1 + (i % 3)} };`).join("")}
`);
writeFileSync(join(ws, "src/rota.test.ts"), `import { lengthOf, minutes, shiftsOf } from "./rota";

const shifts = [
  { person: "Priya", stall: "Welcome desk", from: "09:00", to: "12:30" },
  { person: "Tomas", stall: "Bread", from: "08:15", to: "11:00" },
  { person: "Priya", stall: "Plants", from: "07:30", to: "08:45" },
];

test("reads a time", () => {
  expect(minutes("09:30")).toBe(570);
});

`);
writeFileSync(join(ws, "data/stalls.json"), `{\n  "bridge": ["Bread", "Cakes"],\n  "gate": ["Plants", "Welcome desk"]\n}\n`);
writeFileSync(join(ws, "market-plan.md"), "# Riverside market\n\nThe van leaves at nine. Priya opens the desk.\n");
writeFileSync(join(ws, "logo.png"), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 255, 254]));

const openTest = async (o) => {
  const { page, frame } = await t.open(APP, { w: 1100, h: 700, params: { path: "src/rota.test.ts" }, ...o });
  await frame.waitForSelector(".cm-content");
  return { page, frame };
};
const menu = async (frame, label) => { await frame.click('[aria-label="More"]'); await frame.click(`[role="menu"] :text("${label}")`); };
const paneWidth = (page, w) => page.evaluate((px) => { document.querySelector("iframe").style.width = `${px}px`; }, w);
const treeRow = (path) => `.trow[data-path="${path}"]`;

try {
  await check("switch off: no kept side and nothing about it in More", async () => {
    const { page, frame } = await openTest({ fresh: true });
    await frame.click('[aria-label="More"]');
    assert.doesNotMatch(await frame.locator('[role="menu"]').textContent(), /beside/i);
    assert.equal(await frame.locator(".two-page").count(), 0);
    await page.close();
  });

  const { page, frame } = await openTest({ settings: on });
  await check("Ctrl and a press on a file keeps it beside, in colour, without a tab", async () => {
    await frame.waitForSelector(treeRow("src/rota.ts"));
    await frame.click(treeRow("src/rota.ts"), { modifiers: ["ControlOrMeta"] });
    await frame.waitForSelector(".two-page .cm-line");
    await frame.waitForFunction(() => document.querySelectorAll(".two-page .cm-line span[class]").length > 10);
    assert.equal(await frame.locator(".tabs .tab").count(), 1);
    const a = await frame.locator(".cm-host").boundingBox(), b = await frame.locator(".two-page").boundingBox();
    assert.ok(Math.abs(a.x + a.width - b.x) < 2, "the two sides meet");
    await snap(page, "two-light-wide");
  });

  await check("writing on the left leaves the kept side where it is, and typing in it changes nothing", async () => {
    await frame.hover(".two-page .cm-scroller");
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(200);
    const top = () => frame.evaluate(() => document.querySelector(".two-page .cm-scroller").scrollTop);
    const at = await top();
    assert.ok(at > 100);
    await frame.click(".cm-host .cm-content");
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type('test("one person, earliest first", () => {');
    assert.equal(await top(), at);
    await frame.click(".two-page .cm-line:nth-child(3)");
    await page.keyboard.type("zzz");
    assert.doesNotMatch(await frame.locator(".two-page .cm-content").textContent(), /zzz/);
    assert.doesNotMatch(await frame.locator(".cm-host .cm-content").textContent(), /zzz/);
  });

  await check("a change on disk shows by itself", async () => {
    const f = join(ws, "src/rota.ts");
    writeFileSync(f, readFileSync(f, "utf8").replace("const HOUR = 60;", "const HOUR = 60; // minutes"));
    await frame.hover(".two-page .cm-scroller");
    for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -400);
    await frame.waitForSelector('.two-page .cm-line:has-text("// minutes")', { timeout: 15000 });
  });

  await check("Swap: the kept file is edited and saved, the other shows its unsaved edits", async () => {
    await frame.hover(".two-page .cm-scroller");
    await page.mouse.wheel(0, 260);
    await page.waitForTimeout(200);
    const first = () => frame.evaluate(() => ["host", "page"].map((k) => { const s = document.querySelector(k === "host" ? ".cm-host .cm-scroller" : ".two-page .cm-scroller"), y = s.getBoundingClientRect().top + 1; return [...s.querySelectorAll(".cm-line")].find((l) => l.getBoundingClientRect().bottom > y)?.textContent; }));
    const before = await first();
    await frame.click('.two-page button:text-is("Swap")');
    await frame.waitForSelector('.tab[aria-selected="true"][title="src/rota.ts"]');
    await frame.waitForSelector(".two-page .two-unsaved");
    assert.match(await frame.locator(".two-page .cm-content").textContent(), /one person, earliest first/);
    await page.waitForTimeout(250);
    assert.equal((await first())[0], before[1], "the file is at the same place on the other side");
    await snap(page, "two-swapped");
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("// checked by Aiko");
    await page.keyboard.press("ControlOrMeta+s");
    await frame.waitForSelector(".status .sb.saved");
    assert.match(readFileSync(join(ws, "src/rota.ts"), "utf8"), /\/\/ checked by Aiko$/);
    assert.doesNotMatch(readFileSync(join(ws, "src/rota.test.ts"), "utf8"), /earliest first/);
  });

  await check("the same file on both sides: what is typed shows on the right", async () => {
    await menu(frame, "Keep this file beside");
    await frame.waitForSelector('.two-page:has-text("Same file")');
    await page.keyboard.type(" on Friday");
    await frame.hover(".two-page .cm-scroller");
    for (let i = 0; i < 8; i++) await page.mouse.wheel(0, 900);
    await frame.waitForSelector('.two-page .cm-line:has-text("checked by Aiko on Friday")');
    await page.keyboard.press("ControlOrMeta+s");
  });

  await check("a tab's menu from the keyboard, and Quick open with Ctrl+Enter", async () => {
    await frame.focus('.tab[data-flip-key="src/rota.test.ts"] .name');
    await page.keyboard.press("Shift+F10");
    await frame.waitForSelector('[role="menu"][aria-label="Tab"]');
    await snap(page, "two-tab-menu");
    await frame.click('[role="menu"] :text("Keep beside")');
    await frame.waitForSelector('.two-page[aria-label^="Kept beside: rota.test.ts"]');
    await page.keyboard.press("ControlOrMeta+p");
    await page.keyboard.type("stalls");
    await frame.waitForSelector('.qo .res:has-text("stalls.json")');
    await snap(page, "two-quick-open");
    await page.keyboard.press("ControlOrMeta+Enter");
    await frame.waitForSelector('.two-page .cm-line:has-text("Welcome desk")');
    assert.equal(await frame.locator(".tabs .tab").count(), 2);
  });

  await check("a picture, and a file that goes and comes back, are said in words", async () => {
    await frame.click(treeRow("logo.png"), { modifiers: ["ControlOrMeta"] });
    await frame.waitForSelector(".two-page :text(\"can't be shown as text\")");
    await snap(page, "two-binary");
    await frame.click(treeRow("market-plan.md"), { modifiers: ["ControlOrMeta"] });
    await frame.waitForSelector('.two-page .cm-line:has-text("The van leaves")');
    renameSync(join(ws, "market-plan.md"), join(ws, "plan-old.md"));
    await frame.waitForSelector('.two-page :text("is not in the folder anymore")', { timeout: 15000 });
    await snap(page, "two-gone");
    renameSync(join(ws, "plan-old.md"), join(ws, "market-plan.md"));
    await frame.waitForSelector(".two-page .two-note", { state: "detached", timeout: 15000 });
  });

  await check("the divider moves with the arrow keys; narrow hides the kept side and wide brings it back", async () => {
    const w = async () => (await frame.locator(".cm-host").boundingBox()).width;
    const a = await w();
    await frame.focus(".beside-bar");
    for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowLeft");
    assert.ok((await w()) < a - 20);
    await page.keyboard.press("Enter");
    await paneWidth(page, 420);
    await frame.waitForSelector(".two-page", { state: "detached" });
    await frame.click('[aria-label="More"]');
    await page.waitForTimeout(250);
    await snap(page, "two-narrow");
    await page.keyboard.press("Escape");
    await paneWidth(page, 1100);
    await frame.waitForSelector(".two-page .cm-line");
  });

  await page.close();
  await check("reopened in dark: the kept file is back", async () => {
    const { page, frame } = await openTest({ settings: on, theme: "dark" });
    await frame.waitForSelector('.two-page .cm-line:has-text("The van leaves")');
    await frame.click(treeRow("src/rota.ts"), { modifiers: ["ControlOrMeta"] });
    await frame.waitForFunction(() => document.querySelectorAll(".two-page .cm-line span[class]").length > 10);
    await frame.hover(".two-page .cm-scroller");
    await page.mouse.wheel(60, 0);
    await page.waitForTimeout(150);
    await snap(page, "two-dark-wide");
    await frame.click('.two-page [aria-label="Close rota.ts beside"]');
    await frame.waitForSelector(".two-page", { state: "detached" });
    await page.close();
  });
} finally { await t.close(); }
// The host answers 400 to reading the picture as text, which is how the Editor learns that it is one.
done(t.errors.filter((e) => !/status of 400/.test(String(e))));
