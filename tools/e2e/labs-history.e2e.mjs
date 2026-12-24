// Editor, Labs "See how a file got here" (`labsHistory`): a real git repository in the workspace folder. Who changed a line, a
// file's commits, one commit as a page, and a version brought back. Needs the real host (--binary): the dev host has no git.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "mini-history-home-"));
process.env.HOME = home;
for (const k of Object.keys(process.env)) if (k.startsWith("GIT_")) delete process.env[k];
writeFileSync(join(home, ".gitconfig"), "[init]\n\tdefaultBranch = main\n");
const { check, done, setup, snap } = await import("./lib.mjs");

const t = await setup();
const ws = t.host.workspace, APP = "dev.mini.editor", on = { labsHistory: true };
const DAY = 86_400_000;
const git = (args, o = {}) => execFileSync("git", ["-C", o.dir ?? ws, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...o.env } }).trim();
const put = (path, text) => { mkdirSync(dirname(join(ws, path)), { recursive: true }); writeFileSync(join(ws, path), text); };
const disk = (path) => readFileSync(join(ws, path), "utf8");
/** Commit everything as `who`, `days` ago. */
const commit = (who, days, message, o = {}) => {
  const at = `${Math.floor((Date.now() - days * DAY) / 1000)} +0000`, email = `${who.split(" ")[0].toLowerCase()}@example.com`;
  git(["add", "-A"], o);
  git(["commit", "-q", "--allow-empty", "-m", message], { ...o, env: { GIT_AUTHOR_NAME: who, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: who, GIT_COMMITTER_EMAIL: email, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } });
  return git(["rev-parse", "HEAD"], o);
};

const V1 = `// Who stands at which stall.
export interface Shift {
  who: string;
  from: number;
  to: number;
}

export function hours(shift: Shift): number {
  return shift.to - shift.from;
}

export function total(shifts: Shift[]): number {
  let sum = 0;
  for (const s of shifts) sum += hours(s);
  return sum;
}

/** Everyone who works that day, each once. */
export function people(shifts: Shift[]): string[] {
  return [...new Set(shifts.map((s) => s.who))];
}
`;
const V2 = V1.replace("return shift.to - shift.from;", "return Math.max(0, shift.to - shift.from);");
const V3 = V2.replace("return Math.max(0, shift.to - shift.from);", "return Math.max(0, shift.to - shift.from - (shift.lunch ?? 0));").replace("  to: number;\n", "  to: number;\n  /** Hours without pay. */\n  lunch?: number;\n");
const V4 = V3.replace(/\n\/\*\* Everyone who works[\s\S]*$/, "");

const open = async (o = {}) => {
  const { page, frame } = await t.open(APP, { w: 1100, h: 700, settings: on, ...o });
  await frame.waitForSelector(".status");
  return { page, frame };
};
const WHO = ".cm-who-words", HIST = ".ed-hist", ROW = ".hi-layer:not([hidden]) .hi-row";
const lineOf = (frame, text) => frame.locator(".cm-host .cm-line", { hasText: text }).first();
const rest = async (frame, text) => { await lineOf(frame, text).click({ position: { x: 4, y: 8 } }); await frame.waitForSelector(`.cm-activeLine:has-text(${JSON.stringify(text)}) ${WHO}`, { timeout: 10000 }); return frame.locator(WHO).textContent(); };
const key = (page, letter) => page.keyboard.press(`Alt+Shift+Key${letter}`);
const at = (frame, words) => frame.waitForSelector(`${ROW}[aria-selected="true"]:has-text(${JSON.stringify(words)})`);
const shownDiff = (frame, kind, words) => frame.waitForSelector(`.hi-layer:not([hidden]) .diff .dr.${kind}:has-text(${JSON.stringify(words)})`);
const docOf = (frame) => frame.evaluate(() => [...document.querySelectorAll(".cm-host .cm-line")].map((l) => { const c = l.cloneNode(true); for (const w of c.querySelectorAll(".cm-who")) w.remove(); return c.textContent; }).join("\n"));

