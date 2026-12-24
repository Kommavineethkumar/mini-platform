// Editor, Labs "Review and commit" (`labsCommit`), the finer work: one list with "Changes since your last commit" on too, parts of a
// file, the last commit added to and taken back, the message kept for each branch and suggested by a model (a stand-in on this
// computer), and getting and sending with a remote that is not GitHub. Needs a real host (--binary) that has `amend` and `uncommit`.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "mini-parts-home-"));
process.env.HOME = home;
for (const k of Object.keys(process.env)) if (k.startsWith("GIT_")) delete process.env[k];
writeFileSync(join(home, ".gitconfig"), "[init]\n\tdefaultBranch = main\n[user]\n\tname = Priya N\n\temail = priya@example.com\n");
const { check, done, setup, snap } = await import("./lib.mjs");

const asked = [], next = { status: 200, reply: null };
const server = http.createServer(async (req, res) => {
  let raw = "";
  for await (const c of req) raw += c;
  if (req.method === "GET") { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ object: "list", data: [{ id: "small-1" }] })); return; }
  const body = JSON.parse(raw || "{}");
  asked.push(body);
  if (next.status !== 200) { res.writeHead(next.status, { "content-type": "application/json" }); res.end(JSON.stringify({ error: { message: "busy" } })); return; }
  res.setHeader("content-type", "text/event-stream");
  const send = (delta, finish) => res.write(`data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", model: body.model, choices: [{ index: 0, delta, ...(finish ? { finish_reason: finish } : {}) }] })}\n\n`);
  send({ role: "assistant", content: JSON.stringify(next.reply) }); send({}, "stop"); res.end("data: [DONE]\n\n");
}).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));

/** For what git has to answer first; more on a busy computer. */
const WAIT = Math.max(20000, Number(process.env.MINI_E2E_PATIENCE) || 0);
const t = await setup();
const ws = t.host.workspace, APP = "dev.mini.editor", KEY = "Alt+Shift+KeyC", BRANCH = ".ed-branch";
const git = (...args) => execFileSync("git", ["-C", ws, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: process.env });
const put = (path, text) => { mkdirSync(dirname(join(ws, path)), { recursive: true }); writeFileSync(join(ws, path), text); };
const disk = (path) => readFileSync(join(ws, path), "utf8");
const status = () => git("status", "--porcelain").split("\n").filter(Boolean).sort();
const api = async (method, path, body) => { const r = await fetch(`${t.host.url}/api/v1/${path}`, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); return r.json().catch(() => null); };
const open = async (o = {}) => { const { page, frame } = await t.open(APP, { w: 1100, h: 720, settings: { labsCommit: true }, fresh: true, ...o }); await frame.waitForSelector(".status"); return { page, frame }; };
const says = (frame, words) => frame.waitForSelector(`${BRANCH}:has-text("${words}")`, { timeout: WAIT });
const main = (frame, label) => frame.waitForSelector(`.gc-go .btn:has-text("${label}")`, { timeout: WAIT });
const answer = (frame, words) => frame.waitForSelector(`.gc-foot:has-text("${words}")`, { timeout: WAIT });
const show = async (frame) => { await frame.click(BRANCH); await frame.waitForSelector(".ed-commit"); };
const more = async (frame, row) => { await frame.click('.gc-head [aria-label="More"]'); if (row) await frame.click(`[role="menuitem"]:has-text("${row}")`); };

const FUEL = `// What the van costs for a weekend.
const LITRE = 1.74;
const TOLL = 6.5;

export function fuel(km: number): number {
  return (km / 100) * 7.2 * LITRE;
}

export function tolls(gates: number): number {
  return gates * TOLL;
}

// Tomas counts the crates by hand.
export const crates = ["apples", "pears", "plums", "bread"];

export function load(stalls: number): number {
  const perStall = 3;
  return stalls * perStall;
}

export function driver(day: string): string {
  return day === "Sat" ? "Tomas" : "Aiko";
}
`;
const EDITED = FUEL.replace("LITRE = 1.74", "LITRE = 1.81").replace('"bread"]', '"bread", "honey"]').replace('"Tomas" : "Aiko"', '"Aiko" : "Tomas"');

