#!/usr/bin/env node
// Finds what only a mouse can press: an element with `onClick` (or `onDblClick`) that is no control and says nothing to the keyboard.
//
//   node tools/keyboard-reach.mjs            what is found, one per line, and exit 1 when there is anything
//
// It counts when a plain element (div, span, li, td, p, img, svg, ...) has a click handler and none of: a `role`, a `tabIndex`, a key
// handler, `aria-hidden`, or props spread into it. A click on such an element cannot be made with keys and is not spoken as a control.
//
// Not counted: a handler that only stops the click from going on; a <label>, <summary>, <dialog>, <form>; tests.
//
// When the same thing can be done with keys nearby (a wide row around its own button, a list whose box moves an active row), say where
// on the element's first line or in the three lines above it, in Biome's own comment or in a plain one:
//
//   {/* biome-ignore lint/a11y/useKeyWithClickEvents: the button in the row does the same */}
//   {/* keys-ok: the button in the row does the same */}
//
// The words after the colon are required. A scrim (an empty element with "scrim" in its class) needs none: Escape closes what it is under.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ts = createRequire(import.meta.url)("typescript");

const PLAIN = new Set("div span li ul ol p section article header footer main aside nav h1 h2 h3 h4 h5 h6 td th tr tbody table img svg g path rect circle figure figcaption pre code em strong b i small time mark dd dt dl".split(" "));
const SKIP = /^(node_modules|dist|target|build|coverage|vendor|test|tests|__tests__|fixtures|lab|mock|e2e)$|^\./;
const REASON = /(?:keys-ok|biome-ignore[^:]*lint\/a11y\/(?:useKeyWithClickEvents|noStaticElementInteractions)[^:]*):\s*[^\s*]/;
/** How many a file may have, and how the same is done with keys. Looked at by hand; a new one belongs in a comment beside the element. */
const LOOKED_AT = {
  "apps/agent/src/ui/Composer.tsx": [1, "the empty ground behind a menu, which Escape closes"],
  "apps/dashboard/src/ui/builtins.tsx": [2, "J, K and the arrow keys choose the row"],
  "apps/moldable/src/ui/ChartViews.tsx": [3, "the chart's table has the same values"],
  "apps/teamboard/src/TableView.tsx": [1, "the title in the row is the button"],
  "apps/terminal/src/App.tsx": [1, "a press on the empty screen; the terminal itself takes focus"],
  "ui/shell/src/frame/Glide.tsx": [1, "the arrow keys and Enter choose the card"],
};
/** Handlers that do nothing but keep a click to themselves. */
const ONLY_STOPS = /^\(?\w*(?::\s*[\w.<>]+)?\)?\s*=>\s*(?:\{\s*)?(?:\w+\.(?:stopPropagation|preventDefault|stopImmediatePropagation)\(\);?\s*)+\}?$/;

const PLAIN_TAG_RE = new RegExp(`<(${[...PLAIN].join("|")})(?=[\\s/>])`, "g");
const SAFE_ATTRS = new Set(["role", "tabIndex", "tabindex", "aria-hidden", "onKeyDown", "onKeyDownCapture", "onKeyUp"]);

function isAttrChar(ch) {
  return (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) || (ch >= 48 && ch <= 57) || ch === 45 || ch === 95;
}

/**
 * Sound fast pre-check: returns true if any plain opening tag might have a mouse-only `onClick`/`onDblClick`.
 * Parses only top-level JSX attribute names (outside `{...}` expressions and quoted strings) and falls back
 * to `true` (full TS AST parse) on any complex/unclosed syntax so false negatives are impossible.
 */
