// What the launcher shows of a found thing beside the list: which read-only action to ask for each kind of thing, and how its
// answer becomes blocks (peekText.ts). Pure; palette/peekRead.ts does the asking and palette/Peek.tsx draws. A new kind of
// found thing gets a preview by adding its row to `PEEKS`; a kind with no row shows nothing.
import { headOf } from "../../state/headOf";
import type { ActionInfo } from "@mini/types";
import { FILES_APP, type CrossHit, type CrossKind } from "../../state/crossSearch";
import { EVENTS_LIST } from "../../state/crossSources";
import { textOf } from "../../state/fileLines";
import { bytes, plural } from "../../pages/common/format";
import { LIST_ACTION, readEntries } from "./pathWalk";
import { rangeSaid } from "./quickAdd";
import { excerpt, fewBlocks, readable, typedWords, wordsOf, type PeekBlock } from "./peekText";

export type { PeekBlock } from "./peekText";

/** What the blocks are made with, beside the answer: what was typed, and the action names a recipe's steps are said with. */
export interface PeekWith { query: string; actions: readonly Pick<ActionInfo, "id" | "title">[] }

export interface PeekSource {
  /** The app's own read action. It is asked only while the catalog says it has no side effect. Absent: no app is asked, and what the
   *  found row carries is all that is shown. */
  action?: string;
  /** Which app answers, when it is not the one the thing was found by. */
  appId?: string;
  /** What to ask it for this thing. */
  input: (h: CrossHit) => Record<string, unknown>;
  /** The answer as blocks; empty when it holds nothing to show, or holds something marked private. */
  blocks: (out: unknown, h: CrossHit, w: PeekWith) => PeekBlock[];
  /** What the found row itself can show when the app does not answer. */
  carried?: (h: CrossHit) => PeekBlock[];
}

type Row = Record<string, unknown>;
const row = (v: unknown): Row => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter((x): x is Row => !!x && typeof x === "object") : []);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const about = (text: string): PeekBlock => ({ is: "about", text });

const BLOCKS = 80;
const FILE_LINES = 40;
/** Beside one matching line: about this many lines around it. */
const AROUND = 12, AROUND_BEFORE = 5;
const around = (text: string, h: CrossHit): PeekBlock[] => excerpt(text, { line: h.line, query: h.phrase ?? "", most: AROUND, before: AROUND_BEFORE });
const FOLDER_ROWS = 14;
/** Files looks for words in files up to 100 KB, so a file found by its words is always under this. */
export const FILE_BYTES = 256_000;
const TURNS = 6;
const TURN_CHARS = 700;

