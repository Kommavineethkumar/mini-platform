// Editor, Labs "Review and commit" (`labsCommit`), before and after a commit: the project's own check run from the view while "Run
// and fix" (`labsRun`) is on too, the commit as one step of the host's, and the page for a pull request after Send. Terminal, npm,
// node and git are the real ones. Needs a real host (--binary) that has `commitExactly`.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "mini-check-home-"));
process.env.HOME = home;
for (const k of Object.keys(process.env)) if (k.startsWith("GIT_")) delete process.env[k];
const far = join(home, "far.git");
// The address says GitHub, and git takes it to a folder on this computer.
writeFileSync(join(home, ".gitconfig"), `[init]\n\tdefaultBranch = main\n[user]\n\tname = Priya N\n\temail = priya@example.com\n[url "${far}"]\n\tinsteadOf = https://github.com/market/van.git\n[protocol "file"]\n\tallow = always\n`);
const { check, done, setup, snap } = await import("./lib.mjs");

const WAIT = Math.max(20000, Number(process.env.MINI_E2E_PATIENCE) || 0);
const t = await setup();
await t.host.install("dev.mini.terminal");
const ws = t.host.workspace, APP = "dev.mini.editor", BRANCH = ".ed-branch", both = { labsCommit: true, labsRun: true };
const git = (...args) => execFileSync("git", ["-C", ws, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: process.env });
const put = (path, text) => { mkdirSync(dirname(join(ws, path)), { recursive: true }); writeFileSync(join(ws, path), text); };
const disk = (path) => readFileSync(join(ws, path), "utf8");
const open = async (o = {}) => { const { page, frame } = await t.open(APP, { w: 1100, h: 720, settings: both, fresh: true, ...o }); await frame.waitForSelector(".status"); return { page, frame }; };
const says = (frame, words) => frame.waitForSelector(`${BRANCH}:has-text("${words}")`, { timeout: WAIT });
const show = async (frame) => { await frame.click(BRANCH); await frame.waitForSelector(".ed-commit"); await frame.waitForSelector(".gc-row", { timeout: WAIT }); };
const line = (frame, words) => frame.waitForSelector(`.gc-check:has-text("${words}")`, { timeout: WAIT });
const answer = (frame, words) => frame.waitForSelector(`.gc-foot:has-text("${words}")`, { timeout: WAIT });

const FUEL = `// What the van costs for a weekend.
export const LITRE = 1.74;

export function fuel(km) {
  return (km / 100) * 7.2 * LITRE;
}

export function tolls(gates) {
  return gates * 6.5;
}

// Tomas counts the crates by hand.
export const crates = ["apples", "pears", "plums", "bread"];

export function driver(day) {
  return day === "Sat" ? "Tomas" : "Aiko";
}

export function load(stalls) {
  return stalls * 3;
}
`;
const TEST = `import assert from "node:assert/strict";
import test from "node:test";
import { crates, load } from "../src/fuel.js";

test("three crates for each stall", () => {
  assert.equal(load(4), 12);
});

test("bread comes along", () => {
  assert.ok(crates.includes("bread"));
});
`;

