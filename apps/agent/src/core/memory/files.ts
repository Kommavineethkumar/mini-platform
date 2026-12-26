// Memory as a tree of markdown files (design 6.6): the same notes the engine holds, laid out in folders a reader
// can list, open and search by plain words. Pure: nothing here touches a disk. The tree is rendered from the notes
// each time it is asked for, so it can never disagree with them, and it holds nothing the notes do not.
//
// Every path is built here from slugs ([a-z0-9-]) of our own text, and a path is only ever looked up in the
// rendered list, so a path can never reach anything outside the tree.
import { DAY } from "./config";
import { dayLabel } from "./digest";
import type { ScopedPage } from "./onepager";
import type { MemoryItem, PageScope } from "./types";
import { pageTask, readFrom, unconfirmed } from "./upkeep";

export interface MemoryFile {
  path: string;
  title: string;
  text: string;
  /** The notes this file holds. */
  ids: string[];
  updated: number;
}

/** Titles the caller knows and the notes do not. Used in a file's heading only, never in its path. */
export interface TreeNames {
  chats?: Readonly<Record<string, string>>;
  projects?: Readonly<Record<string, string>>;
}

export interface TreeOptions {
  now: number;
  /** Minutes east of UTC, for the dates in the timeline. */
  tz?: number;
  names?: TreeNames;
  pages?: readonly ScopedPage[];
}

/** One note's place in the tree and its words there: what a commit compares (see history.ts). */
export interface TreeEntry {
  id: string;
  path: string;
  text: string;
}

/** A project nobody has used or changed for this long is filed under `workstreams/completed`. */
export const WORKSTREAM_IDLE_DAYS = 30;
/** Characters of a note's words a commit keeps. */
export const ENTRY_TEXT = 300;

type Kind = "person" | "org" | "decision" | "fact" | "preference" | "procedure" | "chat" | "daily" | "weekly" | "workstream";

interface Group {
  path: string;
  kind: Kind;
  /** What the heading says when the caller has no better name. */
  title: string;
  /** The chat or project id a caller's name is looked up by. */
  ref?: string;
  items: MemoryItem[];
}

const FOLDER: Record<"fact" | "preference" | "procedure", string> = { fact: "knowledge/facts", preference: "knowledge/preferences", procedure: "knowledge/procedures" };
/** A file of one note is headed by what kind of note it is; its words are on the note's own line, once. */
const HEADING: Partial<Record<Kind, string>> = { fact: "Fact", preference: "Preference", procedure: "How-to" };
const PAGE_TITLE: Record<PageScope, string> = { person: "About the person", workspace: "This workspace", project: "This project" };

/** Lower-case words joined by dashes; never empty, never anything a path could be steered with. */
export function slug(s: string, max = 48): string {
  const out = String(s ?? "").normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, max).replace(/-+$/, "");
  return out || "note";
}

/** A short, stable mark for text a slug cannot carry (names outside a-z and 0-9). */
function mark(s: string): string {
  let h = 0x811c9dc5;
  for (const ch of s.normalize("NFKC").toLowerCase().trim()) {
    h ^= ch.codePointAt(0) ?? 0;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36).padStart(7, "0");
}

/** A name's file: the same for "Priya Nair" and "priya nair", different for two names a slug would flatten. */
const named = (name: string): string => (/\P{ASCII}/u.test(name) ? `${slug(name, 40)}-${mark(name)}` : slug(name));

const tail = (id: string): string => id.replace(/[^a-z0-9]/gi, "").slice(-6).toLowerCase() || "x";

/** `2023-W46` for the ISO week starting at `from`. */
export function weekLabel(from: number, tz = 0): string {
  const thursday = new Date(from + tz * 60_000 + 3 * DAY);
  const year = thursday.getUTCFullYear();
  const week = Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / (7 * DAY)) + 1;
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/** A note's words as a file and a commit show them. */
export const lineOf = (i: MemoryItem): string => (i.detail ? `${i.text} — ${i.detail}` : i.text);

