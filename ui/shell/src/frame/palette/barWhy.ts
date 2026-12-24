// "The bar knows the pane" (Labs: `labs.bar`, design hub command.html#bar, trade-off "Verb ranking must stay explainable").
// Pure: why a row sits where it does in the window's bar, in a few plain sentences for the row's detail. It reads only
// what the bar already ranked with (the section the row is in, what was typed, the pane's app, this device's usage
// count) and never changes the order, runs anything or keeps anything.
import { enterWord } from "@mini/kit";
import { KIND_TITLE, isOtherWord, pinCommandTitleMatch, tokenScore, type PaletteItem, type PaletteKind } from "../../state/rank";
import { OWN_GROUP_KEY } from "./bar";
import { ANSWERS_GROUP_KEY } from "./barAnswers";
import { SELECTION_GROUP_KEY } from "./barRows";
import { UNDO_GROUP_KEY } from "./barUndo";
import { WORDS_GROUP_KEY, wordsReasons } from "./barWords";
import { PASTED_GROUP_KEY } from "./pasteCall";
import { BYTIME_GROUP_KEY } from "./byTime";
import { GET_GROUP_KEY } from "./getApps";
import { GLANCE_GROUP_KEY } from "./glance";
import { PICK_UP_GROUP_KEY } from "./pickUp";
import { PINNED_GROUP_KEY } from "./pins";
import { ELSEWHERE_GROUP_KEY, IN_PROJECT_GROUP_KEY } from "./inProjects";
import { MAKE_GROUP_KEY } from "./make";
import { OPEN_NOW_GROUP_KEY } from "./openNow";
import { QUICK_GROUP_KEY } from "./quickAdd";
import { NEXT_GROUP_KEY, REMINDERS_GROUP_KEY } from "./reminders";
import { SETTING_GROUP_KEY } from "./settingWords";
import { TEXT_GROUP_KEY, textRowOf } from "./textToolRows";
import { ALIAS_GROUP_KEY } from "../picker/rows";

/** At most this many reasons are given, most telling first. */
export const WHY_MAX = 3;
/** At most this many typed words are explained one by one; the rest are counted. */
export const WHY_WORDS_MAX = 2;
/** A typed word is quoted up to this many characters. */
const WORD_MAX = 24;

