// The tests written in one file, by their names and the lines they start on: JavaScript and TypeScript (test, it, describe), Python,
// Rust and Go. Text in, a list out. A name that is worked out while the tests run (a variable, `each`, a loop's helper) is left out,
// and so is everything inside a group named that way: a single test can only be asked for by its whole name.

export interface TestAt {
  kind: "test" | "group";
  name: string;
  /** The groups around it, the outermost first. */
  path: readonly string[];
  /** From 1. */
  line: number;
  /** Its last line; the same as `line` while its end was not found. */
  end: number;
}

/** Whole lines counted once: the line of any place in `text`. */
function lineCounter(text: string): (at: number) => number {
  const starts = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  return (at) => {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if ((starts[mid] ?? 0) <= at) lo = mid; else hi = mid - 1; }
    return lo + 1;
  };
}

// ------------------------------------------------------------------ JavaScript and TypeScript

/** `test.only(…)` is still that test; `skip`, `todo`, `each`, `step` and the rest are not something to run on its own. */
const SAME_TEST = new Set(["only", "concurrent", "sequential", "serial", "parallel", "shuffle", "fails", "failing", "describe"]);
const GROUPS = new Set(["describe", "suite", "context"]);
const ESCAPES: Record<string, string> = { "'": "'", '"': '"', "`": "`", "\\": "\\", "/": "/", $: "$" };

/** A plain string at `at`, read as the program would read it: null when it is none, or holds something only the program can tell. */
function stringAt(text: string, at: number): { value: string; end: number } | null {
  const quote = text[at];
  if (quote !== "'" && quote !== '"' && quote !== "`") return null;
  let value = "";
  for (let i = at + 1; i < text.length; i++) {
    const c = text[i] ?? "";
    if (c === quote) return { value, end: i + 1 };
    if (c === "\n" || (quote === "`" && c === "$" && text[i + 1] === "{")) return null;
    if (c !== "\\") { value += c; continue; }
    const plain = ESCAPES[text[++i] ?? ""];
    if (plain === undefined) return null;
    value += plain;
  }
  return null;
}
const spaceEnd = (text: string, from: number): number => { let i = from; while (/\s/.test(text[i] ?? "")) i++; return i; };

/** What is open around a place: a bracket, and the group it belongs to. `unsure`: tests in it have no name that is known here. */
interface Open { close: string; group?: string; unsure?: boolean; /** The first call of `each(…)(name, …)`. */ head?: boolean; at?: TestAt }