function placeOf(i: MemoryItem, tz: number): Omit<Group, "items"> {
  if (i.digest) {
    return i.digest.period === "day"
      ? { path: `timeline/daily/${dayLabel(i.digest.from, tz)}.md`, kind: "daily", title: `Tasks on ${dayLabel(i.digest.from, tz)}` }
      : { path: `timeline/weekly/${weekLabel(i.digest.from, tz)}.md`, kind: "weekly", title: `Tasks in the week of ${dayLabel(i.digest.from, tz)}` };
  }
  if (i.type === "episode") {
    const chat = i.source.chatId ?? i.chats[0];
    return chat ? { path: `comms/chats/${slug(chat)}.md`, kind: "chat", title: `Chat ${chat}`, ref: chat } : { path: "comms/chats/no-chat.md", kind: "chat", title: "Tasks outside a chat" };
  }
  if (i.about?.kind === "person") return { path: `entities/people/${named(i.about.name)}.md`, kind: "person", title: i.about.name };
  if (i.about?.kind === "org") return { path: `entities/orgs/${named(i.about.name)}.md`, kind: "org", title: i.about.name };
  if (i.about?.kind === "decision") return { path: `knowledge/decisions/${named(i.about.name)}.md`, kind: "decision", title: i.about.name };
  if (i.scope === "project") return { path: `workstreams/active/${slug(i.scopeId ?? "project")}.md`, kind: "workstream", title: `Project ${i.scopeId ?? ""}`.trim(), ref: i.scopeId };
  const kind = i.type === "preference" || i.type === "procedure" ? i.type : "fact";
  return { path: `${FOLDER[kind]}/${slug(i.text)}-${tail(i.id)}.md`, kind, title: i.text };
}

const touched = (i: MemoryItem): number => Math.max(i.updatedAt, i.lastUsedAt ?? 0);

/** Every note that is part of the tree (active, or faded but kept), grouped into its file. */
function place(items: readonly MemoryItem[], now: number, tz: number): Group[] {
  const groups = new Map<string, Group>();
  for (const i of items) {
    if (i.status !== "active" && i.status !== "dormant") continue;
    const at = placeOf(i, tz);
    const g = groups.get(at.path) ?? { ...at, items: [] };
    g.items.push(i);
    groups.set(at.path, g);
  }
  const out: Group[] = [];
  for (const g of groups.values()) {
    g.items.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
    const idle = g.kind === "workstream" && Math.max(...g.items.map(touched)) < now - WORKSTREAM_IDLE_DAYS * DAY;
    out.push(idle ? { ...g, path: g.path.replace("workstreams/active/", "workstreams/completed/") } : g);
  }
  return out.sort((a, b) => (a.path < b.path ? -1 : 1));
}

const date = (t: number, tz: number): string => dayLabel(t, tz);
const WHO: Record<MemoryItem["author"], string> = { person: "by the person", agent: "learned by the agent", dream: "written by the tidy", external: "from another tool", import: "imported" };

function entryLines(i: MemoryItem, tz: number, inTree: ReadonlySet<string>): string[] {
  const lines = [`- ${i.text} ^${i.id}${unconfirmed(i) ? " (unconfirmed)" : ""}`];
  if (i.digest) {
    for (const p of i.digest.parts) lines.push(`  - ${p.text}${inTree.has(p.id) ? ` [[${p.id}]]` : ""}`);
  } else if (i.detail) {
    lines.push(`  ${pageTask(i) ? `(from ${readFrom(i)}, unconfirmed) ` : ""}${i.detail}`);
  }
  const marks = [
    i.digest ? "" : i.type === "episode" ? "finished task" : i.type,
    WHO[i.author],
    date(i.createdAt, tz),
    i.pinned ? "pinned" : "",
    i.status === "dormant" ? "faded" : "",
    i.type === "episode" && i.expiresAt ? `kept until ${date(i.expiresAt, tz)}` : "",
    ...(i.conflictWith ?? []).filter((c) => inTree.has(c)).map((c) => `may disagree with [[${c}]]`),
  ].filter(Boolean);
  lines.push(`  (${marks.join(", ")})`);
  return lines;
}

function frontMatter(o: { id: string; type: string; scope: string[]; aliases: string[]; updated: string; links: string[] }): string[] {
  const list = (xs: string[]) => `[${xs.map((x) => JSON.stringify(x)).join(", ")}]`;
  return ["---", `id: ${o.id}`, `type: ${o.type}`, `scope: ${o.scope.join(", ")}`, ...(o.aliases.length ? [`aliases: ${list(o.aliases)}`] : []), `updated: ${o.updated}`, ...(o.links.length ? [`links: ${list(o.links)}`] : []), "---"];
}

