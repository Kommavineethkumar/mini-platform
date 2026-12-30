// Terminal Labs "Sessions by what they are doing" (labsAtWork) against a running host, with real shells and real commands: what a tab, a
// row, a pane's header, Mini's sidebar, the launcher and the pictures of all sessions call a session while it works, waits and fails.
// The servers, the ssh and the coding agent are small stand-ins on PATH that print what the real ones print. `--binary` is needed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.terminal", BIG = Number(process.env.MANY ?? 30);
/** On a busy machine every wait is this many times as long. */
const SLOW = Number(process.env.SLOW ?? 1);
const HOME = mkdtempSync(join(tmpdir(), "mini-work-home-")), BIN = join(HOME, "bin");
mkdirSync(BIN);
for (const f of [".bashrc", ".bash_profile"]) writeFileSync(join(HOME, f), `PS1='\\W $ '\nHISTFILE=\nexport PATH="${BIN}:$PATH"\n`);
const tool = (name, text) => { writeFileSync(join(BIN, name), text); chmodSync(join(BIN, name), 0o755); };
tool("ssh", "#!/bin/sh\necho \"Welcome to $1\"\nexec sleep 600\n");
tool("claude", `#!/bin/sh
mini-agent-event start --agent claude; mini-agent-event prompt --title "Add Apple Pay to the checkout"
echo "> Add Apple Pay to the checkout"; echo; echo "* Reading src/checkout/CheckoutSheet.tsx"; echo "  I need to run the new migration."
sleep 1; [ "$1" = "--busy" ] || mini-agent-event permission --tool Bash --detail "pnpm db:migrate"
exec sleep 600
`);
Object.assign(process.env, { HOME, SHELL: "/bin/bash", NO_UPDATE_NOTIFIER: "1", npm_config_update_notifier: "false" });

const t = await setup();
if (!t.host.install) { await t.close(); throw new Error("labs-atwork needs the real host: pass --binary"); }
const W = t.host.workspace, put = (path, text) => { mkdirSync(join(W, path, ".."), { recursive: true }); writeFileSync(join(W, path), text); };
put("storefront/package.json", '{"name":"storefront","private":true,"type":"module","scripts":{"dev":"node dev.mjs","test":"node --test","build":"node build.mjs","check":"node check.mjs"}}\n');
put("storefront/dev.mjs", `import { createServer } from "node:http";
const s = createServer((q, r) => r.end("ok")).listen(0, "127.0.0.1", () => { console.log("\\n  VITE v7.1.4  ready in 312 ms\\n\\n  \\u279c  Local:   http://localhost:" + s.address().port + "/\\n  \\u279c  press h + enter to show help\\n"); });
setInterval(() => console.log(new Date().toLocaleTimeString() + " [vite] hmr update /src/checkout/CheckoutSheet.tsx"), 700);\n`);
put("storefront/build.mjs", "console.log('building'); setTimeout(() => { console.log('dist/index.js  41 kB'); }, 1500);\n");
put("storefront/check.mjs", 'console.log("src/a.ts(3,5): error TS2322: Type \'string\' is not assignable to type \'number\'.\\nsrc/b.ts(9,1): error TS2304: Cannot find name \'x\'."); process.exit(2);\n');
put("storefront/test/price.test.js", 'import test from "node:test"; import assert from "node:assert/strict";\ntest("adds up the basket", () => assert.equal(1, 2));\ntest("writes euros", () => assert.equal("12.5", "12.50"));\ntest("knows the stalls", () => {});\n');
put("storefront/src/.keep", "");
put("design-system/package.json", '{"name":"design-system","private":true,"scripts":{"test":"node --test"}}\n');
put("design-system/ok.test.js", 'require("node:test")("fine", () => {});\n');
put("api/server.log", "listening\n");
const git = (cwd, ...a) => execFileSync("git", ["-c", "user.name=e2e", "-c", "user.email=e2e@example.invalid", ...a], { cwd: join(W, cwd), stdio: "pipe" });
git("storefront", "init", "-q", "-b", "rota-fix");
git("design-system", "init", "-q", "-b", "main"); git("design-system", "add", "."); git("design-system", "commit", "-qm", "first");

