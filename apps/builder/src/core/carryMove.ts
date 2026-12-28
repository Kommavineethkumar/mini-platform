// What a move has beside the copy (docs/design/builder-carry.md, "Moving"): `builder.app.move.v1`, asked by Mini's own window as the
// person. The copy comes first (carry.ts `takeApp`, in the other workspace); only then:
//
//   leave    here   the app goes out of the list, as it is, with everything kept beside it (away.ts)
//   own      there  the one that was made becomes the app that this person's Mini has, when a version was published
//   back     here   Undo, first: it is in the list again, as it was
//   untake   there  Undo, then: what the press put there goes, unless something was done with it since
//
// Each can be asked again: a window that closed half-way, or an answer that was lost, does nothing twice.
import { snapshotSha, undo } from "./app/history";
import { packDraft } from "./app/pack";
import { asNew, type Away, awayNow, markOf, readWas, type Was, wasOf } from "./away";
import { DEFAULT_BLUEPRINT } from "./blueprints";
import { CARRIED_KEY, failed, type KvAll, readNotes } from "./carry";
import { revive } from "./edit";
import { movedTo } from "./naming";
import { AWAY_KEY, changeKey, CURRENT_KEY, type KvLike, withoutRow, withRow } from "./persist";
import { isGiven } from "./published";
import type { Draft } from "./types";
import { uniqueId } from "./visual";
import { projectKey, projectRows, PROJECTS_KEY } from "../widgets";

export const MOVE = "builder.app.move.v1";
export interface MoveInput {
  step: "leave" | "own" | "back" | "untake";
  app: string;
  token: string;
  /** `leave`: the page that was taken there. When the app has another one now, it stays. */
  version?: string;
  /** `leave`: only finish a move that had left already. */
  only?: boolean;
  was?: Was;
  mark?: string;
  /** `untake`: this app was there before, and nothing was added to it. */
  keep?: boolean;
}
export interface MoveOutput { done: boolean; was?: Was; mark?: string }

const listed = async (kv: KvLike, id: string) => projectRows(await kv.get(PROJECTS_KEY)).some((r) => r.id === id);
async function draftHere(kv: KvLike, id: string): Promise<(Draft & { projectId: string }) | undefined> {
  const kept = (await listed(kv, id)) ? await kv.get(projectKey(id)) : null;
  return kept ? { ...revive(kept, DEFAULT_BLUEPRINT), projectId: id } : undefined;
}
/** When Builder would open on it next time, it opens on the first blueprint instead. */
const notOn = async (kv: KvLike, id: string) => ((await kv.get(CURRENT_KEY)) === projectKey(id) ? { [CURRENT_KEY]: DEFAULT_BLUEPRINT } : {});
const saved = (d: Draft & { projectId: string }) => revive(packDraft(d), DEFAULT_BLUEPRINT);

async function leave(kv: KvAll, i: MoveInput, now: number): Promise<MoveOutput> {
  const all = await awayNow(kv), gone = all.find((a) => a.token === i.token && a.app === i.app && !a.back);
  if (gone) return { done: true, ...(gone.was ? { was: gone.was } : {}) };
  if (i.only) return { done: false };
  const d = await draftHere(kv, i.app);
  if (!d?.app) throw failed("not_found", "The app is not in this workspace any more.");
  if ((await snapshotSha(d.app.html)) !== i.version) throw failed("conflict", "The app was changed while it was being moved, so it stays here too.");
  if (d.sent?.some(isGiven)) throw failed("conflict", "Other people have this app from here, so it stays here too.");
  const { list, row } = withoutRow(await kv.get(PROJECTS_KEY), i.app);
  if (!row) throw failed("not_found", "The app is not in this workspace any more.");
  const was = wasOf(d), away: Away = { app: i.app, token: i.token, at: now, row, ...(was ? { was } : {}) };
  await kv.setAll({ [AWAY_KEY]: [...all.filter((a) => a.app !== i.app), away], [PROJECTS_KEY]: list, ...(await notOn(kv, i.app)) });
  return { done: true, ...(was ? { was } : {}) };
}

/** Back in the list just as it was, with what was published. */
async function back(kv: KvAll, i: MoveInput): Promise<MoveOutput> {
  const all = await awayNow(kv), gone = all.find((a) => a.token === i.token && a.app === i.app && !a.back);
  if (!gone) { if (await listed(kv, i.app)) return { done: true }; throw failed("not_found", "The app could not be brought back here."); }
  await kv.setAll({ [AWAY_KEY]: all.filter((a) => a !== gone), [PROJECTS_KEY]: [...withoutRow(await kv.get(PROJECTS_KEY), i.app).list, gone.row] });
  return { done: true };
}

