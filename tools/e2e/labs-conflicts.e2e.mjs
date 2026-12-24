// Editor, Labs "Finish a merge in the Editor" (`labsConflicts`): real merges, a rebase, a cherry-pick and changes brought
// back, that really clash, settled and finished in the Editor. Needs the real host (--binary): the dev host has no git.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "mini-conflicts-home-"));
process.env.HOME = home;
for (const k of Object.keys(process.env)) if (k.startsWith("GIT_")) delete process.env[k];
writeFileSync(join(home, ".gitconfig"), "[init]\n\tdefaultBranch = main\n[user]\n\tname = Priya N\n\temail = priya@example.com\n[core]\n\teditor = true\n");
const { check, done, setup, snap, SLOW } = await import("./lib.mjs");

const t = await setup();
const ws = t.host.workspace, APP = "dev.mini.editor", on = { labsConflicts: true, labsBranches: true };
const git = (...args) => execFileSync("git", ["-C", ws, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: process.env });
const clash = (...args) => assert.throws(() => git(...args), "it has to clash");
const put = (path, text) => { mkdirSync(dirname(join(ws, path)), { recursive: true }); writeFileSync(join(ws, path), text); };
const disk = (path) => readFileSync(join(ws, path), "utf8");
const commit = (words) => { git("add", "-A"); git("commit", "-q", "-m", words); };
const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
let last = null, failed = 0;
const step = (name, fn) => (only && !only.test(name) ? undefined : check(name, async () => { try { await fn(); } catch (e) { if (last && !last.isClosed()) await snap(last, `conflicts-failed-${++failed}`); throw e; } }));

const open = async (o = {}) => { const { page, frame } = await t.open(APP, { w: 1100, h: 720, settings: on, ...o }); last = page; await frame.waitForSelector(".status"); return { page, frame }; };
const bar = (words) => `.ed-conflict-bar:has-text("${words}")`;
const btn = (words) => `.ed-conflict-bar .btn:has-text("${words}")`;
const wait = (frame, sel) => frame.waitForSelector(sel, { timeout: 20000 * SLOW });
const read = async (frame, path) => { await frame.click(`.trow[data-path="${path}"]`); };
const names = (frame) => frame.locator(".cm-cf-who").allTextContents();

const lines = (n, f = (i) => `export const step${i} = ${i};`) => Array.from({ length: n }, (_, i) => f(i + 1));
const PRICES = ["// What each stall pays.", "const TABLE = 14;", "const POWER = 6;", ...lines(14), "export function priceOf(stall) {", "  return stall.tables * TABLE;", "}", ...lines(12, (i) => `// note ${i}`), "export const open = \"nine\";", ""].join("\n");