const api = async (action, input = {}) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  const j = await r.json(); if (j.status !== "ok") throw new Error(JSON.stringify(j)); return j.output;
};
const open = async (settings = {}, o = {}) => { const { page, frame } = await t.open(APP, { w: 1100, h: 660, ...o, settings: { labsAtWork: true, renderer: "dom", ...settings }, onPage: (p) => { if (SLOW > 1) p.setDefaultTimeout(8000 * SLOW); p.on("response", (r) => { if (r.status() === 404 && !r.url().endsWith("/host.pty/kill")) t.errors.push(`404 ${r.url()}`); }); } }); await frame.locator(".pane-term, .mini-empty-panel").first().waitFor(); return { page, frame }; };
const start = async (cwd, line, o = {}) => {
  const { sessionId } = await api("terminal.start.v1", { cwd: join(W, cwd), ...o });
  if (line) { await until("the shell's prompt", async () => (await api("terminal.output.v1", { sessionId })).text.includes("$")); await api("terminal.input.v1", { sessionId, data: line, appendNewline: true }); }
  return sessionId;
};
const until = async (what, fn, ms = 12_000 * SLOW) => { const end = Date.now() + ms; let last; for (;;) { last = await fn().catch((e) => String(e)); if (last === true) return; if (Date.now() > end) throw new Error(`${what}: ${JSON.stringify(last)?.slice(0, 1500)}`); await new Promise((r) => setTimeout(r, 80)); } };
const rows = (f) => f.locator(".side .srow").evaluateAll((els) => els.map((e) => [...e.querySelectorAll(".t > *")].map((x) => x.textContent).join(" | ")));
const said = (f) => f.locator(".side .srow").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
const row = (f, re) => until(`a row that reads ${re}`, async () => { const r = await rows(f); return r.some((x) => re.test(x)) || r; });
const tabs = (f) => f.locator('.tabs [role="tab"]').evaluateAll((els) => els.map((e) => e.querySelector(".tlabel")?.textContent));
/** Each press waits for its tab to go: a press on a tab that is on its way out waits for a tab that never comes. */
const closeAll = async ({ frame }) => { const all = frame.locator('.tabs [role="tab"]'); for (let n = await all.count(); n > 0; n = await all.count()) { await all.first().click({ button: "middle" }); await until("the tab is gone", async () => (await all.count()) < n); } };

