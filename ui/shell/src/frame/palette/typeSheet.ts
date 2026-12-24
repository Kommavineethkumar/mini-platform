// "What you can type": whole sentences the launcher understands, in a few named groups, shown for "?". Words after it narrow them
// ("? date"), and a plain question for it ("what can I type", "help with search") is one row that opens it. Return puts an
// example in the field, as if it had been typed: it is there to change, and nothing runs. Each is read by the very parser that answers it when typed (`works`), so one this Mini cannot do now
// (its app is not here, the words changed) is not shown, and typeSheet.test.ts fails when one stops working. Pure.
import type { ActionInfo } from "@mini/types";
import { formatShortcut } from "@mini/kit";
import { readByTeam, type TeamKnown } from "../../state/byTeam";
import { readByTime, readingAt } from "../../state/byTime";
import { byTimeSources } from "../../state/byTimeAsk";
import { calculate } from "../../state/calc";
import { readGlance } from "../../state/dayGlance";
import { glanceSources } from "../../state/dayGlanceAsk";
import { canLook, readLines } from "../../state/fileLines";
import { readNeedsAsk } from "../../state/needsYou";
import { CARD_NAMES, KEPT_SEARCH, readPerson } from "../../state/people";
import type { PaletteItem } from "../../state/rank";
import { REMINDER_LIST } from "../../state/reminderTimersModel";
import { readsAsQuestion } from "./answerHere";
import { selectionUrl } from "./barRows";
import type { PaletteGroup } from "./bar";
import { readLead } from "./leadWords";
import { makeItems, makeOf } from "./make";
import { readGo } from "./openNow";
import { LIST_ACTION, readPath } from "./pathWalk";
import { canList } from "./people";
import { quickAddItems, quickOf } from "./quickAdd";
import { readRemindersAsk } from "./reminders";
import { sendSource } from "./sendContent";
import { SEND_TO_KEY } from "./sendTo";
import { SETTINGS } from "./settingRows";
import { sortOffer } from "./sortRead";
import { typedSetting } from "./settingWords";
import { findTools } from "./textToolRows";
import { placesNow, readPlace } from "./typedPlace";
import { readUndoAsk } from "./undoTyped";

export const SHEET_KEY = "?";
/** The command that shows it, handled by the palette itself. */
export const SHEET_COMMAND = "launcher.whatToType";
export const SHEET_TITLE = "What you can type";
export const SHEET_LINE = `${SHEET_TITLE}. Pick one to put it in the field.`;
const PREFIX = "type:";

export interface SheetContext {
  actions: readonly ActionInfo[];
  now: number;
  /** The Agent is here to be asked. */
  agent: boolean;
  /** Something is open to go to. */
  open: boolean;
  /** The place on screen is a team's. */
  team: boolean;
  /** The floating launcher: it cannot send, and lists no open views. */
  standalone: boolean;
  /** Something done from here can be taken back. */
  undo: boolean;
}
export interface Example {
  id: string;
  /** The heading it stands under. */
  group: string;
  icon: string;
  text: string;
  /** One line: what it does. */
  says: string;
  /** Other words that find it after "?". */
  words: string;
  works: (text: string, c: SheetContext) => boolean;
}

const NOBODY: TeamKnown = { people: new Map(), apps: [], me: undefined };
const makes = (kind: string) => (text: string, c: SheetContext): boolean => { const r = quickOf(quickAddItems(text, c.actions, c.now)[0]); return r?.quick.kind === kind && !r.ask; };
const makesNote = (text: string, c: SheetContext): boolean => makeOf(makeItems(text, { actions: c.actions, app: (id) => c.actions.find((a) => a.appId === id)?.appName ?? null, others: [], row: () => undefined, folder: false, workspace: false, usage: new Map(), now: c.now }, [], false).items[0])?.make === "note";
const tool = (id: string) => (text: string): boolean => findTools(text).some((f) => f.tool.id === id && f.named && !!f.rest);