function hasPlainClickCandidate(source) {
  if (!/on(?:Dbl)?Click/.test(source)) return false;
  PLAIN_TAG_RE.lastIndex = 0;
  let m = PLAIN_TAG_RE.exec(source);
  while (m !== null) {
    let i = m.index + m[0].length;
    const len = source.length;
    let brace = 0;
    let quote = 0; // 34=" 39=' 96=`
    let hasClick = false;
    let hasSafe = false;
    let afterEq = false;
    while (i < len) {
      const ch = source.charCodeAt(i);
      if (quote) {
        if (ch === 92) { i += 2; continue; }
        if (ch === quote) { quote = 0; if (brace === 0) afterEq = false; }
        else if (quote === 96 && ch === 36 && source.charCodeAt(i + 1) === 123) return true;
        i++;
        continue;
      }
      if (ch === 34 || ch === 39 || ch === 96) { quote = ch; i++; continue; }
      if (ch === 47) {
        const next = source.charCodeAt(i + 1);
        if (next === 47) { const nl = source.indexOf("\n", i + 2); i = nl < 0 ? len : nl + 1; continue; }
        if (next === 42) { const end = source.indexOf("*/", i + 2); i = end < 0 ? len : end + 2; continue; }
      }
      if (ch === 123) { // {
        if (brace === 0 && !afterEq) {
          // Check for JSX spread `{...props}`
          let j = i + 1;
          while (j < len && (source.charCodeAt(j) <= 32)) j++;
          if (source.charCodeAt(j) === 46 && source.charCodeAt(j + 1) === 46 && source.charCodeAt(j + 2) === 46) {
            hasSafe = true;
          }
        }
        brace++;
        i++;
        continue;
      }
      if (ch === 125) { // }
        if (brace > 0) {
          brace--;
          if (brace === 0) afterEq = false;
        }
        i++;
        continue;
      }
      if (brace === 0) {
        if (ch === 62) { // >
          if (hasClick && !hasSafe) return true;
          break;
        }
        if (ch === 61) { // =
          afterEq = true;
          i++;
          continue;
        }
        if (!afterEq && isAttrChar(ch)) {
          const aStart = i;
          while (i < len && isAttrChar(source.charCodeAt(i))) i++;
          const name = source.slice(aStart, i);
          if (name === "onClick" || name === "onDblClick") hasClick = true;
          else if (SAFE_ATTRS.has(name)) hasSafe = true;
          continue;
        }
      }
      i++;
    }
    if (i >= len) return true; // unclosed tag — let TS parser decide
    m = PLAIN_TAG_RE.exec(source);
  }
  return false;
}

export function mouseOnly(source, file = "x.tsx") {
  if (!hasPlainClickCandidate(source)) return [];
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
  const lines = source.split("\n");
  const found = [];
  const visit = (node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && ts.isIdentifier(node.tagName) && PLAIN.has(node.tagName.text)) {
      const props = new Map();
      let spread = false;
      for (const a of node.attributes.properties) {
        if (ts.isJsxSpreadAttribute(a)) spread = true;
        else props.set(a.name.getText(sf), a.initializer);
      }
      const press = props.get("onClick") ?? props.get("onDblClick");
      const says = spread || ["role", "tabIndex", "tabindex", "aria-hidden", "onKeyDown", "onKeyDownCapture", "onKeyUp"].some((k) => props.has(k));
      if (press && !says && ts.isJsxExpression(press) && press.expression && !ONLY_STOPS.test(press.expression.getText(sf).trim())) {
        const at = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
        const scrim = ts.isJsxSelfClosingElement(node) && /scrim/.test(props.get("class")?.getText(sf) ?? "");
        if (!scrim && !lines.slice(Math.max(0, at - 3), at + 1).some((l) => REASON.test(l))) found.push({ line: at + 1, tag: node.tagName.text });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

export function filesIn(root = ROOT) {
  const out = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (SKIP.test(e.name)) continue;
      const at = path.join(dir, e.name);
      if (e.isDirectory()) walk(at);
      else if (e.name.endsWith(".tsx") && !/\.(test|spec|browser|e2e|stories)\./.test(e.name)) out.push(at);
    }
  };
  for (const top of ["apps", "ui"]) {
    for (const e of readdirSync(path.join(root, top), { withFileTypes: true })) {
      if (!e.isDirectory() || SKIP.test(e.name)) continue;
      try { walk(path.join(root, top, e.name, "src")); } catch (err) { if (err.code !== "ENOENT") throw err; }
    }
  }
  return out;
}

export function check(root = ROOT) {
  return filesIn(root).flatMap((f) => {
    const file = path.relative(root, f).split(path.sep).join("/"), found = mouseOnly(readFileSync(f, "utf8"), f);
    return found.length > (LOOKED_AT[file]?.[0] ?? 0) ? found.map((x) => ({ file, ...x })) : [];
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const found = check();
  for (const x of found) console.log(`${x.file}:${x.line}  <${x.tag}> can be pressed with a mouse only`);
  if (found.length) {
    console.log(`\n${found.length} found. Make it a <button>, or give it a role, a tabIndex and its keys. When the same can be done with keys nearby, say where in a comment above it: keys-ok: <where>.`);
    process.exit(1);
  }
}
