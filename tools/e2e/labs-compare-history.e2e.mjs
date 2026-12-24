// Editor, Labs "See how a file got here" (`labsHistory`), Compare: two points of the history as a list of files. And Terminal, Labs
// "Open a commit from Terminal" (`labsCommitLinks`): an id in a real log leads to that commit's page in the Editor, in Mini's own
// window. Real git repositories; needs the real host (--binary) with `diff {mergeBase}`.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "mini-compare-home-"));
process.env.HOME = home;
for (const k of Object.keys(process.env)) if (k.startsWith("GIT_")) delete process.env[k];
writeFileSync(join(home, ".gitconfig"), "[init]\n\tdefaultBranch = main\n[core]\n\tpager = cat\n[user]\n\tname = Priya Narayanan\n\temail = priya@example.com\n");
const { check, done, setup, snap } = await import("./lib.mjs");

const t = await setup(), { host } = t;
const ws = host.workspace, APP = "dev.mini.editor", on = { labsHistory: true }, DAY = 86_400_000;
const git = (args, o = {}) => execFileSync("git", ["-C", o.dir ?? ws, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...o.env } }).trim();
const put = (path, text) => { mkdirSync(dirname(join(ws, path)), { recursive: true }); writeFileSync(join(ws, path), text); };
const commit = (who, days, message) => {
  const at = `${Math.floor((Date.now() - days * DAY) / 1000)} +0000`, email = `${who.split(" ")[0].toLowerCase()}@example.com`;
  git(["add", "-A"]);
  git(["commit", "-q", "--allow-empty", "-m", message], { env: { GIT_AUTHOR_NAME: who, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: who, GIT_COMMITTER_EMAIL: email, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } });
  return git(["rev-parse", "HEAD"]);
};
const PAGE = ".hi-layer:not([hidden])", FILE = `${PAGE} .hi-file`;
const open = async (o = {}) => { const x = await t.open(APP, { w: 1100, h: 700, settings: on, fresh: true, params: { path: "src/rota.ts" }, ...o }); await x.frame.waitForSelector(".ed-history"); await x.frame.waitForSelector(".cm-content"); return x; };
const names = (frame) => frame.evaluate((q) => [...document.querySelectorAll(q)].map((r) => r.getAttribute("aria-label")), FILE);
const settles = async (what, fn, wanted) => { let got; for (let i = 0; i < 80; i++) { got = await fn(); if (JSON.stringify(got) === JSON.stringify(wanted)) return; await new Promise((ok) => setTimeout(ok, 100)); } assert.deepEqual(got, wanted, what); };
const ask = async (page, frame, words) => { await frame.focus(".cm-content").catch(() => {}); await page.keyboard.press("ControlOrMeta+p"); await frame.waitForSelector(".qo input"); await page.keyboard.type(words); };
const compare = async (page, frame, words, title) => { await ask(page, frame, words); await frame.waitForSelector(`.qo .said:text-is(${JSON.stringify(title)})`); await page.keyboard.press("Enter"); await frame.waitForSelector(`${PAGE} .hi-ends`); };

const ROTA = `export interface Shift { who: string; from: number; to: number }\n\nexport function hours(s: Shift): number {\n  return s.to - s.from;\n}\n`;
git(["init", "-q"]);
put("src/rota.ts", ROTA); put("src/old-name.ts", Array.from({ length: 12 }, (_, i) => `export const stall${i} = ${i};\n`).join("")); put("docs/plan.md", "# Plan\n"); commit("Aiko Tan", 60, "Start the rota");
git(["checkout", "-qb", "fix/lunch"]);
put("src/rota.ts", ROTA.replace("s.to - s.from", "s.to - s.from - (s.lunch ?? 0)")); const lunch = commit("Priya Narayanan", 5, "Take lunch out of the hours\n\nNobody is paid for it.");
git(["mv", "src/old-name.ts", "src/stalls.ts"]); put("logo.bin", "a\0b"); commit("Priya Narayanan", 4, "Call the stalls what they are");
git(["checkout", "-q", "main"]); put("docs/plan.md", "# Plan\n\nParking behind the hall.\n"); commit("Tomas Lind", 2, "Parking"); git(["checkout", "-q", "fix/lunch"]);
put("src/rota.ts", readFileSync(join(ws, "src/rota.ts"), "utf8").replace("export function", "/** Paid hours. */\nexport function")); put("notes/monday.md", "Ask Tomas.\n");

