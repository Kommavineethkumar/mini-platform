// Editor, Labs "Review and commit" (`labsCommit`): a real git repository in the workspace folder, reviewed and committed.
// Needs the real host (--binary): the dev host has no git.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

// The person's own git settings must not decide what happens here (a name, signing): the host starts git with this HOME.
const home = mkdtempSync(join(tmpdir(), "mini-commit-home-"));
process.env.HOME = home;
for (const k of Object.keys(process.env)) if (k.startsWith("GIT_")) delete process.env[k];
writeFileSync(join(home, ".gitconfig"), "[init]\n\tdefaultBranch = main\n[user]\n\tuseConfigOnly = true\n");
const { check, done, setup, snap } = await import("./lib.mjs");

const t = await setup();
const ws = t.host.workspace, APP = "dev.mini.editor", on = { labsCommit: true };
const git = (...args) => execFileSync("git", ["-C", ws, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: process.env });
const put = (path, text) => { mkdirSync(dirname(join(ws, path)), { recursive: true }); writeFileSync(join(ws, path), text); };
const disk = (path) => readFileSync(join(ws, path), "utf8");
const status = () => git("status", "--porcelain").split("\n").filter(Boolean).sort();
const committed = () => git("show", "--name-status", "--format=", "HEAD").trim().split("\n").sort();

const PRICES = `// What each stall pays for a weekend.
export interface Stall {
  name: string;
  tables: number;
  power: boolean;
}

const TABLE = 14;
const POWER = 6;

export function priceOf(stall: Stall): number {
  return stall.tables * TABLE + (stall.power ? POWER : 0);
}

${Array.from({ length: 24 }, (_, i) => `export const row${i + 1} = { from: ${i * 4 + 1}, to: ${i * 4 + 4} };`).join("\n")}

/** The whole market, in one number. */
export function total(stalls: Stall[]): number {
  return stalls.reduce((sum, stall) => sum + priceOf(stall), 0);
}
`;

const open = async (o = {}) => {
  const { page, frame } = await t.open(APP, { w: 1100, h: 720, settings: on, ...o });
  await frame.waitForSelector(".status");
  return { page, frame };
};
const BRANCH = ".ed-branch", KEY = "Alt+Shift+KeyC";
const says = (frame, words) => frame.waitForSelector(`${BRANCH}:has-text("${words}")`, { timeout: 15000 });
const row = (path) => `.gc-row[title="${path}"], .gc-row[title$="→ ${path}"]`;
const main = (frame, label) => frame.waitForSelector(`.gc-go .btn:has-text("${label}")`);
const answer = async (frame, words) => { await frame.waitForSelector(`.gc-said:has-text("${words}")`, { timeout: 20000 }); };
const show = async (frame) => { await frame.click(BRANCH); await frame.waitForSelector(".ed-commit"); };
const close = async (page, frame) => { await page.keyboard.press("Escape"); await frame.waitForSelector(".ed-commit", { state: "detached" }); };

