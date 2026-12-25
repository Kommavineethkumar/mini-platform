// "Point this out to the team": words selected on a page, given to everyone in the workspace or project with a word of one's own. The
// page goes on the team reading list with them when it is not there yet. What may be shared and what is believed is in
// core/teamPassages.ts, the room in teamPages.ts, the dialog in ui/TeamPassageDialog.tsx.
//
// A teammate who opens the page finds the words in the line over it (ui/TeamPageNote.tsx) and on the list, and one press brings the
// page to them. Which passages somebody has seen is kept on their own computer and told to nobody.
import { computed, effect, signal } from "@preact/signals";
import { PAGE_PASSAGES_MAX, TEAM_PASSAGES_MAX, cleanQuote, cleanSay, orphans, pageOfPassage, passageEntryId, type TeamPassage, type TeamPassageRow } from "./core/teamPassages";
import { findTeamPage, isNew, teamOffer, type Offer, type TeamRow } from "./core/teamPages";
import { TEAM_REPLIES_MAX, repliesToMe, type TeamReplyRow } from "./core/teamReplies";
import type { Tab } from "./core/types";
import { capturePageActionSource, isCurrentPageActionSource, pageActionChanged, readPageSelection, type PageActionSource } from "./integrations";
import { sayOverPage } from "./pageNotice";
import { mini } from "./mini";
import { tabs, uid } from "./state";
import { REFUSED, TEAM_CLOSED, askOfTeam, goneAt, frontTeamPage, hideNote, markTeamPage, putTeamPage, said, teamHere, teamNoteFor, teamPages, teamPagesStatus, teamPassages, teamPlace, teamReplies, teamRowOf, teamWhy } from "./teamPages";

export { POINT_OUT_LABEL } from "./core/teamPassages";
/** What the dialog is asked to share. */
export const teamPassageAsk = askOfTeam<{ offer: Offer; quote: string; cut: boolean }>();

/** Read the words selected in a tab and show what the team would get of them, or say why they cannot go. Nothing has gone anywhere yet. */
export async function askTeamPassage(tabId: string, selected?: string, captured?: PageActionSource): Promise<void> {
  const tab = tabs.peek().tabs.find((t) => t.id === tabId), source = captured ?? capturePageActionSource(tabId);
  if (!tab || tab.agent || !source || source.tabId !== tabId || !isCurrentPageActionSource(source)) { sayOverPage(pageActionChanged); return; }
  const offer = teamOffer(tab);
  if (typeof offer === "string") { mini.ui.toast(REFUSED[offer]); return; }
  const text = selected ?? await readPageSelection(tabId).catch(() => undefined);
  if (!isCurrentPageActionSource(source)) { sayOverPage(pageActionChanged); return; }
  if (typeof text !== "string") { sayOverPage("Browser couldn’t read this selection. Try again, or select the text again."); return; }
  const words = cleanQuote(text);
  if (words.quote.length < 2) { sayOverPage("Select some text on the page first."); return; }
  teamPassageAsk.value = { offer, ...words };
}

// ---------------------------------------------------------------- changing. Each answers why it did not happen, or null.

export async function addTeamPassage(offer: Offer, quote: string, words: string): Promise<string | null> {
  const at = teamHere();
  if (!at?.self) return TEAM_CLOSED;
  const { room, self } = at, all = room.entries().filter((e) => pageOfPassage(e.id));
  const on = findTeamPage(teamPages.peek(), offer.url), here = on ? teamPassages.peek()[on.id] ?? [] : [];
  if (here.length >= PAGE_PASSAGES_MAX) return `This page has ${PAGE_PASSAGES_MAX} passages already. Remove one, then add this one.`;
  if (all.length >= TEAM_PASSAGES_MAX) return `The team has ${TEAM_PASSAGES_MAX} passages already. Remove some, then add this one.`;
  // The page first: a passage on a page that never went would show nowhere.
  const page = on?.id ?? `p:${uid("t")}`;
  if (!on) { const sorry = await putTeamPage(page, offer, offer.title, ""); if (sorry) return sorry; }
  const say = cleanSay(words), id = passageEntryId(page, uid("q"));
  const value: TeamPassage = { v: 1, quote, ...(say ? { say } : {}), at: Date.now(), by: { id: self.id, name: self.name } };
  try { await room.update(id, value); said(room, id, "Pointed out to the team."); return null; } catch (e) { return teamWhy(e, "That passage was not shared."); }
}

export async function removeTeamPassage(id: string): Promise<string | null> {
  const at = teamHere();
  if (!at) return TEAM_CLOSED;
  if (!at.room.get(id)) return null;
  try { await at.room.remove(id); return null; } catch (e) { return teamWhy(e, "That passage was not removed."); }
}

// ---------------------------------------------------------------- what is new, kept on this computer

const SEEN_KEY = "browser.teamPassagesSeen", SEEN_MAX = (TEAM_PASSAGES_MAX + TEAM_REPLIES_MAX) * 2;
/** The passages and replies the person has dealt with. Null until it was read, so nothing is called new before that is known. */
const seen = signal<ReadonlySet<string> | null>(null);
const keep = (next: string[]) => { seen.value = new Set(next); void mini.kv.set(SEEN_KEY, next).catch(() => { /* they show once more after a restart */ }); };

