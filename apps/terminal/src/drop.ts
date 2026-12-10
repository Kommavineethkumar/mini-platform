// Drop files to paste paths (APP-TERM-12; Labs `labsTermDrop`). Pure: no DOM beyond reading a DataTransfer-like object, no SDK.
// A drop yields paths only: a native `path` on a dropped File (hosts that expose one), `file://` URLs in `text/uri-list`
// (WebKitGTK, and Mini's own drags such as a finished download), or `text/plain` made only of `file://` URLs. A File's
// contents are never read. The paths are quoted for the session's shell and joined by spaces; the caller pastes them through
// the normal paste path (bracketed paste, the multi-line question), never followed by Enter.
import type { OsKind } from "./settings";

export type ShellKind = "posix" | "fish" | "powershell" | "cmd";

/** What a drop carried. `skipped` counts items with no usable path on this computer (a picture from a page, a file the engine
 * gives no path for, a path with control characters). `text` is set only for a plain text drop, with no files in it. */
export interface Dropped { paths: string[]; skipped: number; text: string | null }

export interface DropData {
  getData(type: string): string;
  readonly files?: ArrayLike<File> | null;
  readonly items?: ArrayLike<{ kind: string }> | null;
  readonly types?: readonly string[] | ArrayLike<string> | null;
}

/** Bare words that need no quotes in sh-like shells and fish; a leading - (an option) or = (zsh's =cmd) still gets them. */
const BARE = (p: string) => /^[A-Za-z0-9_@%+=:,./-]+$/.test(p) && !/^[-=]/.test(p);

const fileName = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";

/** The shell a session runs, from the program the host reports (`/bin/zsh`, `C:\…\pwsh.exe`); unknown: the platform's usual one. */
export function shellKind(shell: string | undefined | null, os: OsKind): ShellKind {
  const name = fileName(String(shell ?? "").trim()).toLowerCase().replace(/\.exe$/, "");
  if (name === "fish") return "fish";
  if (name === "pwsh" || name === "powershell" || name === "powershell_ise") return "powershell";
  if (name === "cmd") return "cmd";
  if (name) return "posix";
  return os === "win" ? "powershell" : "posix";
}

/** `file:///Users/me/a%20b.txt` → `/Users/me/a b.txt`; `file:///C:/x` → `C:/x`; `file://server/share/x` → `//server/share/x`. */
export function fileUrlToPath(url: string): string | null {
  const s = url.trim();
  if (!/^file:\/\//i.test(s)) return null;
  try {
    const u = new URL(s);
    let p = decodeURIComponent(u.pathname);
    if (/^\/[A-Za-z]:[\\/]/.test(p)) p = p.slice(1); // Windows drive
    if (u.host && u.host !== "localhost") p = `//${u.host}${p}`; // UNC share
    return p && p !== "/" ? p : null;
  } catch { return null; }
}

const lines = (s: string) => s.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));

/** Every `file://` path in a `text/uri-list` (comments start with #); other URLs are left out. */
export function uriListPaths(list: string): string[] {
  const out: string[] = [];
  for (const l of lines(list)) { const p = fileUrlToPath(l); if (p) out.push(p); }
  return out;
}

/** A path with a control character (a newline in a name, say) cannot be pasted as one word: the paste path strips them. */
const hasControl = (s: string): boolean => {
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c < 0x20 || (c >= 0x7f && c <= 0x9f)) return true; }
  return false;
};

function safeGet(dt: DropData, type: string): string {
  try { return dt.getData(type) ?? ""; } catch { return ""; }
}

const typesOf = (dt: DropData): string[] => { try { return Array.from(dt.types ?? []); } catch { return []; } };
const fileItems = (dt: DropData): number => { try { return dt.items ? Array.from(dt.items).filter((i) => i.kind === "file").length : 0; } catch { return 0; } };

