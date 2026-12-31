// Pure note logic shared by the worker (headless actions) and the UI. Imports types only: it is bundled into worker.js.
import { folded, searchTerms, unaccent } from "./accents";
import { NOTE_LINE } from "./facts/footnotes";
import type { LauncherAnswer } from "@mini/types";
import { markOf } from "./mark";
import type { LookPatch, NoteLook } from "./look/model";
import type { DatedTodo } from "./todos/model";
import type { TickedTodo } from "./todos/ticked";

/**
 * What a kept thing is. Notes is the one place kept things live: a plain `note`, a `clip` saved from a web page, a
 * `bookmark`, a kept Voice `transcript`, a `recipe`, a `notebook`.
 */
export type NoteKind = "note" | "clip" | "bookmark" | "transcript" | "recipe" | "notebook";
/** Every kind, plain note first. */
export const NOTE_KINDS: readonly NoteKind[] = ["note", "clip", "bookmark", "transcript", "recipe", "notebook"];

export interface Note {
  id: string;
  text: string;
  pinned: boolean;
  /**
   * What this is, when it is not a plain note. A stored note with no `kind` is a plain note, and `"note"` is never
   * written to storage: read it with `kindOf`, write it with `withKind`. Kept through edits, pins, Trash, versions put
   * back and a Copy.
   */
  kind?: NoteKind;
  createdAt: number;
  updatedAt: number;
  /** Set while the note is in Trash: it is kept, but hidden from lists, search, widgets and the sidebar until restored. */
  trashedAt?: number;
  /**
   * Baton (labs): "agent" when the text was last written by an agent (Mini's Agent or an external one), so the pane that
   * is open on the note can hold that edit instead of putting it under the person's cursor. Gone after anyone else writes.
   */
  editedBy?: "agent";
  /**
   * Kin: the Browser tab this note was saved from, when the Browser captured it into Notes and named the tab's sidebar id
   * ("Save page to Notes", "Save selection to Notes"; worker.ts `captureSource` takes it from no other app). The app is the
   * sender the host vouched for, never a value the data claims. Published as a `cites` link to that tab, so the tab shows
   * "Cited in" this note. With it, `page`: the page the tab showed when it was saved (origin and path, from `kinPage`), so the
   * Highlights rail says "Cited in" only while the tab still shows that page. Kept through edits, pins and Trash; it stays
   * after the tab closes (drawn as closed).
   */
  source?: NoteSource;
  /**
   * Kin: the Agent chat whose run created this note, when an agent run called `notes.create.v1` and its guard named the chat
   * (`kinFrom`). The app is the caller the host vouched for (`actor.appId`), never a value the data claims. Ids only:
   * published as a `made` link to that chat's own sidebar entry, so the note reads "Made by Ring buffers chat".
   */
  madeBy?: NoteSource;
  /**
   * Kin: the note this one is a copy of, when Passing paper's Copy made it (`view.duplicate`, src/duplicate.ts). Notes' own id
   * for the note that was open when the person pressed Copy, set by Notes itself, never taken from the request or another
   * caller. Published as a `forked` link while that note is a pinned row here too, so the copy reads "Copied from Queue notes".
   */
  forkedFrom?: string;
  /**
   * "read": agents and other apps may read this note and never change it (D91). On the note, so it goes where the note goes
   * and holds for every agent; absent means they may change it as the person's own rules allow. Only the person sets it,
   * from Notes (`mayGuard`); the worker checks it on every change, by the actor the host stamped.
   */
  agentAccess?: "read";
  /** Its icon and its cover (look/model.ts, which reads and checks them). Absent for a note that has neither. */
  look?: NoteLook;
}

/**
 * Where a captured note came from, or the chat that made it: a sidebar entry of another app, by ids. A capture from the
 * Browser may also keep `page`, the web page the tab showed then, as origin and path (worker.ts `captureSource`).
 */
export interface NoteSource { appId: string; id: string; page?: string }

/**
 * A note as returned by the actions: the stored fields plus derived `title`. Every action also fills in `kind` ("note"
 * for a plain note; `view` does it), so a row is never built from a stored note without it: go through `view`. A stored
 * note is read with `kindOf`, which answers the same either way.
 */
export interface NoteView extends Note { title: string; kind: NoteKind }
export interface SearchHit extends NoteView { snippet: string }

export const KEY_PREFIX = "note:";
export const MAX_TEXT = 200_000;
/** How many notes `notes.list.v1` answers unless it is asked for more: a list this long may not be the whole library. */
export const LISTED = 200;
/** The most it answers at once, however many are asked for. */
export const LISTED_MOST = 2000;

export type NotesActions = {
  "notes.create.v1": { input: { text: string; pinned?: boolean; kind?: NoteKind; expectedWorkspace?: string; url?: string; sourceTitle?: string; app?: string; kinFrom?: string; kinPage?: string; back?: { view: string; params: Record<string, unknown> }; forkOf?: string; kinSource?: NoteSource; look?: LookPatch }; output: { id: string; note: NoteView; /** This chat had made it already, so nothing was added. */ already?: true; undo?: UndoHint | null; /** Where it went, when a team’s place is open. */ message?: string } };
  "notes.list.v1": { input: { pinned?: boolean; kind?: NoteKind; limit?: number; total?: boolean } | undefined; output: { notes: NoteView[]; total?: number } };
  "notes.search.v1": { input: { query: string; kind?: NoteKind; limit?: number }; output: { notes: SearchHit[] } };
  "notes.get.v1": { input: { id: string; expectedWorkspace?: string }; output: { note: NoteView } };
  "notes.todos.dated.v1": { input: { from: string; to: string; today?: string }; output: { todos: DatedTodo[]; more: boolean } };
  "notes.meeting.find.v1": { input: import("./meeting/model").MeetingFindInput; output: import("./meeting/model").MeetingFindOutput };
  "notes.meeting.start.v1": { input: import("./meeting/model").MeetingStartInput; output: import("./meeting/model").MeetingStartOutput };
  "notes.meeting.team.v1": { input: import("./meeting/model").TeamMeetingInput; output: import("./meeting/model").TeamMeetingOutput };
  "notes.meeting.add.v1": { input: import("./meeting/bring").MeetingAddInput; output: import("./meeting/bring").MeetingAddOutput };
  "notes.meeting.undo.v1": { input: import("./meeting/bring").MeetingUndoInput; output: import("./meeting/bring").MeetingUndoOutput };
  "notes.board.source.v1": { input: import("./board/origin").OriginInput; output: import("./board/origin").OriginOutput };
  "notes.todos.ticked.v1": { input: { since: number }; output: { todos: TickedTodo[]; more: boolean } };
  "notes.todos.about.v1": { input: import("./todos/about").AboutInput; output: { todos: import("./todos/about").AboutTodo[] } };
  "notes.todos.open.v1": { input: import("./todos/list").OpenTodosInput | undefined; output: import("./todos/list").OpenTodosAnswer };
  /** One note in front of the person, as it is or another way (show/). Changes nothing. */
  "notes.show.v1": { input: import("./show/model").ShowInput; output: { shown: boolean; id: string; title: string; as: import("./show/model").Way } };
  "notes.copy.v1": { input: import("./copyNote").CopyInput; output: { id: string; note: NoteView; undo?: UndoHint } };
  "notes.unchanged.v1": { input: import("./unchanged").UnchangedInput | undefined; output: import("./unchanged").UnchangedAnswer };
  "notes.beside.find.v1": { input: { key?: string } | undefined; output: import("./beside/serve").BesideFindOutput };
  "notes.beside.add.v1": { input: { reading: Record<string, unknown>; text: string }; output: import("./beside/serve").BesideAddOutput };
  "notes.beside.undo.v1": { input: { id: string }; output: { removed: boolean } };
  "notes.append.v1": { input: import("./append").AppendInput; output: { id: string; created: boolean; note: NoteView; undo?: UndoHint } };
  "notes.append.undo.v1": { input: import("./appendUndo").AppendUndoInput; output: { note: NoteView; removed: boolean; undo?: UndoHint } };
  "notes.update.v1": { input: { id: string; text?: string; pinned?: boolean; kind?: NoteKind; agentAccess?: AgentAccess; /** Its icon and cover: only what is named changes. */ look?: LookPatch; /** Leave the note alone when its icon or cover is not this any more (an undo). */ expectedLook?: LookPatch; expectedWorkspace?: string; expectedUpdatedAt?: number; /** Notes' own: keep the text before this change however recently one was kept. */ keepVersion?: boolean }; output: { note: NoteView; undo?: UndoHint } };
  "notes.delete.v1": { input: { id: string; permanent?: boolean; expectedWorkspace?: string; expectedTrashedAt?: number; expectedUpdatedAt?: number; expectedMark?: string }; output: { deleted: boolean; undo?: UndoHint } };
  "notes.restore.v1": { input: { id: string; expectedWorkspace?: string; expectedTrashedAt?: number }; output: { note: NoteView; restored: boolean; undo?: UndoHint } };
  "notes.trash.list.v1": { input: { kind?: NoteKind; limit?: number } | undefined; output: { notes: NoteView[] } };
  "notes.widget.pinned.v1": { input: { limit?: number } | undefined; output: PinnedWidget };
  "notes.widget.recent.v1": { input: { limit?: number } | undefined; output: PinnedWidget };
  "notes.widget.todos.v1": { input: { limit?: number; note?: string } | undefined; output: import("./todos/widget").TodosWidget };
  "notes.widget.todoNotes.v1": { input: { note?: string; find?: string } | undefined; output: { choices: { value: string; label: string; hint: string }[]; more?: true; none?: string } };
  /** "One note" (onenote/widget.ts), what there is to choose from, and the line its box adds. */
  "notes.widget.one.v1": { input: { note?: string } | undefined; output: import("@mini/types").WidgetData };
  "notes.widget.notes.v1": { input: { note?: string; find?: string } | undefined; output: { choices: import("@mini/types").WidgetChoice[]; more?: true; none?: string } };
  "notes.day.add.v1": { input: import("./today/serve").DayAddInput; output: import("./today/serve").DayAddOutput };
  "notes.days.list.v1": { input: import("./today/serve").DaysListInput | undefined; output: import("./today/serve").DaysListOutput };
  "notes.widget.journal.v1": { input: Record<string, never> | undefined; output: import("@mini/types").WidgetData };
  "notes.line.add.v1": { input: { id: string; text: string; expectedWorkspace?: string }; output: NotesActions["notes.append.v1"]["output"] };
  "notes.todo.reword.v1": { input: import("./todos/move").TodoWords & { expectedWorkspace?: string }; output: { note: NoteView; undo?: UndoHint } };
  "notes.todo.set.v1": { input: import("./todos/widget").TodoTick & { expectedWorkspace?: string }; output: { note: NoteView; undo?: UndoHint } };
  "notes.todo.remove.v1": { input: import("./todos/widget").TodoRemove & { expectedWorkspace?: string }; output: { removed: boolean; undo?: UndoHint } };
  "notes.todo.add.v1": { input: { text: string; id?: string; /** `YYYY-MM-DD`: when it is due, written into its words. */ day?: string; expectedWorkspace?: string }; output: { note: NoteView; undo?: UndoHint } };
  "notes.launcher.search.v1": { input: { query?: string } | undefined; output: LauncherAnswer };
  "notes.revisions.list.v1": { input: { id: string }; output: { revisions: RevisionView[] } };
  "notes.revisions.restore.v1": { input: { id: string; revisionId: string; expectedWorkspace?: string; expectedUpdatedAt?: number; expectedMark?: string }; output: { note: NoteView; restored: boolean; undo?: UndoHint } };
  "notes.about.v1": { input: import("./about/match").AboutInput | undefined; output: import("./about/match").AboutAnswer };
  "notes.linked.items.v1": { input: { keys?: string[]; query?: string; limit?: number }; output: { items: import("@mini/sdk/linked").LinkedItem[] } };
  "notes.page.links.v1": { input: Record<string, never> | undefined; output: import("@mini/sdk/page-links").PageLinks };
  "notes.record.mentions.v1": { input: import("@mini/types/recordMentions").RecordMentionsAsk | undefined; output: import("@mini/types/recordMentions").RecordMentions };
  "notes.export.v1": { input: { id: string; format?: import("./portable").ExportFormat }; output: import("./portable").ExportedFile };
  "notes.backup.v1": { input: import("./backup").BackupInput | undefined; output: import("./backup").BackupAnswer };
  "notes.export.all.v1": { input: import("./backup").BackupInput | undefined; output: import("./backup").BackupAnswer };
  "notes.import.check.v1": { input: import("./bring/model").CheckInput | undefined; output: import("./bring/model").CheckOutput };
  "notes.import.add.v1": { input: import("./bring/model").AddInput; output: import("./bring/model").AddOutput };
  "notes.highlights.check.v1": { input: import("./highlights/serve").WorkCheckInput; output: import("./highlights/serve").WorkCheckOutput };
  "notes.highlights.add.v1": { input: import("./highlights/serve").WorksAddInput; output: import("./highlights/serve").WorksAddOutput };
  "notes.import.undo.v1": { input: import("./bring/model").UndoInput; output: import("./bring/model").UndoOutput };
  "notes.import.v1": { input: { files: import("./portable").ImportFile[]; duplicates?: "skip" | "keep"; expectedWorkspace?: string }; output: import("./portable").ImportReport };
};

