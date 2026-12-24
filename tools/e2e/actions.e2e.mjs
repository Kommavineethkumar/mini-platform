// "Find any action" (F1), More and "Keyboard shortcuts" in the Editor and in Terminal, which are one list each (App.tsx
// `everyAction`), against a running host with a real git repository and real shells. Every lab on, and every lab off.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const home = mkdtempSync(join(tmpdir(), "mini-actions-home-"));
for (const f of [".bashrc", ".bash_profile"]) writeFileSync(join(home, f), "PS1='shop $ '\nHISTFILE=\n");
Object.assign(process.env, { HOME: home, SHELL: "/bin/bash" });
for (const k of Object.keys(process.env)) if (k.startsWith("GIT_")) delete process.env[k];
writeFileSync(join(home, ".gitconfig"), "[init]\n\tdefaultBranch = main\n[user]\n\tname = Ada\n\temail = ada@example.com\n");
const { check, done, moreRow, setup, snap } = await import("./lib.mjs");
const t = await setup();
if (!t.host.install) { await t.close(); throw new Error("actions.e2e needs the real host: pass --binary"); }
const ws = t.host.workspace, root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const labsOf = (app) => Object.fromEntries(JSON.parse(readFileSync(join(root, `apps/${app}/manifest.json`), "utf8")).settings.filter((s) => s.key.startsWith("labs")).map((s) => [s.key, true]));
const git = (...args) => execFileSync("git", ["-C", ws, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: process.env });
const put = (path, text) => { mkdirSync(dirname(join(ws, path)), { recursive: true }); writeFileSync(join(ws, path), text); };
put("package.json", '{\n  "name": "market",\n  "scripts": { "test": "node test.js", "build": "echo built" }\n}\n');
put("src/price.ts", "export interface Stall { tables: number; power: boolean }\n\nconst TABLE = 14;\nconst POWER = 6;\n\nexport function priceOf(stall: Stall): number {\n  return stall.tables * TABLE + (stall.power ? POWER : 0);\n}\n");
put("src/total.ts", 'import { priceOf, type Stall } from "./price";\n\nexport const total = (stalls: Stall[]) => stalls.reduce((sum, s) => sum + priceOf(s), 0);\n');
put("notes.md", "# Market\n\nOpens at nine.\n");
put("prices.json", '{"tables":[1,2,3],"power":true}\n');
git("init", "-q"); git("add", "."); git("commit", "-qm", "Begin");
put("src/price.ts", readFileSync(join(ws, "src/price.ts"), "utf8").replace("POWER = 6", "POWER = 8"));

const names = (frame) => frame.locator(".act-row .act-name").allTextContents();
const picker = (frame) => frame.locator('.act[role="dialog"]');
// Each page here is the same person's Editor again, and their unsaved text is kept once: a page that comes after a change it has not
// seen is told so (409) and reads it again. Those lines in the console are expected; any other still fails the run.
const refused = [], follow = (page) => page.on("response", (r) => { if (r.status() === 409) refused.push(`${r.url()} ${r.request().postData() ?? ""}`); });
const sizes = [[1100, 720], [760, 620], [420, 700]];
const fits = async (frame, sel) => frame.evaluate((sel) => { const el = document.querySelector(sel), r = el.getBoundingClientRect(); return { inside: r.left >= 0 && r.right <= innerWidth + 0.5 && r.top >= 0 && r.bottom <= innerHeight + 0.5, cut: [...el.querySelectorAll(".act-row")].filter((row) => row.scrollWidth > row.clientWidth + 1).map((row) => row.textContent) }; }, sel);
const cursor = (frame) => frame.evaluate(() => document.activeElement?.className ?? "");

