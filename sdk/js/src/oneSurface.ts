/**
 * One surface (CONTRACT § 5, "One surface"; labs `surface`). An item in this app can be the same object as an item in another
 * app: a note and a sticky on a canvas. The shell keeps which items are one object, on this device; the app keeps its own item
 * and follows the object's text.
 *
 *     mini.surface.onState(({ on, objects }) => show(on ? objects : []));   // every object with an item here
 *     mini.surface.onTake(async ({ id, text }) => ({ place: await makeSticky(text) }));
 *     mini.surface.hello();                                                 // ready: send me the state
 *     mini.surface.put({ scope, item, where, params }, text, "dev.mini.canvas");
 *     mini.surface.edit(id, text);                                          // after the person changed it here
 *
 * With the lab off the shell answers nothing and sends `{ on: false }`, so an app shows none of it. Every message is checked
 * here with the shell's own check (`@mini/types/oneSurface`): a malformed one is not sent and the call returns false.
 */
import {
  SURFACE_STATE, SURFACE_TAKE, parseSurfaceMessage, parseSurfaceState, parseSurfaceTake,
  type SurfacePlaceIn, type SurfaceState, type SurfaceTakeAnswer,
} from "@mini/types/oneSurface";

export type { SurfacePlaceIn, SurfaceState, SurfaceTakeAnswer, SurfaceView } from "@mini/types/oneSurface";

export interface MiniSurface {
  /** This view can show linked items now (and take one): the shell answers with `surface.state` when the lab is on. */
  hello(): boolean;
  /** Put this app's item on another app (`to`, an app id) as the same object. The shell asks that app to take it. */
  put(place: SurfacePlaceIn, text: string, to: string): boolean;
  /** This app's item of object `id` now reads `text` (the person changed it here). */
  edit(id: string, text: string): boolean;
  /** This app's item of `id` now shows the object as of `rev` (after following a change from elsewhere). */
  seen(id: string, rev: number): boolean;
  /** This app's item is no longer part of `id`: the person made a separate copy here, or deleted it here. Other places stay. */
  unlink(id: string, why: "copy" | "deleted"): boolean;
  /** The person pressed "Also on …": open object `id` where it lives in `app`. */
  open(id: string, app: string): boolean;
  /**
   * This app's item, deleted here and so out of object `id` (`unlink(id, "deleted")`), is back: the person pressed Undo. The
   * shell lets it rejoin the object if it still can (not long after, and the item has not been put there again).
   */
  restore(id: string, place: SurfacePlaceIn): boolean;
  /** This app's item of `id` is now longer than an object carries (or fits again): the other places say they are behind. */
  long(id: string, long: boolean): boolean;
  /**
   * The person chose between the versions `surface.state` gave: `pick` 0 keeps the one shown now, 1 on the `others` in order.
   * `rev` is the revision they were looking at; the shell refuses when the object has moved on since.
   */
  choose(id: string, rev: number, pick: number): boolean;
  /** Follow the shell's `surface.state`: every object with an item in this app. A later call replaces the handler. */
  onState(fn: (s: SurfaceState) => void): () => void;
  /** Answer the shell's `surface.take`: make an item for the object and say where it is, or why not. */
  onTake(fn: (t: { id: string; text: string }) => SurfaceTakeAnswer | Promise<SurfaceTakeAnswer>): () => void;
}

type Handle = (name: string, fn: (input: unknown) => unknown) => () => void;

export function makeSurface(post: (type: string, payload: Record<string, unknown>) => void, handle: Handle): MiniSurface {
  const send = (msg: Record<string, unknown> & { type: string }): boolean => {
    const m = parseSurfaceMessage(msg);
    if (!m) return false;
    const { type, ...rest } = m;
    post(type, rest);
    return true;
  };
  return {
    hello: () => send({ type: "surface.hello" }),
    put: (place, text, to) => send({ type: "surface.put", place, text, to }),
    edit: (id, text) => send({ type: "surface.edit", id, text }),
    seen: (id, rev) => send({ type: "surface.seen", id, rev }),
    unlink: (id, why) => send({ type: "surface.unlink", id, why }),
    open: (id, app) => send({ type: "surface.open", id, app }),
    restore: (id, place) => send({ type: "surface.restore", id, place }),
    long: (id, long) => send({ type: "surface.long", id, long }),
    choose: (id, rev, pick) => send({ type: "surface.choose", id, rev, pick }),
    onState(fn) {
      return handle(SURFACE_STATE, (input) => { fn(parseSurfaceState(input)); return { ok: true }; });
    },
    onTake(fn) {
      return handle(SURFACE_TAKE, async (input) => {
        const t = parseSurfaceTake(input);
        if (!t) return { refused: "That is not something to put here." };
        try { return await fn(t); } catch (e) { return { refused: e instanceof Error ? e.message.slice(0, 60) : "It could not be put here." }; }
      });
    },
  };
}
