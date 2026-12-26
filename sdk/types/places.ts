// An app's own shared room in the person's other workspaces and projects (`places.count`, `places.read`), one of its rooms in one
// of them (`places.look`), and one thing of its own taken to one of them (`places.take`; CONTRACT § 5): the shapes and limits both sides hold to. `@mini/sdk/places` reads the answer in the app, ui/shell/src/state/elsewhere.ts builds it.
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

/** The room an app may name in `places.look`: one thing's own room, whose name holds its id. */
export const LOOK_ROOM = /^[a-z][a-z0-9._-]{0,63}$/;
/** The most entries one look carries, the newest first: as many as a team's room can hold. */
export const LOOK_ENTRIES_MAX = 2000;
/** The longest entry id a look passes on. Longer than a list's: an entry about a person or a vote is named after both ends. */
export const LOOK_ENTRY_ID_MAX = 256;

/**
 * One room of the app in ONE other place. `more`: the live entries left out, because there were too many or one was too large.
 * `large`: the ids of those left out for their size, so an app can tell that something it must honour is missing.
 * `hidden`: someone else may be looking. `refused`: not this app, this room or this place. `gone`: the person cannot open it there
 * any more. `failed`: no answer now.
 */
export type LookAnswer =
  | { ok: true; entries: { id: string; value: unknown }[]; more?: number; large?: string[] }
  | { ok: false; reason: "hidden" | "refused" | "gone" | "failed" };

/** The largest `params` of a `places.take`, as JSON in bytes. */
export const TAKE_PARAMS_BYTES_MAX = 64 * 1024;
/** The same for a shape, which may leave the organisation: room for how a thing is set up, not for what people wrote. */
export const TAKE_SHAPE_BYTES_MAX = 1024;
/** The largest `withWords` of a `places.take`, as JSON in bytes. */
export const TAKE_NAMED_BYTES_MAX = 4 * 1024;
/** How much of a `TakeWhat` the shell's dialog shows. */
export const TAKE_TITLE_MAX = 120;
export const TAKE_LINES_MAX = 3;
export const TAKE_LINE_MAX = 140;

/** What the person sees of what goes, in the shell's dialog. */
export interface TakeWhat {
  title: string;
  /** The first words of a few cards; three are shown. */
  lines?: string[];
  /** The cards in all. */
  count?: number;
}

/**
 * `view` of this same app, opened with `params` in the place the person chooses. `words`: something people wrote goes along, so from a
 * team place it goes only to places of the same organisation. `shape`: nothing anybody wrote does.
 */
export interface TakeAsk {
  view: string;
  params: Record<string, unknown>;
  carries: "words" | "shape";
  /**
   * With a shape: the same `params` with the names people gave along, for the places that words may go to. The shell opens the view
   * with these there and with `params` anywhere else, says so in its dialog, and never tells the app which it was.
   */
  withWords?: Record<string, unknown>;
  what: TakeWhat;
}

/**
 * `cancelled`: the person closed the dialog. `hidden`: someone else may be looking. `refused`: the shell does not answer this app.
 * `nowhere`: there is no other place. `failed`: it could not be opened there. Never which places there are, nor which was chosen.
 */
export type TakeAnswer = { ok: true } | { ok: false; reason: "cancelled" | "hidden" | "refused" | "nowhere" | "failed" };