const none: readonly TeamPassageRow[] = [];
/** Teammates' passages on a page, in order. */
export const theirPassages = (page: string): readonly TeamPassageRow[] => teamPassages.value[page]?.filter((p) => !p.mine) ?? none;
export const newPassages = (page: string): readonly TeamPassageRow[] => { const known = seen.value; return known ? theirPassages(page).filter((p) => !known.has(p.id)) : none; };
/** The replies on a page that are for the person, to what they pointed out or replied to, and that they have not dealt with. */
export const newReplies = (page: string): readonly { passage: TeamPassageRow; reply: TeamReplyRow }[] => {
  const known = seen.value, all = teamReplies.value;
  return known ? (teamPassages.value[page] ?? []).flatMap((passage) => repliesToMe(passage, all[passage.id]).filter((r) => !known.has(r.id)).map((reply) => ({ passage, reply }))) : [];
};
/** The pages with something for the person: put there for them, or with a passage or a reply they have not dealt with. */
export const teamNews = computed(() => {
  // Somebody who may only look cannot say they read a page, so a number would never go.
  const rows = teamPlace.value.readOnly ? [] : teamPages.value;
  return { pages: rows.filter(isNew), passages: rows.filter((r) => !isNew(r)).flatMap((page) => newPassages(page.id).map((passage) => ({ page, passage }))), replies: rows.filter((r) => !isNew(r)).flatMap((page) => newReplies(page.id).map((r) => ({ page, ...r }))) };
});
export const teamNewsCount = computed(() => teamNews.value.pages.length + new Set([...teamNews.value.passages, ...teamNews.value.replies].map((p) => p.page.id)).size);

/** Which passage the line over each page is at, by page: a passage opened from the list is the one the line then speaks of. */
export const lineAt = signal<Readonly<Record<string, string>>>({});
export const setLineAt = (page: string, passage: string): void => { lineAt.value = { ...lineAt.peek(), [page]: passage }; };
const startOver = (page: string): void => { const { [page]: _was, ...rest } = lineAt.peek(); lineAt.value = rest; };

const newOn = (page: string): string[] => [...newPassages(page).map((p) => p.id), ...newReplies(page).map((r) => r.reply.id)];
const see = (fresh: string[]) => { if (fresh.length) keep([...(seen.peek() ?? []), ...fresh].slice(-SEEN_MAX)); };

/** The person has read the page and what was pointed out on it. Answers why that was not saved, or the way back. */
export async function readTeamPage(row: TeamRow): Promise<string | (() => Promise<string | null>)> {
  // What was there at the press: a reply that comes while the mark is on its way was not read yet.
  const was = isNew(row), there = newOn(row.id), sorry = was ? await markTeamPage(row.id, true) : null;
  if (sorry) return sorry;
  see(there);
  const fresh = new Set(there);
  startOver(row.id);
  return async () => { keep([...(seen.peek() ?? [])].filter((id) => !fresh.has(id))); return was ? markTeamPage(row.id, false) : null; };
}

// ---------------------------------------------------------------- the line over a page, and going to a passage

/** The page in front, when a teammate has something to say about it that this person has neither dealt with nor put away. */
export const teamLineFor = (t: Tab | null | undefined): TeamRow | undefined => {
  const row = teamRowOf(t);
  return row && (teamNoteFor(t) ?? (newPassages(row.id).length || newReplies(row.id).length ? row : undefined));
};
/** Put the line away. It comes back with something new, and with the next start while the page itself is unread. */
export const hideTeamLine = (row: TeamRow): void => { hideNote(row.id); see(newOn(row.id)); startOver(row.id); };

/** Bring the page in a tab to the words. It says so itself when they are not there any more. */
export async function goToPassage(tabId: string, quote: string): Promise<void> {
  try { await (await import("./passageOpen")).showPassage(tabId, quote); } catch { /* the page is shown without them */ }
}
/** Open the page of a passage, in the tab that has it when there is one, at the words. */
export async function openTeamPassage(row: TeamRow, passage: TeamPassageRow): Promise<void> {
  setLineAt(row.id, passage.id);
  const tab = await frontTeamPage(row);
  if (tab) await goToPassage(tab.id, passage.quote);
}

export function startTeamPassages(): () => void {
  void Promise.resolve(mini.kv.get<unknown>(SEEN_KEY)).catch(() => undefined).then((v) => {
    seen.value = new Set([...(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []), ...(seen.peek() ?? [])]);
  });
  // What I pointed out on pages that are gone goes too, when the list opens.
  return effect(() => {
    if (teamPagesStatus.value !== "ready") return;
    const at = teamHere();
    if (at?.self && at.room.status === "live") for (const id of orphans(at.room.entries(), at.self.id, Date.now(), goneAt(at.room))) void at.room.remove(id).catch(() => { /* next time */ });
  });
}
