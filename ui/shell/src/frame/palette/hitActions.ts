// What a person can do with a found thing (a note, a board task, an open tab) from the launcher without opening its app: a table
// by kind, read by the Actions menu and its keys (hitMenu.ts) and by the window that runs it (hitRun.ts). Pure: a row is offered
// only when the app that does it lists the action now and what its app said of the thing (`facts`, state/crossSearch.ts) allows it.
//
// To add a kind, add it to `BY_KIND`: the most useful first, what takes the thing away last with `danger`. Keep a kind to about
// seven rows, since Open and "Ask the agent instead" share the menu. The keys are the ones the apps' own launcher screens use
// for the same thing (⌘⇧C copies, ⌘⇧D is done, ⌘⇧B bookmarks, ⌘⇧P pins, ⌘⇧R runs).
import type { ActionInfo } from "@mini/types";
import { EDITOR_APP, FILES_APP, hitTarget, type CrossHit, type CrossKind } from "../../state/crossSearch";
import { fileVerbs, folderVerbs } from "./fileActions";
import type { MakePick } from "./make";
import { quickOf, quickRow } from "./quickAdd";
import { addDays, atMinute, clockSaid, dateOrder, parseQuickAdd, startOfDay, type QuickReminder } from "../../state/quickAdd";
import { REMINDER_REMOVE, REMINDER_SET } from "../../state/reminderTimersModel";

type Input = Record<string, unknown>;
/** Words picked from an answer: what is copied, and what is said when it is not all of it. */
export interface Picked { text: string; said?: string }

/** `still`: read just before it is taken back, and whether the thing is as this change left it. What somebody did since is never undone. */
export interface Back { input: Input; said: string; still?: { action: string; input: Input; so: (out: unknown) => boolean } }

export type HitDo =
  | { do: "copy"; text: string; said: string }
  /** Ask its app for the words first (an action that only reads), then copy them. `none`: what is said when there are none. */
  | { do: "copyFrom"; action: string; input: Input; pick: (out: unknown) => Picked | null; said: string; none: string }
  /** Run its app's action. `question` is what the confirm step asks when the action sends data out or deletes. */
  | {
    do: "run"; action: string; input: Input; said: string | ((out: unknown) => string); question: string;
    /** Read this first: the input depends on what is there now. */
    first?: { action: string; input: Input; add: (out: unknown) => Input };
    /** The way back when the app's own answer names none: the same action again, with what was there before. */
    back?: Back;
    /** The way back that only the answer names (what it was put away as). */
    backFrom?: (out: unknown) => { action: string; input: Input; said: string; /** Read this first, as above; what it throws is why nothing is taken back. */ first?: { action: string; input: Input; add: (out: unknown) => Input } } | null;
  }
  /** Close the tab through the Browser's own rows, which keep it in recently closed tabs. */
  | { do: "close" }
  | { do: "open"; appId: string; params: Input; /** In a view of its own beside what is open. Only Mini's window can. */ beside?: true }
  /** Make a file or folder, as "New…" does (makeRun.ts). */
  | { do: "make"; pick: MakePick }
  /** One more list to choose from. */
  | { do: "pick"; title: string; find: string; from: HitVerb[] }
  /** One line of text first, beginning with `value`. A sentence back says why that text cannot be used. */
  | { do: "form"; label: string; submit: string; value?: string; next: (text: string) => HitDo | string }
  /** The hit's own Run, as its detail beside the list runs it. */
  | { do: "trigger"; action: string; said: (out: unknown) => string };

export interface HitVerb { id: string; title: string; icon: string; key?: string; danger?: boolean; does: HitDo }
export interface HitContext { actions: readonly Pick<ActionInfo, "id">[]; installed: (appId: string) => boolean; now: number }