/**
 * How a change can be taken back (CONTRACT "Undo from the bar"): one of Notes' own actions with its input, and what it
 * does in a line. Mini's bar offers it for ten minutes after the person ran the change there, and runs it only on their
 * press. An undo carries the edit or Trash timestamp it was made for.
 */
export interface UndoHint { action: string; input: Record<string, unknown>; title: string }

/** The undo of a new note: move it to Trash, while it is as it was made. */
export const undoCreate = (n: Pick<Note, "id" | "text" | "updatedAt">): UndoHint =>
  ({ action: "notes.delete.v1", input: { id: n.id, expectedUpdatedAt: n.updatedAt }, title: `Move “${titleOf(n.text)}” to Trash` });

/** The undo of a move to Trash: take the note out again. */
export const undoTrash = (n: Pick<Note, "id" | "text">, trashedAt: number): UndoHint =>
  ({ action: "notes.restore.v1", input: { id: n.id, expectedTrashedAt: trashedAt }, title: `Take “${titleOf(n.text)}” out of Trash` });

/** The undo of taking a note out of Trash: move it back, while it is as it came out. */
export const undoRestore = (n: Pick<Note, "id" | "text" | "updatedAt">): UndoHint =>
  ({ action: "notes.delete.v1", input: { id: n.id, expectedUpdatedAt: n.updatedAt, expectedMark: markOf(n.text) }, title: `Move “${titleOf(n.text)}” back to Trash` });

/**
 * The undo of a change to a note's text: restore the newest kept version that holds the text before the change, while
 * the note is still as the change left it, or is so again because what came after was taken back too. Null when no kept version holds that text (an edit inside a burst keeps none).
 */
export function undoText(revs: readonly Revision[], before: string, after: Pick<Note, "id" | "text" | "updatedAt">): UndoHint | null {
  const rev = [...revs].reverse().find((r) => r?.text === before);
  if (!rev || before === after.text) return null;
  return { action: "notes.revisions.restore.v1", input: { id: after.id, revisionId: rev.id, expectedUpdatedAt: after.updatedAt, expectedMark: markOf(after.text) }, title: `Put back “${titleOf(before)}” as it was` };
}

/** The undo of a pin, or of another kind, alone: just that goes back, whatever was written since. */
export function undoLook(before: Note, after: Note): UndoHint {
  const pin = before.pinned !== after.pinned, name = `“${titleOf(after.text)}”`;
  return {
    action: "notes.update.v1", input: { id: after.id, ...(pin ? { pinned: before.pinned } : {}), ...(kindOf(before) === kindOf(after) ? {} : { kind: kindOf(before) }) },
    title: !pin ? `Put the kind of ${name} back` : before.pinned ? `Pin ${name} again` : `Unpin ${name} again`,
  };
}

/** Thrown when an undo finds the note changed since the change it would take back. */
export const CHANGED_SINCE = "That note changed since, so it was left as it is.";
/** Another try with the same input can't help: the caller reads that from the code. */
export const changedSince = (): Error => Object.assign(new Error(CHANGED_SINCE), { code: "conflict" });
/** A request the asker can put right. Without a code of its own it would read as a fault of Notes. */
export const wrongInput = (message: string): Error => Object.assign(new Error(message), { code: "invalid_input" });

/** `WidgetData` (CONTRACT § 3.7) of the "Pinned notes" widget. Structural: no imports in this file. */
export interface PinnedWidget {
  kind: "list" | "empty"; title: string; updatedAt: number;
  items?: { id: string; title: string; subtitle?: string; time: number; icon: string; open: { app: string; view: string; params: { noteId: string } } }[];
  footer?: { text: string; open: { app: string; view: string } };
  empty?: { text: string; icon?: string };
  /** How many there are in all, with the word for them as the subtitle. */
  value?: number; subtitle?: string;
  glance?: { text: string; icon: string };
  add?: { id: string; label: string; field: string; placeholder: string; done: string };
}

export const APP_ID = "dev.mini.notes";

/**
 * The pinned notes as a widget list, most recently edited first. `total` is how many pinned notes there are when
 * `notes` holds only the newest of them (an indexed read); the footer counts the rest from it.
 */
export function pinnedWidget(notes: Note[], limit = 5, now = Date.now(), total?: number): PinnedWidget {
  const pinned = notes.filter((n) => n.pinned).sort((a, b) => b.updatedAt - a.updatedAt);
  if (!pinned.length) return { kind: "empty", title: "Pinned notes", updatedAt: now, empty: { text: "No pinned notes yet. Pin a note to keep it here.", icon: "pin" } };
  const items = pinned.slice(0, limit).map((n) => {
    const sub = previewOf(n.text, 80);
    return { id: n.id, title: titleOf(n.text), ...(sub ? { subtitle: sub } : {}), time: n.updatedAt, icon: "pin", open: { app: APP_ID, view: "main", params: { noteId: n.id } } };
  });
  const rest = Math.max(total ?? 0, pinned.length) - items.length;
  return { kind: "list", title: "Pinned notes", updatedAt: now, value: items.length + rest, subtitle: "pinned", glance: { text: `${items.length + rest} pinned`, icon: "pin" }, items, footer: { text: rest > 0 ? `${rest} more pinned` : "All notes", open: { app: APP_ID, view: "main" } } };
}

/**
 * The most recently edited notes (pinned or not) as a widget list: what a sidebar glance needs (AK8). `total` is
 * how many notes there are when `notes` holds only the newest of them.
 */
export function recentWidget(notes: Note[], limit = 5, now = Date.now(), total?: number): PinnedWidget {
  const recent = [...notes].sort((a, b) => b.updatedAt - a.updatedAt);
  const add = { id: "notes.create.v1", label: "Write a note", field: "text", placeholder: "Write a note", done: "Note saved" };
  if (!recent.length) return { kind: "empty", title: "Recent notes", updatedAt: now, add, empty: { text: "No notes yet. Write one and it shows up here.", icon: "note" } };
  const items = recent.slice(0, limit).map((n) => {
    const sub = previewOf(n.text, 80);
    return { id: n.id, title: titleOf(n.text), ...(sub ? { subtitle: sub } : {}), time: n.updatedAt, icon: n.pinned ? "pin" : "note", open: { app: APP_ID, view: "main", params: { noteId: n.id } } };
  });
  const all = Math.max(total ?? 0, recent.length);
  // The count says how many there are, so no footer: its line would take a note's place on a medium card.
  return { kind: "list", title: "Recent notes", updatedAt: now, value: all, subtitle: all === 1 ? "note" : "notes", glance: { text: `${all} ${all === 1 ? "note" : "notes"}`, icon: "note" }, items, add };
}

function isWs(c: number): boolean {
  return c === 32 || c === 9 || c === 13 || c === 11 || c === 12 || c === 160 || c === 0xfeff;
}

/** A picture of this workspace as a note names it: `![label](Pictures/name.png)`. A web address or a path from the disk's top is not one. */
const PICTURE = /!\[([^\]\n]{0,1000})\]\((?![a-z][\w+.-]*:|\/)[^()\s]+\.(?:png|jpe?g|webp|gif)\)/gi;
/** `line` without the pictures in it: the words that are left are what it says. */
export const withoutPictures = (line: string): string => (line.includes("![") ? line.replace(PICTURE, " ").trim() : line);
/** A line that holds pictures and nothing else. */
export const isPictureLine = (line: string): boolean => line.includes("![") && !withoutPictures(line);

