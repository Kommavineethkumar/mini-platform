// Editor, Labs "Check as I write" (`labsCheck`), against the real host and the real tools: TypeScript and Biome installed in the
// project (the repository's own copies, put into it), and this computer's ESLint, Ruff, cargo and Go where it has them.
// `--binary` is needed: the fake dev host starts no programs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const { host } = t, ws = host.workspace, APP = "dev.mini.editor", on = { labsCheck: true }, LONG = 90_000;
const put = (p, text) => { mkdirSync(dirname(join(ws, p)), { recursive: true }); writeFileSync(join(ws, p), text); };
const disk = (p) => readFileSync(join(ws, p), "utf8");
const has = (tool) => { try { execFileSync(tool, [tool === "go" ? "version" : "--version"], { stdio: "ignore" }); return true; } catch { return false; } };
const modules = resolve(dirname(fileURLToPath(import.meta.url)), "../../node_modules");

// web/: TypeScript and Biome, as npm would have put them there.
const biome = realpathSync(join(modules, "@biomejs/biome"));
put("web/package.json", `${JSON.stringify({ name: "market", private: true, devDependencies: { "@biomejs/biome": "2", typescript: "5" } }, null, 2)}\n`);
for (const name of ["biome", ...readdirSync(dirname(biome)).filter((n) => /^cli-/.test(n) && !n.endsWith("musl"))]) cpSync(join(dirname(biome), name), join(ws, "web/node_modules/@biomejs", name), { recursive: true, dereference: true });
cpSync(realpathSync(join(modules, "typescript")), join(ws, "web/node_modules/typescript"), { recursive: true, dereference: true });
mkdirSync(join(ws, "web/node_modules/.bin"));
symlinkSync("../@biomejs/biome/bin/biome", join(ws, "web/node_modules/.bin/biome")); symlinkSync("../typescript/bin/tsc", join(ws, "web/node_modules/.bin/tsc"));
put("web/biome.json", `${JSON.stringify({ linter: { enabled: true } }, null, 2)}\n`);
put("web/tsconfig.json", `${JSON.stringify({ compilerOptions: { strict: true, target: "es2022", module: "esnext", moduleResolution: "bundler", types: [] }, include: ["src"] }, null, 2)}\n`);
const PRICE = `// What a basket at the market costs, in cents.
export interface Item { name: string; price: number; count: number }

export function total(items: Item[]): number {
  let sum = 0;
  for (const item of items) sum += item.price * item.count;
  return sum;
}

export const euros = (cents: number): string => cents / 100;
let currency = "EUR";
let country = "NL";
export const label = (item: Item) => \`\${item.name}, \${currency}, \${country}\`;
`;
put("web/src/price.ts", PRICE);
put("web/src/stall.ts", `import { total } from "./price";\n\nexport const day = total([{ name: "Honey", price: "250", count: 2 }]);\n`);
// lint/: this computer's ESLint, on the text as it is typed.
put("lint/eslint.config.mjs", 'export default [{ rules: { "no-var": "error", "prefer-const": "warn", "no-undef": "error" } }];\n');
put("lint/stalls.js", 'export const stalls = ["Bread", "Plants"];\n');
// slow/: one that never answers, and leaves a note each time it is started.
put("slow/eslint.config.js", ""); put("slow/package.json", "{}\n");
put("slow/node_modules/.bin/eslint", `#!/bin/sh\necho started >> "$(dirname "$0")/../../runs.txt"\nsleep 60 &\nwait\n`);
chmodSync(join(ws, "slow/node_modules/.bin/eslint"), 0o755);
put("slow/a.js", "let a = 1;\n"); put("slow/b.js", "let a = 1;\n");
put("py/pyproject.toml", '[tool.ruff.lint]\nselect = ["E", "F"]\n');
put("py/till.py", "import os\nimport sys\n\n\ndef change(paid: int, cost: int) -> int:\n    return paid - cots\n");
put("rust/Cargo.toml", '[package]\nname = "stall"\nversion = "0.1.0"\nedition = "2021"\n\n[workspace]\n');
put("rust/src/main.rs", "use std::fmt;\n\nfn main() {\n    let honey: u32 = \"3\";\n    println!(\"{honey}\");\n}\n");

