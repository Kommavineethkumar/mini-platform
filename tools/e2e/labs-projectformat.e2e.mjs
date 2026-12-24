// Editor, Labs "Tidy a file the way your project does" (`labsFormat`), against the real host: a project with Biome installed (the
// repository's own copy, put into it), one with a formatter that takes its time, and this computer's rustfmt when it has one.
// `--binary` is needed: the fake dev host starts no programs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const { host } = t, ws = host.workspace, APP = "dev.mini.editor", on = { labsFormat: true };
const put = (p, text) => { mkdirSync(dirname(join(ws, p)), { recursive: true }); writeFileSync(join(ws, p), text); };
const disk = (p) => readFileSync(join(ws, p), "utf8");
const has = (tool) => { try { execFileSync(tool, ["--version"], { stdio: "ignore" }); return true; } catch { return false; } };

// web/: the real Biome, as npm would have put it there.
const biome = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../node_modules/@biomejs/biome"));
put("web/package.json", `${JSON.stringify({ name: "market", private: true, devDependencies: { "@biomejs/biome": "2" } }, null, 2)}\n`);
put("web/biome.json", `${JSON.stringify({ formatter: { indentStyle: "space", indentWidth: 2 } }, null, 2)}\n`);
for (const name of ["biome", ...readdirSync(dirname(biome)).filter((n) => /^cli-/.test(n) && !n.endsWith("musl"))]) cpSync(join(dirname(biome), name), join(ws, "web/node_modules/@biomejs", name), { recursive: true, dereference: true });
mkdirSync(join(ws, "web/node_modules/.bin"));
symlinkSync("../@biomejs/biome/bin/biome", join(ws, "web/node_modules/.bin/biome"));
const PRICE = `// What a basket at the market costs, in cents.
export function total( items ) {
  let sum=0
  for (const item of items) { sum += item.price*item.count }
  return sum
}

export const euros = ( cents ) => (cents/100).toFixed( 2 )
`;
const TIDY = `// What a basket at the market costs, in cents.
export function total(items) {
  let sum = 0;
  for (const item of items) {
    sum += item.price * item.count;
  }
  return sum;
}

export const euros = (cents) => (cents / 100).toFixed(2);
`;
put("web/src/price.ts", PRICE);
put("web/src/stall.ts", `export const STALLS = ["Bread","Plants","Honey"]\n\nexport const label = (name: string) => \`Stall: \${name}\`\n`);
// slow/: a formatter that never answers, and leaves a note each time it is started.
put("slow/package.json", `${JSON.stringify({ devDependencies: { prettier: "3" } })}\n`);
put("slow/node_modules/.bin/prettier", `#!/bin/sh\necho started >> "$(dirname "$0")/../../runs.txt"\nsleep 60 &\nwait\n`);
chmodSync(join(ws, "slow/node_modules/.bin/prettier"), 0o755);
put("slow/a.ts", "let a=1\n");
// other/: named in the project, and nowhere to be found. linked/: a copy that lies outside of the workspace.
put("other/stylua.toml", "column_width = 80\n"); put("other/a.lua", "local x=1\n");
put("rust/Cargo.toml", '[package]\nname = "stall"\nedition = "2021"\n'); put("rust/src/main.rs", "fn main( ) {\nlet honey=3;dbg!( honey );\n}\n");
const git = (...a) => execFileSync("git", ["-C", ws, "-c", "user.name=t", "-c", "user.email=t@t.invalid", ...a], { stdio: "ignore" });
writeFileSync(join(ws, ".gitignore"), "node_modules\n"); git("init", "-q"); git("add", "."); git("commit", "-qm", "start");