const COPY = "Mod+Shift+C", DONE = "Mod+Shift+D", PIN = "Mod+Shift+P", BOOKMARK = "Mod+Shift+B", RUN = "Mod+Shift+R";
const TASK_UPDATE = "teamboard.task.update.v1", TASK_GET = "teamboard.task.get.v1", NOTE_UPDATE = "notes.update.v1", NOTE_GET = "notes.get.v1", NOTE_CREATE = "notes.create.v1",
  BOOKMARK_ADD = "browser.bookmark.add.v1", FOCUS_START = "focus.session.start.v1", CHAT_READ = "agent.conversations.read.v1",
  EVENT_JOIN = "schedule.event.join.v1", RECIPE_RUN = "recipes.run.v1", BOT_TRIGGER = "agent.bot.trigger.v1";
/** Columns offered at once; the menu has a field that finds one by name. */
const COLUMNS_MAX = 60;

const obj = (v: unknown): Input => (v && typeof v === "object" && !Array.isArray(v) ? (v as Input) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
/** One line of an app's words, without what cannot be seen. */
const line = (s: string): string => s.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim();
/** The thing by name, short enough for a toast. */
export const named = (title: string): string => { const c = [...line(title)]; return `“${c.length > 60 ? `${c.slice(0, 59).join("").trimEnd()}…` : c.join("") || "Untitled"}”`; };
const isWeb = (url: string | undefined): url is string => !!url && /^https?:\/\//i.test(url);

/** A day as the board writes it (YYYY-MM-DD), by this device's calendar, `days` from `now`. */
export function dayAt(now: number, days = 0): string {
  const d = new Date(now);
  const at = new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
  return `${String(at.getFullYear()).padStart(4, "0")}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
}

/** `[title](address)`: a bracket in the title or a round one in the address would end it early, so both are written so they do not. */
export function markdownLink(title: string, url: string): string {
  const words = line(title).replace(/([\\[\]])/g, "\\$1") || url;
  return `[${words}](${url.replace(/[\s()<>]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`)})`;
}

/** `text` with `more` as its last line; nothing that was there changes. */
export const withLine = (text: string, more: string): string => (text === "" || text.endsWith("\n") ? text + more : `${text}\n${more}`);

/** The newest thing the assistant said in a chat, from `agent.conversations.read.v1` with its turns. */
export function lastAnswer(out: unknown): Picked | null {
  const o = obj(out), turns = Array.isArray(o.turns) ? o.turns.map(obj) : [];
  const last = turns.map((t) => t.who === "mini" && !!str(t.text)).lastIndexOf(true);
  if (last < 0) return null;
  // Only the oldest turn that is given may be shortened to fit; when that is this one, say so.
  return { text: str(turns[last]?.text), ...(o.cut === true && last === 0 ? { said: "Copied the start of the last answer. Open the chat for all of it." } : {}) };
}

type Rows = (h: CrossHit & { ref: string }, c: HitContext & { has: (id: string) => boolean }) => HitVerb[];
const ws = (h: CrossHit): Input => (h.workspace ? { expectedWorkspace: h.workspace } : {});

const task: Rows = (h, c) => {
  const f = h.facts, name = named(h.title), columns = f?.columns ?? [], out: HitVerb[] = [];
  const at = columns.find((x) => x.id === f?.column);
  // With a review set up, that column is reached from the task's own card only.
  const doneColumn = f?.reviewed ?? columns[columns.length - 1]?.id;
  const done = !!at && at.id === doneColumn && columns.length > 1;
  if (at && f && !f.readOnly && c.has(TASK_UPDATE)) {
    const change = (input: Input, before: Input, said: string, question: string): HitDo =>
      ({ do: "run", action: TASK_UPDATE, input: { id: h.ref, ...input }, said, question, back: { input: { id: h.ref, ...before }, said: `Put ${name} back.`, still: { action: TASK_GET, input: { id: h.ref }, so: (o) => (input.column === undefined || obj(o).columnId === input.column) && (input.due === undefined || (obj(o).due ?? null) === input.due) } } });
    const move = (to: { id: string; name: string }): HitDo => change({ column: to.id }, { column: at.id }, `Moved ${name} to ${line(to.name)}.`, `Move ${name} to ${line(to.name)}?`);
    const last = columns.find((x) => x.id === doneColumn), first = columns[0];
    if (done && first) out.push({ id: "undone", title: "Mark as not done", icon: "undo", key: DONE, does: change({ column: first.id }, { column: at.id }, `${name} is open again.`, `Mark ${name} as not done?`) });
    else if (last && !f.reviewed && columns.length > 1) out.push({ id: "done", title: "Mark as done", icon: "check", key: DONE, does: change({ column: last.id }, { column: at.id }, `Marked ${name} as done.`, `Mark ${name} as done?`) });
    const others = columns.filter((x) => x.id !== at.id && x.id !== f.reviewed).slice(0, COLUMNS_MAX);
    // Not a list of one that says what the row above says.
    if (others.some((x) => x.id !== (done ? first?.id : doneColumn))) out.push({ id: "move", title: "Move to…", icon: "columns", does: { do: "pick", title: `Move ${name}`, find: "Find a column", from: others.map((x) => ({ id: `move:${x.id}`, title: line(x.name), icon: "columns", does: move(x) })) } });
    if (!done) {
      const due = (day: string | null, said: string, question: string) => change({ due: day }, { due: f.due ?? null }, said, question);
      const today = dayAt(c.now), tomorrow = dayAt(c.now, 1);
      if (f.due !== today) out.push({ id: "today", title: "Due today", icon: "cal", does: due(today, `${name} is due today.`, `Make ${name} due today?`) });
      if (f.due !== tomorrow) out.push({ id: "tomorrow", title: "Due tomorrow", icon: "cal", does: due(tomorrow, `${name} is due tomorrow.`, `Make ${name} due tomorrow?`) });
      if (f.due) out.push({ id: "undated", title: "Clear due date", icon: "x", does: due(null, `Cleared the due date of ${name}.`, `Clear the due date of ${name}?`) });
    }
  }
  if (!done && c.has(FOCUS_START)) out.push({
    id: "focus", title: "Start a focus block on it", icon: "clock",
    does: {
      do: "run", action: FOCUS_START, input: { title: line(h.title).slice(0, 200), linkedTaskId: h.ref, ...ws(h) }, question: `Start a focus block on ${name}?`,
      said: (o) => { const m = obj(obj(o).session).durationMin; return `Started a focus block on ${name}${typeof m === "number" ? `, ${m} minutes` : ""}.`; },
    },
  });
  return out;
};

const note: Rows = (h, c) => {
  const name = named(h.title), pinned = h.facts?.pinned, out: HitVerb[] = [];
  const noteOf = (o: unknown) => obj(obj(o).note);
  if (c.has(NOTE_GET)) out.push({ id: "copy", title: "Copy its text", icon: "copy", key: COPY, does: { do: "copyFrom", action: NOTE_GET, input: { id: h.ref, ...ws(h) }, pick: (o) => { const text = str(noteOf(o).text); return text ? { text } : null; }, said: "Copied the note's text.", none: "That note is empty." } });
  if (c.has(NOTE_GET) && c.has(NOTE_UPDATE)) out.push({
    id: "line", title: "Add a line to it…", icon: "plus",
    does: {
      do: "form", label: "Line to add", submit: "Add it",
      next: (text) => ({
        do: "run", action: NOTE_UPDATE, input: { id: h.ref, ...ws(h) }, question: `Add a line to ${name}?`, said: `Added a line to ${name}.`,
        // The note as it is now, and only that: one edited in between is left alone, and Notes says so.
        first: { action: NOTE_GET, input: { id: h.ref, ...ws(h) }, add: (o) => { const n = noteOf(o); if (typeof n.text !== "string") throw new Error("Mini could not read that note, so nothing was added."); return { text: withLine(n.text, text), ...(typeof n.updatedAt === "number" ? { expectedUpdatedAt: n.updatedAt } : {}) }; } },
      }),
    },
  });
  if (pinned !== undefined && c.has(NOTE_UPDATE)) out.push({
    id: "pin", title: pinned ? "Unpin it" : "Pin it", icon: "pin", key: PIN,
    does: { do: "run", action: NOTE_UPDATE, input: { id: h.ref, pinned: !pinned, ...ws(h) }, question: `${pinned ? "Unpin" : "Pin"} ${name}?`, said: `${pinned ? "Unpinned" : "Pinned"} ${name}.`, back: { input: { id: h.ref, pinned, ...ws(h) }, said: `${pinned ? "Pinned" : "Unpinned"} ${name}.` } },
  });
  return out;
};

const copyAddress = (h: CrossHit): HitVerb[] => (h.url ? [{ id: "copy", title: "Copy its address", icon: "copy", key: COPY, does: { do: "copy", text: h.url, said: "Copied the address." } }] : []);
const bookmark = (h: CrossHit, c: { has: (id: string) => boolean }): HitVerb[] => (isWeb(h.url) && c.has(BOOKMARK_ADD) ? [{
  id: "bookmark", title: "Bookmark it", icon: "bookmark", key: BOOKMARK,
  does: { do: "run", action: BOOKMARK_ADD, input: { url: h.url, title: h.title }, question: `Bookmark ${named(h.title)}?`, said: (o) => (obj(o).created === false ? `${named(h.title)} was in your bookmarks already.` : `Bookmarked ${named(h.title)}.`) },
}] : []);

const tab: Rows = (h, c) => [
  ...copyAddress(h),
  ...bookmark(h, c),
  ...(isWeb(h.url) ? [{ id: "markdown", title: "Copy as a Markdown link", icon: "link", does: { do: "copy" as const, text: markdownLink(h.title, h.url), said: "Copied the link." } }] : []),
  { id: "close", title: "Close it", icon: "x", danger: true, does: { do: "close" } },
];

/** A bookmark, a page the team shares or a visited page. One its app keeps out of other apps is not saved in Notes from here. */
const saveAsNote: Rows = (h, c) => (isWeb(h.url) && !h.facts?.private && c.has(NOTE_CREATE) ? [{
  id: "note", title: "Save it as a note", icon: "note",
  does: { do: "run", action: NOTE_CREATE, input: { text: line(h.title) || h.url, url: h.url, sourceTitle: line(h.title), ...ws(h) }, question: `Save ${named(h.title)} as a note?`, said: `Saved ${named(h.title)} as a note.` },
}] : []);

const file: Rows = (h, c) => [
  { id: "copy", title: "Copy its path", icon: "copy", key: COPY, does: { do: "copy", text: h.ref, said: "Copied the path." } },
  // Return shows a found file in Files already without the Editor, and one the Editor has nothing to show of.
  ...(c.installed(FILES_APP) && (h.kind === "recent" || hitTarget(h, c.installed)?.appId === EDITOR_APP) ? [{ id: "files", title: "Show in Files", icon: "folder", does: { do: "open" as const, appId: FILES_APP, params: { path: h.ref } } }] : []),
  ...fileVerbs(h.ref, c),
];

const folder: Rows = (h, c) => [
  { id: "copy", title: "Copy its path", icon: "copy", key: COPY, does: { do: "copy", text: h.ref, said: "Copied the path." } },
  ...folderVerbs(h.ref, c),
];

/** One matching line of a file or a note: about the line, not about the file it is in. Its number means nothing in a note. */
const foundLine: Rows = (h, c) => {
  const to = hitTarget(h, c.installed);
  return [
    { id: "copy", title: "Copy the line", icon: "copy", key: COPY, does: { do: "copy", text: h.hay ?? "", said: "Copied the line." } },
    ...(h.kind === "file" ? [{ id: "where", title: "Copy path and line number", icon: "link", does: { do: "copy" as const, text: `${h.ref}:${h.line ?? 1}`, said: "Copied the path and line number." } }] : []),
    ...(to ? [{ id: "beside", title: "Open beside", icon: "columns", does: { do: "open" as const, ...to, beside: true as const } }] : []),
    ...(h.kind === "file" && to?.appId === EDITOR_APP && c.installed(FILES_APP) ? [{ id: "files", title: "Show in Files", icon: "folder", does: { do: "open" as const, appId: FILES_APP, params: { path: h.ref } } }] : []),
  ];
};

const chat: Rows = (h, c) => (c.has(CHAT_READ) ? [{ id: "copy", title: "Copy the last answer", icon: "copy", key: COPY, does: { do: "copyFrom", action: CHAT_READ, input: { id: h.ref, turns: true }, pick: lastAnswer, said: "Copied the last answer.", none: "There is no answer to copy in that chat yet." } }] : []);

const recipe: Rows = (h, c) => (h.facts?.runs && c.has(RECIPE_RUN) ? [{
  id: "run", title: "Run it", icon: "play", key: RUN,
  does: { do: "trigger", action: RECIPE_RUN, said: (o) => { const s = line(str(obj(o).summary)); return s ? `${named(h.title)}: ${s}` : `Ran ${named(h.title)}.`; } },
}] : []);

const bot: Rows = (h, c) => (h.blocked || !c.has(BOT_TRIGGER) ? [] : [{
  id: "run", title: "Run it now", icon: "play", key: RUN,
  does: { do: "trigger", action: BOT_TRIGGER, said: (o) => (obj(o).fired === false ? `${named(h.title)} did not run. Open it to see why.` : `${named(h.title)} ran.`) },
}]);

/** From ten minutes before it starts until it ends, as the Schedule itself joins it. */
const event: Rows = (h, c) => {
  const call = h.facts?.call, name = named(h.title);
  return call && c.now >= call.from && c.now < call.until && c.has(EVENT_JOIN) ? [{
    id: "join", title: "Join it", icon: "present",
    does: { do: "run", action: EVENT_JOIN, input: { id: h.ref }, question: `Join ${name}?`, said: (o) => (obj(o).joined === false ? line(str(obj(o).message)) || `Could not join ${name}.` : line(str(obj(o).message)) || `Joining ${name}.`) },
  }] : [];
};

const BY_KIND: Partial<Record<CrossKind, Rows>> = {
  task, note, tab, event, recent: file, file, folder, chat, recipe, bot,
  bookmark: (h, c) => [...copyAddress(h), ...saveAsNote(h, c)],
  teampage: (h, c) => [...copyAddress(h), ...saveAsNote(h, c), ...bookmark(h, c)],
  history: (h, c) => [...copyAddress(h), ...saveAsNote(h, c), ...bookmark(h, c)],
};

const REMINDED: ReadonlySet<CrossKind> = new Set(["note", "task", "chat", "file", "recent", "folder", "document", "tab", "bookmark", "teampage", "history"]);
/** A reminder that opens the thing again. A web page is kept by its address, and one its app keeps to itself is not offered. */
function remind(h: CrossHit, c: HitContext): HitVerb[] {
  const set = c.actions.find((a) => a.id === REMINDER_SET) as ActionInfo | undefined, to = hitTarget(h, c.installed);
  const takes = !!(set?.input as { properties?: Record<string, unknown> } | undefined)?.properties?.about;
  const about = isWeb(h.url) ? { app: h.appId, url: h.url } : to ? { app: to.appId, params: to.params } : null;
  if (!takes || !set || !about || !REMINDED.has(h.kind) || h.facts?.private) return [];
  const title = line(h.title).slice(0, 200) || "Untitled", name = named(h.title);
  const at = (q: Omit<QuickReminder, "kind" | "title" | "notes" | "needsTime">): HitDo | null => {
    const made = quickOf(quickRow({ kind: "reminder", title, needsTime: false, notes: [], ...q }, () => set, c.now) ?? undefined);
    return made && {
      do: "run", action: REMINDER_SET, input: { ...made.input, about: { ...about, ...(h.workspace ? { workspace: h.workspace } : {}) } }, said: made.made, question: `Set a reminder about ${name}?`,
      backFrom: (o) => { const id = str(obj(o).id); return id ? { action: REMINDER_REMOVE, input: { id }, said: "Took the reminder off." } : null; },
    };
  };
  const once = (id: string, words: string, when: number): HitVerb[] => { const does = at({ at: when, repeat: null }); return does ? [{ id: `remind:${id}`, title: words, icon: "clock", does }] : []; };
  const today = startOfDay(c.now), evening = atMinute(today, 18 * 60), monday = addDays(today, ((8 - new Date(today).getDay()) % 7) || 7);
  return [{
    id: "remind", title: "Remind me about it…", icon: "bell",
    does: { do: "pick", title: `Remind me about ${name}`, find: "Find a time", from: [
      ...once("hour", "In an hour", c.now + 60 * 60_000),
      ...(evening - c.now > 60 * 60_000 ? once("evening", `This evening at ${clockSaid(evening)}`, evening) : []),
      ...once("tomorrow", `Tomorrow at ${clockSaid(atMinute(addDays(today, 1), 9 * 60))}`, atMinute(addDays(today, 1), 9 * 60)),
      ...(monday > addDays(today, 1) ? once("monday", `Monday at ${clockSaid(atMinute(monday, 9 * 60))}`, atMinute(monday, 9 * 60)) : []),
      { id: "remind:when", title: "Another time…", icon: "cal", does: {
        do: "form", label: "When, such as Friday at 3pm", submit: "Set it",
        next: (text) => {
          const q = parseQuickAdd(`remind me to look ${text}`, { now: c.now, order: dateOrder() });
          return (q?.kind === "reminder" && !q.needsTime && q.title === "Look" && at({ at: q.at, repeat: q.repeat, ...(q.minutes ? { minutes: q.minutes } : {}) })) || "Say when, like “Friday at 3pm”, “in 2 hours” or “every Monday at 9”.";
        },
      } },
    ] },
  }];
}

/** What can be done with `h` now, the most useful first and what takes it away last. */
export function hitVerbs(h: CrossHit, c: HitContext): HitVerb[] {
  const ids = new Set(c.actions.map((a) => a.id));
  const ref = h.ref ?? "";
  if (!ref && h.kind !== "bookmark" && h.kind !== "teampage" && h.kind !== "history") return [];
  const rows = [...((h.phrase ? foundLine : BY_KIND[h.kind])?.({ ...h, ref }, { ...c, has: (id) => ids.has(id) }) ?? []), ...remind(h, c)];
  return [...rows.filter((r) => !r.danger), ...rows.filter((r) => r.danger)];
}

/** The verb `id` names, in the table or in a list one of its rows opens. */
export function verbById(verbs: readonly HitVerb[], id: string): HitVerb | undefined {
  for (const v of verbs) {
    if (v.id === id) return v;
    const inside = v.does.do === "pick" ? v.does.from.find((x) => x.id === id) : undefined;
    if (inside) return inside;
  }
  return undefined;
}

/** What Return does with a file, by name, since the menu may offer its other place beside it, and with a session that is on. Null:
 *  the launcher's own word says it. */
export function openTitle(h: Pick<CrossHit, "kind" | "ref" | "facts">, installed: (appId: string) => boolean, now = Date.now()): string | null {
  if (h.kind === "live") return h.facts?.on && now < h.facts.on.until ? "Join the session" : null;
  if (h.kind === "folder") return "Open in Files";
  if (h.kind === "recent") return "Open in the Editor";
  return h.kind === "file" ? (hitTarget({ ...h, id: "", title: "", appId: FILES_APP }, installed)?.appId === EDITOR_APP ? "Open in the Editor" : "Show in Files") : null;
}
