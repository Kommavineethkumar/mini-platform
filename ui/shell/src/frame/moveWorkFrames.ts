// "Move or copy to another workspace" (docs/design/move-work.md): who may open the window, and what its two buttons do. An app names one
// of its own things (`mini.places.move`); which workspace it is in comes from the frame, never from the message. Only a frame the person
// can see of an app in `MOVERS` may ask, nothing is offered while presenting, locked or with someone beside the person, and what an
// organisation holds stays with it, looked at again at the press. The steps are moveWorkRun.ts.
import { effect, signal } from "@preact/signals";
import type { Context } from "@mini/types";
import { type MoveParcel, MOVERS, type WorkAsk } from "@mini/types/moveWork";
import { api, explain } from "../api/client";
import { resolveContext, sameContext } from "../state/contextSwitch";
import { loadOtherApps } from "../state/otherWorkspace";
import { forPlace, bothWords, doneWords, followedWords, movedFrom, type MovePlace, movePlaces, type MovePlaces } from "../state/moveWork";
import { onlyYou } from "../state/projectsStore";
import { openShared } from "../state/sharedItems";
import { visibleFrames } from "../state/frames";
import { activeContext, contexts, refreshContexts, toast } from "../state/store";
import { placeWords } from "../state/pagesAcrossWords";
import { type FrameCtx, handleCentrally, post } from "./bridge";
import { carry, giveOf, undoCarry } from "./moveWorkRun";

/** What the window shows, while it is open. `parcel` comes a moment after it. */
export interface WorkCard { app: string; key: string; title: string; from: Context; places: MovePlaces; parcel?: MoveParcel; /** Why it can't go at all. */ no?: string; busy?: "move" | "copy"; error?: string }
export const workCard = signal<WorkCard | null>(null);
/** Not while it is on its way: it would end where nobody sees how. */
export function closeWork(): void { if (!workCard.peek()?.busy) workCard.value = null; }

const mayAsk = (frame: FrameCtx): Context | null => (Object.hasOwn(MOVERS, frame.appId) && frame.context && onlyYou.peek() && visibleFrames.peek().has(frame.itemId) ? (frame.context as Context) : null);

/** An organisation that turned off "Allow export" keeps its work where it is. A policy that can't be read counts as one that says so. */
export async function exportOff(from: Pick<MovePlace, "context" | "team" | "org">): Promise<string | null> {
  if (!from.team) return null;
  try {
    const p = await api.policyIn(from.context);
    return p.policy?.data?.allowExport === false ? `${from.org ?? "This organisation"} doesn’t let work be taken out of a workspace.` : null;
  } catch { return `Mini couldn’t check what ${from.org ?? "this organisation"} allows. Close this and try again.`; }
}

/** Where an app may move to from the workspace `from`, or null when this person may not take work out of it. */
export const mayMove = (from: string): MovePlaces | null => movePlaces(contexts.peek(), resolveContext(contexts.peek(), { workspace: from }));
/** Why no app may be taken out of the workspace `from`, or null when it may. Undefined: known only once Mini has asked what its
 *  organisation allows (`stayWhy`). `name`: what the window calls it. */
export const stayNow = (may: MovePlaces | null, name = "this workspace"): string | null | undefined => (!may ? `Only people who can change things in ${name} can take an app out of it.` : may.from.team ? undefined : null);
export async function stayWhy(from: string, name?: string): Promise<string | null> {
  const may = mayMove(from), no = stayNow(may, name);
  return no === undefined && may ? exportOff(may.from) : no ?? null;
}

async function open(frame: FrameCtx, at: Context, ask: WorkAsk & { key: string }): Promise<boolean> {
  const places = workCard.peek()?.busy ? null : movePlaces(contexts.peek(), at);
  if (!places?.to.length) return false;
  const card: WorkCard = { app: frame.appId, key: ask.key, title: ask.title ?? "", from: at, places };
  workCard.value = card;
  const mine = () => workCard.peek()?.key === card.key && workCard.peek()?.places === places;
  for (const p of places.to) void loadOtherApps(p.context);
  const [no, parcel] = await Promise.all([exportOff(places.from), giveOf(frame.appId, at, ask.key).catch((e: unknown) => explain(e))]);
  if (!mine()) return true;
  const why = no ?? (typeof parcel === "string" ? parcel : null);
  workCard.value = why ? { ...card, no: why } : { ...card, parcel: parcel as MoveParcel, title: (parcel as MoveParcel).title };
  return true;
}

