// Editor, Labs "Switch branches from the Editor" (`labsBranches`): a real git repository and a real server for it (another folder,
// reached the way ssh would be). Needs the real host (--binary): the dev host has no git.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

// The person's own git settings must not decide what happens here: the host starts git with this HOME.
const home = mkdtempSync(join(tmpdir(), "mini-branches-home-"));
process.env.HOME = home;
for (const k of Object.keys(process.env)) if (k.startsWith("GIT_")) delete process.env[k];
writeFileSync(join(home, ".gitconfig"), "[init]\n\tdefaultBranch = main\n[user]\n\tname = Priya N\n\temail = priya@example.com\n");
const { check, done, setup, snap, SLOW } = await import("./lib.mjs");

const t = await setup();
const ws = t.host.workspace, APP = "dev.mini.editor", on = { labsBranches: true };
const run = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: process.env });
const git = (...args) => run(ws, ...args);
const put = (path, text, dir = ws) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); };
const disk = (path) => readFileSync(join(ws, path), "utf8");
const branch = () => git("branch", "--show-current").trim();
let hour = 60;
const commit = (words) => { git("add", "-A"); process.env.GIT_COMMITTER_DATE = `${Math.floor(Date.now() / 1000) - hour * 3600} +0000`; hour = Math.max(1, hour * 0.7); git("commit", "-q", "-m", words); delete process.env.GIT_COMMITTER_DATE; };

const KEY = "Alt+Shift+KeyB", ITEM = ".ed-branch";
const open = async (o = {}) => { const { page, frame } = await t.open(APP, { w: 1100, h: 720, settings: on, ...o }); await frame.waitForSelector(".status"); return { page, frame }; };
const says = (frame, words) => frame.waitForSelector(`${ITEM}:has-text("${words}")`, { timeout: 15000 * SLOW });
const menu = async (page, frame) => { if (!await frame.evaluate(() => document.hasFocus())) await frame.focus(ITEM); await page.keyboard.press(KEY); await frame.waitForSelector(".br"); await frame.waitForFunction(() => document.querySelector('.br-list[aria-busy="true"]') === null); };
const names = (frame) => frame.locator(".br-row .n b").allTextContents();
const act = (words) => `.br-act:has-text("${words}")`;
const closed = (frame) => frame.waitForSelector(".br", { state: "detached", timeout: 20000 * SLOW });
const line = (frame, words) => frame.waitForSelector(`.br-line:has-text("${words}")`, { timeout: 20000 * SLOW });

const ROTA = `// Who is on the stall, by day.\nexport const rota = {\n${["sat", "sun"].map((d) => `  ${d}: ["Aiko", "Tomas"],`).join("\n")}\n};\n${Array.from({ length: 60 }, (_, i) => `// note ${i + 1}`).join("\n")}\n`;

