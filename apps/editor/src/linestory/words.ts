// The story of a line (Labs, `labsLineStory`): what is said, and how what git, the Board, Notes and Schedule answer is read. Pure.
import { trailAgo } from "@mini/kit/src/trailStory";
import type { GitDiff } from "@mini/types";
import { parsePatch } from "@mini/types";
import { shutOut } from "../commit/trouble";

/** "3 weeks ago", as it stands in the middle of a line. */
export function ago(at: number, now: number): string { const w = trailAgo(at, now); return w.charAt(0).toLocaleLowerCase() + w.slice(1); }
export function exact(at: number): string { try { return new Date(at).toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" }); } catch { return new Date(at).toLocaleString(); } }

/** Why a line has no history, in one sentence. */
export const NO_HISTORY = {
  untracked: "This file is not in git yet, so its lines have no history.",
  missing: "git does not have this file, so its lines have no history.",
  binary: "git does not read this file as text, so its lines have no history.",
  too_large: "This file is too long to look through line by line.",
  end: "This is the empty end of the file. Put the caret on another line.",
} as const;
export function whyNone(e: unknown): string {
  switch (shutOut(e)?.kind) {
    case "no-repo": return "This folder is not kept in git, so its lines have no history.";
    case "outside": return "This folder is part of a bigger git repository that begins above it, so its history can't be read here.";
    case "no-git": return "git is not installed on this computer, so this line's history can't be read.";
    case "elsewhere": return "A line's history can be read only where Mini runs on a computer with your files.";
    case "access": case "undeclared": return "The Editor is not allowed to use git in this folder. You can allow it on the Editor's page in the Library.";
    default: return "git did not say who wrote this line just now. Try again in a moment.";
  }
}

// ------------------------------------------------------------------ the line before a change

const wordsOf = (line: string): Set<string> => new Set(line.match(/[\p{L}\p{N}_$]+/gu) ?? []);
/** How much two lines read alike, from 0 to 1. */
function alike(a: string, b: string): number {
  if (a.trim() === b.trim()) return 1;
  const x = wordsOf(a), y = wordsOf(b);
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return x.size + y.size ? (2 * both) / (x.size + y.size) : 0;
}
const ALIKE = 0.34;

/**
 * Line `line` of a file after a change, as it stood before it: the removed line in its place that reads the most like it, or, when
 * as many lines went as came, the one at the same step. Null when the change brought the line, so there is nothing older.
 */
export function lineBefore(diff: Pick<GitDiff, "patch">, path: string, line: number): number | null {
  const files = parsePatch(diff.patch ?? ""), file = files.find((f) => f.path === path) ?? files[0];
  if (!file || file.added) return null;
  let shift = 0;
  for (const h of file.hunks) {
    let i = 0;
    while (i < h.lines.length) {
      const l = h.lines[i];
      if (l?.kind === "ctx") { if (l.new === line) return l.old ?? null; if (l.new && l.old) shift = l.old - l.new; }
      if (l?.kind !== "add" && l?.kind !== "del") { i++; continue; }
      const gone: { n: number; text: string }[] = [], came: { n: number; text: string }[] = [];
      for (; i < h.lines.length; i++) {
        const c = h.lines[i];
        if (c?.kind === "del") gone.push({ n: c.old ?? 0, text: c.text });
        else if (c?.kind === "add") came.push({ n: c.new ?? 0, text: c.text });
        else if (c?.kind !== "meta") break;
      }
      const at = came.findIndex((c) => c.n === line), it = came[at];
      if (it) {
        const step = gone.length === came.length ? gone[at] : undefined;
        let best = step, most = step ? Math.max(ALIKE, alike(step.text, it.text)) : ALIKE;
        for (const g of gone) { const same = it.text.trim() ? alike(g.text, it.text) : 0; if (same > most || (same === most && !best)) { best = g; most = same; } }
        return best?.n ?? null;
      }
      const last = came.at(-1);
      if (last && last.n < line) shift += gone.length - came.length;
      else if (!last && h.newStart < line) shift += gone.length;
    }
  }
  // Not in a changed part (git names a commit for a line it changed, so this is rare): counted from the parts above it.
  return Math.max(1, line + shift);
}

// ------------------------------------------------------------------ whose commit it is

export interface Me { email?: string; name?: string }
/** The person as git knows them in this folder: the folder's own settings, else who last did something here (git's log of its own steps). */
export function meIn(config: string, steps: string): Me | null {
  const own: Me = {};
  let user = false;
  for (const l of config.split(/\r\n?|\n/)) {
    const section = /^\s*\[(.*?)\]/.exec(l)?.[1];
    if (section !== undefined) { user = section.trim().toLowerCase() === "user"; continue; }
    const m = user ? /^\s*(name|email)\s*=\s*"?(.*?)"?\s*$/i.exec(l) : null;
    if (m?.[1] && m[2]) own[m[1].toLowerCase() as "name" | "email"] = m[2];
  }
  if (own.email) return own;
  const last = /^[0-9a-f]+ [0-9a-f]+ (.*?) <([^>]*)> \d+ /.exec(steps.trimEnd().split("\n").at(-1) ?? "");
  const me: Me = { ...(own.name ?? last?.[1] ? { name: own.name ?? last?.[1] } : {}), ...(last?.[2] ? { email: last[2] } : {}) };
  return me.email || me.name ? me : null;
}
/** Told by the address, and by the name only where there is no address. */
export const isMine = (c: { author: string; email: string }, me: Me | null): boolean => {
  if (!me) return false;
  if (me.email && c.email) return me.email.toLowerCase() === c.email.toLowerCase();
  return !!me.name && me.name === c.author;
};

// ------------------------------------------------------------------ that day

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const HOUR = 3_600_000, BEFORE = 3 * HOUR, MOST_DAY = 2;
const clock = (at: number): string => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
export const localDay = (at: number): string => { const d = new Date(at), two = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
/** The days to ask Schedule for: a commit after midnight may follow a meeting of the evening before. */
export const daysBefore = (at: number): { from: string; to: string } => ({ from: localDay(at - BEFORE - 12 * HOUR), to: localDay(at) });

/** "After Harbour review, 10:00 to 11:00": the events that ended in the three hours before `at`, the latest first. What a private one is about is not said. */
export function meetingsBefore(answer: unknown, at: number): string[] {
  const { events } = rec(answer);
  return (Array.isArray(events) ? events : []).map(rec).flatMap((e) => {
    const from = Date.parse(String(e.start)), to = Date.parse(String(e.end)), title = typeof e.title === "string" ? e.title.replace(/[\p{Cc}\s]+/gu, " ").trim() : "";
    // An event of a whole day says nothing of the hour, and one the person is not on is somebody else's.
    if (!(to > from) || to - from >= 20 * HOUR || to > at || to <= at - BEFORE || e.yours === false) return [];
    const secret = e.busy === true || e.private === true || !title;
    return [{ to, words: `After ${secret ? "a private event" : title}, ${clock(from)} to ${clock(to)}` }];
  }).sort((a, b) => b.to - a.to).slice(0, MOST_DAY).map((e) => e.words);
}

// ------------------------------------------------------------------ notes

export interface NoteRef { id: string; title: string }
/** Lines of the file a note names, as they were when it was written; `text` for a piece of code it keeps. */
export interface NotePlace { line: number; to: number; text?: string }
export function notesIn(answer: unknown): (NoteRef & { code: NotePlace[] })[] {
  const { sections } = rec(answer), num = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 1;
  return (Array.isArray(sections) ? sections : []).flatMap((s) => { const { notes } = rec(s); return Array.isArray(notes) ? notes.map(rec) : []; }).flatMap((n) => {
    const code = (Array.isArray(n.code) ? n.code : []).map(rec).flatMap(({ line, to, text }): NotePlace[] => (num(line) && num(to) && to >= line ? [{ line, to, ...(typeof text === "string" && text.trim() ? { text } : {}) }] : []));
    return typeof n.id === "string" && n.id && code.length ? [{ id: n.id, title: typeof n.title === "string" && n.title.trim() ? n.title.trim() : "Untitled note", code }] : [];
  });
}

// ------------------------------------------------------------------ to copy

/** Three plain lines: where, what, and who, when and for which task. Notes and meetings are the person's own and stay here. */
export function plainStory(s: { path?: string; line?: number; subject: string; author?: string; at?: number; short?: string; task?: string }): string {
  const day = s.at ? new Date(s.at).toLocaleDateString(undefined, { dateStyle: "medium" }) : "";
  const who = [s.author, day].filter(Boolean).join(", ");
  return [s.path ? `${s.path}${s.line ? `, line ${s.line}` : ""}` : "", s.subject, [`${who}${s.short ? ` (${s.short})` : ""}`.trim(), s.task ? `${who ? "for" : "For"} ${s.task}` : ""].filter(Boolean).join(", ")].filter(Boolean).join("\n");
}
