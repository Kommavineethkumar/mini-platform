// "Watch with the team": the view's half. The room the watches live in, what a press does and what it says. The rules are in
// core/teamWatches.ts, the round that looks at the pages in teamWatchRun.ts, the dialog in ui/TeamWatchDialog.tsx, the list in
// ui/TeamWatches.tsx, and why it is so in docs/design/team-page-watch.md.
//
// A room of its own, and not the reading list's: how a watch stands is written with every look, and that would tell the list's
// listeners of news there every hour. No agent action writes here: a page is watched for a team because somebody pressed Add.
import { effect, signal } from "@preact/signals";
import type { CollabRoom } from "@mini/sdk";
import { teamOffer, type Offer, type Person, type Refusal } from "./core/teamPages";
import { everyWords } from "./watch/core/cadence";
import { problemWords } from "./watch/core/health";
import type { ProblemCode } from "./watch/core/types";
import type { FirstLook } from "./teamWatchLook";
import { TEAM_WATCHES_MAX, TEAM_WATCH_ROOM, askWords, askable, cleanAsk, findTeamWatch, followed, teamWatchProblem, teamWatchRows, type TeamFollows, type TeamWatch, type TeamWatchEntry, type TeamWatchRow } from "./core/teamWatches";
import { mini } from "./mini";
import { uid } from "./state";
import { askOfTeam, teamPagesStatus, teamWhy } from "./teamPages";
import { TEAM_WATCH_ACTION, TEAM_WATCH_SCHEDULE, heardKey, meKey, type RunAnswer } from "./teamWatchRun";

export const TEAM_LOOK_ACTION = "browser.team.watch.look.v1";
export type TeamWatchesStatus = "off" | "loading" | "unavailable" | "ready";
export const teamWatchesStatus = signal<TeamWatchesStatus>("off");
export const teamWatches = signal<readonly TeamWatchRow[]>([]);
/** What the dialog is about: a page, and the watch being changed when there is one. */
export const teamWatchAsk = askOfTeam<{ offer: Offer; row?: TeamWatchRow }>();

type Room = CollabRoom<TeamWatchEntry, never>;
let room: Room | null = null;
let turn = 0;

const REFUSED: Record<Refusal, string> = {
  private: "Pages in private tabs are not shared.",
  notWeb: "Only web pages can be watched.",
  here: "Only this computer can open that page, so it can’t be watched for the team.",
};
const NEARBY = "Only people on your network can open that page, so it can’t be watched for the team.";
const FULL = `The team watches ${TEAM_WATCHES_MAX} pages already. Remove one, then add this one.`;
const CLOSED = "The team’s watched pages are not open. Try again in a moment.";
const GONE = "Somebody removed this watch.";
const why = (e: unknown, what: string) => teamWhy(e, what, FULL);
const conflict = (e: unknown) => (e as { collabCode?: unknown } | null)?.collabCode === "collab_conflict";

const here = (): { room: Room; self: Person } | null => { const self = room?.scope.self; return room && self && room.status !== "closed" && !room.readOnly ? { room, self } : null; };

function look() {
  if (!room) return;
  const rows = teamWatchRows(room.entries(), room.scope.self?.id);
  if (JSON.stringify(rows) !== JSON.stringify(teamWatches.peek())) teamWatches.value = rows;
  if (teamWatchesStatus.peek() !== "ready") teamWatchesStatus.value = "ready";
}
function leave() { turn++; room?.close(); room = null; teamWatches.value = []; teamWatchesStatus.value = "off"; }

export async function openTeamWatches(): Promise<void> {
  leave();
  const mine = turn;
  teamWatchesStatus.value = "loading";
  try {
    const next = await mini.collab.room<TeamWatchEntry, never>(TEAM_WATCH_ROOM, { scope: "team", validate: teamWatchProblem, presenceMs: 0, notifySetConfirmation: true });
    if (mine !== turn) { next.close(); return; }
    room = next;
    const { self, key } = next.scope;
    // For the round, which a worker makes and which can not ask who the person is there.
    if (self) void mini.kv.set(meKey(key), { v: 1, id: self.id, name: self.name }).catch(() => {});
    for (const ev of ["change", "status", "access", "replaced"] as const) next.subscribe(ev, () => { if (room === next) look(); });
    look();
  } catch { if (mine === turn) teamWatchesStatus.value = "unavailable"; }
}

/** Follows the reading list: its room opens and closes with the workspace, and says "none" where there is no team. */
export function startTeamWatches(): () => void {
  const stops = [
    effect(() => { const s = teamPagesStatus.value; if (s === "ready") void openTeamWatches(); else leave(); }),
    // On whoever's computer is told of a page, the round is on. Set again each time, since the host lets go of what an uninstalled app set.
    effect(() => { if (teamWatches.value.some((r) => r.told)) void keepRound(); }),
  ];
  return () => { for (const stop of stops) stop(); leave(); };
}
const keepRound = () => mini.cap("schedule", "set", { id: TEAM_WATCH_SCHEDULE, action: TEAM_WATCH_ACTION, every: "5m", label: "Check pages your team watches" }).catch(() => {});

// ---------------------------------------------------------------- asking

export function askTeamWatch(p: { url: string; title: string; private?: boolean }): void {
  const offer = teamOffer(p);
  if (typeof offer === "string") { mini.ui.toast(REFUSED[offer]); return; }
  if (offer.nearby) { mini.ui.toast(NEARBY); return; }
  const row = findTeamWatch(teamWatches.peek(), offer.url);
  teamWatchAsk.value = { offer, ...(row ? { row } : {}) };
}
export const editTeamWatch = (row: TeamWatchRow): void => { const offer = teamOffer(row); if (typeof offer === "object") teamWatchAsk.value = { offer, row }; };

