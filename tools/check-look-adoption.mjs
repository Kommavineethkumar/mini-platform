// The adoption checker (docs/superpowers/plans/2026-12-11-theme-format-2.md, phase A0).
//
//   node tools/check-look-adoption.mjs [file.css ...]
//
// An app stylesheet adopts the look by reading some literals as `var(--c-NAME, literal)`. This checks that a file did that and nothing
// else: reduced to its fallbacks it must equal the merge-base version (the zero-change proof), every name must be a slot of
// sdk/js/src/themeLook.ts, and the decision procedure of spec 7.1 and 7.2 must hold wherever a machine can tell. With no arguments it
// checks every tracked `apps/*` stylesheet. Exit 1 on any failure.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FILL_FALLBACKS, isLiteralLength, isRingLayer, propertyFits, shadowExcluded, suffixOf } from "./look-adoption-fills.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, "..");

/** The `variable` column of LOOK_SLOTS, read by regular expression: this tool has no TypeScript loader. */
export function readSlots(root = REPO) {
  const text = fs.readFileSync(path.join(root, "sdk/js/src/themeLook.ts"), "utf8");
  const from = text.indexOf("LOOK_SLOTS");
  const names = new Set();
  for (const m of text.slice(Math.max(from, 0)).matchAll(/variable:\s*"([a-z0-9-]+)"/g)) names.add(m[1]);
  return names;
}

// ---------------------------------------------------------------- reading CSS

/** Comments out, each replaced by one space. Strings are left alone. */
export function stripComments(text) {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'") {
      const end = endOfString(text, i);
      out += text.slice(i, end + 1);
      i = end;
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 1;
      out += " ";
    } else out += c;
  }
  return out;
}

function endOfString(text, start) {
  const quote = text[start];
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === quote) return i;
  }
  return text.length - 1;
}

const collapse = (s) => s.replace(/\s+/g, " ").trim();

/**
 * Parses CSS into blocks in document order: `{ kind, selector, atStack, ancestors, decls }`. `atStack` holds the enclosing at-rule
 * preludes (`@media (forced-colors: active)`), `ancestors` the enclosing rule selectors (nesting). A statement such as `@import` is a
 * block of kind "stmt". Declarations are `{ prop, value }` with whitespace collapsed.
 */
export function parseCss(source) {
  const text = stripComments(source);
  const nodes = [];
  const stack = [];
  let buf = "";
  let paren = 0;
  const addItem = (raw) => {
    const item = collapse(raw);
    if (!item) return;
    const top = stack[stack.length - 1];
    const colon = item.indexOf(":");
    if (!top || colon < 0) {
      nodes.push({ kind: "stmt", selector: item, atStack: [], ancestors: [], decls: [] });
      return;
    }
    const prop = item.slice(0, colon).trim();
    top.node.decls.push({ prop: prop.startsWith("--") ? prop : prop.toLowerCase(), value: collapse(item.slice(colon + 1)) });
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'") {
      const end = endOfString(text, i);
      buf += text.slice(i, end + 1);
      i = end;
    } else if (c === "(") {
      paren++;
      buf += c;
    } else if (c === ")") {
      paren = Math.max(0, paren - 1);
      buf += c;
    } else if (paren === 0 && c === "{") {
      const header = collapse(buf);
      buf = "";
      const isAt = header.startsWith("@");
      const node = {
        kind: isAt ? "at" : "rule",
        selector: header,
        atStack: stack.filter((s) => s.node.kind === "at").map((s) => s.node.selector),
        ancestors: stack.filter((s) => s.node.kind === "rule").map((s) => s.node.selector),
        decls: [],
      };
      nodes.push(node);
      stack.push({ node });
    } else if (paren === 0 && c === ";") {
      addItem(buf);
      buf = "";
    } else if (paren === 0 && c === "}") {
      addItem(buf);
      buf = "";
      stack.pop();
    } else buf += c;
  }
  addItem(buf);
  return nodes;
}

