// Run with: node --test tools/check-look-adoption.test.mjs   (pnpm test:tools runs it too)
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkText, main, readBase, readSlots, scanMist } from "./check-look-adoption.mjs";
import { FILL_FALLBACKS } from "./look-adoption-fills.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const slots = readSlots(root);
const check = (base, current) => checkText({ file: "a.css", base, current, slots });

// ---------------------------------------------------------------- the zero-change proof

test("an unchanged file passes", () => {
  const css = ".b { border-radius: 6px; background: var(--pill); }";
  assert.deepEqual(check(css, css), []);
});

test("a correctly adopted file passes, and comments and whitespace do not count", () => {
  const base = "/* old */ .b { border-radius: 6px; background: var(--pill); box-shadow: 0 1px 2px #000; font-weight: 600 }";
  const now = `.b {
    border-radius: var(--c-btn-r, 6px);
    background: var(--c-btn-c, var(--pill));
    box-shadow: var(--c-btn-sh, 0 1px 2px #000);
    font-weight: var(--c-label-wt, 600);
  }`;
  assert.deepEqual(check(base, now), []);
});

test("a changed fallback fails and names the rule and the declaration", () => {
  const errors = check(".b { border-radius: 6px; }", ".b { border-radius: var(--c-btn-r, 7px); }");
  assert.equal(errors.length, 1);
  assert.match(errors[0], /a\.css/);
  assert.match(errors[0], /\.b/);
  assert.match(errors[0], /border-radius: 7px/);
  assert.match(errors[0], /border-radius: 6px/);
});

test("a file that changed some other declaration fails", () => {
  const errors = check(".b { border-radius: 6px; color: red; }", ".b { border-radius: var(--c-btn-r, 6px); color: blue; }");
  assert.equal(errors.length, 1);
  assert.match(errors[0], /color: blue/);
});

test("a rule added or removed fails", () => {
  assert.equal(check(".a { top: 0 }", ".a { top: 0 } .b { top: 1px }").length, 1);
  assert.equal(check(".a { top: 0 } .b { top: 1px }", ".a { top: 0 }").length, 1);
});

test("nested parentheses in a fallback are balanced", () => {
  const base = ".b { box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2); }";
  assert.deepEqual(check(base, ".b { box-shadow: var(--c-btn-sh, 0 1px 2px rgba(0, 0, 0, 0.2)); }"), []);
});

// ---------------------------------------------------------------- the name and the property

test("an unknown --c-foo-r fails", () => {
  const errors = check(".b { border-radius: 6px; }", ".b { border-radius: var(--c-foo-r, 6px); }");
  assert.equal(errors.length, 1);
  assert.match(errors[0], /--c-foo-r/);
});

test("-r used in box-shadow fails, and so do the other crossed suffixes", () => {
  assert.match(check(".b { box-shadow: 6px; }", ".b { box-shadow: var(--c-btn-r, 6px); }").join("\n"), /btn-r.*box-shadow/);
  assert.equal(check(".b { border-radius: 6px; }", ".b { border-radius: var(--c-btn-sh, 6px); }").length >= 1, true);
  assert.equal(check(".b { color: red; }", ".b { color: var(--c-btn-c, red); }").length >= 1, true);
  assert.equal(check(".b { font-size: 600; }", ".b { font-size: var(--c-label-wt, 600); }").length >= 1, true);
});

test("a hook with no fallback, or a declaration of a look variable, fails", () => {
  assert.equal(check(".b { border-radius: 6px; }", ".b { border-radius: var(--c-btn-r); }").length >= 1, true);
  assert.equal(check(".b { top: 0 }", ".b { top: 0; --c-btn-r: 3px }").length >= 1, true);
});

test("a hook that covers only part of the value fails", () => {
  assert.equal(check(".b { border-radius: 6px 0; }", ".b { border-radius: var(--c-btn-r, 6px) 0; }").length >= 1, true);
});

// ---------------------------------------------------------------- the decision procedure (spec 7.1 and 7.2)

const adopt = (decl, hooked) => check(`.b { ${decl} }`, `.b { ${hooked} }`);