export const EXAMPLES: readonly Example[] = [
  { id: "go", group: "Find and open", icon: "arrow-r", text: "open budget", says: "Goes to the thing of yours with that name. You can give it a word of your own from its actions.", words: "find search app file note own word alias shortcut", works: (t) => { const l = readLead(t); return l?.verb === "open" && !!l.words; } },
  { id: "notes", group: "Find and open", icon: "search", text: "in notes budget", says: "Looks for “budget” in your notes only. You can also start with in files, in tabs or in chats.", words: "search filter only place", works: (t, c) => !!readPlace(t, placesNow(c.actions))?.place.kinds },
  { id: "when", group: "Find and open", icon: "clock", text: "notes from last week", says: "Finds by time. Try files last 3 months or tasks due friday too.", words: "search date dates day month year when changed", works: (t, c) => { const b = readByTime(t, readingAt(c.now)); return !!b?.span && byTimeSources(b, c.actions).size > 0; } },
  { id: "lines", group: "Find and open", icon: "file", text: "lines with budget", says: "Finds the lines that say it, inside your files. Put words in quotes to find them exactly.", words: "search text inside content quote phrase", works: (t, c) => { const l = readLines(t); return !!l?.sure && canLook(l, c.actions); } },
  { id: "path", group: "Find and open", icon: "folder", text: "/", says: "Lists your folders. Keep typing, like /Reports/, to go into one.", words: "folder path browse directory", works: (t, c) => !!readPath(t)?.lead && canList(c.actions, LIST_ACTION) },
  { id: "open", group: "Find and open", icon: "layers", text: "go to", says: "Lists everything you have open, the last one you used first.", words: "switch tab window", works: (t, c) => c.open && !c.standalone && !!readGo(t)?.list },
  { id: "send", group: "Find and open", icon: "send", text: "https://example.com", says: `Opens a link. Press ${formatShortcut(SEND_TO_KEY)} on it to send it to another app instead.`, words: "link web address url website share", works: (t, c) => !c.standalone && !!selectionUrl(t) && !!sendSource({ id: "web:address", kind: "web", title: "" }, { typed: t, selection: null }, c.actions) },
  { id: "today", group: "Your day", icon: "clock", text: "today", says: "Shows your day: events, tasks and reminders. Try tomorrow or free tomorrow too.", words: "date calendar agenda schedule", works: (t, c) => { const g = readGlance(t, { now: c.now, order: "dmy" }); return !!g && glanceSources(g, c.actions).size > 0; } },
  { id: "needs", group: "Your day", icon: "bell", text: "what needs me", says: "Lists what waits for you: requests, mentions and things that stopped.", words: "inbox approvals unread waiting notifications", works: (t) => readNeedsAsk(t) === "needs" },
  { id: "reminders", group: "Your day", icon: "bell", text: "my reminders", says: "Lists the reminders and timers you have set.", words: "alarm timer list", works: (t, c) => readRemindersAsk(t)?.list === "all" && canList(c.actions, REMINDER_LIST) },
  { id: "event", group: "Make", icon: "cal", text: "lunch with Sam tomorrow 1pm", says: "Puts it in your calendar. You see the day and time before you add it.", words: "add new date meeting schedule", works: makes("event") },
  { id: "reminder", group: "Make", icon: "bell", text: "remind me to call Ana at 5pm", says: "Sets a reminder for the time you say.", words: "reminders add new time timer alarm", works: makes("reminder") },
  { id: "task", group: "Make", icon: "kanban", text: "task send budget friday", says: "Adds a task, with its day if you say one.", words: "add new todo due date", works: makes("task") },
  { id: "note", group: "Make", icon: "note", text: "new note Groceries", says: "Starts a note with that name. Type new alone to see what else you can make.", words: "add write jot create file folder chat", works: makesNote },
  { id: "sort", group: "Make", icon: "layers", text: "buy milk, call Ana tomorrow 3pm", says: "Puts each part in the app it belongs in. A pasted message works too, and you can undo any.", words: "add several paste message", works: (t, c) => !!sortOffer(t, { now: c.now, order: "dmy" }, (id) => c.actions.find((a) => a.id === id))?.lead },
  { id: "person", group: "People", icon: "user", text: "message Sam", says: "Writes to someone by name. Try call Sam, tasks for Sam or just the name.", words: "person teammate contact chat phone", works: (t, c) => readPerson(t)?.want === "message" && (c.team || [KEPT_SEARCH, CARD_NAMES].some((id) => canList(c.actions, id))) },
  { id: "team", group: "People", icon: "users", text: "what the team shared this week", says: "Finds what teammates did. Try from Ana, team decisions or who do I ask about pricing.", words: "teammate decisions date", works: (t, c) => c.team && !!readByTeam(t, readingAt(c.now), NOBODY) },
  { id: "setting", group: "Change and take back", icon: "gear", text: "text size large", says: "Changes the setting right here, and shows what it was before.", words: "settings turn on off dark mode", works: (t, c) => { const s = typedSetting(t, SETTINGS, c.now); return !!s?.option && s.entry.here?.() !== false && !s.entry.locked?.(); } },
  { id: "undo", group: "Change and take back", icon: "undo", text: "undo", says: "Lists what you just did from here. Pick one to take it back.", words: "mistake back revert restore", works: (t, c) => c.undo && !!readUndoAsk(t) },
  { id: "sum", group: "Numbers and text", icon: "plus", text: "18% of 240", says: "Works out the answer. Units work too, like 5 km in miles.", words: "calculate calculator maths convert unit percent", works: (t) => calculate(t) !== null },
  { id: "case", group: "Numbers and text", icon: "edit", text: "uppercase see you at eight", says: "Writes the words in capitals, ready to copy. Type text tools to see them all.", words: "capitals tool tools format", works: tool("upper") },
  { id: "ask", group: "Ask", icon: "agent", text: "how do I get better at naming things?", says: "Asks Mini's agent, or gives you a quick answer right here.", words: "question answer agent ai", works: (t, c) => c.agent && readsAsQuestion(t) },
  { id: "about", group: "Ask", icon: "note", text: "summarise @", says: "Asks about something of yours. Type its first letters after @ and pick it.", words: "question mention note file agent", works: (_t, c) => c.agent },
];