/**
 * Where a note's title stands in its text (first non-empty line, minus markdown heading/list markers); null when there is
 * none. Pictures at the top are not the title: it is the first line with words, or the first picture's label when no line has any.
 */
export function titleSpan(text: string): { start: number; end: number } | null {
  const len = text.length;
  let start = 0;
  let label: { start: number; end: number } | null = null;
  while (start <= len) {
    let end = text.indexOf("\n", start);
    if (end < 0) end = len;
    let i = start;
    while (i < end && isWs(text.charCodeAt(i))) i++;
    if (text.charCodeAt(i) === 33 /* ! */ && isPictureLine(text.slice(i, end))) {
      const close = text.indexOf("]", i);
      if (!label && close > i + 2 && text.slice(i + 2, close).trim()) label = { start: i + 2, end: close };
    } else if (i < end) {
      const c = text.charCodeAt(i);
      if (c === 35 /* # */) {
        let j = i;
        while (j < end && j - i < 6 && text.charCodeAt(j) === 35) j++;
        if (j < end && isWs(text.charCodeAt(j))) {
          while (j < end && isWs(text.charCodeAt(j))) j++;
          i = j;
        }
      } else if (c === 45 /* - */ || c === 42 /* * */ || c === 43 /* + */ || c === 62 /* > */) {
        if (i + 1 < end && isWs(text.charCodeAt(i + 1))) {
          let j = i + 1;
          while (j < end && isWs(text.charCodeAt(j))) j++;
          i = j;
        }
      } else if (c >= 48 && c <= 57 /* 0-9 */) {
        let j = i + 1;
        while (j < end && text.charCodeAt(j) >= 48 && text.charCodeAt(j) <= 57) j++;
        if (j + 1 < end && text.charCodeAt(j) === 46 /* . */ && isWs(text.charCodeAt(j + 1))) {
          j++;
          while (j < end && isWs(text.charCodeAt(j))) j++;
          i = j;
        }
      }
      let hi = end;
      while (hi > i && isWs(text.charCodeAt(hi - 1))) hi--;
      if (hi > i) return { start: i, end: hi };
    }
    if (end === len) break;
    start = end + 1;
  }
  return label;
}

/** First non-empty line, minus markdown heading/list markers. */
export function titleOf(text: string): string {
  const at = titleSpan(text);
  if (!at) return "Untitled";
  const line = text.slice(at.start, at.end);
  return line.length > 80 ? `${line.slice(0, wholeAt(line, 79))}…` : line;
}

/** `at`, or one less where that is in the middle of an emoji: half of one is no text, and the host refuses the whole answer it is in. */
const wholeAt = (text: string, at: number): number => (/[\uD800-\uDBFF]/.test(text[at - 1] ?? "") && /[\uDC00-\uDFFF]/.test(text[at] ?? "") ? at - 1 : at);

/** Unchecked task-list items outside fenced code blocks, in document order. */
export function extractActionItems(markdown: string): string[] {
  return extractActionItemLines(markdown).map(item => item.text);
}

/** One-based source line numbers distinguish identical items within a reviewed revision. */
export function extractActionItemLines(markdown: string): { line: number; text: string }[] {
  const items: { line: number; text: string }[] = [];
  let fence: string | null = null;
  for (const [index, line] of markdown.split(/\r?\n/).entries()) {
    const marker = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
      continue;
    }
    if (marker) { fence = marker[1]; continue; }
    const item = line.match(/^\s*(?:[-*+]|\d+[.)])\s+\[ \](?:\s+(.*))?\s*$/);
    const text = item?.[1]?.trim();
    if (text) items.push({ line: index + 1, text });
  }
  return items;
}

/** Prepare a reviewable Agent prompt without creating tasks automatically. */
export function buildAgentActionPrompt(noteTitle: string, items: string[], context?: { org?: string; workspace?: string; project?: string }): string {
  const location = [context?.org && `Organisation: ${context.org}`, context?.workspace && `Workspace: ${context.workspace}`, context?.project && `Project: ${context.project}`].filter(Boolean);
  return [
    `Please review or create Board tasks for these unchecked action items from the note "${noteTitle}" in the current workspace and project.`,
    ...(location.length ? ["", ...location] : []),
    "",
    ...items.map((item) => `- ${item}`),
  ].join("\n");
}

/** Lines that only draw: a code fence, a rule, the ends of a formula, the line under a table's heading. */
const DRAWN_LINE = /^(?:`{3,}.*|~{3,}.*|(?:[-*_][ \t]*){3,}|={3,}|\$\$|(?=.*\|)[-:| \t]+)$/;
/** A longer line is not Markdown a person wrote by hand: it is flattened and left as it is. */
const PLAIN_LINE_MAX = 4_000;

/** One Markdown line as a person reads it: its words without the marks (`#`, `-`, `[ ]`, `>`, `|`, `**`, a link's address). */
export function plainLine(line: string): string {
  let s = line.trim();
  const len = s.length;
  if (!len) return "";
  if (len > PLAIN_LINE_MAX) return s.replace(/\s+/g, " ");
  // Zero-regex fast path: plain ASCII text without leading block markers, inline markdown chars, or whitespace runs.
  const c0 = s.charCodeAt(0);
  if (c0 !== 62 /* > */ && c0 !== 35 /* # */ && c0 !== 45 /* - */ && c0 !== 43 /* + */ && c0 !== 61 /* = */ && c0 !== 58 /* : */) {
    let clean = true;
    let prevSpace = false;
    for (let i = 0; i < len; i++) {
      const c = s.charCodeAt(i);
      if (c === 32) {
        if (prevSpace) { clean = false; break; }
        prevSpace = true;
        continue;
      }
      prevSpace = false;
      if (c < 33 || c >= 127 || c === 42 /* * */ || c === 95 /* _ */ || c === 126 /* ~ */ || c === 96 /* ` */ || c === 91 /* [ */ || c === 124 /* | */) {
        clean = false;
        break;
      }
    }
    if (clean) return s;
  }
  if (DRAWN_LINE.test(s)) return "";
  s = s.replace(/^(?:>[ \t]*)+(?:\[![^\]\n]{1,32}\][+-]?(?:[ \t]+|$))?/, "").replace(/^#{1,6}[ \t]+/, "").replace(/^[-*+][ \t]+/, "").replace(/^(\d+[.)][ \t]+)?\[[ xX]\](?:[ \t]+|$)/, "$1");
  // Also one in a quote: the line between two columns.
  if (DRAWN_LINE.test(s)) return "";
  if (s.startsWith("|")) s = s.split("|").map((c) => c.trim()).filter(Boolean).join(", ");
  return s
    .replace(/\[\^[A-Za-z0-9_-]{1,60}\](?!:)/g, "")
    .replace(/(!?)\[\[([^[\]|\n]+)(?:\|([^[\]\n]+))?\]\]/g, (_, live: string, title: string, shown?: string) => (shown ?? (live ? title.replace("#", " › ") : title)).trim())
    .replace(/!?\[([^\]\n]*)\]\([^()\s]*(?:[ \t]+"[^"]*")?\)/g, "$1")
    .replace(/(\*\*|__|~~)(?=\S)(.*?\S)\1/g, "$2")
    .replace(/(^|[^\p{L}\p{N}_*])([*_])(?=[^\s*_])([^*_]*[^\s*_])\2(?![\p{L}\p{N}_*])/gu, "$1$3")
    .replace(/`+([^`]+)`+/g, "$1")
    .replace(/\s+/g, " ").trim();
}

const LIST_LINE = /^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s/;

/** `line` joined to the plain text before it: list items follow each other with a comma, everything else with a space. */
function joinPlain(before: string, line: string, bothItems: boolean): string {
  if (!before) return line;
  return `${before}${bothItems && /[\p{L}\p{N})]$/u.test(before) ? "," : ""} ${line}`;
}

const HEADING_LINE = /^\s*#{1,6}[ \t]+\S/;
/** Where a block of code begins or ends, also in a quote: a mark, not words. */
const CODE_FENCE = /^\s*(?:>\s?)*(?:`{3,}[^`]*|~{3,}.*)$/;
/**
 * Text after the title line, flattened and without its Markdown marks, for list previews. Reads only as far as it shows.
 * Lines that only hold pictures say nothing here, unless there is nothing else to say: then how many there are.
 */
export function previewOf(text: string, max = 110): string {
  return flatten(text, max);
}

const DRAWN_FROM = /^\s*(?:>\s?)*(?:`{3,}|~{3,})\s*mermaid\b/i;
/** `previewOf` (what stands behind a figure is drawn under the note, so it is no part of it), stopping after the first line at which `enough` is content with the plain text so far. */
function flatten(text: string, max: number, enough?: (soFar: string) => boolean): string {
  const first = text.search(/\S/);
  // Pictures above the title: the text after it starts under the title's own line.
  const start = text[first] === "!" ? Math.max(first, titleSpan(text)?.start ?? 0) : first;
  const end = start < 0 ? -1 : text.indexOf("\n", start);
  if (end < 0) return max < 0 ? "…" : picturesSay(text, max);
  let preview = "", item = false, heading = false, drawing = false;
  for (let at = end + 1; at < text.length;) {
    const next = text.indexOf("\n", at);
    const stop = next < 0 ? text.length : next;
    const raw = text.slice(at, stop);
    // What a diagram is drawn from says nothing to a reader of a line or two (rich/).
    if (drawing || DRAWN_FROM.test(raw)) { drawing = !drawing || !/^\s*(?:>\s?)*(?:`{3,}|~{3,})\s*$/.test(raw); at = stop + 1; continue; }
    const line = isPictureLine(raw) || CODE_FENCE.test(raw) || NOTE_LINE.test(raw.trimEnd()) ? "" : plainLine(raw), isItem = LIST_LINE.test(raw);
    if (line) {
      // A heading runs into what is under it otherwise: "Before we go: Book the hotel".
      preview = joinPlain(heading && /[\p{L}\p{N})]$/u.test(preview) ? `${preview}:` : preview, line, item && isItem);
      heading = HEADING_LINE.test(raw);
    }
    item = isItem;
    if ((max > 0 && preview.length > max) || (line && enough?.(preview))) break;
    at = stop + 1;
  }
  if (!preview) return picturesSay(text, max);
  return preview.length > max ? `${preview.slice(0, wholeAt(preview, max - 1))}…` : preview;
}

/** "2 pictures", for a note that holds nothing but its title and pictures. Empty when it holds none. */
function picturesSay(text: string, max: number): string {
  const n = text.includes("![") ? (text.match(PICTURE)?.length ?? 0) : 0;
  return n && max > 12 ? `${n} ${n === 1 ? "picture" : "pictures"}` : "";
}

/** Distinct inline `#tags` in a note (not Markdown headings, which need a space after `#`), lowercased, in order of first use. */
export function tagsOf(text: string, max = 3): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/(?:^|[\s(])#([\p{L}\p{N}][\p{L}\p{M}\p{N}_-]{0,23})/gu)) {
    const tag = nameKey(m[1]);
    if (!/^\p{N}+$/u.test(tag) && !out.includes(tag)) out.push(tag);
    if (out.length >= max) break;
  }
  return out;
}

const isKind = (v: unknown): v is NoteKind => typeof v === "string" && (NOTE_KINDS as readonly string[]).includes(v);

/** What a note is: its stored `kind`, or "note" when it has none or one this version does not know. */
export const kindOf = (note: { kind?: unknown } | null | undefined): NoteKind => (isKind(note?.kind) ? note.kind : "note");

/** `note` as it is stored with `kind`: a plain note carries no `kind` key at all, so its stored value stays as it always was. */
export function withKind<T extends { kind?: NoteKind }>(note: T, kind: NoteKind): T {
  if (kind !== "note") return { ...note, kind };
  const { kind: _plain, ...rest } = note;
  return rest as T;
}

export const view = (n: Note): NoteView => ({ ...n, title: titleOf(n.text), kind: kindOf(n) });

/** What agents and other apps may do with a note: change it as the person's own rules allow, or only read it. */
export type AgentAccess = "read" | "change";

export const agentsOnlyRead = (n: { agentAccess?: unknown } | null | undefined): boolean => n?.agentAccess === "read";

/** `note` as it is stored with `access`: a note agents may change carries no key at all, as every note did before. */
export function withAgentAccess<T extends { agentAccess?: "read" }>(note: T, access: AgentAccess): T {
  if (access === "read") return { ...note, agentAccess: "read" };
  const { agentAccess: _was, ...rest } = note;
  return rest as T;
}

/**
 * Whether a call comes from the person: themselves, or Notes' own window acting for them. Everyone else (Mini's Agent, an
 * external agent, another app, which may run a model of its own) may not change a note marked read-only, nor set or
 * clear the mark. The actor is the one the host stamped, never something the call says.
 */
export const fromPerson = (actor: unknown): boolean => {
  const a = actor as { kind?: unknown; appId?: unknown } | null | undefined;
  return a?.kind === "user" || (a?.kind === "app" && a.appId === APP_ID);
};

/** Said to an agent or app that tried to change a note it may only read. It names what still works, so a run can go on. */
export const AGENTS_ONLY_READ = "The person marked this note so that agents can only read it. Leave it as it is; to write something down, make a new note.";

/** Whether a worker call comes from an agent (Mini's Agent or an external one), from its `ctx.actor`. Structural: no imports here. */
export const byAgent = (actor: unknown): boolean => {
  const kind = (actor as { kind?: unknown } | null | undefined)?.kind;
  return kind === "agent" || kind === "external";
};

/**
 * Baton (labs): `next` with its writer stamped after a text change: `editedBy: "agent"` for an agent's write, and no
 * stamp for anyone else's. A change that only pins or unpins keeps the stamp as it was.
 */
export function stampWriter(cur: Note, next: Note, agent: boolean): Note {
  if (next.text === cur.text) return next;
  const { editedBy: _was, ...rest } = next;
  return agent ? { ...rest, editedBy: "agent" } : rest;
}

const titleCollator = typeof Intl !== "undefined" && Intl.Collator ? new Intl.Collator(undefined, { sensitivity: "base", numeric: true }) : null;
const compareTitle = (a: string, b: string): number => titleCollator ? titleCollator.compare(a, b) : a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });

/**
 * The order of the list, as a comparison. `title` reads a row's title, so a caller that kept each note's title
 * and not its text (the worker, ranking a library it does not hold) orders by the same rule as `sortNotes`.
 */
export const noteOrder = <T extends Pick<Note, "id" | "pinned" | "updatedAt">>(by: "recent" | "title", title: (n: T) => string) => (a: T, b: T): number => {
  if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
  if (by === "title") return compareTitle(title(a), title(b)) || b.updatedAt - a.updatedAt;
  return b.updatedAt - a.updatedAt || a.id.localeCompare(b.id);
};

/** Pinned first; then by `recent` (updatedAt desc) or `title` (A–Z). */
export function sortNotes<T extends Note>(notes: T[], by: "recent" | "title" = "recent"): T[] {
  if (by === "title") {
    const keyed = notes.map((n) => ({ n, t: titleOf(n.text) }));
    keyed.sort((a, b) => {
      if (a.n.pinned !== b.n.pinned) return a.n.pinned ? -1 : 1;
      return compareTitle(a.t, b.t) || b.n.updatedAt - a.n.updatedAt;
    });
    return keyed.map((x) => x.n);
  }
  return [...notes].sort(noteOrder<T>(by, (n) => titleOf(n.text)));
}

/** A text's words as they are written, in lower case. What a search looks for is `searchTerms` (accents.ts). */
export const words = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);

/** Drain edits made while a save was in flight; stop on failure. */
export async function flushPending(save: () => Promise<boolean>, hasPending: () => boolean): Promise<boolean> {
  do { if (!await save()) return false; } while (hasPending());
  return true;
}

/** How much of the text before a found word an excerpt keeps: a row of the list is short, and the word has to be in it. */
const SNIPPET_LEAD = 14;

function hasInlineMd(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 42 /* * */ || c === 95 /* _ */ || c === 126 /* ~ */ || c === 96 /* ` */ || c === 91 /* [ */) return true;
  }
  return false;
}