/** `text` without its first line when that is only the title over the preview again. */
function withoutTitle(text: string, title: string): string {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => l.trim());
  if (at < 0) return "";
  const first = wordsOf((lines[at] ?? "").trim().replace(/^(?:#{1,6}|[-*+>]|\d+[.)])[ \t]+/, "")).replace(/\s+/g, " ").trim();
  const named = wordsOf(title);
  const same = first === named || (named.endsWith("…") && named.length > 40 && first.startsWith(named.slice(0, -1)));
  return same ? lines.slice(at + 1).join("\n") : text;
}

function noteBlocks(out: unknown, h: CrossHit, w: PeekWith): PeekBlock[] {
  const note = row(row(out).note);
  if (note.private === true || typeof note.text !== "string") return [];
  if (h.phrase) return around(note.text, h);
  const blocks = readable(withoutTitle(note.text, h.title));
  return blocks.length ? fewBlocks(blocks, typedWords(w.query), BLOCKS) : [about("Nothing is written under the title.")];
}

function fileBlocks(out: unknown, h: CrossHit, w: PeekWith): PeekBlock[] {
  const o = row(out), p = row(o.preview);
  if (o.private === true || p.private === true) return [];
  const found = h.phrase ? textOf(out) : null;
  if (found !== null) return around(found, h);
  const size = typeof o.size === "number" ? bytes(o.size) : "";
  const say = (kind: string) => [about(size ? `${kind}, ${size}.` : `${kind}.`)];
  const ext = /\.([a-z0-9]{1,8})$/i.exec(h.ref ?? "")?.[1]?.toUpperCase() ?? "";
  switch (p.kind) {
    case "image": return say(ext ? `${ext} picture` : "Picture");
    case "pdf": return say("PDF document");
    case "binary": return say(ext ? `${ext} file, not text` : "Not a text file");
    case "oversize": return say("Too large to show here");
    // Its cells, one line for each row. A cell can hold a line break, so these are not the file's own line numbers.
    case "csv": {
      const lines = (Array.isArray(p.rows) ? p.rows : []).filter(Array.isArray).slice(0, FILE_LINES).map((r) => (r as unknown[]).map(str).join(" | ").slice(0, 240));
      return lines.length ? [{ is: "code", lines }] : [about("This file is empty.")];
    }
    default: {
      // JSON and web pages come reworked in `content`; the file's own lines are in `source`.
      const text = typeof p.source === "string" ? p.source : p.content;
      if (typeof text !== "string") return [];
      return text.trim() ? excerpt(text, { line: h.line, query: w.query, most: FILE_LINES }) : [about("This file is empty.")];
    }
  }
}

/** The first of what is in a folder, folders first, and how much there is. Files leaves out what it hides. */
function folderBlocks(out: unknown): PeekBlock[] {
  const o = row(out);
  if (!Array.isArray(o.entries)) return [];
  const all = readEntries(out), dirs = all.filter((e) => e.dir).length, files = all.length - dirs;
  if (!all.length) return [about("This folder is empty.")];
  const more = all.length - FOLDER_ROWS;
  return [
    about(`${[dirs && plural(dirs, "folder"), files && plural(files, "file")].filter(Boolean).join(" and ")}.`),
    ...all.slice(0, FOLDER_ROWS).map((e): PeekBlock => ({ is: "item", depth: 0, mark: "•", spans: [{ t: e.dir ? `${e.name}/` : e.name }] })),
    ...(more > 0 ? [about(`And ${more} more.`)] : []),
  ];
}

/** A board's date (2026-12-31) as a person says it. */
function dayWords(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return day;
  const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return at.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", ...(at.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
}

/** Who a task is for. An address that names a person or a bot only by its id is said in words. */
function whoWords(who: string): string {
  if (!who) return "Nobody yet";
  if (/^bot:/i.test(who)) return "A bot";
  if (/^user:/i.test(who)) return "Someone on the board";
  return who.replace(/^agent:/i, "");
}

/** The notes the found row brought along, for a board that does not answer. */
const taskCarried = (h: CrossHit): PeekBlock[] => (h.hay ? readable(h.hay).slice(0, BLOCKS) : []);

function taskBlocks(out: unknown, h: CrossHit): PeekBlock[] {
  const t = rows(row(out).tasks).find((x) => x.id === h.ref);
  if (!t) return taskCarried(h);
  if (t.private === true) return [];
  const facts: [string, string][] = [
    ...(str(t.column) ? [["Column", str(t.column)] as [string, string]] : []),
    ["Assigned to", whoWords(str(t.assignee))],
    ["Due", str(t.due) ? dayWords(str(t.due)) : "No date"],
  ];
  return [{ is: "facts", rows: facts }, ...readable(str(t.notes)).slice(0, BLOCKS)];
}

/** An event of the day it was found on: a repeating one is asked for at that time of it. */
function eventBlocks(out: unknown, h: CrossHit): PeekBlock[] {
  const e = rows(row(out).events).find((x) => x.id === h.ref);
  if (!e || e.busy === true || e.redacted === true) return [];
  const start = Date.parse(str(e.start)), end = Date.parse(str(e.end));
  const people = (Array.isArray(e.people) ? e.people : []).map(str).filter(Boolean);
  const facts: [string, string][] = [
    ...(Number.isFinite(start) && end > start ? [["When", `${dayWords(str(e.start).slice(0, 10))}, ${rangeSaid(start, end)}`] as [string, string]] : []),
    ...(people.length ? [["With", people.join(", ")] as [string, string]] : []),
    ...(e.private === true ? [["Seen by", "Only you"] as [string, string]] : []),
  ];
  return [...(facts.length ? [{ is: "facts", rows: facts } as PeekBlock] : []), ...readable(str(e.notes)).slice(0, BLOCKS)];
}

function chatBlocks(out: unknown): PeekBlock[] {
  const o = row(out);
  if (o.private === true) return [];
  const turns = rows(o.turns).filter((t) => str(t.text).trim());
  const shown = turns.slice(-TURNS);
  if (!shown.length) return [];
  return [
    ...(o.cut === true || shown.length < turns.length ? [about("Earlier messages are not shown.")] : []),
    ...shown.map((t): PeekBlock => {
      const text = str(t.text);
      return { is: "said", who: t.who === "you" ? "You" : "Mini", blocks: readable(text.length > TURN_CHARS ? `${headOf(text, TURN_CHARS).trimEnd()}…` : text) };
    }),
  ];
}

function recipeBlocks(out: unknown, h: CrossHit, w: PeekWith): PeekBlock[] {
  const r = rows(row(out).recipes).find((x) => x.id === h.ref);
  if (!r || r.private === true) return [];
  const steps = rows(r.steps).map((s, i): PeekBlock => {
    // A step with no name of its own is said by its action's name, never by the action's id.
    const name = str(s.label) || w.actions.find((a) => a.id === s.action)?.title || "A step in another app";
    return { is: "item", depth: 0, mark: `${i + 1}.`, spans: [{ t: s.ask === true ? `${name} (asks you first)` : name }] };
  });
  const prompt = str(r.prompt).trim();
  if (!prompt) return steps;
  const label = new Map(rows(r.inputs).map((x) => [str(x.name), str(x.label)]));
  // A blank the person fills in is said by its label.
  const said = prompt.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_all, name: string) => { const l = label.get(name); return l ? `(${l.toLowerCase()})` : "…"; });
  const lead = steps.length ? "Then Mini's agent is asked:" : "Mini's agent is asked:";
  return [...steps, about(lead), ...readable(said).slice(0, BLOCKS)];
}