try {
  await check("compare main, typed in Quick open: what this branch and the files now have, without what only main has", async () => {
    const { page, frame } = await open();
    await compare(page, frame, "compare main", "Compare main with your files now");
    const OURS = ["logo.bin, new", "notes/monday.md, new, 1 line added, 0 removed", "src/rota.ts, changed, 2 lines added, 1 removed", "src/stalls.ts, renamed from src/old-name.ts, 0 lines added, 0 removed"];
    await settles("the files", () => names(frame), OURS);
    await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown");
    await frame.waitForSelector(`${PAGE} .diff .dr.add:has-text("lunch ?? 0")`);
    await snap(page, "compare-1-main");
    await frame.click('.hi-ends label:has-text("Leave out what only main has")');
    await settles("all of it", () => names(frame), ["docs/plan.md, changed, 0 lines added, 2 removed", ...OURS]);
    await frame.click('.hi-ends label:has-text("Leave out what only main has")');
    await settles("back", () => names(frame), OURS);
    // To a file, at the line that changed.
    await frame.click(`${FILE}[title="src/rota.ts"]`);
    await frame.waitForSelector(`${PAGE} .diff .dr.add:has-text("Paid hours")`);
    await frame.click(`${PAGE} button:text-is("Open the file")`);
    await frame.waitForSelector('.status:has-text("Ln 3,")');
    assert.equal(await frame.locator(".ed-hist").count(), 0);
    await page.close();
  });

  await check("the ends are picked from a list, by words, and turned round, from the keyboard", async () => {
    const { page, frame } = await open();
    await compare(page, frame, "compare", "Compare main with your files now");
    await frame.click('.hi-end-b[aria-label^="To:"]');
    await frame.waitForSelector(".hi-point");
    await snap(page, "compare-2-pick");
    await page.keyboard.type("nobody is paid");
    await frame.waitForSelector('.hi-point[aria-selected="true"]:has-text("Take lunch out of the hours")');
    await page.keyboard.press("Enter");
    await settles("one commit further", () => names(frame), ["src/rota.ts, changed, 1 line added, 1 removed"]);
    await snap(page, "compare-3-commit");
    await frame.click('.hi-ends button:text-is("Swap")');
    await settles("what main has more", () => names(frame), ["docs/plan.md, changed, 2 lines added, 0 removed"]);
    await frame.click('.hi-end-b[aria-label^="From:"]');
    await page.keyboard.type("fix");
    await frame.waitForSelector('.hi-point[aria-selected="true"]:has-text("fix/lunch")');
    await page.keyboard.press("Escape");
    await frame.waitForSelector(".hi-points", { state: "detached" });
    assert.equal(await frame.locator(".ed-hist").count(), 1, "Escape closed the list alone");
    await page.close();
  });

  await check("from a commit's page, and nothing to show is said plainly", async () => {
    const { page, frame } = await open();
    await ask(page, frame, lunch.slice(0, 9));
    await frame.waitForSelector('.qo .said:text-is("Take lunch out of the hours")');
    await page.keyboard.press("Enter");
    await frame.click(`${PAGE} button:text-is("Compare with now")`);
    await settles("since that commit", async () => (await names(frame)).length, 4);
    await frame.click(`${PAGE} [aria-label="Back"]`);
    await frame.waitForSelector(`${PAGE} .hi-commit h3:text-is("Take lunch out of the hours")`);
    await frame.click('[aria-label="Close history"]');
    await compare(page, frame, "compare main..main", "Compare main with main");
    await frame.waitForSelector(`${PAGE} :text("All files read the same in both.")`);
    await snap(page, "compare-4-same");
    await page.close();
  });

  for (const [theme, w] of [["dark", 1100], ["light", 420], ["dark", 420]]) await check(`${theme}, ${w} wide`, async () => {
    const { page, frame } = await open({ theme, w });
    await compare(page, frame, "compare main", "Compare main with your files now");
    await settles("the files", async () => (await names(frame)).length, 4);
    await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown");
    await snap(page, `compare-5-${theme}-${w}`);
    if (w < 600) { await page.keyboard.press("Enter"); await frame.waitForSelector(`${PAGE} .diff .dr.add`); await snap(page, `compare-6-file-${theme}-${w}`); await page.keyboard.press("Escape"); await frame.waitForSelector(FILE); }
    await frame.click('.hi-end-b[aria-label^="From:"]'); await frame.waitForSelector(".hi-point");
    await snap(page, `compare-7-pick-${theme}-${w}`);
    assert.equal(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.close();
  });

  // ---------------------------------------------------------------- from Terminal
  const settings = async (app, body) => { const r = await fetch(`${host.url}/api/v1/apps/${app}/settings`, { method: "PUT", headers: { authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify(body) }); assert.ok(r.ok, `${app}: ${r.status} ${await r.text()}`); };
  const TERM = "dev.mini.terminal";
  await host.install(TERM);
  const ready = async (page, frame) => {
    const fresh = frame.getByRole("button", { name: "New session" });
    await frame.locator(".xterm-rows").first().or(fresh.first()).first().waitFor({ timeout: 20000 });
    if (await fresh.count()) await fresh.first().click();
    await frame.waitForSelector(".pane-term:not(.hidden) .xterm-rows"); await page.waitForTimeout(1200);
  };
  /** Where on the page `word` is in the terminal. */
  const spot = async (frame, word) => {
    const at = await frame.evaluate((w) => {
      const rows = [...document.querySelectorAll(".pane-term:not(.hidden) .xterm-rows > div")].reverse(), screen = document.querySelector(".pane-term:not(.hidden) .xterm-screen");
      for (const row of rows) { const text = row.textContent.replace(/\u00a0/g, " "), i = text.indexOf(w); if (i < 0) continue; const box = row.getBoundingClientRect(), cell = parseFloat(getComputedStyle(row).fontSize) * 0.6; const r = document.createRange(), walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT); let n, seen = 0; while ((n = walk.nextNode())) { if (seen + n.length > i) { r.setStart(n, i - seen); r.setEnd(n, i - seen + 1); const c = r.getBoundingClientRect(); return { x: c.left + c.width * 2.5, y: box.top + box.height / 2, screen: !!screen, cell }; } seen += n.length; } }
      return null;
    }, word);
    assert.ok(at, `${word} is on the screen`);
    const f = await (await frame.frameElement()).boundingBox();
    return { x: f.x + at.x, y: f.y + at.y };
  };
  const underlined = (frame) => frame.evaluate(() => [...document.querySelectorAll(".xterm-rows span")].filter((x) => /underline/.test(getComputedStyle(x).textDecorationLine)).map((x) => x.textContent).join(""));
  const runs = async (page, frame, line, says) => { await frame.locator(".pane-term:not(.hidden) .xterm-screen").first().click(); await page.keyboard.type(line); await page.keyboard.press("Enter"); await frame.waitForSelector(`.xterm-rows:has-text(${JSON.stringify(says)})`); };

  await check("Terminal, switch off: an id is no link", async () => {
    const { page, frame } = await t.open(TERM, { w: 900, h: 560, fresh: true, settings: { renderer: "dom" } });
    await ready(page, frame);
    await runs(page, frame, "git log --oneline", "Start the rota");
    const p = await spot(frame, git(["rev-parse", "--short", lunch])); await page.mouse.move(p.x, p.y); await page.waitForTimeout(700);
    assert.equal(await underlined(frame), "");
    await page.close();
  });

  await check("Terminal in Mini: the id of a commit in a log is a link, another word is not, and it opens in the Editor", async () => {
    await settings(TERM, { labsCommitLinks: true, renderer: "dom" });
    const { page, frame } = await t.open(TERM, { w: 1300, h: 760, shell: "Terminal" });
    await ready(page, frame);
    const short = git(["rev-parse", "--short", lunch]);
    await runs(page, frame, "clear; echo 'deadbeef1 is none'; git log --oneline", "Start the rota");
    const none = await spot(frame, "deadbeef1 is"); await page.mouse.move(none.x, none.y); await page.waitForTimeout(700);
    assert.equal(await underlined(frame), "");
    const p = await spot(frame, short); await page.mouse.move(p.x, p.y);
    for (let i = 0; i < 40 && (await underlined(frame)) !== short; i++) await page.waitForTimeout(100);
    assert.equal(await underlined(frame), short);
    await snap(page, "commit-links-1-log");
    await page.mouse.click(p.x, p.y); await page.waitForTimeout(500); // without the key it is only a press in the terminal
    assert.equal(page.frames().some((f) => f.url().includes(`/apps/${APP}/`) && new URL(f.url()).searchParams.get("view") === "main"), false);
    await page.keyboard.down("Control"); await page.mouse.move(p.x + 2, p.y); await page.mouse.click(p.x + 2, p.y); await page.keyboard.up("Control");
    let ed;
    for (let i = 0; i < 80 && !ed; i++) { await page.waitForTimeout(250); ed = page.frames().find((f) => f.url().includes(`/apps/${APP}/`) && new URL(f.url()).searchParams.get("view") === "main"); }
    assert.ok(ed, "the Editor opened");
    await ed.waitForSelector('.hi-commit h3:text-is("Take lunch out of the hours")', { timeout: 15000 });
    await ed.waitForSelector('.diff .dr.add:has-text("lunch ?? 0")');
    assert.equal(await ed.locator(".ed-history").count(), 0, "the Editor's own switch is off, and nothing else of it shows");
    await snap(page, "commit-links-2-editor");
    await page.close();
  });
} finally { await t.close(); rmSync(home, { recursive: true, force: true }); }
done(t.errors.filter((e) => !/status of (400|403|404|409)|preload/.test(String(e))));
