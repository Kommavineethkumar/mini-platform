// Open the code for this part (Labs, `labsPartCode`): the pure half. A person building a page presses a part of it in the Browser,
// and the Editor opens the lines that draw it. What a page answers is untrusted: `readPart` is the one place it becomes a
// `PagePart`, every string is one line, cut and without control characters, and a file it names is only a name to look for: the
// Editor opens nothing outside the workspace folder (apps/editor/src/frompage).
import { onThisComputer } from "../core/onThisComputer";
import { parseUrl } from "../core/url";

/** What the Editor gets (`params.part`): how the page names one of its parts. Nothing the person typed, and no picture. */
export interface PagePart {
  v: 1;
  /** The page, without its query: "http://localhost:5173/pricing". */
  url: string;
  tag: string;
  id?: string;
  classes?: string[];
  text?: string;
  attrs?: Record<string, string>;
  /** The elements it stands in, the nearest first. */
  up?: { tag: string; id?: string; classes?: string[] }[];
  /** The components it is in, the nearest first. */
  parts?: string[];
  /** The file a development build says draws it. */
  file?: { path: string; line?: number; column?: number };
  /** Where it stands on the page, in page px, for the Editor's small map of it. */
  rect?: { x: number; y: number; w: number; h: number };
  view?: { w: number; h: number };
}

const RAW_MAX = 8000;
/** One line of at most `max` characters: no control, zero-width or direction marks, never half of a pair. */
function line(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  const flat = v.slice(0, RAW_MAX).replace(/\s+/g, " ").replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, "").trim();
  return flat.length <= max ? flat : flat.slice(0, max).replace(/[\ud800-\udbff]$/, "");
}
const TAG = /^[a-z][a-z0-9-]{0,40}$/;
const ATTRS: readonly string[] = ["data-testid", "data-test-id", "data-test", "data-cy", "data-qa", "aria-label", "placeholder", "alt", "title", "name", "href", "src", "for"];
const SECRET = /(token|api[_-]?key|secret|session_?id|csrf|passw(or)?d|bearer\s)/i;
const num = (v: unknown, lo: number, hi: number): number | undefined => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : undefined);
const whole = (v: unknown): number | undefined => (typeof v === "number" && Number.isInteger(v) && v >= 1 && v < 10_000_000 ? v : undefined);