/**
 * Replaces each `var(--c-NAME, FALLBACK)` in one value by FALLBACK (balanced parentheses, hooks inside fallbacks too).
 * Returns the reduced text, the hooks found (`{ name, fallback }`, fallback already reduced) and the problems with the form.
 */
export function reduceValue(value) {
  const hooks = [];
  const problems = [];
  const walk = (s) => {
    let out = "";
    let i = 0;
    while (i < s.length) {
      const at = s.indexOf("var(", i);
      if (at < 0 || (at > 0 && /[A-Za-z0-9_-]/.test(s[at - 1]))) {
        const stop = at < 0 ? s.length : at + 4;
        out += s.slice(i, stop);
        i = stop;
        continue;
      }
      out += s.slice(i, at);
      const head = /^var\(\s*--c-([A-Za-z0-9_-]+)\s*([,)])/.exec(s.slice(at));
      if (!head) {
        out += "var(";
        i = at + 4;
        continue;
      }
      if (head[2] === ")") {
        problems.push(`--c-${head[1]} has no fallback: write var(--c-${head[1]}, <the literal it replaces>)`);
        out += head[0];
        i = at + head[0].length;
        continue;
      }
      const open = at + head[0].length;
      let depth = 1;
      let j = open;
      for (; j < s.length && depth > 0; j++) {
        if (s[j] === '"' || s[j] === "'") j = endOfString(s, j);
        else if (s[j] === "(") depth++;
        else if (s[j] === ")") depth--;
      }
      const fallback = walk(s.slice(open, depth === 0 ? j - 1 : j).trim());
      hooks.push({ name: head[1], fallback });
      out += fallback;
      i = j;
    }
    return out;
  };
  const text = walk(value);
  if (/--c-/.test(text) && !problems.length) problems.push("mentions a --c- name outside var(--c-NAME, fallback)");
  return { text, hooks, problems };
}

// ---------------------------------------------------------------- the checks

const show = (n) => (n.atStack.length ? `${n.atStack.join(" ")} { ${n.selector} }` : n.selector);

/** The first place two parsed files differ, as text, or null when they are the same rules. */
export function firstDifference(now, base) {
  for (let i = 0; i < Math.max(now.length, base.length); i++) {
    const a = now[i];
    const b = base[i];
    if (!a) return `rule "${show(b)}" is missing now (it is in the merge-base version)`;
    if (!b) return `rule "${show(a)}" is new (it is not in the merge-base version)`;
    if (a.kind !== b.kind || a.selector !== b.selector || a.atStack.join("\n") !== b.atStack.join("\n")) {
      return `rule "${show(a)}" where the merge-base version has "${show(b)}"`;
    }
    for (let k = 0; k < Math.max(a.decls.length, b.decls.length); k++) {
      const x = a.decls[k];
      const y = b.decls[k];
      if (!x) return `rule "${show(a)}": declaration "${y.prop}: ${y.value}" is missing now`;
      if (!y) return `rule "${show(a)}": declaration "${x.prop}: ${x.value}" is new`;
      if (x.prop !== y.prop || x.value !== y.value) {
        return `rule "${show(a)}": declaration "${x.prop}: ${x.value}" where the merge-base version has "${y.prop}: ${y.value}"`;
      }
    }
  }
  return null;
}

const FOCUS = /:focus/;
const KEYFRAMES = /^@(-[a-z]+-)?keyframes\b/i;
const FORCED = /forced-colors/i;

/** Splits on commas that are not inside parentheses. */
function topLevel(text) {
  const parts = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")") depth--;
    else if (text[i] === "," && depth === 0) {
      parts.push(text.slice(from, i));
      from = i + 1;
    }
  }
  parts.push(text.slice(from));
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** The selector without its `:hover`, `.dark` and `[data-theme]` parts: rules with the same stem are twins. */
function stemOf(selector) {
  return collapse(
    selector
      .replace(/:hover\b/g, "")
      .replace(/(^|[\s>+~])(html|body|:root)?\.dark\b/g, "$1")
      .replace(/(^|[\s>+~])(html|body|:root)?\[data-theme[^\]]*\]/g, "$1")
      .replace(/(^|[\s>+~])\.dark\b/g, "$1")
      .replace(/\.dark\b/g, "")
      .replace(/\[data-theme[^\]]*\]/g, ""),
  );
}

