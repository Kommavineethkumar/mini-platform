// Shell integration, pure parts: OSC 133 (prompt/command marks, FinalTerm protocol), OSC 7 (current folder) and the
// `path:line[:col]` links in output. live.ts hooks these into xterm's parser and link provider.
import { tidyPath } from "@mini/kit/src/nativePath";
import { resolvePath } from "@mini/kit/src/resolvePath";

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
  const host = m[1].toLowerCase();
  if (host && host !== "localhost" && localHost && host !== localHost.toLowerCase()) return null;
  try { return tidyPath(decodeURIComponent(m[2])); } catch { return null; }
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
    if (dir === -1) { for (let i = lines.length - 1; i >= 0; i--) if (lines[i] < line) return lines[i]; return null; }
    for (const l of lines) if (l > line) return l;
    return null;
  }
}

/** The prompt line to jump to from `from` (the top of the viewport) in a direction, or null at the end. */
export function jumpTarget(lines: number[], from: number, dir: 1 | -1): number | null {
  const sorted = [...lines].sort((a, b) => a - b);
  if (dir === -1) { for (let i = sorted.length - 1; i >= 0; i--) if (sorted[i] < from) return sorted[i]; return null; }
  for (const l of sorted) if (l > from) return l;
  return null;
}

// ------------------------------------------------------------------ file:line links

export interface FileLink { start: number; end: number; path: string; line?: number; col?: number }

// A path with a slash or a file extension, then its line: `:12:4`, `(12,4)`, `#L12`, or in words (`", line 12`, ` on line 12`).
// Letters of every language are letters, and a folder may have brackets of its own (`app/[id]/page.tsx`, `app/(shop)/page.tsx`): cut
// at one, the rest read as a path from the top of the disk. URLs are left to the web-links addon.
const W = String.raw`\p{L}\p{N}\p{M}_`;
const PART = String.raw`(?:[${W}@.+$-]|\[{1,2}[${W}.=-]+\]{1,2}|\([${W}.-]+\)(?=[${W}\[@./\\-]))`;
/** Files known by a whole name are only taken with a line. */
const NAME = String.raw`(?:(?:[${W}@+$]|\[{1,2}[${W}.=-]+\]{1,2})${PART}*\.[A-Za-z]\w{0,9}|(?:(?:GNU)?[Mm]ake|Docker|Container|[Jj]ust|Rake|Gem|Proc|Jenkins|Vagrant)file(?=:\d))`;
const AT_LINE = String.raw`(?::(\d+)(?::(\d+))?|\((\d+)(?:,\s*(\d+))?\)|#L(\d+)|["']?,? (?:on )?line (\d+))?`;
const FILE_RE = new RegExp(String.raw`(?<![${W}./~$@+\])-])((?:~|\.{1,2})?\/?(?:${PART}+\/)*${NAME})${AT_LINE}`, "gu");

// The same on Windows: either slash, and a drive in front (`C:\Users\pat\app.ts:12:4`, `src\main.rs:3`).
const FILE_RE_WIN = new RegExp(String.raw`(?<![${W}.\\/~$@+\])-])((?:[A-Za-z]:(?=[\\/])|~|\.{1,2})?[\\/]?(?:${PART}+[\\/])*${NAME})${AT_LINE}`, "gu");

/** The part of the shell's folder that a path pattern can't read (`/Users/pat/My Project`), up to its last such name; "" when it reads all of it. */
const oddFolder = (cwd: string): string => new RegExp(String.raw`^.*[^${W}@.+$\\/:-][^\\/]*(?=[\\/]|$)`, "u").exec(cwd)?.[0] ?? "";

/**
 * `path:line[:col]` references in one line of output (`src/a.ts:12:4`, `./x.py:3`, `/abs/f.rs(10,2)`, `lib/mod.go`, `File "a.py", line 3`).
 * `cwd`: the shell's folder. A full path that starts with it is read whole, spaces in its names and all.
 */
export function findFileLinks(text: string, opts: { requireLine?: boolean; windows?: boolean; cwd?: string } = {}): FileLink[] {
  const out: FileLink[] = [];
  const odd = oddFolder(opts.cwd ?? "");
  // Letters stand in for what the pattern stops at, one for one, so every place in the text stays.
  const read = odd && text.includes(odd) ? text.replaceAll(odd, () => odd.replace(/[^\\/:A-Za-z]/g, "_")) : text;
  const re = opts.windows ? FILE_RE_WIN : FILE_RE;
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(read))) {
    const path = text.slice(m.index, m.index + (m[1] ?? "").length);
    const before = text.slice(Math.max(0, m.index - 3), m.index);
    if (/:\/\/?$/.test(before) || /^\w+:\/\//.test(text.slice(m.index))) continue; // part of a URL
    const lineS = m[2] ?? m[4] ?? m[6] ?? m[7];
    const colS = m[3] ?? m[5];
    if (opts.requireLine !== false && !lineS && !/[\\/]/.test(path)) continue; // a bare "foo.txt" without a line is too noisy
    if (/^\d+(\.\d+)+$/.test(path)) continue; // version numbers like 1.2.3
    out.push({ start: m.index, end: m.index + m[0].length, path, ...(lineS ? { line: Number(lineS) } : {}), ...(colS ? { col: Number(colS) } : {}) });
  }
  return out;
}

export { resolvePath };