const classList = (v: unknown): string[] => [...new Set((typeof v === "string" ? v.slice(0, RAW_MAX) : "").split(/\s+/).filter((c) => c && c.length <= 80 && !/[\p{Cc}\p{Cf}"'`<>]/u.test(c)))].slice(0, 16);

function namesOf(raw: unknown): { tag: string; id?: string; classes?: string[] } | null {
  const r = raw as { tag?: unknown; id?: unknown; classes?: unknown } | null;
  const tag = line(r?.tag, 41).toLowerCase();
  if (!TAG.test(tag)) return null;
  const id = line(r?.id, 100), classes = classList(r?.classes);
  return { tag, ...(id ? { id } : {}), ...(classes.length ? { classes } : {}) };
}

/** An address or a file as the page's own code writes it: the path, without the query, and the site only when it is another one. */
function linkOf(v: string): string {
  if (/^(?:data|blob|javascript):/i.test(v)) return "";
  return (v.split(/[?#]/)[0] ?? "").trim();
}

/**
 * The file a build names, as a path to look for. Bundlers write it many ways: "webpack://app/./src/Hero.jsx",
 * "turbopack:///[project]/app/page.tsx", "/@fs/Users/me/app/src/Hero.tsx", "file:///…", or "Hero.tsx" beside the served file.
 */
export function builtFrom(file: string, base = ""): string {
  let f = file.replace(/[?#].*$/, "").replace(/\\/g, "/");
  if (/^(?:webpack|turbopack|rsc|webpack-internal):/i.test(f)) {
    f = f.replace(/^[a-z-]+:\/*/i, "").replace(/^.*?\[project\]\//, "").replace(/^(?:[^/]*\/)?\.\//, "").replace(/^\([^)]*\)\/\.?\/?/, "");
  } else if (/^file:/i.test(f)) f = f.replace(/^file:\/*/i, "/").replace(/^\/([a-z]:\/)/i, "$1");
  else if (/^https?:/i.test(f)) { try { f = new URL(f).pathname; } catch { return ""; } }
  // A name beside the served file, or above it.
  else if (base && !f.startsWith("/") && !/^[a-z]:\//i.test(f)) f = `${base.replace(/[^/]*$/, "")}${f}`;
  try { f = decodeURIComponent(f); } catch { /* a plain % in a name */ }
  f = f.replace(/^\/@fs\//, "/");
  const full = f.startsWith("/"), out: string[] = [];
  for (const p of f.split("/")) { if (!p || p === ".") continue; if (p === "..") out.pop(); else out.push(p); }
  return out.length ? `${full ? "/" : ""}${out.join("/")}` : "";
}

/** "src/Hero.tsx:42:7" and "src/Hero.tsx:42" and "src/Hero.tsx", as a file and a place in it. */
function placeIn(v: string): { path: string; line?: number; column?: number } | null {
  const m = /^(.*?)(?::(\d+))?(?::(\d+))?:?$/.exec(v), path = builtFrom(m?.[1] ?? "");
  if (!path || /\/node_modules\//.test(path)) return null;
  const l = whole(Number(m?.[2])), c = whole(Number(m?.[3]));
  return { path, ...(l ? { line: l, ...(c ? { column: c } : {}) } : {}) };
}

/** A page's answer as the part the Editor looks for. Null when it says nothing to look with. */
export function readPart(raw: unknown, address: string): PagePart | null {
  const r = raw as { text?: unknown; attrs?: unknown; up?: unknown; parts?: unknown; file?: unknown; mapped?: { file?: unknown; base?: unknown; line?: unknown; col?: unknown }; rect?: Record<string, unknown>; view?: Record<string, unknown> } | null;
  const own = r && typeof r === "object" ? namesOf(r) : null, u = parseUrl(address);
  if (!r || !own || !u || !onThisComputer(address)) return null;
  const attrs: Record<string, string> = {};
  for (const k of ATTRS) {
    const said = line((r.attrs as Record<string, unknown> | undefined)?.[k], 200), v = k === "href" || k === "src" ? linkOf(said) : said;
    if (v && !SECRET.test(v)) attrs[k] = v;
  }
  const up = (Array.isArray(r.up) ? r.up : []).slice(0, 4).map(namesOf).filter((x) => x !== null);
  const parts = (Array.isArray(r.parts) ? r.parts : []).map((p) => line(p, 60)).filter((p) => /^[A-Z][\w$]*$/.test(p)).slice(0, 5);
  let file = placeIn(line(r.file, 1000));
  const m = r.mapped;
  if (!file && m && typeof m === "object") {
    const path = builtFrom(line(m.file, 1000), line(m.base, 1000)), l = whole(m.line), c = whole(m.col);
    if (path && !/(?:^|\/)node_modules\//.test(path)) file = { path, ...(l ? { line: l, ...(c ? { column: c } : {}) } : {}) };
  }
  const text = line(r.text, 160);
  const b = r.rect, w = num(r.view?.w, 1, 20_000), h = num(r.view?.h, 1, 20_000);
  const x = num(b?.x, -1e6, 1e6), y = num(b?.y, -1e6, 1e6), bw = num(b?.w, 0, 1e6), bh = num(b?.h, 0, 1e6);
  return {
    v: 1, url: `${u.protocol}//${u.host}${u.pathname}`, ...own,
    ...(text && !SECRET.test(text) ? { text } : {}),
    ...(Object.keys(attrs).length ? { attrs } : {}), ...(up.length ? { up } : {}), ...(parts.length ? { parts } : {}), ...(file ? { file } : {}),
    ...(w && h && x !== undefined && y !== undefined && bw !== undefined && bh !== undefined ? { rect: { x, y, w: bw, h: bh }, view: { w, h } } : {}),
  };
}