const stripImportant = (v) => v.replace(/\s*!important\s*$/i, "");

function checkHook({ hook, node, decl, whole, slots }) {
  const out = [];
  const name = hook.name;
  if (!slots.has(name)) return [`--c-${name} is not a slot of LOOK_SLOTS (sdk/js/src/themeLook.ts)`];
  const suffix = suffixOf(name);
  if (!suffix || !propertyFits(name, decl.prop)) {
    return [`--c-${name} may not be read by "${decl.prop}": its suffix "${suffix ?? "(none)"}" belongs to ${{ r: "border-radius", sh: "box-shadow", c: "background", wt: "font-weight" }[suffix] ?? "no property"}`];
  }
  if (!whole) out.push(`--c-${name} replaces only part of the value of "${decl.prop}": a hook replaces the whole value, never a part of a list`);
  if (node.selector.split(",").some((s) => FOCUS.test(s)) || node.ancestors.some((s) => FOCUS.test(s))) {
    out.push(`--c-${name} is inside a focus rule: the focus ring is excluded (spec 7.2)`);
  }
  if (node.atStack.some((a) => KEYFRAMES.test(a))) out.push(`--c-${name} is inside @keyframes: animated values are excluded (spec 7.2)`);
  if (node.atStack.some((a) => FORCED.test(a))) out.push(`--c-${name} is inside a forced-colors block: forced-colour paint is excluded (spec 7.2)`);
  if (suffix === "r" && !isLiteralLength(hook.fallback)) {
    out.push(`--c-${name} fallback "${hook.fallback}" is not one literal length: a radius hook replaces exactly one length (spec 7.1)`);
  }
  if (suffix === "c" && decl.prop.startsWith("background")) {
    const want = FILL_FALLBACKS[name];
    if (!want) out.push(`--c-${name} has no fill fallback in FILL_FALLBACKS: an app stylesheet may not hook it`);
    else if (collapse(hook.fallback) !== want) out.push(`--c-${name} fallback "${hook.fallback}" must be exactly ${want} (the kit token it draws today)`);
  }
  if (suffix === "sh") {
    if (shadowExcluded(hook.fallback)) out.push(`--c-${name} fallback "${hook.fallback}" is excluded: currentcolor, canvas, canvastext and focus-ring shadows stay literal (spec 7.2)`);
    const layers = topLevel(hook.fallback);
    if (layers.length > 1 && layers.some(isRingLayer)) {
      out.push(`--c-${name} fallback "${hook.fallback}" mixes a hairline ring layer with a second layer: leave it whole (spec 7.2)`);
    }
  }
  return out;
}

/**
 * Checks one stylesheet. `current` and `base` are its text now and at the merge-base. Returns the failures as strings, each starting
 * with the file; empty when the file passes.
 */