test("radius: one literal length passes; a multi-value radius and 50% fail", () => {
  assert.deepEqual(adopt("border-radius: 14px;", "border-radius: var(--c-card-r, 14px);"), []);
  assert.deepEqual(adopt("border-radius: 0.5rem;", "border-radius: var(--c-card-r, 0.5rem);"), []);
  assert.match(adopt("border-radius: 0 14px 14px 0;", "border-radius: var(--c-card-r, 0 14px 14px 0);").join("\n"), /one literal length/);
  assert.match(adopt("border-radius: 50%;", "border-radius: var(--c-card-r, 50%);").join("\n"), /one literal length/);
});

test("fill: the fallback must be the kit token for that variable", () => {
  assert.deepEqual(adopt("background: var(--pill);", "background: var(--c-btn-c, var(--pill));"), []);
  assert.match(adopt("background: var(--raised);", "background: var(--c-btn-c, var(--raised));").join("\n"), /var\(--pill\)/);
  assert.match(adopt("background: #fff;", "background: var(--c-card-c, #fff);").join("\n"), /var\(--raised\)/);
});

test("exclusion: no hook in a :focus or :focus-visible rule", () => {
  const ok = check(".b { border-radius: 6px; }", ".b { border-radius: var(--c-btn-r, 6px); }");
  assert.deepEqual(ok, []);
  for (const sel of [".b:focus-visible", ".b:focus", "input:focus-within"]) {
    const errors = check(`${sel} { border-radius: 6px; }`, `${sel} { border-radius: var(--c-btn-r, 6px); }`);
    assert.match(errors.join("\n"), /focus/);
  }
});

test("exclusion: no hook inside @keyframes or a forced-colors block", () => {
  const kf = (v) => `@keyframes pop { from { border-radius: ${v}; } }`;
  assert.match(check(kf("6px"), kf("var(--c-btn-r, 6px)")).join("\n"), /keyframes/);
  const fc = (v) => `@media (forced-colors: active) { .b { border-radius: ${v}; } }`;
  assert.match(check(fc("6px"), fc("var(--c-btn-r, 6px)")).join("\n"), /forced-colors/);
  const media = (v) => `@media (max-width: 600px) { .b { border-radius: ${v}; } }`;
  assert.deepEqual(check(media("6px"), media("var(--c-btn-r, 6px)")), []);
});

test("exclusion: no -sh fallback with currentcolor, canvas, canvastext or a focus ring", () => {
  for (const v of ["0 0 0 2px currentcolor", "0 0 0 1px canvas", "0 0 0 1px CanvasText", "0 0 0 2px var(--focus-ring)"]) {
    assert.match(adopt(`box-shadow: ${v};`, `box-shadow: var(--c-btn-sh, ${v});`).join("\n"), /excluded|ring|forced/i, v);
  }
  assert.deepEqual(adopt("box-shadow: 0 1px 2px #0003;", "box-shadow: var(--c-btn-sh, 0 1px 2px #0003);"), []);
});

test("shadow: a hairline ring mixed with a second layer fails; a ring alone passes", () => {
  const mixed = "inset 0 0 0 1px var(--hair), 0 1px 2px #0003";
  assert.match(adopt(`box-shadow: ${mixed};`, `box-shadow: var(--c-card-sh, ${mixed});`).join("\n"), /ring/);
  const alone = "inset 0 0 0 1px var(--hair)";
  assert.deepEqual(adopt(`box-shadow: ${alone};`, `box-shadow: var(--c-card-sh, ${alone});`), []);
  const plain = "0 1px 2px #0003, 0 4px 8px #0002";
  assert.deepEqual(adopt(`box-shadow: ${plain};`, `box-shadow: var(--c-card-sh, ${plain});`), []);
});

test("ink variables may not be read by color", () => {
  for (const v of ["chip-glyph-c", "row-sel-ink-c"]) {
    assert.match(adopt("color: #123;", `color: var(--c-${v}, #123);`).join("\n"), /may not be read by/, v);
  }
});