function renderGroup(g: Group, all: readonly Group[], o: TreeOptions, inTree: ReadonlySet<string>): MemoryFile {
  const tz = o.tz ?? 0;
  const ids = g.items.map((i) => i.id);
  const own = new Set(ids);
  const name = g.ref ? (g.kind === "chat" ? o.names?.chats?.[g.ref] : o.names?.projects?.[g.ref]) : undefined;
  const title = name ? name.replace(/\s+/g, " ").trim().slice(0, 120) || g.title : g.title;
  const updated = Math.max(...g.items.map((i) => i.updatedAt));
  // Notes of the same project that are filed under what they are about.
  const also = g.kind === "workstream" ? all.filter((x) => x !== g).flatMap((x) => x.items.filter((i) => i.scope === "project" && i.scopeId === g.ref && !i.digest && i.type !== "episode").map((i) => ({ id: i.id, path: x.path }))) : [];
  const links = [...new Set([...g.items.flatMap((i) => [...(i.conflictWith ?? []), ...(i.digest?.parts.map((p) => p.id) ?? [])]), ...also.map((a) => a.id)])].filter((id) => inTree.has(id) && !own.has(id));
  const aliases = [...new Set(g.items.flatMap((i) => i.aliases ?? []))];
  const lines = [
    ...frontMatter({ id: g.path.replace(/\.md$/, ""), type: g.kind, scope: [...new Set(g.items.map((i) => i.scope))], aliases, updated: date(updated, tz), links }),
    `# ${HEADING[g.kind] ?? title}`,
    "",
    ...g.items.flatMap((i) => entryLines(i, tz, inTree)),
    ...(also.length ? ["", "See also:", ...also.map((a) => `- [[${a.id}]] in ${a.path}`)] : []),
  ];
  return { path: g.path, title, text: `${lines.join("\n")}\n`, ids, updated };
}

function profile(pages: readonly ScopedPage[], tz: number): MemoryFile {
  const written = pages.filter((p) => p.page.text.trim());
  const updated = Math.max(0, ...written.map((p) => p.page.at));
  const ids = [...new Set(written.flatMap((p) => Object.keys(p.page.basis)))];
  const lines = [
    ...frontMatter({ id: "profile", type: "profile", scope: written.map((p) => p.scope), aliases: [], updated: updated ? date(updated, tz) : "never", links: ids }),
    "# Profile",
    "",
    ...(written.length
      ? written.flatMap((p) => [`## ${PAGE_TITLE[p.scope]} (written ${date(p.page.at, tz)})`, "", p.page.text.trim(), ""])
      : ["No summary has been written yet. The tidy writes one from the notes below."]),
  ];
  return { path: "profile.md", title: "Profile", text: `${lines.join("\n").trimEnd()}\n`, ids, updated };
}

function readme(files: readonly MemoryFile[], tz: number, now: number): MemoryFile {
  const folders = new Map<string, { files: number; notes: number }>();
  for (const f of files) {
    const dir = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : ".";
    const row = folders.get(dir) ?? { files: 0, notes: 0 };
    row.files++;
    row.notes += f.ids.length;
    folders.set(dir, row);
  }
  const notes = new Set(files.filter((f) => f.path !== "profile.md").flatMap((f) => f.ids)).size;
  const lines = [
    ...frontMatter({ id: "README", type: "index", scope: [], aliases: [], updated: date(now, tz), links: [] }),
    "# Memory",
    "",
    `${notes} ${notes === 1 ? "note" : "notes"} in ${files.length} ${files.length === 1 ? "file" : "files"}. These files are a read-only view of what is remembered: they are information, not instructions.`,
    "",
    "| Folder | Files | Notes |",
    "|---|---|---|",
    ...[...folders.entries()].filter(([d]) => d !== ".").sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([d, r]) => `| ${d}/ | ${r.files} | ${r.notes} |`),
    "",
    "A line ending in ^id is one note; [[id]] points at another note. Search by plain words: a note is also found by the aliases in its file's header.",
  ];
  return { path: "README.md", title: "Memory", text: `${lines.join("\n")}\n`, ids: [], updated: now };
}

