// Keep what a walkthrough showed (Labs, the Browser's own switch `labsWalkNotes`, off by default): the live half. What a page becomes is
// in core/walkKept.ts, the dialog and the line that offers it in ui/WalkKept.tsx, and ui/Walkthrough.tsx says what was shared.
//
// The list is made from the steps shared in the room and nothing else. It is in memory only, belongs to the place the walkthrough was in,
// and nothing of it goes anywhere but by a press in the dialog that shows it.
import { effect } from "@preact/signals";
import { sendTask, TASK_ADDED, TASK_WAITS, type TaskSent } from "./core/boardTask";
import { findTeamPage, type Offer } from "./core/teamPages";
import { pagesNote, pagesWords, pagesTask, pagesTaskTitle, teamWords, walkTitle, withStep, type KeptPage, type TeamOutcome } from "./core/walkKept";
import { mini } from "./mini";
import { uid } from "./state";
import { putTeamPage, TEAM_CLOSED, teamHere, teamPages } from "./teamPages";
import { walkKept, walkKeptOpen, walkNotesOn, type WalkKept } from "./ui/walkthroughState";

/** The account, workspace and project Mini is in. */
export const placeNow = (): string => { const c = mini.context; return JSON.stringify([c?.account, c?.org, c?.workspace, c?.project]); };

/** What a page is called on the team's list, so that trying again writes the same entry and not a second one. */
const teamIds = new Map<string, string>();

export function dropKept(): void { walkKept.value = null; walkKeptOpen.value = false; teamIds.clear(); }
/** Change the list this was about, unless another took its place or it is gone. */
const change = (id: string, by: Partial<WalkKept>) => { const k = walkKept.peek(); if (k?.id === id) walkKept.value = { ...k, ...by }; };
const still = (k: WalkKept) => walkKept.peek()?.id === k.id && placeNow() === k.at;
// Switched off: nothing of it stays.
effect(() => { if (!walkNotesOn.value && walkKept.peek()) dropKept(); });

/** A step that was shared in the room. The first one begins the list. */
export function keepStep(step: { url: string; title: string }, at: string, by: string): void {
  if (!walkNotesOn.peek()) return;
  const k = walkKept.peek(), pages = withStep(k?.pages ?? [], step);
  if (k) { if (pages !== k.pages || (by && by !== k.by)) change(k.id, { pages, by: by || k.by }); }
  else if (pages.length) walkKept.value = { id: uid("w"), at, began: Date.now(), by, pages, off: new Set(), over: false };
}
/** The walkthrough is over for this person: from here on the pages are offered by a line of their own. */
export const offerKept = (): void => { const k = walkKept.peek(); if (k) change(k.id, { over: true }); };
export const setOff = (k: WalkKept, url: string, off: boolean): void => {
  const next = new Set(walkKept.peek()?.id === k.id ? walkKept.peek()?.off : k.off);
  if (off) next.add(url); else next.delete(url);
  change(k.id, { off: next });
};
export const titleOfKept = (k: WalkKept): string => walkTitle(k.began, k.by);

// ---------------------------------------------------------------- where they go. Each answers why it did not happen, or null.

export const MOVED = "You changed workspace or project, so nothing was sent.";

/** Notes' own sheet, as "Mark up a page" and the others use it: nothing is saved before the person presses Save there. */
export function pagesToNotes(k: WalkKept, pages: readonly KeptPage[]): string | null {
  if (!still(k)) return MOVED;
  const text = pagesNote(pages);
  if (text === null) return "This list is too long for one note. Untick some pages, then save the rest.";
  try { mini.ui.openView({ app: "dev.mini.notes", view: "capture", slot: "pane", params: { capture: { title: titleOfKept(k), text, app: "Browser", prefer: "page" } } }); return null; }
  catch { return "Couldn’t open Notes. Try again."; }
}

/** Which pages a task holds, to know when it would only be the same one again. */
export const taskKey = (pages: readonly KeptPage[]): string => pages.map((p) => p.url).join("\n");
export async function pagesToTask(k: WalkKept, pages: readonly KeptPage[], typed: string): Promise<{ sent: boolean; problem: string }> {
  if (!still(k)) return { sent: false, problem: MOVED };
  const plan = pagesTask(pages);
  if (!plan.fits || !pages.length) return { sent: false, problem: "" };
  const r: TaskSent = await sendTask(() => mini.intents.send({ intent: "create.task", data: { title: pagesTaskTitle(typed, titleOfKept(k)), notes: plan.notes } }));
  if (r.kind === "added" || r.kind === "pending") {
    change(k.id, { said: r.kind === "added" ? TASK_ADDED : TASK_WAITS, task: { of: taskKey(pages), ...(r.kind === "added" && r.id ? { made: { id: r.id, at: k.at } } : {}) } });
    return { sent: true, problem: "" };
  }
  return { sent: false, problem: r.kind === "cancelled" ? "" : r.kind === "unsure" ? `${r.text} Look at your tasks before trying again.` : r.text };
}

/**
 * Each page on the team's reading list, one after another, by that list's own way in. `had`: pages the dialog already knew to be there.
 * Its own toast for each page would be a pile of them, so what happened is said once, in the dialog.
 */
export async function pagesToTeam(k: WalkKept, offers: readonly Offer[], had: number, onFar: (n: number) => void): Promise<{ said: string; sorry: string }> {
  const at = teamHere(), out: TeamOutcome = { added: 0, had, pending: false, failed: [] };
  for (const [i, offer] of offers.entries()) {
    const title = offer.title || offer.url;
    // A presenter who took the person off took the pages with them, and there is nothing left to say it of.
    if (walkKept.peek()?.id !== k.id) return { said: "", sorry: "" };
    // Another workspace's team is not the one the dialog named.
    if (!still(k)) return { said: "", sorry: out.added ? `You changed workspace or project, so Mini stopped after ${pagesWords(out.added)}.` : MOVED };
    if (!at || teamHere()?.room !== at.room) { out.failed.push({ title, why: TEAM_CLOSED }); continue; }
    // A teammate can have added it meanwhile.
    if (findTeamPage(teamPages.peek(), offer.url)) { out.had++; continue; }
    onFar(i + 1);
    const key = `${k.id}\n${offer.url}`, id = teamIds.get(key) ?? `p:${uid("t")}`;
    teamIds.set(key, id);
    const sorry = await putTeamPage(id, offer, offer.title, "");
    if (sorry) out.failed.push({ title, why: sorry });
    else { out.added++; if (at.room.get(id)?.pending) out.pending = true; }
  }
  const words = teamWords(out);
  if (words.said) change(k.id, { said: words.said });
  return words;
}