try {
  await check("not a repository, or switched off: no trace, and git is not asked", async () => {
    put("README.md", "# Riverside market\n");
    const calls = [];
    const first = await open({ settings: undefined, fresh: true, onPage: (p) => p.on("request", (r) => { if (/host\.git/.test(`${r.url()} ${r.postData() ?? ""}`)) calls.push(r.url()); }) });
    await first.frame.waitForSelector('.trow[data-path="README.md"]');
    await first.page.keyboard.press(KEY);
    await first.page.waitForTimeout(500);
    assert.equal(await first.frame.locator(`${ITEM}, .br`).count(), 0);
    assert.deepEqual(calls, []);
    await first.page.close();
    const { page, frame } = await open({ fresh: true });
    await frame.waitForSelector('.trow[data-path="README.md"]');
    await page.waitForTimeout(500);
    assert.equal(await frame.locator(ITEM).count(), 0);
    await page.close();
  });

  git("init", "-q"); put("src/rota.ts", ROTA); put("src/prices.ts", "export const TABLE = 14;\n"); commit("Rota and prices");
  git("branch", "old-notes");
  git("switch", "-q", "-c", "rota-fix"); put("src/rota.ts", ROTA.replace("Tomas\"],\n  sun", "Lena\"],\n  sun")); put("src/swap.ts", "export const swap = true;\n"); commit("Swap Tomas for Lena on Saturday");
  git("switch", "-q", "main");

  const { page, frame } = await open({ fresh: true });
  await check("the branch opens a menu: the open one first, the others with their last commit, ready to pick", async () => {
    await says(frame, "main");
    await frame.click(ITEM);
    await frame.waitForSelector('.br-row:has-text("Swap Tomas")');
    assert.deepEqual(await names(frame), ["main", "rota-fix", "old-notes"]);
    assert.equal(await frame.locator('.br-row[aria-selected="true"] .n b').textContent(), "rota-fix");
    await frame.waitForSelector('.br-row:has-text("old-notes") .state:has-text("merged")');
    assert.equal(await frame.evaluate(() => document.activeElement?.getAttribute("role")), "combobox");
    await snap(page, "branches-1-menu-light");
    await page.keyboard.press("Escape");
    await closed(frame);
    assert.equal(await frame.evaluate(() => document.activeElement?.classList.contains("ed-branch")), true);
  });

  await check("switching reads the open files again and leaves the caret where it was", async () => {
    await frame.click('.trow[data-path="src"]');
    await frame.click('.trow[data-path="src/rota.ts"]');
    await frame.waitForSelector('.cm-content:has-text("Who is on")');
    await page.keyboard.press("ControlOrMeta+g"); await page.keyboard.type("40"); await page.keyboard.press("Enter");
    await frame.waitForSelector('.status:has-text("Ln 40,")');
    await menu(page, frame);
    await page.keyboard.type("fix");
    await frame.waitForSelector('.br-row[aria-selected="true"]:has-text("rota-fix")');
    await page.keyboard.press("Enter");
    await closed(frame);
    await says(frame, "rota-fix");
    assert.equal(branch(), "rota-fix");
    await frame.waitForSelector('.status:has-text("Ln 40,")');
    await page.keyboard.press("ControlOrMeta+Home");
    await frame.waitForSelector('.cm-line:has-text("Lena")', { timeout: 10000 * SLOW });
    assert.equal(await frame.evaluate(() => document.activeElement?.classList.contains("cm-content")), true, "the keyboard is in the text");
  });

  await check("a file that is not on the other branch says so, and is whole again on the way back", async () => {
    await frame.click('.trow[data-path="src/swap.ts"]');
    await frame.waitForSelector('.cm-content:has-text("swap = true")');
    await menu(page, frame); await page.keyboard.type("main"); await page.keyboard.press("Enter");
    await frame.waitForSelector('.ed-ext:has-text("swap.ts is not on main. You still see it as it was on rota-fix.")', { timeout: 20000 * SLOW });
    await snap(page, "branches-2-not-here");
    git("switch", "-q", "rota-fix"); // in Terminal, say
    await says(frame, "rota-fix");
    await frame.waitForSelector('.ed-ext:has-text("is not on")', { state: "detached", timeout: 15000 * SLOW });
    git("switch", "-q", "main");
    await frame.waitForSelector('.ed-ext:has-text("swap.ts is not on main")', { timeout: 15000 * SLOW });
    await frame.click('.ed-ext .btn:has-text("Close it")');
    await frame.waitForSelector('.tab[title*="swap.ts"]', { state: "detached" });
  });

  await check("a new branch in plain words, with changes that are not committed coming along", async () => {
    put("src/prices.ts", "export const TABLE = 15;\n");
    await menu(page, frame);
    await frame.click(act("Start a new branch from here"));
    await page.keyboard.type("Raise the prices, a bit!");
    await frame.waitForSelector('.br-name:has-text("raise-the-prices-a-bit")');
    await snap(page, "branches-3-new");
    await page.keyboard.press("Enter");
    await closed(frame);
    await says(frame, "raise-the-prices-a-bit");
    assert.equal(disk("src/prices.ts"), "export const TABLE = 15;\n");
    await menu(page, frame);
    await page.keyboard.type("Main");
    assert.equal(await frame.locator(".br-row.new").count(), 1);
    await frame.click(".br-row.new");
    await frame.fill('.br-page input', "main");
    await frame.waitForSelector('.br-says:has-text("There already is a branch named main")');
    await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
    await closed(frame);
    commit("Dearer tables");
  });

  await check("files that would be written over: named, put aside, then offered on the way back", async () => {
    put("src/prices.ts", "export const TABLE = 16;\n"); put("notes.md", "Ask Omar.\n");
    await menu(page, frame); await page.keyboard.type("main"); await page.keyboard.press("Enter");
    await frame.waitForSelector('.br-stop:has-text("main has other versions of files you changed and did not commit.")', { timeout: 20000 * SLOW });
    assert.deepEqual(await frame.locator(".br-files li").allTextContents(), ["src/prices.ts"]);
    await snap(page, "branches-4-would-overwrite");
    assert.equal(branch(), "raise-the-prices-a-bit");
    await page.keyboard.press("Enter"); // the way on has the keyboard
    await closed(frame);
    assert.equal(branch(), "main");
    assert.equal(disk("src/prices.ts"), "export const TABLE = 14;\n"); assert.equal(existsSync(join(ws, "notes.md")), false);
    await menu(page, frame); await page.keyboard.type("raise"); await page.keyboard.press("Enter"); await closed(frame);
    await frame.waitForSelector('.ed-ext:has-text("You put changes aside on raise-the-prices-a-bit")', { timeout: 20000 * SLOW });
    await snap(page, "branches-5-back-again");
    await frame.click('.ed-ext .btn:has-text("Bring them back")');
    await frame.waitForSelector('.ed-ext:has-text("You put changes aside")', { state: "detached", timeout: 20000 * SLOW });
    assert.equal(disk("src/prices.ts"), "export const TABLE = 16;\n"); assert.equal(disk("notes.md"), "Ask Omar.\n");
    assert.equal(git("stash", "list"), "");
  });

  await check("edits that are not saved are asked about first, and are never lost", async () => {
    git("restore", "."); rmSync(join(ws, "notes.md"), { force: true });
    await frame.click('.trow[data-path="src/prices.ts"]');
    await frame.waitForSelector('.cm-line:has-text("TABLE = 15")', { timeout: 15000 * SLOW });
    await frame.click(".cm-content"); await page.keyboard.press("ControlOrMeta+End"); await page.keyboard.type("export const LATE = 3;\n");
    await menu(page, frame); await page.keyboard.type("main"); await page.keyboard.press("Enter");
    await frame.waitForSelector('.br-stop:has-text("One open file has edits that are not saved, and main has another version.")', { timeout: 20000 * SLOW });
    await snap(page, "branches-6-unsaved");
    assert.equal(branch(), "raise-the-prices-a-bit");
    await frame.click('.br-stop .btn:has-text("Save, put aside, then switch")');
    await closed(frame);
    await frame.waitForSelector('.cm-line:has-text("TABLE = 14")', { timeout: 15000 * SLOW });
    await menu(page, frame);
    await frame.click(act("Put aside"));
    await frame.waitForSelector('.br-file:has-text("prices.ts")');
    await frame.click('.br-file:has-text("prices.ts")');
    await frame.waitForSelector('.br-diff .dr.add:has-text("LATE = 3")');
    await snap(page, "branches-7-aside-light");
    await page.keyboard.press("Escape"); await page.keyboard.press("Escape"); await closed(frame);
    await menu(page, frame); await page.keyboard.type("raise"); await page.keyboard.press("Enter"); await closed(frame);
    await frame.click('.ed-ext .btn:has-text("Bring them back")');
    await frame.waitForSelector('.cm-line:has-text("LATE = 3")', { timeout: 15000 * SLOW });
    commit("Late stalls");
  });

  // A GitHub address whose ssh is a script here, so nothing leaves this computer.
  const server = join(home, "server.git"), ssh = join(home, "ssh.sh"), other = join(home, "other");
  execFileSync("git", ["init", "-q", "--bare", server]);
  writeFileSync(ssh, `#!/bin/sh\nfor last; do :; done\ncase "$last" in git-receive-pack*) exec git-receive-pack ${server};; *) exec git-upload-pack ${server};; esac\n`); chmodSync(ssh, 0o755);
  await check("the server: sent, looked at, got and opened only by a press", async () => {
    git("config", "core.sshCommand", ssh); git("remote", "add", "origin", "git@github.com:riverside/market.git"); git("push", "-q", "-u", "origin", "main");
    execFileSync("git", ["clone", "-q", "-b", "main", server, other]);
    run(other, "switch", "-q", "-c", "parking"); put("parking.md", "Behind the hall.\n", other); run(other, "add", "-A"); run(other, "commit", "-q", "-m", "Where to park"); run(other, "push", "-q", "origin", "parking");
    run(other, "switch", "-q", "main"); put("README.md", "# Riverside market\n\nOpens at eight.\n", other); run(other, "commit", "-q", "-am", "Opening time"); run(other, "push", "-q", "origin", "main");
    await menu(page, frame);
    await frame.click(act("Send this branch to the server"));
    await line(frame, "raise-the-prices-a-bit is on the server now.");
    await page.keyboard.press("Escape"); await closed(frame);
    await menu(page, frame); await page.keyboard.type("main"); await page.keyboard.press("Enter"); await closed(frame);
    await menu(page, frame);
    await frame.click(act("Get the newest"));
    await line(frame, "Got 1 commit.");
    assert.match(disk("README.md"), /Opens at eight/);
    await frame.waitForSelector('.br-group:has-text("Only on the server")');
    await snap(page, "branches-8-server-light");
    await frame.fill(".br-find input", "park");
    await page.keyboard.press("Enter"); await closed(frame);
    await says(frame, "parking");
    assert.equal(git("rev-parse", "--abbrev-ref", "parking@{upstream}").trim(), "origin/parking");
  });

  await check("both sides have new commits: said with numbers, and brought together", async () => {
    git("switch", "-q", "main"); put("van.md", "Leaves at nine.\n"); commit("The van");
    put("till.md", "Two tills.\n", other); run(other, "add", "-A"); run(other, "commit", "-q", "-m", "Tills"); run(other, "push", "-q", "origin", "main");
    await says(frame, "main");
    await menu(page, frame);
    await frame.click(act("Send 1 commit"));
    await frame.waitForSelector('.br-stop:has-text("The server has commits on main that you don\'t have yet.")', { timeout: 20000 * SLOW });
    await frame.click('.br-stop .btn:has-text("Get the newest")');
    await frame.waitForSelector('.br-stop:has-text("You and the server both have new commits on main: 1 here, 1 there.")', { timeout: 20000 * SLOW });
    await snap(page, "branches-9-both");
    await frame.click('.br-stop .btn:has-text("Bring theirs into mine")');
    await closed(frame);
    assert.equal(existsSync(join(ws, "till.md")), true);
    assert.equal(git("log", "-1", "--format=%P").trim().split(" ").length, 2);
  });

  await check("bringing a branch in, and deleting it by name once it is merged", async () => {
    await menu(page, frame);
    await frame.click(act("Bring another branch into this one"));
    await frame.waitForSelector('.br-head:has-text("Bring which branch into main?")');
    await snap(page, "branches-10-bring");
    await frame.fill(".br-find input", "rota-fix"); await page.keyboard.press("Enter"); await closed(frame);
    assert.match(disk("src/rota.ts"), /Lena/);
    await menu(page, frame);
    await frame.fill(".br-find input", "rota-fix");
    await frame.click('[aria-label="Delete rota-fix, which is merged"]');
    await frame.waitForSelector('.br-head:has-text("Delete rota-fix?")');
    await snap(page, "branches-11-delete");
    await frame.click('.br-page .btn:has-text("Delete rota-fix")');
    await line(frame, "Deleted rota-fix. Its commits are in main.");
    assert.equal(git("branch", "--list", "rota-fix"), "");
    // One with commits of its own has no bin.
    git("switch", "-q", "-c", "own-work"); put("own.md", "x\n"); commit("Own"); git("switch", "-q", "main");
    await frame.waitForSelector('.br-row:has-text("own-work")', { timeout: 15000 * SLOW });
    await frame.fill(".br-find input", "own-work");
    assert.equal(await frame.locator(".br-del").count(), 0);
    await page.keyboard.press("Escape"); await closed(frame);
  });

  await check("a clash while the other lab is off: nothing is changed, and it says where to settle it", async () => {
    git("switch", "-q", "own-work"); put("src/prices.ts", "export const TABLE = 99;\n"); commit("Far dearer"); git("switch", "-q", "main"); put("src/prices.ts", "export const TABLE = 1;\n"); commit("Cheap");
    const before = git("rev-parse", "HEAD");
    await menu(page, frame); await frame.click(act("Bring another branch into this one")); await frame.fill(".br-find input", "own-work"); await page.keyboard.press("Enter");
    await frame.waitForSelector('.br-stop:has-text("own-work and main clash, so nothing was changed.")', { timeout: 20000 * SLOW });
    assert.equal(git("rev-parse", "HEAD"), before); assert.equal(git("status", "--porcelain"), "");
    // Back one page at a time: from the refusal to the choice, to the list, and out.
    await page.keyboard.press("Escape"); await frame.waitForSelector(".br-stop", { state: "detached" });
    await page.keyboard.press("Escape"); await frame.waitForSelector(".br-head", { state: "detached" });
    await page.keyboard.press("Escape"); await closed(frame);
  });

  await check("a branch open in another folder, and no server at the other end: plain sentences", async () => {
    git("worktree", "add", "-q", join(home, "tree"), "old-notes");
    await menu(page, frame); await frame.fill(".br-find input", "old-notes"); await page.keyboard.press("Enter");
    await frame.waitForSelector('.br-stop:has-text("old-notes is already open in another folder")', { timeout: 20000 * SLOW });
    await page.keyboard.press("Escape");
    writeFileSync(ssh, '#!/bin/sh\necho "ssh: Could not resolve hostname github.com: Temporary failure in name resolution" >&2\nexit 255\n');
    await frame.click(act("Get the newest"));
    await frame.waitForSelector('.br-stop:has-text("The server can\'t be reached. Nothing was changed here.")', { timeout: 20000 * SLOW });
    await snap(page, "branches-12-offline");
    await page.close();
  });

  await check("a lot of branches: the list opens at once, is capped, and finds by name", async () => {
    const head = git("rev-parse", "HEAD").trim();
    execFileSync("git", ["-C", ws, "update-ref", "--stdin"], { input: Array.from({ length: 3000 }, (_, i) => `create refs/heads/team/part-${i} ${head}\n`).join("") });
    const { page, frame } = await open({ fresh: true });
    await says(frame, "main");
    const began = Date.now();
    await menu(page, frame);
    await frame.waitForSelector('.br-row:has-text("team/part-")');
    console.log(`       the menu with 3,000 branches: ${Date.now() - began} ms`);
    await frame.waitForSelector('.br-none:has-text("more. Type a part of the name")');
    await frame.fill(".br-find input", "part 2718");
    await frame.waitForSelector('.br-row[aria-selected="true"]:has-text("team/part-2718")');
    await page.close();
    execFileSync("git", ["-C", ws, "update-ref", "--stdin"], { input: Array.from({ length: 3000 }, (_, i) => `delete refs/heads/team/part-${i}\n`).join("") });
  });

  git("branch", "a-rather-long-name-for-a-branch-about-the-parking-behind-the-hall", "own-work"); put("src/prices.ts", "export const TABLE = 2;\n"); git("stash", "push", "-q", "-m", "Half an idea"); put("src/prices.ts", "export const TABLE = 3;\n");
  for (const [theme, w] of [["dark", 1100], ["light", 420], ["dark", 420]]) await check(`${theme}, ${w} wide, with Review and commit beside it`, async () => {
    const { page, frame } = await open({ theme, w, fresh: true, settings: { labsBranches: true, labsCommit: true } });
    await says(frame, "main"); await says(frame, "1 changed");
    await snap(page, `branches-13-bar-${theme}-${w}`);
    await menu(page, frame);
    await frame.waitForSelector('.br-row:has-text("a-rather-long")');
    await frame.waitForSelector(act("Half an idea"));
    await snap(page, `branches-14-menu-${theme}-${w}`);
    await frame.click(act("Half an idea"));
    await frame.waitForSelector('.br-file:has-text("prices.ts")');
    await snap(page, `branches-15-aside-${theme}-${w}`);
    assert.equal(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.keyboard.press("Escape"); await page.keyboard.press("Escape"); await closed(frame);
    await frame.click(`${ITEM}:has-text("1 changed")`);
    await frame.waitForSelector(".ed-commit");
    await page.close();
  });
} finally { await t.close(); rmSync(home, { recursive: true, force: true }); }
// The host answers some presses with a refusal on purpose here.
done(t.errors.filter((e) => !/status of (400|403|404|409|502)/.test(String(e))));
