// Shell integration, pure parts: OSC 133 (prompt/command marks, FinalTerm protocol), OSC 7 (current folder) and the
// `path:line[:col]` links in output. live.ts hooks these into xterm's parser and link provider.
import { isWindowsPath, tidyPath } from "@mini/kit/src/nativePath";

export type Mark =
  | { kind: "promptStart" } // A
  | { kind: "commandStart" } // B: the prompt ended, typing starts
  | { kind: "commandExecuted" } // C: Enter was pressed, output follows
  | { kind: "commandFinished"; exitCode: number | null }; // D[;code]

/** Parse the payload of an OSC 133 sequence (what comes after `133;`). */
export function parseOsc133(data: string): Mark | null {
  const [cmd, ...rest] = data.split(";");
  switch (cmd) {
    case "A": return { kind: "promptStart" };
    case "B": return { kind: "commandStart" };
    case "C": return { kind: "commandExecuted" };
    case "D": {
      const n = rest[0] !== undefined && /^-?\d+$/.test(rest[0]) ? Number(rest[0]) : null;
      return { kind: "commandFinished", exitCode: n };
    }
    default: return null;
  }
}

/** The folder in an OSC 7 payload (`file://host/path`, percent-encoded). Only local-looking hosts are accepted. */
export function parseOsc7(data: string, localHost = ""): string | null {
  const m = /^file:\/\/([^/]*)(\/.*)$/.exec(data.trim());
  if (!m) return null;
  const host = m[1]!.toLowerCase();
  if (host && host !== "localhost" && localHost && host !== localHost.toLowerCase()) return null;
  try { return tidyPath(decodeURIComponent(m[2]!)); } catch { return null; }
}

/** One finished command, as the view tracks it for "jump to previous prompt" and failure markers. */
export interface CommandRecord { line: number; exitCode: number | null; at: number }

/** Follow marks into a list of commands (by buffer line). The newest 500 are kept. */
export class CommandMarks {
  readonly commands: CommandRecord[] = [];
  /** Buffer line of the current prompt, while a prompt is shown. */
  promptLine: number | null = null;
  running = false;
  lastExit: number | null = null;

  feed(m: Mark, line: number, now = Date.now()): CommandRecord | null {
    switch (m.kind) {
      case "promptStart": this.promptLine = line; this.running = false; return null;
      case "commandStart": return null;
      case "commandExecuted": this.running = true; return null;
      case "commandFinished": {
        const wasRunning = this.running;
        this.running = false;
        // A D right after a prompt with nothing run (empty Enter) still reports the previous code: not a new command.
        if (!wasRunning && this.promptLine === null) return null;
        this.lastExit = m.exitCode;
        const rec = { line: this.promptLine ?? line, exitCode: m.exitCode, at: now };
        this.commands.push(rec);
        if (this.commands.length > 500) this.commands.splice(0, this.commands.length - 500);
        this.promptLine = null;
        return rec;
      }
    }
  }

  /** The prompt line before (`-1`) or after (`1`) `line`, for jumping between commands. */
  jump(line: number, dir: 1 | -1, current: number | null = this.promptLine): number | null {
    const lines = [...this.commands.map((c) => c.line), ...(current !== null ? [current] : [])].sort((a, b) => a - b);
    if (dir === -1) { for (let i = lines.length - 1; i >= 0; i--) if (lines[i]! < line) return lines[i]!; return null; }
    for (const l of lines) if (l > line) return l;
    return null;
  }
}

/** The prompt line to jump to from `from` (the top of the viewport) in a direction, or null at the end. */
export function jumpTarget(lines: number[], from: number, dir: 1 | -1): number | null {
  const sorted = [...lines].sort((a, b) => a - b);
  if (dir === -1) { for (let i = sorted.length - 1; i >= 0; i--) if (sorted[i]! < from) return sorted[i]!; return null; }
  for (const l of sorted) if (l > from) return l;
  return null;
}