/** What the host refused. The Editor opens in six windows here, more than its share of folders to watch, and it goes on without. */
const refused = [];
const openFile = async (path, o) => {
  const { page, frame } = await t.open(APP, { onPage: (p) => p.on("response", (r) => { if (r.status() >= 400) refused.push(new URL(r.url()).pathname); }), w: 1100, h: 640, params: { path }, settings: on, ...o });
  await frame.waitForSelector(`.tabs [data-on="true"][title="${path}"]`);
  await frame.waitForSelector(".cm-content");
  return { page, frame };
};
const lines = (frame) => frame.evaluate(() => { const v = document.querySelector(".cm-content").cmTile?.view ?? document.querySelector(".cm-content").cmView?.view; return v.state.doc.toString(); });
const caret = (frame) => frame.evaluate(() => { const c = document.querySelector(".cm-content"), v = c.cmTile?.view ?? c.cmView?.view, h = v.state.selection.main.head; return v.state.doc.toString().slice(h, h + 12); });
const go = (frame, words) => frame.evaluate((w) => { const c = document.querySelector(".cm-content"), v = c.cmTile?.view ?? c.cmView?.view; v.focus(); v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf(w) } }); }, words);
const until = async (get, want, what) => { let got; for (let i = 0; i < 100; i++) { got = await get(); if (got === want) return; await new Promise((r) => setTimeout(r, 100)); } assert.equal(got, want, what); };
const item = (frame, words) => frame.waitForSelector(`.status .ed-format:has-text("${words}")`);