/** Where in `s` the letter stands that starts at `i` of `folded(s)`: an accent kept as a mark of its own is gone there, so what follows it is further on. */
function atInText(s: string, low: string, i: number): number {
  if (low.length === s.length) return i;
  let at = 0, lowAt = 0;
  for (const c of s) {
    const next = lowAt + folded(c).length;
    if (next > i) break;
    lowAt = next;
    at += c.length;
  }
  return at;
}

function isSubseq(hay: string, needle: string): boolean {
  let j = 0;
  const nlen = needle.length;
  for (let i = 0; i < hay.length && j < nlen; i++) {
    if (hay.charCodeAt(i) === needle.charCodeAt(j)) j++;
  }
  return j === nlen;
}

/**
 * A short excerpt that shows the first matching word, without Markdown marks. The title stands above it already, so it is
 * looked for under the title first; a word that is only in the title leaves the usual preview.
 */
export function snippetFor(text: string, ws: string[], radius = 48): string {
  const title = titleSpan(text);
  const bodyStart = title ? title.end : 0;
  const limit = Math.max(0, radius * 2);
  // Asked for a little longer than the excerpt, so that the preview's own "…" is always past the cut.
  if (!ws.length) {
    const p = previewOf(title ? `T\n${text.slice(bodyStart)}` : text, limit + 3);
    const base = p || plainLine(text.slice(0, title ? title.end : text.length));
    return base.slice(0, wholeAt(base, limit));
  }
  // Multi-word/punctuation queries can span line joins; fall back to early-stopping flatten.
  let multiWord = false;
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i] ?? "";
    if (!w || w.indexOf(" ") >= 0 || w.indexOf(",") >= 0 || w.indexOf(":") >= 0) { multiWord = true; break; }
  }
  if (!multiWord) {
    // Lazy line scan under the title: flatten only the matching line plus the tiny local context around it.
    const len = text.length;
    let scanStart = bodyStart;
    if (title && scanStart < len && text.charCodeAt(scanStart) === 10) scanStart++;
    let hitStart = -1;
    let hitEnd = -1;
    let hitPlain = "";
    let hitAt = -1;
    let hitInPicture = false;
    for (let pos = scanStart; pos <= len;) {
      const nl = text.indexOf("\n", pos);
      const end = nl < 0 ? len : nl;
      const raw = text.slice(pos, end);
      if (raw.length > 0) {
        const lowRaw = folded(raw);
        let candidate = false;
        for (let i = 0; i < ws.length; i++) {
          if (lowRaw.indexOf(ws[i] ?? "") >= 0) { candidate = true; break; }
        }
        if (!candidate && hasInlineMd(raw)) {
          for (let i = 0; i < ws.length; i++) {
            if (isSubseq(lowRaw, ws[i] ?? "")) { candidate = true; break; }
          }
        }
        if (candidate) {
          if (isPictureLine(raw)) {
            hitInPicture = true;
          } else {
            const p = plainLine(raw);
            if (p) {
              const lowP = folded(p);
              let best = -1;
              for (let i = 0; i < ws.length; i++) {
                const idx = lowP.indexOf(ws[i] ?? "");
                if (idx >= 0 && (best < 0 || idx < best)) best = idx;
              }
              if (best >= 0) {
                hitStart = pos;
                hitEnd = end;
                hitPlain = p;
                hitAt = atInText(p, lowP, best);
                break;
              }
            }
          }
        }
      }
      if (nl < 0) break;
      pos = nl + 1;
    }

    if (hitAt >= 0) {
      // As many lines before it as the lead and the start of a word need, and as many after it as the excerpt can show.
      const said = (raw: string) => { const p = isPictureLine(raw) ? "" : plainLine(raw); return p ? p.length + 2 : 0; };
      let winStart = hitStart;
      for (let chars = hitAt; winStart > scanStart && chars <= SNIPPET_LEAD + 32;) {
        const prev = winStart - 1 > scanStart ? Math.max(scanStart, text.lastIndexOf("\n", winStart - 2) + 1) : scanStart;
        chars += said(text.slice(prev, winStart - 1));
        winStart = prev;
      }
      let winEnd = hitEnd;
      for (let chars = hitPlain.length - hitAt; winEnd < len && chars <= limit + 16;) {
        const nl = text.indexOf("\n", winEnd + 1), next = nl < 0 ? len : nl;
        chars += said(text.slice(winEnd + 1, next));
        winEnd = next;
      }
      // Made plain by the same rules as the whole note, so it reads the same.
      const plainFrom = (to: number) => flatten(`T\n${text.slice(winStart, to)}`, len + limit);
      const win = plainFrom(winEnd), winAt = plainFrom(hitEnd).length - hitPlain.length + hitAt;

      const lead = Math.max(0, winAt - SNIPPET_LEAD);
      const space = lead > 0 ? win.indexOf(" ", lead - 1) : -1;
      const from = space >= 0 && space < winAt ? space + 1 : wholeAt(win, lead);
      const to = wholeAt(win, Math.min(win.length, from + limit));
      return `${from > 0 ? "…" : ""}${win.slice(from, to)}${to < win.length ? "…" : ""}`;
    }

    if (!hitInPicture) {
      // No body line matched: if under-title preview exists, return its bounded prefix (word was only in title or absent).
      const under = previewOf(title ? `T\n${text.slice(bodyStart)}` : text, limit + 3);
      if (under) return under.slice(0, wholeAt(under, limit));
    }
  }

  const body = title ? `T\n${text.slice(title.end)}` : text;
  // Made plain, a list of short lines is longer than the note: each gets a comma.
  const max = text.length * 2 + limit;
  // A long note is made plain only as far as the excerpt reaches: past a found word by the excerpt's length and the
  // longest word, so that no other word can start before the found one.
  const beyond = limit + ws.reduce((most, w) => Math.max(most, w.length), 0) + 2;
  let looked = 0;
  let found = -1;
  const under = flatten(body, max, (soFar) => {
    if (found < 0) {
      const from = Math.max(0, looked - beyond);
      const low = folded(soFar.slice(from));
      for (const w of ws) { const i = low.indexOf(w); if (i >= 0 && (found < 0 || from + i < found)) found = from + i; }
      looked = soFar.length;
    }
    return found >= 0 && soFar.length >= found + beyond && soFar.length < max - 1;
  });
  const plain = (t: string) => t.split("\n").map(plainLine).filter(Boolean).join(" ");
  // The words may be a picture's label, which the line under the title leaves out: then all of the note is looked through.
  const has = (t: string) => { const low = folded(t); return ws.some((w) => low.includes(w)); };
  // With no picture and nothing cut, the line under the title already holds every word the note does.
  const flat = under && (has(under) || (under.length < max - 1 && !text.includes("![")) || !has(plain(text.slice(bodyStart)))) ? under : plain(text);
  const low = folded(flat);
  let at = -1;
  for (const w of ws) { const i = low.indexOf(w); if (i >= 0 && (at < 0 || i < at)) at = i; }
  if (at < 0) return flat.slice(0, wholeAt(flat, limit));
  at = atInText(flat, low, at);
  // From the start of a word, when one starts close enough.
  const lead = Math.max(0, at - SNIPPET_LEAD);
  const space = lead > 0 ? flat.indexOf(" ", lead - 1) : -1;
  const from = space >= 0 && space < at ? space + 1 : wholeAt(flat, lead);
  const to = wholeAt(flat, Math.min(flat.length, from + limit));
  return `${from > 0 ? "…" : ""}${flat.slice(from, to)}${to < flat.length ? "…" : ""}`;
}