/** What the host refused. The Editor opens in many windows here, more than its share of folders to watch, and it goes on without. */
const refused = [];
// One file for each of the others this computer has: what is marked, and who says so.
put("types/mypy.ini", "[mypy]\n"); put("types/a.py", 'def f(a: int) -> str:\n    return a\n');
put("right/pyrightconfig.json", "{}\n"); put("right/a.py", 'def f(a: int) -> str:\n    return a\n');
put("go/go.mod", "module stall\n\ngo 1.21\n"); put("go/main.go", 'package main\n\nimport "fmt"\n\nfunc main() {\n\tfmt.Printf("é %d\\n", "x")\n}\n');
put("sh/open.sh", '#!/bin/bash\necho $1\n');
const OTHERS = [["mypy", "types/a.py", "a", /Incompatible return value type.*\s+mypy: return-value/], ["pyright", "right/a.py", "a", /is not assignable to return type "str"\s+Pyright: reportReturnType/], ["go", "go/main.go", "%", /fmt\.Printf format %d has arg "x" of wrong type string\s+Go vet/], ["shellcheck", "sh/open.sh", "$1", /Double quote to prevent globbing.*\s+ShellCheck: SC2086/]];
const openFile = async (path, o) => {
  const { page, frame } = await t.open(APP, { onPage: (p) => p.on("response", (r) => { if (r.status() >= 400) refused.push(new URL(r.url()).pathname); }), w: 1100, h: 640, params: { path }, settings: on, ...o });
  await frame.waitForSelector(`.tabs [data-on="true"][title="${path}"]`);
  await frame.waitForSelector(".cm-content");
  return { page, frame };
};
const text = (frame) => frame.evaluate(() => { const c = document.querySelector(".cm-content"); return (c.cmTile ?? c.cmView).view.state.doc.toString(); });
const go = (frame, words, after = false) => frame.evaluate(([w, end]) => { const c = document.querySelector(".cm-content"), v = c.cmTile?.view ?? c.cmView?.view, at = v.state.doc.toString().indexOf(w); v.focus(); v.dispatch({ selection: { anchor: at + (end ? w.length : 0) }, scrollIntoView: true }); }, [words, after]);
const until = async (get, want, what, ms = 10_000) => { let got; const end = Date.now() + ms; while (Date.now() < end) { got = await get(); if (got === want) return; await new Promise((r) => setTimeout(r, 100)); } assert.equal(got, want, what); };
const bar = (frame) => frame.evaluate(() => document.querySelector(".status .ed-problems")?.textContent ?? "");
const says = (frame, words, ms = LONG) => until(() => bar(frame), words, "what the bar says", ms);
const card = (frame) => frame.locator(".ed-problem").innerText();
const marked = (frame) => frame.evaluate(() => [...document.querySelectorAll(".cm-problem")].map((e) => e.textContent).join("|"));
const allow = async (frame) => { await frame.click('.ed-problems:has-text("Check for problems")'); await frame.click('[role="dialog"] button:has-text("Allow and check")'); };

