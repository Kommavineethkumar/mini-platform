// Live Pair checks: two real apps, the shell's sidebar, its palette and the Labs switch.
import { assert, boot, installForMe, labIsOn, openLabs, openLibrary, reload, run, setLab, shot } from "./lib.mjs";

const s = await boot();
const { page } = s;

async function install(app, open) {
  await openLibrary(page);
  await page.getByPlaceholder("Search library").fill(app);
  await page.getByRole("button", { name: `Install ${app}`, exact: true }).first().click();
  await installForMe(page);
  await page.getByRole("button", { name: `Open ${app}`, exact: true }).waitFor();
  await page.getByRole("button", { name: open ? `Open ${app}` : "Done", exact: true }).click();
}
const icon = (id) => page.locator(`.app-btn[data-app-id="dev.mini.${id}"]:visible`);
const box = async (id) => {
  const b = await icon(id).boundingBox();
  assert(b, `no icon ${id}`);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
async function hold(from, to) {
  const a = await box(from), b = await box(to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
}
const target = page.locator("[data-pair-target]");
// A hidden column can keep its frame mounted. Check the actual stage and stable item ids, not frame counts.
const panes = page.locator('section.pane[data-mini-region="shell.pane"]:visible');
const ids = () => panes.evaluateAll((els) => els.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left).map((el) => el.dataset.pane));
const expectStage = async (names) => {
  await page.waitForFunction((want) => {
    const els = [...document.querySelectorAll('section.pane[data-mini-region="shell.pane"]')].filter((el) => el.offsetWidth && el.offsetHeight).sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
    return els.length === want.length && els.every((el, i) => el.getAttribute("aria-label")?.split(" · ")[0] === want[i]);
  }, names);
  return ids();
};
const restore = () => page.getByRole("option").filter({ hasText: "Restore Pair split" });
async function findRestore() {
  await page.getByRole("button", { name: /^Search, open or ask/ }).first().click();
  const input = page.getByRole("combobox", { name: "Search, open or ask" });
  await input.fill("restore pair");
  await page.waitForFunction(() => document.querySelector('[role="combobox"][aria-label="Search, open or ask"]')?.value === "restore pair");
}
async function off(fresh = false) {
  await icon("files").click();
  await page.locator('section.pane[aria-label^="Files"]:visible').waitFor();
  const before = fresh ? await expectStage(["Files"]) : await ids();
  await hold("notes", "files");
  const n = await target.count();
  await page.mouse.up();
  assert(n === 0, "drop highlight with Pair off");
  assert(String(await ids()) === String(before), "drop changed the active pane with Pair off");
  await findRestore();
  assert(!(await restore().count()), "palette offered Restore Pair split with Pair off");
  // Escape first clears the query (and any app scope); wait until the palette itself is gone.
  const input = page.getByRole("combobox", { name: "Search, open or ask" });
  for (let i = 0; i < 3 && await input.isVisible(); i++) await page.keyboard.press("Escape");
  await input.waitFor({ state: "hidden" });
}

try {
  await install("Notes", false);
  await install("Files", true);
  await expectStage(["Files"]);
} catch (e) { await s.close(); throw e; }

let pairIds;
await run("pair", s, [
  ["off: dragging does not split or highlight, and the palette cannot restore a split", async () => {
    await openLabs(page);
    assert(!(await labIsOn(page, "Pair")), "Pair was on in a fresh profile");
    await off(true);
  }],
  ["on: drag highlights only the other app; Escape cancels without splitting", async () => {
    await setLab(page, "Drag two apps together", true);
    assert(await labIsOn(page, "Pair"), "Pair not on");
    await icon("files").click();
    const before = await expectStage(["Files"]);
    await hold("notes", "files");
    try {
      await target.waitFor();
      assert(await target.getAttribute("data-app-id") === "dev.mini.files", "Files not highlighted");
      await shot(page, "pair-on-hover");
    } finally { await page.keyboard.press("Escape"); await page.mouse.up(); }
    assert((await target.count()) === 0, "highlight stuck after Escape");
    assert(String(await expectStage(["Files"])) === String(before), "Escape changed the active pane");
  }],
  ["on: drag the unopened Notes app onto Files to show both in order", async () => {
    await hold("notes", "files");
    await page.mouse.up();
    pairIds = await expectStage(["Notes", "Files"]);
    assert(pairIds.length === 2 && pairIds[0] !== pairIds[1], "expected two distinct panes");
    assert((await target.count()) === 0, "highlight stuck after drop");
    await shot(page, "pair-on");
  }],
  ["on: tapping Notes gives it the window; palette restores the same two views", async () => {
    await icon("notes").click();
    assert((await expectStage(["Notes"]))[0] === pairIds[0], "tap replaced Notes");
    await findRestore();
    await restore().click();
    assert(String(await expectStage(["Notes", "Files"])) === String(pairIds), "restore replaced a pane");
    await shot(page, "pair-restored");
  }],
  ["on: the icon menu can also fill the window and restore both views", async () => {
    await icon("notes").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Fill the window" }).click();
    await expectStage(["Notes"]);
    await icon("notes").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Restore Pair split" }).click();
    assert(String(await expectStage(["Notes", "Files"])) === String(pairIds), "menu restore replaced a pane");
  }],
  ["on: dragging away then back onto the same icon leaves the pair intact", async () => {
    await hold("files", "notes");
    const b = await box("files");
    await page.mouse.move(b.x, b.y, { steps: 8 });
    await page.mouse.up();
    assert(String(await expectStage(["Notes", "Files"])) === String(pairIds), "self-drop changed the split");
  }],
  ["reload keeps the switch on", async () => { await reload(page); await openLabs(page); assert(await labIsOn(page, "Pair"), "off after reload"); }],
  ["off again: no highlight, split or palette command", async () => {
    await setLab(page, "Drag two apps together", false);
    await off();
  }],
]);