const countIn = (low: string, terms: readonly string[]): number => terms.reduce((n, t) => n + (low.includes(t) ? 1 : 0), 0);

/**
 * The excerpt of a found note. It shows the first word it meets; when several were typed, the line that has more of them says better
 * why the note was found ("invoice luis": the to-do that says both). `terms` are as `searchTerms` gives them.
 */
export function excerptFor(text: string, terms: string[]): string {
  const first = snippetFor(text, terms);
  if (terms.length < 2) return first;
  let most = countIn(folded(first), terms), best = "";
  if (most === terms.length) return first;
  for (let at = titleSpan(text)?.end ?? 0; at < text.length && most < terms.length; ) {
    let end = text.indexOf("\n", at);
    if (end < 0) end = text.length;
    const line = text.slice(at, end), n = countIn(folded(line), terms);
    // What it shows of a long line may hold no more words than the first excerpt did.
    if (n > most) { const shown = snippetFor(`T\n${line}`, terms), has = countIn(folded(shown), terms); if (has > most) { most = has; best = shown; } }
    at = end + 1;
  }
  return best || first;
}

const noteSearchCache = new WeakMap<Note, { text: string; lower: string; titleLower: string }>();

function loweredNote(note: Note): { lower: string; titleLower: string } {
  const hit = noteSearchCache.get(note);
  if (hit && hit.text === note.text) return hit;
  const entry = { text: note.text, lower: folded(note.text), titleLower: folded(titleOf(note.text)) };
  noteSearchCache.set(note, entry);
  return entry;
}

/** How often `term` is in `body`, counted up to five: more says nothing more about a note. */
function countOf(body: string, term: string): number {
  let count = 0;
  for (let from = 0; count < 5; count++) {
    const at = body.indexOf(term, from);
    if (at < 0) break;
    from = at + term.length;
  }
  return count;
}

/** How much of a note a common word is looked for in before the whole of it is lower-cased. */
const COMMON_WITHIN = 4000;

function scoreNote(note: Note, terms: readonly string[]): number | undefined {
  const cached = noteSearchCache.get(note);
  let body: string | undefined = cached && cached.text === note.text ? cached.lower : undefined;
  let title: string | undefined = cached && cached.text === note.text ? cached.titleLower : undefined;
  let start: string | undefined;
  let score = note.pinned ? 2 : 0;
  for (let i = 0; i < terms.length; i++) {
    const term = terms[i];
    // Five as the note is written are five in lower case too, and a long note is slow to lower-case.
    if (body === undefined && start === undefined) start = note.text.slice(0, COMMON_WITHIN);
    let count = countOf(body ?? start ?? "", term);
    if (count < 5 && body === undefined) {
      const lowered = loweredNote(note);
      body = lowered.lower;
      title = lowered.titleLower;
      count = countOf(body, term);
    }
    if (count === 0) return undefined;
    score += count;
  }
  const titleLower = title ?? folded(titleOf(note.text));
  for (let i = 0; i < terms.length; i++) {
    const term = terms[i];
    if (titleLower.includes(term)) score += 10;
    if (titleLower.startsWith(term)) score += 3;
  }
  return score;
}

/** Notes containing every word of the query (title or text), whatever its accents, and words in quotation marks as they stand together; title matches rank first, then pinned, then recency. */
export function searchNotes(notes: readonly Note[], query: string, limit = 50): SearchHit[] {
  const ws = searchTerms(query);
  if (!ws.length || limit <= 0) return [];
  const top: { n: Note; score: number }[] = [];
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    const score = scoreNote(n, ws);
    if (score === undefined) continue;
    if (top.length === limit) {
      const last = top[limit - 1];
      if (score < last.score || (score === last.score && n.updatedAt <= last.n.updatedAt)) continue;
    }
    let at = top.length;
    while (at > 0) {
      const above = top[at - 1];
      if (score < above.score || (score === above.score && n.updatedAt <= above.n.updatedAt)) break;
      at--;
    }
    if (at < limit) {
      top.splice(at, 0, { n, score });
      if (top.length > limit) top.pop();
    }
  }
  return top.map(({ n }) => searchHit(n, ws));
}

/**
 * A search's answer with the notes of `notes` that say the words with other accents than they were typed with, after the rest. The
 * host's index holds a text as it is written, so it does not name them.
 */
export function withAccents(hits: SearchHit[], notes: readonly Note[], query: string, kind: NoteKind | null, limit: number): SearchHit[] {
  if (hits.length >= limit) return hits;
  const terms = searchTerms(query), has = new Set(hits.map((h) => h.id));
  const others = notes.filter((n) => {
    if (has.has(n.id) || isTrashed(n) || (kind && kindOf(n) !== kind) || scoreNote(n, terms) === undefined) return false;
    const low = n.text.toLowerCase();
    return !terms.every((t) => low.includes(t));
  });
  return others.length ? [...hits, ...searchNotes(others, query, limit - hits.length)] : hits;
}

const searchHit = (n: Note, terms: string[]): SearchHit => ({ ...view(n), snippet: excerptFor(n.text, terms) });

/** A match's rank and text length, kept while the library streams past. */
export interface SearchPick { key: string; score: number; updatedAt: number; chars: number }

/**
 * The best `limit` matches among notes offered one at a time, in the order `searchNotes` gives the same notes as one
 * array. Offer them in storage (key) order: a note goes in after the ones it ties with, as a stable sort leaves it.
 */
export function searchRanker(terms: string[], limit: number) {
  const picks: SearchPick[] = [];
  return {
    picks,
    offer(key: string, note: Note): void {
      const score = scoreNote(note, terms);
      if (score === undefined) return;
      let at = picks.length;
      for (; at > 0; at--) {
        const above = picks[at - 1];
        if (!above || !((score - above.score || note.updatedAt - above.updatedAt) > 0)) break;
      }
      if (at >= limit) return;
      picks.splice(at, 0, { key, score, updatedAt: note.updatedAt, chars: note.text.length });
      if (picks.length > limit) picks.pop();
    },
    /** The reply row for `pick` from a later read of its note; undefined when that read no longer ranks or sizes as it did. */
    confirm(pick: SearchPick, note: Note | null | undefined): SearchHit | undefined {
      if (!note || isTrashed(note) || note.updatedAt !== pick.updatedAt || note.text.length !== pick.chars || scoreNote(note, terms) !== pick.score) return undefined;
      return searchHit(note, terms);
    },
  };
}

export function newId(now = Date.now(), rnd = Math.random): string {
  return `n_${now.toString(36)}${Math.floor(rnd() * 36 ** 4).toString(36).padStart(4, "0")}`;
}

/** Validation helpers: throw plain Errors with messages a person (or an agent) can act on. */
export function requireText(v: unknown): string {
  if (typeof v !== "string") throw Object.assign(new Error('"text" must be a string'), { code: "invalid_input" });
  if (v.length > MAX_TEXT) throw Object.assign(new Error(`"text" is too long (max ${MAX_TEXT} characters)`), { code: "invalid_input" });
  return v;
}
export function requireId(v: unknown): string {
  if (typeof v !== "string" || !/^n_[a-z0-9]+$/.test(v)) throw Object.assign(new Error('"id" must be a note id like "n_abc123"'), { code: "invalid_input" });
  return v;
}
/** A `kind` an action was given: undefined when left out, else one of `NOTE_KINDS`. */
export function optionalKind(v: unknown): NoteKind | undefined {
  if (v === undefined || v === null) return undefined;
  if (!isKind(v)) throw Object.assign(new Error(`"kind" must be one of: ${NOTE_KINDS.join(", ")}`), { code: "invalid_input" });
  return v;
}
export function clampLimit(v: unknown, def: number, max: number): number {
  if (v === undefined || v === null) return def;
  if (typeof v !== "number" || !Number.isFinite(v) || v < 1) throw Object.assign(new Error('"limit" must be a positive number'), { code: "invalid_input" });
  return Math.min(max, Math.floor(v));
}

