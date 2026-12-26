#!/usr/bin/env node
// Builds the mini app developer documentation (developer/*.md) into a static site (developer/dist/).
//
//   node tools/build-dev-docs.mjs [build]     check the pages are in sync, then write developer/dist/
//   node tools/build-dev-docs.mjs sync        rewrite the generated parts of the pages in place (see below)
//   node tools/build-dev-docs.mjs check       fail if a generated part is stale, a link is broken, or a page is missing
//   node tools/build-dev-docs.mjs serve       build, then serve developer/dist on http://127.0.0.1:7430 (--port N)
//   (developer/actions-list.md and developer/app-actions/ are written whole by tools/build-actions-list.mjs. The site always has them
//   as the manifests are now. The copies in git may be behind: a branch leaves them alone, docs/dev/MERGING.md)
//   options: --out DIR (default developer/dist)   --no-check (build even when generated parts are stale)
//            --dir DIR (pages and order.txt; default developer/, used by tools/build-dev-docs.test.mjs)
//
// The sidebar comes from developer/order.txt: a line `# Section` starts a group, any other line is a page file. A line that ends
// in `/` is a folder of pages (app-actions/): each is a page of the site and in its search, reached from the page that lists
// them instead of from the sidebar.
// The site has no runtime dependencies: a small Markdown renderer, a small syntax highlighter and the light/dark tokens
// read from ui/kit/src/tokens.css, so it looks like Mini.
//
// Two kinds of generated parts live inside the Markdown, so the pages are readable on GitHub and cannot go stale:
//   1. A fenced block whose info string has file=PATH (relative to developer/) holds that file's text, for example
//        ```ts file=examples/water/src/worker.ts
//      `sync` rewrites the block from the file (optionally lines=10-30, region=NAME for a part marked in the file, or
//      entry=actions:ID for one entry of a manifest's list). The examples are built and run against the real
//      binary by developer/examples/verify.mjs, so what the pages show is what was verified.
//   2. <!-- sdk:begin NAME --> ... <!-- sdk:end --> holds an API table generated from sdk/js/src and sdk/types
//      (NAME is mini, mini.kv, type:Manifest, ...; the list is `SDK_TARGETS` below). It uses the repo's `typescript`
//      package (a root devDependency) and only when generating: building the site itself needs only Node.
//      Members without a doc comment take their text from developer/sdk-notes.json; `check` lists the ones that have neither.
import { createRequire } from "node:module";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { basename, dirname, extname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { pages as actionPages } from "./build-actions-list.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const cmd = ["build", "sync", "check", "serve"].includes(args[0] ?? "") ? args[0] : "build";
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const devDir = resolve(opt("dir", join(root, "developer")));
/** The pages of what Mini's apps offer are of this repo's apps, so another folder of pages (a test's) has none. */
const ownPages = devDir === join(root, "developer");
const outDir = resolve(opt("out", join(devDir, "dist")));

// ================================================================ pages

export function readOrder() {
  const lines = readFileSync(join(devDir, "order.txt"), "utf8").split("\n").map((l) => l.trim()).filter(Boolean);
  const groups = [];
  for (const l of lines) {
    if (l.startsWith("# ")) groups.push({ title: l.slice(2).trim(), pages: [] });
    else {
      if (!groups.length) groups.push({ title: "", pages: [] });
      const inside = l.endsWith("/") && existsSync(join(devDir, l)) ? readdirSync(join(devDir, l)).filter((f) => f.endsWith(".md")).sort().map((f) => ({ file: l + f, quiet: true })) : [{ file: l }];
      groups.at(-1).pages.push(...inside);
    }
  }
  return groups;
}

const slugOf = (file) => file.replace(/\.md$/, "").replace(/\//g, "-");
const titleOfMd = (md) => /^#\s+(.+)$/m.exec(md)?.[1].trim() ?? "Untitled";

// ================================================================ generated parts

const SYNC_FILE = /^(```[^\n`]*?\bfile=(\S+)[^\n`]*)\n(?:```[ \t]*$|[\s\S]*?\n```[ \t]*$)/gm;
const SYNC_SDK = /<!-- sdk:begin ([^\s>]+) -->\n(?:<!-- sdk:end -->|[\s\S]*?\n<!-- sdk:end -->)/g;

function fileBlock(info, file) {
  const path = resolve(devDir, file);
  if (!existsSync(path)) throw new Error(`file=${file}: no such file`);
  let text = readFileSync(path, "utf8").replace(/\s+$/, "");
  const m = /\blines=(\d+)-(\d+)/.exec(info);
  if (m) text = text.split("\n").slice(Number(m[1]) - 1, Number(m[2])).join("\n");
  const e = /\bentry=([\w-]+)(?::([\w.-]+))?/.exec(info);
  if (e) {
    const list = JSON.parse(text)[e[1]];
    const found = e[2] ? list?.find?.((x) => x.id === e[2]) : list;
    if (!found) throw new Error(`file=${file}: no entry ${e[2] ? `${e[1]}:${e[2]}` : e[1]}`);
    text = JSON.stringify(found, null, 2);
  }
  const r = /\bregion=([\w-]+)/.exec(info);
  if (r) {
    const lines = text.split("\n");
    const a = lines.findIndex((l) => new RegExp(`^\\s*//\\s*region ${r[1]}\\s*$`).test(l));
    const b = lines.findIndex((l, i) => i > a && /^\s*\/\/\s*endregion\s*$/.test(l));
    if (a < 0 || b < 0) throw new Error(`file=${file}: no region ${r[1]} (mark it with "// region ${r[1]}" and "// endregion")`);
    const body = lines.slice(a + 1, b);
    const indent = Math.min(...body.filter((l) => l.trim()).map((l) => l.match(/^\s*/)[0].length));
    text = body.map((l) => l.slice(indent)).join("\n");
  }
  return text;
}

/** Returns the page with its generated parts refreshed, and the problems found. */
function syncMarkdown(md, sdk, where) {
  const problems = [];
  md = md.replace(SYNC_FILE, (all, info, file) => {
    try { return `${info}\n${fileBlock(info, file)}\n\`\`\``; } catch (e) { problems.push(`${where}: ${e.message}`); return all; }
  });
  md = md.replace(SYNC_SDK, (all, name) => {
    if (!sdk) return all;
    try { return `<!-- sdk:begin ${name} -->\n${sdk.render(name)}\n<!-- sdk:end -->`; } catch (e) { problems.push(`${where}: sdk:${name}: ${e.message}`); return all; }
  });
  return { md, problems };
}

// ================================================================ SDK reference (TypeScript compiler API, generation only)

const SDK_TARGETS = {
  // the singleton and its sub-APIs: members of the value `mini`
  "mini": { value: "mini", skip: ["kv", "fs", "net", "model", "condense", "vault", "portal", "activity", "pty", "webview", "ui", "island", "sidebar", "actions", "intents", "status", "widgets"] },
  "mini.actions": { value: "mini", path: ["actions"] },
  "mini.kv": { value: "mini", path: ["kv"] },
  "mini.fs": { value: "mini", path: ["fs"] },
  "mini.net": { value: "mini", path: ["net"] },
  "mini.model": { value: "mini", path: ["model"] },
  "mini.condense": { value: "mini", path: ["condense"] },
  "mini.vault": { value: "mini", path: ["vault"] },
  "mini.portal": { value: "mini", path: ["portal"] },
  "mini.activity": { value: "mini", path: ["activity"] },
  "mini.pty": { value: "mini", path: ["pty"] },
  "mini.webview": { value: "mini", path: ["webview"] },
  "mini.ui": { value: "mini", path: ["ui"] },
  "mini.island": { value: "mini", path: ["island"] },
  "mini.sidebar": { value: "mini", path: ["sidebar"] },
  // interfaces and aliases
  "type:WorkerCtx": { type: "WorkerCtx" },
  "type:MiniEventMap": { type: "MiniEventMap" },
  "type:ReadyOptions": { type: "ReadyOptions" },
  "type:InitInfo": { type: "InitInfo" },
  "type:InvokeOptions": { type: "InvokeOptions" },
  "type:InvokeOrWaitOptions": { type: "InvokeOrWaitOptions" },
  "type:OpenViewOptions": { type: "OpenViewOptions" },
  "type:ContextMenuItem": { type: "ContextMenuItem" },
  "type:SidebarEntry": { type: "SidebarEntry" },
  "type:PtySpawnOptions": { type: "PtySpawnOptions" },
  "type:WebviewCreateOptions": { type: "WebviewCreateOptions" },
  "type:ModelRequest": { type: "ModelRequest" },
  "type:CondenseRequest": { type: "CondenseRequest" },
  "type:IslandModeEvent": { type: "IslandModeEvent" },
  "type:Manifest": { type: "Manifest" },
  "type:ViewDef": { type: "ViewDef" },
  "type:ActionDef": { type: "ActionDef" },
  "type:CapabilityRequest": { type: "CapabilityRequest" },
  "type:SettingDef": { type: "SettingDef" },
  "type:OrgSettingDef": { type: "OrgSettingDef" },
  "type:Context": { type: "Context" },
  "type:Actor": { type: "Actor", union: true },
  "type:InvokeResponse": { type: "InvokeResponse", union: true },
  "type:ErrorCode": { type: "ErrorCode", union: true },
  "type:Slot": { type: "Slot", union: true },
  "type:SideEffect": { type: "SideEffect", union: true },
  "type:CapabilityId": { type: "CapabilityId", union: true },
  "type:MiniEvent": { type: "MiniEvent" },
  "type:WidgetDef": { type: "WidgetDef" },
  "type:SurfaceDef": { type: "SurfaceDef" },
  "type:WidgetData": { type: "WidgetData" },
  "type:WidgetItem": { type: "WidgetItem" },
  "type:WidgetInfo": { type: "WidgetInfo" },
  "type:IntentDef": { type: "IntentDef" },
  "type:IntentResult": { type: "IntentResult" },
  "type:StandardIntent": { type: "StandardIntent", union: true },
  "type:StatusItem": { type: "StatusItem" },
  "mini.intents": { value: "mini", path: ["intents"] },
  "mini.status": { value: "mini", path: ["status"] },
  "mini.widgets": { value: "mini", path: ["widgets"] },
};

const esc = (s) => String(s).replace(/\|/g, "\\|").replace(/\n+/g, " ");
const code = (s) => "`" + String(s).replace(/`/g, "'").replace(/\n/g, " ") + "`";

function loadSdk() {
  let ts;
  try { ts = createRequire(join(root, "package.json"))("typescript"); } catch { return null; }
  const notes = existsSync(join(devDir, "sdk-notes.json")) ? JSON.parse(readFileSync(join(devDir, "sdk-notes.json"), "utf8")) : {};
  const sdkDir = join(root, "sdk/js");
  const cfgPath = join(sdkDir, "tsconfig.json");
  const cfg = ts.readConfigFile(cfgPath, ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(cfg.config, ts.sys, sdkDir);
  const files = [join(sdkDir, "src/index.ts"), join(sdkDir, "src/worker.ts"), join(root, "sdk/types/index.ts")];
  const program = ts.createProgram(files, { ...parsed.options, noEmit: true });
  const checker = program.getTypeChecker();
  const missingDocs = new Set();
  const FLAGS = ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope | ts.TypeFormatFlags.WriteArrowStyleSignature;

  const exportsOf = (file) => { const sf = program.getSourceFile(file); const sym = sf && checker.getSymbolAtLocation(sf); return sym ? checker.getExportsOfModule(sym) : []; };
  const all = new Map();
  for (const f of files) for (const s of exportsOf(f)) if (!all.has(s.getName())) all.set(s.getName(), s);

  const docOf = (sym) => ts.displayPartsToString(sym.getDocumentationComment(checker)).replace(/\s+/g, " ").trim();
  const tstr = (t, at) => checker.typeToString(t, at, FLAGS);
  const normalize = (s) => s.replace(/import\("[^"]+"\)\./g, "");

  function memberRows(type, prefix, at, skip = []) {
    const rows = [];
    for (const p of checker.getPropertiesOfType(type)) {
      const name = p.getName();
      if (skip.includes(name) || name.startsWith("_")) continue;
      const decl = p.valueDeclaration ?? p.declarations?.[0];
      const pt = checker.getTypeOfSymbolAtLocation(p, decl ?? at);
      const sigs = pt.getCallSignatures();
      const doc = docOf(p) || (decl && sigs.length ? ts.displayPartsToString(sigs[0].getDocumentationComment(checker)).replace(/\s+/g, " ").trim() : "") || notes[`${prefix}.${name}`] || "";
      if (!doc) missingDocs.add(`${prefix}.${name}`);
      const optional = !!(p.flags & ts.SymbolFlags.Optional);
      if (sigs.length) {
        for (const [i, sg] of sigs.entries()) {
          const sig = normalize(checker.signatureToString(sg, at, ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope, ts.SignatureKind.Call));
          rows.push([code(notes[`${prefix}.${name}#sig`] ?? `${prefix}.${name}${sig}`), i === 0 ? doc : "(overload)"]);
        }
      } else {
        rows.push([code(`${prefix}.${name}${optional ? "?" : ""}: ${normalize(tstr(pt, at))}`), doc]);
      }
    }
    return rows;
  }

  function rowsTable(rows, headers = ["Member", "What it does"]) {
    if (!rows.length) return "_Nothing to list._";
    return [`| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.map(esc).join(" | ")} |`)].join("\n");
  }

  function fieldRows(type, prefix, at) {
    const rows = [];
    for (const p of checker.getPropertiesOfType(type)) {
      const decl = p.valueDeclaration ?? p.declarations?.[0];
      const pt = checker.getTypeOfSymbolAtLocation(p, decl ?? at);
      const doc = docOf(p) || notes[`${prefix}.${p.getName()}`] || "";
      if (!doc) missingDocs.add(`${prefix}.${p.getName()}`);
      const optional = !!(p.flags & ts.SymbolFlags.Optional);
      rows.push([code(p.getName() + (optional ? "?" : "")), code(normalize(tstr(pt, at)).replace(/ \| undefined$/, "")), doc]);
    }
    return rowsTable(rows, ["Field", "Type", "Notes"]);
  }

  function render(name) {
    const t = SDK_TARGETS[name];
    if (!t) throw new Error(`unknown target (known: ${Object.keys(SDK_TARGETS).join(", ")})`);
    if (t.value) {
      const sf = program.getSourceFile(join(sdkDir, "src/index.ts"));
      const sym = all.get(t.value);
      if (!sym) throw new Error(`no export ${t.value}`);
      let type = checker.getTypeOfSymbolAtLocation(sym, sf);
      for (const seg of t.path ?? []) {
        const p = checker.getPropertyOfType(type, seg);
        if (!p) throw new Error(`no member ${seg}`);
        type = checker.getTypeOfSymbolAtLocation(p, p.valueDeclaration ?? sf);
      }
      return rowsTable(memberRows(type, name, sf, t.skip ?? []));
    }
    const sym = all.get(t.type);
    if (!sym) throw new Error(`no exported type ${t.type}`);
    const decl = sym.declarations?.[0];
    const type = checker.getDeclaredTypeOfSymbol(sym);
    if (t.union) {
      const ut = type;
      if (ut.isUnion()) {
        const parts = ut.types.map((x) => normalize(tstr(x, decl)));
        const objectLike = ut.types.every((x) => x.getProperties().length > 0 && !x.isStringLiteral());
        if (objectLike) return rowsTable(ut.types.map((x) => [code(normalize(tstr(x, decl)))]), ["Variants"]);
        return parts.map((p) => code(p)).join(" · ");
      }
      return code(normalize(tstr(type, decl)));
    }
    return fieldRows(type, `type.${t.type}`, decl);
  }
  return { render, missingDocs };
}

// ================================================================ Markdown

const escHtml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const slugify = (s) => s.toLowerCase().replace(/<[^>]+>/g, "").replace(/`/g, "").replace(/[^a-z0-9\s-]/g, "").trim().replace(/\s+/g, "-");

/** The site is flat: from a page in a folder, `../a.md` is a page beside the folder, `b.md` one in it, and `c/d.md` one in another. */
function pageOf(href, at) {
  const m = /^([\w./-]+)\.md(#.*)?$/.exec(href);
  const file = m && posix.join(posix.dirname(at), m[1]);
  // One folder down at most: any deeper path is a file of the repo, not a page.
  return file && !file.startsWith("..") && (at.includes("/") || !m[1].replace(/^\.\//, "").includes("/") || existsSync(join(devDir, `${file}.md`))) ? `${slugOf(file)}.html${m[2] ?? ""}` : null;
}

let rendering = "x.md";
function inline(src, known) {
  const codes = [];
  let s = src.replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (_m, _t, c) => { codes.push(`<code>${escHtml(c.trim())}</code>`); return `\u0000${codes.length - 1}\u0000`; });
  s = escHtml(s);
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, alt, url) => `<img alt="${alt}" src="${url}">`);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, text, url) => {
    let href = url.replace(/&amp;/g, "&");
    // Only a file in developer/ is a page of the site. A path into the repo (../crates/x/NOTES.md) stays a file link,
    // checked for existence below, instead of becoming NOTES.html, a page that was never built.
    const page = pageOf(href, rendering);
    if (page) href = page;
    else if (/^\.\.?\//.test(href) || (!/^(https?:|#|mailto:)/.test(href) && !/\.html/.test(href))) known?.add(href);
    const ext = /^https?:/.test(href) ? ' rel="noopener"' : "";
    return `<a href="${escHtml(href)}"${ext}>${text}</a>`;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[\s(])\*([^*\s][^*]*)\*(?=[\s).,;:!?]|$)/g, "$1<em>$2</em>");
  s = s.replace(/(^|[\s(])_([^_\s][^_]*)_(?=[\s).,;:!?]|$)/g, "$1<em>$2</em>");
  return s.replace(/\u0000(\d+)\u0000/g, (_m, i) => codes[Number(i)]);
}

const KEYWORDS = new Set("as async await break case catch class const continue default delete do else enum export extends finally for from function if implements import in instanceof interface let new of return static switch throw try type typeof var void while yield readonly declare namespace keyof satisfies".split(" "));
const LITERALS = new Set(["true", "false", "null", "undefined", "this", "NaN", "Infinity"]);

export function highlight(codeText, lang) {
  lang = (lang || "").toLowerCase();
  const E = escHtml;
  const wrap = (cls, t) => `<span class="tok-${cls}">${E(t)}</span>`;
  const run = (re, pick) => {
    let out = "", i = 0, m;
    re.lastIndex = 0;
    while ((m = re.exec(codeText))) {
      if (m.index > i) out += E(codeText.slice(i, m.index));
      out += pick(m);
      i = m.index + m[0].length;
      if (m[0].length === 0) re.lastIndex++;
    }
    return out + E(codeText.slice(i));
  };
  if (["ts", "tsx", "js", "jsx", "mjs", "typescript", "javascript"].includes(lang)) {
    const re = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\[\s\S])*`)|(\b\d[\d_]*(?:\.\d+)?\b)|([A-Za-z_$][\w$]*)(\s*\()?/g;
    return run(re, (m) => {
      if (m[1]) return wrap("c", m[1]);
      if (m[2]) return wrap("s", m[2]);
      if (m[3]) return wrap("n", m[3]);
      const id = m[4];
      if (KEYWORDS.has(id)) return wrap("k", id) + E(m[5] ?? "");
      if (LITERALS.has(id)) return wrap("n", id) + E(m[5] ?? "");
      if (m[5]) return wrap("f", id) + E(m[5]);
      if (/^[A-Z]/.test(id)) return wrap("t", id);
      return E(id);
    });
  }
  if (["json", "jsonc"].includes(lang)) {
    const re = /(\/\/[^\n]*)|("(?:[^"\\\n]|\\.)*")(\s*:)?|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|\b(true|false|null)\b/g;
    return run(re, (m) => (m[1] ? wrap("c", m[1]) : m[2] ? (m[3] ? wrap("p", m[2]) + E(m[3]) : wrap("s", m[2])) : m[4] ? wrap("n", m[4]) : wrap("k", m[5])));
  }
  if (["sh", "bash", "shell", "zsh", "console", "powershell", "ps1"].includes(lang)) {
    const re = /(^|\s)(#[^\n]*)|("(?:[^"\\]|\\.)*"|'[^']*')|(\$\{?[A-Za-z_][\w]*\}?)|(\s)(--?[A-Za-z][\w-]*)/gm;
    return run(re, (m) => (m[2] ? E(m[1]) + wrap("c", m[2]) : m[3] ? wrap("s", m[3]) : m[4] ? wrap("n", m[4]) : E(m[5]) + wrap("k", m[6])));
  }
  if (["html", "xml", "svg"].includes(lang)) {
    const re = /(<!--[\s\S]*?-->)|(<\/?[A-Za-z][\w:-]*)|("[^"]*"|'[^']*')|(\s[\w:-]+)(?==)/g;
    return run(re, (m) => (m[1] ? wrap("c", m[1]) : m[2] ? wrap("k", m[2]) : m[3] ? wrap("s", m[3]) : wrap("p", m[4])));
  }
  if (["css"].includes(lang)) {
    const re = /(\/\*[\s\S]*?\*\/)|("[^"]*"|'[^']*')|(--[\w-]+)|(#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?(?:px|ms|s|em|rem|%)?\b)/g;
    return run(re, (m) => (m[1] ? wrap("c", m[1]) : m[2] ? wrap("s", m[2]) : m[3] ? wrap("p", m[3]) : wrap("n", m[4])));
  }
  if (["rust", "rs", "toml", "yaml", "yml", "python", "py"].includes(lang)) {
    const re = /(\/\/[^\n]*|#[^\n]*)|("(?:[^"\\\n]|\\.)*")|(\b\d+(?:\.\d+)?\b)|\b(fn|let|mut|pub|use|struct|enum|impl|match|if|else|for|while|return|def|import|from|class|true|false|None)\b/g;
    return run(re, (m) => (m[1] ? wrap("c", m[1]) : m[2] ? wrap("s", m[2]) : m[3] ? wrap("n", m[3]) : wrap("k", m[4])));
  }
  return E(codeText);
}

/** Markdown to { html, headings, text }. Supports headings, paragraphs, lists (nested), tables, quotes/callouts, code, rules. */
export function renderMarkdown(md, known, at = "x.md") {
  rendering = at;
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const headings = [];
  const used = new Map();
  let text = "";
  const uniq = (base) => { const n = used.get(base) ?? 0; used.set(base, n + 1); return n ? `${base}-${n}` : base; };

  function blocks(ls) {
    let out = "";
    let i = 0;
    const isBlockStart = (l) => /^(#{1,4}\s|```|>|\s*([-*]|\d+\.)\s|\||---+\s*$|<!--)/.test(l);
    while (i < ls.length) {
      const line = ls[i];
      if (!line.trim()) { i++; continue; }
      let m;
      if ((m = /^```(\S*)(.*)$/.exec(line))) {
        const buf = [];
        i++;
        while (i < ls.length && !/^```\s*$/.test(ls[i])) buf.push(ls[i++]);
        i++;
        const lang = m[1];
        const body = buf.join("\n");
        const file = /\bfile=(\S+)/.exec(m[2])?.[1];
        const label = file ? `<div class="codelabel">${escHtml(file.replace(/^examples\//, ""))}</div>` : "";
        out += `<div class="codeblock">${label}<pre><code class="lang-${escHtml(lang)}">${highlight(body, lang)}</code></pre><button class="copy" type="button" aria-label="Copy code">Copy</button></div>\n`;
        text += " " + body;
        continue;
      }
      if ((m = /^(#{1,4})\s+(.*)$/.exec(line))) {
        const level = m[1].length;
        const raw = m[2].trim();
        const id = uniq(slugify(raw));
        if (level >= 2 && level <= 3) headings.push({ level, id, text: raw.replace(/`/g, "") });
        out += `<h${level} id="${id}">${inline(raw, known)}${level > 1 ? `<a class="anchor" href="#${id}" aria-label="Link to this section">#</a>` : ""}</h${level}>\n`;
        text += " " + raw;
        i++;
        continue;
      }
      if (/^---+\s*$/.test(line)) { out += "<hr>\n"; i++; continue; }
      if (/^<!--.*-->\s*$/.test(line)) { i++; continue; }
      if (line.startsWith("<!--")) { while (i < ls.length && !ls[i].includes("-->")) i++; i++; continue; }
      if (line.startsWith("|") && ls[i + 1] && /^\|[\s:|-]+\|\s*$/.test(ls[i + 1])) {
        const cells = (l) => l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
        const head = cells(line);
        i += 2;
        const rows = [];
        while (i < ls.length && ls[i].startsWith("|")) rows.push(cells(ls[i++]));
        out += `<div class="tablewrap"><table><thead><tr>${head.map((c) => `<th>${inline(c, known)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c, known)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>\n`;
        for (const r of rows) text += " " + r.join(" ");
        continue;
      }
      if (line.startsWith(">")) {
        const buf = [];
        while (i < ls.length && ls[i].startsWith(">")) buf.push(ls[i++].replace(/^>\s?/, ""));
        const first = buf[0] ?? "";
        const kind = /^\*\*(Note|Warning|New|Tip|Security)\b/i.exec(first)?.[1]?.toLowerCase() ?? "note";
        out += `<aside class="callout ${kind}">${blocks(buf)}</aside>\n`;
        continue;
      }
      if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
        const baseIndent = line.match(/^\s*/)[0].length;
        const ordered = /^\s*\d+\./.test(line);
        const items = [];
        while (i < ls.length) {
          const l = ls[i];
          if (!l.trim()) {
            // a blank line continues the list only when the next non-blank line is a deeper-or-equal list item
            let j = i + 1;
            while (j < ls.length && !ls[j].trim()) j++;
            if (j < ls.length && /^\s*([-*]|\d+\.)\s+/.test(ls[j]) && ls[j].match(/^\s*/)[0].length >= baseIndent) { i = j; continue; }
            if (j < ls.length && ls[j].match(/^\s*/)[0].length > baseIndent && !isBlockStart(ls[j].trim())) { items.at(-1).rest.push(""); i++; continue; }
            break;
          }
          const im = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(l);
          const ind = l.match(/^\s*/)[0].length;
          if (im && ind === baseIndent) { items.push({ head: im[3], rest: [] }); i++; continue; }
          if (ind > baseIndent) { items.at(-1).rest.push(l.slice(Math.min(ind, baseIndent + 2))); i++; continue; }
          break;
        }
        const tag = ordered ? "ol" : "ul";
        out += `<${tag}>${items.map((it) => {
          const sub = it.rest.length ? blocks(it.rest) : "";
          text += " " + it.head;
          return `<li>${inline(it.head, known)}${sub}</li>`;
        }).join("")}</${tag}>\n`;
        continue;
      }
      const buf = [];
      while (i < ls.length && ls[i].trim() && !(buf.length && isBlockStart(ls[i]))) buf.push(ls[i++]);
      const para = buf.join(" ");
      text += " " + para;
      out += `<p>${inline(para, known)}</p>\n`;
    }
    return out;
  }
  const html = blocks(lines);
  return { html, headings, text: text.replace(/\s+/g, " ").trim() };
}

// ================================================================ the site

function tokenCss() {
  const css = readFileSync(join(root, "ui/kit/src/tokens.css"), "utf8");
  const light = /:root, \.mini \{([\s\S]*?)\}\n\.dark/.exec(css)?.[1];
  const dark = /\.dark, \.mini\.dark \{([\s\S]*?)\}\n:root \{ color-scheme/.exec(css)?.[1];
  if (!light || !dark) throw new Error("could not read the light/dark tokens from ui/kit/src/tokens.css");
  return `:root{${light}}\n:root.dark{${dark}}`;
}

const CSS = (tokens) => `${tokens}
:root{--sys-accent:#007aff;--focus-ring:color-mix(in srgb,var(--sys-accent) 50%,transparent);--code-bg:var(--wash);color-scheme:light}
:root.dark{--sys-accent:#0a84ff;color-scheme:dark}
:root{--font:-apple-system,BlinkMacSystemFont,"SF Pro Text","SF Pro",system-ui,"Segoe UI","Inter","Helvetica Neue",Helvetica,Arial,sans-serif;--mono:ui-monospace,"SF Mono",SFMono-Regular,Menlo,Consolas,monospace}
*{box-sizing:border-box}
html{scroll-padding-top:24px;-webkit-text-size-adjust:100%}
body{margin:0;background:var(--ground);color:var(--ink);font:15px/1.6 var(--font);-webkit-font-smoothing:antialiased}
a{color:var(--link);text-decoration:none}a:hover{text-decoration:underline}
:focus-visible{outline:3px solid var(--focus-ring);outline-offset:1px;border-radius:4px}
.skip{position:absolute;left:-999px;top:8px;background:var(--raised);padding:6px 10px;border-radius:8px;box-shadow:var(--pill-shadow);z-index:20}.skip:focus{left:8px}
.shell{display:grid;grid-template-columns:268px minmax(0,1fr);min-height:100vh}
nav.side{position:sticky;top:0;height:100vh;overflow:auto;background:var(--side);border-right:1px solid var(--hair);padding:14px 12px 24px;display:flex;flex-direction:column;gap:2px}
.brand{display:flex;align-items:center;gap:9px;padding:6px 8px 12px;color:var(--ink);font-weight:600;font-size:15px;letter-spacing:-.01em}
.brand:hover{text-decoration:none}
.brand .mark{width:24px;height:24px;border-radius:7px;background:var(--ink-fill);color:var(--on-ink);display:grid;place-items:center;font-size:13px;font-weight:700}
.brand small{display:block;color:var(--muted);font-weight:500;font-size:11.5px;margin-top:-2px}
.search{margin:0 4px 8px}
.search input{width:100%;height:30px;border:0;border-radius:8px;background:var(--field);box-shadow:var(--pill-shadow);padding:0 10px;font:13px var(--font);color:var(--ink)}
.search input::placeholder{color:var(--faint)}
.group{font-size:11px;letter-spacing:.06em;text-transform:uppercase;font-weight:600;color:var(--muted);padding:14px 10px 4px}
.navlink{display:flex;align-items:center;gap:8px;min-height:28px;padding:3px 10px;border-radius:8px;color:var(--ink);font-size:13.5px;line-height:1.3}
.navlink:hover{background:var(--hover);text-decoration:none}
.navlink[aria-current=page]{background:var(--sel);font-weight:600}
.navlink .n{width:18px;color:var(--faint);font-variant-numeric:tabular-nums;font-size:12px}
#results{margin:0 4px;display:none;flex-direction:column;gap:2px}
#results a{display:block;padding:6px 10px;border-radius:8px;color:var(--ink);font-size:13px}
#results a:hover{background:var(--hover);text-decoration:none}
#results small{display:block;color:var(--muted);font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.themebtn{margin-top:auto;align-self:flex-start;border:0;background:transparent;color:var(--muted);font:12.5px var(--font);padding:6px 10px;border-radius:8px;cursor:default}
.themebtn:hover{background:var(--hover);color:var(--ink)}
.menubtn{display:none}
.main{display:grid;grid-template-columns:minmax(0,1fr) 210px;gap:40px;padding:0 40px;max-width:1120px;width:100%;margin:0 auto}
article{min-width:0;padding:44px 0 80px}
article>*:first-child{margin-top:0}
h1{font-size:34px;line-height:1.15;letter-spacing:-.025em;margin:0 0 18px;font-weight:700}
h2{font-size:22px;letter-spacing:-.015em;margin:44px 0 12px;font-weight:650;padding-top:14px;border-top:1px solid var(--hair)}
h3{font-size:16.5px;margin:28px 0 8px;font-weight:650}
h4{font-size:14px;margin:20px 0 6px;font-weight:650;color:var(--muted)}
h1 .anchor,h2 .anchor,h3 .anchor{margin-left:8px;color:var(--faint);opacity:0;font-weight:400;font-size:.8em}
h2:hover .anchor,h3:hover .anchor,.anchor:focus{opacity:1}
p,ul,ol{margin:0 0 14px}
li{margin:3px 0}li>ul,li>ol{margin:4px 0 4px}
ul,ol{padding-left:22px}
hr{border:0;border-top:1px solid var(--hair);margin:28px 0}
code{font:12.5px var(--mono);background:var(--fill2);padding:1px 5px;border-radius:5px;overflow-wrap:anywhere}
.codeblock{position:relative;margin:0 0 18px;border-radius:10px;background:var(--code-bg);box-shadow:inset 0 0 0 1px var(--hair)}
.codeblock pre{margin:0;padding:14px 16px;overflow:auto;font:12.5px/1.55 var(--mono);tab-size:2}
.codeblock code{background:none;padding:0;border-radius:0;font:inherit;overflow-wrap:normal}
.codelabel{font:11.5px var(--mono);color:var(--muted);padding:8px 16px 0}
.codelabel+pre{padding-top:6px}
.copy{position:absolute;top:8px;right:8px;border:0;border-radius:6px;background:var(--pill);box-shadow:var(--pill-shadow);color:var(--muted);font:11.5px var(--font);padding:2px 8px;opacity:0;cursor:default}
.codeblock:hover .copy,.copy:focus{opacity:1}
.tok-c{color:var(--faint);font-style:italic}.tok-s{color:#a23a1f}.tok-n{color:#1f6fb5}.tok-k{color:#8a2fa8}.tok-f{color:#116b3b}.tok-t{color:#8a5a00}.tok-p{color:#1f5fd1}
:root.dark .tok-s{color:#f2a38a}:root.dark .tok-n{color:#8fc1ff}:root.dark .tok-k{color:#d3a4ee}:root.dark .tok-f{color:#7fd9a4}:root.dark .tok-t{color:#f2c14e}:root.dark .tok-p{color:#8fb0ff}
.tablewrap{overflow:auto;margin:0 0 18px;border-radius:10px;box-shadow:inset 0 0 0 1px var(--hair)}
table{border-collapse:collapse;width:100%;font-size:13.5px}
th{text-align:left;font-size:11px;letter-spacing:.05em;text-transform:uppercase;color:var(--muted);font-weight:600;padding:8px 12px;background:var(--wash);border-bottom:1px solid var(--hair);white-space:nowrap}
td{padding:8px 12px;border-bottom:1px solid var(--hair);vertical-align:top}
tr:last-child td{border-bottom:0}
td code{white-space:normal}
td code{overflow-wrap:normal}
.callout{margin:0 0 16px;padding:10px 14px 2px;border-radius:10px;background:var(--fill);box-shadow:inset 3px 0 0 var(--hair2)}
.callout p{margin:0 0 10px}
.callout.new{background:var(--progress-wash);box-shadow:inset 3px 0 0 var(--progress)}
.callout.warning{background:var(--warn-wash);box-shadow:inset 3px 0 0 var(--warn-ink)}
.callout.security{background:var(--danger-wash);box-shadow:inset 3px 0 0 var(--danger)}
.callout.tip{background:var(--ok-wash);box-shadow:inset 3px 0 0 var(--ok)}
.toc{position:sticky;top:0;align-self:start;max-height:100vh;overflow:auto;padding:44px 0 24px;font-size:12.5px}
.toc h5{margin:0 0 8px;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);font-weight:600}
.toc a{display:block;color:var(--muted);padding:3px 0 3px 10px;border-left:2px solid var(--hair);line-height:1.35}
.toc a.l3{padding-left:22px}
.toc a:hover{color:var(--ink);text-decoration:none}
.toc a.on{color:var(--ink);border-left-color:var(--sys-accent)}
.pager{display:flex;justify-content:space-between;gap:12px;margin-top:48px;padding-top:18px;border-top:1px solid var(--hair)}
.pager a{display:block;padding:10px 14px;border-radius:10px;box-shadow:var(--pill-shadow);background:var(--raised);color:var(--ink);min-width:0;max-width:48%}
.pager a:hover{box-shadow:var(--hover-shadow);text-decoration:none}
.pager small{display:block;color:var(--muted);font-size:11.5px}
.pager .next{margin-left:auto;text-align:right}
@media (max-width:1100px){.main{grid-template-columns:minmax(0,1fr);padding:0 28px}.toc{display:none}}
@media (max-width:820px){
 .shell{grid-template-columns:minmax(0,1fr)}
 nav.side{position:fixed;inset:0 auto 0 0;width:292px;z-index:10;transform:translateX(-102%);transition:transform .22s cubic-bezier(.2,.8,.2,1);box-shadow:var(--pop-shadow)}
 body.open nav.side{transform:none}
 .menubtn{display:inline-flex;position:fixed;top:10px;left:10px;z-index:9;height:32px;padding:0 12px;align-items:center;border:0;border-radius:8px;background:var(--pill);box-shadow:var(--pill-shadow);color:var(--ink);font:13px var(--font)}
 .main{padding:0 18px}article{padding-top:60px}h1{font-size:28px}
}
@media (prefers-reduced-motion:reduce){nav.side{transition:none}}
@media print{nav.side,.toc,.menubtn,.copy,.pager{display:none}.shell{display:block}}
`;

const JS = `(()=>{
const root=document.documentElement;
const saved=localStorage.getItem('mini-docs-theme');
if(saved==='dark'||(!saved&&matchMedia('(prefers-color-scheme: dark)').matches))root.classList.add('dark');
const btn=document.getElementById('theme');
const label=()=>{btn.textContent=root.classList.contains('dark')?'Light mode':'Dark mode'};
if(btn){label();btn.addEventListener('click',()=>{root.classList.toggle('dark');localStorage.setItem('mini-docs-theme',root.classList.contains('dark')?'dark':'light');label()})}
const mb=document.getElementById('menu');
if(mb)mb.addEventListener('click',()=>{const o=document.body.classList.toggle('open');mb.setAttribute('aria-expanded',String(o))});
document.querySelectorAll('.copy').forEach(b=>b.addEventListener('click',async()=>{const t=b.parentElement.querySelector('code').textContent;try{await navigator.clipboard.writeText(t);b.textContent='Copied'}catch{b.textContent='Select and copy'}setTimeout(()=>b.textContent='Copy',1400)}));
const links=[...document.querySelectorAll('.toc a')];
if(links.length&&'IntersectionObserver'in window){
 const map=new Map(links.map(a=>[a.getAttribute('href').slice(1),a]));
 const io=new IntersectionObserver(es=>{for(const e of es)if(e.isIntersecting){links.forEach(l=>l.classList.remove('on'));map.get(e.target.id)?.classList.add('on')}},{rootMargin:'0px 0px -75% 0px'});
 document.querySelectorAll('article h2[id],article h3[id]').forEach(h=>io.observe(h));
}
const input=document.getElementById('q'),res=document.getElementById('results'),nav=document.getElementById('navlist');
if(input){let idx=null;
 const load=()=>idx||(idx=fetch('search.json').then(r=>r.json()).catch(()=>[]));
 input.addEventListener('focus',load);
 input.addEventListener('input',async()=>{
  const q=input.value.trim().toLowerCase();
  if(!q){res.style.display='none';nav.style.display='';return}
  const data=await load();const words=q.split(/\\s+/);
  const hits=data.map(d=>{const t=(d.title+' '+d.heading).toLowerCase(),x=d.text.toLowerCase();let s=0;for(const w of words){if(t.includes(w))s+=5;else if(x.includes(w))s+=1;else return null}return{d,s}}).filter(Boolean).sort((a,b)=>b.s-a.s).slice(0,12);
  nav.style.display='none';res.style.display='flex';
  res.innerHTML=hits.length?hits.map(h=>'<a href="'+h.d.url+'">'+esc(h.d.heading||h.d.title)+'<small>'+esc(h.d.title)+'</small></a>').join(''):'<span style="padding:6px 10px;color:var(--muted);font-size:13px">No matches.</span>';
 });
 input.addEventListener('keydown',e=>{if(e.key==='Escape'){input.value='';input.dispatchEvent(new Event('input'))}});
}
function esc(s){return s.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))}
})();`;

function pageHtml({ page, pages, groups, html, headings }) {
  const i = pages.findIndex((p) => p.file === page.file);
  const prev = pages[i - 1], next = pages[i + 1];
  const nav = groups.map((g) => `${g.title ? `<div class="group">${escHtml(g.title)}</div>` : ""}${g.pages.filter((p) => !p.quiet).map((p) => `<a class="navlink" href="${p.url}"${p.file === page.file ? ' aria-current="page"' : ""}><span class="n">${p.n}</span>${escHtml(p.navTitle)}</a>`).join("")}`).join("");
  const toc = headings.length > 1 ? `<aside class="toc" aria-label="On this page"><h5>On this page</h5>${headings.map((h) => `<a class="l${h.level}" href="#${h.id}">${escHtml(h.text)}</a>`).join("")}</aside>` : `<aside class="toc"></aside>`;
  const pager = `<div class="pager">${prev ? `<a class="prev" href="${prev.url}"><small>Previous</small>${escHtml(prev.title)}</a>` : "<span></span>"}${next ? `<a class="next" href="${next.url}"><small>Next</small>${escHtml(next.title)}</a>` : ""}</div>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:,">
<title>${escHtml(page.title)} · Mini developers</title>
<meta name="description" content="Build apps for Mini: manifests, the SDK, capabilities, widgets and publishing.">
<script>try{var s=localStorage.getItem('mini-docs-theme');if(s==='dark'||(!s&&matchMedia('(prefers-color-scheme: dark)').matches))document.documentElement.classList.add('dark')}catch(e){}</script>
<link rel="stylesheet" href="style.css">
</head>
<body>
<a class="skip" href="#content">Skip to content</a>
<button class="menubtn" id="menu" type="button" aria-expanded="false" aria-controls="sidebar">Menu</button>
<div class="shell">
<nav class="side" id="sidebar" aria-label="Documentation">
<a class="brand" href="index.html"><span class="mark" aria-hidden="true">M</span><span>Mini<small>Build an app</small></span></a>
<div class="search"><input id="q" type="search" placeholder="Search the docs" aria-label="Search the docs" autocomplete="off"></div>
<div id="results" role="list"></div>
<div id="navlist">${nav}</div>
<button class="themebtn" id="theme" type="button"></button>
</nav>
<div class="main">
<article id="content">
${html}
${pager}
</article>
${toc}
</div>
</div>
<script src="app.js"></script>
</body>
</html>
`;
}

function loadPages(getSdk, { write }) {
  const groups = readOrder(), fresh = ownPages ? actionPages() : {};
  const problems = [];
  const pages = [];
  let n = 0;
  for (const g of groups) {
    for (const p of g.pages) {
      const path = join(devDir, p.file);
      if (!existsSync(path)) { problems.push(`order.txt lists ${p.file}, which does not exist`); continue; }
      let md = fresh[p.file] ?? readFileSync(path, "utf8");
      const sdk = SYNC_SDK.test(md) ? getSdk() : null;
      SYNC_SDK.lastIndex = 0;
      const synced = syncMarkdown(md, sdk, p.file);
      problems.push(...synced.problems);
      if (synced.md !== md) {
        if (write) writeFileSync(path, synced.md);
        else problems.push(`${p.file}: generated parts are stale (run: node tools/build-dev-docs.mjs sync)`);
        md = synced.md;
      }
      const title = titleOfMd(md);
      Object.assign(p, { md, title, navTitle: title.replace(/^\d+\.\s*/, ""), url: `${slugOf(p.file) === "welcome" ? "index" : slugOf(p.file)}.html`, n: ++n });
      pages.push(p);
    }
  }
  const listed = new Set(pages.map((p) => p.file));
  for (const f of readdirSync(devDir)) if (f.endsWith(".md") && !listed.has(f) && f !== "README.md") problems.push(`${f} is not listed in order.txt`);
  return { groups, pages, problems };
}

function build({ check }) {
  let sdkLoaded = false;
  let sdk = null;
  const getSdk = () => {
    if (!sdkLoaded) { sdkLoaded = true; sdk = loadSdk(); }
    return sdk;
  };
  const { groups, pages, problems } = loadPages(getSdk, { write: false });
  const known = new Set();
  const rendered = pages.map((p) => ({ p, ...renderMarkdown(p.md, known, p.file) }));
  // links to other pages and anchors
  const urls = new Map(pages.map((p) => [p.url, rendered.find((r) => r.p === p)]));
  for (const r of rendered) {
    for (const m of r.html.matchAll(/href="([^"#]*\.html)(#[^"]*)?"/g)) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(m[1])) continue; // another site's page, not one of ours
      const t = urls.get(m[1]);
      if (!t) problems.push(`${r.p.file}: link to ${m[1]} goes nowhere`);
      else if (m[2] && !t.html.includes(`id="${m[2].slice(1)}"`)) problems.push(`${r.p.file}: link to ${m[1]}${m[2]} has no such section`);
    }
    for (const m of r.html.matchAll(/href="(#[^"]+)"/g)) if (!r.html.includes(`id="${m[1].slice(1)}"`)) problems.push(`${r.p.file}: link ${m[1]} has no such section`);
  }
  for (const k of known) if (!/^(https?:|mailto:)/.test(k) && !existsSync(resolve(devDir, k)) && !existsSync(resolve(root, k))) problems.push(`link ${k} points to a file that does not exist`);
  if (sdk && check) {
    const missing = [...sdk.missingDocs].sort();
    if (missing.length) console.log(`note: ${missing.length} SDK members have no doc comment and no entry in developer/sdk-notes.json:\n  ${missing.join("\n  ")}`);
  }
  if (sdkLoaded && !sdk) console.log("note: the typescript package was not found; the SDK reference tables were not checked (run pnpm install).");
  if (problems.length) {
    console.error(problems.map((p) => `problem: ${p}`).join("\n"));
    if (check) process.exit(1);
  }
  if (cmd === "check") { console.log(`${pages.length} pages ok`); return; }

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "style.css"), CSS(tokenCss()));
  writeFileSync(join(outDir, "app.js"), JS);
  const search = [];
  for (const r of rendered) {
    writeFileSync(join(outDir, r.p.url), pageHtml({ page: r.p, pages, groups, html: r.html, headings: r.headings }));
    search.push({ url: r.p.url, title: r.p.title, heading: "", text: r.text.slice(0, 600) });
    // per-section entries
    const parts = r.html.split(/(?=<h[23] id=")/);
    for (const part of parts.slice(1)) {
      const id = /^<h[23] id="([^"]+)"/.exec(part)?.[1];
      const heading = (/<h[23][^>]*>([\s\S]*?)<a class="anchor"/.exec(part)?.[1] ?? "").replace(/<[^>]+>/g, "");
      const body = part.replace(/<[^>]+>/g, " ").replace(/&[a-z]+;/g, " ").replace(/\s+/g, " ").slice(0, 500);
      search.push({ url: `${r.p.url}#${id}`, title: r.p.title, heading, text: body });
    }
  }
  writeFileSync(join(outDir, "search.json"), JSON.stringify(search));
  console.log(`Wrote ${pages.length} pages to ${relative(process.cwd(), outDir) || "."}`);
}

if (cmd === "sync") {
  const sdk = loadSdk();
  if (!sdk) { console.error("The typescript package is needed to generate the SDK tables (run pnpm install)."); process.exit(1); }
  const { problems, pages } = loadPages(() => sdk, { write: true });
  if (problems.length) { console.error(problems.map((p) => `problem: ${p}`).join("\n")); process.exit(1); }
  console.log(`${pages.length} pages synced`);
} else if (cmd === "serve") {
  build({ check: false });
  const port = Number(opt("port", "7430"));
  const types = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".json": "application/json" };
  createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    const f = join(outDir, u.pathname === "/" ? "index.html" : u.pathname);
    if (!f.startsWith(outDir) || !existsSync(f) || !statSync(f).isFile()) { res.writeHead(404).end("Not found"); return; }
    res.writeHead(200, { "content-type": types[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f));
  }).listen(port, "127.0.0.1", () => console.log(`http://127.0.0.1:${port}/`));
} else {
  build({ check: cmd === "check" || !args.includes("--no-check") });
}