/** Read a drop. Only names and URLs are looked at: a File's contents are never read. */
export function readDropped(dt: DropData | null | undefined): Dropped {
  if (!dt) return { paths: [], skipped: 0, text: null };
  const files = Array.from(dt.files ?? []);
  const fileCount = Math.max(files.length, fileItems(dt));
  const paths: string[] = [];
  let bad = 0;
  const add = (p: string | null | undefined) => {
    if (!p) return;
    if (hasControl(p)) { bad++; return; }
    if (!paths.includes(p)) paths.push(p);
  };
  for (const f of files) {
    const native = (f as File & { path?: unknown }).path;
    if (typeof native === "string") add(native);
  }
  for (const p of uriListPaths(safeGet(dt, "text/uri-list"))) add(p);
  const plain = safeGet(dt, "text/plain");
  if (!paths.length && !bad) {
    const ls = lines(plain);
    if (ls.length && ls.every((l) => /^file:\/\//i.test(l))) for (const l of ls) add(fileUrlToPath(l));
  }
  if (paths.length) return { paths, skipped: Math.max(bad, fileCount - paths.length, 0), text: null };
  if (fileCount || bad) return { paths: [], skipped: Math.max(fileCount, bad), text: null };
  if (plain) return { paths: [], skipped: 0, text: plain };
  // A link or a picture that came with no text: nothing to paste.
  return { paths: [], skipped: typesOf(dt).length ? 1 : 0, text: null };
}

/** What the drop indicator says while something is dragged over a pane, or null when the drag carries nothing to paste. */
export function dragLabel(dt: Pick<DropData, "items" | "types"> | null | undefined): string | null {
  if (!dt) return null;
  const types = typesOf(dt as DropData);
  const files = fileItems(dt as DropData);
  if (files || types.includes("Files")) return files > 1 ? "Drop to paste paths" : "Drop to paste path";
  if (types.includes("text/uri-list")) return "Drop to paste";
  if (types.includes("text/plain")) return "Drop to paste text";
  return null;
}

/** Windows shells take backslashes: `C:/Users/x` → `C:\Users\x`, `//server/share` → `\\server\share`. */
function windowsSlashes(p: string): string {
  return /^[A-Za-z]:\//.test(p) || /^\/\/[^/]/.test(p) ? p.replace(/\//g, "\\") : p;
}

/** One path as one word for the shell, or null when that shell cannot take it safely. */
export function quoteFor(path: string, kind: ShellKind): string | null {
  if (!path || hasControl(path)) return null;
  switch (kind) {
    case "posix":
      // Single quotes keep everything literal in sh, bash, zsh and ksh (no $, `, !, globs); a ' is closed, escaped, reopened.
      return BARE(path) ? path : `'${path.replace(/'/g, `'\\''`)}'`;
    case "fish":
      // In fish only \ and ' are special inside single quotes.
      return BARE(path) ? path : `'${path.replace(/[\\']/g, "\\$&")}'`;
    case "powershell": {
      // Single quotes are literal; a quote is doubled. PowerShell also takes the curly single quotes as quotes.
      const p = windowsSlashes(path);
      return /^[A-Za-z0-9_.\\/:-]+$/.test(p) && !p.startsWith("-") ? p : `'${p.replace(/['‘’‚‛]/g, "$&$&")}'`;
    }
    case "cmd": {
      // cmd has no escape inside double quotes, and a " cannot be in a Windows file name; % and ! may still expand there.
      const p = windowsSlashes(path);
      if (p.includes('"')) return null;
      return /[\s&()[\]{}^=;!'+,`~%<>|]/.test(p) ? `"${p}"` : p;
    }
  }
}

export interface DropPlan {
  /** What to paste, or null for nothing. */
  text: string | null;
  /** A short line for the person, or null to say nothing (a plain text drop is just a paste). */
  note: string | null;
}

/** Turn a drop into what is pasted at the prompt and what the person is told. Never adds Enter. */
export function dropPlan(d: Dropped, kind: ShellKind): DropPlan {
  const words: string[] = [];
  let left = d.skipped;
  for (const p of d.paths) { const q = quoteFor(p, kind); if (q) words.push(q); else left++; }
  const leftOut = left === 0 ? "" : left === 1 ? " · 1 item had no file path here and was left out" : ` · ${left} items had no file path here and were left out`;
  if (words.length) {
    const head = words.length === 1 ? "Path pasted, quoted for the shell" : `${words.length} paths pasted, quoted for the shell`;
    return { text: words.join(" "), note: head + leftOut };
  }
  if (d.text) return { text: d.text, note: null };
  if (left > 1) return { text: null, note: "Nothing pasted: those items have no file path on this computer" };
  if (left === 1) return { text: null, note: "Nothing pasted: that has no file path on this computer" };
  return { text: null, note: "Nothing to paste from that drop" };
}
