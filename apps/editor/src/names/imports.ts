// What a file brings in from others, by language, read from its text: the name it is used by here, where it comes from, and
// what it is called there.
import { mask } from "./mask";
import type { Family } from "./model";
import { pastBracket } from "./scan";

export interface Import {
  /** What it is called in this file; `*` for everything there is. */
  local: string;
  /** Where it comes from, as written: "./x", "pkg.mod", "crate::a", "fmt", "stdio.h". */
  module: string;
  /** What it is called there; null for the module itself. */
  name: string | null;
  /** Where the words that say the module are. */
  at: number;
}

export function importsOf(text: string, family: Family, masked = mask(text, family)): Import[] {
  switch (family) {
    case "py": return python(masked);
    case "rust": return rust(masked);
    case "go": return go(text, masked);
    case "java": return [...masked.matchAll(/^[ \t]*import[ \t]+(?:static[ \t]+)?([\w$]+(?:\.[\w$]+)*)(\.\*)?[ \t]*;/gm)].map((m) => { const p = m[1] ?? "", at = m.index + m[0].indexOf(p); return m[2] ? { local: "*", module: p, name: null, at } : { local: p.slice(p.lastIndexOf(".") + 1), module: p, name: null, at }; });
    case "c": return [...text.matchAll(/^[ \t]*#[ \t]*include[ \t]*(["<])([^">\n]+)[">]/gm)].map((m) => ({ local: "*", module: m[2] ?? "", name: null, at: m.index + m[0].length - 1 - (m[2]?.length ?? 0) }));
    default: return [];
  }
}

function python(s: string): Import[] {
  const out: Import[] = [];
  for (const m of s.matchAll(/^[ \t]*(?:from[ \t]+(\.*[\w.]*)[ \t]+import[ \t]+(?:\(([^)]*)\)|([^\n;]+))|import[ \t]+([^\n;]+))/gm)) {
    if (m[1] !== undefined) {
      const at = m.index + m[0].indexOf(m[1], m[0].indexOf("from") + 4);
      for (const p of (m[2] ?? m[3] ?? "").split(",")) { const n = /^\s*(\*|\w+)(?:\s+as\s+(\w+))?/.exec(p); if (n?.[1]) out.push({ local: n[2] ?? n[1], module: m[1], name: n[1] === "*" ? null : n[1], at }); }
    } else {
      let at = m.index + m[0].indexOf(m[4] ?? "", m[0].indexOf("import") + 6);
      for (const p of (m[4] ?? "").split(",")) {
        const n = /^\s*([\w.]+)(?:\s+as\s+(\w+))?/.exec(p);
        // `import a.b` is used as `a.b`, `import a.b as c` as `c`.
        if (n?.[1]) out.push({ local: n[2] ?? n[1], module: n[1], name: null, at: at + p.indexOf(n[1]) });
        at += p.length + 1;
      }
    }
  }
  return out;
}

function rust(s: string): Import[] {
  const out: Import[] = [];
  const tree = (path: string, words: string, at: number): void => {
    // `a::b::{c as d, e::{f, self}, g::*}`: split at the commas of its own level.
    const brace = words.indexOf("{");
    if (brace < 0) {
      const m = /^\s*((?:r#)?[\w:]*?)(?:::)?(\*|\w+)(?:\s+as\s+(\w+))?\s*$/.exec(words);
      if (!m?.[2]) return;
      const head = [path, m[1]].filter(Boolean).join("::"), from = at + words.indexOf(m[2], m[1]?.length ?? 0);
      if (m[2] === "*") out.push({ local: "*", module: head, name: null, at: from });
      else if (m[2] === "self") out.push({ local: m[3] ?? head.slice(head.lastIndexOf(":") + 1), module: head.slice(0, Math.max(0, head.lastIndexOf("::"))), name: head.slice(head.lastIndexOf(":") + 1), at: from });
      else out.push({ local: m[3] ?? m[2], module: head, name: m[2], at: from });
      return;
    }
    const head = [path, words.slice(0, brace).replace(/::\s*$/, "").trim()].filter(Boolean).join("::"), end = pastBracket(words, brace) - 1;
    let from = brace + 1;
    for (let i = from; i <= end; i++) { if (words[i] === "{") { i = pastBracket(words, i) - 1; continue; } if (words[i] === "," || i === end) { if (words.slice(from, i).trim()) tree(head, words.slice(from, i), at + from); from = i + 1; } }
  };
  for (const m of s.matchAll(/(?<![\w$])use[ \t\n]+((?:::)?[\w:{][^;]*);/g)) tree("", (m[1] ?? "").replace(/^::/, "  "), m.index + m[0].length - 1 - (m[1]?.length ?? 0));
  return out;
}

function go(text: string, s: string): Import[] {
  const out: Import[] = [];
  const one = (from: number, to: number): void => {
    for (const m of text.slice(from, to).matchAll(/(?:([\w.]+)[ \t]+)?"([^"\n]+)"/g)) {
      const module = m[2] ?? "", last = module.split("/").filter((p) => !/^v\d+$/.test(p)).at(-1) ?? module;
      out.push({ local: m[1] && m[1] !== "import" ? m[1] : last.replace(/^go-|\.go$|\.v\d+$/g, ""), module, name: null, at: from + m.index + m[0].length - 1 - module.length });
    }
  };
  for (const m of s.matchAll(/^import[ \t]*(\(|)/gm)) { const at = m.index + m[0].length; if (m[1]) one(at, pastBracket(s, at - 1)); else { const nl = text.indexOf("\n", at); one(at, nl < 0 ? text.length : nl); } }
  return out;
}

/** What a JavaScript file hands on: `export { a as b } from "./x"`, `export * from "./x"`, `export { a as b }`. */
export interface Passed { /** What it is called outside; `*` for all of it. */ as: string; /** What it is called where it comes from; `*` for the whole file. */ name: string; /** Null: from this file. */ module: string | null; at: number }
export function passedOn(text: string, masked: string): Passed[] {
  const out: Passed[] = [];
  const quoted = (from: number): string | null => { const m = /^\s*from\s*(["'])([^"'\n]+)\1/.exec(text.slice(from, from + 400)); return m?.[2] ?? null; };
  for (const m of masked.matchAll(/(?:^|[;}\n])[ \t]*export[ \t\n]+(?:type[ \t\n]+)?(?:\*(?:[ \t\n]+as[ \t\n]+([\w$]+))?|\{([^{}]*)\})/g)) {
    const end = m.index + m[0].length, module = quoted(end), at = m.index + m[0].indexOf("export");
    if (m[2] === undefined) { if (module) out.push({ as: m[1] ?? "*", name: "*", module, at }); continue; }
    for (const p of m[2].split(",")) { const n = /^\s*(?:type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?/.exec(p); if (n?.[1]) out.push({ as: n[2] ?? n[1], name: n[1], module, at }); }
  }
  return out;
}
/** What a JavaScript file imports, from its text: for the files that are not open and have no tree. */
export function jsImports(text: string, masked: string): Import[] {
  const out: Import[] = [];
  for (const m of masked.matchAll(/(?:^|[;\n])[ \t]*import[ \t\n]+(?:type[ \t\n]+(?!from\b))?([\w$*{][^;"'`()]*?)from[ \t\n]*(["'])/g)) {
    const at = m.index + m[0].length, end = text.indexOf(m[2] ?? '"', at), module = text.slice(at, end < 0 ? at : end), words = m[1] ?? "";
    const group = /\{([^{}]*)\}/.exec(words), rest = words.replace(/\{[^{}]*\}/, "");
    for (const p of (group?.[1] ?? "").split(",")) { const n = /^\s*(?:type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?/.exec(p); if (n?.[1]) out.push({ local: n[2] ?? n[1], module, name: n[1], at }); }
    const all = /\*\s*as\s+([\w$]+)/.exec(rest)?.[1], main = /^\s*([\w$]+)\s*(?:,|$)/.exec(rest.replace(/\*\s*as\s+[\w$]+/, ""))?.[1];
    if (all) out.push({ local: all, module, name: null, at });
    if (main) out.push({ local: main, module, name: "default", at });
  }
  return out;
}
