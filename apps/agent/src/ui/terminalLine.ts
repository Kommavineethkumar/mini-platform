// The one line a shell code block holds, as it would be put at a terminal's prompt. Pure. Nothing here runs anything.

const SHELLS = new Set(["sh", "bash", "zsh", "shell", "console", "fish", "shell-session", "shellsession"]);
/** The longest line the Terminal takes (the `open.terminal` hand-off). */
export const LINE_MAX = 2000;

/**
 * The command in a code block, or undefined when it is not one line for a prompt. Blocks marked as a shell's count, and an
 * unmarked single line that starts with a `$ ` prompt. Prompts and comment lines are left out, and a command carried over lines
 * with a backslash is one line. A block with more left than that (a script, a command with its output) is not offered, nor is
 * one with a character that would do something at a prompt or that a person could not see.
 */
export function terminalLine(code: string, lang = ""): string | undefined {
  if (code.length > LINE_MAX * 4) return undefined;
  const kind = /^[\w-]*/.exec(lang.trim().toLowerCase())?.[0] ?? "";
  if (kind ? !SHELLS.has(kind) : lang.trim() || !/^\s*\$ [^\n]*\s*$/.test(code)) return undefined;
  const left = code.replace(/\r\n/g, "\n").split("\n").map((l) => l.trim()).filter((l) => l && !/^#/.test(l));
  // A backslash inside single quotes is itself, so only a command without them is joined.
  const joined = left.length > 1 && !code.includes("'") ? left.join("\n").replace(/(?<!\\)\\\n/g, " ") : left.join("\n");
  const line = joined.replace(/^\$ +/, "").trim();
  return line && line !== "$" && line.length <= LINE_MAX && !line.endsWith("\\") && !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(line) ? line : undefined;
}
