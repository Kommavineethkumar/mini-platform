// The commands a shell code block holds, or one line of text, as they would be put at a terminal's prompt. Pure. Nothing here runs anything.

const SHELLS = new Set(["sh", "bash", "zsh", "shell", "console", "fish", "shell-session", "shellsession"]);
/** The longest line the Terminal takes (the `open.terminal` hand-off). */
export const LINE_MAX = 2000;

/** One line the Terminal takes: not too long, and nothing in it a person could not see. */
const fits = (line: string): boolean => !!line && line !== "$" && line.length <= LINE_MAX && !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(line);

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
  return fits(line) && !line.endsWith("\\") ? line : undefined;
}

/** More commands than this are a script to read, not steps to go through. */
const MAX_STEPS = 20;
const PROMPT = /^\s*\$ +/;

/** `line` without the comment at its end. `open`: a quote it begins does not close on it, or it goes on after a backslash. */
function read(line: string): { text: string; open: "quote" | "next" | null } {
  let quote = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\" && quote !== "'") { if (i === line.length - 1) return { text: line.slice(0, i), open: quote ? "quote" : "next" }; i++; }
    else if (quote) { if (c === quote) quote = ""; }
    else if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "#" && (i === 0 || /\s/.test(line[i - 1]))) return { text: line.slice(0, i).trimEnd(), open: null };
  }
  return { text: line.trimEnd(), open: quote ? "quote" : null };
}

/** It waits for more lines, or is a part of something longer: a heredoc, a pipe with nothing after it, a loop or a function over lines. */
function partOfMore(line: string): boolean {
  return /(?<!<)<<(?!<)|(?:\||&&|[{(])$/.test(line) || /^(?:do|done|then|else|elif|fi|esac)\b|^[)}]/.test(line)
    || (/^(?:if|for|while|until|case|select)\b/.test(line) && !/\b(?:fi|done|esac)\b/.test(line)) || /^(?:function\s+)?[\w-]+\s*\(\)\s*$/.test(line);
}

/** The command on one line of text, without a `$ ` prompt before it and a comment after it. Undefined when it is not one that can wait at a prompt. */
export function commandOf(text: string): string | undefined {
  const line = text.trim();
  if (/\n/.test(line)) return undefined;
  const { text: command, open } = read(line.replace(PROMPT, "").trim());
  return !open && fits(command) && !partOfMore(command) ? command : undefined;
}

/** Whether a block, or a file, of this kind holds shell commands. */
export const isShell = (lang: string): boolean => SHELLS.has(/^[\w-]*/.exec(lang.trim().toLowerCase())?.[0] ?? "");

/**
 * The commands of a code block one by one, in their order. A block marked as a shell's counts, and an unmarked one that starts with a
 * `$ ` prompt. Where there are prompts, only the lines after one are commands: the rest is what they printed. Comments are left out.
 * It is all of them or none: when one is not a line for a prompt (a script, a loop over lines, a hidden character), a person who
 * goes through the rest would miss a step.
 */
export function shellCommands(code: string, lang = ""): string[] {
  if (code.length > LINE_MAX * 4 || /^\s*#!/.test(code)) return [];
  const lines = code.replace(/\r\n/g, "\n").split("\n");
  const prompts = lines.some((l) => PROMPT.test(l));
  if (lang.trim() ? !isShell(lang) : !PROMPT.test(lines.find((l) => l.trim()) ?? "")) return [];
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (prompts && !PROMPT.test(lines[i])) continue;
    let line = lines[i].replace(PROMPT, "").trim(), said = read(line);
    while (said.open === "next" && i + 1 < lines.length) {
      line = `${said.text.trimEnd()} ${lines[++i].replace(/^\s*> /, "").trim()}`;
      said = read(line);
    }
    if (!said.text && !said.open) continue;
    if (said.open || !fits(said.text) || partOfMore(said.text)) return [];
    out.push(said.text);
  }
  // A session's text with no prompt in it: nothing says which lines were typed.
  if (!prompts && out.length > 1 && /^(?:console|shell-?session)\b/i.test(lang.trim())) return [];
  return out.length <= MAX_STEPS ? out : [];
}
