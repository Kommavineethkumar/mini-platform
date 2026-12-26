// `.editorconfig`: the file many projects keep so that every editor writes alike (editorconfig.org). Read as the standard says:
// sections by file name, the nearest folder's file last, up to the one that says `root = true`. Only what the Editor can do is
// kept. No imports but the shape of an indentation.
import { alwaysTabs, defaultIndent, type Indent, TAB_WIDTH } from "./detect";
import type { LineChange } from "./convert";
import type { Lang } from "../langs/names";

export const CONFIG_NAME = ".editorconfig";

/** What the file says about one file; what it does not say is not there. */
export interface Rules {
  style?: "tab" | "space";
  size?: number | "tab";
  tabWidth?: number;
  trim?: boolean;
  finalNewline?: boolean;
  eol?: "\n" | "\r\n" | "\r";
}
interface Section { match: RegExp; pairs: [string, string][] }
export interface Config { root: boolean; sections: Section[] }

const literal = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/** A section's pattern as a regular expression over a path relative to its `.editorconfig`; null for one that cannot be read. */
export function globToRegExp(glob: string): RegExp | null {
  if (!glob || glob.length > 1_024) return null;
  let out = "", depth = 0;
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i] ?? "";
    if (c === "\\") { out += literal(glob[++i] ?? "\\"); continue; }
    if (c === "*") {
      if (glob[i + 1] !== "*") { out += "[^/]*"; continue; }
      while (glob[i + 1] === "*") i++;
      // `a/**/b` is also `a/b`.
      if (glob[i + 1] === "/" && (out === "" || out.endsWith("/"))) { out += "(?:.*/)?"; i++; } else out += ".*";
      continue;
    }
    if (c === "?") { out += "[^/]"; continue; }
    if (c === "[") {
      const end = glob.indexOf("]", i + 2), inside = end < 0 ? "" : glob.slice(i + 1, end);
      if (!inside || inside.includes("/")) { out += "\\["; continue; }
      const not = inside[0] === "!" || inside[0] === "^";
      out += `[${not ? "^/" : ""}${(not ? inside.slice(1) : inside).replace(/[\\\]^]/g, "\\$&")}]`;
      i = end;
      continue;
    }
    if (c === "{") {
      const end = closing(glob, i), inside = end < 0 ? "" : glob.slice(i + 1, end);
      const range = /^([+-]?\d+)\.\.([+-]?\d+)$/.exec(inside);
      if (range) { out += numbers(Number(range[1]), Number(range[2])); i = end; continue; }
      // `{one}` and an unclosed one stand for themselves.
      if (end < 0 || !hasComma(inside)) { out += "\\{"; continue; }
      out += "(?:"; depth++;
      continue;
    }
    if (c === "," && depth) { out += "|"; continue; }
    if (c === "}") { if (depth) { out += ")"; depth--; } else out += "\\}"; continue; }
    out += literal(c);
  }
  try { return new RegExp(`^${out}$`); } catch { return null; }
}
/** Where the bracket opened at `at` closes, or -1. */
function closing(glob: string, at: number): number {
  let depth = 0;
  for (let i = at; i < glob.length; i++) { if (glob[i] === "\\") i++; else if (glob[i] === "{") depth++; else if (glob[i] === "}" && --depth === 0) return i; }
  return -1;
}
function hasComma(inside: string): boolean {
  let depth = 0;
  for (let i = 0; i < inside.length; i++) { const c = inside[i]; if (c === "\\") i++; else if (c === "{") depth++; else if (c === "}") depth--; else if (c === "," && !depth) return true; }
  return false;
}
function numbers(a: number, b: number): string {
  const [low, high] = a < b ? [a, b] : [b, a];
  if (high - low > 500) return "[+-]?\\d+";
  return `(?:${Array.from({ length: high - low + 1 }, (_, i) => String(low + i)).join("|")})`;
}

