// Taking an app made in Builder to another workspace (docs/design/builder-carry.md, "Moving"), the steps after the press in CarryApp.tsx,
// and Undo. The order is that of every move (sdk/types/moveWork.ts): it is there first, and only then put away here; Undo brings it back
// here first, and only then takes it away there. What was moved, and a move that was cut off, are kept with the others (state/moveWork.ts).
import type { Context } from "@mini/types";
import { newMoveToken } from "@mini/types/moveWork";
import { explain } from "../api/client";
import { BUILDER_APP, noteHome } from "../state/builderHook";
import { type CarryParcel, type CarryPlace, type CopyRow, MOVE } from "../state/carryApp";
import { endGoing, forgetMoved, goingAs, movedFrom, noteGoing, noteMoved, readMoves } from "../state/moveWork";
import { tellBuilderToLook } from "./carryBuilder";
import { askThere, takeThere } from "./carryParts";

const PARCEL = "builder.app.parcel.v1";
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const step = async (context: Context, input: Obj): Promise<Obj> => { const out = await askThere({ context }, MOVE, input); return isObj(out) ? out : {}; };
/** What makes it the app that this person's Mini has: read by the other Builder alone. */
type Was = Obj & { id: string };
const wasIn = (out: Obj): Was | undefined => (isObj(out.was) && typeof out.was.id === "string" ? (out.was as Was) : undefined);

export interface Went {
  made: string; title: string; number: number; token: string; mark?: string;
  /** It was there already and got nothing: the move only put this one away. */
  kept?: boolean;
  /** It is put away here. */
  left: boolean;
  /** Why it is not, when it was to. */
  why?: string;
  /** The one there is the app that Mini has now. */
  was?: Was;
}
export interface Carry {
  /** The copy or the first app there that gets this version. */
  row?: CopyRow;
  /** Put together with what was changed there. */
  both?: boolean;
  /** That one has this version already. */
  there?: CopyRow;
  /** The window showed one that is there, and the person asked for another. */
  another?: boolean;
  /** This press, the same one when it is pressed again after it failed. */
  token?: string;
  move: boolean;
}

/** The one there becomes the app that Mini has. Asked twice, since the first answer may be lost and asking again does nothing twice. */
async function own(to: Context, made: string, token: string, was: Was): Promise<Obj> {
  const ask = () => step(to, { step: "own", app: made, token, was });
  const out = await ask().catch(ask);
  if (out.done) noteHome(was.id, to);
  return out;
}

/**
 * Throws while nothing has changed for the person. Once it is there this never throws: a move that can't put the app away here says so,
 * and it is in both places.
 */
export async function carryApp(place: CarryPlace, from: Context, p: CarryParcel, o: Carry): Promise<Went> {
  const to = place.context, same = { app: BUILDER_APP, key: p.project, mark: p.version, from, to, team: false };
  // A press whose answer never came is asked again with its own token, which finds the copy that it made.
  const token = (o.another || o.row || o.there ? undefined : goingAs(same)?.token) ?? o.token ?? newMoveToken();
  noteGoing({ ...same, token });
  const got: { project: string; title: string; number: number; mark?: string } = o.there
    ? { project: o.there.project, title: o.there.name || p.name, number: o.there.now ?? o.there.number } : await takeThere(place, from.workspace, p, o.row, o.both, token);
  const there = { made: got.project, title: got.title, number: got.number, token, ...(got.mark ? { mark: got.mark } : {}), ...(o.there ? { kept: true } : {}) };
  // It may be back where it once left: an old link opens it there again.
  forgetMoved(BUILDER_APP, to, there.made);
  if (!o.move) { endGoing(token); return { ...there, left: false }; }
  let was: Was | undefined;
  try {
    // Seen there with our own eyes before anything goes from here.
    const read = await askThere(place, PARCEL, { app: there.made });
    if (!isObj(read) || typeof read.html !== "string" || !read.html) throw new Error(`Mini couldn’t open it in ${place.name}.`);
    // Kept first: a window that closes right after the next step still knows where it went.
    const moved = { app: BUILDER_APP, key: p.project, title: p.name, from, to, toKey: there.made };
    noteMoved(moved);
    was = wasIn(await step(from, { step: "leave", app: p.project, token, version: p.version }));
    noteMoved(moved); // again: a second window of Mini that started meanwhile may have looked before it had left, and let go of it
  } catch (e) {
    // It may have left with only the answer lost, so it is asked back: one that never left is as it was.
    await step(from, { step: "back", app: p.project, token }).catch(() => {});
    forgetMoved(BUILDER_APP, from, p.project);
    endGoing(token);
    tellBuilderToLook();
    return { ...there, left: false, why: explain(e) };
  }
  tellBuilderToLook(p.project);
  if (!was) { endGoing(token); return { ...there, left: true }; }
  try {
    const out = await own(to, there.made, token, was);
    endGoing(token);
    return { ...there, left: true, ...(out.done ? { was, ...(typeof out.mark === "string" ? { mark: out.mark } : {}) } : {}) };
  } catch { return { ...there, left: true, was }; } // it moved; `finishCut` hands it the rest the next time
}

/** Undo. Says what is true at the end, or null when all is as it was. */
export async function undoCarry(place: Pick<CarryPlace, "context">, from: Context, p: Pick<CarryParcel, "project">, w: Went, name: string): Promise<string | null> {
  if (w.left) {
    try { await step(from, { step: "back", app: p.project, token: w.token }); } catch (e) { return `${explain(e)} It is still in ${name}.`; }
    endGoing(w.token);
    forgetMoved(BUILDER_APP, from, p.project);
    if (w.was) noteHome(w.was.id, from);
    tellBuilderToLook();
  }
  const back = w.left ? "It is back here. " : "";
  if (w.kept && !w.was) return null;
  try {
    const out = await step(place.context, { step: "untake", app: w.made, token: w.token, ...(w.mark ? { mark: w.mark } : {}), ...(w.was ? { was: w.was } : {}), ...(w.kept ? { keep: true } : {}) });
    if (!out.done) return `${back}It was changed or used in ${name}, so it stays there too.`;
    tellBuilderToLook(w.kept ? undefined : w.made);
    return null;
  } catch (e) { return `${back}${explain(e)} It is still in ${name}.`; }
}

/** Moves that a closed window cut off after the app had left: the one there gets the rest. One that had not left stays in both places. */
export async function finishCut(): Promise<void> {
  for (const g of readMoves().going.filter((x) => x.app === BUILDER_APP)) {
    const went = movedFrom(BUILDER_APP, g.from, { key: g.key });
    if (!went) continue; // it never got that far: the next try finds its token
    try {
      const left = await step(g.from, { step: "leave", app: g.key, token: g.token, version: g.mark, only: true }), was = wasIn(left);
      if (!left.done) forgetMoved(BUILDER_APP, g.from, g.key); else if (was) await own(g.to, went.toKey, g.token, was);
      endGoing(g.token);
    } catch { /* Builder or the workspace does not answer now: again the next time Mini starts */ }
  }
}
