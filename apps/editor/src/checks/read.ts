// "Check as I write" (Labs, `labsCheck`): what each checker answers, read into one kind of finding. Text in, findings out: no
// view, no SDK. Every tool counts columns its own way (letters, UTF-16 units, bytes); a finding keeps the way it was counted, and
// ./place.ts turns it into places in the text.
import type { CheckId, Checker } from "./tools";

/** How a tool counts along a line. */
export type Unit = "utf16" | "letters" | "bytes";
/** From 1, the end not included. A place with no end known has `endLine` 0: it is the word there. */
export interface Span { line: number; col: number; endLine: number; endCol: number }
export interface Patch extends Span { insert: string }
export interface Finding {
  tool: CheckId;
  /** From the workspace folder. */
  path: string;
  at: Span;
  unit: Unit;
  words: string;
  /** The rule, as the tool names it. */
  code?: string;
  warning: boolean;
  /** The file can't be read as code from here on. */
  syntax?: boolean;
  /** The repair the tool is sure of. */
  fix?: { patches: Patch[]; says?: string };
}
export interface Ran { code: number | null; stdout: string; stderr: string; timedOut: boolean; truncated?: { stdout?: boolean } }
/** `line`: why nothing was checked, in the tool's words. `again`: the program does not know this report; ask for the plain one. */
export type Read = { ok: true; findings: Finding[]; /** The answer was longer than Mini reads. */ cut?: boolean } | { ok: false; line: string; again?: true };

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, "g");
const SAID_MAX = 400;
/** A compiler that begins its sentences small: "mismatched types". A name at the start stays as it is. */
const capital = (s: string): string => s.replace(/^[a-z]+(?= )/, (w) => `${w[0]?.toUpperCase()}${w.slice(1)}`);
/** One finding's words: its first sentence or two, without the tool's own marks. */
const say = (text: string): string => { const t = text.replace(ANSI, "").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, " ").trim(); return t.length > SAID_MAX ? `${t.slice(0, SAID_MAX - 1).trimEnd()}…` : t; };
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.map(obj) : []);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const json = (text: string): unknown => { try { return JSON.parse(text); } catch { return undefined; } };

/** Where a program says a file is, from the workspace folder; null when it is outside of it, or not the project's own. */
export function inWorkspace(name: string, c: Checker, folder: string): string | null {
  const p = name.replace(/\\/g, "/").replace(/^\/\/\?\//, ""), at = folder.replace(/\\/g, "/").replace(/\/+$/, "");
  let rel: string;
  if (/^(?:\/|[A-Za-z]:\/)/.test(p)) {
    // `folder` is the checker's own folder on this computer; the workspace folder is `root` above it.
    const top = c.root && at.endsWith(`/${c.root}`) ? at.slice(0, -c.root.length - 1) : c.root ? null : at;
    if (top === null || !p.startsWith(`${top}/`)) return null;
    rel = p.slice(top.length + 1);
  } else {
    const parts = c.root ? c.root.split("/") : [];
    for (const bit of p.split("/")) { if (bit === "..") { if (!parts.length) return null; parts.pop(); } else if (bit && bit !== ".") parts.push(bit); }
    rel = parts.join("/");
  }
  return !rel || rel.split("/").includes("node_modules") ? null : rel;
}

const WORD: Pick<Span, "endLine" | "endCol"> = { endLine: 0, endCol: 0 };

function tsc(out: string, c: Checker, folder: string): Finding[] {
  const found: Finding[] = [];
  for (const line of out.split(/\r?\n/)) {
    const m = /^(\S.*?)\((\d+),(\d+)\): (error|warning) TS(\d+): (.*)$/.exec(line);
    const path = m && inWorkspace(m[1] ?? "", c, folder);
    // The lines under it, set in, say why step by step; the first one says what.
    if (!m || !path) continue;
    const n = Number(m[5]);
    found.push({ tool: c.tool, path, at: { line: Number(m[2]), col: Number(m[3]), ...WORD }, unit: "utf16", words: say(m[6] ?? ""), code: `TS${n}`, warning: m[4] === "warning" || n === 6133 || n === 6196 || n === 6192 || n === 6198, ...(n >= 1000 && n < 2000 ? { syntax: true } : {}) });
  }
  return found;
}

/** A place in the text that was handed over, for the tools that count from its start. */
function counter(text: string): (at: number) => { line: number; col: number } {
  const starts = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  return (at) => {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if ((starts[mid] ?? 0) <= at) lo = mid; else hi = mid - 1; }
    return { line: lo + 1, col: at - (starts[lo] ?? 0) + 1 };
  };
}