/**
 * A pinned note as an entry in Mini's sidebar (`shell.sidebar`, kind `item`). `from` is Kin (CONTRACT § 3.4): the notes this
 * one cites, as `cites` links to their ids in this app, after the entry a capture was saved from (with that app's id).
 * Structural type: no imports here.
 */
export interface NoteEntry { id: string; kind: "item"; title: string; subtitle?: string; lastActiveAt: number; actions: { id: string; label: string }[]; from?: { rel: "cites" | "made" | "forked"; id: string; appId?: string }[] }

/** Kin links on one entry, at most (the host cuts the rest). */
export const MAX_CITES = 3;

/**
 * The notes a note cites, for Kin: each `[[Title]]` it links to (in the order written, code skipped) that resolves to
 * another note in `among` (as `findNoteByTitle` does), each once, at most `MAX_CITES`. Ids only.
 */
export function citesOf(note: Pick<Note, "id" | "text">, among: Note[]): { rel: "cites"; id: string }[] {
  if (note.text.indexOf("[[") < 0) return [];
  const out: { rel: "cites"; id: string }[] = [];
  for (const t of extractWikiLinks(note.text)) {
    const to = findNoteByTitle(among, t);
    if (to && to.id !== note.id && !out.some((x) => x.id === to.id)) out.push({ rel: "cites", id: to.id });
    if (out.length >= MAX_CITES) break;
  }
  return out;
}

/**
 * A captured note's link to the entry it was saved from, first among its Kin links (as an opener comes first), with the page
 * the tab showed then when the note kept a valid one (so the Browser's Highlights rail can tell the tab still shows it).
 */
export function sourceLinks(note: Pick<Note, "source">): { rel: "cites"; id: string; appId: string; page?: string }[] {
  const s = note.source;
  if (!(s && typeof s.appId === "string" && typeof s.id === "string" && s.appId && s.id)) return [];
  // Checked when it was kept (worker.ts `captureSource`) and again by the host when published.
  const page = typeof s.page === "string" && s.page ? s.page : undefined;
  return [page ? { rel: "cites", id: s.id, appId: s.appId, page } : { rel: "cites", id: s.id, appId: s.appId }];
}

/** A note an Agent run created: its `made` link to that run's chat, first among its Kin links (as an opener comes first). */
export function madeLinks(note: Pick<Note, "madeBy">): { rel: "made"; id: string; appId: string }[] {
  const m = note.madeBy;
  return m && typeof m.appId === "string" && typeof m.id === "string" && m.appId && m.id ? [{ rel: "made", id: m.id, appId: m.appId }] : [];
}

/**
 * A copy Passing paper's Copy made: its `forked` link to the note it was copied from, same app, ids only. Only while that note
 * is among `among` (the published rows): a note unpinned, in Trash or deleted has no row the sidebar could name, so the link
 * goes, as a `cites` link to it does.
 */
export function forkLinks(note: Pick<Note, "id" | "forkedFrom">, among: readonly Pick<Note, "id">[]): { rel: "forked"; id: string }[] {
  const f = note.forkedFrom;
  return typeof f === "string" && f && f !== note.id && among.some((n) => n.id === f) ? [{ rel: "forked", id: f }] : [];
}

/**
 * Pinned notes, most recently edited first, at most 50, for the sidebar's "Notes" section. Each carries the pinned notes it
 * cites (`citesOf` among the published ones), so Rooms can show "cites it" and "cited by it". A link to a note that is
 * not published here is left out: the sidebar could never name it. A note an Agent run created names that run's chat first
 * (`madeLinks`: "Made by Ring buffers chat"); a captured note cites the entry it was saved from next (`sourceLinks`), so the
 * Browser tab it came from shows "Cited in" it. A copy Passing paper made names the pinned note it was copied from first
 * (`forkLinks`: "Copied from Queue notes").
 */
export function sidebarEntries(notes: Note[], placeOf: (n: Note) => PlaceState = () => null, moreOf: (n: Note) => readonly MorePlaceRow[] = () => []): NoteEntry[] {
  // Single-pass top-50 pinned selection (newest first) avoids sorting all pinned notes when there are many.
  const shown: Note[] = [];
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    if (!n.pinned || isTrashed(n)) continue;
    if (shown.length === 50 && n.updatedAt <= shown[49].updatedAt) continue;
    let at = shown.length;
    while (at > 0 && n.updatedAt > shown[at - 1].updatedAt) at--;
    if (at < 50) {
      shown.splice(at, 0, n);
      if (shown.length > 50) shown.pop();
    }
  }
  const shownIds = new Set<string>();
  const byTitle = new Map<string, Note>();
  const titles: string[] = new Array(shown.length);
  for (let i = 0; i < shown.length; i++) {
    const n = shown[i];
    shownIds.add(n.id);
    const title = titleOf(n.text);
    titles[i] = title;
    const key = nameKey(title);
    // `shown` is already ordered newest-first, so the first note with a given title has the highest updatedAt.
    if (key && !byTitle.has(key)) byTitle.set(key, n);
  }
  return shown.map((n, idx) => {
    const place = placeOf(n);
    const preview = previewOf(n.text, 80);
    const sub = place === "moved" ? (preview ? `Your spot here moved · ${preview}` : "Your spot here moved") : preview;
    const from: { rel: "cites" | "made" | "forked"; id: string; appId?: string }[] = [];
    const f = n.forkedFrom;
    if (typeof f === "string" && f && f !== n.id && shownIds.has(f)) from.push({ rel: "forked", id: f });
    if (from.length < MAX_CITES) {
      for (const m of madeLinks(n)) { from.push(m); if (from.length >= MAX_CITES) break; }
    }
    if (from.length < MAX_CITES) {
      for (const s of sourceLinks(n)) { from.push(s); if (from.length >= MAX_CITES) break; }
    }
    if (from.length < MAX_CITES && n.text.indexOf("[[") >= 0) {
      const seenCite = new Set<string>();
      for (const t of extractWikiLinks(n.text)) {
        const to = byTitle.get(nameKey(t));
        if (to && to.id !== n.id && !seenCite.has(to.id)) {
          seenCite.add(to.id);
          from.push({ rel: "cites", id: to.id });
          if (from.length >= MAX_CITES) break;
        }
      }
    }
    return { id: n.id, kind: "item" as const, title: titles[idx], ...(sub ? { subtitle: sub } : {}), lastActiveAt: n.updatedAt, actions: placeActions(place, moreOf(n)), ...(from.length ? { from } : {}) };
  });
}

/** A recently edited note in Mini's sidebar (flow TAB-30): its title only, no preview. Structural type. */
export interface RecentNoteEntry { id: string; kind: "item"; title: string; lastActiveAt: number; actions: { id: string; label: string }[] }

const RENAME_ROW = { id: "rename", label: "Rename…" };
/** The menu of a note's row that holds no place: the recent ones and one that is only open. */
export const noteActions = (pinned: boolean): { id: string; label: string }[] => [pinned ? { id: "unpin", label: "Unpin" } : { id: "pin", label: "Pin" }, RENAME_ROW];

/**
 * Recently edited notes the sidebar lists under the pinned ones: about ten rows with "All notes" (docs/dev/SIMPLE_FIRST.md), since
 * Classic, the default layout, shows every `item` row of an app with no fold.
 */
export const RECENT_IN_SIDEBAR = 9;
/** How many of the newest edited notes the recent rows are picked from (pinned ones among them are dropped). */
export const RECENT_WINDOW = RECENT_IN_SIDEBAR * 2;

/**
 * Of the `window` most recently edited live notes, the ones that are not pinned (pinned ones already have their own row),
 * newest first, at most `limit`, titles only: a sidebar glance never carries a note's text. Notes in Trash are left out;
 * equal edit times keep the order given (key order, as the index and a window read give them), so the newest `window`
 * notes the worker reads give the same rows as the whole library. Pure, tested.
 */
export function recentEntries(notes: Note[], limit = RECENT_IN_SIDEBAR, window = RECENT_WINDOW): RecentNoteEntry[] {
  const cap = Math.max(0, window);
  const maxOut = Math.max(0, limit);
  if (cap === 0 || maxOut === 0) return [];
  const top: Note[] = [];
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    if (isTrashed(n)) continue;
    if (top.length === cap && n.updatedAt <= top[cap - 1].updatedAt) continue;
    let at = top.length;
    while (at > 0 && n.updatedAt > top[at - 1].updatedAt) at--;
    if (at < cap) {
      top.splice(at, 0, n);
      if (top.length > cap) top.pop();
    }
  }
  const out: RecentNoteEntry[] = [];
  for (let i = 0; i < top.length && out.length < maxOut; i++) {
    const n = top[i];
    if (!n.pinned) out.push({ id: n.id, kind: "item" as const, title: titleOf(n.text), lastActiveAt: n.updatedAt, actions: noteActions(false) });
  }
  return out;
}

/**
 * Pins as places (place.ts): whether a pinned note keeps a spot that is still in it (`kept`), keeps one the note lost
 * (`moved`), or keeps none (null).
 */
export type PlaceState = "kept" | "moved" | null;

/** Another place kept in a pinned note (place.ts `morePlaceStates`): its id, its name and whether the note lost it. */
export interface MorePlaceRow { id: string; name: string; moved: boolean }
/** At most this many more places in one note (place.ts `MAX_MORE_PLACES`). */
const MORE_PLACES_MAX = 3;

/**
 * A pinned note's menu, with the same action ids as a pinned Browser tab so Mini's Places section reads both alike:
 * `place` goes back to the kept spot, `spot` keeps where the person is in the open note, `forgetSpot` drops a spot the note
 * lost, `unpin` ends the place. More places in one note (place.ts): `addPlace` keeps another where the person is, once the
 * first spot is kept; each one kept is `place:<id>` ("Back to Queue notes, under Durable queues"), or `movedPlace:<id>` when
 * the note lost it. Each acts only on the person's press.
 */