/** What of the sheet this Mini can do now. */
export const examplesNow = (c: SheetContext): Example[] => EXAMPLES.filter((e) => e.works(e.text, c));

/** What was asked: the sheet itself, with the words that narrow it, or in a sentence, which gets one row that leads there. */
export interface SheetAsk { how: "sheet" | "row"; words: string }
const HERE = "(?: here| in (?:the )?(?:command bar|launcher|search|field|mini))?";
const WHOLE = new RegExp(`^(?:help|what (?:can i|you can|do i|should i|to) (?:type|write|search|find|say)${HERE}|how (?:do i|to|can i) (?:search|type|use (?:this|the (?:command bar|launcher)|search))${HERE})$`);
const ABOUT = /^(?:help (?:with|on|about|for)|how (?:do i|to|can i) (?:search|type|filter)(?: things)?(?: by| for| in| with)?|what can i type (?:about|for|with)) (.+)$/;
/** Words of a question that name nothing on the sheet. */
const SMALL = new Set("a an the by for in of on to with my me i about and or how do can what is typing type things thing".split(" "));

/** Did the person ask for the sheet? */
export function asksSheet(typed: string): SheetAsk | null {
  const t = typed.trim().toLowerCase().replace(/\s+/g, " ");
  if (t.startsWith(SHEET_KEY)) return { how: "sheet", words: t.slice(1).trim() };
  const s = t.replace(/[?.!]+$/, "").trim();
  if (WHOLE.test(s)) return { how: "row", words: "" };
  const about = ABOUT.exec(s)?.[1];
  return about ? { how: "row", words: about } : null;
}