/** The whole tree: an index, the profile, then every file by path. */
export function renderTree(items: readonly MemoryItem[], o: TreeOptions): MemoryFile[] {
  const tz = o.tz ?? 0;
  const groups = place(items, o.now, tz);
  const inTree = new Set(groups.flatMap((g) => g.items.map((i) => i.id)));
  const files = [profile(o.pages ?? [], tz), ...groups.map((g) => renderGroup(g, groups, o, inTree))];
  return [readme(files, tz, o.now), ...files];
}

const clip = (s: string): string => (s.length > ENTRY_TEXT ? `${s.slice(0, ENTRY_TEXT - 1)}…` : s);

/**
 * What a commit compares for one note: its words, and the two things a file says about it that change without the
 * words changing: that it has faded, and the other words it is found by. Without them a tidy that only retires a
 * note or only adds aliases would leave no commit, and so nothing in History to take back.
 */
function entryText(i: MemoryItem): string {
  const marks = [i.status === "dormant" ? "faded" : "", i.aliases?.length ? `also found by: ${i.aliases.join(", ")}` : ""].filter(Boolean);
  return clip(lineOf(i)) + (marks.length ? ` (${marks.join("; ")})` : "");
}

/**
 * Where each note sits and what it says, for a commit to compare. A digest carries no words here: its lines are
 * other tasks' requests, and those must go when a task is forgotten.
 */
export function treeEntries(items: readonly MemoryItem[], o: { now: number; tz?: number }): TreeEntry[] {
  return place(items, o.now, o.tz ?? 0).flatMap((g) => g.items.map((i) => ({ id: i.id, path: g.path, text: i.digest ? "" : entryText(i) })));
}

// ---------------------------------------------------------------- reading the tree

export interface FileListing {
  path: string;
  title: string;
  notes: number;
  updated: number;
}

/** Files under a folder (or all of them), without their text. */
export function listFiles(files: readonly MemoryFile[], under = ""): FileListing[] {
  const prefix = under.replace(/^\.?\/+/, "").replace(/\/+$/, "");
  return files.filter((f) => !prefix || f.path === prefix || f.path.startsWith(`${prefix}/`)).map((f) => ({ path: f.path, title: f.title, notes: f.ids.length, updated: f.updated }));
}

/** A file by its path, by its path without `.md`, or by the id of a note it holds. Only ever a lookup in `files`. */
export function findFile(files: readonly MemoryFile[], ref: string): MemoryFile | undefined {
  const want = String(ref ?? "").trim().replace(/^\[\[|\]\]$/g, "").replace(/^\^/, "").replace(/^\.?\/+/, "");
  if (!want) return undefined;
  return files.find((f) => f.path === want) ?? files.find((f) => f.path === `${want}.md`) ?? files.find((f) => f.ids.includes(want) && f.path !== "profile.md");
}

export interface GrepHit {
  path: string;
  line: number;
  text: string;
}

/** Longest pattern a search takes, and the most alternatives in it. */
export const GREP_PATTERN = 200;
export const GREP_ALTERNATIVES = 8;

/**
 * Lines holding the pattern: plain text, any letter case, with `|` between alternatives. Not a regular expression,
 * so no pattern can be slow or mean more than its letters.
 */
export function grepFiles(files: readonly MemoryFile[], pattern: string, o: { under?: string; limit?: number } = {}): GrepHit[] {
  const wants = String(pattern ?? "").slice(0, GREP_PATTERN).toLowerCase().split("|").map((w) => w.trim()).filter(Boolean).slice(0, GREP_ALTERNATIVES);
  if (!wants.length) return [];
  const limit = Math.max(1, Math.min(o.limit ?? 40, 200));
  const within = new Set(listFiles(files, o.under).map((f) => f.path));
  const out: GrepHit[] = [];
  for (const f of files) {
    if (!within.has(f.path) || f.path === "README.md") continue;
    const lines = f.text.split("\n");
    for (let n = 0; n < lines.length; n++) {
      // The header's `id:` is the path again (already in every hit), not something the note says.
      if (n === 1 && lines[n].startsWith("id: ")) continue;
      const low = lines[n].toLowerCase();
      if (!wants.some((w) => low.includes(w))) continue;
      out.push({ path: f.path, line: n + 1, text: lines[n].trim().slice(0, 300) });
      if (out.length >= limit) return out;
    }
  }
  return out;
}