/** `words`: the names this file's runner gives its functions ("test", "it", "describe"). */
export function jsTests(text: string, words: readonly string[]): TestAt[] {
  const out: TestAt[] = [], open: Open[] = [], known = new Set(words), lineOf = lineCounter(text);
  const call = /([A-Za-z]+)((?:\s*\.\s*[A-Za-z]+)*)\s*/y, regex = /\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[a-z]*/y, word = /[\w$]+/y;
  let before = "", lastWord = "", unsureNext = false, functionNext = -1;
  let i = 0;
  /** The rest of a template from `i`, up to its end or the next `${`. */
  const template = () => {
    for (; i < text.length; i++) {
      if (text[i] === "\\") i++;
      else if (text[i] === "`") { i++; before = "`"; return; }
      else if (text[i] === "$" && text[i + 1] === "{") { i += 2; open.push({ close: "}`" }); before = "{"; return; }
    }
  };
  while (i < text.length) {
    const c = text[i] ?? "";
    if (/\s/.test(c)) { i++; continue; }
    if (c === "/" && text[i + 1] === "/") { const end = text.indexOf("\n", i); i = end < 0 ? text.length : end; continue; }
    if (c === "/" && text[i + 1] === "*") { const end = text.indexOf("*/", i + 2); i = end < 0 ? text.length : end + 2; continue; }
    if (c === "/" && (!before || /[(,=:[!&|?{;+\-*%>~^]/.test(before) || (before === "w" && /^(?:return|typeof|case|in|of|await|yield)$/.test(lastWord)))) {
      regex.lastIndex = i;
      const m = regex.exec(text);
      if (m) { i += m[0].length; before = "/"; continue; }
    }
    if (c === "'" || c === '"') {
      // A quote that is not closed on its line is an apostrophe in some words between tags.
      const end = /^(["'])(?:\\[\s\S]|(?!\1)[^\\\n])*\1/.exec(text.slice(i, i + 20_000))?.[0].length ?? 1;
      i += end; before = '"';
      continue;
    }
    if (c === "`") { i++; template(); continue; }
    if (/[A-Za-z_$]/.test(c)) {
      call.lastIndex = i;
      const m = before !== "." && lastWord !== "function" ? call.exec(text) : null, name = m?.[1] ?? "";
      if (m && known.has(name) && !/[\w$]/.test(text[i + name.length] ?? "")) {
        const at = i, next = i + m[0].length, chain = (m[2] ?? "").split(".").map((w) => w.trim()).filter(Boolean);
        const tagged = text[next] === "`";
        if (text[next] === "(" || tagged) {
          i = next; before = "w"; lastWord = name;
          if (tagged || chain.some((w) => !SAME_TEST.has(w))) { unsureNext = true; continue; }
          const start = spaceEnd(text, i + 1), title = stringAt(text, start), after = title ? text[spaceEnd(text, title.end)] : "";
          const group = GROUPS.has(name) || chain.includes("describe"), sure = !!title && /^[,)]$/.test(after ?? "") && title.value.trim() !== "";
          i++; before = "(";
          const line = lineOf(at), found: TestAt | null = sure && title && !open.some((o) => o.unsure) ? { kind: group ? "group" : "test", name: title.value, path: open.flatMap((o) => (o.group === undefined ? [] : [o.group])), line, end: line } : null;
          if (found) out.push(found);
          open.push({ close: ")", ...(found ? { at: found } : {}), ...(sure && group && title ? { group: title.value } : { unsure: true }) });
          continue;
        }
      }
      word.lastIndex = i;
      lastWord = word.exec(text)?.[0] ?? c;
      i += lastWord.length; before = "w";
      if (lastWord === "function" && open.at(-1)?.group === undefined) functionNext = open.length;
      continue;
    }
    i++;
    if (c === "(" || c === "[" || c === "{") {
      const inGroup = open.at(-1)?.group !== undefined;
      // The body of a function that is not the group's own: who calls it, and from where, is not known.
      const body = c === "{" && !inGroup && ((before === ">" && /=>\s*$/.test(text.slice(Math.max(0, i - 40), i - 1))) || functionNext === open.length);
      if (c === "{" && functionNext === open.length) functionNext = -1;
      const head = c === "(" && unsureNext;
      if (head) unsureNext = false;
      open.push({ close: c === "(" ? ")" : c === "[" ? "]" : "}", ...(head ? { unsure: true, head } : body ? { unsure: true } : {}) });
    } else if (c === ")" || c === "]" || c === "}") {
      const was = open.pop();
      if (was?.close === "}`" && c === "}") { template(); continue; }
      if (was?.close !== c) break; // not read as it is meant: nothing after this is sure
      if (was.at) was.at.end = lineOf(i - 1);
      if (was.head && text[spaceEnd(text, i)] === "(") unsureNext = true;
    } else if (c === ";") unsureNext = false;
    before = c;
    if (c !== ".") lastWord = "";
  }
  return out;
}

// ------------------------------------------------------------------ the rest, with their strings and remarks blanked out

const blank = (text: string, parts: RegExp): string => text.replace(parts, (m) => m.replace(/[^\n]/g, " "));

/** `classes`: which classes hold tests, by name and what they are made from. */
export function pythonTests(text: string, classes: (name: string, bases: string) => boolean): TestAt[] {
  const lines = blank(text, /#[^\n]*|("""|''')(?:\\[\s\S]|(?!\1)[^\\])*\1|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'/g).split("\n");
  const out: TestAt[] = [], open: { indent: number; name: string; holds: boolean; at?: TestAt }[] = [], built = new Set<string>();
  let last = 0;
  const shut = () => { const was = open.pop(); if (was?.at) was.at.end = last; };
  const found = (kind: TestAt["kind"], name: string, path: string[], line: number) => { const at: TestAt = { kind, name, path, line, end: line }; out.push(at); return { at }; };
  for (const [n, l] of lines.entries()) {
    if (!l.trim()) continue;
    const indent = /^\s*/.exec(l)?.[0].length ?? 0;
    while (open.length && indent <= (open.at(-1)?.indent ?? 0)) shut();
    last = n + 1;
    if (!open.length ? indent > 0 : !open.every((o) => o.holds)) continue;
    const path = open.map((o) => o.name), klass = /^\s*class\s+(\w+)\s*(?:\(([^)]*)\))?\s*:/.exec(l), def = /^\s*(?:async\s+)?def\s+(\w+)/.exec(l)?.[1];
    if (klass) {
      const name = klass[1] ?? "", holds = classes(name, klass[2] ?? "");
      open.push({ indent, name, holds, ...(holds ? found("group", name, path, n + 1) : {}) });
    } else if (def) {
      if (def === "__init__") built.add(path.join(".")); // pytest leaves such a class alone
      open.push({ indent, name: def, holds: false, ...(def.startsWith("test") ? found("test", def, path, n + 1) : {}) });
    }
  }
  while (open.length) shut();
  return out.filter((t) => ![...built].some((b) => { const own = [...t.path, t.name].join("."); return own === b || own.startsWith(`${b}.`); }));
}

/** Rust's `#[test]` functions, with the modules around them that this file writes itself. */
export function rustTests(text: string): TestAt[] {
  const code = blank(text, /\/\/[^\n]*|\/\*[\s\S]*?\*\/|\b[bc]?r(#*)"[\s\S]*?"\1|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[^\n]{1,10}?|[^'\\\n])'/g);
  const out: TestAt[] = [], open: { mod: string | null; at?: TestAt }[] = [], lineOf = lineCounter(text);
  let attrs: string[] = [], mod: string | null = null, next: TestAt | undefined;
  const found = (kind: TestAt["kind"], name: string, path: string[], line: number) => { next = { kind, name, path, line, end: line }; out.push(next); };
  for (const m of code.matchAll(/#\s*!?\[[^\]]*\]|\bmod\s+(\w+)\s*(?=\{)|\bfn\s+(\w+)|[{};]/g)) {
    const t = m[0];
    if (t.startsWith("#")) { attrs.push(t.replace(/\s+/g, "")); continue; }
    // Built only for some features or systems: it may not be there to run.
    const maybe = attrs.some((a) => /^#\[cfg/.test(a) && a !== "#[cfg(test)]");
    const path = open.flatMap((o) => o.mod ?? []), plain = path.length === open.length;
    if (m[1]) { mod = maybe ? null : m[1]; if (mod && plain) found("group", mod, path, lineOf(m.index)); }
    else if (m[2]) { if (plain && !maybe && !attrs.some((a) => a.startsWith("#[ignore")) && attrs.some((a) => /^#\[(?:\w+::)*test(?:\(.*\))?\]$/.test(a))) found("test", m[2], path, lineOf(m.index)); }
    else if (t === "{") { open.push({ mod, ...(next ? { at: next } : {}) }); mod = null; next = undefined; }
    else if (t === "}") { const was = open.pop(); if (was?.at) was.at.end = lineOf(m.index); }
    else next = undefined;
    attrs = [];
  }
  // A module without tests of its own is only a module.
  return out.filter((t) => t.kind === "test" || out.some((o) => o.kind === "test" && [...t.path, t.name].every((p, n) => o.path[n] === p)));
}

/** Go's test functions; none when the file is only built with a tag. */
export function goTests(text: string): TestAt[] {
  if (/^\/\/(?:go:build|\s*\+build)\s/m.test(text)) return [];
  const code = blank(text, /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])+'|`[^`]*`/g), lineOf = lineCounter(text);
  return [...code.matchAll(/^func\s+((?:Test|Fuzz)(?![a-z])\w*)\s*\(\s*\w+\s+\*testing\.[TF]\s*\)/gm)].map((m) => {
    const line = lineOf(m.index), shut = code.indexOf("\n}", m.index), next = code.indexOf("\nfunc ", m.index + 1);
    return { kind: "test", name: m[1] ?? "", path: [], line, end: shut < 0 || (next >= 0 && next < shut) ? line : lineOf(shut + 1) };
  });
}
