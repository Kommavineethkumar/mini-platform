// Labs: Say what you want done. What the field finds by itself, with no model: the person's own commands and snippets, then a short
// list of everyday tasks in words. Pure: no DOM, no SDK.
import { CATALOGUE, WINDOWS_CATALOGUE, riskOf } from "../copilot";
import type { Snippet } from "../profiles";
import type { OsKind } from "../settings";
import { commandLine } from "./line";

/** An everyday task and the command for it. Only ones that need no name filled in, so each can be read and run as it is. */
interface Task { say: string; unix?: string; mac?: string; linux?: string; ps?: string; cmd?: string }

const TASKS: readonly Task[] = [
  { say: "Find files bigger than 100 MB here", unix: "find . -type f -size +100M", ps: "Get-ChildItem -Recurse -File | Where-Object Length -gt 100MB" },
  { say: "Find files changed in the last day", unix: "find . -type f -mtime -1", ps: "Get-ChildItem -Recurse -File | Where-Object LastWriteTime -gt (Get-Date).AddDays(-1)" },
  { say: "Show the largest folders here, biggest last", unix: "du -sh -- */ | sort -h" },
  { say: "Show how much disk space is free", unix: "df -h", ps: "Get-PSDrive -PSProvider FileSystem" },
  { say: "Count the files in this folder and below", unix: "find . -type f | wc -l", ps: "(Get-ChildItem -Recurse -File).Count" },
  { say: "List files by date, newest first", unix: "ls -lt", ps: "Get-ChildItem | Sort-Object LastWriteTime -Descending", cmd: "dir /o-d" },
  { say: "List files by size, largest first", unix: "ls -lS", ps: "Get-ChildItem -File | Sort-Object Length -Descending", cmd: "dir /o-s" },
  { say: "Show hidden files too", unix: "ls -la", ps: "Get-ChildItem -Force", cmd: "dir /a" },
  { say: "Show which programs are listening on a port", mac: "lsof -nP -iTCP -sTCP:LISTEN", linux: "ss -ltnp", ps: "Get-NetTCPConnection -State Listen", cmd: "netstat -ano" },
  { say: "Show the programs using the most memory", mac: "top -o mem", linux: "ps aux --sort=-%mem | head", ps: "Get-Process | Sort-Object WorkingSet -Descending | Select-Object -First 10" },
  { say: "Show this computer's network address", mac: "ipconfig getifaddr en0", linux: "ip -brief address", ps: "ipconfig", cmd: "ipconfig" },
  { say: "Find empty files here", unix: "find . -type f -empty" },
  { say: "Show the last commits, one per line", unix: "git log --oneline -20", ps: "git log --oneline -20", cmd: "git log --oneline -20" },
  { say: "Show what changed in the last commit", unix: "git show --stat", ps: "git show --stat", cmd: "git show --stat" },
  { say: "Undo the last commit and keep the changes", unix: "git reset --soft HEAD~1", ps: "git reset --soft HEAD~1", cmd: "git reset --soft HEAD~1" },
  { say: "Unstage everything and keep the changes", unix: "git restore --staged .", ps: "git restore --staged .", cmd: "git restore --staged ." },
  { say: "Show branches, last used first", unix: "git branch --sort=-committerdate", ps: "git branch --sort=-committerdate", cmd: "git branch --sort=-committerdate" },
  { say: "Show which branch I am on", unix: "git branch --show-current", ps: "git branch --show-current", cmd: "git branch --show-current" },
  { say: "Discard changes I have not committed", unix: "git restore .", ps: "git restore .", cmd: "git restore ." },
];

export type ShellFamily = "unix" | "powershell" | "cmd";

export interface Match {
  command: string;
  /** Where it is from, for the person. */
  from: "history" | "snippet" | "task";
  /** What it does, or the snippet's name. */
  note: string;
  /** Every word typed is in it. */
  all: boolean;
}

/** Words that say nothing about which command is meant. */
const FILLER = new Set("a an the of in on at to for from with and or my me i this that these those it is are be here all every any do does how what which want please can you show list get give need into by as than some there".split(" "));
const wordsOf = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}.+-]+/u).filter(Boolean);
/** "files", "listing" and "changed" find "file", "list" and "change". */
const stem = (w: string) => (w.length > 4 ? w.replace(/(?:ing|ed|es|s)$/, "") : w.length > 3 ? w.replace(/s$/, "") : w);

/** Finds a word typed as the start of a word. */
const starts = (w: string) => new RegExp(`(?:^|[^\\p{L}\\p{N}])${stem(w).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u");

export const MATCHES_SHOWN = 5;

export interface Sources { history: readonly string[]; snippets: readonly Snippet[]; os: OsKind; shell: ShellFamily }

const taskFor = (t: Task, s: Pick<Sources, "os" | "shell">) =>
  s.shell === "cmd" ? t.cmd : s.shell === "powershell" ? t.ps : s.os === "mac" ? t.mac ?? t.unix : t.linux ?? t.unix;

/**
 * What fits what was typed, best first: the person's own commands and snippets when every word is in them, then those and the
 * everyday tasks that hold most of the words. Nothing before two letters.
 */
export function matchesFor(query: string, src: Sources, limit = MATCHES_SHOWN): Match[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const terms = q.split(/\s+/), words = wordsOf(q).filter((w) => !FILLER.has(w)), starting = words.map(starts);
  const out: (Match & { score: number })[] = [], seen = new Set<string>();
  const add = (command: string, from: Match["from"], note: string, text: string, bonus: number) => {
    const hay = text.toLowerCase(), all = terms.every((t) => hay.includes(t));
    const n = starting.filter((r) => r.test(hay)).length;
    // One word of a sentence says little: at least two of them, and most of them.
    if (!all && (n < 2 || n / words.length < 0.6)) return;
    const line = commandLine(command);
    if (!line.ok || seen.has(line.line)) return;
    seen.add(line.line);
    out.push({ command: line.line, from, note, all, score: (all ? 100 : (n / words.length) * 60) + bonus });
  };
  for (const s of src.snippets) if (!/\{\{/.test(s.text)) add(s.text, "snippet", s.name, `${s.name} ${s.text}`, 3);
  for (const h of src.history) add(h, "history", "", h, 2);
  for (const t of TASKS) { const c = taskFor(t, src); if (c) add(c, "task", t.say, `${t.say} ${c}`, 1); }
  // The built-in list is written for both kinds of shell; its own words say what each one does.
  for (const e of src.shell === "unix" ? CATALOGUE : WINDOWS_CATALOGUE) if (!e.noSuggest) add(e.cmd, "task", e.bare ?? e.explain, `${e.cmd} ${e.bare ?? e.explain}`, 0);
  return out.sort((a, b) => b.score - a.score).slice(0, limit).map(({ score: _score, ...m }) => m);
}

/** What a match says under its command: a warning first, then where it is from or what it does. */
export function matchNote(m: Match, os: OsKind): { text: string; risky: boolean } {
  const risk = riskOf(m.command, os);
  if (risk) return { text: risk.why, risky: true };
  return { text: m.from === "history" ? "You ran this before" : m.from === "snippet" ? `Your snippet “${m.note}”` : m.note, risky: false };
}