const tidy = () => { for (const what of ["merge", "rebase", "cherry-pick"]) try { git(what, "--abort"); } catch { /* not under way */ } git("reset", "-q", "--hard"); };
try {
  git("init", "-q"); put("prices.ts", PRICES); put("rota.md", "# Rota\n\nSaturday: Aiko\nSunday: Tomas\n"); put("README.md", "# Riverside market\n"); commit("Prices and rota");
  git("switch", "-q", "-c", "spring");
  put("prices.ts", PRICES.replace("TABLE = 14", "TABLE = 18").replace("tables * TABLE;", "tables * TABLE + POWER;").replace('"nine"', '"ten"')); put("rota.md", "# Rota\n\nSaturday: Lena\nSunday: Tomas\n"); commit("Spring prices");
  git("switch", "-q", "main");
  put("prices.ts", PRICES.replace("TABLE = 14;", "TABLE = 15; // since May").replace("  return stall.tables * TABLE;\n", "  const sum = stall.tables * TABLE;\n  return Math.round(sum);\n").replace('"nine"', '"ten" ')); put("rota.md", "# Rota\n\nSaturday: Omar\nSunday: Tomas\n"); commit("Dearer tables");
  const before = git("rev-parse", "HEAD").trim();

  await step("off: both sides by what the marks say, one press and one Undo each, and git is not touched", async () => {
    clash("merge", "spring");
    const { page, frame } = await open({ fresh: true, settings: undefined });
    await read(frame, "prices.ts");
    await wait(frame, '.cm-cf-who:has-text("On this side")'); await wait(frame, '.cm-cf-who:has-text("Coming in (spring)")');
    await wait(frame, '.ed-conflicts:has-text("3 conflicts to settle")');
    assert.equal(await frame.locator(".ed-conflict-bar").count(), 0);
    await frame.focus(".cm-content"); await page.keyboard.press("F8");
    await frame.waitForFunction(() => document.activeElement?.textContent === "Keep this"); await snap(page, "conflicts-0-everybody-light");
    await page.keyboard.press("ArrowRight"); await page.keyboard.press("Enter"); await wait(frame, '.ed-conflicts:has-text("2 conflicts to settle")');
    await page.keyboard.press("Control+Z"); await wait(frame, '.ed-conflicts:has-text("3 conflicts to settle")');
    await frame.click('.cm-cf-acts .btn:has-text("Show the marks")'); await wait(frame, '.cm-line:has-text("<<<<<<< HEAD")'); await snap(page, "conflicts-0-everybody-marks");
    await frame.click('.ed-conflicts .go:has-text("Show the two sides")'); await wait(frame, ".cm-cf-who");
    assert.match(git("status", "--porcelain"), /^UU prices\.ts$/m);
    await page.close();
    git("merge", "--abort");
  });

  await step("from the branch menu into the first conflict: both sides by name, with what each did", async () => {
    const { page, frame } = await open({ fresh: true });
    await wait(frame, '.ed-branch:has-text("main")');
    await frame.click(".ed-branch");
    await frame.click('.br-act:has-text("Bring another branch into this one")');
    await wait(frame, '.br-row:has-text("spring")');
    await page.keyboard.press("Enter");
    await wait(frame, bar("3 conflicts left in prices.ts"));
    await wait(frame, '.cm-cf-who:has-text("Yours, on main")');
    await wait(frame, '.cm-cf-did:has-text("changed 1 line")');
    assert.deepEqual((await names(frame)).slice(0, 2), ["Yours, on main", "Theirs, from spring"]);
    assert.equal(await frame.locator(".cm-line", { hasText: /^[<=>]{7}/ }).count(), 0, "no marks in sight");
    await wait(frame, '.ed-conflict-bar .d:has-text("Bringing spring into main")');
    await wait(frame, '.ed-conflicts:has-text("3 conflicts to settle")');
    await wait(frame, btn("Settle 1 that is the same"));
    await frame.waitForFunction(() => document.activeElement?.textContent === "Keep yours");
    await snap(page, "conflicts-1-sides-light");
    await frame.click('.cm-cf .btn:has-text("How it was before") >> nth=0');
    await wait(frame, '.cm-cf-was:not([hidden]):has-text("TABLE = 14")');
    await snap(page, "conflicts-2-before");
    await page.close();
  });

  await step("keyboard only: keep, step, keep both, undo, settle the same, mark, next file, finish", async () => {
    const { page, frame } = await open();
    await read(frame, "prices.ts");
    await wait(frame, bar("3 conflicts left"));
    await frame.click('.cm-line:has-text("since May")');
    await page.keyboard.press("F8"); await page.keyboard.press("F8"); await page.keyboard.press("F8");
    await frame.waitForFunction(() => document.activeElement?.textContent === "Keep yours");
    await page.keyboard.press("F8");
    await frame.waitForFunction(() => document.activeElement?.closest(".cm-cf")?.getAttribute("aria-label")?.startsWith("Conflict 2 of 3"));
    await page.keyboard.press("Shift+F8");
    await frame.waitForFunction(() => document.activeElement?.closest(".cm-cf")?.getAttribute("aria-label")?.startsWith("Conflict 1 of 3"));
    await page.keyboard.press("ArrowRight"); await page.keyboard.press("Enter"); // theirs
    await wait(frame, bar("2 conflicts left"));
    await frame.waitForFunction(() => document.activeElement?.textContent === "Keep yours");
    await page.keyboard.press("End"); await page.keyboard.press("Enter"); // both
    await wait(frame, bar("1 conflict left"));
    await frame.waitForFunction(() => document.activeElement?.textContent === "Keep yours");
    await page.keyboard.press("ControlOrMeta+z"); // one Undo, and the keyboard is at the conflict that is back
    await wait(frame, bar("2 conflicts left"));
    await frame.waitForFunction(() => document.activeElement?.closest(".cm-cf")?.getAttribute("aria-label")?.startsWith("Conflict 1 of 2"));
    await page.keyboard.press("Enter");
    await wait(frame, bar("1 conflict left"));
    await frame.focus(btn("Settle 1 that is the same")); await page.keyboard.press("Enter");
    await wait(frame, bar("Nothing is left to choose in prices.ts"));
    await frame.waitForFunction(() => /mark as settled/i.test(document.activeElement?.textContent ?? ""));
    await snap(page, "conflicts-3-mark");
    await page.keyboard.press("Enter");
    await wait(frame, bar("1 conflict left in rota.md"));
    assert.doesNotMatch(disk("prices.ts"), /<<<|>>>|===/);
    assert.match(disk("prices.ts"), /const TABLE = 18;/); assert.match(disk("prices.ts"), /return Math\.round\(sum\)/); assert.match(disk("prices.ts"), /open = "ten" ;/);
    await frame.waitForFunction(() => document.activeElement?.textContent === "Keep yours");
    await page.keyboard.press("End"); await page.keyboard.press("Enter");
    await wait(frame, bar("Nothing is left to choose in rota.md"));
    await frame.waitForFunction(() => /mark as settled/i.test(document.activeElement?.textContent ?? ""));
    await page.keyboard.press("Enter");
    await wait(frame, bar("Every file is settled."));
    await frame.waitForFunction(() => document.activeElement?.textContent === "Finish the merge");
    await snap(page, "conflicts-4-finish");
    await page.keyboard.press("Enter");
    await frame.waitForSelector(".ed-conflict-bar", { state: "detached", timeout: 20000 * SLOW });
    assert.equal(git("log", "-1", "--format=%s").trim(), "Merge spring into main");
    assert.equal(git("log", "-1", "--format=%P").trim().split(" ").length, 2);
    assert.equal(git("show", "HEAD:rota.md"), "# Rota\n\nSaturday: Omar\nSaturday: Lena\nSunday: Tomas\n");
    assert.equal(git("status", "--porcelain"), "");
    await page.close();
  });

  await step("the marked lines can't be broken by typing, a side can be edited, and the marks can be seen", async () => {
    git("reset", "-q", "--hard", before); clash("merge", "spring");
    const { page, frame } = await open({ fresh: true });
    await read(frame, "rota.md");
    await wait(frame, '.cm-line:has-text("Saturday: Omar")');
    await frame.click('.cm-line:has-text("Saturday: Omar")');
    await page.keyboard.press("Home"); await page.keyboard.press("Backspace"); await page.keyboard.press("End"); await page.keyboard.press("Delete");
    await page.keyboard.type(" and Lena");
    await wait(frame, bar("1 conflict left in rota.md"));
    await frame.click(btn("Show the marks"));
    await wait(frame, '.cm-line:has-text("<<<<<<< HEAD")');
    await snap(page, "conflicts-5-marks");
    await frame.click(btn("Show the two sides"));
    await frame.click('.cm-cf .btn:has-text("Keep yours")');
    await frame.click(btn("Save and mark as settled"));
    await wait(frame, bar("3 conflicts left in prices.ts"));
    assert.equal(disk("rota.md"), "# Rota\n\nSaturday: Omar and Lena\nSunday: Tomas\n");
    await page.close();
  });

  await step("stop and go back: named, confirmed, and everything is as before", async () => {
    const { page, frame } = await open();
    await read(frame, "prices.ts");
    await wait(frame, bar("3 conflicts left in prices.ts"));
    await frame.click('.cm-cf .btn:has-text("Keep theirs") >> nth=0');
    await frame.click(btn("Stop…"));
    await wait(frame, '.mini-dialog:has-text("Stop bringing spring in?")');
    await snap(page, "conflicts-6-stop");
    await frame.click('.mini-dialog .btn:has-text("Stop and go back")');
    await frame.waitForSelector(".ed-conflict-bar", { state: "detached", timeout: 20000 * SLOW });
    assert.equal(git("rev-parse", "HEAD").trim(), before); assert.equal(git("status", "--porcelain"), "");
    await wait(frame, '.cm-line:has-text("since May")');
    assert.equal(await frame.locator('.ed-ext:has-text("changed on disk")').count(), 0);
    await page.close();
  });

  await step("a rebase: whose side is whose, commit by commit, and one that comes to nothing is left out", async () => {
    tidy(); git("switch", "-q", "-C", "mine", `${before}~1`);
    put("rota.md", "# Rota\n\nSaturday: Priya\nSunday: Tomas\n"); commit("Priya takes Saturday"); put("rota.md", "# Rota\n\nSaturday: Priya, late\nSunday: Tomas\n"); commit("But late");
    clash("rebase", "spring");
    const { page, frame } = await open({ fresh: true });
    await read(frame, "rota.md");
    await wait(frame, '.ed-conflict-bar .d:has-text("Putting mine on top of spring, commit 1 of 2")');
    await wait(frame, '.cm-cf-who:has-text("Yours, on mine, in “Priya takes Saturday”")');
    assert.equal((await names(frame))[0], "Theirs, from spring");
    assert.equal(await frame.locator(".cm-cf-top .btn").first().textContent(), "Keep yours");
    await snap(page, "conflicts-7-rebase");
    await frame.click('.cm-cf .btn:has-text("Keep theirs")');
    await wait(frame, '.cm-line:has-text("Saturday: Lena")');
    await frame.click(btn("mark as settled"));
    await wait(frame, bar("Every file is settled."));
    await frame.click(btn("Go on with the next commit")); // nothing is left of the first one: git leaves it out by itself
    await wait(frame, '.ed-conflict-bar .d:has-text("commit 2 of 2")');
    await wait(frame, '.cm-cf-who:has-text("in “But late”")');
    await frame.click('.cm-cf .btn:has-text("Keep yours")');
    await frame.click(btn("mark as settled"));
    await frame.click(btn("Finish"));
    await frame.waitForSelector(".ed-conflict-bar", { state: "detached", timeout: 20000 * SLOW });
    assert.equal(git("log", "--format=%s", "spring..mine").trim(), "But late");
    assert.match(disk("rota.md"), /Saturday: Priya, late/);
    await page.close();
  });

  await step("deleted on one side; Windows line ends; the original kept in the marks", async () => {
    tidy(); git("switch", "-q", "-C", "a", before); rmSync(join(ws, "rota.md")); put("win.txt", "one\r\ntwo\r\nthree\r\n"); commit("No rota");
    git("switch", "-q", "-C", "b", "a"); put("win.txt", "one\r\nTWO b\r\nthree\r\n"); commit("b"); git("switch", "-q", "a"); put("win.txt", "one\r\nTWO a\r\nthree\r\n"); commit("a");
    git("switch", "-q", "-C", "c", before); put("rota.md", "# Rota\n\nNobody\n"); commit("c"); git("merge", "-q", "-s", "ours", "--no-edit", "b"); git("checkout", "b", "--", "win.txt"); git("commit", "-q", "-m", "win"); 
    git("switch", "-q", "a"); git("config", "merge.conflictStyle", "diff3"); clash("merge", "b");
    const { page, frame } = await open({ fresh: true });
    await read(frame, "win.txt");
    await wait(frame, '.cm-cf-did:has-text("changed 1 line")');
    assert.equal(await frame.locator('.cm-line:has-text("|||||||")').count(), 0);
    await frame.click('.cm-cf .btn:has-text("Keep both")');
    await frame.click(btn("mark as settled"));
    await wait(frame, bar("Every file is settled."));
    assert.equal(disk("win.txt"), "one\r\nTWO a\r\nTWO b\r\nthree\r\n");
    await frame.click('.ed-conflict-bar .cf-do .btn'); await frame.waitForSelector(".ed-conflict-bar", { state: "detached", timeout: 20000 * SLOW });
    git("config", "--unset", "merge.conflictStyle");
    git("switch", "-q", "-C", "d", before); rmSync(join(ws, "rota.md")); commit("Rota is gone"); clash("merge", "spring", "-X", "ours");
    await wait(frame, bar("left to settle"));
    await frame.click(btn("Settle it"));
    await wait(frame, bar("You deleted rota.md, and spring changed it."));
    await snap(page, "conflicts-9-deleted");
    await frame.click(btn("Delete it"));
    await wait(frame, bar("Every file is settled."));
    assert.equal(existsSync(join(ws, "rota.md")), false);
    await frame.click('.ed-conflict-bar .cf-do .btn'); await frame.waitForSelector(".ed-conflict-bar", { state: "detached", timeout: 20000 * SLOW });
    await page.close();
  });

  await step("a cherry-pick, and changes brought back from aside that clash", async () => {
    tidy(); git("switch", "-q", "-C", "e", before); clash("cherry-pick", "spring");
    const { page, frame } = await open({ fresh: true });
    await wait(frame, '.ed-conflict-bar .d:has-text("Taking spring over to e")');
    await frame.click(btn("Stop…")); await frame.click('.mini-dialog .btn:has-text("Stop and go back")');
    await frame.waitForSelector(".ed-conflict-bar", { state: "detached", timeout: 20000 * SLOW });
    clash("cherry-pick", "spring"); git("checkout", "--ours", "."); git("add", "-A"); // one that comes to nothing
    await wait(frame, bar("Every file is settled."));
    await frame.click(btn("Take it over"));
    await wait(frame, bar("nothing is left of this commit"));
    await snap(page, "conflicts-8-nothing");
    await frame.click(btn("Leave it out"));
    await frame.waitForSelector(".ed-conflict-bar", { state: "detached", timeout: 20000 * SLOW });
    put("rota.md", "# Rota\n\nSaturday: Aside\nSunday: Tomas\n"); git("stash", "-q"); put("rota.md", "# Rota\n\nSaturday: Committed\nSunday: Tomas\n"); commit("Committed since"); clash("stash", "pop");
    await read(frame, "rota.md");
    await wait(frame, '.cm-cf-who:has-text("Yours, put aside before")');
    assert.equal(await frame.locator(btn("Stop…")).count(), 0, "there is nothing under way to stop");
    await frame.click('.cm-cf .btn:has-text("Keep yours")');
    await frame.click(btn("mark as settled"));
    await frame.waitForSelector(".ed-conflict-bar", { state: "detached", timeout: 20000 * SLOW });
    assert.match(disk("rota.md"), /Saturday: Aside/);
    git("reset", "-q", "--hard"); git("stash", "drop", "-q");
    await page.close();
  });

  await step("a very large file, and a heading that looks like a mark", async () => {
    const big = (w) => Array.from({ length: 60000 }, (_, i) => (i % 6000 === 100 ? `row ${i} ${w}` : `row ${i}`)).join("\n").concat("\n");
    tidy(); git("switch", "-q", "-C", "f", before); put("big.txt", big("base")); put("guide.md", "Title\n=======\n\nOld words\n"); commit("Big");
    git("switch", "-q", "-C", "g"); put("big.txt", big("theirs")); put("guide.md", "Other title\n=======\n\nTheir words\n"); commit("g"); git("switch", "-q", "f"); put("big.txt", big("ours")); put("guide.md", "My title\n=======\n\nMy words\n"); commit("f"); clash("merge", "g");
    const { page, frame } = await open({ fresh: true });
    const began = Date.now();
    await read(frame, "big.txt");
    await wait(frame, bar("10 conflicts left in big.txt"));
    await frame.focus(".cm-content"); await page.keyboard.press("F8");
    await wait(frame, '.cm-cf-did');
    console.log(`       60,000 lines with 10 conflicts, open and named: ${Date.now() - began} ms`);
    await frame.click('.cm-line:has-text("row 100 ours")'); await page.keyboard.press("End");
    const cost = await frame.evaluate(async () => { const v = document.querySelector(".cm-content").cmTile.view, times = []; for (let i = 0; i < 40; i++) { const at = v.state.selection.main.head, from = performance.now(); v.dispatch({ changes: { from: at, insert: "x" }, selection: { anchor: at + 1 }, userEvent: "input.type" }); times.push(performance.now() - from); } return times.sort((a, b) => a - b)[20]; });
    console.log(`       a key inside a conflict of it: ${cost.toFixed(1)} ms`);
    assert.ok(cost < 25, `typing stays quick (${cost} ms)`);
    await read(frame, "guide.md");
    await wait(frame, bar("left in guide.md"));
    await frame.click('.cm-cf .btn:has-text("Keep yours") >> nth=0');
    await frame.waitForFunction(() => /My title/.test(document.querySelector(".cm-content").textContent) && !/Other title/.test(document.querySelector(".cm-content").textContent));
    await snap(page, "conflicts-10-heading");
    await page.close();
    git("merge", "--abort");
  });

  tidy(); git("switch", "-q", "main"); git("reset", "-q", "--hard", before); clash("merge", "spring");
  for (const [theme, w] of [["dark", 1100], ["light", 420], ["dark", 420]]) await step(`${theme}, ${w} wide`, async () => {
    const { page, frame } = await open({ theme, w, fresh: true });
    await read(frame, "README.md").catch(() => {});
    if (await frame.locator(".trow").count()) { await wait(frame, bar("2 files are left to settle.")); await snap(page, `conflicts-12-elsewhere-${theme}`); await frame.click(btn("Settle the first")); }
    await wait(frame, '.cm-cf-did:has-text("changed 1 line")');
    await snap(page, `conflicts-11-${theme}-${w}`);
    assert.equal(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.close();
  });
} finally { await t.close(); rmSync(home, { recursive: true, force: true }); }
done(t.errors.filter((e) => !/status of (400|403|404|409)/.test(String(e))));
