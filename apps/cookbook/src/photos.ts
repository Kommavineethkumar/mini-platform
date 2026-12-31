// The photo of a dish: where it is kept and how big it may be. The picture and its small square are values of their own, read only
// when they are shown; the dish holds no more than the photo's id. No action answers with a picture: the view reads its own storage,
// so a photo never reaches an agent, another app, a team or the network. Pure.

/** Longest side at most `PHOTO_SIDE`, as a `data:image/jpeg` address. */
export interface Photo { v: 1; url: string }
export interface Picture { photo: string; thumb: string }

export const PHOTO = "photo:", THUMB = "thumb:";
export const photoKey = (id: string): string => PHOTO + id;
export const thumbKey = (id: string): string => THUMB + id;

export const PHOTO_SIDE = 1400;
export const PHOTO_BYTES = 350 * 1024;
const START = "data:image/jpeg;base64,/9j/";
/** The same limits, as lengths of the text that is kept. */
export const URL_MAX = START.length + Math.ceil(PHOTO_BYTES / 3) * 4;
export const THUMB_MAX = 8 * 1024;
/** A JPEG by its first bytes, and nothing in it but the bytes of a picture. */
export const isPhoto = (v: unknown, max: number): v is string => typeof v === "string" && v.startsWith(START) && v.length <= max && /^[A-Za-z0-9+/]*={0,2}$/.test(v.slice(START.length));

/** Ids begin with the time, so that how old a photo is can be told from its key alone. */
export const newPhotoId = (now: number, random: string): string => `p_${now.toString(36).padStart(9, "0")}${random.replace(/[^a-z0-9]/g, "").slice(0, 12)}`;
export const isPhotoId = (v: unknown): v is string => typeof v === "string" && /^p_[a-z0-9]{12,24}$/.test(v);
const madeAt = (id: string): number => Number.parseInt(id.slice(2, 11), 36);

/** How long a photo that nothing speaks of any more is kept. Undo reaches back a week, and a dish that is being written two. */
export const LOOSE_MS = 21 * 86_400_000;
/** The keys of photos to let go. `spoken`: everything that may still ask for one, as text. */
export function looseKeys(keys: readonly string[], spoken: string, now: number): string[] {
  return keys.filter((k) => { const id = k.slice(k.indexOf(":") + 1); return isPhotoId(id) && now - madeAt(id) > LOOSE_MS && !spoken.includes(id); });
}