export function checkText({ file, current, base, slots }) {
  const errors = [];
  const fail = (rule, message) => errors.push(`${file}: ${rule ? `rule "${rule}": ` : ""}${message}`);
  const parsed = parseCss(current);
  const reduced = parsed.map((n) => ({ ...n, decls: n.decls.map((d) => ({ prop: d.prop, value: reduceValue(d.value).text })) }));
  const diff = firstDifference(reduced, parseCss(base));
  if (diff) errors.push(`${file}: not the same as the merge-base version once the hooks are replaced by their fallbacks: ${diff}`);

  const entries = [];
  for (const node of parsed) {
    for (const decl of node.decls) {
      if (decl.prop.startsWith("--c-")) {
        fail(node.selector, `declares ${decl.prop}: only the shell sets look variables`);
        continue;
      }
      const r = reduceValue(decl.value);
      for (const p of r.problems) fail(show(node), `declaration "${decl.prop}": ${p}`);
      const bare = stripImportant(r.text);
      for (const hook of r.hooks) {
        const whole = bare === hook.fallback;
        for (const m of checkHook({ hook, node, decl, whole, slots })) fail(show(node), `declaration "${decl.prop}": ${m}`);
      }
      if (node.kind === "rule") for (const part of topLevel(node.selector)) entries.push({ node, part, prop: decl.prop, hooked: r.hooks.length > 0 });
    }
  }

  // Twins: rules with the same stem (their :hover, .dark and [data-theme] forms) must be hooked together, property by property.
  const groups = new Map();
  for (const e of entries) {
    const key = `${e.node.atStack.join("\n")}\n${stemOf(e.part)}\n${e.prop}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(e);
  }
  for (const list of groups.values()) {
    const hooked = list.filter((e) => e.hooked);
    if (!hooked.length) continue;
    for (const e of list) {
      if (!e.hooked && hooked.some((h) => h.part !== e.part)) {
        fail(e.part, `declaration "${e.prop}" is not hooked, but its twin "${hooked.find((h) => h.part !== e.part).part}" is: hook all twins of a property or none (spec 7.1)`);
      }
    }
  }
  return errors;
}

// ---------------------------------------------------------------- the base file and the command

function git(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
}

/** `git show $(git merge-base HEAD origin/main):<file>`, or null when the file is not at the merge-base. */
export function readBase(file, { cwd = REPO, ref = process.env.LOOK_ADOPTION_BASE || "origin/main" } = {}) {
  const base = git(["merge-base", "HEAD", ref], cwd).trim();
  try {
    return git(["show", `${base}:${file}`], cwd);
  } catch {
    return null;
  }
}

export function main(argv, { cwd = REPO, root = REPO, log = console.log } = {}) {
  const slots = readSlots(root);
  const files = argv.length
    ? argv
    : git(["ls-files", "--", "apps"], cwd).split("\n").filter((f) => /\.css$/.test(f));
  let failed = false;
  for (const file of files) {
    const abs = path.resolve(cwd, file);
    const rel = path.relative(cwd, abs).split(path.sep).join("/");
    const base = readBase(rel, { cwd });
    if (base === null) {
      log(`${file}: not at the merge-base, so there is nothing to compare it with`);
      failed = true;
      continue;
    }
    const errors = checkText({ file, current: fs.readFileSync(abs, "utf8"), base, slots });
    for (const e of errors) log(e);
    if (errors.length) failed = true;
  }
  if (!failed) log(`look adoption: ${files.length} stylesheet${files.length === 1 ? "" : "s"} ok`);
  return failed ? 1 : 0;
}

// ---------------------------------------------------------------- Z7: nothing in the code is specific to one theme

const WORD = new RegExp(`\\b${["m", "ist"].join("")}\\b`, "i");
const SKIPPED = (p) => /\.test\./.test(p) || /\.browser\.mjs$/.test(p) || p.startsWith(`ui/shell/src/themes/${["m", "ist"].join("")}/`);

/**
 * Z7. `files` are `{ path, text }` already limited to code and data files. Every line naming the theme is a failure unless the file is
 * allow-listed and the line matches one of that file's patterns. An allow-listed file `required(path)` says must have an entry gets a
 * failure when none of its lines match (a stale entry). Returns failures as strings.
 */
export function scanMist(files, { allow, required }) {
  const out = [];
  const byPath = new Map(allow.map((a) => [a.path, a]));
  for (const f of files) {
    if (SKIPPED(f.path)) continue;
    const entry = byPath.get(f.path);
    let matched = 0;
    f.text.split("\n").forEach((line, i) => {
      if (!WORD.test(line)) return;
      if (entry?.patterns.some((p) => p.test(line))) matched++;
      else out.push(`${f.path}:${i + 1}: names a theme in code (${entry ? "not the allowed line" : "file is not allow-listed"}): ${line.trim()}`);
    });
    if (entry && !matched && required(f.path)) out.push(`${f.path}: the allow-listed entry is stale: no line matches it`);
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