export function placeActions(place: PlaceState, more: readonly MorePlaceRow[] = []): { id: string; label: string }[] {
  return [
    ...(place === "kept" ? [{ id: "place", label: "Back to where you were" }] : []),
    ...noteActions(true),
    { id: "spot", label: "Remember this spot" },
    ...(place === "kept" && more.length < MORE_PLACES_MAX ? [{ id: "addPlace", label: "Keep another place in this note" }] : []),
    ...(place === "moved" ? [{ id: "forgetSpot", label: "Forget the moved spot" }] : []),
    ...more.map((p) => (p.moved ? { id: `movedPlace:${p.id}`, label: `Forget the moved place ${p.name}` } : { id: `place:${p.id}`, label: `Back to ${p.name}` })),
  ];
}

// ---------------------------------------------------------------- revision history (bounded, per note)

/** An earlier version of a note's text. `at` is when that text was written; `savedAt` when it was set aside. */
export interface Revision { id: string; text: string; at: number; savedAt: number }
export interface RevisionView extends Revision { title: string; words: number; /** Whose version of a shared note it is: "Priya", "Before Priya changed it". */ who?: string }

/** Revisions live beside the notes under their own prefix, so `note:` listings never see them. */
export const REV_PREFIX = "rev:";
export const MAX_REVISIONS = 10;
/** The most the kept versions of one note take in storage, which refuses a value over 1 MB: of a long note there are fewer than ten. */
export const REVISION_BYTES = 1_000_000;
/** Saves closer together than this are one editing burst: only the text before the burst is kept. */
export const REVISION_GAP_MS = 60_000;

/** What starts a line of a list: its bullet or number, and a to-do's box. */
const LIST_MARK = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\](?=\s|$))?/gm;
/** The words of a text: runs with a letter or a number in them, so the marks of a list, a heading or a table's row are none. */
export function wordCount(t: string): number {
  let count = 0;
  for (const _ of t.replace(LIST_MARK, "").matchAll(/[\p{L}\p{N}]\S*/gu)) count++;
  return count;
}
const squash = (t: string) => t.replace(/\s+/g, " ").trim();

/** A change worth a snapshot: more than whitespace, and there was something to keep. */
export function meaningfulChange(before: string, after: string): boolean {
  const a = squash(before);
  return a !== "" && a !== squash(after);
}

/** Bytes a text takes in storage: UTF-8, with what JSON writes another way. */
function storedBytes(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    // Half of an emoji is written as three bytes at most, so two halves are never counted too low.
    n += c < 0x20 ? (c >= 8 && c <= 13 && c !== 11 ? 2 : 6) : c === 0x22 || c === 0x5c ? 2 : c < 0x80 ? 1 : c < 0x800 ? 2 : 3;
  }
  return n;
}

/** The newest versions that fit in storage together, `MAX_REVISIONS` at most. The newest one always stays. */
export function fitting(revs: Revision[]): Revision[] {
  let from = revs.length, room = REVISION_BYTES;
  while (from > 0 && revs.length - from < MAX_REVISIONS) {
    // One that cannot be read here is measured whole: it stays among them (worker.ts `revs.get`).
    const r = revs[from - 1] as Partial<Revision> | null | undefined;
    room -= typeof r?.text === "string" ? storedBytes(r.text) + 150 : storedBytes(JSON.stringify(r) ?? "");
    if (room < 0 && from < revs.length) break;
    from--;
  }
  return revs.slice(from);
}

export function revisionId(now = Date.now(), rnd = Math.random): string {
  return `r_${now.toString(36)}${Math.floor(rnd() * 36 ** 4).toString(36).padStart(4, "0")}`;
}

/**
 * The history after a save replaced `prev` with `nextText`, or null when nothing needs storing. The previous text is set
 * aside for meaningful edits outside the last editing burst. An explicit restore (`force`) keeps any different
 * text so it can be undone. An exact copy already at the head needs no new version. The newest that fit are kept (`fitting`).
 */
export function recordRevision(list: Revision[] | null | undefined, prev: Pick<Note, "text" | "updatedAt">, nextText: string, now = Date.now(), opts: { force?: boolean; rnd?: () => number } = {}): Revision[] | null {
  if (opts.force ? prev.text === nextText : !meaningfulChange(prev.text, nextText)) return null;
  const revs = Array.isArray(list) ? list : [];
  const newest = revs[revs.length - 1];
  if (newest && newest.text === prev.text) return null;
  if (!opts.force && newest && now - newest.savedAt < REVISION_GAP_MS) return null;
  const next = [...revs, { id: revisionId(now, opts.rnd), text: prev.text, at: prev.updatedAt, savedAt: now }];
  return fitting(next);
}

/** Whether `after` is `before` with something put in at one place: then all that was written is still in it. */
export function onlyAdds(before: string, after: string): boolean {
  if (after.length < before.length) return false;
  let same = 0;
  while (same < before.length && before.charCodeAt(same) === after.charCodeAt(same)) same++;
  return after.endsWith(before.slice(same));
}

export const revisionView = (r: Revision): RevisionView => ({ ...r, title: titleOf(r.text), words: wordCount(r.text) });

/** How a revision compares with the text now, in words a person reads at a glance. */
export function revisionSummary(text: string, current: string): string {
  const w = wordCount(text);
  const d = w - wordCount(current);
  const delta = text === current ? "same as now" : d === 0 ? "same length as now" : `${Math.abs(d)} ${Math.abs(d) === 1 ? "word" : "words"} ${d > 0 ? "more" : "fewer"} than now`;
  return `${w} ${w === 1 ? "word" : "words"} · ${delta}`;
}

export const CURRENT_REVISION = "current";

/** What History says of a version that is an Agent's edit Baton (labs) is holding, not yet taken or dropped. */
export const HELD_FROM_AGENT = "held, from the Agent";

/**
 * Revisions oldest first, ending with the note as it is now: the items of a RewindScrubber. Structural: no kit import here.
 * A version whose text is in `held` (Baton: an Agent's write with an edit still waiting) says so in its summary.
 */
export function revisionTimeline(revs: (Revision & { who?: string })[], current: { text: string; updatedAt: number; who?: string }, held?: ReadonlySet<string>): { id: string; label: string; ts: number; summary?: string }[] {
  const items = [...revs].sort((a, b) => a.at - b.at || a.savedAt - b.savedAt).map((r) => {
    const summary = `${r.who ? `${r.who} · ` : ""}${revisionSummary(r.text, current.text)}`;
    return { id: r.id, label: titleOf(r.text), ts: r.at, summary: held?.has(r.text) ? `${summary} · ${HELD_FROM_AGENT}` : summary };
  });
  const last = items[items.length - 1]?.ts ?? 0;
  items.push({ id: CURRENT_REVISION, label: "Current version", ts: Math.max(current.updatedAt, last + 1), summary: `${current.who ? `${current.who} · ` : ""}${wordCount(current.text)} words · what you see now` });
  return items;
}

export function requireRevisionId(v: unknown): string {
  if (typeof v !== "string" || !/^r_[a-z0-9]+$/.test(v)) throw Object.assign(new Error('"revisionId" must be a revision id like "r_abc123" from notes.revisions.list.v1'), { code: "invalid_input" });
  return v;
}

// ---------------------------------------------------------------- trash (soft delete)

/** A title or a tag as two are compared: in small letters, and an accent that is stored as a character of its own (as a Mac names files in a ZIP) as the one letter it reads as. */
export const nameKey = (s: string): string => s.trim().toLowerCase().normalize("NFC");
export const isTrashed = (n: Pick<Note, "trashedAt">): boolean => typeof n.trashedAt === "number";
/** The notes a person sees: everything not in Trash. Lists, search, widgets and the sidebar all start from this. */
export const liveNotes = <T extends Note>(notes: T[]): T[] => notes.filter((n) => !isTrashed(n));
/** The order of Trash, as a comparison (see `noteOrder`). */
export const trashOrder = (a: Pick<Note, "id" | "trashedAt">, b: Pick<Note, "id" | "trashedAt">): number => (b.trashedAt ?? 0) - (a.trashedAt ?? 0) || a.id.localeCompare(b.id);
/** What is in Trash, most recently deleted first. */
export const trashedNotes = <T extends Note>(notes: T[]): T[] => notes.filter(isTrashed).sort(trashOrder);

// ---------------------------------------------------------------- markdown structure: fences, checklists, #tags, [[wiki links]]

const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;

/**
 * Asked for each line of a text in turn: whether it is in, or marks, a fenced block of code. One in a quote (code kept from the
 * Editor, code/block.ts) counts as well, and ends with its quote.
 */
export const codeReader = (): ((line: string) => boolean) => fences().code;

/** `open`: the marks that would end the block the last line asked for is still in. One in a quote ends with its quote, so it needs none. */
function fences(): { code: (line: string) => boolean; open: () => string } {
  let fence: string | null = null, quoted = false;
  return { open: () => (fence && !quoted ? fence : ""), code: (line) => {
    const quote = /^\s{0,3}(?:>\s?)+/.exec(line)?.[0] ?? "";
    if (fence && quoted && !quote) fence = null;
    const [, mark, rest] = (fence && !quoted ? line : line.slice(quote.length)).match(FENCE) ?? [];
    if (fence) {
      if (mark?.[0] === fence[0] && mark.length >= fence.length && !rest?.trim()) fence = null;
      return true;
    }
    if (mark) { fence = mark; quoted = !!quote; }
    return !!mark;
  } };
}

/** The text with a block of code that was never ended ended, so that what is put under it is no code. As it is when none is open. */
export function closeCode(markdown: string): string {
  if (!markdown.includes("```") && !markdown.includes("~~~")) return markdown;
  const reader = fences();
  for (const line of markdown.split(/\r?\n/)) reader.code(line);
  const marks = reader.open(), nl = markdown.includes("\r\n") ? "\r\n" : "\n";
  return marks ? `${markdown}${markdown.endsWith("\n") ? "" : nl}${marks}` : markdown;
}

/** Each line with whether it is inside (or delimits) a fenced code block: nothing in there is a task, a tag or a link. */
export function scanLines(markdown: string): { text: string; code: boolean }[] {
  const code = codeReader();
  return markdown.split(/\r?\n/).map((text) => ({ text, code: code(text) }));
}