test("twins: when one of :hover, .dark and [data-theme] twins is hooked, all of them must be", () => {
  const base = ".b { border-radius: 6px; } .b:hover { border-radius: 8px; }";
  const half = ".b { border-radius: var(--c-btn-r, 6px); } .b:hover { border-radius: 8px; }";
  assert.match(check(base, half).join("\n"), /twin/);
  const both = ".b { border-radius: var(--c-btn-r, 6px); } .b:hover { border-radius: var(--c-btn-r, 8px); }";
  assert.deepEqual(check(base, both), []);
  const dark = ".b { background: var(--pill); } .dark .b { background: var(--pill); }";
  assert.match(check(dark, ".b { background: var(--c-btn-c, var(--pill)); } .dark .b { background: var(--pill); }").join("\n"), /twin/);
  const theme = '.b { border-radius: 6px; } [data-theme="x"] .b { border-radius: 6px; }';
  assert.match(check(theme, '.b { border-radius: var(--c-btn-r, 6px); } [data-theme="x"] .b { border-radius: 6px; }').join("\n"), /twin/);
  for (const sel of ["html.dark .b", ":root.dark .b", "body.dark .b", 'html[data-theme="x"] .b']) {
    const t = `.b { border-radius: 6px; } ${sel} { border-radius: 6px; }`;
    assert.match(check(t, `.b { border-radius: var(--c-btn-r, 6px); } ${sel} { border-radius: 6px; }`).join("\n"), /twin/, sel);
  }
  const unrelated = ".b { border-radius: 6px; } .c:hover { border-radius: 8px; }";
  assert.deepEqual(check(unrelated, ".b { border-radius: var(--c-btn-r, 6px); } .c:hover { border-radius: 8px; }"), []);
});

// ---------------------------------------------------------------- the base file, the command

test("readBase reads the merge-base version and main reports a failure with exit code 1", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "look-adoption-"));
  const git = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  fs.writeFileSync(path.join(dir, "a.css"), ".b { border-radius: 6px; }\n");
  git("add", "a.css");
  git("commit", "-q", "-m", "base");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  assert.equal(readBase("a.css", { cwd: dir }), ".b { border-radius: 6px; }\n");
  assert.equal(readBase("missing.css", { cwd: dir }), null);

  const out = [];
  const log = (s) => out.push(s);
  fs.writeFileSync(path.join(dir, "a.css"), ".b { border-radius: var(--c-btn-r, 6px); }\n");
  assert.equal(main(["a.css"], { cwd: dir, root, log }), 0);
  fs.writeFileSync(path.join(dir, "a.css"), ".b { border-radius: var(--c-btn-r, 7px); }\n");
  assert.equal(main(["a.css"], { cwd: dir, root, log }), 1);
  assert.match(out.join("\n"), /a\.css/);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------- cross-checks (S1 and K1b)

const slotVariables = [...new Set(slots)];

test("LOOK_SLOTS has 37 distinct variables", () => {
  assert.equal(slots.size, 37);
});

test("FILL_FALLBACKS keys are a subset of the variable column of LOOK_SLOTS", () => {
  for (const key of Object.keys(FILL_FALLBACKS)) assert.ok(slots.has(key), key);
});

test("the 37 names in ui/kit/src/testing/lookHooks.ts equal the variable column of LOOK_SLOTS exactly", () => {
  const text = fs.readFileSync(path.join(root, "ui/kit/src/testing/lookHooks.ts"), "utf8");
  const start = text.indexOf("LOOK_VARIABLES");
  const open = text.indexOf("= [", start);
  const body = text.slice(open, text.indexOf("]", open));
  const names = [...body.matchAll(/"([a-z0-9-]+)"/g)].map((m) => m[1]);
  assert.equal(names.length, 37);
  assert.deepEqual([...names].sort(), [...slotVariables].sort());
});

test("the slot file is read without a TypeScript loader: a row writes variable on one line", () => {
  assert.ok(slots.has("btn-r") && slots.has("label-wt") && slots.has("thumb-sh"));
});

// ---------------------------------------------------------------- Z7: nothing in the code is specific to one theme