try {
  put("package.json", `${JSON.stringify({ name: "van", private: true, type: "module", scripts: { start: "node src/fuel.js", test: "node --test" } }, null, 2)}\n`);
  put("src/fuel.js", FUEL); put("test/fuel.test.js", TEST); put("README.md", "# Weekend market\n");
  execFileSync("git", ["init", "-q", "--bare", far], { env: process.env });
  git("init", "-q"); git("add", "-A"); git("commit", "-q", "-m", "The van"); git("remote", "add", "origin", "https://github.com/market/van.git"); git("push", "-q", "-u", "origin", "main"); git("remote", "set-head", "origin", "main");
  git("checkout", "-q", "-b", "honey-jars");
  put("src/fuel.js", FUEL.replace("1.74", "1.81").replace("stalls * 3", "stalls * 4").replace('"bread"]', '"bread", "honey"]'));
  put("README.md", "# Weekend market\n\nSaturday and Sunday.\n");

  await check("without \"Run and fix\" there is no such line, and Terminal is not asked", async () => {
    const { page, frame } = await open({ settings: { labsCommit: true } });
    await says(frame, "honey-jars, 2 changed"); await show(frame);
    await page.waitForTimeout(600);
    assert.equal(await frame.locator(".gc-check").count(), 0);
    await page.close();
  });

  const { page, frame } = await open();
  await check("the project's test is offered and runs only by its press; a failure is said there, and holds nothing back", async () => {
    await says(frame, "honey-jars, 2 changed"); await show(frame);
    await line(frame, "Run “test” first");
    await snap(page, "check-1-offered-light");
    await frame.focus(".gc-first"); await page.keyboard.press("Enter");
    await frame.waitForSelector('.gc-check[data-phase="failed"]', { timeout: WAIT });
    await line(frame, "“test” failed: 1 error");
    assert.equal(await frame.locator(".run-panel").count(), 0, "the results under the text stay closed");
    assert.match(await frame.locator(".gc-errors").textContent(), /fuel\.test\.js:6.*16 !== 12/);
    assert.equal(await frame.locator(".gc-go .btn").isDisabled(), false);
    assert.equal(await frame.evaluate(() => document.activeElement?.textContent), "Run again");
    await snap(page, "check-2-failed-light");
  });
  await check("a place it names opens there; back in the view the result is still told, and that files changed since", async () => {
    await frame.click(".gc-errors button");
    await frame.waitForSelector('.tabs [data-on="true"][title="test/fuel.test.js"]');
    await frame.waitForSelector(".ed-run-says");
    await page.keyboard.press("Escape");
    put("src/fuel.js", disk("src/fuel.js").replace("stalls * 4", "stalls * 3"));
    await show(frame);
    await line(frame, "but files changed since");
    await frame.click('.gc-check button:has-text("Run again")');
    await line(frame, "“test” passed");
    await snap(page, "check-3-passed-light");
  });
  await check("part of a file and a whole one, in one step: nothing is staged on the way, and the next commit starts afresh", async () => {
    await frame.click('.gc-row[title="src/fuel.js"]');
    await frame.waitForSelector(".gc-part");
    await frame.locator(".gc-part .mini-check").nth(0).click();
    const asked = [];
    page.on("request", (r) => { const op = /host\.git\/(\w+)/.exec(r.url())?.[1]; if (op) asked.push(op); });
    await frame.fill(".gc-msg", "Take honey along"); await page.keyboard.press("ControlOrMeta+Enter");
    await answer(frame, "Committed");
    assert.deepEqual(asked.filter((op) => /stage|commit|amend/i.test(op) && op !== "commitInfo" && op !== "uncommit"), ["commitExactly"]);
    assert.equal(git("show", "HEAD:src/fuel.js"), FUEL.replace('"bread"]', '"bread", "honey"]'));
    assert.deepEqual(git("status", "--porcelain").split("\n").filter(Boolean), [" M src/fuel.js"]);
    await line(frame, "Run “test” first");
    await snap(page, "check-4-committed-light");
  });
  await check("after Send, the page for a pull request opens in Mini with the branch filled in", async () => {
    await frame.click('.gc-foot .btn:has-text("Send")');
    await answer(frame, "Sent honey-jars to GitHub");
    await snap(page, "check-5-sent-light");
    await frame.click('.gc-foot .btn:has-text("Open a pull request")');
    await page.waitForFunction(() => document.body.textContent.includes("github.com/market/van/compare/honey-jars?expand=1"), null, { timeout: WAIT });
  });
  await check("another command picked is kept for the project", async () => {
    await frame.click('.gc-check [aria-label="Pick another command to run first"]');
    await frame.waitForSelector(".run-pick .run-res", { timeout: WAIT });
    await snap(page, "check-6-pick-light");
    await page.keyboard.type("start"); await page.keyboard.press("Enter");
    await line(frame, "“start” passed");
    await page.close();
    const next = await open({ theme: "dark" });
    await says(next.frame, "honey-jars, 1 changed"); await show(next.frame);
    await line(next.frame, "Run “start” first");
    await snap(next.page, "check-7-dark");
    await next.page.close();
  });
  await check("narrow, dark, with a failure", async () => {
    put("src/fuel.js", disk("src/fuel.js").replace("stalls * 3", "stalls * 5"));
    const p = await open({ w: 420, h: 720, theme: "dark" });
    await says(p.frame, "honey-jars, 1 changed"); await show(p.frame);
    await p.frame.click('.gc-check [aria-label="Pick another command to run first"]');
    await p.frame.waitForSelector(".run-pick .run-res", { timeout: WAIT });
    await p.page.keyboard.type("test"); await p.page.keyboard.press("Enter");
    await line(p.frame, "“test” failed: 1 error");
    const wide = await p.frame.evaluate(() => { const v = document.querySelector(".ed-commit"); return v.scrollWidth - v.clientWidth; });
    assert.ok(wide <= 0, `it is ${wide} wider than its place`);
    await snap(p.page, "check-8-failed-narrow-dark");
    await p.page.close();
  });
} finally { await t.close(); rmSync(home, { recursive: true, force: true }); }
done(t.errors);