function eslint(out: string, _c: Checker, path: string, text: string): Finding[] | null {
  const files = json(out);
  if (!Array.isArray(files)) return null;
  const where = counter(text), found: Finding[] = [];
  for (const m of files.flatMap((f) => list(obj(f).messages))) {
    const line = num(m.line), code = str(m.ruleId);
    if (!line || (!code && m.fatal !== true)) continue; // "File ignored", said of a file it has no settings for
    const range = obj(m.fix).range, [from, to] = Array.isArray(range) ? [num(range[0]), num(range[1])] : [];
    const patch = from !== undefined && to !== undefined && from >= 0 && to <= text.length ? [{ from: where(from), to: where(to) }] : [];
    const endLine = num(m.endLine), endCol = num(m.endColumn);
    found.push({
      tool: "eslint", path, at: { line, col: num(m.column) ?? 1, ...(endLine && endCol ? { endLine, endCol } : WORD) }, unit: "utf16",
      words: say(str(m.message).replace(/^Parsing error: /, "")), ...(code ? { code } : {}), warning: m.severity === 1, ...(m.fatal === true ? { syntax: true } : {}),
      ...(patch[0] ? { fix: { patches: [{ line: patch[0].from.line, col: patch[0].from.col, endLine: patch[0].to.line, endCol: patch[0].to.col, insert: str(obj(m.fix).text) }] } } : {}),
    });
  }
  return found;
}

