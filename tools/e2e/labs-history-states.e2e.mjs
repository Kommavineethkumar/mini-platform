// Editor, Labs "See how a file got here" (`labsHistory`), where a repository is not plain: only partly downloaded, no branch, a
// merge, one inside a bigger folder, pictures and long files, deleted files, more than a page of commits, and git not allowed.
// Needs the real host (--binary): the dev host has no git.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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
const empty = () => { for (const f of readdirSync(ws)) rmSync(join(ws, f), { recursive: true, force: true }); };
/** Commit everything as `who`, `days` ago. */
const commit = (who, days, message, o = {}) => {
  const at = `${Math.floor((Date.now() - days * DAY) / 1000)} +0000`, email = `${who.split(" ")[0].toLowerCase()}@example.com`;
  git(["add", "-A"], o);
  git(["commit", "-q", "--allow-empty", "-m", message], { ...o, env: { GIT_AUTHOR_NAME: who, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: who, GIT_COMMITTER_EMAIL: email, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } });
  return git(["rev-parse", "HEAD"], o);
};


const open = async (o = {}) => {
  const { page, frame } = await t.open(APP, { w: 1100, h: 700, settings: on, fresh: true, ...o });
  await frame.waitForSelector(".status");
  return { page, frame };
};
const WHO = ".cm-who-words", HIST = ".ed-hist", PAGE = ".hi-layer:not([hidden])", ROW = `${PAGE} .hi-row`;
const key = (page, letter) => page.keyboard.press(`Alt+Shift+Key${letter}`);
const at = (frame, words) => frame.waitForSelector(`${ROW}[aria-selected="true"]:has-text(${JSON.stringify(words)})`);
const history = async (o) => { const x = await open(o); await x.frame.waitForSelector(".ed-history"); await x.frame.waitForSelector(".cm-content"); await key(x.page, "H"); await x.frame.waitForSelector(ROW); return x; };

