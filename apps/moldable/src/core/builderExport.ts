// Moldable scripts/views → Builder direct export.
// Packages a local Moldable script (Play), saved view (Tools), or notebook page (Notebook) into a
// bounded, plain-data `builder.moldable.export` intent payload so Builder can compile it directly
// into a runnable, packaged Mini app without requiring an AI model. Pure: no DOM, no Mini SDK.
import { cutBoth } from "./cut";
import { parse } from "@mini/moldscript";
import type { Page } from "./notebook";
import { scriptTitle } from "./playHistory";
import type { Tool } from "./session";

export const MOLDABLE_EXPORT_INTENT = "builder.moldable.export";
export const MOLDABLE_EXPORT_LABEL = "Export to Builder…";
export const MOLDABLE_EXPORT_V = 1 as const;

export const EXPORT_LIMITS = {
  title: 80,
  about: 120,
  source: 32_768,
  sampleBytes: 48_000,
  sampleArray: 100,
  sampleDepth: 6,
  sampleKeys: 40,
  sampleString: 500,
} as const;

export type MoldableExportKind = "script" | "view" | "page";

export interface MoldableExport {
  v: typeof MOLDABLE_EXPORT_V;
  id: string;
  at: number;
  kind: MoldableExportKind;
  title: string;
  source: string;
  compiledBody?: string;
  about?: string;
  sample?: unknown;
  viewKind?: string;
  usesFs?: boolean;
  back?: { view: string; params: Record<string, unknown> };
}

const cleanLine = (s: string, max: number): string =>
  s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim().slice(0, max);

const cleanSource = (s: string): string =>
  s.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim();

function randomExportId(random: () => number = Math.random): string {
  let out = "";
  for (let i = 0; i < 16; i++) out += Math.floor(random() * 36).toString(36);
  return out;
}

/**
 * Splits top-level statements and rewrites a trailing expression statement into `return (...)`
 * so Moldable scripts run inside a standard JS function with the exact same return semantics.
 * Returns undefined if the source cannot be parsed as valid MoldScript.
 */
export function compileMoldScriptBody(source: string): string | undefined {
  const src = cleanSource(source);
  if (!src || src.length > EXPORT_LIMITS.source) return undefined;
  let stmts: ReturnType<typeof parse>;
  try {
    stmts = parse(src);
  } catch {
    return undefined;
  }
  const last = [...stmts].reverse().find((s) => s.type !== "Empty");
  if (!last || last.type !== "Expr") return src;
  // Find the start offset of the last top-level statement while respecting strings, comments, templates, and braces.
  const start = lastTopLevelStart(src);
  if (start < 0) return src;
  const before = src.slice(0, start);
  const expr = src.slice(start).replace(/;\s*$/, "").trim();
  if (!expr) return src;
  const candidate = `${before}return (\n${expr}\n);`;
  try {
    parse(`function __run() {\n${candidate}\n}`);
    return candidate;
  } catch {
    return src;
  }
}