try {
  put("notes.md", "# Market\n");
  await check("not a repository: no words, nothing in the status bar, and the key says so", async () => {
    const { page, frame } = await open({ fresh: true, params: { path: "notes.md" } });
    await frame.waitForSelector(".cm-content");
    await key(page, "H");
    await frame.waitForSelector(`${HIST}:has-text("not kept in git")`);
    await snap(page, "history-0-no-repository");
    await page.keyboard.press("Escape");
    await frame.waitForSelector(HIST, { state: "detached" });
    assert.equal(await frame.locator(".ed-history").count(), 0);
    git(["init", "-q"]);
    await key(page, "H");
    await frame.waitForSelector(`${HIST}:has-text("Nothing has been committed here yet")`);
    await page.close();
  });
  const ids = {};
  ids.start = commit("Aiko Tan", 400, "Start the market's notes");
  put("src/shifts.ts", V1); ids.shifts = commit("Priya Narayanan", 90, "Who stands at which stall");
  put("src/shifts.ts", V2); ids.never = commit("Tomas Lind", 40, "A shift is never less than nothing\n\nTwo stalls had their times the wrong way round, and the total of the\nday came out too low. Now such a shift counts as none, and the rota\nshows it in red.\n\nFound by Aiko on the Saturday market.");
  git(["mv", "src/shifts.ts", "src/rota.ts"]); put("src/rota.ts", V3); ids.lunch = commit("Priya Narayanan", 21, "Take lunch out of the hours");
  put("src/rota.ts", V4); put("docs/plan.md", "# Plan\n\nOne row less.\n"); ids.drop = commit("Priya Narayanan", 1.2, "The list of people is not used any more");
  put("logo.bin", "a\0b"); ids.logo = commit("Aiko Tan", 0.1, "A logo");

  await check("switch off: no trace, no key, and git is not asked", async () => {
    const calls = [];
    const { page, frame } = await open({ settings: undefined, fresh: true, params: { path: "src/rota.ts" }, onPage: (p) => p.on("request", (r) => { if (/host\.git/.test(`${r.url()} ${r.postData() ?? ""}`)) calls.push(r.url()); }) });
    await frame.waitForSelector(".cm-content");
    await lineOf(frame, "return Math.max").click();
    await key(page, "H"); await key(page, "L");
    await page.waitForTimeout(900);
    assert.equal(await frame.locator(`${WHO}, ${HIST}, .hi-card, .ed-history`).count(), 0);
    assert.deepEqual(calls, []);
    await page.close();
  });

  const { page, frame } = await open({ params: { path: "src/rota.ts" } });
  await check("the line the caret rests on says who, when and why, without moving the text", async () => {
    await frame.waitForSelector(".cm-content");
    const wide = () => frame.evaluate(() => { const s = document.querySelector(".cm-host .cm-scroller"); return [s.scrollWidth, s.scrollHeight, document.querySelector(".cm-host .cm-line").getBoundingClientRect().top]; });
    const before = await wide();
    assert.equal(await rest(frame, "return Math.max"), "Priya Narayanan, 3 weeks ago: Take lunch out of the hours");
    assert.deepEqual(await wide(), before);
    assert.equal(await frame.locator(".cm-who").getAttribute("aria-hidden"), "true");
    await snap(page, "history-1-line-light");
    assert.match(await rest(frame, "return sum"), /^Priya Narayanan, \d+ months ago: Who stands at which stall$/);
    // Gone with the first key, and the line that was typed on is nobody's yet.
    await page.keyboard.press("End"); await page.keyboard.type(" // all of it");
    assert.equal(await frame.locator(WHO).count(), 0);
    await frame.waitForSelector(`${WHO}:has-text("Not committed yet")`);
    assert.match(await rest(frame, "let sum"), /Who stands at which stall$/);
    assert.match(await rest(frame, "return sum"), /^Not committed yet$/);
    await page.keyboard.press("ControlOrMeta+z");
    await frame.waitForSelector(`${WHO}:has-text("Who stands at which stall")`);
    // Changed by another program and read again: the words are about the new text.
    put("src/rota.ts", `// Put first.\n${V4}`);
    await frame.waitForSelector('.cm-host .cm-line:has-text("Put first")', { timeout: 15000 });
    assert.match(await rest(frame, "return sum"), /Who stands at which stall$/);
    assert.equal(await rest(frame, "Put first"), "Not committed yet");
    put("src/rota.ts", V4);
    await frame.waitForSelector('.cm-host .cm-line:has-text("Put first")', { state: "detached", timeout: 15000 });
  });

  await check("a press opens the card: the whole message, what was there, and the change before that, through the rename", async () => {
    await rest(frame, "return Math.max");
    await frame.click(WHO);
    await frame.waitForSelector('.hi-card h2:has-text("Take lunch out of the hours")');
    await frame.waitForSelector('.hi-card pre:has-text("return Math.max(0, shift.to - shift.from);")');
    await snap(page, "history-2-card-light");
    await frame.click('.hi-card button:has-text("The change before this one")');
    await frame.waitForSelector('.hi-card h2:has-text("A shift is never less than nothing")');
    await frame.waitForSelector('.hi-card .hi-body:has-text("Found by Aiko")');
    assert.match(await frame.locator(".hi-card p.hi-exact").textContent(), /The file was called src\/shifts\.ts then/);
    await snap(page, "history-3-card-back");
    await frame.click('.hi-card button:has-text("The change before this one")');
    await frame.waitForSelector('.hi-card:has-text("The file began with this commit")');
    assert.equal(await frame.locator('.hi-card button:has-text("The change before this one")').count(), 0);
    await frame.click('.hi-card [aria-label="Back to the later change"]');
    await frame.waitForSelector('.hi-card h2:has-text("A shift is never less than nothing")');
    await page.keyboard.press("Escape");
    await frame.waitForSelector(".hi-card", { state: "detached" });
    // The keyboard is back in the text, and the key opens it again.
    await key(page, "L");
    await frame.waitForSelector('.hi-card h2:has-text("Take lunch out of the hours")');
    await page.keyboard.press("Escape");
  });

  await check("the file's commits by day, and each one's change as the arrow keys pass", async () => {
    await key(page, "H");
    await at(frame, "The list of people is not used any more");
    assert.equal(await frame.locator(ROW).count(), 4);
    await shownDiff(frame, "del", "Everyone who works that day");
    await snap(page, "history-4-file-light");
    await page.keyboard.press("ArrowDown");
    await at(frame, "Take lunch out of the hours");
    await shownDiff(frame, "add", "lunch?: number");
    assert.match(await frame.locator(`${ROW}[aria-selected="true"]`).textContent(), /Renamed from shifts\.ts/);
    await page.keyboard.press("End");
    await shownDiff(frame, "add", "Who stands at which stall");
    await page.keyboard.press("Home");
  });

  await check("the file as it was, in colours, and against the file as it is now", async () => {
    await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown");
    await frame.click('.hi-bar button:has-text("As it was")');
    await frame.waitForSelector('.hi-text .cm-line:has-text("Everyone who works that day")');
    assert.equal(await frame.locator(".hi-text .cm-content").getAttribute("aria-readonly"), "true");
    await frame.waitForFunction(() => document.querySelectorAll(".hi-text .cm-line span").length > 10);
    await snap(page, "history-5-as-it-was");
    await frame.click('.hi-bar button:has-text("Then and now")');
    await shownDiff(frame, "add", "lunch?: number");
    await snap(page, "history-6-then-and-now");
  });

  await check("a version comes back into the open file as one Undo step, and nothing is saved", async () => {
    await frame.click('.hi-bar button:has-text("Bring this version back")');
    await frame.waitForSelector(HIST, { state: "detached" });
    await frame.waitForSelector('.sb:has-text("Unsaved")');
    assert.equal(await docOf(frame), V2);
    assert.equal(disk("src/rota.ts"), V4);
    await snap(page, "history-7-brought-back");
    await page.keyboard.press("ControlOrMeta+z");
    await frame.waitForSelector('.sb:has-text("Saved")');
    assert.equal(await docOf(frame), V4);
  });

  await check("only the lines one commit took out come back, to where they were", async () => {
    await key(page, "H");
    await shownDiff(frame, "del", "Everyone who works that day");
    await frame.click('.hi-back:has-text("Bring back these lines")');
    await frame.waitForSelector(HIST, { state: "detached" });
    assert.equal(await docOf(frame), V3);
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await docOf(frame), V4);
  });

  await check("words and people find a commit, also one word deep in its message from before the rename", async () => {
    await key(page, "H");
    await at(frame, "The list of people");
    await page.keyboard.press("Shift+Tab");
    await frame.locator(".hi-find input").focus();
    await page.keyboard.type("tomas");
    await frame.waitForFunction((r) => document.querySelectorAll(r).length === 1, ROW);
    await at(frame, "A shift is never less than nothing");
    await frame.fill(".hi-find input", "saturday market");
    await frame.waitForFunction((r) => document.querySelectorAll(r).length === 1, ROW);
    await at(frame, "A shift is never less than nothing");
    await snap(page, "history-8-found");
    await frame.fill(".hi-find input", "zebra");
    await frame.waitForSelector('.hi-page:has-text("No commit of this file says")');
    await page.keyboard.press("Escape");
    await frame.waitForFunction((r) => document.querySelectorAll(r).length === 4, ROW);
    await page.keyboard.press("Escape");
    await frame.waitForSelector(HIST, { state: "detached" });
  });

  await check("lines that are selected: only the commits that made them", async () => {
    await lineOf(frame, "return Math.max").click({ position: { x: 4, y: 8 } });
    await page.keyboard.press("Home"); await page.keyboard.press("Shift+ArrowDown"); await page.keyboard.press("Shift+ArrowDown");
    await frame.waitForSelector('.sel-actions:has-text("History")');
    await snap(page, "history-9-selected");
    await frame.click('.sel-actions button:has-text("History")');
    await frame.waitForSelector('.hi-line:has-text("Only lines")');
    await frame.waitForFunction((r) => document.querySelectorAll(r).length === 3 && document.querySelector(".hi-end")?.textContent.includes("begin here"), ROW);
    const names = await frame.locator(`${ROW} .hi-row-t`).allTextContents();
    assert.deepEqual(names, ["Take lunch out of the hours", "A shift is never less than nothing", "Who stands at which stall"]);
    await shownDiff(frame, "add", "shift.lunch ?? 0");
    assert.equal(await frame.locator('.diff .dr.add:has-text("lunch?: number")').count(), 0, "the commit's other changes are left out");
    await snap(page, "history-10-lines-light");
    await frame.click('.hi-line button:has-text("Whole file")');
    await frame.waitForFunction((r) => document.querySelectorAll(r).length === 4, ROW);
    await page.keyboard.press("Escape");
  });

  await check("a commit as a page, from Quick open, with its files from the keyboard, and Open the file", async () => {
    await page.keyboard.press("ControlOrMeta+p");
    await frame.waitForSelector(".qo input");
    await page.keyboard.type(ids.drop.slice(0, 9));
    await frame.waitForSelector('.qo .res[aria-selected="true"]:has-text("The list of people is not used any more")');
    await snap(page, "history-11-quick-open");
    await page.keyboard.press("Enter");
    await frame.waitForSelector('.hi-commit h3:has-text("The list of people is not used any more")');
    await shownDiff(frame, "add", "One row less");
    await page.keyboard.press("Alt+ArrowDown");
    await shownDiff(frame, "del", "Everyone who works that day");
    await snap(page, "history-12-commit-light");
    await frame.click('.hi-bar button:has-text("History")');
    await at(frame, "The list of people is not used any more");
    await page.keyboard.press("Escape"); // back to the commit, not out
    await frame.waitForSelector(".hi-layer:not([hidden]) .hi-commit");
    await frame.click('.hi-layer:not([hidden]) .hi-bar button:has-text("Open the file")');
    await frame.waitForSelector(HIST, { state: "detached" });
    await frame.waitForSelector('.tabs [data-on="true"][title="src/rota.ts"]');
  });

  await check("all commits, with the message and the files of each beside the list; a new one shows by itself", async () => {
    await key(page, "H");
    await frame.click('.hi-head button:has-text("All commits")');
    await at(frame, "A logo");
    await frame.waitForSelector('.hi-glance .hi-file:has-text("logo.bin")');
    await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown");
    await frame.waitForSelector('.hi-glance:has-text("Found by Aiko")');
    await snap(page, "history-13-commits-light");
    put("docs/plan.md", "# Plan\n\nTwo rows less.\n"); commit("Tomas Lind", 0, "Another row goes");
    await frame.waitForSelector(`${ROW}:has-text("Another row goes")`, { timeout: 15000 });
    await at(frame, "A shift is never less than nothing");
    await page.keyboard.press("Enter");
    await frame.waitForSelector(".hi-layer:not([hidden]) .hi-commit");
    await page.keyboard.press("Escape"); await at(frame, "A shift is never less than nothing");
    await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
    await frame.waitForSelector(HIST, { state: "detached" });
    await page.close();
  });

  await check("one thing at the end of a line: a problem's words, then Run, then who changed it; and one history beside the changes since the last commit", async () => {
    put("tools/package.json", '{\n  "name": "stalls",\n  "scripts": {\n    "rota": "node rota.js"\n  },\n  "private": true,\n}\n');
    commit("Aiko Tan", 0.02, "Print the rota with one command");
    await t.host.install("dev.mini.terminal"); // the scripts of a package.json are offered to it
    const { page, frame } = await open({ settings: { ...on, labsProblems: true, labsScripts: true, labsGitChanges: true, labsRunErrors: true }, fresh: true, params: { path: "tools/package.json" } });
    await frame.waitForSelector('.cm-line:has(> .cm-run):has-text("rota.js")');
    const seen = () => frame.evaluate(() => { const el = document.querySelector(".cm-who-words"); return !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility === "visible"; });
    await rest(frame, '"private"');
    assert.equal(await seen(), true);
    await snap(page, "history-21-with-others");
    await page.keyboard.press("F8");
    await frame.waitForSelector(".ed-problem");
    await page.waitForTimeout(700);
    assert.equal(await seen(), false, "the problem alone");
    await snap(page, "history-22-problem-first");
    await page.keyboard.press("Escape");
    await lineOf(frame, "rota.js").click({ position: { x: 4, y: 8 } });
    await page.waitForTimeout(900);
    assert.equal(await seen(), false, "Run alone");
    assert.equal(await frame.locator(".cm-activeLine .cm-run").isVisible(), true);
    await snap(page, "history-23-run-alone");
    await frame.click('[aria-label="More"]');
    await snap(page, "history-24-more");
    await frame.click('[role="menuitem"]:has-text("Earlier versions")');
    await at(frame, "Print the rota with one command");
    assert.equal(await frame.locator(".gitc").count(), 0);
    await snap(page, "history-25-from-more");
    await key(page, "G");
    await frame.waitForSelector(".gitc");
    assert.equal(await frame.locator(HIST).count(), 0, "the list of changed files takes its place");
    await page.close();
  });

  put("src/a-rather-long-name-for-a-module-about-the-parking-behind-the-hall.ts", `${Array.from({ length: 60 }, (_, i) => `export const space${i} = ${i};`).join("\n")}\n`);
  commit("Bartholomew Featherstonehaugh-Cholmondeley", 0, "A subject that is much longer than anybody should write, since it says everything about the parking behind the hall in its first line");
  put("src/rota.ts", V4.replace("let sum = 0;", "let sum = 0; // hours"));
  for (const [theme, w] of [["dark", 1100], ["light", 420], ["dark", 420]]) await check(`${theme}, ${w} wide, by keyboard alone`, async () => {
    const { page, frame } = await open({ theme, w, fresh: true, params: { path: "src/rota.ts", line: w > 600 ? 12 : 16, column: theme === "dark" ? 1 : 2 } }); // asked for the same place again, the Editor keeps to where the caret was
    await frame.waitForSelector(".cm-content");
    await frame.waitForSelector(`.status:has-text("Ln ${w > 600 ? 12 : 16},")`);
    await frame.focus(".cm-content");
    await page.keyboard.press("ArrowUp");
    await frame.waitForSelector(WHO); // on a narrow screen only where the line leaves room for them
    await snap(page, `history-14-line-${theme}-${w}`);
    await key(page, "L");
    await frame.waitForSelector('.hi-card[aria-busy="false"]');
    await snap(page, `history-15-card-${theme}-${w}`);
    await page.keyboard.press("Escape");
    await key(page, "H");
    await at(frame, "Not committed yet");
    await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown");
    await at(frame, "Take lunch out of the hours");
    if (w > 600) await shownDiff(frame, "add", "lunch?: number");
    await snap(page, `history-16-file-${theme}-${w}`);
    if (w < 600) {
      await page.keyboard.press("Enter");
      await shownDiff(frame, "add", "lunch?: number");
      await snap(page, `history-17-reading-${theme}-${w}`);
      await page.keyboard.press("Escape");
      await at(frame, "Take lunch out of the hours");
      assert.equal(await frame.evaluate(() => document.activeElement?.classList.contains("hi-list")), true, "the keyboard is back in the list");
    }
    await frame.click('.hi-head button:has-text("All commits")');
    await at(frame, "A subject that is much longer");
    if (w > 600) await frame.waitForSelector(".hi-glance .hi-file");
    await snap(page, `history-18-commits-${theme}-${w}`);
    await page.keyboard.press("Enter");
    await frame.waitForSelector(".hi-layer:not([hidden]) .hi-commit");
    if (w > 600) await shownDiff(frame, "add", "space0"); else await frame.waitForSelector(".hi-layer:not([hidden]) .hi-file");
    await snap(page, `history-19-commit-${theme}-${w}`);
    if (w < 600) { await page.keyboard.press("Enter"); await shownDiff(frame, "add", "space0"); await snap(page, `history-20-commit-file-${theme}-${w}`); }
    assert.equal(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.close();
  });
} finally { await t.close(); rmSync(home, { recursive: true, force: true }); }
done(t.errors.filter((e) => !/status of (400|403|404|409)/.test(String(e))));