export function parseEditorConfig(text: string): Config {
  const config: Config = { root: false, sections: [] };
  let section: Section | null = null, skip = false;
  for (const raw of text.replace(/^\ufeff/, "").split(/\r\n?|\n/).slice(0, 5_000)) {
    const line = raw.trim();
    if (!line || line[0] === "#" || line[0] === ";") continue;
    const head = /^\[(.+)\]\s*(?:[#;].*)?$/.exec(line)?.[1];
    if (head) {
      // A pattern with no folder in it is about the name alone, wherever the file is.
      const glob = head.startsWith("/") ? head.slice(1) : head.includes("/") ? head : `**/${head}`, match = globToRegExp(glob);
      section = match ? { match, pairs: [] } : null;
      skip = !match;
      if (section) config.sections.push(section);
      continue;
    }
    const at = line.search(/[=:]/);
    if (at < 1) continue;
    const key = line.slice(0, at).trim().toLowerCase(), value = line.slice(at + 1).replace(/\s[#;].*$/, "").trim().toLowerCase();
    if (section) section.pairs.push([key, value]);
    else if (!skip && key === "root") config.root = value === "true";
  }
  return config;
}

/**
 * The rules for the file at `path` (from the workspace folder). `at(dir)`: what the `.editorconfig` of a folder says, or
 * null where there is none; "" is the workspace folder. Undefined when none of them says anything about the file.
 */
export function rulesFor(path: string, at: (dir: string) => Config | null): Rules | undefined {
  const parts = path.split("/"), found: { dir: string; config: Config }[] = [];
  for (let n = parts.length - 1; n >= 0; n--) {
    const dir = parts.slice(0, n).join("/"), config = at(dir);
    if (!config) continue;
    found.unshift({ dir, config });
    if (config.root) break;
  }
  const said = new Map<string, string>();
  for (const { dir, config } of found) {
    const rel = dir ? path.slice(dir.length + 1) : path;
    for (const s of config.sections) if (s.match.test(rel)) for (const [k, v] of s.pairs) said.set(k, v);
  }
  const whole = (k: string): number | undefined => { const v = said.get(k), n = v && /^\d+$/.test(v) ? Number(v) : 0; return n >= 1 && n <= 16 ? n : undefined; };
  const yes = (k: string): boolean | undefined => (said.get(k) === "true" ? true : said.get(k) === "false" ? false : undefined);
  const style = said.get("indent_style"), eol = { lf: "\n", crlf: "\r\n", cr: "\r" }[said.get("end_of_line") ?? ""] as Rules["eol"];
  const rules: Rules = {
    style: style === "tab" || style === "space" ? style : undefined,
    size: said.get("indent_size") === "tab" ? "tab" : whole("indent_size"),
    tabWidth: whole("tab_width"), trim: yes("trim_trailing_whitespace"), finalNewline: yes("insert_final_newline"), eol,
  };
  for (const k of Object.keys(rules) as (keyof Rules)[]) if (rules[k] === undefined) delete rules[k];
  return Object.keys(rules).length ? rules : undefined;
}

/** How a file is indented by its rules, or null when they do not say. `found`: what its own text shows, which fills in what is left open. */
export function indentByRules(rules: Rules | undefined, found: Indent | null, lang: Lang): Indent | null {
  if (!rules || (rules.style === undefined && rules.size === undefined) || alwaysTabs(lang)) return null;
  const size = rules.size === "tab" ? rules.tabWidth : rules.size;
  const tabs = rules.style ? rules.style === "tab" : found ? found.tabs : defaultIndent(lang).tabs;
  if (tabs) return { tabs: true, size: rules.tabWidth ?? size ?? TAB_WIDTH };
  return { tabs: false, size: size ?? (found && !found.tabs ? found.size : defaultIndent(lang).size) };
}

/**
 * What a Save changes in the text for its rules: spaces at the ends of lines, and a last line that is not ended. `not`: line
 * numbers (from 1) left as they are, where somebody is writing at the moment.
 */
export function tidyForSave(text: string, rules: Rules, not: ReadonlySet<number> = new Set()): LineChange[] {
  const out: LineChange[] = [];
  if (rules.trim) for (let at = 0, n = 1; at <= text.length; n++) {
    const nl = text.indexOf("\n", at), end = nl < 0 ? text.length : nl;
    let from = end;
    while (from > at && (text[from - 1] === " " || text[from - 1] === "\t")) from--;
    if (from < end && !not.has(n)) out.push({ from, to: end, insert: "" });
    if (nl < 0) break;
    at = nl + 1;
  }
  if (rules.finalNewline && text && !text.endsWith("\n")) {
    const last = out[out.length - 1];
    // The last line can be nothing but the spaces that were just taken away.
    const empty = last?.to === text.length && (last.from === 0 || text[last.from - 1] === "\n");
    if (last?.to === text.length) { if (!empty) last.insert = "\n"; } else out.push({ from: text.length, to: text.length, insert: "\n" });
  }
  return out;
}