/** A task-list line: the marker up to the box, the box's mark, and the rest. The renderer and the toggle share this. */
export const TASK_LINE = /^(\s*(?:[-*+]|\d{1,9}[.)])\s+\[)([ xX])(\](?:\s.*)?)$/;

/**
 * Tick or untick the task on line `line` (0-based, as the preview reports it). Only that line changes; a line that is not a
 * task, or sits in a code block, leaves the text exactly as it was. `checked` forces a state instead of flipping.
 */
export function toggleTaskLine(markdown: string, line: number, checked?: boolean): string {
  const lines = markdown.split("\n");
  const raw = lines[line];
  if (raw === undefined || scanLines(markdown)[line]?.code) return markdown;
  const cr = raw.endsWith("\r") ? "\r" : "";
  // One in a box (rich/) is ticked there too: what stands before it is kept.
  const whole = cr ? raw.slice(0, -1) : raw, quote = /^(?:\s{0,3}>\s?)*/.exec(whole)?.[0] ?? "";
  const m = whole.slice(quote.length).match(TASK_LINE);
  if (!m) return markdown;
  const next = checked ?? m[2] === " ";
  lines[line] = `${quote}${m[1]}${next ? "x" : " "}${m[3]}${cr}`;
  return lines.join("\n");
}

const stripCodeSpans = (line: string) => line.replace(/(`+)[\s\S]*?\1/g, " ");
const filler = (length: number): string => (length > 0 ? `${" ".repeat(length - 1)}x` : "");
/**
 * `line` with the parts the preview draws as code, a `[[link]]` or an address (inline.ts) filled in, so that no "#" in them reads
 * as a tag. Every other letter keeps its place. The words of a `[label](address)` stay: a tag in there is drawn as one.
 */
export function uncovered(line: string): string {
  if (!/[`[]|:\/\//.test(line)) return line;
  return line.replace(COVERED, (whole: string, _code: unknown, _title: unknown, _shown: unknown, label: string | undefined) => {
    if (label === undefined) return filler(whole.length);
    const at = whole.indexOf("[") + 1;
    return whole.slice(0, at) + uncovered(label) + filler(whole.length - at - label.length);
  });
}
/** A tag starts a word, in any script: `#plan`, `#work/q3`, `#घर`. Needs the `u` flag. Not `# Heading` (a space follows), not `a#b`, `&#39;` or a URL's `#fragment`. */
export const TAG_BODY = "\\p{L}[\\p{L}\\p{M}\\p{N}_/-]*";
const TAG = new RegExp(`(^|[^\\w&/#])#(${TAG_BODY})`, "gu");

/** The `#tags` of a note, lower-cased, each once, in the order they first appear. Code, `[[links]]` and addresses are skipped, as in the preview. */
export function extractTags(markdown: string): string[] {
  const firstHash = markdown.indexOf("#");
  if (firstHash < 0) return [];
  // Common case: note only has a Markdown heading (`# Title`) and no inline #tags.
  if (firstHash + 1 < markdown.length && markdown.charCodeAt(firstHash + 1) === 32 && markdown.indexOf("#", firstHash + 2) < 0) {
    return [];
  }
  const hasFences = markdown.indexOf("```") >= 0 || markdown.indexOf("~~~") >= 0;
  const seen = new Set<string>();
  const code = codeReader();
  let start = 0;
  const len = markdown.length;
  while (start <= len) {
    let end = markdown.indexOf("\n", start);
    if (end < 0) end = len;
    const lineEnd = end > start && markdown.charCodeAt(end - 1) === 13 ? end - 1 : end;
    const line = markdown.slice(start, lineEnd);
    start = end + 1;
    if (hasFences && code(line)) continue;
    if (line.indexOf("#") < 0) continue;
    const clean = uncovered(line);
    TAG.lastIndex = 0;
    for (let m = TAG.exec(clean); m; m = TAG.exec(clean)) {
      const tag = nameKey(m[2].replace(/[/-]+$/, ""));
      if (tag) seen.add(tag);
    }
  }
  return [...seen];
}

/** Every tag across the notes with how many notes carry it: most used first, then A–Z. */
export function tagCounts(notes: Pick<Note, "text">[]): { tag: string; count: number }[] {
  const counts = new Map<string, number>();
  for (let i = 0; i < notes.length; i++) {
    const text = notes[i].text;
    if (text.indexOf("#") < 0) continue;
    for (const t of extractTags(text)) counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  return [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

export const hasTag = (n: Pick<Note, "text">, tag: string): boolean => extractTags(n.text).includes(nameKey(tag));

/** `[[Note Title]]` or `[[Note Title|shown text]]`. */
export const WIKI_LINK = "\\[\\[([^\\[\\]|\\n]+?)(?:\\|([^\\[\\]\\n]+?))?\\]\\]";
const WIKI_LINK_RE = new RegExp(WIKI_LINK, "g");
const COVERED = new RegExp(`(\`+)[\\s\\S]*?\\1|${WIKI_LINK}|!?\\[([^\\]\\n]*)\\]\\([^)\\s]+\\)|https?:\\/\\/[^\\s<>\\]]+`, "g");

/** The titles a note links to with `[[…]]`, trimmed, each once (case-insensitively), in order. Code is skipped. */
export function extractWikiLinks(markdown: string): string[] {
  if (markdown.indexOf("[[") < 0) return [];
  const hasFences = markdown.indexOf("```") >= 0 || markdown.indexOf("~~~") >= 0;
  const hasBackticks = markdown.indexOf("`") >= 0;
  const seen = new Map<string, string>();
  const code = codeReader();
  let start = 0;
  const len = markdown.length;
  while (start <= len) {
    let end = markdown.indexOf("\n", start);
    if (end < 0) end = len;
    const lineEnd = end > start && markdown.charCodeAt(end - 1) === 13 ? end - 1 : end;
    const line = markdown.slice(start, lineEnd);
    start = end + 1;
    if (hasFences && code(line)) continue;
    if (line.indexOf("[[") < 0) continue;
    const clean = hasBackticks && line.indexOf("`") >= 0 ? stripCodeSpans(line) : line;
    WIKI_LINK_RE.lastIndex = 0;
    for (let m = WIKI_LINK_RE.exec(clean); m; m = WIKI_LINK_RE.exec(clean)) {
      const t = m[1].trim();
      if (t) {
        const key = nameKey(t);
        if (!seen.has(key)) seen.set(key, t);
      }
    }
  }
  return [...seen.values()];
}

const noteTitleIndexCache = new WeakMap<readonly Note[], { len: number; byTitle: Map<string, Note> }>();

function titleIndexOf(notes: readonly Note[]): Map<string, Note> {
  const cached = noteTitleIndexCache.get(notes);
  if (cached && cached.len === notes.length) return cached.byTitle;
  const byTitle = new Map<string, Note>();
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    if (isTrashed(n)) continue;
    const key = nameKey(titleOf(n.text));
    if (!key) continue;
    const prev = byTitle.get(key);
    if (!prev || n.updatedAt > prev.updatedAt) byTitle.set(key, n);
  }
  noteTitleIndexCache.set(notes, { len: notes.length, byTitle });
  return byTitle;
}

/** The note a `[[Title]]` points at: the one whose title matches (case-insensitively); the most recently edited when several do. */
export function findNoteByTitle<T extends Note>(notes: T[], title: string): T | undefined {
  const needle = nameKey(title);
  if (!needle) return undefined;
  return titleIndexOf(notes).get(needle) as T | undefined;
}

/** "Linked from": the other notes that mention this note's title in a `[[…]]`, most recently edited first. */
export function backlinksFor<T extends Note>(note: Pick<Note, "id" | "text">, notes: T[]): T[] {
  const title = titleOf(note.text);
  if (title === "Untitled") return [];
  const needle = nameKey(title), written = unaccent(needle);
  const out: T[] = [];
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i]!;
    if (n.id === note.id || isTrashed(n) || n.text.indexOf("[[") < 0) continue;
    if (loweredNote(n).lower.indexOf(written) < 0) continue;
    if (extractWikiLinks(n.text).some((l) => { const to = nameKey(l); return to === needle || (to.startsWith(`${needle}#`) && !/\s/.test(to[needle.length + 1] ?? " ")); })) out.push(n);
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

// ---------------------------------------------------------------- links and capture provenance

/** A link a note may open: http(s) or mailto, nothing else (no `javascript:`, `data:`, `file:` or relative paths). */
export function safeUrl(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const u = v.trim();
  if (!u || u.length > 2000 || /[\s<>"`\\]/.test(u) || /[\u0000-\u001f\u007f]/.test(u)) return null;
  return /^(https?:\/\/[^/?#]+|mailto:[^@]+@[^@]+)/i.test(u) ? u : null;
}

/** Where a captured note came from: the page or document, and the app that sent it. */
export interface CaptureSource { url?: unknown; title?: unknown; app?: unknown }

const oneLine = (v: unknown, max = 200): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const hostOf = (url: string) => url.replace(/^[a-z]+:(\/\/)?/i, "").split(/[/?#]/)[0] ?? "";

/** The citation under a capture: `> — Source: [Title](url) · via App`. Empty when nothing usable is known. */
export function provenanceLine(source: CaptureSource | undefined): string {
  const url = safeUrl(source?.url);
  const app = oneLine(source?.app, 80);
  const label = (oneLine(source?.title) || (url ? hostOf(url) : "")).replace(/\[/g, "(").replace(/\]/g, ")");
  const what = url ? `[${label}](${url.replace(/\(/g, "%28").replace(/\)/g, "%29")})` : label;
  const parts = [what, app && (what ? `via ${app}` : app)].filter(Boolean);
  return parts.length ? `> — Source: ${parts.join(" · ")}` : "";
}

/**
 * The text of a captured note with its source kept as a citation footer instead of a bare URL in the body. A line that is only
 * the source URL (what the older capture template wrote) is dropped; capturing the same thing twice does not cite it twice.
 */
export function captureText(text: string, source: CaptureSource | undefined): string {
  const cite = provenanceLine(source);
  if (!cite) return text;
  const url = safeUrl(source?.url);
  let body = (url ? text.split("\n").filter((l) => l.trim() !== url).join("\n") : text).replace(/\n{3,}/g, "\n\n").trim();
  if (!body) body = oneLine(source?.title) || (url ? hostOf(url) : "") || "Capture";
  return body.includes(cite) ? body : `${body}\n\n${cite}`;
}