const wordsOf = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{N}%@/]+/u).filter(Boolean);
/** The examples these words are about, each word the beginning of one of theirs; all of them for no words. `subject`: only what an
 *  example is about counts, never a word it happens to hold ("help with budget" is no question about this field). */
export function narrowed(examples: readonly Example[], words: string, subject = false): readonly Example[] {
  const said = wordsOf(words), named = said.filter((w) => !SMALL.has(w)), want = named.length ? named : said;
  // "dates" finds "date", and "search by date" what is about both.
  const stem = (w: string) => (w.length > 3 ? w.replace(/s$/, "") : w);
  if (!want.length) return examples;
  const about = (of: (e: Example) => string) => examples.filter((e) => { const has = wordsOf(of(e)); return want.every((w) => has.some((h) => h.startsWith(stem(w)))); });
  if (subject) return about((e) => `${e.group} ${e.words}`);
  const sure = about((e) => `${e.text} ${e.group} ${e.words}`);
  // What an example only mentions in passing counts when nothing is about these words.
  return sure.length ? sure : about((e) => `${e.text} ${e.group} ${e.words} ${e.says}`);
}

/** The sheet is what the list shows now. */
export function showsSheet(typed: string, examples: readonly Example[]): boolean {
  const ask = asksSheet(typed);
  return ask?.how === "sheet" && narrowed(examples, ask.words).length > 0;
}

/** The one row for a question about the sheet: it puts "?" and the subject in the field, which shows it. */
export const LEAD_ID = "sheet";
const leadTo = (words: string): Example => ({ id: LEAD_ID, group: "", icon: "info", text: words ? `${SHEET_KEY} ${words}` : SHEET_KEY, says: "Shows examples of what this field understands.", words: "", works: () => true });

const row = (e: Example): PaletteItem => ({ id: `${PREFIX}${e.id}`, kind: "view", title: e.id === LEAD_ID ? SHEET_TITLE : e.text, icon: e.icon, data: e });
export const exampleOf = (it: PaletteItem | undefined): Example | null => (it?.id.startsWith(PREFIX) ? (it.data as Example) : null);

/** The sheet in the launcher's list; `groups` as they are when it was not asked for. */
export function placeSheet(groups: PaletteGroup[], typed: string, examples: readonly Example[]): PaletteGroup[] {
  const ask = asksSheet(typed), fit = ask ? narrowed(examples, ask.words, ask.how === "row") : [];
  if (!ask || !fit.length) return groups;
  if (ask.how === "sheet") return [...new Set(fit.map((e) => e.group))].map((g): PaletteGroup => ({ kind: "view", key: `${PREFIX}${g}`, title: g, items: fit.filter((e) => e.group === g).map(row) }));
  // The command that shows it is the same row again.
  const rest = groups.map((g) => ({ ...g, items: g.items.filter((i) => i.id !== `command:${SHEET_COMMAND}`) })).filter((g) => g.items.length);
  return [{ kind: "view", key: `${PREFIX}${LEAD_ID}`, title: "Help", items: [row(leadTo(ask.words))] }, ...rest];
}

/** The one example closest to words nothing was found for: a time or a day makes something, a question asks, a number is worked out. */
export function fittingExample(typed: string, examples: readonly Example[]): Example | null {
  const by = (id: string) => examples.find((e) => e.id === id), t = typed.trim().toLowerCase();
  const want = /\?$/.test(t) ? by("ask")
    : /\b(remind|reminder|remember|forget|call|alarm)\b/.test(t) ? by("reminder")
    : /\b(today|tomorrow|tonight|week|mon|tues|wednes|thurs|fri|satur|sun)(day)?\b|\d\s*(am|pm)\b|\d:\d\d|\b(meet|meeting|lunch|dinner|event)\b/.test(t) ? by("event")
    : /\b(turn|switch|set|change|size|mode|setting|settings)\b/.test(t) ? by("setting")
    : /\d/.test(t) ? by("sum")
    : by("notes");
  return want ?? examples[0] ?? null;
}