const WORD = ["m", "ist"].join("");
const MIST_ENTRY = { path: "ui/shell/src/pages/themes/themesModel.ts", patterns: [new RegExp(`^\\s*${WORD}:\\s*"`)] };
const MIST_PACK = {
  path: "ui/shell/src/state/themePack.ts",
  patterns: [
    new RegExp(`^import ${WORD} from "\\.\\./themes/${WORD}/theme\\.json";$`),
    new RegExp(`^\\s*\\[${WORD}, "themes/${WORD}/theme\\.json"\\],$`),
  ],
};
const ALLOW = [MIST_ENTRY, MIST_PACK];
const scan = (files, over = {}) => scanMist(files, { allow: ALLOW, required: () => false, ...over });
const file = (p, ...lines) => ({ path: p, text: lines.join("\n") });

test("Z7 unit: a word that merely contains the name passes", () => {
  assert.deepEqual(scan([file("ui/a.ts", "const mistake = 1;", "// permission mistral")]), []);
});

test("Z7 unit: a check on the theme id fails", () => {
  const hits = scan([file("ui/shell/src/a.ts", `if (id === "${WORD}") return;`)]);
  assert.equal(hits.length, 1);
  assert.match(hits[0], /ui\/shell\/src\/a\.ts:1/);
});

test("Z7 unit: an unlisted file containing the name fails, whatever the case", () => {
  assert.equal(scan([file("ui/kit/src/x.css", `/* ${WORD[0].toUpperCase()}${WORD.slice(1)} */`)]).length, 1);
});

test("Z7 unit: the same text in a .json file fails, such as a package.json entry", () => {
  assert.equal(scan([file("ui/shell/package.json", `  "${WORD}": "1.0.0",`)]).length, 1);
});

test("Z7 unit: the same text in a test or browser file is skipped", () => {
  const line = `const id = "${WORD}";`;
  const files = [file("ui/shell/src/x.test.ts", line), file("ui/shell/src/look.browser.mjs", line), file(`ui/shell/src/themes/${WORD}/theme.json`, line)];
  assert.deepEqual(scan(files), []);
});

test("Z7 unit: an allow-listed file passes only on its own line pattern", () => {
  const good = file(MIST_ENTRY.path, `  ${WORD}: "A pale page.",`);
  assert.deepEqual(scan([good]), []);
  const bad = file(MIST_ENTRY.path, `  ${WORD}: "A pale page.",`, `  if (id === "${WORD}") return;`);
  assert.equal(scan([bad]).length, 1);
  const pack = file(MIST_PACK.path, `import ${WORD} from "../themes/${WORD}/theme.json";`, `  [${WORD}, "themes/${WORD}/theme.json"],`);
  assert.deepEqual(scan([pack]), []);
});

test("Z7 unit: a stale entry fails, but only once the phase that writes the line has landed", () => {
  const empty = file(MIST_ENTRY.path, "export const x = 1;");
  assert.deepEqual(scan([empty]), []);
  const hits = scan([empty], { required: (p) => p === MIST_ENTRY.path });
  assert.equal(hits.length, 1);
  assert.match(hits[0], /themesModel\.ts/);
});

test("Z7: the repository has no code specific to one theme", () => {
  const listed = execFileSync("git", ["ls-files", "ui", "sdk", "apps", "tools"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 })
    .split("\n")
    .filter(Boolean);
  const files = listed
    .filter((p) => /\.(ts|tsx|css|mjs|js|json)$/.test(p))
    .filter((p) => fs.existsSync(path.join(root, p)))
    .map((p) => ({ path: p, text: fs.readFileSync(path.join(root, p), "utf8") }));
  const themeFile = fs.existsSync(path.join(root, `ui/shell/src/themes/${WORD}/theme.json`));
  const packText = files.find((f) => f.path === MIST_PACK.path)?.text ?? "";
  const required = (p) => (p === MIST_ENTRY.path ? themeFile : p === MIST_PACK.path ? packText.includes(`themes/${WORD}/theme.json`) : false);
  assert.deepEqual(scanMist(files, { allow: ALLOW, required }), []);
});
