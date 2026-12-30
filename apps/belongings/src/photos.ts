// Where pictures are kept, and how big they may be. A photo is a value of its own, read only when it is shown; the list reads one small
// picture per thing. No action answers with a picture: the view reads its own storage, so photos never reach an agent, another app
// or the network. The one exception is the small square, for a thing that is shared: the team gets it when the person says so. Pure.
import type { Thing } from "./thing";

/** A photo, longest side at most `PHOTO_SIDE`, and its small square. Both are `data:image/jpeg` addresses. */
export interface Photo { v: 1; url: string; thumb: string }
/** The small square of a thing's first photo, for the list. */
export interface Cover { v: 1; photo: string; url: string }
/** A deleted thing. Its pictures keep their keys until it is deleted for good. */
export interface Bin { v: 1; on: string; thing: Thing }
/** A photo taken off a thing. */
export interface Cut { v: 1; on: string; thing: string; photo: string; name: string; first: boolean; /** Which of its photos it was, from 0. Notes from before this was kept have none. */ at?: number }

export const COVER = "cover:";
export const CUT = "cut:";
export const photoKey = (thing: string, photo: string): string => `photo:${thing}/${photo}`;
export const cutKey = (photo: string): string => CUT + photo;
export const binKey = (thing: string): string => `bin:${thing}`;

export const PHOTO_SIDE = 1400;
export const PHOTO_BYTES = 350 * 1024;
const START = "data:image/jpeg;base64,/9j/";
const coded = (bytes: number): number => START.length + Math.ceil(bytes / 3) * 4;
/** The same limits, as lengths of the text that is kept. */
export const URL_MAX = coded(PHOTO_BYTES);
export const THUMB_MAX = 8 * 1024;

/** What a teammate's computer sent: nothing in it but the bytes of a picture. */
export const isThumb = (v: unknown): v is string => isPhoto(v, THUMB_MAX) && /^[A-Za-z0-9+/]+={0,2}$/.test(v.slice(START.length));
/** A JPEG by its first bytes; the rest is only ever given to an `<img>`. */
export const isPhoto = (v: unknown, max: number): v is string => typeof v === "string" && v.startsWith(START) && v.length <= max;