try {
  await check("switch off: no name in the bar, and the key only knows JSON", async () => {
    const { page, frame } = await openFile("slow/a.ts", { settings: {}, fresh: true });
    await frame.focus(".cm-content");
    await page.keyboard.press("Shift+Alt+F");
    await page.waitForTimeout(500);
    assert.equal(await frame.locator(".ed-format, [role=dialog]").count(), 0);
    await page.close();
  });

  const { page, frame } = await openFile("web/src/price.ts");
  await check("the bar names the formatter, and the first press asks with the exact command", async () => {
    await item(frame, "Biome");
    await go(frame, "count }");
    await page.keyboard.press("Shift+Alt+F");
    await frame.waitForSelector('[role="dialog"]:has-text("Let Biome format files in this project?")');
    assert.equal(await frame.locator('[role="dialog"] code').textContent(), "node_modules/.bin/biome format --stdin-file-path=src/price.ts");
    await snap(page, "ask-light");
    await page.keyboard.press("Escape");
    await frame.waitForSelector('[role="dialog"]', { state: "detached" });
    assert.equal(await lines(frame), PRICE);
  });

  await check("allowed: the text is laid out, the caret stays with its word, and one Undo takes it back", async () => {
    await go(frame, "count }");
    await page.keyboard.press("Shift+Alt+F");
    await frame.click('[role="dialog"] button:has-text("Allow and format")');
    await until(() => lines(frame), TIDY, "the real Biome's layout");
    assert.match(await caret(frame), /^count;/);
    assert.equal(disk("web/src/price.ts"), PRICE, "nothing is written until it is saved");
    await snap(page, "formatted-light");
    await frame.focus(".cm-content");
    await page.keyboard.press("Control+z");
    assert.equal(await lines(frame), PRICE);
  });

  await check("a mistake: said with its line above the text, which stays as it was", async () => {
    await go(frame, "export const euros");
    await page.keyboard.type("const broken = = 1\n");
    const was = await lines(frame);
    await page.keyboard.press("Shift+Alt+F");
    await frame.waitForSelector("text=Biome can't read price.ts: line 8");
    assert.equal(await lines(frame), was);
    await item(frame, "Biome: not formatted");
    await snap(page, "mistake-light");
    await frame.click(".status .ed-format");
    await frame.waitForSelector('[role="menu"] >> text=Go to line 8');
    await snap(page, "menu-mistake-light");
    await page.keyboard.press("Escape");
  });

  await check("Format when I save: the mistake is saved as written, and once it is gone the file is formatted and saved", async () => {
    await frame.click(".status .ed-format");
    await frame.click('[role="menu"] button:has-text("Format when I save")');
    await frame.focus(".cm-content");
    const was = await lines(frame);
    await page.keyboard.press("Control+s");
    await until(() => disk("web/src/price.ts"), was, "saved as it was written");
    await go(frame, "const broken");
    await page.keyboard.press("Control+Shift+K");
    await page.keyboard.press("Control+s");
    await until(() => disk("web/src/price.ts"), TIDY, "formatted, then saved");
    await item(frame, "Biome");
    await frame.waitForSelector(".status .saved");
  });

  await check("only the lines I changed, since the last commit", async () => {
    await frame.click(".status .ed-format");
    await frame.click('[role="menu"] button:has-text("Only the lines I changed")');
    await frame.click('.trow:has-text("stall.ts")');
    await frame.waitForSelector('.tabs [data-on="true"][title="web/src/stall.ts"]');
    await go(frame, "Stall: ");
    await page.keyboard.type("The ");
    await page.keyboard.press("Control+s");
    await until(() => disk("web/src/stall.ts"), `export const STALLS = ["Bread","Plants","Honey"]\n\nexport const label = (name: string) => \`The Stall: \${name}\`;\n`, "the first line is as untidy as it was");
    await frame.click(".status .ed-format");
    await frame.waitForSelector('[role="menu"] >> text=Only the lines I changed');
    await snap(page, "menu-light");
    await page.keyboard.press("Escape");
  });

  await check("a formatter that never answers: the Save goes on after a moment, and nothing is left running", async () => {
    await page.close();
    const p2 = await openFile("slow/a.ts", { fresh: true, theme: "dark" });
    await item(p2.frame, "Prettier");
    assert.throws(() => disk("slow/runs.txt"), "opening a project ran its formatter");
    await p2.frame.click(".status .ed-format");
    await p2.frame.click('[role="menu"] button:has-text("Format when I save")');
    await snap(p2.page, "ask-save-dark");
    await p2.page.keyboard.press("Enter"); // the keyboard is on the answer that goes on
    await p2.frame.waitForSelector('[role="dialog"]', { state: "detached" });
    await p2.frame.focus(".cm-content");
    await p2.page.keyboard.type("let b=2;");
    const at = Date.now();
    await p2.page.keyboard.press("Control+s");
    await item(p2.frame, "Formatting");
    await snap(p2.page, "working-dark");
    await until(async () => disk("slow/a.ts"), "let b=2;let a=1\n", "saved as it was written");
    assert.ok(Date.now() - at < 7_000, `the Save took ${Date.now() - at} ms`);
    await item(p2.frame, "Prettier: not formatted");
    await snap(p2.page, "slow-dark");
    assert.equal(disk("slow/runs.txt"), "started\n");
    const left = execFileSync("sh", ["-c", `for p in /proc/[0-9]*; do [ "$(readlink $p/cwd)" = "${realpathSync(join(ws, "slow"))}" ] && echo x; done; true`]).toString();
    assert.equal(left, "", "the program or what it started is still running");
    await p2.page.close();
  });

  await check("one that is not installed: one line says how to add it", async () => {
    const p3 = await openFile("other/a.lua", { fresh: true, w: 420, h: 640 });
    await item(p3.frame, "StyLua");
    await p3.frame.focus(".cm-content");
    await p3.page.keyboard.press("Shift+Alt+F");
    await p3.frame.waitForSelector("text=StyLua, from other/stylua.toml, is not installed.");
    await snap(p3.page, "missing-narrow");
    await p3.frame.click(".status .ed-format");
    await p3.frame.waitForSelector('[role="menu"] >> text=Copy the command');
    await snap(p3.page, "missing-menu-narrow");
    await p3.page.close();
  });

  if (has("rustfmt")) await check("this computer's rustfmt, dark and narrow, with the keyboard alone, and the answer taken back", async () => {
    const p4 = await openFile("rust/src/main.rs", { fresh: true, w: 420, h: 640, theme: "dark" });
    await item(p4.frame, "rustfmt");
    await p4.frame.focus(".cm-content");
    await p4.page.keyboard.press("Shift+Alt+F");
    await p4.frame.waitForSelector('[role="dialog"]:has-text("This is the copy on this computer")');
    await snap(p4.page, "ask-narrow-dark");
    await p4.page.keyboard.press("Enter");
    await until(() => lines(p4.frame), 'fn main() {\n    let honey = 3;\n    dbg!(honey);\n}\n', "rustfmt's layout");
    await p4.frame.focus(".status .ed-format");
    await p4.page.keyboard.press("Enter");
    await p4.frame.waitForSelector('[role="menu"]');
    await snap(p4.page, "menu-narrow-dark");
    await p4.frame.click('[role="menu"] button:has-text("Stop running it in this project")');
    await p4.frame.focus(".cm-content");
    await p4.page.keyboard.press("Shift+Alt+F");
    await p4.frame.waitForSelector('[role="dialog"]:has-text("Let rustfmt format")');
    await p4.page.close();
  });
} finally { await t.close(); }
assert.deepEqual([...new Set(refused)].filter((p) => p !== "/api/v1/cap/host.fs/watch"), []);
done(t.errors.filter((e) => !(refused.length && /status of 409/.test(e))));
