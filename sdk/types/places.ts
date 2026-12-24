// An app's own shared room in the person's other workspaces and projects (`places.count`, `places.read`; CONTRACT § 5): the shapes
// and limits both sides hold to. `@mini/sdk/places` reads the answer in the app, ui/shell/src/state/elsewhere.ts builds it.
import type { Context } from "./index";

/** The most places one answer carries; `more` says how many were left out. */
export const PLACES_MAX = 40;
/** The most entries one place carries, the newest first. */
export const PLACE_ENTRIES_MAX = 400;
/** The longest entry id that is passed on. */
export const PLACE_ENTRY_ID_MAX = 64;
/** The largest entry that is passed on, as JSON in bytes. A larger one is left out: a list needs a title, not a document. */
export const PLACE_ENTRY_BYTES_MAX = 4096;
/**
 * The command the shell sends a frame it gave an answer when someone else may be looking from now on (presenting, locked, someone
 * beside the person): the app takes what it shows of the other places off the screen.
 */
export const PLACES_HIDE = "places.hide";
/** The room an app may name in `places.read`. */
export const PLACE_ROOM = /^[a-z][a-z0-9._-]{0,39}$/;

/** Another workspace or project of the person's, with what this app's room holds there. */
export interface OtherPlace {
  /** What `openView({context})` takes to open something there. */
  context: Context;
  kind: "personal" | "workspace" | "project";
  label: { workspace: string; project?: string; org?: string };
  /** `failed`: it could not be read now (offline, slow). */
  state: "ready" | "failed";
  /** The live entries of the room there, deleted ones left out; none when `failed`. */
  entries: { id: string; value: unknown }[];
}

/**
 * `hidden`: someone else may be looking (presenting, locked, someone beside the person). `refused`: the shell does not answer this
 * app or this room. `failed`: no answer now.
 */
export type PlacesAnswer = { ok: true; places: OtherPlace[]; more?: number } | { ok: false; reason: "hidden" | "refused" | "failed" };
