// Said first: what a change means for the people who use the app already, and for what they put in, told before it is made
// (docs/design/builder-says-first.md). Only for an app that was shared; an app only its maker uses is changed straight away, with
// no request more (`published.ts peopleUse`). The model says it in a line or two, together with the plan of a large change or in one short request of its
// own; a change of looks is told by code. Afterwards the two pages are compared, so the chat never says that something stayed
// when it did not. Pure: no DOM, no Preact.
import type { Said } from "../types";
import { splitPointed } from "../point";
import { type Minded, notesText } from "../appnotes";
import { ABOUT_LOOK } from "./kept";
import { type Loss, lossesBetween } from "./keeps";
import { appNow, BUILDS, namesSaved, ON_PAGE, PEOPLE_FORMAT, reachesSaved } from "./plan";
import { saidOf } from "./planread";
import { type PromptMessage, stripThinking } from "./prompt";

/** The most tokens the short request may answer with: a few lines. */
export const SAY_MAX_TOKENS = 500;

/** Longer words than these say more than one thing. */
const SHORT_LOOK_CHARS = 90;
/** Two things asked at once: "make it blue and count the late ones". */
const AND_MORE = /[;\n]|[.!?]\s+\S|\b(?:and|then|also)\s+(?:make|change|set|use|put|move|let|when|if|count|start|stop|only|keep|remove|delete|hide|sort)\b/i;
const GOES = /\b(?:remove|delete|drop)\b|\bget rid of\b|\btake\b.{0,40}\b(?:out|away)\b/i;

/** "Clean up old entries" is about what people put in, not about looks. */
const RECORDS = /\b(?:records?|entry|entries|items?|data|values?|numbers?|dates?|names?)\b/i;

/** Whether a change is only about how the app looks. When in doubt it is not: then the model says what it means. */
export function onlyLooks(ask: string, html = ""): boolean {
  const text = splitPointed(ask).said.replace(/[ \t]+/g, " ").trim();
  return text.length <= SHORT_LOOK_CHARS && ABOUT_LOOK.test(text) && !AND_MORE.test(text) && !BUILDS.test(text) && !GOES.test(text) && !RECORDS.test(text) && !reachesSaved(text, html) && !namesSaved(text, html);
}

export const LOOKS_SAID: Said = { people: ["It looks a little different. Everything works the way it did."], records: "Everything people put in stays as it is." };

/** What is told when the model gave no words for it: only what is true of every change, so it is not kept with the change. */
export function saidByCode(ask: string, html: string): Said {
  const text = splitPointed(ask).said;
  if (GOES.test(text) && !ON_PAGE.test(text) && namesSaved(text, html))
    return { people: ["What you asked to take out goes away for everyone who uses the app."], records: "What people put in there will no longer show. It is hidden, not deleted.", goes: true };
  return { people: ["They get what you asked for here. The rest works the way it did."], records: "Builder keeps what people put in, and says here if any of it would stop showing." };
}

const SAY_SYSTEM_PROMPT = `You work in Builder, the no-code app maker inside Mini, a desktop app platform. Its maker asks for a change to a small app that other people already use. Another model makes the change after you. Before it does, you say what the change means for the people who use the app and for what they put in. Say only what follows from the change that was asked for: promise nothing more, and answer in the language the maker wrote in.
${PEOPLE_FORMAT}
Write these lines and nothing else.`;

/** The short request, for a change that gets no plan of its own. */
export function sayMessages(app: { name: string; about?: string; html: string }, ask: string, notes?: Minded): PromptMessage[] {
  const now = appNow(app.html);
  const about = app.about?.trim() ? `: ${app.about.trim()}` : "";
  return [
    { role: "system", content: SAY_SYSTEM_PROMPT },
    { role: "user", content: `The app is "${app.name}"${about}\n\n${now ? `${now}\n\n` : ""}The change the maker asked for:\n${ask}${notesText(notes)}\n\nWrite the PEOPLE and RECORDS lines.` },
  ];
}

/** What a reply says of the people and their records, or null when it says neither. */
export const saidIn = (reply: string): Said | null => saidOf(stripThinking(reply));

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
/** The most things named in one sentence; the rest are counted. */
const NAMED = 3;
/** What people would no longer see, in one sentence. */
export function lossWords(losses: readonly Loss[]): string {
  const names = losses.slice(0, NAMED).map((l) => lower(l.what));
  const more = losses.length - names.length;
  return `With this change people would stop seeing ${names.join("; ")}${more > 0 ? `; and ${more} more` : ""}. It is hidden, not deleted.`;
}

/**
 * What is kept with the change once it is made. `known`: the words are about this change, and not the general ones. When the page
 * shows less of what people put in than it did, that is what it says of the records, whatever was expected.
 */
export function saidAfter(said: Said, known: boolean, before: string, after: string): Said | undefined {
  const losses = lossesBetween(before, after);
  if (losses.length > 0) return { people: known ? said.people : [], records: lossWords(losses), goes: true };
  return known ? said : undefined;
}
