// Run with: node --test tools/check-look-adoption.test.mjs   (pnpm test:tools runs it too)
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { baseIsHead, checkText, main, pairFindings, parseClamp, parseCss, readBase, readSlots, reportText, scanMist } from "./check-look-adoption.mjs";
import { elementStem, FILL_FALLBACKS, isChipPillFallback, isRadiusFallback, localRadiusTokens, PAIRS, radiusPx, sameElement } from "./look-adoption-fills.mjs";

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

test("the zero-change proof is per hooked declaration: other edits to the file are not compared, and nothing is pinned to a commit", () => {
  // A declaration that has no hook is not the checker's business: it may change, and rules may come and go.
  assert.deepEqual(check(".b { border-radius: 6px; color: red; }", ".b { border-radius: var(--c-btn-r, 6px); color: blue; }"), []);
  assert.deepEqual(check(".a { top: 0 }", ".a { top: 0 } .b { top: 1px }"), []);
  assert.deepEqual(check(".a { top: 0 } .b { top: 1px }", ".a { top: 0 }"), []);
});

test("a hook on a selector or property the merge-base version does not have fails", () => {
  assert.match(check(".a { top: 0 }", ".b { border-radius: var(--c-btn-r, 6px); }").join("\n"), /not in the merge-base version/);
  assert.match(check(".b { top: 0 }", ".b { border-radius: var(--c-btn-r, 6px); }").join("\n"), /not in the merge-base version/);
  assert.match(check(".b { border-radius: 6px; }", "@media (min-width: 1px) { .b { border-radius: var(--c-btn-r, 6px); } }").join("\n"), /not in the merge-base version/);
  assert.match(check(".b { border-radius: 6px; border-radius: 8px; }", ".b { border-radius: var(--c-btn-r, 7px); }").join("\n"), /"border-radius: 6px" or "border-radius: 8px"/);
});

test("a file that is already adopted at the merge-base passes against itself (a push to main)", () => {
  const css = ".b { border-radius: var(--c-btn-r, 6px); background: var(--c-btn-c, var(--pill)); box-shadow: var(--c-btn-sh, none); }";
  assert.deepEqual(check(css, css), []);
});

test("a hook in a file the merge-base does not have fails; a file with no hook passes", () => {
  assert.match(checkText({ file: "n.css", base: null, current: ".b { border-radius: var(--c-btn-r, 6px); }", slots }).join("\n"), /not in the merge-base version/);
  assert.deepEqual(checkText({ file: "n.css", base: null, current: ".b { border-radius: 6px; }", slots }), []);
});