const spanOf = (range: Record<string, unknown>): Span => {
  const a = obj(range.start), b = obj(range.end);
  return { line: num(a.line) ?? 1, col: num(a.column) ?? 1, endLine: num(b.line) ?? 0, endCol: num(b.column) ?? 0 };
};
function biome(out: string, _c: Checker, path: string): Finding[] | null {
  const from = out.indexOf("{");
  const report = from < 0 ? undefined : json(out.slice(from));
  if (!report || !Array.isArray(obj(report).diagnostics)) return null;
  return list(obj(report).diagnostics).flatMap((d): Finding[] => {
    const at = obj(d.location), range = obj(at.range), code = str(obj(d.code).value);
    if (!at.range) return [];
    const fixes = list(d.suggestions);
    // More than one could be two halves of one repair or two ways to do it: which one is not said, so none is offered.
    const only = fixes.length === 1 ? fixes[0] : undefined;
    return [{ tool: "biome", path, at: spanOf(range), unit: "letters", words: say(str(d.message)), ...(code && code !== "parse" ? { code: code.replace(/^.*\//, "") } : {}), warning: str(d.severity).toUpperCase() !== "ERROR", ...(code === "parse" ? { syntax: true } : {}),
      ...(only?.range ? { fix: { patches: [{ ...spanOf(obj(only.range)), insert: str(only.text) }] } } : {}) }];
  });
}
/** `::error title=lint/style/useConst,file=…,line=1,endLine=1,col=1,endColumn=4::words`, what a Biome before the report with repairs says. */
function biomePlain(out: string, path: string): Finding[] {
  return [...out.matchAll(/^::(error|warning|notice)\s+([^\n]*?)::([^\n]*)$/gm)].map((m): Finding => {
    const at = Object.fromEntries((m[2] ?? "").split(",").map((p) => { const i = p.indexOf("="); return [p.slice(0, i), p.slice(i + 1)]; })), code = at.title ?? "", n = (k: string) => Number(at[k]) || 0;
    return { tool: "biome", path, at: { line: n("line") || 1, col: n("col") || 1, endLine: n("endLine"), endCol: n("endColumn") }, unit: "letters", words: say((m[3] ?? "").replace(/%0A/g, " ").replace(/%25/g, "%")), ...(code && code !== "parse" ? { code: code.replace(/^.*\//, "") } : {}), warning: m[1] !== "error", ...(code === "parse" ? { syntax: true } : {}) };
  });
}

function ruff(out: string, path: string): Finding[] | null {
  const all = json(out);
  if (!Array.isArray(all)) return null;
  const span = (a: Record<string, unknown>, b: Record<string, unknown>): Span => ({ line: num(a.row) ?? 1, col: num(a.column) ?? 1, endLine: num(b.row) ?? 0, endCol: num(b.column) ?? 0 });
  return all.map(obj).map((d): Finding => {
    const code = str(d.code), fix = obj(d.fix), broken = !code || code === "invalid-syntax" || code === "E999", edits = list(fix.edits);
    return {
      tool: "ruff", path, at: span(obj(d.location), obj(d.end_location)), unit: "letters", words: say(str(d.message).replace(/^SyntaxError: /, "").replace(/`/g, "'")), ...(broken ? {} : { code }), warning: !broken && !/^(?:E9|F[4-9]|F82|PLE)/.test(code), ...(broken ? { syntax: true } : {}),
      ...(fix.applicability === "safe" && edits.length ? { fix: { patches: edits.map((e) => ({ ...span(obj(e.location), obj(e.end_location)), insert: str(e.content) })), ...(str(fix.message) ? { says: say(str(fix.message).replace(/`/g, "'")) } : {}) } } : {}),
    };
  });
}

function mypy(out: string, c: Checker, path: string, folder: string): Finding[] {
  return out.split(/\r?\n/).flatMap((line): Finding[] => {
    const m = /^(.+?):(\d+)(?::(\d+))?(?::(\d+):(\d+))?: (error|warning): (.*?)(?:\s+\[([\w-]+)\])?$/.exec(line);
    if (!m || inWorkspace(m[1] ?? "", c, folder) !== path) return [];
    const at = { line: Number(m[2]), col: Number(m[3] ?? 1) }, end = m[4] ? { endLine: Number(m[4]), endCol: Number(m[5]) + 1 } : WORD;
    return [{ tool: "mypy", path, at: { ...at, ...end }, unit: "letters", words: say(m[7] ?? ""), ...(m[8] ? { code: m[8] } : {}), warning: m[6] === "warning", ...(m[8] === "syntax" ? { syntax: true } : {}) }];
  });
}

function pyright(out: string, c: Checker, path: string, folder: string): Finding[] | null {
  const report = json(out.slice(Math.max(0, out.indexOf("{"))));
  if (!report || !Array.isArray(obj(report).generalDiagnostics)) return null;
  return list(obj(report).generalDiagnostics).flatMap((d): Finding[] => {
    const a = obj(obj(d.range).start), b = obj(obj(d.range).end), code = str(d.rule), severity = str(d.severity);
    if (!d.range || severity === "information" || inWorkspace(str(d.file), c, folder) !== path) return [];
    return [{ tool: "pyright", path, at: { line: (num(a.line) ?? 0) + 1, col: (num(a.character) ?? 0) + 1, endLine: (num(b.line) ?? 0) + 1, endCol: (num(b.character) ?? 0) + 1 }, unit: "utf16", words: say(str(d.message).split("\n")[0] ?? ""), ...(code ? { code } : { syntax: true }), warning: severity === "warning" }];
  });
}

/** Cargo names a file from the top of its workspace, which can be above the package that was checked. */
function cargoPath(name: string, manifest: string, c: Checker, folder: string): string | null {
  if (/^(?:\/|[A-Za-z]:[\\/])/.test(name)) return inWorkspace(name, c, folder);
  const pack = manifest.replace(/\\/g, "/").replace(/\/Cargo\.toml$/, "").split("/"), rel = name.replace(/\\/g, "/"), parts = rel.split("/");
  for (let n = Math.min(parts.length - 1, pack.length - 1); n > 0; n--) if (pack.slice(-n).join("/") === parts.slice(0, n).join("/")) return inWorkspace(`${pack.slice(0, -n).join("/")}/${rel}`, c, folder);
  return inWorkspace(manifest ? `${pack.join("/")}/${rel}` : rel, c, folder);
}
function cargo(out: string, c: Checker, folder: string): Finding[] {
  const found: Finding[] = [];
  for (const line of out.split("\n")) {
    if (!line.includes('"compiler-message"')) continue;
    const row = obj(json(line)), m = obj(row.message), level = str(m.level);
    if (row.reason !== "compiler-message" || (level !== "error" && level !== "warning")) continue;
    // An error in what a macro wrote is shown where the person called the macro.
    const outer = (s: Record<string, unknown>): Record<string, unknown> => { let at = s; for (let i = 0; i < 20; i++) { const up = obj(obj(at.expansion).span); if (!up.file_name || !/^<|\/(?:rustc|\.cargo)\/|^\/rustc\//.test(str(at.file_name))) break; at = up; } return at; };
    const spans = list(m.spans), main = spans.find((s) => s.is_primary === true);
    if (!main) continue;
    const at = outer(main), path = cargoPath(str(at.file_name), str(row.manifest_path), c, folder);
    if (!path) continue;
    const span = (s: Record<string, unknown>): Span => ({ line: num(s.line_start) ?? 1, col: num(s.column_start) ?? 1, endLine: num(s.line_end) ?? 0, endCol: num(s.column_end) ?? 0 });
    const code = str(obj(m.code).code), label = str(main.label), base = capital(say(str(m.message)).replace(/`/g, "'")), words = label && !base.includes(label) && level === "error" ? `${base}: ${say(label).replace(/`/g, "'")}` : base;
    const help = list(m.children).find((k) => { const s = list(k.spans); return s.length > 0 && s.every((x) => x.suggestion_applicability === "MachineApplicable" && typeof x.suggested_replacement === "string" && cargoPath(str(x.file_name), str(row.manifest_path), c, folder) === path); });
    if (found.some((f) => f.path === path && f.words === words && f.at.line === num(at.line_start) && f.at.col === num(at.column_start))) continue; // once for the package and once for its tests
    found.push({ tool: "cargo", path, at: span(at), unit: "letters", words, ...(code ? { code } : { syntax: level === "error" }), warning: level === "warning",
      ...(help ? { fix: { patches: list(help.spans).map((s) => ({ ...span(s), insert: str(s.suggested_replacement) })), says: say(str(help.message)).replace(/`/g, "'") } } : {}) });
  }
  return found;
}

function goVet(out: string, c: Checker, folder: string): Finding[] {
  return out.split(/\r?\n/).flatMap((line): Finding[] => {
    const m = /^(vet: )?(\S.*?\.go):(\d+):(?:(\d+):)? (.+)$/.exec(line), path = m && inWorkspace(m[2] ?? "", c, folder);
    if (!m || !path) return [];
    return [{ tool: "go", path, at: { line: Number(m[3]), col: Number(m[4] ?? 1), ...WORD }, unit: "bytes", words: capital(say((m[5] ?? "").replace(/ \(and \d+ more errors?\)$/, ""))), warning: !m[1] }];
  });
}

function shellcheck(out: string, path: string): Finding[] | null {
  const report = json(out);
  if (!report || !Array.isArray(obj(report).comments)) return null;
  const span = (d: Record<string, unknown>): Span => ({ line: num(d.line) ?? 1, col: num(d.column) ?? 1, endLine: num(d.endLine) ?? 0, endCol: num(d.endColumn) ?? 0 });
  return list(obj(report).comments).map((d): Finding => {
    const n = num(d.code) ?? 0, edits = list(obj(d.fix).replacements), level = str(d.level);
    return { tool: "shellcheck", path, at: span(d), unit: "letters", words: say(str(d.message)), ...(n ? { code: `SC${n}` } : {}), warning: level !== "error", ...(n >= 1000 && n < 2000 && level === "error" ? { syntax: true } : {}),
      ...(edits.length ? { fix: { patches: edits.map((e) => ({ ...span(e), insert: str(e.replacement) })) } } : {}) };
  });
}

/** What a program that could not do its work says first. */
function trouble(ran: Ran): string {
  const text = (ran.stderr.trim() || ran.stdout.trim()).replace(ANSI, "");
  const lines = text.split("\n").map((l) => l.trim()).filter((l) => /[a-z]{2}/i.test(l) && !/^(?:at |npm |warning: `|Oops!|\s*Blocking waiting)/.test(l));
  const first = lines.find((l) => /error|cannot|can't|could not|couldn't|not found|no such|unknown|invalid|failed/i.test(l)) ?? lines[0] ?? "";
  const s = first.replace(/^(?:\[?(?:error|fatal)\]?:?\s*)+/i, "").replace(/[.:]+$/, "");
  return s.length > 200 ? `${s.slice(0, 199).trimEnd()}…` : s;
}

/**
 * What to make of a run. `path`: the file it was started for; `text`: what was handed to it; `folder`: where it was started, on
 * this computer. A run that found something ends with a code of its own, so it is the answer that says whether it worked.
 */
export function readCheck(c: Checker, ran: Ran, path: string, text: string, folder: string): Read {
  const cut = ran.truncated?.stdout === true, all = `${ran.stdout}\n${ran.stderr}`;
  let findings: Finding[] | null;
  switch (c.tool) {
    case "tsc": case "vue-tsc": findings = tsc(ran.stdout, c, folder); break;
    case "eslint": findings = eslint(ran.stdout, c, path, text); break;
    case "biome":
      if (/rdjson/.test(ran.stderr) && !ran.stdout.includes("{")) return { ok: false, line: "", again: true };
      findings = biome(ran.stdout, c, path) ?? (/^::(?:error|warning|notice)/m.test(ran.stdout) ? biomePlain(ran.stdout, path) : ran.code === 0 ? [] : null);
      break;
    case "ruff": findings = ruff(ran.stdout, path); break;
    case "mypy": findings = mypy(ran.stdout, c, path, folder); break;
    case "pyright": findings = pyright(ran.stdout, c, path, folder); break;
    case "cargo": findings = cargo(ran.stdout, c, folder); break;
    case "go": findings = goVet(all, c, folder); break;
    case "shellcheck": findings = shellcheck(ran.stdout, path); break;
  }
  // These end with a code when they found something, and name it; ended badly without a finding, they say why instead.
  if (!findings || (!findings.length && ran.code !== 0 && !["eslint", "ruff", "pyright", "shellcheck"].includes(c.tool) && !elsewhere(c, all))) return { ok: false, line: cut ? "it said more than Mini can read" : trouble(ran) };
  return { ok: true, findings, ...(cut ? { cut } : {}) };
}
/** It did its work and what it found is outside of this file or folder. */
const elsewhere = (c: Checker, all: string): boolean => (c.tool === "mypy" ? /: (?:error|note): /.test(all) : c.tool === "tsc" || c.tool === "vue-tsc" ? /\(\d+,\d+\): (?:error|warning) TS\d+/.test(all) : false);