/** The page as anybody would see it, before it is watched: a page behind a sign-in is found here and not by the team later. */
export const tryTeamWatch = (url: string, ask: string): Promise<FirstLook> => mini.call<FirstLook>(TEAM_LOOK_ACTION, { url, ...(cleanAsk(ask) ? { ask: cleanAsk(ask) } : {}) });
/** Whether a task can be put on the Board here, by this person. */
export async function boardTakesTasks(): Promise<boolean> {
  try {
    const r = await mini.cap<{ status?: string; output?: { board?: { readOnly?: unknown } } }>("actions.invoke", "invoke", { action: "teamboard.tasks.list.v1", input: { limit: 1 }, waitMs: 0 });
    return r.status === "ok" && !!r.output?.board && r.output.board.readOnly !== true;
  } catch { return false; }
}

// ---------------------------------------------------------------- changing. Each answers why it did not happen, or null.

export interface WatchForm { title: string; ask: string; every: number; board: boolean }
const said = (id: string, words: string) => { mini.ui.toast(room?.get(id)?.pending ? `${words} The team sees it when you’re back online.` : words); };
/** What was found before the person asked to be told is not news to them. */
const heardSoFar = (id: string) => (room ? mini.kv.set(heardKey(room.scope.key, id), teamWatches.peek().find((r) => r.id === id)?.state?.n ?? 0).catch(() => {}) : undefined);
const follows = (at: { room: Room; self: Person }, id: string, on: boolean, and: string[] = []): TeamFollows =>
  followed(at.room.get(`f:${at.self.id}`)?.value as TeamFollows | undefined, at.self, id, on, new Set([...teamWatches.peek().map((r) => r.id), ...and]));

/** The changes another person made while the dialog was open. */
export class Meanwhile { constructor(readonly row: TeamWatchRow) {} }
export const meanwhileWords = (r: TeamWatchRow): string =>
  `${r.by.name || "A teammate"} changed this watch while you did: ${everyWords(r.every)}, ${r.ask ? `“${r.ask}”` : "for any change"}${r.board ? ", with a task on the Board" : ""}. Save again to use yours.`;

export async function saveTeamWatch(offer: Offer, form: WatchForm, row?: TeamWatchRow): Promise<string | Meanwhile | null> {
  const at = here();
  if (!at) return CLOSED;
  const named = teamOffer({ url: offer.url, title: form.title }), ask = cleanAsk(form.ask);
  if (ask && !askable(ask)) return askWords(ask);
  const value: TeamWatch = { v: 1, url: offer.url, title: typeof named === "object" ? named.title : "", ...(ask ? { ask } : {}), every: form.every, ...(form.board ? { board: true } : {}), at: Date.now(), by: { id: at.self.id, name: at.self.name } };
  if (row) {
    if (!at.room.get(`w:${row.id}`)) return GONE;
    try { await at.room.update(`w:${row.id}`, value, { ifSeq: row.seq }); said(`w:${row.id}`, "Saved."); void roundNow(); return null; } catch (e) {
      const now = conflict(e) ? teamWatches.peek().find((r) => r.id === row.id) : undefined;
      return now ? new Meanwhile(now) : why(e, "That was not saved.");
    }
  }
  if (teamWatches.peek().length >= TEAM_WATCHES_MAX) return FULL;
  const id = uid("tw");
  await heardSoFar(id);
  try {
    await at.room.batch([{ op: "set", id: `w:${id}`, value }, { op: "set", id: `f:${at.self.id}`, value: follows(at, id, true, [id]) }]);
    said(`w:${id}`, "The team can see this watch now. You’ll be told when the page changes.");
    await keepRound();
    void roundNow();
    return null;
  } catch (e) { return why(e, "The page is not being watched."); }
}

/** "Tell me too", and "Stop telling me". */
export async function followTeamWatch(id: string, on: boolean): Promise<string | null> {
  const at = here();
  if (!at) return CLOSED;
  if (on) await heardSoFar(id);
  try { await at.room.update(`f:${at.self.id}`, follows(at, id, on)); return null; } catch (e) { return why(e, "That was not saved."); }
}

export async function removeTeamWatch(id: string): Promise<string | null> {
  const at = here();
  if (!at) return CLOSED;
  const ids = ["w", "c", "k"].map((k) => `${k}:${id}`).filter((x) => at.room.get(x));
  if (!ids.length) return null;
  try { await at.room.batch(ids.map((x) => ({ op: "del", id: x }))); return null; } catch (e) { return why(e, "The watch was not removed."); }
}

const roundNow = () => mini.call(TEAM_WATCH_ACTION, {}).catch(() => { /* the next round does it */ });
/** "Check now". Answers what to say. */
export async function checkTeamWatch(row: TeamWatchRow): Promise<string> {
  const before = row.state?.n ?? 0;
  let r: RunAnswer;
  try { r = await mini.call<RunAnswer>(TEAM_WATCH_ACTION, { id: row.id }); } catch { return "The page couldn’t be checked just now. Try again in a moment."; }
  if (r.page === "busy") return "A teammate’s computer is checking this page right now.";
  if (r.page === "held") return "Mini has loaded enough pages in the background for now. Try again a little later.";
  if (r.page !== "read") return problemWords((r.page ?? "offline") as ProblemCode);
  return (r.n ?? before) > before ? "The page changed." : "No change since the last check.";
}