test("a box-shadow hook may add a declaration the rule did not have, with the fallback none and no other", () => {
  assert.deepEqual(check(".b { top: 0 }", ".b { top: 0; box-shadow: var(--c-card-sh, none); }"), []);
  assert.match(check(".b { top: 0 }", ".b { top: 0; box-shadow: var(--c-card-sh, 0 1px 2px #0003); }").join("\n"), /not in the merge-base version/);
  assert.match(check(".b { top: 0 }", ".b { top: 0; border-radius: var(--c-card-r, 0); }").join("\n"), /not in the merge-base version/);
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

test("twins: a rest fill that is only a reset (transparent, none, inherit) has no slot and is not an un-hooked twin", () => {
  const base = ".r { border-radius: 6px; background: transparent; } .r:hover { background: var(--hover); } .r[aria-selected=\"true\"] { background: var(--sel); }";
  const now = `.r { border-radius: var(--c-row-r, 6px); background: transparent; } .r:hover { background: var(--c-row-hov-c, var(--hover)); } .r[aria-selected="true"] { background: var(--c-row-sel-c, var(--sel)); }`;
  assert.deepEqual(check(base, now), []);
  for (const reset of ["none", "inherit", "transparent !important"]) {
    const b = `.r { border-radius: 6px; background-color: ${reset}; } .r:hover { background: var(--hover); }`;
    assert.deepEqual(check(b, `.r { border-radius: var(--c-row-r, 6px); background-color: ${reset}; } .r:hover { background: var(--c-row-hov-c, var(--hover)); }`), [], reset);
  }
  // a real fill at rest is still a twin of the hooked hover, and so is a reset in a theme form, which would hide the hooked fill there
  const filled = ".r { border-radius: 6px; background: var(--fill); } .r:hover { background: var(--hover); }";
  assert.match(check(filled, ".r { border-radius: var(--c-row-r, 6px); background: var(--fill); } .r:hover { background: var(--c-row-hov-c, var(--hover)); }").join("\n"), /twin/);
  const dark = ".r { border-radius: 6px; background: var(--hover); } .dark .r { background: transparent; }";
  assert.match(check(dark, ".r { border-radius: var(--c-row-r, 6px); background: var(--c-row-hov-c, var(--hover)); } .dark .r { background: transparent; }").join("\n"), /twin/);
  // only a fill reset is exempt: a transparent box-shadow-less property or a shadow `none` is not
  const shadow = ".c { box-shadow: none; } .c:hover { box-shadow: 0 0 0 1px var(--hair); }";
  assert.match(check(shadow, ".c { box-shadow: none; } .c:hover { box-shadow: var(--c-card-sh, 0 0 0 1px var(--hair)); }").join("\n"), /twin/);
});

test("zero change: a rule split out of a shared rule is proved selector by selector", () => {
  const base = ".a, .b, .c { border-radius: 7px; }";
  assert.deepEqual(check(base, ".a { border-radius: var(--c-btn-r, 7px); } .b, .c { border-radius: var(--c-row-r, 7px); }"), []);
  // every selector must be in the base with that value: a new selector, or another value, still fails
  assert.match(check(base, ".a { border-radius: var(--c-btn-r, 7px); } .d { border-radius: var(--c-row-r, 7px); }").join("\n"), /not in the merge-base/);
  assert.match(check(base, ".a, .d { border-radius: var(--c-btn-r, 7px); }").join("\n"), /not in the merge-base/);
  assert.match(check(base, ".a { border-radius: var(--c-btn-r, 8px); }").join("\n"), /not in the merge-base/);
  // a different at-rule context is a different rule
  assert.match(check(base, "@media (min-width: 1px) { .a { border-radius: var(--c-btn-r, 7px); } }").join("\n"), /not in the merge-base/);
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

// ---------------------------------------------------------------- radius fallbacks: a literal length or a kit radius token

test("radius: a kit radius token is a fallback; the shapes and unknown tokens are not", () => {
  for (const token of ["2xs", "xs", "sm", "md", "lg", "xl", "2xl", "3xl"]) {
    assert.deepEqual(adopt(`border-radius: var(--r-${token});`, `border-radius: var(--c-card-r, var(--r-${token}));`), [], token);
  }
  for (const bad of ["var(--r-round)", "var(--r-pill)", "var(--r-4xl)", "var(--radius)", "var(--r-md) var(--r-md)"]) {
    assert.match(adopt(`border-radius: ${bad};`, `border-radius: var(--c-card-r, ${bad});`).join("\n"), /one literal length, one kit radius token/, bad);
  }
  assert.equal(isRadiusFallback("var(--r-md)"), true);
  assert.equal(isRadiusFallback("var(--r-pill)"), false);
  assert.equal(radiusPx("var(--r-3xl)"), 16);
  assert.equal(radiusPx("7px"), 7);
  assert.equal(radiusPx("0.5rem"), null);
});

test("radius: a token the stylesheet declares from kit tokens is a fallback, and nothing else local is", () => {
  const defs = "--r-in: var(--r-sm); --r-panel: calc(var(--r-in) + 4px); --r-tile: calc(var(--r-in) - 2px); --pt-radius: 9px; --bad: var(--elsewhere); --worse: calc(var(--bad) + 1px);";
  const wrap = (rule) => `.bd { ${defs} } ${rule}`;
  for (const token of ["--r-in", "--r-panel", "--r-tile", "--pt-radius"]) {
    const old = `.x { border-radius: var(${token}); }`;
    assert.deepEqual(check(wrap(old), wrap(`.x { border-radius: var(--c-card-r, var(${token})); }`)), [], token);
  }
  for (const token of ["--bad", "--worse", "--undeclared"]) {
    assert.match(check(wrap(`.x { border-radius: var(${token}); }`), wrap(`.x { border-radius: var(--c-card-r, var(${token})); }`)).join("\n"), /one radius token this stylesheet declares/, token);
  }
  // the token is the old text, so a different one still fails the zero-change proof
  assert.match(check(wrap(".x { border-radius: var(--r-in); }"), wrap(".x { border-radius: var(--c-card-r, var(--r-tile)); }")).join("\n"), /var\(--r-tile\).*var\(--r-in\)/);
  const names = localRadiusTokens([{ prop: "--a", value: "var(--r-md)" }, { prop: "--b", value: "calc(var(--a) * 2)" }, { prop: "--c-x", value: "4px" }, { prop: "--d", value: "var(--nope)" }]);
  assert.deepEqual([...names].sort(), ["--a", "--b"]);
  assert.equal(isRadiusFallback("var(--a)", names), true);
  assert.equal(isRadiusFallback("var(--a)"), false);
  assert.equal(radiusPx("var(--a)"), null);
  // an unknown size cannot be proved to fit the clamp
  assert.match(check(wrap("textarea.t { border-radius: var(--r-in); }"), wrap("textarea.t { border-radius: min(var(--c-field-r, var(--r-in)), 16px); }")).join("\n"), /clamp/);
});

test("radius: only a chip may fall back to the pill", () => {
  assert.deepEqual(check(".c { border-radius: var(--r-pill); }", ".c { border-radius: var(--c-chip-r, var(--r-pill)); }"), []);
  assert.match(check(".c { border-radius: var(--r-pill); }", ".c { border-radius: var(--c-card-r, var(--r-pill)); }").join("\n"), /kit radius token/);
  assert.equal(isChipPillFallback("var(--r-pill)"), true);
  assert.equal(isChipPillFallback("var(--r-round)"), false);
});

test("radius: a hook whose token fallback differs from the old token fails the zero-change proof", () => {
  assert.match(adopt("border-radius: var(--r-md);", "border-radius: var(--c-card-r, var(--r-lg));").join("\n"), /var\(--r-lg\).*var\(--r-md\)/);
});

// ---------------------------------------------------------------- the clamp form

const clampOf = (decls, selector = "textarea.t") => check(`${selector} { ${decls.replace(/min\(var\(--c-field-r, ([^)]*)\), 16px\)/, "$1")} }`, `${selector} { ${decls} }`);

test("clamp: min(var(--c-field-r, X), 16px) passes, reduces to X for the zero-change proof, and is the only wrapper", () => {
  assert.deepEqual(clampOf("border-radius: min(var(--c-field-r, 7px), 16px);"), []);
  assert.deepEqual(clampOf("border-radius: min(var(--c-field-r, var(--r-md)), 16px);"), []);
  assert.deepEqual(clampOf("border-radius: min(var(--c-field-r, 16px), 16px) !important;"), []);
  assert.deepEqual(clampOf("border-radius: min(var(--c-field-r, 7px), 16px);", "input.t"), [], "allowed on a single-line box too");
  assert.deepEqual(parseClamp("min(var(--c-field-r, 7px), 16px)").inner, "var(--c-field-r, 7px)");
  assert.equal(parseClamp("min(var(--c-field-r, 7px), 16px) 4px"), null);
  assert.equal(parseClamp("min(var(--a, 7px), var(--b, 2px), 16px)"), null);
});

test("clamp: a wrong limit, name, fallback or base value fails", () => {
  const bad = (css, pattern) => assert.match(clampOf(css).join("\n"), pattern, css);
  bad("border-radius: min(var(--c-field-r, 7px), 20px);", /clamp form is exactly/);
  bad("border-radius: min(var(--c-field-r, 7px), 8px);", /clamp form is exactly/);
  bad("border-radius: min(var(--c-btn-r, 7px), 16px);", /clamp form is exactly/);
  bad("border-radius: min(var(--c-field-r, 18px), 16px);", /clamp form is exactly/);
  bad("border-radius: min(var(--c-field-r, 1rem), 16px);", /clamp form is exactly/);
  bad("border-radius: min(var(--c-field-r, 7px), 16px) 4px;", /replaces only part/);
  bad("border-radius: min(var(--c-field-r), 16px);", /no fallback/);
  // the zero-change proof still compares the fallback: a clamp over 8px where the base had 7px
  assert.match(check("textarea.t { border-radius: 7px; }", "textarea.t { border-radius: min(var(--c-field-r, 8px), 16px); }").join("\n"), /border-radius: 8px.*border-radius: 7px/);
});

test("clamp: a textarea, or a rule with min-height and no height, must clamp its field radius", () => {
  const plain = "border-radius: var(--c-field-r, 7px);";
  const need = /must be clamped: min\(var\(--c-field-r, 7px\), 16px\)/;
  assert.match(clampOf(plain).join("\n"), need);
  assert.match(clampOf(plain, ".field input, .field textarea").join("\n"), need, "a textarea in a selector list");
  assert.match(clampOf(`min-height: 30px; ${plain}`, ".tags:has(.tag-in)").join("\n"), need, "min-height and no height");
  assert.deepEqual(clampOf(`height: 30px; min-height: 30px; ${plain}`, ".tags"), [], "a fixed height is a single line");
  assert.deepEqual(clampOf(plain, ".tags"), [], "neither: a single-line box takes the plain form");
  assert.deepEqual(clampOf(`min-height: 30px; border-radius: min(var(--c-field-r, 7px), 16px);`, ".tags:has(.tag-in)"), []);
  assert.deepEqual(clampOf("border-radius: min(var(--c-field-r, 7px), 16px);", ".field input, .field textarea"), []);
});

// ---------------------------------------------------------------- the chip edge (rule 5)

test("chip edge: a rule that hooks the chip fill needs a box-shadow, and none counts", () => {
  const base = (decls) => `.c { padding: 0; ${decls} }`;
  const fill = "background: var(--c-chip-c, var(--fill2));";
  const bare = check(base("background: var(--fill2);"), base(fill)).join("\n");
  assert.match(bare, /hooks --c-chip-c but has no box-shadow/);
  assert.deepEqual(check(base("background: var(--fill2);"), base(`${fill} box-shadow: var(--c-chip-sh, none);`)), []);
  assert.deepEqual(check(base("background: var(--fill2); box-shadow: 0 0 0 1px var(--hair2);"), base(`${fill} box-shadow: 0 0 0 1px var(--hair2);`)), []);
  assert.deepEqual(check(base("background: var(--fill2); box-shadow: none;"), base(`${fill} box-shadow: none;`)), [], "a toned or pressed variant that stays flat");
  // another fill is not a chip
  assert.deepEqual(check(base("background: var(--raised);"), base("background: var(--c-card-c, var(--raised));")), []);
});

// ---------------------------------------------------------------- the pair table (rule 6)

const SEL = "background: var(--c-row-sel-c, var(--sel));";

test("pairs: a row that reads the selected fill without the row radius fails, naming the rule and the missing variable", () => {
  const base = '.row { border-radius: 6px; } .row[aria-selected="true"] { background: var(--sel); }';
  const half = `.row { border-radius: 6px; } .row[aria-selected="true"] { ${SEL} }`;
  const whole = `.row { border-radius: var(--c-row-r, 6px); } .row[aria-selected="true"] { ${SEL} }`;
  for (const structure of [false, true]) {
    const errors = checkText({ file: "a.css", base, current: half, slots, structure });
    assert.equal(errors.length, 1, errors.join("\n"));
    assert.match(errors[0], /rule ".row\[aria-selected="true"\]": hooks --c-row-sel-c but its row ".row" does not hook --c-row-r/);
    assert.deepEqual(checkText({ file: "a.css", base: `.row { border-radius: 6px; } .row[aria-selected="true"] { background: var(--sel); }`, current: whole, slots, structure }), []);
  }
});

test("pairs: the hover fill of a row needs the row radius too, wherever the radius is declared for the same element", () => {
  const css = (radius) => `.app .row { padding: 0; border-radius: ${radius}; } .row:hover { background: var(--c-row-hov-c, var(--hover)); }`;
  const base = (radius) => css(radius).replace("var(--c-row-hov-c, var(--hover))", "var(--hover)");
  assert.match(check(base("6px"), css("6px")).join("\n"), /hooks --c-row-hov-c but its row ".row" does not hook --c-row-r/);
  assert.deepEqual(check(base("6px"), css("var(--c-row-r, 6px)")), [], "the hover rule is for the same element as `.app .row` under another ancestor");
  assert.deepEqual(check(base("var(--r-sm)"), css("var(--c-row-r, var(--r-sm))")), [], "a kit radius token fallback");
});

test("pairs: nothing to hook is nothing missing (no radius, a pill, or a zero radius on the row)", () => {
  for (const radius of ["", "border-radius: var(--r-pill);", "border-radius: 0;", "border-radius: 50%;"]) {
    const base = `.row { ${radius} } .row.sel { background: var(--sel); }`;
    assert.deepEqual(check(base, `.row { ${radius} } .row.sel { ${SEL} }`), [], radius || "no radius");
  }
});

test("pairs: a rule in a focus block, @keyframes or forced-colors does not count as the element's radius", () => {
  const base = '.row { padding: 0; } .row:focus-visible { border-radius: 6px; } .row.sel { background: var(--sel); }';
  assert.deepEqual(check(base, base.replace("var(--sel)", "var(--c-row-sel-c, var(--sel))")), []);
});

test("pairs: card, tile and the other fills are counted by --report as half-hooked, and are not failures yet", () => {
  const css = ".card { background: var(--c-card-c, var(--raised)); border-radius: var(--r-lg); box-shadow: var(--card-shadow); }";
  assert.deepEqual(check(css.replace("var(--c-card-c, var(--raised))", "var(--raised)"), css), []);
  assert.equal(reportText(css).half, 2, "the card radius and the card shadow");
  const whole = ".card { background: var(--c-card-c, var(--raised)); border-radius: var(--c-card-r, var(--r-lg)); box-shadow: var(--c-card-sh, var(--card-shadow)); }";
  assert.equal(reportText(whole).half, 0);
  assert.ok(PAIRS.some((p) => p.strict && p.reads.includes("row-sel-c")), "the row pair is a failure");
  assert.ok(PAIRS.some((p) => !p.strict && p.reads.includes("card-c") && p.needs.includes("card-sh")), "the card pair is listed");
});

test("pairs: a half-hooked card is found, naming each missing variable, and is not strict", () => {
  const css = ".card { background: var(--c-card-c, var(--raised)); border-radius: var(--r-lg); box-shadow: var(--card-shadow); }";
  const found = pairFindings(parseCss(css));
  assert.deepEqual(found.map((f) => f.strict), [false, false]);
  assert.match(found[0].message, /hooks --c-card-c but its card ".card" does not hook --c-card-r/);
  assert.match(found[1].message, /does not hook --c-card-sh/);
});

test("pairs: element stems drop state, mode and ancestors", () => {
  assert.equal(elementStem('.row[aria-selected="true"]:hover'), ".row");
  assert.equal(elementStem(".deck li[data-current]"), ".deck li");
  assert.equal(elementStem(".row.sel .name"), ".row .name");
  assert.ok(sameElement(".canvas-app .row", ".row"));
  assert.ok(!sameElement(".sub-row", ".row"), "a name that merely ends the same way is another element");
});

// ---------------------------------------------------------------- --structure, --report and the command

const tmpCss = (text) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "look-structure-"));
  fs.writeFileSync(path.join(dir, "a.css"), text);
  return dir;
};
const run = (argv, dir) => {
  const out = [];
  const code = main(argv, { cwd: dir, root, log: (s) => out.push(s) });
  return { code, out: out.join("\n") };
};

test("--structure needs no git history: a directory that is not a repository passes and fails by the structural rules", () => {
  const dir = tmpCss(".b { border-radius: var(--c-btn-r, 6px); background: var(--c-btn-c, var(--pill)); }\n");
  const ok = run(["--structure", "a.css"], dir);
  assert.equal(ok.code, 0);
  assert.match(ok.out, /look adoption \(structure only\): 1 stylesheet ok/);
  for (const [css, pattern] of [
    [".b { border-radius: var(--c-foo-r, 6px); }", /not a slot/],
    [".b { border-radius: var(--c-btn-r); }", /no fallback/],
    [".b { --c-btn-r: 3px; }", /only the shell sets look variables/],
    [".b { background: var(--c-btn-c, var(--raised)); }", /must be exactly var\(--pill\)/],
    [".b { border-radius: var(--c-btn-r, 6px); } .b:hover { border-radius: 8px; }", /twin/],
    ["textarea { border-radius: var(--c-field-r, 7px); }", /must be clamped/],
    [".c { background: var(--c-chip-c, var(--fill2)); }", /no box-shadow/],
    [".r { border-radius: 6px; } .r.sel { background: var(--c-row-sel-c, var(--sel)); }", /does not hook --c-row-r/],
  ]) {
    fs.writeFileSync(path.join(dir, "a.css"), `${css}\n`);
    const r = run(["--structure", "a.css"], dir);
    assert.equal(r.code, 1, css);
    assert.match(r.out, pattern, css);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test("--structure does not compare with the merge-base, and the full mode does", () => {
  const css = ".b { border-radius: var(--c-btn-r, 6px); }";
  assert.deepEqual(checkText({ file: "a.css", base: ".b { border-radius: 9px; }", current: css, slots, structure: true }), []);
  assert.equal(checkText({ file: "a.css", base: ".b { border-radius: 9px; }", current: css, slots }).length, 1);
});

test("main rejects an unknown option and runs --report without changing the exit code", () => {
  const dir = tmpCss(".b { border-radius: 6px; box-shadow: 0 1px 2px #0003; background: var(--pill); }\n.c { border-radius: var(--c-btn-r, 6px); }\n");
  assert.equal(run(["--nope", "a.css"], dir).code, 2);
  const r = run(["--structure", "--report", "a.css"], dir);
  assert.equal(r.code, 0);
  assert.match(r.out, /radius shadow fill half {2}stylesheet/);
  assert.match(r.out, /^ +1 +1 +1 +0 {2}a\.css$/m);
  assert.match(r.out, /total: 1 of 1 stylesheets have some/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("report: counts radius, shadow and fill declarations that are not hooked, and skips the excluded ones", () => {
  const css = `
    .a { border-radius: 7px; box-shadow: 0 1px 2px #0003; background: var(--raised); }
    .b { border-radius: var(--c-btn-r, 7px); box-shadow: var(--c-btn-sh, 0 1px 2px #0003); background: var(--c-btn-c, var(--pill)); }
    .c { border-radius: var(--r-md); border-radius: 0; border-radius: 50%; border-radius: var(--r-pill); border-radius: 4px 0; background: #fff; box-shadow: none; }
    .d:focus-visible { border-radius: 7px; box-shadow: 0 0 0 2px var(--focus-ring); }
    @keyframes k { from { border-radius: 7px; } }
    @media (forced-colors: active) { .e { border-radius: 7px; box-shadow: 0 0 0 1px canvas; } }
    .f { box-shadow: 0 0 0 1px currentcolor; }
    .g { border-radius: min(var(--c-field-r, 7px), 16px); }
  `;
  assert.deepEqual(reportText(css), { radius: 2, shadow: 1, fill: 1, half: 0 });
});

test("baseIsHead is true when the merge-base is HEAD, and the command says so", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "look-head-"));
  const git = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  fs.writeFileSync(path.join(dir, "a.css"), ".b { border-radius: 6px; }\n");
  git("add", "a.css");
  git("commit", "-q", "-m", "base");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  assert.equal(baseIsHead({ cwd: dir }), true);
  assert.match(run(["a.css"], dir).out, /merge-base is HEAD/);
  assert.doesNotMatch(run(["--structure", "a.css"], dir).out, /merge-base is HEAD/);
  fs.writeFileSync(path.join(dir, "a.css"), ".b { border-radius: var(--c-btn-r, 6px); }\n");
  git("commit", "-q", "-am", "adopt");
  assert.equal(baseIsHead({ cwd: dir }), false);
  assert.doesNotMatch(run(["a.css"], dir).out, /merge-base is HEAD/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the checker passes on the real app stylesheets in the structure mode (the same command as the gate and CI)", () => {
  const out = [];
  assert.equal(main(["--structure"], { cwd: root, root, log: (s) => out.push(s) }), 0, out.join("\n"));
  assert.match(out.join("\n"), /look adoption \(structure only\): \d+ stylesheets ok/);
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