try {
  put("README.md", "# Riverside market\n\nOpens at nine.\n");
  await check("not a repository: nothing in the status bar, and the view says so plainly", async () => {
    const { page, frame } = await open({ fresh: true, params: { changes: true } });
    await frame.waitForSelector('.ed-commit:has-text("Not a git repository")');
    assert.equal(await frame.locator(BRANCH).count(), 0);
    await snap(page, "commit-0-no-repository");
    // git init in Terminal shows by itself.
    git("init", "-q");
    await page.waitForTimeout(300);
    await frame.click('.ed-commit button:has-text("Look again")');
    await says(frame, "main, 1 changed");
    await page.close();
  });

  await check("switch off: no trace of it, and git is not asked", async () => {
    const calls = [];
    const { page, frame } = await open({ settings: undefined, fresh: true, onPage: (p) => p.on("request", (r) => { if (/host\.git/.test(`${r.url()} ${r.postData() ?? ""}`)) calls.push(r.url()); }) });
    await frame.waitForSelector('.trow[data-path="README.md"]');
    await page.keyboard.press(KEY);
    await page.waitForTimeout(500);
    assert.equal(await frame.locator(`${BRANCH}, .ed-commit, .gmark`).count(), 0);
    assert.deepEqual(calls, []);
    await page.close();
  });

  const { page, frame } = await open();
  await check("the first commit: no name set yet is said with the two commands, and then it works", async () => {
    await says(frame, "main, 1 changed");
    await show(frame);
    await frame.waitForSelector('.gc-line:has-text("This will be the first commit")');
    await main(frame, "Commit 1 file");
    await frame.fill(".gc-msg", "Start the market's notes");
    await page.keyboard.press("ControlOrMeta+Enter");
    await answer(frame, "git does not know your name and email yet");
    assert.match(await frame.locator(".gc-run pre").textContent(), /git config --global user\.name[\s\S]*user\.email/);
    await snap(page, "commit-1-who-are-you");
    assert.deepEqual(status(), ["?? README.md"], "a commit that did not happen leaves nothing staged");
    git("config", "user.name", "Priya N"); git("config", "user.email", "priya@example.com");
    assert.equal(await frame.locator(".gc-msg").inputValue(), "Start the market's notes");
    await frame.click('.gc-go .btn:has-text("Commit 1 file")');
    await answer(frame, "Committed 1 file to");
    await frame.waitForSelector('.ed-commit:has-text("Nothing to commit")');
    assert.equal(git("log", "--format=%s").trim(), "Start the market's notes");
    assert.equal(await frame.locator(BRANCH).textContent(), "main");
    await snap(page, "commit-2-clean");
    await close(page, frame);
  });

  put("src/prices.ts", PRICES); put("src/rota.ts", "export const rota = [];\n"); put("docs/old-map.md", "# Map of last year\n\nTwo rows.\n"); put("data/stalls.json", '{ "stalls": 24 }\n'); put("logo.bin", "a\0b");
  git("add", "-A"); git("commit", "-q", "-m", "Prices and rota");
  await check("what a command in Terminal did shows by itself: the branch, the count and the words in the list", async () => {
    put("src/prices.ts", PRICES.replace("TABLE = 14", "TABLE = 15").replace("sum + priceOf(stall), 0)", "sum + priceOf(stall), 0) // before tax"));
    put("notes/van.md", "# The van\n\nLeaves at nine.\nTomas drives.\n");
    rmSync(join(ws, "docs/old-map.md"));
    git("mv", "data/stalls.json", "data/tables.json");
    put("logo.bin", "a\0c");
    await says(frame, "main, 5 changed");
    await frame.click('.trow[data-path="src"]');
    await frame.waitForSelector('.trow[data-path="src/prices.ts"] .gmark.changed');
    assert.match((await frame.locator('.trow[data-path="src/prices.ts"]').textContent()) ?? "", /, changed$/);
    assert.match((await frame.locator('.trow[data-path="notes"]').textContent()) ?? "", /1 changed inside/);
    await snap(page, "commit-3-list-marks");
  });

  await check("the view: each file in words with its lines, and one file's change beside the list", async () => {
    await frame.click('.trow[data-path="src/prices.ts"]');
    await frame.waitForSelector(".cm-content");
    await page.keyboard.press(KEY);
    await main(frame, "Commit 5 files");
    await frame.waitForFunction(() => document.querySelectorAll(".gc-row .gc-n").length >= 5);
    const kinds = await frame.locator(".gc-row").evaluateAll((els) => els.map((e) => `${e.title}: ${e.querySelector(".gc-kind").textContent}`));
    assert.deepEqual(kinds, ["data/stalls.json → data/tables.json: renamed", "docs/old-map.md: deleted", "logo.bin: changed", "src/prices.ts: changed", "notes/van.md: new"]);
    // It opens at the file that is open in the Editor.
    await frame.waitForSelector('.gc-diff .dr.add:has-text("const TABLE = 15")');
    assert.equal(await frame.locator(".gc-diff .dr.gap").count(), 2);
    await snap(page, "commit-4-review-light");
  });

  await check("keyboard: next and previous file from the change, and Open the file at the line", async () => {
    await page.keyboard.press("Enter");
    await page.keyboard.press("Alt+ArrowDown");
    await frame.waitForSelector('.gc-diff .dr.add:has-text("Leaves at nine")');
    await page.keyboard.press("Alt+ArrowUp");
    await frame.waitForSelector('.gc-diff .dr.del:has-text("const TABLE = 14")');
    await frame.click('.gc-bar .btn:has-text("Open the file")');
    await frame.waitForSelector(".ed-commit", { state: "detached" });
    await frame.waitForSelector('.status:has-text("Ln 8,")');
    await page.keyboard.press(KEY);
    await frame.waitForSelector('.gc-row[aria-selected="true"][title="src/prices.ts"]');
  });

  await check("only the ticked files go in, ticks outlive a refresh, and what somebody staged stays staged", async () => {
    await page.keyboard.press("Space"); // prices.ts stays out
    await main(frame, "Commit 4 files");
    git("add", "src/prices.ts");
    await frame.waitForSelector('.gc-row[title="src/prices.ts"] .gc-note:has-text("Stays staged")', { timeout: 15000 });
    put("src/rota.ts", "export const rota = [\"Aiko\"];\n");
    await main(frame, "Commit 5 files");
    await frame.click(`${row("src/rota.ts")} >> .gc-tick`);
    await main(frame, "Commit 4 files");
    await frame.click(".gc-msg");
    await page.keyboard.type("Rename the tables, note the van");
    await snap(page, "commit-5-ticks-light");
    await page.keyboard.press("ControlOrMeta+Enter");
    await answer(frame, "2 files left.");
    assert.deepEqual(committed(), ["A\tnotes/van.md", "D\tdocs/old-map.md", "M\tlogo.bin", "R100\tdata/stalls.json\tdata/tables.json"]);
    assert.deepEqual(status(), [" M src/rota.ts", "M  src/prices.ts"]);
    assert.equal(await frame.locator(".gc-msg").inputValue(), "");
    await says(frame, "main, 2 changed");
    await snap(page, "commit-6-done-light");
  });

  await check("a partly staged file starts unticked and says why", async () => {
    put("src/prices.ts", `${disk("src/prices.ts")}\nexport const LATE = 20;\n`);
    await frame.waitForSelector('.gc-row[title="src/prices.ts"][aria-checked="false"] .gc-note:has-text("Partly staged")', { timeout: 15000 });
    await frame.click('.gc-sum .btn:has-text("Tick all")');
    await main(frame, "Commit 2 files");
    await frame.fill(".gc-msg", "Late stalls");
    await page.keyboard.press("ControlOrMeta+Enter");
    await answer(frame, "Nothing is left to commit.");
    assert.match(git("show", "HEAD:src/prices.ts"), /LATE = 20/);
    assert.deepEqual(status(), []);
    await close(page, frame);
  });

  await check("a file git should stop following: committed with the file left where it is, and brought back without touching it", async () => {
    put("src/keys.env", "ONE=1\n"); git("add", "src/keys.env"); git("commit", "-q", "-m", "Keys, by mistake");
    put("src/keys.env", "ONE=2\n"); put(".gitignore", "*.env\n"); git("rm", "-q", "--cached", "src/keys.env");
    await page.keyboard.press(KEY);
    await main(frame, "Commit 2 files");
    await frame.click(row("src/keys.env"));
    await frame.click('.gc-bar .btn:has-text("Bring back")');
    await answer(frame, "git follows keys.env again.");
    assert.equal(disk("src/keys.env"), "ONE=2\n");
    git("rm", "-q", "--cached", "src/keys.env");
    await frame.waitForSelector(`${row("src/keys.env")} >> .gc-kind.deleted`, { timeout: 15000 });
    await frame.fill(".gc-msg", "Keep the keys out");
    await page.keyboard.press("ControlOrMeta+Enter");
    await answer(frame, "Committed 2 files to");
    assert.deepEqual(committed(), ["A\t.gitignore", "D\tsrc/keys.env"]);
    assert.equal(disk("src/keys.env"), "ONE=2\n");
    await close(page, frame);
  });

  await check("edits that are not saved: said, saved first, and never left behind silently", async () => {
    await frame.click(".cm-content");
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("export const EARLY = 7;\n");
    await page.keyboard.press(KEY);
    await frame.waitForSelector('.gc-line:has-text("prices.ts has edits that are not saved")');
    await snap(page, "commit-7-unsaved-only");
    put("src/rota.ts", "export const rota = [\"Aiko\", \"Lena\"];\n");
    await frame.click('.gc-line .btn:has-text("Save it")');
    await main(frame, "Commit 2 files");
    await page.keyboard.press("Escape");
    await frame.waitForSelector(".ed-commit", { state: "detached" });
    await frame.click(".cm-content");
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("// checked\n");
    await page.keyboard.press(KEY);
    await main(frame, "Save and commit 2 files");
    await frame.fill(".gc-msg", "Early stalls");
    await snap(page, "commit-8-save-first");
    await page.keyboard.press("ControlOrMeta+Enter");
    await answer(frame, "Committed 2 files to");
    assert.match(git("show", "HEAD:src/prices.ts"), /EARLY = 7;\n\/\/ checked/);
  });

  await check("put back by name, with Undo; a new file deleted and back", async () => {
    const mine = disk("src/prices.ts").replace("POWER = 6", "POWER = 9");
    put("src/prices.ts", mine); put("src/new-idea.ts", "export const idea = 1;\n");
    await main(frame, "Commit 2 files");
    await frame.click(row("src/prices.ts"));
    await frame.click('.gc-bar .btn:has-text("Put back")');
    await frame.waitForSelector('.mini-dialog:has-text("Put prices.ts back?")');
    await snap(page, "commit-9-put-back");
    await frame.click('.mini-dialog .btn:has-text("Put it back")');
    await answer(frame, "You put prices.ts back as it was.");
    assert.match(disk("src/prices.ts"), /POWER = 6/);
    await frame.click('.gc-send .btn:has-text("Undo")');
    await answer(frame, "prices.ts has your changes again.");
    assert.equal(disk("src/prices.ts"), mine);
    await frame.click(row("src/new-idea.ts"));
    await frame.click('.gc-bar .btn:has-text("Delete")');
    await frame.click('.mini-dialog .btn:has-text("Delete file")');
    await answer(frame, "You deleted new-idea.ts.");
    assert.equal(existsSync(join(ws, "src/new-idea.ts")), false);
    await frame.click('.gc-send .btn:has-text("Undo")');
    await answer(frame, "new-idea.ts is back.");
    assert.equal(disk("src/new-idea.ts"), "export const idea = 1;\n");
    // Changed since: there is nothing to undo any more, and the file is left alone.
    await frame.click(row("src/prices.ts"));
    await frame.click('.gc-bar .btn:has-text("Put back")');
    await frame.click('.mini-dialog .btn:has-text("Put it back")');
    await answer(frame, "You put prices.ts back as it was.");
    put("src/prices.ts", mine);
    await frame.waitForSelector('.gc-send .btn:has-text("Undo")', { state: "detached", timeout: 15000 });
  });

  await check("a hook that says no: its words are shown, nothing is committed or left staged", async () => {
    const hook = join(ws, ".git/hooks/pre-commit"), before = git("rev-parse", "HEAD");
    writeFileSync(hook, '#!/bin/sh\nprintf "\\033[31mlint\\033[0m src/new-idea.ts\\n  1:14  a number without a name\\n\\n1 problem\\n"\nexit 1\n'); chmodSync(hook, 0o755);
    await main(frame, "Commit 2 files");
    await frame.fill(".gc-msg", "An idea");
    await page.keyboard.press("ControlOrMeta+Enter");
    await answer(frame, "A check that runs before each commit stopped this one");
    assert.equal(await frame.locator(".gc-out").textContent(), "lint src/new-idea.ts\n  1:14  a number without a name\n\n1 problem");
    await snap(page, "commit-10-hook-light");
    assert.equal(git("rev-parse", "HEAD"), before);
    assert.deepEqual(status(), [" M src/prices.ts", "?? src/new-idea.ts"]);
    assert.equal(await frame.locator(".gc-msg").inputValue(), "An idea");
    rmSync(hook);
    await page.keyboard.press("ControlOrMeta+Enter");
    await answer(frame, "Committed 2 files to");
  });

  // A GitHub address whose ssh is a script here: Mini's host sends only to GitHub, and nothing leaves this computer.
  const server = join(home, "server.git"), ssh = join(home, "ssh.sh");
  execFileSync("git", ["init", "-q", "--bare", server]);
  writeFileSync(ssh, `#!/bin/sh\nfor last; do :; done\ncase "$last" in git-receive-pack*) exec git-receive-pack ${server};; *) exec git-upload-pack ${server};; esac\n`); chmodSync(ssh, 0o755);
  await check("sending is its own press: a new branch, then by number, and a refusal in plain words", async () => {
    git("config", "core.sshCommand", ssh); git("remote", "add", "origin", "git@github.com:riverside/market.git");
    await frame.waitForSelector('.gc-send .btn:has-text("Send this branch")', { timeout: 15000 });
    assert.equal(execFileSync("git", ["-C", server, "for-each-ref"], { encoding: "utf8" }), "", "a commit alone sends nothing");
    await frame.click('.gc-send .btn:has-text("Send this branch")');
    await answer(frame, "Sent main to GitHub.");
    assert.equal(execFileSync("git", ["-C", server, "rev-parse", "main"], { encoding: "utf8" }), git("rev-parse", "HEAD"));
    put("README.md", "# Riverside market\n\nOpens at eight.\n");
    await main(frame, "Commit 1 file");
    await frame.fill(".gc-msg", "Open an hour earlier");
    await page.keyboard.press("ControlOrMeta+Enter");
    await frame.waitForSelector('.gc-send .btn:has-text("Send 1 commit")');
    await snap(page, "commit-11-send-light");
    const other = join(home, "other");
    const g = (...a) => execFileSync("git", ["-C", other, "-c", "user.name=Tomas", "-c", "user.email=t@example.com", ...a], { env: process.env });
    execFileSync("git", ["clone", "-q", "-b", "main", server, other]);
    writeFileSync(join(other, "tomas.md"), "hello\n"); g("add", "-A"); g("commit", "-q", "-m", "From Tomas"); g("push", "-q", "origin", "main");
    await frame.click('.gc-send .btn:has-text("Send 1 commit")');
    await answer(frame, "The history has split: you made 1 commit here while 1 other commit arrived on origin/main.");
    await snap(page, "commit-12-rejected");
    git("pull", "-q", "--rebase");
    await frame.click('.gc-send .btn:has-text("Send 1 commit")');
    await answer(frame, "Sent 1 commit to GitHub.");
  });

  await check("a merge with a conflict: said, held, marked as fixed, and finished", async () => {
    git("switch", "-q", "-c", "spring"); put("README.md", "# Riverside market\n\nOpens at ten in spring.\n"); put("spring.md", "Spring.\n"); git("add", "-A"); git("commit", "-q", "-m", "Spring hours");
    git("switch", "-q", "main"); put("README.md", "# Riverside market\n\nOpens at seven.\n"); git("commit", "-q", "-am", "Earlier still");
    assert.throws(() => git("merge", "spring"));
    await says(frame, "main, 1 file in conflict");
    await frame.waitForSelector('.gc-row[title="README.md"] .gc-kind.conflict');
    await frame.waitForSelector('.gc-hint:has-text("git takes no commit until it is settled")');
    assert.equal(await frame.locator(".gc-go .btn").isDisabled(), true);
    await frame.click(row("README.md"));
    await frame.waitForSelector(".gc-diff .dr.add");
    await snap(page, "commit-13-conflict");
    await frame.click('.gc-bar .btn:has-text("Mark as fixed")');
    await answer(frame, "README.md still has the lines git put around the two versions");
    put("README.md", "# Riverside market\n\nOpens at seven, at ten in spring.\n");
    await frame.click('.gc-bar .btn:has-text("Mark as fixed")');
    await main(frame, "Finish the merge");
    assert.match(await frame.locator(".gc-msg").inputValue(), /^Merge branch 'spring'/);
    await snap(page, "commit-14-merge");
    await frame.click('.gc-go .btn:has-text("Finish the merge")');
    await answer(frame, "Finished the merge");
    assert.equal(git("log", "-1", "--format=%P").trim().split(" ").length, 2);
    assert.deepEqual(status(), []);
  });

  await check("no branch: said, with what to do", async () => {
    git("switch", "-q", "--detach");
    await says(frame, "No branch");
    await frame.waitForSelector('.gc-line:has-text("on no branch")');
    git("switch", "-q", "main");
    await says(frame, "main");
    await close(page, frame);
    await page.close();
  });

  await check("a lot of files: the list is capped and says so, the ticks still count", async () => {
    for (let i = 0; i < 2300; i++) put(`out/part-${String(i % 23).padStart(2, "0")}/file-${i}.txt`, `${i}\n`);
    put("src/rota.ts", "export const rota = [];\n");
    const { page, frame } = await open({ fresh: true });
    await says(frame, "main, 2,301 changed");
    const began = Date.now();
    await show(frame);
    await main(frame, "Commit 500 files");
    console.log(`       the view with 2,301 changed files: ${Date.now() - began} ms`);
    await frame.waitForSelector('.gc-line:has-text("only the ones listed go into a commit")');
    assert.equal(await frame.locator(".gc-row").first().getAttribute("title"), "src/rota.ts", "files git knows come before new ones");
    await snap(page, "commit-15-many");
    await frame.click('.gc-sum .btn:has-text("Untick all")');
    await frame.focus(".gc-list"); await page.keyboard.press("Home"); await page.keyboard.press("Space");
    await main(frame, "Commit 1 file");
    await page.close();
    rmSync(join(ws, "out"), { recursive: true });
  });

  put("src/prices.ts", `${disk("src/prices.ts").replace("POWER = 9", "POWER = 8")}`); put("notes/van.md", "# The van\n\nLeaves at eight.\n"); put("notes/a-rather-long-name-for-a-small-note-about-parking.md", "Park behind the hall.\n");
  for (const [theme, w] of [["dark", 1100], ["light", 420], ["dark", 420]]) await check(`${theme}, ${w} wide`, async () => {
    const { page, frame } = await open({ theme, w, fresh: true });
    await says(frame, "main, 4 changed");
    await show(frame);
    await main(frame, "Commit 4 files");
    await frame.waitForSelector(".gc-row .gc-n");
    await frame.fill(".gc-msg", "Van leaves an hour earlier");
    await snap(page, `commit-16-list-${theme}-${w}`);
    if (w < 600) {
      await frame.focus(".gc-list"); await page.keyboard.press("Home"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter");
      await frame.waitForSelector(".gc-list", { state: "detached" });
      await page.keyboard.press("Alt+ArrowUp"); await page.keyboard.press("Alt+ArrowDown");
      await frame.waitForSelector('.gc-diff .dr.add:has-text("POWER = 8")');
      await snap(page, `commit-17-change-${theme}-${w}`);
      await page.keyboard.press("Escape");
      await frame.waitForSelector(".gc-list");
      assert.equal(await frame.evaluate(() => document.activeElement?.classList.contains("gc-list")), true, "the keyboard is back in the list");
    }
    assert.equal(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.close();
  });

  await check("allowed again or not: a grant taken back is said, with the way to the Library", async () => {
    const call = async (method, path, body) => { const r = await fetch(t.host.url + path, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); return r.json().catch(() => null); };
    const grants = await call("GET", "/api/v1/grants");
    const mine = (grants?.grants ?? grants ?? []).find((g) => g.appId === APP && g.capability === "host.git");
    assert.ok(mine, "the grant is listed");
    await call("DELETE", `/api/v1/grants/${mine.id}`);
    const { page, frame } = await open({ fresh: true });
    await says(frame, "not allowed");
    await show(frame);
    await frame.waitForSelector('.ed-commit:has-text("The Editor is not allowed to use git in this folder")');
    await frame.waitForSelector('.ed-commit .btn:has-text("Open in Library")');
    await snap(page, "commit-18-not-allowed");
    await page.close();
  });
} finally { await t.close(); rmSync(home, { recursive: true, force: true }); }
// The host answers some looks with a refusal on purpose here (not a repository, a hook, a push that was turned away).
done(t.errors.filter((e) => !/status of (400|403|404|409)/.test(String(e))));