/** What a session came to, as its row in the sidebar says it. */
const liveCarried = (h: CrossHit): PeekBlock[] => [
  ...(h.about?.line ? [about(h.about.line)] : []),
  ...(h.about?.points ?? []).map((t): PeekBlock => ({ is: "item", depth: 0, mark: "•", spans: [{ t }] })),
];

const readFile: PeekSource = {
  action: "files.read.v1",
  appId: FILES_APP,
  // Looking is not opening: the file must not join Recent.
  input: (h) => ({ path: h.ref, maxBytes: FILE_BYTES, trackRecent: false }),
  blocks: fileBlocks,
};

/** The kinds of found thing that show themselves. A page's address is all there is to say of a tab, a bookmark or history. */
export const PEEKS: Readonly<Partial<Record<CrossKind, PeekSource>>> = {
  note: { action: "notes.get.v1", input: (h) => ({ id: h.ref }), blocks: noteBlocks },
  file: readFile,
  recent: readFile,
  folder: { action: LIST_ACTION, input: (h) => ({ path: h.ref }), blocks: folderBlocks },
  // A board has no read of one task: its list is asked for the title, and the task is taken by its id.
  task: { action: "teamboard.tasks.list.v1", input: (h) => ({ query: h.title, limit: 20 }), blocks: taskBlocks, carried: taskCarried },
  event: { action: EVENTS_LIST, input: (h) => ({ from: str(h.params?.day), to: str(h.params?.day), limit: 100 }), blocks: eventBlocks },
  chat: { action: "agent.conversations.read.v1", input: (h) => ({ id: h.ref, turns: true }), blocks: chatBlocks },
  recipe: { action: "recipes.list.v1", input: (h) => ({ q: h.title }), blocks: recipeBlocks },
  // Creative offers no action that reads a session, so that no agent can use one: the row has it already.
  live: { input: () => ({}), blocks: (_out, h) => liveCarried(h), carried: liveCarried },
};

/** What to ask for `h`, or null: no preview for its kind, nothing to name it by, private, or no installed app reads it without side effects. */
export function peekAsk(h: CrossHit, actions: readonly ActionInfo[]): { action: string; input: Record<string, unknown> } | null {
  const s = PEEKS[h.kind];
  if (!s || !h.ref || (h as { private?: unknown }).private === true) return null;
  if (!s.action) return null;
  const app = s.appId ?? h.appId;
  return actions.some((a) => a.id === s.action && a.appId === app && a.sideEffect === "none") ? { action: s.action, input: s.input(h) } : null;
}

/** Is `h` shown from what its row carries, with no app asked? */
export const peekCarried = (h: CrossHit): boolean => !!PEEKS[h.kind] && !PEEKS[h.kind]?.action;

/** The blocks for `h` from its app's answer, or from the row itself when there was none. Never throws: an answer in a shape that is not known shows nothing. */
export function peekBlocks(h: CrossHit, out: unknown, w: PeekWith): PeekBlock[] {
  const s = PEEKS[h.kind];
  if (!s) return [];
  try { return out === null || out === undefined ? s.carried?.(h) ?? [] : s.blocks(out, h, w); } catch { return []; }
}
