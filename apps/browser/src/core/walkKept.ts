// Keep what a walkthrough showed (Labs, `labsWalkNotes`): the pages of a live walkthrough, and what they become as a note or a task. Pure.
//
// A page is taken in only from a step that was shared in the room (walkthroughRoom.ts), and its address is cleaned once more here: what
// comes from a room was written on another computer. The words of a title come from a web page, so nothing in them may turn into markup.
import { BOARD_NOTES_MAX, BOARD_TITLE_MAX } from "./boardTask";
import { boardLine, line, noteAddress, plainInNote } from "./plainWords";
import { laterKey } from "./readLater";
import { findTeamPage, teamOffer, type Offer, type TeamRow } from "./teamPages";
import { shareableUrl, WALKTHROUGH_LIMITS } from "./walkthrough";

export interface KeptPage { url: string; title: string }
export const KEPT_MAX = 100;
/** What Notes takes in from another app (apps/notes/src/capture/capture.ts MAX_PAGE_TEXT): it would cut a longer list in the middle. */
export const NOTE_TEXT_MAX = 100_000;
/** Board shows the words of a longer link as plain text (apps/teamboard/src/links.ts). */
const TASK_LABEL_MAX = 120;

/** The list with a shared step in it: the same address once, where it was first shown, under its latest title. The same list when nothing changed. */
export function withStep(pages: readonly KeptPage[], step: { url: unknown; title: unknown }): readonly KeptPage[] {
  const url = typeof step.url === "string" ? shareableUrl(step.url) : null;
  if (!url) return pages;
  const title = boardLine(typeof step.title === "string" ? step.title.slice(0, WALKTHROUGH_LIMITS.titleChars) : "") || new URL(url).host;
  const at = pages.findIndex((p) => p.url === url);
  if (at < 0) return pages.length < KEPT_MAX ? [...pages, { url, title }] : pages;
  return pages[at]?.title === title ? pages : pages.map((p, i) => (i === at ? { url, title } : p));
}

/** "Walkthrough, 24 Dec 2026, 14:05, by Asha": when it began, as the person's own computer writes a day and a time. */
export function walkTitle(began: number, by: string, locale?: string): string {
  const when = new Date(began).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }), who = boardLine(by).slice(0, 80).trim();
  return line(`Walkthrough, ${when}${who ? `, by ${who}` : ""}`);
}

/** The words of a Markdown link: square brackets would end it early, and a second pair would make it a link to a note. */
const label = (title: string) => title.replace(/\[/g, "(").replace(/\]/g, ")");
/** The note's text, one link for each page. Null when it is more than Notes takes. */
export function pagesNote(pages: readonly KeptPage[]): string | null {
  const text = pages.map((p, i) => `${i + 1}. [${plainInNote(label(p.title))}](${noteAddress(p.url)})`).join("\n");
  return text.length <= NOTE_TEXT_MAX ? text : null;
}

export interface PagesTask { /** The words of each step, as the task has them. */ steps: KeptPage[]; notes: string; fits: boolean }
/** The task's notes: a line Board shows as a step to tick for each page. No page is cut or left out for room. */
export function pagesTask(pages: readonly KeptPage[]): PagesTask {
  const steps = pages.map((p) => ({ url: noteAddress(p.url), title: label(p.title.length > TASK_LABEL_MAX ? `${boardLine(p.title.slice(0, TASK_LABEL_MAX - 1))}…` : p.title) }));
  const notes = steps.map((s) => `- [ ] [${s.title}](${s.url})`).join("\n");
  return { steps, notes, fits: notes.length <= BOARD_NOTES_MAX };
}
export const pagesTaskTitle = (typed: string, title: string): string => boardLine(typed.slice(0, BOARD_TITLE_MAX)) || title.slice(0, BOARD_TITLE_MAX);

export interface TeamPlan { /** What the team would get, each page once. */ offers: Offer[]; /** On the list already. */ had: number; /** Not a page the list may hold. */ left: number }
/** What of these pages the team's reading list could be given, by that list's own rules (core/teamPages.ts `teamOffer`). */
export function teamPlan(pages: readonly KeptPage[], rows: readonly TeamRow[]): TeamPlan {
  const offers: Offer[] = [], seen = new Set<string>();
  let had = 0, left = 0;
  for (const p of pages) {
    const offer = teamOffer(p);
    if (typeof offer === "string") { left++; continue; }
    // Two addresses can be one page to the list, which looks past the parts it takes out.
    const key = laterKey(offer.url);
    if (findTeamPage(rows, offer.url)) had++; else if (!seen.has(key)) offers.push(offer);
    seen.add(key);
  }
  return { offers, had, left };
}

export const pagesWords = (n: number) => `${n} ${n === 1 ? "page" : "pages"}`;
export interface TeamOutcome { added: number; had: number; pending: boolean; failed: { title: string; why: string }[] }
/** What came of it, in words: `said` is what happened, `sorry` what did not. */
export function teamWords(o: TeamOutcome): { said: string; sorry: string } {
  const said = [
    o.added > 0 && `Added ${pagesWords(o.added)} to the team reading list.`,
    o.had > 0 && `${pagesWords(o.had)} ${o.had === 1 ? "was" : "were"} already there.`,
    o.pending && "The team sees new pages when you’re back online.",
  ].filter(Boolean).join(" ");
  if (!o.failed.length) return { said, sorry: "" };
  const names = o.failed.slice(0, 3).map((f) => `“${f.title}”`).join(", "), more = o.failed.length - 3;
  // Each reason begins with what did not happen, which is said here for all of them at once.
  const why = [...new Set(o.failed.map((f) => f.why.replace(/^That page was not added\. /, "")))].join(" ");
  return { said, sorry: `${o.failed.length === 1 ? "1 page was" : `${o.failed.length} pages were`} not added: ${names}${more > 0 ? ` and ${more} more` : ""}. ${why}` };
}