try {
  for (const [w, h] of sizes) for (const theme of w === 760 ? ["light"] : ["light", "dark"]) {
    const { page, frame } = await t.open("dev.mini.editor", { w, h, theme, settings: labsOf("editor"), params: { path: "src/price.ts" }, fresh: true, onPage: follow });
    await frame.waitForSelector(".cm-content");
    await check(`Editor ${w} ${theme}, every lab on: F1 lists what can be done, whole and in sight`, async () => {
      await page.waitForTimeout(1200);
      await snap(page, `editor-${w}-${theme}-0-rest`);
      await frame.click(".cm-content"); await page.keyboard.press("F1");
      await picker(frame).waitFor(); await frame.waitForSelector(".act-row");
      const f = await fits(frame, ".act"); assert.ok(f.inside, "the list is outside the app"); assert.deepEqual(f.cut, []);
      const all = await names(frame);
      for (const n of ["Find in files", "Review and commit", "Rename file", "Go to where this name is defined"]) assert.ok(all.includes(n), `${n} is missing from ${all.join(", ")}`);
      await snap(page, `editor-${w}-${theme}-1-all`);
      await page.keyboard.type("rename symbol"); assert.equal((await names(frame))[0], "Rename this name everywhere");
      await snap(page, `editor-${w}-${theme}-2-typed`);
      await page.keyboard.press("Escape"); await picker(frame).waitFor({ state: "detached" });
      assert.match(await cursor(frame), /cm-content/);
    });
    await check(`Editor ${w} ${theme}, every lab on: More has ten rows at most, and so has every group`, async () => {
      await frame.click('.phead [aria-label="More"]'); const rows = frame.locator('.mini-menu [role="menuitem"]'); await rows.first().waitFor();
      assert.ok((await rows.count()) <= 10, `${await rows.count()} rows`);
      await snap(page, `editor-${w}-${theme}-3-more`);
      for (const id of await frame.locator("[data-group]").evaluateAll((l) => l.map((g) => g.dataset.group))) {
        await frame.click(`[data-group="${id}"] [role="menuitem"]`); assert.ok((await rows.count()) <= 11, `${id}: ${await rows.count()} rows`);
        if (id === "file") await snap(page, `editor-${w}-${theme}-4-more-file`);
        await frame.click('.act-back [role="menuitem"]');
      }
      await page.keyboard.press("Escape");
    });
    if (w === 1100) await check(`Editor ${theme}: what is picked is done, where the caret was, and comes first the next time`, async () => {
      await frame.click('.cm-line:has-text("const TABLE")'); await page.keyboard.press("Control+Shift+P"); await picker(frame).waitFor();
      await page.keyboard.type("duplicate"); await page.waitForTimeout(150); await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter");
      await frame.waitForFunction(() => document.querySelectorAll(".cm-line").length === 10);
      assert.match(await cursor(frame), /cm-content/);
      await page.keyboard.press("Control+Z");
      await page.keyboard.press("F1"); await frame.waitForSelector(".act-row");
      assert.equal(await frame.locator(".act-head").first().textContent(), "Used most");
      await page.keyboard.type("prettier"); await page.waitForTimeout(100); await page.keyboard.press("Enter");
      assert.equal(await picker(frame).count(), 1); assert.match(await frame.locator('.act [role="status"]').textContent(), /Format document: /);
      await page.keyboard.press("F1"); await picker(frame).waitFor({ state: "detached" });
      const row = await moreRow(frame, "Keyboard shortcuts"); await row.click(); await frame.waitForSelector(".act-shortcuts dt");
      const keys = await frame.locator(".act-shortcuts dt").allTextContents(); assert.ok(keys.includes("Find any action") && keys.includes("Move the line up or down") && keys.includes("Review and commit"));
      await snap(page, `editor-${theme}-5-keys`); await page.keyboard.press("Escape");
    });
    await page.close();
  }

  await check("Editor, every lab off: nothing of a lab is an action, and one that answers what is typed is offered at the end", async () => {
    const { page, frame } = await t.open("dev.mini.editor", { w: 760, h: 620, params: { path: "prices.json" }, fresh: true, onPage: follow });
    await frame.waitForSelector(".cm-content"); await frame.click(".cm-content"); await page.keyboard.press("F1"); await frame.waitForSelector(".act-row");
    const all = await names(frame); for (const n of ["Review and commit", "Run…", "Find a name", "Changed files", "Sort and tidy lines"]) assert.ok(!all.includes(n), `${n} is listed`);
    await page.keyboard.type("commit"); await page.waitForTimeout(150);
    assert.ok((await names(frame)).some((n) => n.startsWith("Try in Labs: Review and commit")), (await names(frame)).join(", "));
    await snap(page, "editor-off-labs"); await page.keyboard.press("Escape");
    const row = await moreRow(frame, "Format document"); await row.click(); await frame.waitForSelector('.cm-line:has-text("\\"tables\\"")');
    await frame.click('.phead [aria-label="More"]'); await snap(page, "editor-off-more"); await page.close();
  });

  for (const [w, h] of sizes) for (const theme of w === 760 ? ["light"] : ["light", "dark"]) {
    const { page, frame } = await t.open("dev.mini.terminal", { w, h, theme, settings: labsOf("terminal"), fresh: true });
    await frame.waitForSelector(".xterm-rows"); await page.waitForTimeout(1500);
    await check(`Terminal ${w} ${theme}, every lab on: F1 lists what can be done, More is short, and the keyboard goes back`, async () => {
      await frame.click(".screen"); await page.keyboard.type("ls nowhere; false\n"); await page.waitForTimeout(1200);
      await snap(page, `terminal-${w}-${theme}-0-rest`);
      await page.keyboard.press("F1"); await picker(frame).waitFor(); await frame.waitForSelector(".act-row");
      const f = await fits(frame, ".act"); assert.ok(f.inside, "the list is outside the app"); assert.deepEqual(f.cut, []);
      await snap(page, `terminal-${w}-${theme}-1-all`);
      await page.keyboard.type("rerun"); await page.waitForTimeout(100); assert.equal((await names(frame))[0], "Run the last command again"); await snap(page, `terminal-${w}-${theme}-2-typed`);
      await page.keyboard.press("Escape"); await picker(frame).waitFor({ state: "detached" }); assert.match(await cursor(frame), /xterm/);
      await frame.click('[aria-label="More"]'); const rows = frame.locator('.mini-menu [role="menuitem"]'); await rows.first().waitFor();
      assert.ok((await rows.count()) <= 10, `${await rows.count()} rows`); await snap(page, `terminal-${w}-${theme}-3-more`); await page.keyboard.press("Escape");
    });
    if (w === 1100 && theme === "light") await check("Terminal: a split by name; F1 stays with a program that fills the screen, and Ctrl+Shift+N opens the list there", async () => {
      await frame.click(".screen"); await page.keyboard.press("Control+Shift+N"); await picker(frame).waitFor(); await page.keyboard.type("split"); await page.waitForTimeout(100); await page.keyboard.press("Enter");
      await frame.waitForFunction(() => document.querySelectorAll(".pane-term:not(.hidden)").length === 2); await page.waitForTimeout(800);
      await page.keyboard.type("less package.json\n"); await page.waitForTimeout(900); await page.keyboard.press("F1"); await page.waitForTimeout(400); assert.equal(await picker(frame).count(), 0);
      await page.keyboard.press("Control+Shift+N"); await picker(frame).waitFor(); await page.keyboard.press("Escape"); await page.waitForTimeout(200); await page.keyboard.type("q");
    });
    await page.close();
  }
} finally { await t.close(); rmSync(home, { recursive: true, force: true }); }
for (const r of refused) assert.match(r, /fileDraft/, `refused: ${r.slice(0, 300)}`);
done(t.errors.filter((e) => !(refused.length && e.includes("409 (Conflict)"))));