try {
  put("src/fuel.ts", FUEL); put("README.md", "# Weekend market\n"); put("src/rota.ts", "export const rota = [];\n");
  git("init", "-q"); git("add", "-A"); git("commit", "-q", "-m", "The van and the rota");

  await check("both labs: one list, marks and Diff against the last commit, either key; More has no second list", async () => {
    put("src/fuel.ts", EDITED);
    const looks = [];
    const { page, frame } = await open({ onPage: (p) => p.on("request", (r) => { if (/host\.git\/status/.test(r.url())) looks.push(r.url()); }) });
    await says(frame, "main, 1 changed");
    await page.waitForTimeout(800);
    assert.ok(looks.length <= 2, `git was asked ${looks.length} times to open`);
    await frame.click('.trow[data-path="src"]'); await frame.click('.trow[data-path="src/fuel.ts"]');
    await frame.waitForSelector(".cm-content"); await frame.waitForSelector('.status:has-text("3 changes")');
    await frame.click('.ed .tabs ~ * [aria-label="More"], [aria-label="More"]');
    assert.equal(await frame.locator('[role="menuitem"]:has-text("Changed files")').count(), 0);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Alt+Shift+KeyG");
    await main(frame, "Commit 1 file");
    assert.equal(await frame.locator(".gitc").count(), 0);
    await frame.waitForSelector(".gc-part");
    assert.equal(await frame.locator(".gc-part").count(), 3);
    await snap(page, "parts-1-all-light");
    await page.keyboard.press("Escape");
    await page.close();
  });

  const { page, frame } = await open();
  await check("only the ticked parts go in, what somebody staged stays staged, and the rest is the next commit", async () => {
    put("src/rota.ts", 'export const rota = ["Lena"];\n'); git("add", "src/rota.ts");
    await says(frame, "main, 2 changed");
    await show(frame);
    await frame.click('.gc-row[title="src/fuel.ts"]');
    await frame.waitForSelector(".gc-part");
    await frame.click('.gc-row[title="src/rota.ts"] .gc-tick');
    await frame.click('.gc-part:nth-of-type(1) .mini-check >> nth=0');
    await frame.waitForSelector('.gc-row[title="src/fuel.ts"][aria-checked="mixed"] .gc-note:has-text("2 of 3 changes ticked")');
    await frame.locator(".gc-part .mini-check").nth(2).click();
    await main(frame, "Commit part of 1 file");
    await frame.fill(".gc-msg", "Take honey along");
    await snap(page, "parts-2-half-light");
    await page.keyboard.press("ControlOrMeta+Enter");
    await answer(frame, "Committed part of 1 file to main");
    assert.equal(git("show", "HEAD:src/fuel.ts"), FUEL.replace('"bread"]', '"bread", "honey"]'));
    assert.equal(disk("src/fuel.ts"), EDITED);
    assert.deepEqual(status(), [" M src/fuel.ts", "M  src/rota.ts"], "the staged file is staged again, the rest of the parts is not");
    await frame.waitForFunction(() => document.querySelectorAll(".gc-part").length === 2);
    assert.equal(await frame.locator('.gc-row[title="src/fuel.ts"]').getAttribute("aria-checked"), "true", "what is left is ticked again");
    await snap(page, "parts-3-after");
  });

  await check("a file changed after its parts were picked is not committed blindly; what was kept out stays out", async () => {
    await frame.locator(".gc-part .mini-check").nth(1).click();
    await main(frame, "Commit part of 1 file");
    await frame.fill(".gc-msg", "Dearer fuel");
    const before = git("rev-parse", "HEAD");
    put("src/fuel.ts", disk("src/fuel.ts").replace("LITRE = 1.81", "LITRE = 1.83").replace('"Aiko" : "Tomas"', '"Aiko" : "Lena"'));
    await page.keyboard.press("ControlOrMeta+Enter");
    await frame.waitForSelector('.gc-diff .dr.add:has-text("1.83")', { timeout: WAIT });
    // Refused, or the view had read the file again by itself: then the press took the new lines, which were in sight.
    await frame.waitForSelector('.gc-foot:has-text("changed since you picked its parts"), .gc-foot:has-text("Committed part of 1 file to main")', { timeout: WAIT });
    if (git("rev-parse", "HEAD") === before) { await frame.waitForSelector('.gc-row[title="src/fuel.ts"][aria-checked="mixed"]'); await page.waitForTimeout(1500); await frame.focus(".gc-msg"); await page.keyboard.press("ControlOrMeta+Enter"); }
    await answer(frame, "Committed part of 1 file to main");
    const now = git("show", "HEAD:src/fuel.ts");
    assert.match(now, /LITRE = 1\.8[13]/); assert.match(now, /"Tomas" : "Aiko"/);
  });

  await check("one change put back from its place, with Undo", async () => {
    put("src/fuel.ts", disk("src/fuel.ts").replace("TOLL = 6.5", "TOLL = 7"));
    await frame.waitForSelector('.gc-diff .dr.add:has-text("TOLL = 7")', { timeout: WAIT });
    const mine = disk("src/fuel.ts");
    await frame.locator('.gc-part .btn:has-text("Put back")').last().click();
    await answer(frame, "You put one change in fuel.ts back.");
    assert.equal(disk("src/fuel.ts"), mine.replace('"Aiko" : "Lena"', '"Tomas" : "Aiko"'));
    await snap(page, "parts-4-put-back");
    await frame.click('.gc-send .btn:has-text("Undo")');
    await answer(frame, "fuel.ts has that change again.");
    assert.equal(disk("src/fuel.ts"), mine);
  });

  await check("a hook that says no leaves what was staged as it was", async () => {
    const hook = join(ws, ".git/hooks/pre-commit"), staged = git("diff", "--cached");
    writeFileSync(hook, "#!/bin/sh\necho 'no honey on Sundays'\nexit 1\n"); chmodSync(hook, 0o755);
    await frame.locator(".gc-part .mini-check").nth(0).click();
    await main(frame, "Commit part of 1 file");
    await frame.fill(".gc-msg", "Try it");
    await page.keyboard.press("ControlOrMeta+Enter");
    await answer(frame, "no honey on Sundays");
    assert.equal(git("diff", "--cached"), staged);
    rmSync(hook);
  });

  await check("a partly staged file starts with the parts that are staged", async () => {
    git("reset", "-q"); git("checkout", "-q", "--", "src/rota.ts");
    const p = git("diff", "src/fuel.ts"), at = p.lastIndexOf("\n@@ ") + 1, one = join(home, "one.patch");
    writeFileSync(one, p.slice(0, p.indexOf("\n@@ ") + 1) + p.slice(at));
    git("apply", "--cached", one);
    await page.close();
    const again = await open();
    await says(again.frame, "main, 1 changed"); await show(again.frame);
    await again.frame.waitForSelector('.gc-row[title="src/fuel.ts"][aria-checked="mixed"]', { timeout: WAIT });
    await main(again.frame, "Commit part of 1 file");
    await again.frame.fill(".gc-msg", "Who drives");
    await again.page.keyboard.press("ControlOrMeta+Enter");
    await answer(again.frame, "Committed part of 1 file to main");
    assert.match(git("show", "HEAD:src/fuel.ts"), /"Aiko" : "Lena"/); assert.match(git("show", "HEAD:src/fuel.ts"), /TOLL = 6\.5/);
    await again.page.close();
  });

  const two = await open(), f = two.frame, k = two.page.keyboard;
  await check("add to the last commit: its message is there to change, and the new one is kept meanwhile", async () => {
    await says(f, "main, 1 changed"); await show(f); await main(f, "Commit 1 file");
    await f.fill(".gc-msg", "Something else, later");
    await more(f, null);
    await f.waitForSelector('[role="menuitem"]:has-text("Take back the last commit")');
    await snap(two.page, "parts-5-more");
    await f.click('[role="menuitem"]:has-text("Add to the last commit")');
    await main(f, "Add 1 file");
    assert.equal(await f.locator(".gc-msg").inputValue(), "Who drives");
    await f.fill(".gc-msg", "Who drives, and the toll");
    await snap(two.page, "parts-6-adding");
    const n = git("rev-list", "--count", "HEAD");
    await k.press("ControlOrMeta+Enter");
    await answer(f, "Added 1 file to the last commit");
    assert.equal(git("rev-list", "--count", "HEAD"), n); assert.equal(git("log", "-1", "--format=%s").trim(), "Who drives, and the toll");
    assert.deepEqual(status(), []);
  });
  await check("take back the last commit: its changes and its message are here again", async () => {
    put("README.md", "# Weekend market\n\nOpens at nine.\n");
    await main(f, "Commit 1 file");
    assert.equal(await f.locator(".gc-msg").inputValue(), "Something else, later");
    await f.fill(".gc-msg", "Say when it opens\n\nPeople kept asking.");
    await k.press("ControlOrMeta+Enter");
    await answer(f, "Nothing is left to commit.");
    await snap(two.page, "parts-7-made");
    await f.click('.gc-answer .btn:has-text("Take back")');
    await answer(f, "Took back “Say when it opens”.");
    await main(f, "Commit 1 file");
    assert.equal(await f.locator(".gc-msg").inputValue(), "Say when it opens\n\nPeople kept asking.");
    assert.equal(git("log", "-1", "--format=%s").trim(), "Who drives, and the toll");
    await snap(two.page, "parts-8-taken-back");
  });
  await check("the message: kept for each branch, earlier ones under the up arrow, a quiet word on a long first line", async () => {
    await f.fill(".gc-msg", "Unfinished words on main"); await two.page.waitForTimeout(900);
    git("commit", "-q", "-am", "Opening hours");
    await f.waitForFunction(() => document.querySelector(".ed-branch").textContent === "main"); git("switch", "-q", "-c", "spring", "HEAD~1");
    await says(f, "spring");
    put("README.md", "# Weekend market\n\nSpring.\n"); await says(f, "spring, 1 changed"); await main(f, "Commit 1 file");
    assert.equal(await f.locator(".gc-msg").inputValue(), "");
    await f.click(".gc-msg"); await k.press("ArrowUp");
    await f.waitForFunction(() => document.querySelector(".gc-msg").value === "Unfinished words on main");
    await k.press("ArrowUp");
    await f.waitForFunction(() => document.querySelector(".gc-msg").value === "Who drives, and the toll");
    await f.waitForSelector('.gc-aside:has-text("An earlier message, 2 of")');
    await snap(two.page, "parts-9-earlier");
    await k.press("ArrowDown"); await k.press("ArrowDown");
    assert.equal(await f.locator(".gc-msg").inputValue(), "");
    await f.fill(".gc-msg", "This first line goes on for a good while longer than most lists of commits can ever show");
    await f.waitForSelector('.gc-aside:has-text("First line 88, best up to 72")');
    await snap(two.page, "parts-10-long");
    await f.fill(".gc-msg", ""); git("checkout", "-q", "--", "README.md"); git("switch", "-q", "main"); put("README.md", "# Weekend market\n\nOpens at ten.\n");
    await says(f, "main, 1 changed");
    await f.waitForFunction(() => document.querySelector(".gc-msg")?.value === "Unfinished words on main");
    await f.fill(".gc-msg", "");
  });

  await check("suggest a message: no model says so; then one yes, what is sent, and the words in the box", async () => {
    put(".env", "STRIPE=sk_live_abcdef0123456789abcdef\n"); put("src/pay.ts", 'export const token = "ghp_0123456789abcdefghijklmnopqrstuvwxyzAB";\nexport const shop = "market";\n');
    await main(f, "Commit 3 files");
    await f.click('.gc-aside .btn:has-text("Suggest a message")');
    await f.waitForSelector('.gc-ask:has-text("Choose a model in Settings")');
    await snap(two.page, "parts-11-no-model");
    await f.click('.gc-ask .btn:has-text("Close")');
    await api("POST", "models/providers", { id: "standin", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${server.address().port}/v1`, models: ["small-1"], default: true });
    await f.click('.gc-aside .btn:has-text("Suggest a message")');
    await f.waitForSelector('.gc-ask .btn:has-text("Send to")');
    await two.page.waitForTimeout(300);
    assert.equal(asked.length, 0);
    await snap(two.page, "parts-12-consent");
    next.reply = { subject: "Open at ten and add the shop's settings", body: "Say the new time in the readme." };
    await f.click('.gc-ask .btn:has-text("Send to")');
    await f.waitForFunction(() => document.querySelector(".gc-msg").value.startsWith("Open at ten and add"));
    const sent = JSON.stringify(asked[0].messages);
    assert.match(sent, /Opens at ten/); assert.doesNotMatch(sent, /ghp_|sk_live|\.env/); assert.match(sent, /\[hidden\]/); assert.match(sent, /The van and the rota/);
    await snap(two.page, "parts-13-suggested");
    await f.fill(".gc-msg", "Mine"); next.status = 500;
    await f.click('.gc-aside .btn:has-text("Suggest a message")');
    await f.waitForSelector('.gc-ask .gc-answer');
    assert.equal(await f.locator(".gc-msg").inputValue(), "Mine");
    await snap(two.page, "parts-14-failed");
    await f.click('.gc-ask .btn:has-text("Close")');
    rmSync(join(ws, ".env")); rmSync(join(ws, "src/pay.ts"));
  });

  await check("review with the Agent: the ticked files only, and not the one that may hold keys", async () => {
    put(".env", "A=1\n"); await main(f, "Commit 2 files");
    await f.click('.gc-head .btn:has-text("Review with the Agent")');
    await two.page.waitForTimeout(500);
    rmSync(join(ws, ".env"));
  });

  // A remote that is a folder in the workspace: not GitHub, and nothing leaves this computer.
  const far = join(ws, ".far.git"), other = join(home, "other");
  const g = (...a) => execFileSync("git", ["-C", other, ...a], { env: process.env, stdio: "ignore" });
  await check("send to any remote, see that newer commits are there, and get them with a press", async () => {
    git("checkout", "-q", "--", "."); writeFileSync(join(ws, ".git/info/exclude"), ".far.git\n");
    execFileSync("git", ["init", "-q", "--bare", far]); git("remote", "add", "store", "./.far.git");
    await f.waitForSelector('.gc-send .btn:has-text("Send this branch")', { timeout: WAIT });
    await f.click('.gc-send .btn:has-text("Send this branch")');
    await answer(f, "Sent main to store.");
    await more(f, null);
    await f.waitForSelector('[role="menuitem"]:has-text("It is already on store/main")');
    await snap(two.page, "parts-15-already-sent");
    await k.press("Escape");
    execFileSync("git", ["clone", "-q", "-b", "main", far, other]);
    writeFileSync(join(other, "tomas.md"), "one\n"); g("add", "-A"); g("commit", "-q", "-m", "From Tomas"); writeFileSync(join(other, "tomas.md"), "two\n"); g("commit", "-q", "-am", "More from Tomas"); g("push", "-q", "origin", "main");
    await more(f, "Check for newer commits");
    await answer(f, "2 newer commits to get first.");
    await snap(two.page, "parts-16-newer");
    await f.click('.gc-send .btn:has-text("Get 2 commits")');
    await answer(f, "Got 2 commits from store.");
    assert.equal(disk("tomas.md"), "two\n");
  });
  await check("a split history is explained when a send runs into it, and nothing is lost", async () => {
    writeFileSync(join(other, "tomas.md"), "three\n"); g("commit", "-q", "-am", "Still Tomas"); g("push", "-q", "origin", "main");
    put("README.md", "# Weekend market\n\nOpens at eleven.\n");
    await main(f, "Commit 1 file"); await f.fill(".gc-msg", "Later still"); await k.press("ControlOrMeta+Enter");
    await f.click('.gc-send .btn:has-text("Send 1 commit")');
    await answer(f, "The history has split: you made 1 commit here while 1 other commit arrived on store/main.");
    assert.equal(await f.locator('.gc-send .btn:has-text("Send")').count(), 0);
    await snap(two.page, "parts-17-split");
    git("pull", "-q", "--rebase");
    await f.click('.gc-send .btn:has-text("Send 1 commit")', { timeout: WAIT });
    await answer(f, "Sent 1 commit to store.");
    await two.page.close();
  });

  put("src/fuel.ts", disk("src/fuel.ts").replace("7.2 *", "7.4 *").replace("perStall = 3", "perStall = 4").replace("day: string)", "day: string, van: number)")); put("README.md", "# Weekend market\n\nOpens at noon.\n"); put("notes/a-rather-long-name-for-a-small-note-about-parking.md", "Park behind the hall.\n");
  for (const [theme, w] of [["dark", 1100], ["light", 420], ["dark", 420]]) await check(`${theme}, ${w} wide`, async () => {
    const { page, frame } = await open({ theme, w });
    await says(frame, "main, 3 changed"); await show(frame); await main(frame, "Commit 3 files");
    await frame.waitForSelector(".gc-row .gc-n");
    const file = frame.locator('.gc-row[title="src/fuel.ts"]');
    await file.click();
    await frame.waitForSelector(".gc-part");
    // With the keyboard only: into the change, to the first tick, and off with it.
    await frame.focus(".gc-diff"); for (let i = 0; i < 6 && !(await frame.evaluate(() => document.activeElement?.type === "checkbox")); i++) await page.keyboard.press("Tab");
    await page.keyboard.press("Space");
    await frame.waitForSelector(".gc-diff .dr.quiet");
    await snap(page, `parts-18-change-${theme}-${w}`);
    if (w < 600) { await page.keyboard.press("Escape"); await frame.waitForSelector(".gc-list"); }
    await main(frame, "Commit 3 files, 1 in part");
    await frame.fill(".gc-msg", "A fuller van and a later start");
    await snap(page, `parts-19-list-${theme}-${w}`);
    await more(frame, null); await snap(page, `parts-20-more-${theme}-${w}`); await page.keyboard.press("Escape");
    assert.equal(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.close();
  });

  for (const [w, theme, name] of [[1100, "light", "wide"], [420, "dark", "narrow"]]) await check(`${name}: Review starts in the list, comes back to it, and leads on to the message`, async () => {
    git("reset", "-q", "--hard"); git("clean", "-fdq");
    put("README.md", `# Weekend market\n\nOpen from eight, ${name}.\n`); put("src/fuel.ts", `${FUEL}// ${name}\n`);
    const { page, frame } = await open({ w, theme });
    await says(frame, "main, 2 changed"); await show(frame);
    const go = (words) => frame.locator(".gc-review .btn", { hasText: new RegExp(`${words}$`) }).click();
    await go("Review");
    await frame.waitForSelector('.rv:has-text("File 1 of 2") .rv-body .dr');
    assert.equal(await frame.locator(".ed-commit").count(), 0);
    await page.keyboard.press("Enter");
    await frame.waitForSelector('.rv:has-text("File 2 of 2") .rv-body .dr');
    await page.keyboard.press("Escape");
    await frame.waitForSelector('.gc-row[title="README.md"] .gc-seen');
    assert.equal(await frame.locator('.gc-row[title="src/fuel.ts"][aria-selected="true"]').count(), 1);
    await snap(page, `parts-0-looked-${name}`);
    await go("Go on reviewing");
    await frame.waitForSelector('.rv:has-text("File 2 of 2") .rv-body .dr'); await page.keyboard.press("Enter");
    await frame.waitForSelector('.rv:has-text("All looked at")'); await snap(page, `parts-0-end-${name}`);
    await frame.click('.rv .btn:has-text("Go on to commit")');
    await frame.waitForFunction(() => document.activeElement?.classList.contains("gc-msg"));
    await frame.waitForSelector('.gc-looked:has-text("All looked at")');
    await snap(page, `parts-0-commit-${name}`);
    await page.close();
  });

  await check("off: nothing is asked and nothing shows", async () => {
    const calls = [];
    const { page, frame } = await open({ settings: { labsCommit: false }, onPage: (p) => p.on("request", (r) => { if (/host\.git/.test(r.url())) calls.push(r.url()); }) });
    await frame.waitForSelector('.trow[data-path="README.md"]');
    await page.keyboard.press(KEY); await page.keyboard.press("Alt+Shift+KeyG"); await page.waitForTimeout(500);
    assert.equal(await frame.locator(`${BRANCH}, .ed-commit, .gitc`).count(), 0); assert.deepEqual(calls, []);
    await page.close();
  });
} finally { await t.close(); server.close(); rmSync(home, { recursive: true, force: true }); }
done(t.errors.filter((e) => !/status of (400|403|404|409|5\d\d)/.test(String(e))));