async function own(kv: KvAll, i: MoveInput, now: number): Promise<MoveOutput> {
  const d = await draftHere(kv, i.app), was = readWas(i.was);
  if (!d || !was) throw failed("not_found", "The app is not in that workspace any more.");
  // One that people or Mini have a version of already stays that one.
  if (d.sent?.length && d.id !== was.id) return { done: false };
  const next = { ...d, ...was };
  await kv.setAll({ [projectKey(i.app)]: packDraft(next), [PROJECTS_KEY]: withRow(await kv.get(PROJECTS_KEY), next, now) });
  return { done: true, mark: await markOf(saved(next)) };
}

/** The agent left a change for one that was made by the move, or something was put in while trying it. */
async function used(kv: KvLike, id: string): Promise<boolean> {
  for (const key of [changeKey(id), `builder:trial:${id}:empty`, `builder:trial:${id}:sample`]) if (await kv.get(key)) return true;
  return false;
}
async function untake(kv: KvAll, i: MoveInput, now: number): Promise<MoveOutput> {
  const d = await draftHere(kv, i.app);
  if (!d?.app) return { done: true };
  const list = await kv.get(PROJECTS_KEY), notes = readNotes(await kv.get(CARRIED_KEY)), fresh = notes.some((n) => n.project === i.app && n.token === i.token);
  const same = (await markOf(d)) === i.mark && !(fresh && (await used(kv, i.app)));
  // What was published is the first app's again, so this one is another app from here on.
  const mine = i.was ? { ...asNew(d, uniqueId()), app: d.app } : d;
  if (!same || i.keep) {
    if (i.was) await kv.setAll({ [projectKey(i.app)]: packDraft(mine), [PROJECTS_KEY]: withRow(list, mine, now) });
    return { done: i.keep === true };
  }
  if (fresh) {
    await kv.setAll({ [projectKey(i.app)]: null, [PROJECTS_KEY]: withoutRow(list, i.app).list, [CARRIED_KEY]: notes.filter((n) => n.project !== i.app), ...(await notOn(kv, i.app)) });
    return { done: true };
  }
  // It was there before, and got one version more: the step before it, as Undo in Builder goes back. One that had been away is again.
  const next = { ...movedTo(mine, undo(d.app)), projectId: i.app }, all = await awayNow(kv), gone = all.find((a) => a.app === i.app && a.back === i.token);
  const { back: _b, ...away } = gone ?? ({} as Away);
  await kv.setAll({
    [projectKey(i.app)]: packDraft(next),
    ...(gone ? { [AWAY_KEY]: all.map((a) => (a === gone ? away : a)), [PROJECTS_KEY]: withoutRow(list, i.app).list, ...(await notOn(kv, i.app)) } : { [PROJECTS_KEY]: withRow(list, next, now) }),
  });
  return { done: true };
}

export async function moveStep(kv: KvAll, raw: unknown, now = Date.now()): Promise<MoveOutput> {
  const i = (raw && typeof raw === "object" ? raw : {}) as MoveInput;
  if (typeof i.app !== "string" || !i.app || typeof i.token !== "string" || !i.token) throw failed("invalid_input", "This app could not be read, so nothing was moved.");
  switch (i.step) {
    case "leave": return leave(kv, i, now);
    case "own": return own(kv, i, now);
    case "back": return back(kv, i);
    case "untake": return untake(kv, i, now);
    default: throw failed("invalid_input", "This app could not be read, so nothing was moved.");
  }
}

// ---- in Builder itself -----------------------------------------------------------------------------------------------

export interface MovedApp { app: string; name: string; at: number }
/** The apps that went to another workspace from here, the last one first. */
export const movedApps = async (kv: KvLike): Promise<MovedApp[]> => (await awayNow(kv)).filter((a) => !a.back).map((a) => ({ app: a.app, name: a.row.name, at: a.at })).sort((a, b) => b.at - a.at);
/**
 * Bring one back later, from Start. The one in the other workspace stays, so this is an app of its own from here on: what was published
 * is that one's. The row is written last: a try that stops before it leaves the app where it was.
 */
export async function bringBack(kv: KvLike, app: string, now = Date.now()): Promise<string> {
  const all = await awayNow(kv), gone = all.find((a) => a.app === app && !a.back), kept = gone ? await kv.get(projectKey(app)) : null;
  if (!gone || !kept) throw failed("not_found", "The app could not be brought back here.");
  const d = revive(kept, DEFAULT_BLUEPRINT), next = { ...(gone.was ? asNew(d, uniqueId()) : d), projectId: app };
  if (gone.was) await kv.set(projectKey(app), packDraft(next));
  await kv.set(PROJECTS_KEY, withRow(await kv.get(PROJECTS_KEY), next, now));
  await kv.set(AWAY_KEY, all.filter((a) => a !== gone));
  return next.name;
}
