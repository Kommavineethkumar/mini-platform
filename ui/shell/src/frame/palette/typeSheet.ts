// "What you can type": a few whole sentences the launcher understands, shown for "?" and "help". Return puts one in the field,
// as if it had been typed. Each is read by the very parser that answers it when typed (`works`), so one this Mini cannot do now
// (its app is not here, the words changed) is not shown, and typeSheet.test.ts fails when one stops working. Pure.
import type { ActionInfo } from "@mini/types";
import { formatShortcut } from "@mini/kit";
import { readByTeam, type TeamKnown } from "../../state/byTeam";
import { readingAt } from "../../state/byTime";
import { calculate } from "../../state/calc";
import { readGlance } from "../../state/dayGlance";
import { glanceSources } from "../../state/dayGlanceAsk";
import type { PaletteItem } from "../../state/rank";
import { readsAsQuestion } from "./answerHere";
import { selectionUrl } from "./barRows";
import type { PaletteGroup } from "./bar";
import { readGo } from "./openNow";
import { quickAddItems, quickOf } from "./quickAdd";
import { sendSource } from "./sendContent";
import { SEND_TO_KEY } from "./sendTo";
import { SETTINGS } from "./settingRows";
import { sortOffer } from "./sortRead";
import { typedSetting } from "./settingWords";
import { findTools } from "./textToolRows";
import { placesNow, readPlace } from "./typedPlace";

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
}
export interface Example {
  id: string;
  /** The heading it stands under. */
  group: string;
  icon: string;
  text: string;
  /** One line: what it does. */
  says: string;
  works: (text: string, c: SheetContext) => boolean;
}

const NOBODY: TeamKnown = { people: new Map(), apps: [], me: undefined };
const makes = (kind: string) => (text: string, c: SheetContext): boolean => { const r = quickOf(quickAddItems(text, c.actions, c.now)[0]); return r?.quick.kind === kind && !r.ask; };
const tool = (id: string) => (text: string): boolean => findTools(text).some((f) => f.tool.id === id && f.named && !!f.rest);

export const EXAMPLES: readonly Example[] = [
  { id: "notes", group: "Find", icon: "search", text: "in notes budget", says: "Looks for “budget” in your notes only. You can also start with in files, in tabs or in chats.", works: (t, c) => !!readPlace(t, placesNow(c.actions))?.place.kinds },
  { id: "open", group: "Find", icon: "layers", text: "go to", says: "Lists everything you have open, the last one you used first.", works: (t, c) => c.open && !c.standalone && !!readGo(t)?.list },
  { id: "team", group: "Find", icon: "users", text: "what the team shared this week", says: "Finds what teammates did. Try a name, an app or decisions, like from Ana or team decisions.", works: (t, c) => c.team && !!readByTeam(t, readingAt(c.now), NOBODY) },
  { id: "event", group: "Make", icon: "cal", text: "lunch with Sam tomorrow 1pm", says: "Puts it in your calendar. You see the day and time before you add it.", works: makes("event") },
  { id: "reminder", group: "Make", icon: "bell", text: "remind me to call Ana at 5pm", says: "Sets a reminder for the time you say.", works: makes("reminder") },
  { id: "sort", group: "Make", icon: "layers", text: "buy milk, call Ana tomorrow 3pm", says: "Puts each part in the app it belongs in. A pasted message works too, and you can undo any.", works: (t, c) => !!sortOffer(t, { now: c.now, order: "dmy" }, (id) => c.actions.find((a) => a.id === id))?.lead },
  { id: "today", group: "Today", icon: "clock", text: "today", says: "Shows your day: events, tasks and reminders. Try tomorrow or free tomorrow too.", works: (t, c) => { const g = readGlance(t, { now: c.now, order: "dmy" }); return !!g && glanceSources(g, c.actions).size > 0; } },
  { id: "setting", group: "Change a setting", icon: "gear", text: "text size large", says: "Changes the setting right here, and shows what it was before.", works: (t, c) => { const s = typedSetting(t, SETTINGS, c.now); return !!s?.option && s.entry.here?.() !== false && !s.entry.locked?.(); } },
  { id: "sum", group: "Work with numbers and text", icon: "plus", text: "18% of 240", says: "Works out the answer. Units work too, like 5 km in miles.", works: (t) => calculate(t) !== null },
  { id: "case", group: "Work with numbers and text", icon: "edit", text: "uppercase see you at eight", says: "Writes the words in capitals, ready to copy. Type text tools to see them all.", works: tool("upper") },
  { id: "send", group: "Send", icon: "send", text: "https://example.com", says: `Opens a link. Press ${formatShortcut(SEND_TO_KEY)} on it to send it to another app instead.`, works: (t, c) => !c.standalone && !!selectionUrl(t) && !!sendSource({ id: "web:address", kind: "web", title: "" }, { typed: t, selection: null }, c.actions) },
  { id: "ask", group: "Ask", icon: "agent", text: "how do I get better at naming things?", says: "Asks Mini's agent, or gives you a quick answer right here.", works: (t, c) => c.agent && readsAsQuestion(t) },
  { id: "about", group: "Ask", icon: "note", text: "summarise @", says: "Asks about something of yours. Type its first letters after @ and pick it.", works: (_t, c) => c.agent },
];

/** What of the sheet this Mini can do now. */
export const examplesNow = (c: SheetContext): Example[] => EXAMPLES.filter((e) => e.works(e.text, c));

/** Did the person ask for the sheet? "?" shows it alone; a word that may name something else too shows it first. */
export function asksSheet(typed: string): "alone" | "first" | null {
  const t = typed.trim().toLowerCase().replace(/\s+/g, " ");
  return t === SHEET_KEY ? "alone" : t === "help" || t === "what can i type" || t === "what you can type" ? "first" : null;
}

const row = (e: Example): PaletteItem => ({ id: `${PREFIX}${e.id}`, kind: "view", title: e.text, icon: e.icon, data: e });
export const exampleOf = (it: PaletteItem | undefined): Example | null => (it?.id.startsWith(PREFIX) ? (it.data as Example) : null);

/** The sheet in the launcher's list; `groups` as they are when it was not asked for. */
export function placeSheet(groups: PaletteGroup[], typed: string, examples: readonly Example[]): PaletteGroup[] {
  const asks = examples.length ? asksSheet(typed) : null;
  if (!asks) return groups;
  const sheet = [...new Set(examples.map((e) => e.group))].map((g): PaletteGroup => ({ kind: "view", key: `${PREFIX}${g}`, title: g, items: examples.filter((e) => e.group === g).map(row) }));
  if (asks === "alone") return sheet;
  // The command that shows it has nothing left to do here.
  return [...sheet, ...groups.map((g) => ({ ...g, items: g.items.filter((i) => i.id !== `command:${SHEET_COMMAND}`) })).filter((g) => g.items.length)];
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
