// Terminal's smaller labs in Mini itself, on a real project in git with real shells: suggestions while typing, the list of commands,
// what a failed command offers, the command that stays in sight, the filter, covered secrets, set-ups, a session as a note, scripts,
// running again when a file is saved, and what came in after a pull. Then everything off again.
//   CHROME=/path/to/chrome MINI_DEV_UI=$PWD/ui/shell/dist node tools/e2e/labs-terminal.e2e.mjs --binary $PWD/target/debug/mini
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check as checked, done, setup, snap } from "./lib.mjs";

process.env.HISTCONTROL = "ignoreboth"; // as Debian and Ubuntu set it: bash does not add a line that is run twice in a row
const t = await setup();
if (!t.host.install) { console.log("  This one needs the real host: pass --binary."); await t.close(); process.exit(1); }
const APP = "dev.mini.terminal", project = join(t.host.workspace, "shop"), upstream = join(t.host.workspace, "upstream");
const KEYS = ["labsCopilot", "labsCommandList", "labsOpenErrors", "labsAfterFail", "labsAfterPull", "labsStickyCommand", "labsLocalSite", "labsOutputFilter", "labsCoverSecrets", "labsSetups", "labsSessionNote", "labsScripts", "labsRepeat", "labsRunCard"];
const call = async (method, path, body) => {
  const r = await fetch(t.host.url + path, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }), text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
};
const act = async (action, input) => (await call("POST", "/api/v1/actions/invoke", { action, input })).output;
const labs = (on) => call("PUT", `/api/v1/apps/${APP}/settings`, { renderer: "dom", ...Object.fromEntries(KEYS.map((k) => [k, on])) });
const sh = (command, cwd = project) => execSync(command, { cwd, shell: "/bin/bash", stdio: "pipe" }).toString();
const until = async (what, fn, ms = 12000) => { let last; for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message.split("\n")[0]; } } throw new Error(`${what}: ${JSON.stringify(last)}`); };

mkdirSync(join(upstream, "src"), { recursive: true });
writeFileSync(join(upstream, "package.json"), JSON.stringify({ name: "shop", version: "1.0.0", scripts: { check: "sh check.sh", build: "echo built" } }, null, 2));
writeFileSync(join(upstream, "package-lock.json"), JSON.stringify({ name: "shop", version: "1.0.0", lockfileVersion: 3, packages: {} }));
writeFileSync(join(upstream, "check.sh"), 'echo "src/price.js:2:3: error: the total goes down"\necho "src/price.js:1:1: warning: not used"\nexit 1\n');
writeFileSync(join(upstream, "src/price.js"), "export const total = (a) => {\n  return -a;\n};\n");
sh(`git init -q -b main . && git config user.name Ada && git config user.email ada@example.com && git add -A && git commit -qm First && git clone -q . '${project}'`, upstream);

for (const app of [APP, "dev.mini.editor", "dev.mini.notes"]) await t.host.install(app);
await labs(true);
let { page, frame } = await t.open(APP, { shell: "Terminal", w: 1240, h: 720 });
const output = async (lines = 60) => (await act("terminal.output.v1", { lines })).text;
const prompt = async () => { await frame.locator(".pane-term:not(.hidden) .xterm").first().click(); };
const run = async (command, ended) => { await prompt(); await page.keyboard.type(`${command}\n`); if (ended) await until(`the terminal shows ${ended}`, async () => ended.test(await output())); };
const rows = () => frame.getByRole("menuitem");
/** A row of More, also one behind its last row, "More…". */
const more = async (name) => {
  await frame.getByRole("button", { name: "More", exact: true }).last().click();
  await rows().first().waitFor();
  const row = rows().filter({ hasText: name }).first();
  if (!(await row.count())) await rows().filter({ hasText: /^More…$/ }).click();
  await row.click();
};
const allRows = async () => {
  await frame.getByRole("button", { name: "More", exact: true }).last().click();
  await rows().first().waitFor();
  const rest = rows().filter({ hasText: /^More…$/ });
  if (await rest.count()) await rest.click();
  const words = await rows().allInnerTexts();
  await page.keyboard.press("Escape");
  return words.join("\n");
};
/** Is this text anywhere on screen outside the terminal's own rows? */
const readable = async (text) => {
  const said = await Promise.all(page.frames().map((f) => f.evaluate((words) => [...document.querySelectorAll("body *")].some((e) => !e.closest(".xterm") && ([...e.childNodes].some((n) => n.nodeType === 3 && n.data.includes(words)) || [...e.attributes].some((a) => a.value.includes(words)))), text).catch(() => false)));
  return said.some(Boolean);
};
/** Each check starts from a clean screen: one that failed with a menu or a list open must not fail the next ones. */
const check = async (name, fn) => {
  await checked(name, async () => { try { await fn(); } catch (e) { await page.screenshot({ path: `${process.env.MINI_SHOTS ?? "/tmp"}/failed-${name.slice(0, 20).replace(/\W+/g, "-")}.png` }).catch(() => {}); throw e; } });
  // Never an Escape for the shell itself: the next letter would belong to it.
  const inFront = '[role="menu"]:not([data-exit]), [role="dialog"]:not([data-exit]), aside[aria-label="Commands"]';
  for (let i = 0; i < 3 && (await frame.locator(inFront).count()); i++) { await frame.locator(inFront).last().press("Escape").catch(() => {}); await page.waitForTimeout(300); }
};
const TOKEN = "Zq8Rk2Lm9Xv4Tb7Yw1Pn6Cd3";