export interface WhyContext {
  /** What is typed in the bar. */
  query: string;
  /** The key of the section the row is listed in (`bar:own`, `bar:pinned` …), if it has one. */
  groupKey?: string;
  /** The section's title ("Actions", "In Notes"). */
  groupTitle?: string;
  /** The name of the app whose pane the bar is over ("Notes"), when it is over one. */
  paneApp?: string | null;
  /** How often the row was used on this device (the host's counters), if ever. */
  usage?: number;
  /** The row is the first in the list. */
  first?: boolean;
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");
const quote = (w: string) => `"${[...w].length > WORD_MAX ? `${[...w].slice(0, WORD_MAX - 1).join("")}…` : w}"`;

/** Rows that come from searching another app's things (tabs, notes, chats …), worded as where Mini looked. */
const FOUND_IN: Partial<Record<PaletteKind, string>> = {
  tab: "your open tabs", bookmark: "your bookmarks", teampage: "the pages your team shares", history: "your history", recent: "the files open in the Editor",
  chat: "your agent chats", note: "your notes", file: "your files", task: "your board tasks", recipe: "your recipes", bot: "your bots",
  event: "your schedule", document: "your recent PDFs", notebook: "your Moldable pages", capital: "your Capital lists", session: "your terminal sessions", routine: "your routines", folder: "your folders", shared: "what your team shares here", live: "your Creative sessions",
};

/** Why one typed word matches the row: where it matched (its name, a keyword, the line under it) and how well. */
export function wordReason(word: string, item: PaletteItem): string | null {
  const w = norm(word);
  if (!w) return null;
  const title = tokenScore(w, item.title);
  const sub = item.sub ? Math.round(tokenScore(w, item.sub) * 0.5) : 0;
  let kwHit = "", kw = 0;
  for (const k of item.keywords ?? []) {
    const s = Math.round(tokenScore(w, k) * 0.6);
    if (s > kw) { kw = s; kwHit = k; }
  }
  const best = Math.max(title, sub, kw);
  if (!best) return null;
  const q = quote(word.trim());
  if (best === title) {
    if (title >= 100) return `Its name is ${q}.`;
    if (title >= 80) return `Its name starts with ${q}.`;
    if (title >= 62) return `${q} starts a word in its name.`;
    if (title >= 45) return `Its name has ${q} in it.`;
    return `The letters of ${q} come in order in its name.`;
  }
  // An action's description is one of its search words: quoting its first letters told nobody anything.
  if (best === kw && kwHit.trim().split(/\s+/).length > 4) return `${q} is in its description.`;
  if (best === kw) return `${q} matches one of its keywords, ${quote(kwHit)}.`;
  return `${q} matches the line under its name.`;
}

/** The reasons a typed query matches the row, one per word up to `WHY_WORDS_MAX`, then a count of the rest. */
export function queryReasons(query: string, item: PaletteItem): string[] {
  const words = query.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const out: string[] = [];
  let rest = 0;
  for (const w of words) {
    const r = wordReason(w, item);
    if (!r) continue;
    if (out.length < WHY_WORDS_MAX) out.push(r);
    else rest++;
  }
  if (rest) out.push(rest === 1 ? "One more word you typed matches too." : `${rest} more words you typed match too.`);
  return out;
}

/** Does the row lead because the query spells its name (a command, page or app; the palette's own title rule). */
export function leadsByName(item: PaletteItem, query: string): boolean {
  if (!query.trim()) return false;
  const probe: PaletteItem = { id: "why:probe", kind: "view", title: "" };
  const first = pinCommandTitleMatch([{ items: [probe, item] }], query)[0];
  return first !== undefined && first.items[0] === item;
}

/**
 * Why the row is where it is, as up to `WHY_MAX` short sentences, most telling first. Empty for a row that explains
 * itself elsewhere (a pasted call line has its own note).
 */
export function whyHere(item: PaletteItem, ctx: WhyContext): string[] {
  const query = ctx.query.trim();
  const app = ctx.paneApp || null;
  const used = ctx.usage && ctx.usage > 0 ? ctx.usage : 0;
  const out: string[] = [];
  const add = (...s: (string | null | undefined | false)[]) => { for (const x of s) if (x && out.length < WHY_MAX) out.push(x); };

  if (ctx.groupKey?.startsWith(IN_PROJECT_GROUP_KEY)) { add("What you typed names the project it is in.", "It is looked up on this device, and no app is asked."); return out; }
  switch (ctx.groupKey) {
    case PASTED_GROUP_KEY: case GLANCE_GROUP_KEY: case BYTIME_GROUP_KEY: case NEXT_GROUP_KEY: case REMINDERS_GROUP_KEY:
      return [];
    case WORDS_GROUP_KEY:
      add(...wordsReasons(item, query, app));
      return out;
    case PINNED_GROUP_KEY:
      add(query ? "You pinned it, and every word you typed matches it well." : "You pinned it, so it leads the bar.");
      if (query) add(...queryReasons(query, item));
      return out;
    case ALIAS_GROUP_KEY:
      add("What you typed is your own word for it, so it comes first.");
      return out;
    case PICK_UP_GROUP_KEY:
      add("You opened it from here lately.", "The list is kept on this device only.");
      return out;
    case TEXT_GROUP_KEY:
      add("What you typed names it or is something it works on.", "It is worked out on this device, and nothing is sent.");
      return out;
    case SELECTION_GROUP_KEY:
      if (textRowOf(item)) { add("The text you selected looks like something it can help with.", "It is worked out on this device, and nothing is sent."); return out; }
      add(`It works on the text you selected${app ? ` in ${app}` : ""}.`, "It shows only while that text rides along, and runs only when you press it.");
      return out;
    case ANSWERS_GROUP_KEY:
      add(`${app ?? "The app"} answered it when you ran it from the bar in the last half hour.`, "It is kept in this window only and is gone on reload.");
      return out;
    case UNDO_GROUP_KEY:
      add("It takes back the last change you ran from the bar, for 10 minutes after.", "Nothing runs until you press it.");
      return out;
    case OWN_GROUP_KEY:
      if (app) add(query ? `${app} offers it and you are in ${app}, so it gets a small lift.` : `${app} offers it, and ${app} is the pane you are in.`);
      if (query) add(...queryReasons(query, item));
      else if (used) add("You used it lately on this device, so it comes early among them.");
      return out;
    case GET_GROUP_KEY: {
      const why = (item.data as { why?: string } | undefined)?.why;
      add(why ? `${why}.` : "What you typed is in its name or in what it says about itself.", "It is not here yet. This opens it in the Library, and nothing is added until you press Install.");
      return out;
    }
    case OPEN_NOW_GROUP_KEY:
      add("It is open already, so going to it comes before opening it again.");
      return out;
    case ELSEWHERE_GROUP_KEY:
      add("Nothing in this workspace matched, and a project in another one of yours does.");
      return out;
    case MAKE_GROUP_KEY:
      add("What you typed asks for something new.", "Nothing is made until you press it.");
      return out;
    case SETTING_GROUP_KEY:
      if (query) add("What you typed names this setting. It changes right here, and nothing changes until you press it.");
      else add("With nothing typed, the settings you can change from here are listed after the Settings pages.");
      return out;
    case QUICK_GROUP_KEY:
      add("What you typed says what to make or when it is, so making it comes first.", "Nothing is made until you press it.");
      return out;
    default:
      break;
  }

  switch (item.kind) {
    case "calc":
      add("It is what you typed, worked out.");
      return out;
    case "quicklink":
      add("One of your quicklinks starts with what you typed.");
      return out;
    case "web":
      add(ctx.groupKey === "address" ? "What you typed is a web address, so opening it leads." : "Nothing in Mini matched what you typed, so the web is offered.");
      return out;
    case "agent":
      add(query && ctx.first ? "Nothing in Mini matched what you typed, so asking the agent comes first." : query ? "Asking the agent is offered whenever you type, after what Mini found." : "Asking the agent is offered with what you selected.");
      return out;
    case "thing":
      add(`It came up when Mini looked in ${ctx.groupTitle ?? "your apps"} for what you typed.`);
      return out;
    case "verb": case "typed":
      add("It does something with the words you typed, and is offered after what Mini found.");
      return out;
    default:
      break;
  }

  const found = FOUND_IN[item.kind];
  if (found) {
    add(`It came up when Mini looked through ${found} for what you typed.`);
    return out;
  }

  if (!query) {
    add(used ? "You used it lately on this device, so it comes early." : `With nothing typed, the bar shows a few of each kind; this is under ${ctx.groupTitle ?? KIND_TITLE[item.kind]}.`);
    return out;
  }
  // (what would be said of its second line or a keyword is beside the point then)
  if (isOtherWord(item, query)) { add(`${quote(query)} is another word for it.`, used ? "Your use on this device lifts it a little among close matches." : null); return out; }
  if (ctx.first && leadsByName(item, query)) add(`What you typed spells its name, so it leads and ${enterWord()} opens it.`);
  add(...queryReasons(query, item));
  if (used) add("Your use on this device lifts it a little among close matches.");
  return out;
}
