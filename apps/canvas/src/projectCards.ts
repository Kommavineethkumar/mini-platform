// One thing of a project as a card on a board (Labs: Projects; docs/design/projects.md, "On a board"): what the card says, and the way back
// to the thing when the board can keep one. This is the only place that decides it, so a card that knows more has one function to change.
//
// A note, a task and a file are cards of the thing itself (things.ts): what "Add from your apps" puts down, which shows how the thing is now
// while Labs has those cards on, and opens it either way. A page, a chat and a PDF keep a way back (shapeSource.ts). An app in Builder, a
// session, a table or another board has neither: its card is its name and what it is, and the id Mini handed over with it goes no further
// than here. Pure.
import type { BoardThing } from "@mini/types/projectBoard";
import { parseSource, type SourceRef } from "@mini/sdk";
import { siteOf } from "./linkCards";
import { LINE, TEXT_SIZE, wrapLines } from "./textLayout";
import { oneTitle, readThing, THING_CARD, thingKey, type Thing, type ThingPlace } from "./things";

export interface Card { text: string; source: SourceRef | null; thing: Thing | null }

/** Every card is the size a thing's is, so a frame of them is an even grid: a title of up to two lines, and one quiet line under it. */
export const CARD = { w: THING_CARD.w, h: THING_CARD.h } as const;
const TITLE_LINES = 2;
const width = (s: string): number => s.length * TEXT_SIZE * 0.55;
const ROOM = CARD.w - 24;

/** Words cut to `lines` lines of a card, with "…" where something was left out. */
function fitted(text: string, lines: number): string {
  const all = wrapLines(text.replace(/\s+/g, " ").trim(), ROOM, width);
  const kept = all.slice(0, lines).map((l) => (width(l) > ROOM ? `${l.slice(0, Math.floor(ROOM / width("x")) - 1).trimEnd()}…` : l));
  if (all.length > lines) { const last = kept[lines - 1] ?? ""; kept[lines - 1] = last.endsWith("…") ? last : `${(width(`${last}…`) > ROOM ? last.slice(0, -1) : last).trimEnd()}…`; }
  return kept.join(" ");
}

/** What a thing is, in a word, by the app that has it. An app not named here is its own word. */
const NOUN: Readonly<Record<string, string>> = {
  "dev.mini.notes": "Note", "dev.mini.agent": "Chat", "dev.mini.reader": "PDF", "dev.mini.editor": "File", "dev.mini.builder": "App",
  "dev.mini.creative": "Session", "dev.mini.canvas": "Board", "dev.mini.teamboard": "Task", "dev.mini.terminal": "Terminal", "dev.mini.tables": "Table",
};
const nounOf = (t: BoardThing): string => (t.app === "dev.mini.files" && t.id.endsWith("/") ? "Folder" : null) ?? NOUN[t.app] ?? (t.kind === "task" ? "Task" : t.kind === "session" ? "Session" : t.kind === "chat" ? "Chat" : t.appName);

/** An open file, PDF or task goes by its path or id behind a word of its app's own; pinned, or one of the person's, without it. */
export const plainId = (id: string): string => id.replace(/^open:/, "");

/**
 * The note, task or file a card can stand for, by its app's own id; null for every other thing, a folder, a file outside
 * the workspace and a row that is a list.
 */
function thingFor(t: BoardThing, place: ThingPlace | undefined): Thing | null {
  const id = plainId(t.id), as = (ref: object) => readThing({ ...ref, title: oneTitle(t.title), ...(place ? { place } : {}) });
  if (t.app === "dev.mini.notes" && t.kind === "item" && id !== "all-notes") return as({ kind: "note", id });
  if (t.app === "dev.mini.teamboard" && t.kind === "task") return as({ kind: "task", id });
  if ((t.app === "dev.mini.files" || t.app === "dev.mini.editor") && t.kind === "item" && !/^[/~\\]|^[a-z]:|\/$/i.test(id)) return as({ kind: "file", path: id });
  if (t.app === "dev.mini.builder" && t.id.startsWith("app:") && t.id.length > 4) return as({ kind: "app", id: t.id.slice(4) });
  if (t.app === "dev.mini.creative" && t.kind === "session" && /^[a-z0-9_-]{3,80}$/i.test(id)) return as({ kind: "session", id });
  return null;
}

/** Where a page, a chat or a PDF opens again; null for every other. */
function sourceOfThing(t: BoardThing): SourceRef | null {
  const { title } = t;
  if (t.kind === "tab") return parseSource({ kind: "page", url: t.url, title });
  // A row that stands for a list or a run is no chat.
  if (t.app === "dev.mini.agent" && t.kind === "chat" && /^conv_/.test(t.id)) return parseSource({ kind: "chat", id: t.id, title });
  if (t.app === "dev.mini.reader") return parseSource({ kind: "document", path: plainId(t.id), title });
  return null;
}

/** `place` is where the project's things are, which a thing's card keeps as the ones from "Add from your apps" do. */
export function cardFor(t: BoardThing, place?: ThingPlace): Card {
  const thing = thingFor(t, place);
  if (thing) return { text: thing.title, source: null, thing };
  const source = sourceOfThing(t);
  const under = source?.kind === "page" ? siteOf(source.url) : nounOf(t);
  return { text: `${fitted(t.title, TITLE_LINES)}\n${fitted(under, 1)}`, source, thing: null };
}

/** How tall the words of a heading are at `w`, by the same measure as a card's. */
export const wordsHeight = (text: string, w: number): number => Math.ceil(wrapLines(text, w, width).length * TEXT_SIZE * LINE);
/** Which note, task or file a card is of, wherever it was put down from. */
export const sameThing = (t: Thing): string => { const { place: _, ...bare } = t; return thingKey(bare); };