/** Finds the byte offset of the last top-level non-comment statement in `src`. */
function lastTopLevelStart(src: string): number {
  let depth = 0;
  let stmtStart = -1;
  let lastStart = -1;
  let expectingStart = true;

  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    const next = src[i + 1];
    // Skip whitespace
    if (c === " " || c === "\t" || c === "\r" || c === "\n") continue;
    // Skip line comment
    if (c === "/" && next === "/") {
      i += 2;
      while (i < src.length && src[i] !== "\n") i++;
      continue;
    }
    // Skip block comment
    if (c === "/" && next === "*") {
      const end = src.indexOf("*/", i + 2);
      if (end < 0) break;
      i = end + 1;
      continue;
    }
    if (depth === 0 && expectingStart) {
      if (c === ";") continue;
      stmtStart = i;
      lastStart = i;
      expectingStart = false;
    }
    // Skip string literals
    if (c === '"' || c === "'") {
      for (i++; i < src.length && src[i] !== c; i += src[i] === "\\" ? 2 : 1);
      continue;
    }
    // Skip template literals (naive brace balancing inside ${...})
    if (c === "`") {
      for (i++; i < src.length && src[i] !== "`"; i++) {
        if (src[i] === "\\") i++;
        else if (src[i] === "$" && src[i + 1] === "{") {
          let td = 1;
          for (i += 2; i < src.length && td > 0; i++) {
            if (src[i] === "{") td++;
            else if (src[i] === "}") td--;
          }
          i--;
        }
      }
      continue;
    }
    if (c === "(" || c === "[" || c === "{") {
      depth++;
    } else if (c === ")" || c === "]" || c === "}") {
      depth = Math.max(0, depth - 1);
      if (depth === 0 && c === "}") {
        // After a top-level block/object/function end, a following identifier/expression on a new line may start a new statement.
        const rest = src.slice(i + 1);
        const nl = /^[ \t]*\n/.test(rest);
        if (nl) expectingStart = true;
      }
    } else if (depth === 0 && c === ";") {
      expectingStart = true;
    } else if (depth === 0 && stmtStart >= 0 && i > stmtStart) {
      // Check if previous non-whitespace token ended a line before a fresh top-level expression without semicolons
      const beforeChar = src[i - 1];
      if (beforeChar === "\n") {
        // Only treat as new statement if previous non-empty line didn't end with an operator or comma
        const prevLine = src.slice(0, i - 1).trimEnd();
        const prevLast = prevLine[prevLine.length - 1] ?? "";
        if (prevLast && !/[=+\-*/%&|^!<>,?:.([{]/.test(prevLast)) {
          lastStart = i;
          stmtStart = i;
        }
      }
    }
  }
  return lastStart;
}

/** Clones a runtime value into a bounded, plain JSON-safe snapshot (no functions, cycles, or huge arrays). */
export function sanitizeSample(value: unknown): unknown {
  if (value === undefined || value === null) return undefined;
  const seen = new WeakSet<object>();
  const walk = (v: unknown, depth: number): unknown => {
    if (v === null || typeof v === "boolean" || typeof v === "number") return Number.isFinite(v as number) || typeof v !== "number" ? v : null;
    if (typeof v === "string") return v.length > EXPORT_LIMITS.sampleString ? `${cutBoth(v, 0, EXPORT_LIMITS.sampleString - 1)}…` : v;
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
    if (typeof v !== "object") return undefined;
    if (depth >= EXPORT_LIMITS.sampleDepth || seen.has(v)) return undefined;
    seen.add(v);
    if (Array.isArray(v)) {
      return v.slice(0, EXPORT_LIMITS.sampleArray).map((x) => walk(x, depth + 1)).filter((x) => x !== undefined);
    }
    if (v instanceof Set) {
      return [...v].slice(0, EXPORT_LIMITS.sampleArray).map((x) => walk(x, depth + 1)).filter((x) => x !== undefined);
    }
    if (v instanceof Map) {
      const out: Record<string, unknown> = {};
      let n = 0;
      for (const [k, val] of v) {
        if (n++ >= EXPORT_LIMITS.sampleKeys) break;
        const w = walk(val, depth + 1);
        if (w !== undefined) out[String(k).slice(0, 80)] = w;
      }
      return out;
    }
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v).slice(0, EXPORT_LIMITS.sampleKeys)) {
      const w = walk(val, depth + 1);
      if (w !== undefined) out[k.slice(0, 80)] = w;
    }
    return out;
  };
  const plain = walk(value, 0);
  if (plain === undefined) return undefined;
  try {
    const json = JSON.stringify(plain);
    if (json && json.length <= EXPORT_LIMITS.sampleBytes) return plain;
    // If an array was still over the byte budget, shrink it to fit.
    if (Array.isArray(plain)) {
      let lo = 0, hi = plain.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (JSON.stringify(plain.slice(0, mid)).length <= EXPORT_LIMITS.sampleBytes) lo = mid;
        else hi = mid - 1;
      }
      return lo > 0 ? plain.slice(0, lo) : undefined;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/** How many rows made-up data has. */
const MADE_UP = 3;
/**
 * Made-up data in the shape of `value`: the fields of its rows and the kinds of their values, none of the values. A name that is
 * a key of anything else (totals by person, say) is kept only when `source`, which goes along anyway, has it.
 */
export function madeUpLike(value: unknown, source: string): unknown {
  const said = new Set(source.match(/[\p{L}\p{N}_$]+/gu) ?? []);
  const walk = (v: unknown, name: string, n: number, row: boolean): unknown => {
    if (typeof v === "number") return Number.isInteger(v) ? n * 10 : n * 10 + 0.5;
    if (typeof v === "boolean") return n % 2 === 1;
    if (typeof v === "string") {
      const day = `2026-01-${String(n).padStart(2, "0")}`;
      if (/^\d{4}-\d\d-\d\d$/.test(v)) return day;
      if (/^\d{4}-\d\d-\d\dT/.test(v)) return `${day}T09:00:00.000Z`;
      if (/^https?:\/\//.test(v)) return `https://example.com/${n}`;
      if (/^-?\d+(?:\.\d+)?$/.test(v)) return String(n * 10);
      return `${name} ${n}`;
    }
    if (Array.isArray(v)) return v.slice(0, MADE_UP).map((x, i) => walk(x, name, i + 1, true));
    if (typeof v !== "object" || v === null) return null;
    const keys = Object.keys(v), some = row ? keys : keys.filter((k, i) => said.has(k) || i < MADE_UP);
    return Object.fromEntries(some.map((k, i) => {
      const as = row || said.has(k) ? k : `Item ${i + 1}`;
      return [as, walk((v as Record<string, unknown>)[k], row || said.has(k) ? `${k.charAt(0).toUpperCase()}${k.slice(1)}` : "Item", row ? n : i + 1, false)];
    }));
  };
  const plain = sanitizeSample(value);
  return plain === undefined ? undefined : walk(plain, "Item", 1, false);
}

const VIEW_BUILDERS = ["bars", "line", "table", "list", "tree", "graph", "treemap", "code", "text"] as const;

export function detectViewKind(source: string, sample?: unknown): string | undefined {
  for (const kind of VIEW_BUILDERS) {
    if (new RegExp(`\\b${kind}\\s*\\(`).test(source)) return kind;
  }
  if (Array.isArray(sample) && sample.length > 0 && typeof sample[0] === "object" && sample[0] !== null) return "table";
  return undefined;
}

const usesWorkspaceFs = (source: string): boolean => /\bfs\s*\.\s*(?:files|read|git)\b/.test(source);

function buildExport(input: {
  kind: MoldableExportKind;
  title: string;
  source: string;
  about?: string;
  sample?: unknown;
  like?: unknown;
  back?: { view: string; params: Record<string, unknown> };
  now?: number;
  random?: () => number;
}): MoldableExport {
  const source = cleanSource(input.source).slice(0, EXPORT_LIMITS.source);
  const title = cleanLine(input.title, EXPORT_LIMITS.title) || (input.kind === "view" ? "Custom view" : input.kind === "page" ? "Notebook app" : "Moldable script");
  const sample = input.sample !== undefined ? sanitizeSample(input.sample) : madeUpLike(input.like, source);
  const compiledBody = compileMoldScriptBody(source);
  const viewKind = detectViewKind(source, sample);
  const about = input.about ? cleanLine(input.about, EXPORT_LIMITS.about) : undefined;
  const usesFs = usesWorkspaceFs(source);
  return {
    v: MOLDABLE_EXPORT_V,
    id: randomExportId(input.random),
    at: input.now ?? Date.now(),
    kind: input.kind,
    title,
    source,
    ...(compiledBody ? { compiledBody } : {}),
    ...(about ? { about } : {}),
    ...(sample !== undefined ? { sample } : {}),
    ...(viewKind ? { viewKind } : {}),
    ...(usesFs ? { usesFs: true } : {}),
    ...(input.back ? { back: input.back } : {}),
  };
}

/** Promotes a Play script into a Builder export payload. `sample` goes along as it is; of `like`, only the shape. */
export function exportFromScript(
  source: string,
  opts: { title?: string; sample?: unknown; like?: unknown; now?: number; random?: () => number } = {},
): MoldableExport {
  return buildExport({
    kind: "script",
    title: opts.title ?? scriptTitle(source),
    source,
    about: "Promoted from a Moldable script",
    sample: opts.sample,
    like: opts.like,
    back: { view: "main", params: { surface: "play" } },
    now: opts.now,
    random: opts.random,
  });
}

/** Promotes a local saved Moldable view (Tool) into a Builder export payload. `sample` and `like` as in `exportFromScript`. */
export function exportFromTool(
  tool: Pick<Tool, "id" | "title" | "source">,
  opts: { sample?: unknown; like?: unknown; now?: number; random?: () => number } = {},
): MoldableExport {
  return buildExport({
    kind: "view",
    title: tool.title,
    source: tool.source,
    about: `Promoted from the Moldable view “${cleanLine(tool.title, 60)}”`,
    sample: opts.sample,
    like: opts.like,
    back: { view: "main", params: { surface: "tools", toolId: tool.id } },
    now: opts.now,
    random: opts.random,
  });
}

/** Promotes a local Moldable notebook page's script snippets into a Builder export payload. */
export function exportFromPage(
  page: Pick<Page, "id" | "title" | "snippets">,
  opts: { sample?: unknown; now?: number; random?: () => number } = {},
): MoldableExport | null {
  const scripts = page.snippets.filter((s) => s.kind === "script" && s.source.trim());
  if (!scripts.length) return null;
  const source = scripts.map((s) => s.source.trim()).join("\n\n");
  const prose = page.snippets.find((s) => s.kind === "text" && s.source.trim())?.source;
  return buildExport({
    kind: "page",
    title: page.title || "Notebook app",
    source,
    about: prose ? cleanLine(prose.replace(/^#+\s*/gm, ""), EXPORT_LIMITS.about) : `Promoted from Moldable page “${cleanLine(page.title, 60)}”`,
    sample: opts.sample,
    back: { view: "main", params: { surface: "notebook", pageId: page.id } },
    now: opts.now,
    random: opts.random,
  });
}