function follow(app: string, at: Context, ask: WorkAsk): boolean {
  const went = movedFrom(app, at, ask), tree = contexts.peek();
  // Only to a place that is still theirs, whatever this device wrote down once. What became a project there is in that workspace.
  const there = went ? { ...went.to, project: undefined } : undefined;
  const place = went && tree ? [...(movePlaces(tree, at)?.to ?? []), ...(movePlaces(tree, went.to)?.to ?? [])].find((p) => sameContext(p.context, there)) : undefined;
  if (!went || !tree) return false;
  const name = place?.name ?? tree.local.find((w) => w.id === went.to.workspace)?.name;
  if (!name) return false;
  openShared(app, went.toKey, undefined, went.to);
  toast(followedWords(went.title, placeWords(name)), { icon: "move", private: true });
  return true;
}

/** The press. True once it is there, so the window may close. */
export async function goWork(to: MovePlace, team: boolean, move: boolean): Promise<boolean> {
  const card = workCard.peek(), parcel = card?.parcel;
  if (!card || !parcel || card.busy) return false;
  const now = movePlaces(contexts.peek(), card.from)?.to.find((p) => sameContext(p.context, to.context));
  if (!now || !onlyYou.peek() || (team && !now.write)) { workCard.value = { ...card, error: `${to.name} can’t take it now. Choose another workspace.` }; return false; }
  workCard.value = { ...card, error: undefined, busy: move ? "move" : "copy" };
  const { app, from } = card, place = placeWords(now.name), context = now.context;
  let went: Awaited<ReturnType<typeof carry>>;
  try { went = await carry(app, team ? parcel : forPlace(parcel, now), from, context, { team, move, fromName: card.places.from.name }); } catch (e) {
    workCard.value = { ...card, busy: undefined, error: `Nothing was ${move ? "moved" : "copied"}. ${explain(e)}` };
    return false;
  }
  workCard.value = null; // It is there. closeWork() leaves a window alone that is still on its way.
  // It made a project there, or put one away here: the lists of them say so at once.
  const lists = () => { if (went.at !== context || parcel.away) void refreshContexts().catch(() => {}); };
  lists();
  const half = move && !went.left;
  toast(half ? bothWords(went.title, place, went.why ?? "") : doneWords(went.title, place, move), {
    icon: half ? "warn" : move ? "move" : "copy", private: true, ttl: 12_000, action: "Undo", undo: true,
    onAction: () => { void undoCarry(app, parcel, from, context, went, team, place).then((words) => { lists(); if (words) toast(words, { icon: "warn", private: true }); }); },
    second: { label: `Open in ${place}`, run: () => { openShared(app, went.key, undefined, went.at); } },
  });
  return true;
}

handleCentrally("work.move", (ctx, msg) => {
  const at = mayAsk(ctx), say = (ok: boolean) => post(ctx, { type: "work.move.result", re: msg.id, ok });
  if (!at) return say(false);
  if (msg.act === "may") return say(!!movePlaces(contexts.peek(), at)?.to.length);
  if (msg.act === "follow") return say(follow(ctx.appId, at, msg));
  void open(ctx, at, { ...msg, key: msg.key ?? "" }).then(say);
});

let wired = false;
/** The window goes when somebody else may be looking, and with the workspace it was opened in. Idempotent. */
export function wireMoveWork(): void {
  if (wired) return;
  wired = true;
  effect(() => {
    const here = activeContext.value, alone = onlyYou.value, card = workCard.peek();
    if (card && !card.busy && (!alone || !here)) workCard.value = null;
  });
}