try {
  await check("switch off: no count, no marks, nothing runs", async () => {
    const { page, frame } = await openFile("slow/b.js", { settings: {}, fresh: true });
    await go(frame, "let"); await page.keyboard.type("//"); await page.waitForTimeout(2_500);
    assert.equal(await frame.locator(".ed-problems, .cm-problem").count(), 0);
    assert.equal(existsSync(join(ws, "slow/runs.txt")), false);
    await page.close();
  });

  const { page, frame } = await openFile("web/src/price.ts");
  await check("asks once, with every command, and runs nothing before the yes", async () => {
    await says(frame, "Check for problems…");
    await page.waitForTimeout(1_500);
    assert.equal(existsSync(join(ws, "web/node_modules/.cache")), false, "opening a project ran its checker");
    await frame.click(".ed-problems button");
    const asked = await frame.locator('[role="dialog"]').innerText();
    assert.match(asked, /node_modules\/\.bin\/tsc -p tsconfig\.json --noEmit/); assert.match(asked, /node_modules\/\.bin\/biome lint .*src\/price\.ts/);
    await snap(page, "check-ask-light");
    await page.keyboard.press("Enter");
  });
  await check("the project's own TypeScript and Biome mark the text, and the bar counts them once", async () => {
    await says(frame, "4 problems");
    assert.equal(await marked(frame), "cents|let|let");
    await snap(page, "check-light");
    assert.equal(disk("web/src/price.ts"), PRICE);
    assert.equal(execFileSync("find", [join(ws, "web"), "-name", "*.tsbuildinfo", "-not", "-path", "*/node_modules/*"]).toString(), "", "it left a file in the project");
  });
  await check("F8 goes to each, says who found it, and one press repairs all of a sort as one Undo step", async () => {
    await go(frame, "// What");
    await page.keyboard.press("F8");
    assert.match(await card(frame), /Type 'number' is not assignable to type 'string'\.\s+TypeScript/);
    await page.keyboard.press("F8");
    assert.match(await card(frame), /Biome: useConst/);
    await snap(page, "check-card-light");
    await frame.click('.ed-problem button:has-text("Fix all 2 of these in this file")');
    const fixed = PRICE.replace("let currency", "const currency").replace("let country", "const country");
    assert.equal(await text(frame), fixed);
    await says(frame, "2 problems", 3_000); // Biome looks at a save; the lines it spoke of were written anew
    await page.keyboard.press("Control+z");
    assert.equal(await text(frame), PRICE);
    await page.keyboard.press("Control+y");
    assert.equal(await text(frame), fixed);
  });
  await check("the list names the other file too, and F8 walks on into it", async () => {
    await frame.click(".ed-problems-more");
    await frame.waitForSelector('[role="menu"] .ed-lastrun-file:has-text("web/src/stall.ts")');
    await snap(page, "check-list-light");
    await frame.click('[role="menu"] [role="menuitem"]:has-text("What checks this project")');
    await frame.waitForSelector('[role="menuitem"]:has-text("TypeScript, from web/tsconfig.json")');
    await snap(page, "check-tools-light");
    await page.keyboard.press("Escape");
    await go(frame, "// What"); await page.keyboard.press("F8"); await page.keyboard.press("F8");
    await frame.waitForSelector('.tabs [data-on="true"][title="web/src/stall.ts"]');
    await frame.waitForSelector(".ed-problem");
    assert.match(await card(frame), /Type 'string' is not assignable to type 'number'/);
    await go(frame, '"250"'); for (let i = 0; i < 5; i++) await page.keyboard.press("Delete");
    await page.keyboard.type("250"); await page.keyboard.press("Control+s");
    await says(frame, "1 problem");
    await page.keyboard.press("F8");
    await frame.waitForSelector('.tabs [data-on="true"][title="web/src/price.ts"]');
    await go(frame, "cents / 100", true); await page.keyboard.type(" + \"\""); await page.keyboard.press("Control+s");
    await says(frame, "No problems");
    await snap(page, "check-clear-light");
  });
  await page.close();

  if (has("eslint")) await check("ESLint looks at the text as it is typed, nothing saved, dark", async () => {
    const p = await openFile("lint/stalls.js", { theme: "dark", fresh: true });
    await allow(p.frame);
    await says(p.frame, "No problems");
    await go(p.frame, "];", true);
    await p.page.keyboard.type("\nvar open = tomorrow;\nvar closed = open;");
    await says(p.frame, "3 problems");
    assert.equal(disk("lint/stalls.js"), 'export const stalls = ["Bread", "Plants"];\n');
    await go(p.frame, "export"); await p.page.keyboard.press("F8"); await p.page.waitForTimeout(200);
    await snap(p.page, "check-typed-dark");
    const all = p.frame.locator('.ed-problem button:has-text("Fix all 2 of these in this file")');
    if (!await all.count()) await p.page.keyboard.press("F8");
    await all.click();
    assert.match(await text(p.frame), /let open = tomorrow;\nlet closed = open;/);
    await p.page.close();
  });
  await check("one that never answers: typing and saving go on, and it is started once at a time", async () => {
    const p = await openFile("slow/a.js", { fresh: true, theme: "dark" });
    await allow(p.frame);
    await until(async () => existsSync(join(ws, "slow/runs.txt")), true, "it was started");
    await go(p.frame, "let");
    const at = Date.now();
    for (const w of ["let b = 2; ", "let c = 3; ", "let d = 4; "]) { await p.page.keyboard.type(w); await p.page.waitForTimeout(1_200); }
    await p.page.keyboard.press("Control+s");
    await until(async () => disk("slow/a.js"), "let b = 2; let c = 3; let d = 4; let a = 1;\n", "saved", 3_000);
    assert.ok(Date.now() - at < 9_000);
    assert.equal(disk("slow/runs.txt"), "started\n", "a second one was started beside the first");
    assert.equal(await bar(p.frame), "Checking…");
    await snap(p.page, "check-busy-dark");
    await says(p.frame, "ESLint: not checked", 40_000);
    await p.page.close();
  });
  if (has("ruff")) await check("Ruff in a narrow dark window, with the keyboard alone", async () => {
    const p = await openFile("py/till.py", { theme: "dark", w: 420, h: 640, fresh: true });
    await says(p.frame, "Check for problems…");
    await p.frame.focus(".ed-problems button"); await p.page.keyboard.press("Enter");
    await p.frame.waitForSelector('[role="dialog"]');
    await snap(p.page, "check-ask-narrow-dark");
    await p.page.keyboard.press("Enter");
    await says(p.frame, "3 problems");
    await go(p.frame, "import os"); await p.page.keyboard.press("F8");
    await p.frame.waitForSelector(".ed-problem");
    await snap(p.page, "check-narrow-dark");
    await p.page.keyboard.press("Control+.");
    assert.match(await text(p.frame), /^import sys\n/);
    await p.page.close();
  });
  if (has("cargo")) await check("cargo check: what the compiler says and can repair by itself", async () => {
    const p = await openFile("rust/src/main.rs", { fresh: true });
    await allow(p.frame);
    // The count holds what is known of the other open files too, so the marks say when the compiler has answered.
    await until(() => marked(p.frame), 'std::fmt|"3"', "what is marked", 120_000);
    await go(p.frame, "fn main"); await p.page.keyboard.press("F8");
    assert.match(await card(p.frame), /Mismatched types: expected 'u32', found '&str'\s+Rust: E0308/);
    await go(p.frame, "use std"); await p.page.keyboard.press("F8"); await p.frame.waitForSelector('.ed-problem button:has-text("Fix this")');
    await snap(p.page, "check-rust-light");
    await p.frame.click('.ed-problem button:has-text("Fix this")');
    assert.match(await text(p.frame), /^\nfn main/);
    await p.page.close();
  });
  for (const [tool, path, on_, words] of OTHERS) if (has(tool)) await check(`${tool}: its words at its place`, async () => {
    const p = await openFile(path, { fresh: true });
    await allow(p.frame);
    await until(() => marked(p.frame), on_, "what is marked", LONG);
    await go(p.frame, path.endsWith(".sh") ? "echo" : path.endsWith(".go") ? "fmt.P" : "return"); await p.page.keyboard.press("F8");
    await p.frame.waitForSelector(".ed-problem");
    assert.match(await card(p.frame), words);
    await p.page.close();
  });
  await check("an answer taken back in the bar stays taken back", async () => {
    const p = await openFile("py/till.py", { fresh: true });
    await p.frame.waitForSelector(".ed-problems-more", { timeout: LONG });
    await p.frame.click(".ed-problems-more");
    await p.frame.click('[role="menuitem"]:has-text("What checks this project")');
    await p.frame.click('[role="menuitem"]:has-text("Ruff, from")');
    await p.page.keyboard.press("Escape");
    await says(p.frame, "Checks are off");
    assert.equal(await marked(p.frame), "");
    await p.page.close();
  });
} finally { await t.close(); }
assert.deepEqual([...new Set(refused)].filter((p) => p !== "/api/v1/cap/host.fs/watch"), []);
done(t.errors.filter((e) => !(refused.length && /status of 409/.test(e))));