try {
  await check("a suggestion in grey says what the command does; the right arrow fills it in and nothing runs", async () => {
    await run(`cd '${project}'`, /shop[#$%]\s*$/);
    await page.keyboard.type("git st");
    await until("the grey text", async () => (await frame.locator(".copilot-ghost").textContent()) === "atus");
    assert.match(await frame.locator(".copilot-why").textContent(), /Shows which files changed/);
    await snap(page, "terminal-labs-suggestion");
    await page.keyboard.press("ArrowRight");
    await until("filled in", async () => /git status$/.test((await output()).trimEnd()));
    await page.keyboard.press("Control+c");
  });
  await check("after a failure: how it ended, how many errors, and a press opens the first one in the Editor at its line", async () => {
    await run("sh check.sh", /not used/);
    await frame.getByText(/^Failed in/).first().waitFor();
    await snap(page, "terminal-labs-failed");
    await frame.getByRole("button", { name: /^1 error/ }).first().click();
    const editor = await until("the Editor", () => page.frames().find((f) => f.url().includes("/apps/dev.mini.editor/") && f.url().includes("view=main")));
    await until("its line", async () => (await editor.locator(".cm-activeLine").first().textContent()) === "  return -a;");
    await snap(page, "terminal-labs-errors");
    await page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name: "Terminal", exact: true }).first().click();
    frame = await until("Terminal again", () => page.frames().find((f) => !f.isDetached() && f.url().includes(`/apps/${APP}/`) && f.url().includes("view=main")));
    await frame.locator(".pane-term:not(.hidden) .xterm").first().waitFor();
  });
  await check("Commands in this session: what ran and how it ended; chosen ones go into a note that Notes keeps", async () => {
    await run("echo tables are ready", /tables are ready\n/);
    await run("echo tables are ready", /(?:ready[\s\S]*){4}\n/);
    await prompt(); await page.keyboard.press("Control+Shift+O");
    const panel = frame.locator('aside[aria-label="Commands"]');
    await until("both runs by name", async () => (await panel.getByText("echo tables are ready").count()) === 2);
    await panel.getByRole("button", { name: "Select", exact: true }).click();
    await panel.getByRole("checkbox").first().click();
    await panel.getByRole("button", { name: "Save as a note…" }).click();
    const dialog = frame.getByRole("dialog", { name: "Save this session as a note" });
    const text = await dialog.locator("pre").textContent();
    assert.match(text, /```sh\necho tables are ready\n```[\s\S]*```\ntables are ready\n```/);
    assert.doesNotMatch(text, /check\.sh/);
    await snap(page, "terminal-labs-note");
    await dialog.getByRole("button", { name: "Open in Notes" }).click();
    const notes = await until("Notes asks", () => page.frames().find((f) => f.url().includes("/apps/dev.mini.notes/") && f.url().includes("view=capture")));
    await notes.getByRole("button", { name: "Save", exact: true }).click();
    await until("the note is kept", async () => (await act("notes.search.v1", { query: "tables are ready" })).notes.some((n) => n.text.includes("echo tables are ready")));
    await panel.getByRole("button", { name: /^Close/ }).click(); // beside Notes the terminal is narrow, and the list lies over it
    await panel.waitFor({ state: "detached" });
  });
  await check("a token is covered in the terminal, and stands nowhere else on the page", async () => {
    await run(`curl -sS -H "Authorization: Bearer ${TOKEN}" http://127.0.0.1:1/ ; echo asked`, /asked\n/);
    await run("gh auth login ghp_abcdefghijklmnopqrstuvwxyz0123456789 2>/dev/null; echo tried", /tried\n/);
    await until("the covers", () => frame.locator(".secret-cover").count());
    await snap(page, "terminal-labs-covered");
    await prompt(); await page.keyboard.press("Control+Alt+R");
    await frame.getByRole("dialog", { name: "Command history" }).waitFor();
    for (const secret of [TOKEN, "ghp_abc"]) assert.equal(await readable(secret), false, `${secret} can be read in the history`);
    await page.keyboard.press("Escape");
    await more("About the last command");
    await page.waitForTimeout(300);
    for (const secret of [TOKEN, "ghp_abc"]) assert.equal(await readable(secret), false, `${secret} can be read on the card`);
    await page.keyboard.press("Escape");
  });
  await check("long output: its command stays in sight, and a filter shows only the lines that match", async () => {
    await run("seq 1 400", /400\n/);
    await frame.locator(".pane-term:not(.hidden) .xterm").first().hover();
    await page.mouse.wheel(0, -2500);
    await frame.getByRole("button", { name: /seq 1 400/ }).first().waitFor();
    await more("Filter the last output");
    await until("the filter's field", () => frame.locator(".pane-term:not(.hidden)").evaluate(() => document.activeElement?.getAttribute("placeholder") === "Show only lines with"));
    await page.keyboard.type("39");
    await frame.getByText("14 of 400 lines").waitFor();
    await snap(page, "terminal-labs-filter");
    await page.keyboard.press("Escape");
  });
  await check("the project's scripts, and one runs with a press", async () => {
    await prompt(); await page.keyboard.press("Control+Shift+J");
    await frame.getByText("npm run build").first().waitFor();
    await page.keyboard.type("build"); await page.keyboard.press("Enter");
    await until("it ran", async () => /\nbuilt\n/.test(await output()));
  });
  await check("a command runs again when a file is saved, until the person types", async () => {
    const times = async () => ((await output(200)).match(/the total goes down/g) ?? []).length;
    await run("sh check.sh", /not used/);
    await more("Run this again when files are saved");
    await page.waitForTimeout(1500);
    const before = await times();
    writeFileSync(join(project, "src/price.js"), "export const total = (a) => a;\n");
    await until("it ran again", async () => (await times()) > before);
    await snap(page, "terminal-labs-repeat");
    await run("echo mine", /mine\n/);
    const after = await times();
    writeFileSync(join(project, "src/price.js"), "export const total = (a) => a + 0;\n");
    await page.waitForTimeout(2500);
    assert.equal(await times(), after);
    sh("git checkout -q .");
  });
  await check("after a pull: how many files came in, and installing the packages is put at the prompt, not run", async () => {
    sh(`echo 'export const vat = 25;' > src/vat.js && sed -i 's/"packages":{}/"packages":{"x":{}}/' package-lock.json && git add -A && git commit -qm VAT`, upstream);
    await run("clear; git pull", /changed/);
    await frame.getByText(/files? came in/).first().waitFor();
    await snap(page, "terminal-labs-pull");
    await frame.getByRole("button", { name: /Install packages/ }).first().click();
    await until("at the prompt", async () => /npm ci$/.test((await output()).trimEnd()));
    await page.keyboard.press("Control+c");
  });
  await check("a set-up: the name is ready to be typed over, and it opens its tab again", async () => {
    await more("Save these tabs as a set-up");
    await frame.getByRole("dialog").getByRole("textbox").first().waitFor();
    await page.keyboard.type("Shop desk"); await page.keyboard.press("Enter");
    await frame.getByRole("dialog").waitFor({ state: "detached" });
    const tabs = await frame.locator('.tab-strip [role="tab"]').count();
    await more("Open a set-up");
    await frame.getByRole("dialog").getByText("Shop desk", { exact: true }).click();
    await until("another tab", async () => (await frame.locator('.tab-strip [role="tab"]').count()) === tabs + 1);
  });
  await check("off again: no row, no list, no cover and no line is left, and what was saved is kept", async () => {
    await run("sh check.sh", /not used/);
    await labs(false);
    await until("the covers go", async () => (await frame.locator(".secret-cover").count()) === 0);
    const words = await allRows();
    for (const gone of ["set-up", "script", "as a note", "Commands in this session", "when files are saved", "Filter the last", "Secrets", "About the last"]) assert.ok(!words.includes(gone), `${gone} is still in More:\n${words}`);
    assert.equal(await frame.getByText(/^Failed in/).count(), 0);
    await snap(page, "terminal-labs-off");
    await labs(true);
    await more("Open a set-up");
    await frame.getByRole("dialog").getByText("Shop desk", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
  });
} finally { await t.close(); }
// Asked for before an app is installed, and Chrome's own words about a field that takes the keyboard in a frame nobody pressed yet.
done(t.errors.filter((e) => !/status of 404|focus-without-user-activation|Blocked autofocusing/.test(e)));
