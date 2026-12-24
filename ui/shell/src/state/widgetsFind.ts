// Finding a widget in the Widget Gallery: what a person can do inside it, in a few words, and the plain words people search with.
// Read from the widget's own `preview` (static sample data), so nothing here runs an app. No signals, no DOM (widgetsFind.test.ts).
import type { WidgetData } from "@mini/types";
import type { GalleryWidget } from "./widgetsModel";

/** At most this many things are named on a card: the line stays one glance long. */
export const IN_PLACE_MAX = 3;
/** A box's own label longer than this is a sentence, not a name for what it does. */
const LABEL_MAX = 26;

const lower = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
/** A sample file in a button's name ("Keep plan.md") is not what every person will see: say "a file". */
const generic = (label: string) => label.trim().replace(/\S+\.[a-z]{1,5}\b/i, "a file");

/** Whether a row of this widget is ticked off in place. */
export const ticks = (d: WidgetData | null | undefined): boolean => (d?.items ?? []).some((i) => i.action?.icon === "check");

/** What a person can do in this widget without opening its app: "Tick off", "add a task". Empty for a widget that only shows. */
export function inPlace(d: WidgetData | null | undefined): string[] {
  if (!d) return [];
  const out: string[] = [];
  const say = (s: string) => { if (s && !out.some((x) => x.toLowerCase() === s.toLowerCase())) out.push(s); };
  const rows = (d.items ?? []).flatMap((i) => (i.action ? [i.action] : []));
  if (rows.some((a) => a.icon === "check")) say("Tick off");
  for (const a of [...rows.filter((x) => x.icon !== "check"), ...(d.actions ?? [])]) say(generic(a.label));
  // A row's menu has several: the first one says what they are for ("Move to tomorrow").
  const other = (d.items ?? []).find((i) => i.more?.length)?.more?.[0];
  if (other) say(generic(other.label));
  if (d.add) {
    const l = d.add.label.trim();
    const add = l.length > LABEL_MAX || l.endsWith("?") ? "Write a line" : l;
    // The box is the thing people look for: it is named even when the buttons already fill the line.
    if (out.length >= IN_PLACE_MAX) out.length = IN_PLACE_MAX - 1;
    say(add);
  }
  return out.slice(0, IN_PLACE_MAX);
}

/** The card's line: "Tick off, add a task". Empty when the widget only shows. */
export const inPlaceLine = (d: WidgetData | null | undefined): string => inPlace(d).map((s, i) => (i ? lower(s) : s)).join(", ");

/** Whether the widget has a button or a box: the gallery's "Do things in the widget" filter. */
export const actsInPlace = (w: Pick<GalleryWidget, "preview">): boolean => inPlace(w.preview).length > 0;

/** Words people use for a widget that its title, app and description do not say. By widget key. */
const WORDS: Record<string, string> = {
  "dev.mini.agent/runs": "ai assistant chat question progress working",
  "dev.mini.agent/needs-you": "ai assistant approve permission answer question waiting",
  "dev.mini.agent/bots": "ai assistant helpers",
  "dev.mini.belongings/coming": "receipts purchases lent borrowed things home",
  "dev.mini.bills/upcoming": "money payments due rent",
  "dev.mini.browser/tabs": "web websites internet",
  "dev.mini.browser/recent": "web websites internet history",
  "dev.mini.builder/drafts": "make create app ideas",
  "dev.mini.canvas/boards": "whiteboard drawing sketch",
  "dev.mini.capital/next-hour": "time plan day hours intention",
  "dev.mini.capital/weekly-leverage": "time hours week progress",
  "dev.mini.checkin/latest": "team standup status update",
  "dev.mini.chores/due": "cleaning house home tasks family",
  "dev.mini.cookbook/shopping": "food groceries supermarket",
  "dev.mini.cookbook/tonight": "food meal cooking recipe shopping groceries",
  "dev.mini.dashboard/activity": "history log",
  "dev.mini.editor/project": "code coding programming git",
  "dev.mini.editor/recent": "code coding programming",
  "dev.mini.files/recent-files": "documents folders",
  "dev.mini.files/checkpoints": "backup history versions documents",
  "dev.mini.flashcards/due": "study learn memory language exam",
  "dev.mini.focus/active": "timer pomodoro concentrate countdown stopwatch",
  "dev.mini.habits/today": "routine daily streak water exercise",
  "dev.mini.keepintouch/coming": "friends family people contacts anniversary",
  "dev.mini.moldable/recent": "notebook",
  "dev.mini.notes/recent": "write capture jot",
  "dev.mini.notes/todos": "todo to-do task checklist list",
  "dev.mini.platform/reminders": "alarm remember todo to-do later birthday",
  "dev.mini.platform/timers": "countdown stopwatch alarm clock cooking egg tea",
  "dev.mini.portal/approvals": "requests permission team",
  "dev.mini.portal/organisation": "company organization people team",
  "dev.mini.reader/continue": "book pdf read document",
  "dev.mini.recipes/next-routines": "automation scheduled automatic jobs",
  "dev.mini.schedule/next": "calendar meeting appointment event agenda today call",
  "dev.mini.sharedcosts/balances": "money split owe friends bill",
  "dev.mini.spending/month": "money budget expenses",
  "dev.mini.sysmon/summary": "cpu performance speed computer battery disk",
  "dev.mini.sysmon/groups": "cpu performance speed computer",
  "dev.mini.teamboard/due-soon": "todo to-do deadline work team",
  "dev.mini.teamboard/my-open": "todo to-do checklist work",
  "dev.mini.terminal/sessions": "code coding command shell",
  "dev.mini.trips/next": "travel holiday vacation packing flight",
  "dev.mini.vault/status": "password security lock",
  "dev.mini.voice/messages": "talk speak audio",
  "dev.mini.voice/recent": "talk speak dictation history",
  "dev.mini.voice/status": "talk speak microphone dictation",
};

/** The plain words for one widget, by its key. */
export const plainWordsFor = (key: string): string => WORDS[key] ?? "";

/** Words that say nothing about which widget is meant ("my tasks", "a timer for work"). */
const FILLER = new Set(["a", "an", "the", "my", "for", "of", "to", "and", "with", "widget", "widgets"]);
/** The words a search is made of; the filler is dropped unless nothing else is left. */
export function searchWords(q: string): string[] {
  const all = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const real = all.filter((w) => !FILLER.has(w));
  return real.length ? real : all;
}

/** A plain word matches from its start ("cal" finds "calendar"), and a plural finds the single word ("meetings" finds "meeting"). */
export const wordHit = (words: string, w: string): boolean => {
  const one = w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w;
  return words.split(/\s+/).some((x) => x.startsWith(w) || x.startsWith(one));
};

/** How well a widget answers a search: 0 = not at all; its title counts most, then its app, then what it says and does. */
export function searchScore(w: GalleryWidget, words: string[]): number {
  let score = 0;
  const title = w.title.toLowerCase(), app = w.appName.toLowerCase();
  const text = `${w.description} ${inPlaceLine(w.preview)}`.toLowerCase();
  for (const q of words) {
    const s = title.includes(q) || wordHit(title, q) ? 4 : app.includes(q) ? 3 : wordHit(WORDS[w.key] ?? "", q) ? 2 : text.includes(q) || wordHit(text, q) ? 1 : 0;
    if (!s) return 0;
    score += s;
  }
  return score;
}
