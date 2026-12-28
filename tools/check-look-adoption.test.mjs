// Run with: node --test tools/check-look-adoption.test.mjs   (pnpm test:tools runs it too)
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { baseIsHead, checkText, isShellStylesheet, main, pairFindings, parseClamp, parseCss, readBase, readSlots, reportText, scanMist } from "./check-look-adoption.mjs";
import { elementStem, FILL_FALLBACKS, isChipPillFallback, isPillFallback, isRadiusFallback, localRadiusTokens, PAIRS, radiusPx, sameElement } from "./look-adoption-fills.mjs";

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

test("radius: one literal length passes; a list with a percentage and 50% fail", () => {
  assert.deepEqual(adopt("border-radius: 14px;", "border-radius: var(--c-card-r, 14px);"), []);
  assert.deepEqual(adopt("border-radius: 0.5rem;", "border-radius: var(--c-card-r, 0.5rem);"), []);
  assert.match(adopt("border-radius: 0 14px 14px 0%;", "border-radius: var(--c-card-r, 0 14px 14px 0%);").join("\n"), /one literal length/);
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
  // a real fill at rest is not a twin of a hooked row hover either (the row slots have no rest fill: see the stage 1 tests below), but a
  // reset in a theme form is, because it would hide the hooked fill there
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
  for (const bad of ["var(--r-round)", "var(--r-pill)", "var(--r-4xl)", "var(--radius)", "var(--r-md) var(--mine)"]) {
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

test("radius: a chip may fall back to the pill", () => {
  assert.deepEqual(check(".c { border-radius: var(--r-pill); }", ".c { border-radius: var(--c-chip-r, var(--r-pill)); }"), []);
  assert.match(check(".c { border-radius: var(--r-pill); }", ".c { border-radius: var(--c-card-r, var(--r-pill)); }").join("\n"), /kit radius token/);
  assert.equal(isChipPillFallback("var(--r-pill)"), true);
  assert.equal(isChipPillFallback("var(--r-round)"), false);
});

test("radius: a badge, button, chip, segmented control or its thumb that is a pill today may fall back to the pill, a badge to the circle; nothing else", () => {
  const one = (slot, token) => check(`.c { border-radius: var(${token}); }`, `.c { border-radius: var(--c-${slot}-r, var(${token})); }`);
  for (const [slot, token] of [["chip", "--r-pill"], ["badge", "--r-pill"], ["btn", "--r-pill"], ["badge", "--r-round"], ["seg", "--r-pill"], ["thumb", "--r-pill"]]) assert.deepEqual(one(slot, token), [], `${slot} ${token}`);
  for (const [slot, token] of [["btn", "--r-round"], ["chip", "--r-round"], ["card", "--r-pill"], ["tile", "--r-pill"], ["row", "--r-pill"], ["group", "--r-round"], ["field", "--r-pill"], ["seg", "--r-round"], ["thumb", "--r-round"]]) {
    assert.match(one(slot, token).join("\n"), /kit radius token/, `${slot} ${token}`);
  }
  // the fallback is still the old text: a different token fails the zero-change proof
  assert.match(check(".c { border-radius: var(--r-pill); }", ".c { border-radius: var(--c-badge-r, var(--r-round)); }").join("\n"), /var\(--r-round\).*var\(--r-pill\)/);
  assert.equal(isPillFallback("btn-r", "var(--r-pill)"), true);
  assert.equal(isPillFallback("btn-r", "var(--r-round)"), false);
});

test("radius: a hook whose token fallback differs from the old token fails the zero-change proof", () => {
  assert.match(adopt("border-radius: var(--r-md);", "border-radius: var(--c-card-r, var(--r-lg));").join("\n"), /var\(--r-lg\).*var\(--r-md\)/);
});

// ---------------------------------------------------------------- the clamp form

const clampOf = (decls, selector = "textarea.t") => check(`${selector} { ${decls.replace(/min\(var\(--c-field-r, ([^)]*)\), 16px\)/, "$1")} }`, `${selector} { ${decls} }`);

test("clamp: a scrolling card may be written min(var(--c-card-r, X), 10px), with exactly that limit and a fallback up to 10px", () => {
  const card = (decls) => check(`.r { ${decls.replace(/min\(var\(--c-card-r, ([^)]*\)?)\), (\d+)px\)/, "$1")} }`, `.r { ${decls} }`);
  assert.deepEqual(card("border-radius: min(var(--c-card-r, var(--r-md)), 10px); overflow: auto;"), []);
  assert.deepEqual(card("border-radius: min(var(--c-card-r, 8px), 10px);"), []);
  assert.match(card("border-radius: min(var(--c-card-r, var(--r-md)), 16px);").join("\n"), /in a clamp/);
  assert.match(card("border-radius: min(var(--c-card-r, var(--r-3xl)), 10px);").join("\n"), /in a clamp/);
  assert.match(card("border-radius: min(var(--c-tile-r, 8px), 10px);").join("\n"), /in a clamp/);
});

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

test("pairs: nothing to hook is nothing missing (no radius, a zero radius or a percentage on the row); a pill is a radius", () => {
  const pillBase = ".row { border-radius: var(--r-pill); } .row.sel { background: var(--sel); }";
  assert.equal(check(pillBase, pillBase.replace("var(--sel)", "var(--c-row-sel-c, var(--sel))")).length, 1);
  for (const radius of ["", "border-radius: 0;", "border-radius: 50%;"]) {
    const base = `.row { ${radius} } .row.sel { background: var(--sel); }`;
    assert.deepEqual(check(base, `.row { ${radius} } .row.sel { ${SEL} }`), [], radius || "no radius");
  }
});

test("pairs: a rule in a focus block, @keyframes or forced-colors does not count as the element's radius", () => {
  const base = '.row { padding: 0; } .row:focus-visible { border-radius: 6px; } .row.sel { background: var(--sel); }';
  assert.deepEqual(check(base, base.replace("var(--sel)", "var(--c-row-sel-c, var(--sel))")), []);
});

// Table-driven over PAIRS: a pair added to the table later is covered here without a new test.
const PROP = { r: "border-radius", sh: "box-shadow" };
const LITERAL = { r: "6px", sh: "0 1px 2px #000" };
const suffixOf = (name) => name.slice(name.lastIndexOf("-") + 1);
/** One rule that reads `read` and, of the variables in `needs`, hooks only those in `hooked`; the base text is the same rule unhooked. */
const pairRule = (read, needs, hooked) => {
  const decl = (name, hooks) => {
    const sfx = suffixOf(name);
    const value = sfx === "c" ? FILL_FALLBACKS[name] : LITERAL[sfx];
    return `${sfx === "c" ? "background" : PROP[sfx]}: ${hooks ? `var(--c-${name}, ${value})` : value};`;
  };
  const rule = (hooksFor) => `.x { ${[decl(read, hooksFor(read)), ...needs.map((n) => decl(n, hooksFor(n)))].join(" ")}${read === "chip-c" ? " box-shadow: var(--c-chip-sh, none);" : ""} }`;
  const baseRule = `.x { ${[decl(read, false), ...needs.map((n) => decl(n, false))].join(" ")}${read === "chip-c" ? " box-shadow: none;" : ""} }`;
  return { base: baseRule, current: rule((n) => n === read || hooked.includes(n)) };
};

test("pairs: every pair is strict, so no stylesheet may read a fill without the radius or shadow that goes with it", () => {
  assert.deepEqual(PAIRS.filter((p) => !p.strict).map((p) => p.control), []);
  // --report's "half" column counts only the pairs that are not strict, so it reads 0 for any stylesheet; the failure is the check itself.
  assert.equal(reportText(".card { background: var(--c-card-c, var(--raised)); border-radius: var(--r-lg); box-shadow: var(--card-shadow); }").half, 0);
});

for (const pair of PAIRS) {
  for (const read of pair.reads) {
    test(`pairs: a ${pair.control} reading --c-${read} without ${pair.needs.join(" or ")} fails, naming the control and the missing variable; the complete one passes`, () => {
      for (const structure of [false, true]) {
        for (const missing of pair.needs) {
          const { base, current } = pairRule(read, pair.needs, pair.needs.filter((n) => n !== missing));
          const errors = checkText({ file: "a.css", base, current, slots, structure });
          assert.equal(errors.length, 1, `${missing}\n${current}\n${errors.join("\n")}`);
          assert.match(errors[0], new RegExp(`hooks --c-${read} but its ${pair.control} ".x" does not hook --c-${missing}:`));
          assert.match(errors[0], /spec 7\.1 rule 6/);
        }
        const whole = pairRule(read, pair.needs, pair.needs);
        assert.deepEqual(checkText({ file: "a.css", base: whole.base, current: whole.current, slots, structure }), [], whole.current);
      }
      const half = pairRule(read, pair.needs, []);
      const found = pairFindings(parseCss(half.current));
      assert.deepEqual(found.map((f) => f.strict), pair.needs.map(() => true));
    });
  }
}

// A pill or a circle is a radius a slot of PILL_SLOTS may hook; a control with one is half-converted without it, like any other radius.
for (const pair of PAIRS) {
  for (const read of pair.reads) {
    for (const need of pair.needs.filter((n) => suffixOf(n) === "r")) {
      test(`pairs: a ${pair.control} reading --c-${read} with a pill or circle radius and no --c-${need} fails (${need})`, () => {
        for (const radius of ["var(--r-pill)", "var(--r-round)"]) {
          const fill = read.endsWith("-c") ? FILL_FALLBACKS[read] ?? "var(--hover)" : "";
          const rest = `.x { background: ${fill}; border-radius: ${radius}; ${read === "chip-c" ? "box-shadow: none;" : ""} }`;
          const hooked = rest.replace(`background: ${fill}`, `background: var(--c-${read}, ${fill})`).replace("box-shadow: none", "box-shadow: var(--c-chip-sh, none)");
          const others = pair.needs.filter((n) => n !== need && suffixOf(n) === "sh");
          for (const structure of [false, true]) {
            const errors = checkText({ file: "a.css", base: rest, current: others.length ? hooked.replace("}", `box-shadow: var(--c-${others[0]}, 0 1px 2px #000); }`).replace(" }", " }") : hooked, slots, structure }).filter((e) => e.includes(`--c-${need}:`));
            assert.equal(errors.length, 1, `${radius}\n${errors.join("\n")}`);
          }
          // and with the radius hooked (pill fallback only where the slot allows it) the half is gone
          const slotAllows = isPillFallback(need, radius);
          const full = hooked.replace(`border-radius: ${radius}`, `border-radius: var(--c-${need}, ${radius})`);
          const left = pairFindings(parseCss(full)).filter((f) => f.message.includes(`--c-${need}:`));
          assert.equal(left.length, 0, `${need} ${radius} ${slotAllows}`);
        }
      });
    }
  }
}

test("pairs: a pill radius on a slot that may not fall back to one names the slot to use", () => {
  const css = ".x { background: var(--c-card-c, var(--raised)); border-radius: var(--r-pill); box-shadow: var(--c-card-sh, none); }";
  const [f] = pairFindings(parseCss(css));
  assert.match(f.message, /may not fall back to/);
  const seg = ".x { background: var(--c-seg-c, var(--fill2)); border-radius: var(--r-pill); }";
  assert.match(pairFindings(parseCss(seg))[0].message, /does not hook --c-seg-r/);
  assert.deepEqual(pairFindings(parseCss(seg.replace("border-radius: var(--r-pill)", "border-radius: var(--c-seg-r, var(--r-pill))"))), []);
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
  const apps = execFileSync("git", ["ls-files", "--", "apps"], { cwd: root, encoding: "utf8" }).split("\n").filter((f) => f.endsWith(".css"));
  assert.equal(main(["--structure", ...apps], { cwd: root, root, log: (s) => out.push(s) }), 0, out.join("\n"));
  assert.match(out.join("\n"), /look adoption \(structure only\): \d+ stylesheets ok/);
});

test("the default run reads the real shell stylesheets too, in their own report section; a failure there never names an app", () => {
  const out = [];
  main(["--structure", "--report"], { cwd: root, root, log: (s) => out.push(s) });
  const text = out.join("\n");
  const failures = out.filter((l) => /^(apps|ui)\/.*: /.test(l));
  assert.ok(failures.every((l) => !l.startsWith("apps/")), failures.join("\n"));
  const [appPart, shellPart] = text.slice(text.indexOf("look adoption report")).split(/^shell stylesheets/m);
  assert.ok(shellPart, "the report has a shell section");
  assert.match(shellPart, /total: \d+ of \d+ stylesheets have some/);
  assert.doesNotMatch(text, /ui\/shell\/src\/(themes|frame\/frames)\//);
  assert.doesNotMatch(appPart, /ui\/shell\//);
  assert.doesNotMatch(shellPart, /apps\//);
});

// ---------------------------------------------------------------- cross-checks (S1 and K1b)

const slotVariables = [...new Set(slots)];

test("LOOK_SLOTS has 41 distinct variables", () => {
  assert.equal(slots.size, 41);
});

test("FILL_FALLBACKS keys are a subset of the variable column of LOOK_SLOTS", () => {
  for (const key of Object.keys(FILL_FALLBACKS)) assert.ok(slots.has(key), key);
});

test("the 41 names in ui/kit/src/testing/lookHooks.ts equal the variable column of LOOK_SLOTS exactly", () => {
  const text = fs.readFileSync(path.join(root, "ui/kit/src/testing/lookHooks.ts"), "utf8");
  const start = text.indexOf("LOOK_VARIABLES");
  const open = text.indexOf("= [", start);
  const body = text.slice(open, text.indexOf("]", open));
  const names = [...body.matchAll(/"([a-z0-9-]+)"/g)].map((m) => m[1]);
  assert.equal(names.length, 41);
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
// The visual gate's matrix lists Mist as a pack and gives it the classic frame: data for the gate, two lines of JSON, no code path.
const MIST_GATE = {
  path: "tools/visual-gate/manifest.json",
  patterns: [new RegExp(`^\\s*"packs": \\[.*"${WORD}"\\],$`), new RegExp(`^\\s*"frames": \\{.*"${WORD}": "classic" \\},$`)],
};
// The site's theme button reads a generated copy of every pack's palette (sync-assets writes it from ui/shell/src/themes, and
// palette.test.mjs holds the checked-in file to that output): data for the site, an id and a name per pack, no code path.
const MIST_SITE = {
  path: "tools/site-web/public/vendor/packs.js",
  patterns: [new RegExp(`^\\s*"id": "${WORD}",$`), new RegExp(`^\\s*"name": "${WORD[0].toUpperCase()}${WORD.slice(1)}",$`)],
};
// Vault makes passphrases out of plain English words, and this is one of them. Only a line that is nothing but words passes.
const MIST_WORDS = { path: "apps/vault/src/wordlist.ts", patterns: [/^[a-z]+(?: [a-z]+){5,}$/] };
// Notes has a cover by that name, one of sixteen gradients a person picks from. It is kept in their notes, so its name stays.
const MIST_COVER = [
  { path: "apps/notes/src/look/catalog.ts", patterns: [new RegExp(`\\["${WORD}", "${WORD[0].toUpperCase()}${WORD.slice(1)}"\\]`)] },
  { path: "apps/notes/src/look/look.css", patterns: [new RegExp(`^\\.look-cover\\[data-cover="gradient:${WORD}"\\] \\{`)] },
  { path: "apps/notes/manifest.json", patterns: [new RegExp(`"One of color:.*; gradient:.*, ${WORD}, `)] },
];
const ALLOW = [MIST_ENTRY, MIST_PACK, MIST_GATE, MIST_SITE, MIST_WORDS, ...MIST_COVER];
const scan =(files, over = {}) => scanMist(files, { allow: ALLOW, required: () => false, ...over });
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
  const name = `${WORD[0].toUpperCase()}${WORD.slice(1)}`;
  const site = file(MIST_SITE.path, `    "id": "${WORD}",`, `    "name": "${name}",`);
  assert.deepEqual(scan([site]), []);
  const siteCode = file(MIST_SITE.path, `    "id": "${WORD}",`, `if (pack.id === "${WORD}") skip();`, `    "label": "${name}",`);
  assert.equal(scan([siteCode]).length, 2);
  const words = file(MIST_WORDS.path, `mill mimic mind mirror ${WORD} mitten`);
  assert.deepEqual(scan([words]), []);
  assert.equal(scan([file(MIST_WORDS.path, `if (word === "${WORD}") skip();`)]).length, 1);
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
  const required = (p) =>
    p === MIST_ENTRY.path || p === MIST_SITE.path ? themeFile : p === MIST_PACK.path ? packText.includes(`themes/${WORD}/theme.json`) : false;
  assert.deepEqual(scanMist(files, { allow: ALLOW, required }), []);
});

// ---------------------------------------------------------------- stage 1 of pass 3: what the rules refused although the value was proven

const ALIAS = ":root { --tb-pill: var(--pill); }";
const withSiblings = (base, current, siblings, baseSiblings = siblings) => checkText({ file: "a.css", base, current, slots, siblings, baseSiblings });

test("fill: a local alias that resolves to the kit token is a fallback (and rule 4 still compares the old text)", () => {
  const base = `${ALIAS} .b { background: var(--tb-pill); }`;
  assert.deepEqual(check(base, `${ALIAS} .b { background: var(--c-btn-c, var(--tb-pill)); }`), []);
  const chain = ":root { --a: var(--b); --b: var(--pill); }";
  assert.deepEqual(check(`${chain} .b { background: var(--a); }`, `${chain} .b { background: var(--c-btn-c, var(--a)); }`), []);
});

test("fill: an alias that resolves to something else, is redeclared, or is not declared still fails", () => {
  const other = ":root { --tb-pill: var(--fill2); }";
  assert.match(check(`${other} .b { background: var(--tb-pill); }`, `${other} .b { background: var(--c-btn-c, var(--tb-pill)); }`).join("\n"), /must be exactly var\(--pill\)/);
  const twice = `${ALIAS} .dark { --tb-pill: var(--fill2); }`;
  assert.equal(check(`${twice} .b { background: var(--tb-pill); }`, `${twice} .b { background: var(--c-btn-c, var(--tb-pill)); }`).length, 1);
  assert.equal(check(".b { background: var(--tb-pill); }", ".b { background: var(--c-btn-c, var(--tb-pill)); }").length, 1);
  const loop = ":root { --a: var(--b); --b: var(--a); }";
  assert.equal(check(`${loop} .b { background: var(--a); }`, `${loop} .b { background: var(--c-btn-c, var(--a)); }`).length, 1);
  // the alias of one token may not stand in for another slot's token
  assert.equal(check(`${ALIAS} .b { background: var(--tb-pill); }`, `${ALIAS} .b { background: var(--c-chip-c, var(--tb-pill)); }`).length >= 1, true);
});

test("fill: the alias does not loosen rule 4: a fallback that differs from the old value still fails", () => {
  const errors = check(`${ALIAS} .b { background: var(--tb-pill); }`, `${ALIAS} .b { background: var(--c-btn-c, var(--pill)); }`);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /merge-base version has "background: var\(--tb-pill\)"/);
});

test("fill: an alias declared in another stylesheet of the app resolves only if every declaration there resolves", () => {
  const base = ".b { background: var(--tb-pill); }";
  const now = ".b { background: var(--c-btn-c, var(--tb-pill)); }";
  assert.deepEqual(withSiblings(base, now, [ALIAS]), []);
  assert.equal(withSiblings(base, now, [ALIAS, ":root { --tb-pill: var(--sel); }"]).length, 1);
  assert.equal(withSiblings(base, now, []).length, 1);
});

test("fill: rule 4 also compares what the alias meant at the merge-base (the same declarations, in the sheet and its siblings)", () => {
  const use = ".b { background: var(--c-btn-c, var(--tb-pill)); }";
  const old = ".b { background: var(--tb-pill); }";
  // re-pointed in the same stylesheet: no-look colour would change from fill2 to pill behind an unchanged var(--tb-pill)
  assert.match(check(`:root { --tb-pill: var(--fill2); } ${old}`, `${ALIAS} ${use}`).join("\n"), /alias whose declarations differ from the merge-base/);
  // undeclared at the merge-base, declared now
  assert.match(check(old, `${ALIAS} ${use}`).join("\n"), /alias whose declarations differ from the merge-base/);
  // re-pointed in a sibling stylesheet
  assert.equal(withSiblings(old, use, [ALIAS], [":root { --tb-pill: var(--fill2); }"]).length, 1);
  assert.deepEqual(withSiblings(old, use, [ALIAS], [ALIAS]), []);
  // unchanged definition stays accepted; an unrelated extra declaration of another name does not matter
  assert.deepEqual(check(`${ALIAS} ${old}`, `${ALIAS} :root { --other: 1px; } ${use}`), []);
  // structure mode has no base to compare
  assert.deepEqual(checkText({ file: "a.css", current: `${ALIAS} ${use}`, slots, structure: true }), []);
});

test("radius: a token declared in another stylesheet of the same app is a fallback; an unknown or ambiguous one is not", () => {
  const base = ".c { border-radius: var(--r-in); }";
  const now = ".c { border-radius: var(--c-card-r, var(--r-in)); }";
  assert.deepEqual(withSiblings(base, now, [":root { --r-in: var(--r-sm); }"]), []);
  assert.equal(withSiblings(base, now, [":root { --r-in: var(--set-by-script); }"]).length, 1);
  assert.equal(withSiblings(base, now, [":root { --r-in: var(--r-sm); } .x { --r-in: var(--set-by-script); }"]).length, 1);
  assert.equal(withSiblings(base, now, []).length, 1);
  // zero change still holds: the fallback is the old text, not a neighbour's value
  assert.equal(withSiblings(base, ".c { border-radius: var(--c-card-r, var(--r-sm)); }", [":root { --r-in: var(--r-sm); }"]).length, 1);
});

test("radius: one declaration of a token that cannot be sized spoils it even when another declaration can", () => {
  const css = ":root { --r-in: var(--r-sm); } .x { --r-in: var(--elsewhere); } .c { border-radius: var(--c-card-r, var(--r-in)); }";
  assert.equal(check(css, css).length, 1);
});

test("twins: a literal rest fill beside a hooked hover fill is allowed when the slot has no rest fill (row-hov-c)", () => {
  const base = ".r { border-radius: 8px; background: var(--fill2); } .r:hover { background: var(--hover); }";
  const now = ".r { border-radius: var(--c-row-r, 8px); background: var(--fill2); } .r:hover { background: var(--c-row-hov-c, var(--hover)); }";
  assert.deepEqual(check(base, now), []);
});

test("twins: a hooked rest fill still needs its hover twin hooked, and a .dark or [data-theme] twin is still a twin", () => {
  const base = ".b { background: var(--pill); } .b:hover { background: var(--hover); }";
  const half = ".b { background: var(--c-btn-c, var(--pill)); } .b:hover { background: var(--hover); }";
  assert.match(check(base, half).join("\n"), /twin/);
  const dark = ".r { border-radius: var(--c-row-r, 8px); } .r:hover { background: var(--c-row-hov-c, var(--hover)); } .dark .r:hover { background: var(--hover); }";
  const darkBase = ".r { border-radius: 8px; } .r:hover { background: var(--hover); } .dark .r:hover { background: var(--hover); }";
  assert.match(check(darkBase, dark).join("\n"), /twin/);
  const themeRestBase = ".r { border-radius: 8px; background: var(--fill2); } [data-theme=x] .r { background: var(--fill2); } .r:hover { background: var(--hover); }";
  const themeRest = ".r { border-radius: var(--c-row-r, 8px); background: var(--fill2); } [data-theme=x] .r { background: var(--fill2); } .r:hover { background: var(--c-row-hov-c, var(--hover)); }";
  assert.match(check(themeRestBase, themeRest).join("\n"), /twin/);
});

test("twins: a hooked hover with a hooked selected twin of the same element keeps passing; a hooked button fill with a literal rest does not get the exemption", () => {
  const base = ".r { border-radius: 8px; background: var(--fill2); } .r:hover { background: var(--hover); }";
  const now = ".r { border-radius: var(--c-row-r, 8px); background: var(--c-btn-c, var(--fill2)); } .r:hover { background: var(--c-row-hov-c, var(--hover)); }";
  assert.match(check(base, now).join("\n"), /btn-c|must be exactly/);
});

// ---------------------------------------------------------------- four-value radius lists (apps and shell)

test("radius list: a hooked radius may fall back to a list when the fallback is the base value text for text", () => {
  const base = ".c { border-radius: 8px 8px 10px 10px; background: var(--raised); box-shadow: 0 1px 2px #0003; }";
  const now = ".c { border-radius: var(--c-card-r, 8px 8px 10px 10px); background: var(--c-card-c, var(--raised)); box-shadow: var(--c-card-sh, 0 1px 2px #0003); }";
  assert.deepEqual(check(base, now), []);
  assert.deepEqual(checkText({ file: "s.css", base, current: now, slots, profile: "shell" }), []);
  // two and three values are lists too
  assert.deepEqual(check(".c { border-radius: 0 14px; }", ".c { border-radius: var(--c-card-r, 0 14px); }"), []);
});

test("radius list: a fallback that differs from the base value fails the zero-change proof, in a list as anywhere", () => {
  const base = ".c { border-radius: 8px 8px 10px 10px; }";
  const errors = check(base, ".c { border-radius: var(--c-card-r, 8px 8px 10px 12px); }");
  assert.equal(errors.length, 1);
  assert.match(errors[0], /border-radius: 8px 8px 10px 12px/);
  assert.match(errors[0], /"border-radius: 8px 8px 10px 10px"/);
});

test("radius list: a hook inside the list, or a variable that is not a kit radius token, stays refused", () => {
  assert.match(check(".c { border-radius: 8px 8px; }", ".c { border-radius: var(--c-card-r, 8px var(--mine)); }").join("\n"), /not one literal length/);
  assert.match(check(".c { border-radius: 8px 8px; }", ".c { border-radius: 8px var(--c-card-r, 8px); }").join("\n"), /replaces only part of the value/);
  assert.match(check(".c { border-radius: 8px 8px; }", ".c { border-radius: var(--c-card-r, 8px 8px) 8px; }").join("\n"), /replaces only part of the value/);
  assert.match(check(".c { border-radius: 8px 8px; }", ".c { border-radius: var(--c-card-r, 8px 8%); }").join("\n"), /not one literal length/);
  assert.deepEqual(check(".c { border-radius: 8px / 4px; }", ".c { border-radius: var(--c-card-r, 8px / 4px); }"), []);
  assert.match(check(".c { border-radius: 8px / 4px / 2px; }", ".c { border-radius: var(--c-card-r, 8px / 4px / 2px); }").join("\n"), /not one literal length/);
});

test("radius list: in the shell, an un-hooked list radius on a control that hooks its fill is a half-converted control", () => {
  const css = ".c { border-radius: 8px 8px 10px 10px; background: var(--c-card-c, var(--raised)); box-shadow: var(--c-card-sh, none); }";
  assert.match(checkText({ file: "s.css", base: css, current: css, slots, profile: "shell" }).join("\n"), /--c-card-r/);
  // a list radius that is all zeros has nothing to round
  const flat = ".c { border-radius: 0 0; background: var(--c-card-c, var(--raised)); box-shadow: var(--c-card-sh, none); }";
  assert.deepEqual(checkText({ file: "s.css", base: flat, current: flat, slots, profile: "shell" }).filter((e) => /card-r/.test(e)), []);
});

// ---------------------------------------------------------------- the shell profile

const shell = (base, current, extra = {}) => checkText({ file: "ui/shell/src/a.css", base, current, slots, profile: "shell", ...extra });

test("shell: a fill falls back to the declaration's own old value, whatever token or literal that is", () => {
  const base = ".r { border-radius: 6px; } .r.sel { background: var(--sb-sel); } .k { border-radius: 8px; box-shadow: 0 1px 2px #0003; background: rgba(0, 0, 0, 0.04); }";
  const now = ".r { border-radius: var(--c-row-r, 6px); } .r.sel { background: var(--c-row-sel-c, var(--sb-sel)); } .k { border-radius: var(--c-card-r, 8px); box-shadow: var(--c-card-sh, 0 1px 2px #0003); background: var(--c-card-c, rgba(0, 0, 0, 0.04)); }";
  assert.deepEqual(shell(base, now), []);
  // the same file is refused as an app stylesheet: the kit slot's own token is the app's fallback
  assert.match(check(base, now).join("\n"), /must be exactly var\(--sel\)/);
});

test("shell: the kit slot's token is not a requirement, but the zero-change proof is as strict as for apps", () => {
  const base = ".r { border-radius: 6px; } .r.sel { background: var(--sb-sel); }";
  const wrong = ".r { border-radius: var(--c-row-r, 6px); } .r.sel { background: var(--c-row-sel-c, var(--sel)); }";
  const errors = shell(base, wrong);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /background: var\(--sel\)/);
  assert.match(errors[0], /"background: var\(--sb-sel\)"/);
});

test("shell: --c-tab-sel-c on a selected layout button is not 'no fallback entry', and neither is any other fill slot", () => {
  const base = ".tb-layouts .ib[data-on] { background: var(--sb-sel); border-radius: 6px; }";
  const now = ".tb-layouts .ib[data-on] { background: var(--c-tab-sel-c, var(--sb-sel)); border-radius: 6px; }";
  assert.deepEqual(shell(base, now), []);
  const tile = ".t { background: var(--c-tilea-c, var(--sb-x)); border-radius: 6px; }";
  assert.doesNotMatch(shell(".t { background: var(--sb-x); border-radius: 6px; }", tile).join("\n"), /FILL_FALLBACKS|no fill fallback/);
});

test("shell: a fill hooked without the radius of its control still fails (the pair table is strict for the shell)", () => {
  const css = ".k { border-radius: 8px; box-shadow: 0 1px 2px #0003; background: var(--c-card-c, var(--sb-card)); }";
  const base = ".k { border-radius: 8px; box-shadow: 0 1px 2px #0003; background: var(--sb-card); }";
  const errors = shell(base, css).join("\n");
  assert.match(errors, /does not hook --c-card-r/);
  assert.match(errors, /does not hook --c-card-sh/);
});

test("shell: an unknown --c- name, a read without a fallback, and a declared --c- variable are refused", () => {
  assert.match(shell(".k { background: var(--sb-x); }", ".k { background: var(--c-nope-c, var(--sb-x)); }").join("\n"), /not a slot/);
  assert.match(shell(".k { background: var(--sb-x); }", ".k { background: var(--c-card-c); }").join("\n"), /no fallback/);
  assert.match(shell(".k { top: 0 }", ".k { --c-card-r: 3px; }").join("\n"), /only the shell sets look variables/);
});

test("shell: a radius keeps the size rules: a clamp on a tall box, a fallback that is one length, no pill on a card", () => {
  assert.match(shell("textarea { border-radius: 7px; }", "textarea { border-radius: var(--c-field-r, 7px); }").join("\n"), /must be clamped/);
  assert.deepEqual(shell("textarea { border-radius: 7px; }", "textarea { border-radius: min(var(--c-field-r, 7px), 16px); }"), []);
  assert.match(shell(".k { border-radius: 50%; }", ".k { border-radius: var(--c-card-r, 50%); }").join("\n"), /not one literal length/);
});

test("shell: a radius token another shell stylesheet declares is a fallback, as an app's sibling stylesheet's is", () => {
  const css = ".k { border-radius: var(--sb-r); }";
  const now = ".k { border-radius: var(--c-card-r, var(--sb-r)); }";
  assert.deepEqual(shell(css, now, { siblings: [":root { --sb-r: var(--r-md); }"] }), []);
  assert.match(shell(css, now).join("\n"), /not one literal length/);
});

test("shell: which stylesheets are shell stylesheets: ui/shell/src, but not the themes and the window frames", () => {
  assert.ok(isShellStylesheet("ui/shell/src/styles.css"));
  assert.ok(isShellStylesheet("ui/shell/src/frame/sidebar/lanes.css"));
  assert.ok(isShellStylesheet("ui/shell/src/pages/settings/settingsUi.css"));
  assert.ok(!isShellStylesheet("ui/shell/src/themes/x/theme.css"));
  assert.ok(!isShellStylesheet("ui/shell/src/frame/frames/dial/dial.css"));
  assert.ok(!isShellStylesheet("apps/notes/src/app.css"));
  assert.ok(!isShellStylesheet("ui/kit/src/controls.css"));
});

const shellRepo = (files) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "look-shell-"));
  const git = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  git("add", ".");
  git("commit", "-q", "-m", "base");
  return dir;
};

test("main: with no file arguments it reads the shell stylesheets as well, and --report gives the shell its own section and totals", () => {
  const dir = shellRepo({
    "apps/x/a.css": ".b { border-radius: 6px; box-shadow: 0 1px 2px #0003; background: var(--pill); }\n",
    "ui/shell/src/s.css": ".r { border-radius: 6px; } .r.sel { background: var(--sb-sel); } .q { border-radius: 4px; }\n",
    "ui/shell/src/themes/t/t.css": ".t { border-radius: 9px; }\n",
    "ui/shell/src/frame/frames/f/f.css": ".f { border-radius: 9px; }\n",
  });
  const r = run(["--structure", "--report"], dir);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /look adoption \(structure only\): 2 stylesheets ok/);
  assert.match(r.out, /^ +1 +1 +1 +0 {2}apps\/x\/a\.css$/m);
  assert.match(r.out, /total: 1 of 1 stylesheets have some/);
  const [apps, shellPart] = r.out.split(/^shell stylesheets/m);
  assert.doesNotMatch(apps, /ui\/shell/);
  assert.match(shellPart, /^ +2 +0 +0 +0 {2}ui\/shell\/src\/s\.css$/m);
  assert.match(shellPart, /total: 1 of 1 stylesheets have some/);
  assert.doesNotMatch(r.out, /themes\/t|frames\/f/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("main: a half-converted shell control fails the default run, and a fill that falls back to the shell's own value passes", () => {
  const base = ".r { border-radius: 6px; } .r.sel { background: var(--sb-sel); }\n";
  const dir = shellRepo({ "ui/shell/src/s.css": base });
  fs.writeFileSync(path.join(dir, "ui/shell/src/s.css"), ".r { border-radius: var(--c-row-r, 6px); } .r.sel { background: var(--c-row-sel-c, var(--sb-sel)); }\n");
  assert.equal(run(["--structure"], dir).code, 0);
  fs.writeFileSync(path.join(dir, "ui/shell/src/s.css"), ".r { border-radius: 6px; } .r.sel { background: var(--c-row-sel-c, var(--sb-sel)); }\n");
  const bad = run(["--structure"], dir);
  assert.equal(bad.code, 1);
  assert.match(bad.out, /ui\/shell\/src\/s\.css: .*--c-row-r/);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------- a new rule that restates the kit, and the unset gate

const kitCss = ".mini-tile { color: var(--ink); background: var(--c-tile-c, var(--raised)); box-shadow: var(--c-tile-sh, var(--pill-shadow)); }";
const leadRule = (bg, ink) => `.lead-tile > .mini-tile { --lead-ink: ${ink}; background: ${bg}; color: var(--lead-ink, var(--ink)); }`;
const GATE = "color-mix(in srgb, var(--c-tilea-c) 0%, var(--accent-text))";
const lead = (bg, ink = GATE, kit = kitCss) => checkText({ file: "l.css", base: null, current: leadRule(bg, ink), slots, kit, profile: "shell" });

test("a rule with no merge-base counterpart passes when its fallback is the kit's own declaration for the element it names", () => {
  assert.deepEqual(lead("var(--c-tilea-c, var(--c-tile-c, var(--raised)))"), []);
});

test("a rule with no merge-base counterpart fails when its fallback is not what the kit draws, or the kit is not given", () => {
  assert.match(lead("var(--c-tilea-c, var(--fill2))").join("\n"), /not in the merge-base version/);
  assert.match(lead("var(--c-tilea-c, var(--c-tile-c, var(--raised)))", GATE, null).join("\n"), /not in the merge-base version/);
});

test("the unset gate passes only when the rule reads it with a fallback", () => {
  assert.deepEqual(lead("var(--c-tilea-c, var(--c-tile-c, var(--raised)))").filter((e) => /lead-ink/.test(e)), []);
  const bare = checkText({ file: "l.css", base: null, current: `.x > .mini-tile { --lead-ink: ${GATE}; color: var(--lead-ink); }`, slots, kit: kitCss, profile: "shell" });
  assert.match(bare.join("\n"), /--c-tilea-c has no fallback/);
  const other = checkText({ file: "l.css", base: null, current: ".x > .mini-tile { --lead-ink: color-mix(in srgb, var(--c-tilea-c) 50%, red); color: var(--lead-ink, var(--ink)); }", slots, kit: kitCss, profile: "shell" });
  assert.match(other.join("\n"), /--c-tilea-c has no fallback/);
});

// ---------------------------------------------------------------- list radii with kit tokens

const listRadius = (value) => checkText({ file: "l.css", base: `.c { border-radius: ${value}; }`, current: `.c { border-radius: var(--c-card-r, ${value}); }`, slots, profile: "shell" });

test("a radius hook may fall back to a list of kit radius tokens, or to its slash form, when it is the declaration's own text", () => {
  assert.deepEqual(listRadius("var(--r-md) var(--r-md) var(--r-lg) var(--r-lg)"), []);
  assert.deepEqual(listRadius("var(--r-md) var(--r-md) var(--r-2xl) var(--r-2xl) / var(--r-md) var(--r-md) var(--r-lg) var(--r-lg)"), []);
  assert.deepEqual(listRadius("8px var(--r-lg)"), []);
});

test("a radius list with another variable, a percentage or five corners is still refused", () => {
  assert.match(listRadius("var(--mine) var(--r-lg)").join("\n"), /fallback/);
  assert.match(listRadius("50% 8px").join("\n"), /fallback/);
  assert.match(listRadius("1px 2px 3px 4px 5px").join("\n"), /fallback/);
});

test("a hooked list radius that is not the merge-base's text fails the zero-change proof", () => {
  const r = checkText({ file: "l.css", base: ".c { border-radius: var(--r-md) var(--r-lg); }", current: ".c { border-radius: var(--c-card-r, var(--r-lg) var(--r-lg)); }", slots, profile: "shell" });
  assert.match(r.join("\n"), /merge-base/);
});

// ---------------------------------------------------------------- a hook followed by an accent rail layer

test("a card shadow hook may be followed by an inset accent rail or ring that stays literal", () => {
  const base = ".c { box-shadow: var(--card-shadow), inset 2px 0 0 var(--agent-line); }";
  assert.deepEqual(check(base, ".c { box-shadow: var(--c-card-sh, var(--card-shadow)), inset 2px 0 0 var(--agent-line); }"), []);
  const ring = ".c { box-shadow: var(--card-shadow), inset 0 0 0 1px var(--agent-line); }";
  assert.deepEqual(check(ring, ".c { box-shadow: var(--c-card-sh, var(--card-shadow)), inset 0 0 0 1px var(--agent-line); }"), []);
});

test("a hook followed by a layer that is not a rail is still refused", () => {
  const base = ".c { box-shadow: var(--card-shadow), 0 4px 8px #000; }";
  assert.match(check(base, ".c { box-shadow: var(--c-card-sh, var(--card-shadow)), 0 4px 8px #000; }").join("\n"), /replaces only part of the value/);
  const blur = ".c { box-shadow: var(--card-shadow), inset 2px 0 4px var(--agent-line); }";
  assert.match(check(blur, ".c { box-shadow: var(--c-card-sh, var(--card-shadow)), inset 2px 0 4px var(--agent-line); }").join("\n"), /replaces only part of the value/);
  const look = ".c { box-shadow: var(--card-shadow), inset 2px 0 0 var(--c-card-c); }";
  assert.match(check(look, ".c { box-shadow: var(--c-card-sh, var(--card-shadow)), inset 2px 0 0 var(--c-card-c); }").join("\n"), /--c-card-c|only part/);
});

test("a rail before the hook, or a rail that changes the no-look value, is refused", () => {
  const base = ".c { box-shadow: inset 2px 0 0 var(--agent-line), var(--card-shadow); }";
  assert.match(check(base, ".c { box-shadow: inset 2px 0 0 var(--agent-line), var(--c-card-sh, var(--card-shadow)); }").join("\n"), /replaces only part of the value/);
  const same = ".c { box-shadow: var(--card-shadow), inset 2px 0 0 var(--agent-line); }";
  assert.match(check(same, ".c { box-shadow: var(--c-card-sh, var(--card-shadow)), inset 3px 0 0 var(--agent-line); }").join("\n"), /box-shadow/);
});

// ---------------------------------------------------------------- a gated additive rule that keeps the element's own state fill

const KIT_GATE = '@media not ((forced-colors: active) or (prefers-contrast: more))';
const LOOK_MARK = ':where(:root[data-look]:not([data-contrast="more"]))';
const TAB_BASE = `.sections button { background: transparent; }
.sections button:hover:not(:disabled) { background: var(--hover); }
.sections button[aria-current] { background: var(--c-thumb-c, var(--raised)); }`;
const gatedCss = (rule, mark = LOOK_MARK, media = KIT_GATE) => `${TAB_BASE}\n${media} { ${mark} ${rule} }`;
const SEL_HOVER = ".sections button[aria-current]:hover:not(:disabled)";

test("gated additive rule: reading the element's own hook with its own fallback inside the kit gate is accepted", () => {
  const base = TAB_BASE;
  assert.deepEqual(check(base, gatedCss(`${SEL_HOVER} { background: var(--c-thumb-c, var(--raised)); }`)), []);
  assert.deepEqual(check(base, gatedCss(`${SEL_HOVER} { background: var(--c-thumb-c, var(--raised)); }`, ':root[data-look]:not([data-contrast="more"])')), []);
  assert.deepEqual(check(base, gatedCss(`${SEL_HOVER} { background: var(--c-thumb-c, var(--raised)); }`, ':root[data-look~="tab-pill"]:not([data-contrast="more"])')), []);
});

test("gated additive rule: a changed fallback, another property or another element still fails", () => {
  const base = TAB_BASE;
  for (const fallback of ["var(--sel)", "#fff", "var(--hover)"]) {
    assert.notDeepEqual(check(base, gatedCss(`${SEL_HOVER} { background: var(--c-thumb-c, ${fallback}); }`)), [], fallback);
  }
  assert.match(check(base, gatedCss(`${SEL_HOVER} { background: var(--c-thumb-c, var(--sel)); }`)).join("\n"), /fallback/);
  assert.notDeepEqual(check(base, gatedCss(`${SEL_HOVER} { box-shadow: var(--c-thumb-sh, 0 0 0 1px var(--hair)); }`)), []);
  assert.notDeepEqual(check(base, gatedCss(`.sections button:hover:not(:disabled) { background: var(--c-thumb-c, var(--raised)); }`)), []);
  assert.notDeepEqual(check(base, gatedCss(`.other[aria-current]:hover { background: var(--c-thumb-c, var(--raised)); }`)), []);
});

test("gated additive rule: only the exact kit gate lifts the forced-colors exclusion", () => {
  const rule = `${SEL_HOVER} { background: var(--c-thumb-c, var(--raised)); }`;
  const base = TAB_BASE;
  // no media gate, or the wrong one, or no mark gate: refused
  assert.match(check(base, `${TAB_BASE}\n${LOOK_MARK} ${rule}`).join("\n"), /not in the merge-base version/);
  assert.match(check(base, gatedCss(rule, LOOK_MARK, "@media (forced-colors: active)")).join("\n"), /forced-colors block/);
  assert.match(check(base, gatedCss(rule, LOOK_MARK, "@media not (prefers-color-scheme: dark) and (forced-colors: active)")).join("\n"), /forced-colors block/);
  assert.match(check(base, gatedCss(rule, LOOK_MARK, "@media not (forced-colors: active)")).join("\n"), /forced-colors block/);
  assert.match(check(base, gatedCss(rule, "")).join("\n"), /forced-colors block/);
  assert.match(check(base, gatedCss(rule, ":root:not([data-contrast=\"more\"])")).join("\n"), /forced-colors block/);
  // one selector of the list without the mark gate makes the whole rule ordinary
  assert.match(check(base, `${TAB_BASE}\n${KIT_GATE} { ${LOOK_MARK} ${SEL_HOVER}, .sections button[aria-current]:hover { background: var(--c-thumb-c, var(--raised)); } }`).join("\n"), /forced-colors block/);
  // nested inside another at-rule
  assert.match(check(base, `${TAB_BASE}\n@media (min-width: 1px) { ${KIT_GATE} { ${LOOK_MARK} ${rule} } }`).join("\n"), /forced-colors block/);
});

test("gated additive rule: a focus selector is still excluded", () => {
  const rule = ".sections button[aria-current]:focus-visible { background: var(--c-thumb-c, var(--raised)); }";
  assert.match(check(TAB_BASE, gatedCss(rule)).join("\n"), /focus rule/);
});

// ---------------------------------------------------------------- a gated hover rule that restates the kit's own hover fill

const KIT_ROW = ".row { background: var(--c-row-c, transparent); }\n.row:hover { background: var(--c-row-hov-c, var(--hover)); }";
const ROW_BASE = ".ag-list .row { background: transparent; }";
const rowHover = (rule, base = ROW_BASE) => checkText({ file: "a.css", base, current: `${base}\n${KIT_GATE} { ${LOOK_MARK} ${rule} }`, slots, kit: KIT_ROW });

test("gated hover rule: restating the kit's own hover fill for the element is accepted", () => {
  assert.deepEqual(rowHover(".ag-list .row:hover { background: var(--c-row-hov-c, var(--hover)); }"), []);
  assert.deepEqual(rowHover(".ag-list .row:hover:not(:disabled) { background: var(--c-row-hov-c, var(--hover)); }"), []);
});

test("gated hover rule: another fallback, another state or another element still fails", () => {
  assert.notDeepEqual(rowHover(".ag-list .row:hover { background: var(--c-row-hov-c, var(--sel)); }"), []);
  assert.notDeepEqual(rowHover(".ag-list .row:active { background: var(--c-row-hov-c, var(--hover)); }"), []);
  assert.notDeepEqual(rowHover(".ag-list .other:hover { background: var(--c-row-hov-c, var(--hover)); }"), []);
  assert.notDeepEqual(rowHover(".ag-list .row:hover { box-shadow: var(--c-row-hov-c, var(--hover)); }"), []);
});

// ---------------------------------------------------------------- the popover and dialog slots (spec 2.1 rows 43 to 46)

const POP_BASE = ".pop { background: var(--pop); border-radius: 8px; box-shadow: var(--pop-shadow); }";
const POP_DONE = ".pop { background: var(--c-pop-c, var(--pop)); border-radius: var(--c-pop-r, 8px); box-shadow: var(--c-pop-sh, var(--pop-shadow)); }";

test("popover: the whole panel hooked on fill, radius and elevation passes, in both modes of the check", () => {
  for (const structure of [false, true]) assert.deepEqual(checkText({ file: "a.css", base: POP_BASE, current: POP_DONE, slots, structure }), []);
});

test("popover: --c-pop-c falls back to the declaration's own overlay surface, and to nothing else", () => {
  for (const token of ["var(--pop)", "var(--raised)", "var(--sheet)", "var(--menu-bg)", "var(--mat-thin)", "var(--mat-regular)"]) {
    const base = `.pop { background: ${token}; }`;
    assert.deepEqual(check(base, `.pop { background: var(--c-pop-c, ${token}); }`), [], token);
  }
  for (const token of ["var(--ink)", "var(--fill2)", "#fff", "transparent"]) {
    const base = `.pop { background: ${token}; }`;
    assert.match(check(base, `.pop { background: var(--c-pop-c, ${token}); }`).join("\n"), /must be exactly var\(--pop\) or var\(--raised\)/, token);
  }
  // rule 4 still holds: the fallback must be the value the rule has today
  assert.match(check(".pop { background: var(--sheet); }", ".pop { background: var(--c-pop-c, var(--raised)); }").join("\n"), /background: var\(--raised\)/);
});

test("popover: --c-pop-c is a fill, --c-pop-r a radius and --c-pop-sh a shadow, and no other property may read them", () => {
  assert.match(check(".pop { border-radius: 8px; }", ".pop { border-radius: var(--c-pop-c, 8px); }").join("\n"), /may not be read by "border-radius"/);
  assert.match(check(".pop { background: var(--pop); }", ".pop { background: var(--c-pop-r, var(--pop)); }").join("\n"), /may not be read by "background"/);
  assert.match(check(".pop { border-radius: 8px; }", ".pop { border-radius: var(--c-pop-sh, 8px); }").join("\n"), /may not be read by "border-radius"/);
  assert.match(check(".d { box-shadow: none; }", ".d { box-shadow: var(--c-dlg-r, none); }").join("\n"), /may not be read by "box-shadow"/);
});

test("popover: a popover that reads the elevation must read the radius; one that reads the radius or the fill alone need not read the elevation", () => {
  const noRadius = ".pop { background: var(--pop); border-radius: 8px; box-shadow: var(--c-pop-sh, var(--pop-shadow)); }";
  for (const structure of [false, true]) {
    const errors = checkText({ file: "a.css", base: POP_BASE, current: noRadius, slots, structure });
    assert.equal(errors.length, 1, errors.join("\n"));
    assert.match(errors[0], /hooks --c-pop-sh but its popover ".pop" does not hook --c-pop-r:/);
    assert.deepEqual(checkText({ file: "a.css", base: POP_BASE, current: ".pop { background: var(--pop); border-radius: var(--c-pop-r, 8px); box-shadow: var(--pop-shadow); }", slots, structure }), []);
    assert.deepEqual(checkText({ file: "a.css", base: POP_BASE, current: ".pop { background: var(--c-pop-c, var(--pop)); border-radius: 8px; box-shadow: var(--pop-shadow); }", slots, structure }), []);
  }
  const pair = PAIRS.find((p) => p.control === "popover");
  assert.deepEqual([pair.reads, pair.needs, pair.strict], [["pop-sh"], ["pop-r"], true]);
});

test("popover: a compound shadow list stays literal, and a hook on part of it fails", () => {
  const base = ".m { box-shadow: var(--mat-rim), var(--pop-shadow); }";
  assert.deepEqual(check(base, base), []);
  assert.match(check(base, ".m { box-shadow: var(--mat-rim), var(--c-pop-sh, var(--pop-shadow)); }").join("\n"), /only part of the value/);
});

test("popover: the radius fallback is one length, one kit radius token, a local token or a list, as for every radius", () => {
  assert.deepEqual(check(".pop { border-radius: var(--r-md); }", ".pop { border-radius: var(--c-pop-r, var(--r-md)); }"), []);
  assert.match(check(".pop { border-radius: 50%; }", ".pop { border-radius: var(--c-pop-r, 50%); }").join("\n"), /is not one literal length/);
  assert.match(check(".pop { border-radius: 8px; }", ".pop { border-radius: var(--c-pop-r, 9px); }").join("\n"), /border-radius: 9px/);
});

test("popover: a small popover may clamp its radius, min(var(--c-pop-r, X), 12px), with exactly that limit and a fallback up to 12px", () => {
  const clamp = (decls) => check(`.pop { ${decls.replace(/min\(var\(--c-pop-r, ([^)]*\)?)\), (\d+)px\)/, "$1")} }`, `.pop { ${decls} }`);
  assert.deepEqual(clamp("border-radius: min(var(--c-pop-r, var(--r-md)), 12px);"), []);
  assert.deepEqual(clamp("border-radius: min(var(--c-pop-r, 12px), 12px);"), []);
  assert.match(clamp("border-radius: min(var(--c-pop-r, var(--r-md)), 16px);").join("\n"), /in a clamp/);
  assert.match(clamp("border-radius: min(var(--c-pop-r, var(--r-md)), 10px);").join("\n"), /in a clamp/);
  assert.match(clamp("border-radius: min(var(--c-pop-r, var(--r-3xl)), 12px);").join("\n"), /in a clamp/);
  assert.match(clamp("border-radius: min(var(--c-dlg-r, 8px), 12px);").join("\n"), /in a clamp/);
  assert.equal(parseClamp("min(var(--c-pop-r, 8px), 12px)")?.limit, 12);
  // the clamp names the popover form in its message
  assert.match(clamp("border-radius: min(var(--c-pop-r, var(--r-md)), 16px);").join("\n"), /min\(var\(--c-pop-r, <up to 12px>\), 12px\)/);
});

test("dialog: --c-dlg-r hooks a radius and nothing else, with a radius fallback", () => {
  assert.deepEqual(check(".dlg { border-radius: var(--r-xl); }", ".dlg { border-radius: var(--c-dlg-r, var(--r-xl)); }"), []);
  assert.deepEqual(check(".dlg { border-radius: 14px; }", ".dlg { border-radius: var(--c-dlg-r, 14px); }"), []);
  assert.match(check(".dlg { border-radius: 14px; }", ".dlg { border-radius: var(--c-dlg-r, 15px); }").join("\n"), /border-radius: 15px/);
  assert.match(check(".dlg { background: var(--sheet); }", ".dlg { background: var(--c-dlg-r, var(--sheet)); }").join("\n"), /may not be read by "background"/);
});

test("dialog and popover: a dialog's shadow is the popover elevation, hooked with the dialog's own radius", () => {
  const base = ".dlg { border-radius: var(--r-xl); box-shadow: var(--pop-shadow); }";
  assert.deepEqual(check(base, ".dlg { border-radius: var(--c-dlg-r, var(--r-xl)); box-shadow: var(--c-pop-sh, var(--pop-shadow)); }"), []);
});

test("popover: the report counts an unhooked overlay fill, radius and shadow like any other, and a hooked one as done", () => {
  assert.deepEqual(reportText(POP_BASE), { radius: 1, shadow: 1, fill: 1, half: 0 });
  assert.deepEqual(reportText(POP_DONE), { radius: 0, shadow: 0, fill: 0, half: 0 });
});
