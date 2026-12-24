// Workspace-relative path helpers shared by the UI and the headless worker (no imports: bundled into worker.js).

/** The host expands this to the active workspace folder (manifest constraint `roots: ["${workspace}"]`). */
export const WORKSPACE = "${workspace}";

export const IGNORE_DIRS = new Set([".git", "node_modules", "target", "dist", "build", ".next", ".cache", "__pycache__", ".venv", ".DS_Store"]);

/** Normalise a person-/agent-supplied path to a clean relative path ("" = workspace root). Throws on anything that could escape. */
export function relPath(input: unknown): string {
  if (typeof input !== "string") throw new Error('"path" must be a string');
  let p = input.trim().replace(/\\/g, "/");
  if (p.startsWith(WORKSPACE)) p = p.slice(WORKSPACE.length);
  if (p.includes("\0")) throw new Error("path contains a NUL byte");
  if (/^[a-zA-Z]:/.test(p)) throw new Error('"path" must be relative to the workspace folder, not a drive path');
  if (p.startsWith("/") && p !== "/") {
    // "/src/a.ts" is accepted as workspace-relative; a real absolute path is the host's job to refuse.
    p = p.replace(/^\/+/, "");
  }
  const out: string[] = [];
  for (const seg of p.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") throw new Error('"path" must stay inside the workspace folder (no "..")');
    out.push(seg);
  }
  return out.join("/");
}

/** Path as sent to host.fs. */
export const toHostPath = (rel: string): string => (rel ? `${WORKSPACE}/${rel}` : WORKSPACE);

export const join = (dir: string, name: string): string => (dir ? `${dir}/${name}` : name);
export const dirname = (rel: string): string => rel.slice(0, Math.max(0, rel.lastIndexOf("/")));
export const basename = (rel: string): string => rel.slice(rel.lastIndexOf("/") + 1);
export const extname = (name: string): string => { const i = name.lastIndexOf("."); return i > 0 ? name.slice(i + 1).toLowerCase() : ""; };
export const isMarkdownPath = (path: string): boolean => /\.(md|markdown|mdx)$/i.test(path);

/**
 * For open files that share a name: the least of each one's folder that tells it from the others, by path ("client" and
 * "server" for two index.ts). A file whose name no other open file has is not in it.
 */
export function folderHints(paths: readonly string[]): Map<string, string> {
  const byName = new Map<string, string[]>();
  for (const p of new Set(paths)) byName.set(basename(p), [...(byName.get(basename(p)) ?? []), p]);
  const out = new Map<string, string>();
  for (const same of byName.values()) if (same.length > 1) for (const p of same) {
    const own = dirname(p).split("/");
    const end = (path: string, n: number) => dirname(path).split("/").slice(-n).join("/");
    let n = 1;
    while (n < own.length && same.some((o) => o !== p && end(o, n) === end(p, n))) n++;
    out.set(p, end(p, n) || "top folder");
  }
  return out;
}

/** Prose files soft-wrap (a sentence shouldn't need sideways scrolling in a narrow pane); code keeps its lines. */
export const wrapsLines = (path: string): boolean => /\.(md|markdown|mdx|txt|text)$/i.test(path);

export type Lang = "javascript" | "jsx" | "typescript" | "tsx" | "rust" | "markdown" | "json" | "css" | "html" | null;
export function langOf(name: string): Lang {
  switch (extname(name)) {
    case "js": case "mjs": case "cjs": return "javascript";
    case "jsx": return "jsx";
    case "ts": case "mts": case "cts": return "typescript";
    case "tsx": return "tsx";
    case "rs": return "rust";
    case "md": case "markdown": return "markdown";
    case "json": case "jsonc": case "webmanifest": return "json";
    case "css": return "css";
    case "html": case "htm": case "svg": case "xml": return "html";
    default: return null;
  }
}
export const LANG_LABEL: Record<string, string> = { javascript: "JavaScript", jsx: "JSX", typescript: "TypeScript", tsx: "TSX", rust: "Rust", markdown: "Markdown", json: "JSON", css: "CSS", html: "HTML" };

/** Kinds of file the Editor has no colours for, by their ending: still named in the status bar, not all called plain text. */
const KIND_LABEL: Record<string, string> = { py: "Python", rb: "Ruby", go: "Go", java: "Java", kt: "Kotlin", swift: "Swift", c: "C", h: "C", cc: "C++", cpp: "C++", hpp: "C++", cs: "C#", php: "PHP", lua: "Lua", sh: "Shell script", bash: "Shell script", zsh: "Shell script", sql: "SQL", scss: "SCSS", less: "Less", vue: "Vue", svelte: "Svelte", yaml: "YAML", yml: "YAML", toml: "TOML", csv: "CSV", log: "Log" };
export const kindLabel = (name: string, lang: Lang): string => (lang && LANG_LABEL[lang]) || KIND_LABEL[extname(name)] || "Plain text";

export const MAX_OPEN_BYTES = 2 * 1024 * 1024;
export const looksBinary = (text: string): boolean => text.includes("\0");

// ---------------------------------------------------------------- open.url (CONTRACT § 3.8)

/** The local path of a `file:` URL (`file:///Users/a/x.rs`, `file://localhost/…`), or null for anything else. */
export function fileUrlPath(url: unknown): string | null {
  if (typeof url !== "string" || !/^file:\/\//i.test(url)) return null;
  const rest = url.slice(7);
  const slash = rest.indexOf("/");
  if (slash < 0) return null;
  const host = rest.slice(0, slash);
  if (host && host.toLowerCase() !== "localhost") return null; // a file on another machine
  let path: string;
  try { path = decodeURIComponent(rest.slice(slash).split(/[?#]/)[0]!); } catch { return null; }
  if (/^\/[a-zA-Z]:\//.test(path)) path = path.slice(1); // file:///C:/x on Windows
  return path.includes("\0") ? null : path;
}

/**
 * Where an absolute path may sit inside the workspace folder named `rootName`: the part after each "/<rootName>/",
 * innermost first. The caller checks each against the real file (the host refuses anything outside the folder).
 */
export function relCandidates(abs: string, rootName: string): string[] {
  const p = abs.replace(/\\/g, "/");
  // Windows does not tell `C:\Users\Pat\Mini` from `c:\users\pat\mini`.
  const any = /^[a-zA-Z]:\//.test(p) || abs.startsWith("\\\\");
  const [text, marker] = any ? [p.toLowerCase(), `/${rootName.toLowerCase()}/`] : [p, `/${rootName}/`];
  const out: string[] = [];
  for (let i = text.lastIndexOf(marker); i >= 0; i = i === 0 ? -1 : text.lastIndexOf(marker, i - 1)) {
    try { const r = relPath(p.slice(i + marker.length)); if (r && !out.includes(r)) out.push(r); } catch { /* has .. */ }
  }
  return out;
}