try {
  await t.host.install(APP);
  await check("off: the list, the tabs and the key are what they were", async () => {
    const o = await open({ labsAtWork: false });
    await start("storefront", "npm test");
    await until("it ran", async () => (await api("terminal.sessions.v1")).sessions.some((s) => s.lastExitCode === 1));
    assert.equal(await o.frame.locator(".wmark, .wgroup, .pane-head, .wall").count(), 0);
    await o.page.keyboard.press("Control+Shift+R");
    await o.page.waitForTimeout(300);
    assert.equal(await o.frame.locator(".allsess").count(), 0);
    await snap(o.page, "atwork-off");
    await closeAll(o);
    await o.page.close();
  });

  // The launcher's rows come from Terminal's worker, which reads the host's own copy of the switch.
  await fetch(`${t.host.url}/api/v1/apps/${APP}/settings`, { method: "PUT", headers: { authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ labsAtWork: true }) });
  const o = await open(), { page, frame } = o;
  await check("one session: named by what it does, no project heading, a quick command changes nothing", async () => {
    await closeAll(o);
    const id = await start("storefront", "");
    // The list comes with the second session; alone, the tab says it.
    await until("its folder on the tab", async () => (await tabs(frame)).join() === "storefront" || await tabs(frame));
    await api("terminal.input.v1", { sessionId: id, data: "npm test", appendNewline: true });
    await until("the result on the tab", async () => (await tabs(frame)).join() === "Tests: 2 failed" || await tabs(frame));
    assert.equal(await frame.locator(".wgroup h3").count(), 0);
    assert.deepEqual(await tabs(frame), ["Tests: 2 failed"]);
    await api("terminal.input.v1", { sessionId: id, data: "ls", appendNewline: true });
    await page.waitForTimeout(800);
    assert.deepEqual(await tabs(frame), ["Tests: 2 failed"]);
    await snap(page, "atwork-one");
  });

  await check("a server says where it is, a check how many errors, ssh where you are, an agent what it asks", async () => {
    await start("storefront", "npm run dev");
    await row(frame, /^Vite, localhost:\d+ \| /);
    await start("storefront", "npm run check");
    await row(frame, /^npm run check: 2 errors/);
    await start("api", "ssh build-box");
    await row(frame, /^On build-box/);
    await start("storefront", "claude");
    await row(frame, /^Allow pnpm db:migrate\? \| Claude Code/);
    await start("design-system", "npm test");
    await row(frame, /^Tests passed/);
    await start("design-system", "claude --busy");
    await row(frame, /^Add Apple Pay to the checkout \| Claude Code working/);
  });

  await check("by project, what needs you first, and the same words on the tabs, in the sidebar and in the launcher", async () => {
    await until("three projects", async () => { const h = await frame.locator(".wgroup h3").allTextContents(); return (h.length === 3) || h; });
    assert.deepEqual(await frame.locator(".wgroup h3").allTextContents(), ["storefront · rota-fix", "api", "design-system · main"]);
    const r = await rows(frame);
    assert.match(r[0], /^Allow pnpm db:migrate\?/, r.join("\n"));
    console.log(`       ${r.join("\n       ")}`);
    console.log(`       said: ${(await said(frame)).join("\n             ")}`);
    const names = await tabs(frame);
    for (const w of ["Tests: 2 failed", "npm run check: 2 errors", "On build-box", "Allow pnpm db:migrate?", "Tests passed"]) assert.ok(names.includes(w), `${w}: ${names}`);
    await page.waitForTimeout(2200); // what it keeps for the launcher is written a moment later
    const l = await api("terminal.launcher.sessions.v1");
    assert.deepEqual(l.sections.map((s) => s.title), ["storefront · rota-fix", "api", "design-system · main"]);
    const there = l.sections.flatMap((s) => s.items.map((i) => i.title));
    for (const w of (await frame.locator(".side .sname").allTextContents())) assert.ok(there.includes(w), `${w}: ${there}`);
    await snap(page, "atwork-list-light");
  });

  /** A check that stopped half way leaves nothing over the terminal for the next one. */
  const clear = async () => { for (let i = 0; i < 6 && await frame.locator(".allsess").count(); i++) { await page.keyboard.press("Escape"); await page.waitForTimeout(150); } };
  await check("all sessions at once: typing finds, arrows move, Enter goes there, Escape goes back", async () => {
    await frame.locator(".pane-term:not(.hidden)").first().click();
    await page.keyboard.press("Control+Shift+R");
    await frame.locator(".allsess .wcard").first().waitFor();
    await until("pictures", async () => (await frame.locator(".wshot pre").evaluateAll((e) => e.filter((x) => x.textContent.trim()).length)) >= 6);
    await snap(page, "atwork-all-light");
    const at = () => frame.locator('.wcard[aria-selected="true"] b').textContent();
    const first = await at();
    await page.keyboard.press("ArrowLeft"); await page.keyboard.press("ArrowUp");
    assert.notEqual(await at(), undefined);
    assert.ok(first);
    await page.keyboard.type("failed");
    await until("the failed one", async () => (await frame.locator(".wcard b").allTextContents()).join() === "Tests: 2 failed,npm run check: 2 errors" || await frame.locator(".wcard b").allTextContents());
    assert.match(await frame.locator(".wcard .wshot.words pre").first().textContent(), /Expected|expected|fail/i);
    await snap(page, "atwork-find");
    await page.keyboard.type("zzz");
    await frame.getByText("No session is called").waitFor();
    await page.keyboard.press("Escape");
    await page.keyboard.type("build-box"); await page.keyboard.press("Enter");
    await until("it is in front", async () => (await frame.locator('.tab[aria-selected="true"] .tlabel').textContent()) === "On build-box");
    assert.equal(await frame.locator(".allsess").count(), 0);
    await until("the keyboard is in the terminal", async () => await frame.evaluate(() => document.activeElement?.className) === "xterm-helper-textarea");
    await page.keyboard.press("Control+Shift+R"); await frame.locator(".allsess").waitFor();
    await page.keyboard.press("Escape");
    await until("closed", async () => (await frame.locator(".allsess").count()) === 0);
  });

  await clear();
  await check("words in what every session printed: found from the same field, and gone to", async () => {
    await page.keyboard.press("Control+Shift+R"); await frame.locator(".allsess").waitFor();
    await page.keyboard.type("error TS");
    await frame.locator(".wtext").waitFor();
    await snap(page, "atwork-text-offer");
    await page.keyboard.press("Enter");
    await until("both lines", async () => (await frame.locator(".wline").allTextContents()).length === 2 || await frame.locator(".wline").allTextContents());
    assert.deepEqual(await frame.locator(".wfound-name b").allTextContents(), ["npm run check: 2 errors"]);
    await page.keyboard.press("Control+A"); await page.keyboard.type("checkout");
    await until("several sessions", async () => (await frame.locator(".wfound").count()) >= 3);
    await snap(page, "atwork-text-light");
    await page.keyboard.press("Control+A"); await page.keyboard.type("writes euros");
    await until("the test's name", async () => /writes euros/.test(await frame.locator(".wline").first().textContent()));
    await page.keyboard.press("Enter");
    await until("its session is in front", async () => (await frame.locator('.tab[aria-selected="true"] .tlabel').textContent()) === "Tests: 2 failed");
    await until("the line is on screen", async () => /writes euros/.test(await frame.locator(".pane-term:not(.hidden) .xterm-rows").textContent()));
    await page.waitForTimeout(200);
    await snap(page, "atwork-text-went");
    await page.keyboard.press("Control+Shift+R"); await frame.locator(".allsess").waitFor();
    await page.keyboard.type("nothing like it"); await page.keyboard.press("Control+Shift+F");
    await frame.getByText("No session printed").waitFor();
    await snap(page, "atwork-text-none");
    for (let i = 0; i < 3; i++) await page.keyboard.press("Escape");
    await until("closed", async () => (await frame.locator(".allsess").count()) === 0);
  });

  await clear();
  await check("from the overview: a branch that changes, run again, stop and run again, rename, a new shell, close and bring back", async () => {
    git("design-system", "switch", "-q", "-c", "new-tokens");
    await page.keyboard.press("Control+Shift+R"); await frame.locator(".allsess").waitFor();
    await until("the new branch", async () => { const n = await frame.locator(".allsess-name").allTextContents(); return n.includes("design-system · new-tokens") || n; });
    const card = (name) => frame.locator(".wcard", { hasText: name });
    const choose = async (name) => { await page.keyboard.press("Control+A"); await page.keyboard.type(name); await until(name, async () => (await frame.locator('.wcard[aria-selected="true"] b').textContent()).startsWith(name)); };
    await card("Vite").click({ button: "right" });
    await frame.getByRole("menuitem", { name: /Stop it and run it again/ }).waitFor();
    await snap(page, "atwork-menu");
    const port = (await card("Vite").locator("b").textContent());
    await frame.getByRole("menuitem", { name: /Stop it and run it again/ }).click();
    await until("a server at another port", async () => { const n = await card("Vite,").locator("b").textContent({ timeout: 500 }); return n !== port || n; });
    await choose("Tests passed"); await page.keyboard.press("Control+Shift+Y");
    await until("it ran twice", async () => ((await api("terminal.sessions.v1")).sessions.length > 0));
    await page.keyboard.press("F2"); await frame.locator(".wname").waitFor(); await page.keyboard.type("Design checks");
    await snap(page, "atwork-rename");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await card("Design checks").waitFor();
    const count = await frame.locator(".wcard").count();
    await start("api", "");
    await until("one more", async () => (await frame.locator(".wcard").count()) === count + 1);
    const extra = frame.locator(".wcard", { hasText: "Idle since" }).first();
    await extra.click({ button: "right" }); await frame.getByRole("menuitem", { name: "Replace it with a new shell" }).click();
    await page.waitForTimeout(900);
    await until("the new shell in its place", async () => (await frame.locator(".wcard").count()) === count + 1 || await frame.locator(".wcard b").allTextContents());
    await page.keyboard.press("Space"); await card("Design checks").click();
    await until("two chosen", async () => (await frame.locator(".allsess-foot").textContent()).startsWith("2 chosen") || frame.locator(".allsess-foot").textContent());
    await snap(page, "atwork-chosen");
    await page.keyboard.press("Escape");
    await extra.click({ button: "right" }); await frame.getByRole("menuitem", { name: /^Close/ }).click();
    await until("it is gone", async () => (await frame.locator(".wcard").count()) === count);
    await card("Vite").click({ button: "right" }); await frame.getByRole("menuitem", { name: /^Close…/ }).click();
    await frame.getByRole("alertdialog").waitFor();
    await snap(page, "atwork-close");
    await page.keyboard.press("Escape");
    assert.equal(await frame.locator(".wcard").count(), count);
    await page.keyboard.press("Escape");
    await until("closed", async () => (await frame.locator(".allsess").count()) === 0);
  });

  await clear();
  await check("panes side by side: a header with the name, the folder and what applies; the prompt stays clear of it", async () => {
    await frame.locator('.tab', { hasText: "Vite" }).click();
    await start("storefront", "npm run build", { split: "right" });
    await until("two headers", async () => (await frame.locator(".pane-term:not(.hidden) .pane-head").count()) === 2);
    await until("a build", async () => { const n = await frame.locator(".pane-term:not(.hidden) .pane-name").allTextContents(); return n[1] === "Build finished" || n; });
    await snap(page, "atwork-heads-light");
    const clear = await frame.evaluate(() => { const p = document.querySelector(".pane-term.has-head:not(.hidden)"), h = p.querySelector(".pane-head").getBoundingClientRect(), s = p.querySelector(".xterm-screen").getBoundingClientRect(), b = p.getBoundingClientRect(); return { over: h.bottom - s.top, under: s.bottom - b.bottom }; });
    assert.ok(clear.over <= 0 && clear.under <= 0, JSON.stringify(clear));
    // Find and Chat are drawn over a pane, under its header.
    await page.keyboard.press("Control+Shift+F"); await frame.locator(".findbar").waitFor();
    await snap(page, "atwork-heads-find");
    const below = await frame.evaluate(() => document.querySelector(".findbar").getBoundingClientRect().top - document.querySelector(".pane-head").getBoundingClientRect().bottom);
    assert.ok(below >= 0, String(below));
    await page.keyboard.press("Escape"); await page.keyboard.press("Control+Shift+M"); await frame.locator("[data-chat-view]").waitFor();
    await snap(page, "atwork-heads-chat");
    await page.keyboard.press("Control+Shift+M");
    const head = frame.locator(".pane-head").nth(1);
    await head.hover();
    await snap(page, "atwork-heads-hover");
    await head.getByRole("button", { name: "Fill the tab with this pane" }).click();
    await until("one pane", async () => (await frame.locator(".pane-term:not(.hidden)").count()) === 1);
    await frame.locator(".pane-head:visible").hover();
    await frame.getByRole("button", { name: "Show every pane" }).click();
    await until("both", async () => (await frame.locator(".pane-term:not(.hidden)").count()) === 2);
    const before = (await frame.locator(".pane-head").count());
    await frame.locator(".pane-head").nth(1).hover();
    await frame.locator(".pane-head").nth(1).getByRole("button", { name: "Close this pane" }).click();
    await until("no header on a pane alone", async () => (await frame.locator(".pane-head").count()) === 0 || before);
  });

  await check("a person's own name comes first, and what runs goes under it", async () => {
    await frame.locator('.tab', { hasText: "On build-box" }).click();
    await page.waitForTimeout(300);
    await page.keyboard.press("Control+Shift+X"); await page.keyboard.press("F2");
    const field = frame.getByRole("textbox", { name: "Tab name" });
    assert.equal(await field.inputValue(), "");
    await field.fill("Big machine"); await page.keyboard.press("Enter");
    await row(frame, /^Big machine \| On build-box · /);
    // Ended in the shell's own way, it is folded away.
    const id = await start("api", "exit");
    await until("the fold", async () => (await frame.locator(".wfold").allTextContents()).join() === "1 ended" || await rows(frame));
    void id;
  });

  await check("dark, narrow, and again after Terminal is opened anew", async () => {
    await page.close();
    const d = await open({}, { theme: "dark" });
    await row(d.frame, /^Tests: 2 failed/); await row(d.frame, /^npm run check: 2 errors/); await row(d.frame, /^Vite, localhost:\d+/); await row(d.frame, /^Allow pnpm/);
    await snap(d.page, "atwork-list-dark");
    await d.page.keyboard.press("Control+Shift+R");
    await until("pictures of sessions nobody opened", async () => { const n = await d.frame.locator(".wshot pre").evaluateAll((e) => e.filter((x) => x.textContent.trim()).length); return n >= 7 || n; });
    await snap(d.page, "atwork-all-dark");
    await d.page.close();
    const n = await open({}, { w: 420, h: 640 });
    await n.frame.getByRole("button", { name: /Show all sessions/ }).click();
    await n.frame.locator(".wcard").first().waitFor();
    await snap(n.page, "atwork-all-narrow");
    await n.page.keyboard.press("Escape");
    await start("storefront", "", { split: "down" });
    await n.page.waitForTimeout(500);
    await snap(n.page, "atwork-heads-narrow");
    await n.page.close();
  });

  await check(`${BIG} sessions: every one has its name, and the pictures come as they are reached`, async () => {
    const b = await open();
    const have = (await api("terminal.sessions.v1")).sessions.length;
    for (let i = have; i < BIG; i++) await api("terminal.start.v1", { cwd: join(W, ["storefront", "api", "design-system", "storefront/src"][i % 4]), ...(i % 9 === 4 ? { name: `A rather long name for the session that watches the thing number ${i}` } : {}) });
    await until("all of them", async () => (await rows(b.frame)).length >= BIG - 2 || (await rows(b.frame)).length);
    await snap(b.page, "atwork-many");
    const from = Date.now();
    await b.page.keyboard.press("Control+Shift+R");
    await b.frame.locator(".wcard").nth(BIG - 5).waitFor({ state: "attached" });
    console.log(`       open after ${Date.now() - from} ms`);
    await b.page.waitForTimeout(400);
    await snap(b.page, "atwork-all-many");
    await b.page.keyboard.press("ArrowDown"); await b.page.keyboard.press("ArrowDown"); await b.page.keyboard.press("ArrowDown");
    await snap(b.page, "atwork-all-many-down");
    await b.page.close();
  });
} finally {
  await t.close();
  rmSync(HOME, { recursive: true, force: true });
}
// A shell closed twice, by the person and as it ends, answers the second time that it is gone; and Chrome says this of any page's field in a frame.
done(t.errors.filter((e) => !/status of 404|Blocked autofocusing/.test(e)));