try {
  git(["init", "-q"]);
  for (let i = 0; i < 130; i++) { put("log.txt", `${"line\n".repeat(5)}entry ${i}\n`); commit(i % 40 ? "Tomas Lind" : "Aiko Tan", 130 - i, `Entry ${i}`); }
  await check("more than a page of commits: the rest comes as the list goes down, each once", async () => {
    const { page, frame } = await history({ params: { path: "log.txt" } });
    await at(frame, "Entry 129");
    assert.equal(await frame.locator(ROW).count(), 60);
    for (let i = 0; i < 12 && !(await frame.locator(`${PAGE} .hi-end:has-text("130 commits")`).count()); i++) { await page.keyboard.press("End"); await page.waitForTimeout(250); }
    await page.keyboard.press("End");
    await at(frame, "Entry 0");
    const names = await frame.locator(`${ROW} .hi-row-t`).allTextContents();
    assert.deepEqual(names, Array.from({ length: 130 }, (_, i) => `Entry ${129 - i}`));
    await frame.fill(`${PAGE} .hi-find input`, "aiko");
    await frame.waitForFunction((r) => document.querySelectorAll(r).length === 4, ROW);
    await page.close();
  });

  const whole = mkdtempSync(join(tmpdir(), "mini-history-whole-"));
  execFileSync("cp", ["-r", `${ws}/.`, whole]);
  await check("only partly downloaded: the list ends with why, and the card says so too", async () => {
    empty();
    execFileSync("git", ["clone", "-q", "--depth", "3", `file://${whole}`, ws], { stdio: "ignore" });
    const { page, frame } = await history({ params: { path: "log.txt", line: 1 } });
    await frame.waitForSelector(`${PAGE} .hi-end:has-text("History on this computer stops here")`);
    assert.equal(await frame.locator(ROW).count(), 3);
    await snap(page, "history-30-partly");
    await page.keyboard.press("Escape");
    await key(page, "L");
    await frame.waitForSelector('.hi-card:has-text("History on this computer stops at this commit")');
    await page.close();
  });

  await check("no branch, a merge, a deleted file and a picture", async () => {
    empty();
    git(["init", "-q"]);
    put("a.txt", "one\ntwo\nthree\n"); put("gone.md", "# Kept for later\n\nThe old plan.\n"); put("logo.bin", "a\0b"); put("long.txt", "x\n".repeat(1_300_000)); commit("Aiko Tan", 9, "Start");
    git(["switch", "-qc", "side"]); put("b.txt", "side\n"); const side = commit("Tomas Lind", 8, "From the side");
    git(["switch", "-q", "main"]); put("a.txt", "one\nTWO\nthree\n"); put("logo.bin", "a\0c"); rmSync(join(ws, "gone.md")); commit("Priya Narayanan", 7, "The old plan goes");
    const env = { GIT_AUTHOR_NAME: "Priya Narayanan", GIT_AUTHOR_EMAIL: "p@example.com", GIT_COMMITTER_NAME: "Priya Narayanan", GIT_COMMITTER_EMAIL: "p@example.com" };
    git(["merge", "-q", "--no-ff", "-m", "Take in the side", "side"], { env });
    const merge = git(["rev-parse", "HEAD"]);
    git(["switch", "-q", "--detach"]);
    const { page, frame } = await open({ params: { commit: merge } });
    await frame.waitForSelector(`${PAGE} .hi-commit:has-text("A merge: it joined")`);
    await frame.waitForSelector(`${PAGE} .hi-file:has-text("b.txt")`);
    await snap(page, "history-31-merge");
    await frame.click(`${PAGE} .hi-link:has-text("${side.slice(0, 8)}")`);
    await frame.waitForSelector(`${PAGE} h3:has-text("From the side")`);
    await page.keyboard.press("Escape");
    await frame.click(`${PAGE} .hi-head button:has-text("All commits")`);
    await at(frame, "Take in the side");
    await page.keyboard.press("ArrowDown"); await at(frame, "The old plan goes");
    await page.keyboard.press("Enter");
    await frame.waitForSelector(`${PAGE} .hi-commit h3:has-text("The old plan goes")`);
    await frame.click(`${PAGE} .hi-file:has-text("logo.bin")`);
    await frame.waitForSelector(`${PAGE} .hi-read:has-text("Its lines can't be shown")`);
    await frame.click(`${PAGE} .hi-file:has-text("gone.md")`);
    await frame.waitForSelector(`${PAGE} .hi-read .diff .dr.del:has-text("The old plan.")`);
    await frame.waitForSelector(`${PAGE} .hi-read:has-text("Not in the folder now")`);
    await snap(page, "history-32-deleted");
    // A change of 1.3 million lines: its first part, and that it is only that.
    await page.keyboard.press("Escape"); await at(frame, "The old plan goes"); await page.keyboard.press("End"); await at(frame, "Start"); await page.keyboard.press("Enter");
    await frame.click(`${PAGE} .hi-list .hi-file:has-text("long.txt")`);
    await frame.waitForSelector(`${PAGE} .diff:has-text("only its first part is shown")`, { timeout: 20000 });
    await page.keyboard.press("Escape"); await at(frame, "Start"); await page.keyboard.press("ArrowUp"); await page.keyboard.press("ArrowUp"); await at(frame, "The old plan goes"); await page.keyboard.press("Enter");
    await frame.click(`${PAGE} .hi-file:has-text("gone.md")`);
    // Its history, and its text back as a draft: nothing is put into the folder.
    await frame.click(`${PAGE} .hi-acts button:has-text("History")`);
    await at(frame, "The old plan goes");
    await page.keyboard.press("ArrowDown"); await at(frame, "Start");
    await frame.click(`${PAGE} .hi-bar button:has-text("Open this version as a draft")`);
    await frame.waitForSelector(HIST, { state: "detached" });
    await frame.waitForSelector('.cm-host .cm-line:has-text("The old plan.")');
    assert.deepEqual(readdirSync(ws).sort(), [".git", "a.txt", "b.txt", "logo.bin", "long.txt"]);
    assert.equal(git(["status", "--porcelain"]), "");
    await page.close();
  });

  await check("a file of 60,000 lines: the words come from the stretch around the caret", async () => {
    const { page, frame } = await open({ params: { path: "a.txt" } });
    await frame.waitForSelector(".cm-content");
    put("mid.txt", `${Array.from({ length: 60_000 }, (_, i) => `row ${i}`).join("\n")}\n`); commit("Aiko Tan", 2, "Many rows");
    await frame.waitForSelector('.trow[data-path="mid.txt"]', { timeout: 15000 });
    await frame.click('.trow[data-path="mid.txt"]');
    await frame.waitForSelector('.tabs [data-on="true"][title="mid.txt"]');
    await frame.click('.cm-host .cm-line:has-text("row 3")');
    await frame.waitForSelector(`${WHO}:has-text("Aiko Tan, 2 days ago: Many rows")`, { timeout: 20000 });
    await page.keyboard.press("ControlOrMeta+End"); await page.keyboard.press("ArrowUp");
    await frame.waitForSelector(`${WHO}:has-text("Many rows")`, { timeout: 20000 });
    await page.close();
  });

  await check("a repository inside a bigger folder, and a file next to it that is in none", async () => {
    empty();
    git(["init", "-q", join(ws, "work/shop")], { dir: tmpdir() });
    put("work/shop/src/till.ts", "export const till = 1;\n"); commit("Aiko Tan", 5, "A till", { dir: join(ws, "work/shop") });
    put("work/shop/src/till.ts", "export const till = 2;\n"); commit("Tomas Lind", 2, "Another till", { dir: join(ws, "work/shop") });
    put("plain.txt", "none\n");
    const { page, frame } = await open({ params: { path: "work/shop/src/till.ts", line: 1 } });
    await frame.waitForSelector(".cm-content"); await frame.focus(".cm-content");
    await frame.waitForSelector(`${WHO}:has-text("Tomas Lind, 2 days ago: Another till")`);
    await key(page, "H"); await at(frame, "Another till");
    await frame.waitForSelector(`${PAGE} .dr.add:has-text("till = 2")`);
    await frame.click(`${PAGE} .hi-about button:has-text("Open this commit")`);
    await frame.click(`${PAGE} .hi-bar button:has-text("Open the file")`);
    await frame.waitForSelector(HIST, { state: "detached" });
    await frame.waitForSelector('.tabs [data-on="true"][title="work/shop/src/till.ts"]');
    await frame.click('.trow[data-path="plain.txt"]');
    await frame.waitForSelector(".ed-history", { state: "detached" });
    await key(page, "H");
    await frame.waitForSelector(`${HIST}:has-text("not kept in git")`);
    await page.close();
  });

  await check("this folder is part of a bigger repository: said, with what to do", async () => {
    empty();
    git(["init", "-q", dirname(ws)], { dir: tmpdir() });
    put("in.txt", "in\n");
    const { page, frame } = await open({ params: { path: "in.txt" } });
    await frame.waitForSelector(".cm-content"); await key(page, "H");
    await frame.waitForSelector(`${HIST}:has-text("part of a bigger repository")`);
    await snap(page, "history-33-bigger");
    await page.close();
    rmSync(join(dirname(ws), ".git"), { recursive: true, force: true });
  });

  await check("git not allowed: nothing in the way, and the key says where to allow it", async () => {
    git(["init", "-q"]); commit("Aiko Tan", 1, "In");
    const call = async (method, path) => { const r = await fetch(t.host.url + path, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" } }); return r.json().catch(() => null); };
    const grants = await call("GET", "/api/v1/grants"), mine = (grants?.grants ?? grants ?? []).find((g) => g.appId === APP && g.capability === "host.git");
    assert.ok(mine, "the grant is listed");
    await call("DELETE", `/api/v1/grants/${mine.id}`);
    const { page, frame } = await open({ params: { path: "in.txt" } });
    await frame.waitForSelector(".cm-content"); await frame.focus(".cm-content");
    await page.waitForTimeout(900);
    assert.equal(await frame.locator(`${WHO}, .ed-history`).count(), 0);
    await key(page, "H");
    await frame.waitForSelector(`${HIST}:has-text("not allowed to use git")`);
    await snap(page, "history-34-not-allowed");
    await page.close();
  });
} finally { await t.close(); rmSync(home, { recursive: true, force: true }); }
done(t.errors.filter((e) => !/status of (400|403|404|409)/.test(String(e))));