// ------------------------------------------------------------------ file:line links

export interface FileLink { start: number; end: number; path: string; line?: number; col?: number }

// A path with a slash or a file extension, then :line[:col] or (line[,col]). URLs are left to the web-links addon.
const FILE_RE = /(?<![\w./~-])((?:~|\.{1,2})?\/?(?:[\w@.+-]+\/)*[\w@+-][\w@.+-]*\.[A-Za-z][\w]{0,9})(?::(\d+)(?::(\d+))?|\((\d+)(?:,\s*(\d+))?\))?/g;

// The same on Windows: either slash, and a drive in front (`C:\Users\pat\app.ts:12:4`, `src\main.rs:3`).
const FILE_RE_WIN = /(?<![\w.\\/~-])((?:[A-Za-z]:(?=[\\/])|~|\.{1,2})?[\\/]?(?:[\w@.+-]+[\\/])*[\w@+-][\w@.+-]*\.[A-Za-z][\w]{0,9})(?::(\d+)(?::(\d+))?|\((\d+)(?:,\s*(\d+))?\))?/g;

/** `path:line[:col]` references in one line of output (`src/a.ts:12:4`, `./x.py:3`, `/abs/f.rs(10,2)`, `lib/mod.go`). */
export function findFileLinks(text: string, opts: { requireLine?: boolean; windows?: boolean } = {}): FileLink[] {
  const out: FileLink[] = [];
  const re = opts.windows ? FILE_RE_WIN : FILE_RE;
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const path = m[1]!;
    const before = text.slice(Math.max(0, m.index - 3), m.index);
    if (/:\/\/?$/.test(before) || /^\w+:\/\//.test(text.slice(m.index))) continue; // part of a URL
    const lineS = m[2] ?? m[4];
    const colS = m[3] ?? m[5];
    if (opts.requireLine !== false && !lineS && !/[\\/]/.test(path)) continue; // a bare "foo.txt" without a line is too noisy
    if (/^\d+(\.\d+)+$/.test(path)) continue; // version numbers like 1.2.3
    out.push({ start: m.index, end: m.index + m[0].length, path, ...(lineS ? { line: Number(lineS) } : {}), ...(colS ? { col: Number(colS) } : {}) });
  }
  return out;
}

/** Resolve a link's path against the session's folder and home. */
export function resolvePath(path: string, cwd: string, home = ""): string {
  if (isWindowsPath(path) || isWindowsPath(cwd)) return resolveWindows(path, tidyPath(cwd), home);
  if (path.startsWith("~/") && home) return home.replace(/\/+$/, "") + path.slice(1);
  if (path.startsWith("/")) return normalize(path);
  return normalize(`${cwd.replace(/\/+$/, "")}/${path}`);
}

/** The same for a session whose folder has a drive or a share: either slash in what was printed, backslashes in the answer. */
function resolveWindows(path: string, cwd: string, home: string): string {
  const full = isWindowsPath(path) ? path
    : /^~[\\/]/.test(path) && home ? `${home}\\${path.slice(2)}`
    : /^[\\/]/.test(path) ? `${/^(?:[A-Za-z]:|\\\\[^\\]+\\[^\\]+)/.exec(cwd)?.[0] ?? ""}\\${path.slice(1)}`
    : `${cwd}\\${path}`;
  const s = tidyPath(full);
  const root = /^(?:[A-Za-z]:\\|\\\\[^\\]+\\[^\\]+\\?)/.exec(s)?.[0] ?? "";
  const parts: string[] = [];
  for (const seg of s.slice(root.length).split("\\")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop(); else parts.push(seg);
  }
  return `${root.replace(/\\?$/, "\\")}${parts.join("\\")}`;
}

function normalize(p: string): string {
  const parts: string[] = [];
  for (const s of p.split("/")) {
    if (!s || s === ".") continue;
    if (s === "..") parts.pop(); else parts.push(s);
  }
  return "/" + parts.join("/");
}
