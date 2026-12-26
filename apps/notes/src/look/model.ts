// The icon and the cover of a note: what they can be, how they are kept on the note (`Note.look`) and how they are written in the
// header of a file. They are never in the note's text. Pure: bundled into worker.js, so no SDK, no DOM and no regular expression
// that needs Unicode tables.
import { picturePath } from "../pictures/model";

/**
 * How a note looks. `icon`: one emoji. `cover`: "color:blue", "gradient:dawn", "pattern:waves", or the path of a picture of this
 * workspace ("Pictures/Lisbon.png"). `at`: which part of a picture shows, 0 its top and 100 its foot (50 when left out).
 * Kept on the note itself, so it goes where the note goes: edits, Trash and back, a copy, a team's shared notes, files.
 */
export interface NoteLook { icon?: string; cover?: string; at?: number }
/** A change to it: what is left out stays, "" or null takes it away. */
export interface LookPatch { icon?: string | null; cover?: string | null; at?: number | null }

const between = (c: number, a: number, b: number): boolean => c >= a && c <= b;
/** A code point that is drawn as a picture of its own. */
const isBase = (c: number): boolean => between(c, 0x1f000, 0x1faff) || between(c, 0x203c, 0x2bff) || c === 0x3030 || c === 0x303d || c === 0x3297 || c === 0x3299 || c === 0xa9 || c === 0xae;
const isFlag = (c: number): boolean => between(c, 0x1f1e6, 0x1f1ff);
const isSkin = (c: number): boolean => between(c, 0x1f3fb, 0x1f3ff);

/** The one emoji `v` is, or undefined: not two of them, not a letter, not a word. */
export function emojiOf(v: unknown): string | undefined {
  if (typeof v !== "string" || !v || v.length > 40) return undefined;
  const c = [...v].map((ch) => ch.codePointAt(0) ?? 0);
  // 1️⃣, #️⃣
  if (/^[0-9#*]\ufe0f?\u20e3$/.test(v)) return v;
  if (isFlag(c[0] ?? 0)) return c.length === 2 && isFlag(c[1] ?? 0) ? v : undefined;
  let joined = true;
  for (const x of c) {
    if (x === 0x200d) { if (joined) return undefined; joined = true; }
    else if (x === 0xfe0f || isSkin(x) || between(x, 0xe0020, 0xe007f)) { if (joined) return undefined; }
    else if (isBase(x) && !isFlag(x) && joined) joined = false;
    else return undefined;
  }
  return joined ? undefined : v;
}

const NAMED = /^(color|gradient|pattern):[a-z][a-z-]{0,23}$/;
/** A cover as it is kept, or undefined for what is none. One of a name this version does not have is kept: a newer Notes draws it. */
export function coverOf(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  if (NAMED.test(v)) return v;
  if (v.length > 400) return undefined;
  // The path is kept as it is, not as an address: a "%" in it is part of the name.
  const path = picturePath(v.replaceAll("%", "%25"));
  return path === v ? v : undefined;
}
export const isPictureCover = (cover: string | undefined): cover is string => !!cover && !NAMED.test(cover);

const placeOf = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? Math.min(100, Math.max(0, Math.round(v))) : undefined);

/** The look of a note, with what cannot be drawn left out: a teammate's or an older program's value is never trusted. */
export function lookOf(note: { look?: unknown } | null | undefined): NoteLook {
  const raw = note?.look;
  if (typeof raw !== "object" || raw === null) return NONE;
  const { icon, cover, at } = raw as Record<string, unknown>, out: NoteLook = {};
  const i = emojiOf(icon), c = coverOf(cover), y = placeOf(at);
  if (i) out.icon = i;
  if (c) out.cover = c;
  if (y !== undefined && y !== 50 && isPictureCover(c)) out.at = y;
  return out;
}
const NONE: NoteLook = Object.freeze({});
export const hasLook = (l: NoteLook): boolean => l.icon !== undefined || l.cover !== undefined;
export const sameLook = (a: NoteLook, b: NoteLook): boolean => a.icon === b.icon && a.cover === b.cover && (a.at ?? 50) === (b.at ?? 50);

/** The change a caller asks for, checked; undefined for none. Throws in words for one that cannot be. */
export function lookPatch(raw: unknown): LookPatch | undefined {
  if (raw === undefined) return undefined;
  const no = (words: string) => Object.assign(new Error(words), { code: "invalid_input" });
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw no('"look" must be an object with an icon, a cover or both');
  const { icon, cover, at } = raw as Record<string, unknown>, out: LookPatch = {};
  if (icon !== undefined) {
    if (icon !== null && icon !== "" && !emojiOf(icon)) throw no('"look.icon" must be one emoji, or empty for none');
    out.icon = (icon || null) as string | null;
  }
  if (cover !== undefined) {
    // style-ok: names of covers, no colours
    if (cover !== null && cover !== "" && !coverOf(cover)) throw no('"look.cover" must be like color:blue, gradient:dawn or pattern:waves, the path of a picture in this workspace, or empty for none');
    out.cover = (cover || null) as string | null;
  }
  if (at !== undefined) {
    if (at !== null && placeOf(at) === undefined) throw no('"look.at" must be a number from 0 to 100');
    out.at = at === null ? null : placeOf(at) ?? null;
  }
  return out;
}

/** `look` after a change. Another cover starts at its middle. */
export function patched(look: NoteLook, p: LookPatch): NoteLook {
  const icon = p.icon === undefined ? look.icon : p.icon ?? undefined, cover = p.cover === undefined ? look.cover : p.cover ?? undefined;
  const at = p.at !== undefined ? p.at ?? undefined : p.cover === undefined || p.cover === look.cover ? look.at : undefined;
  return lookOf({ look: { icon, cover, at } });
}

/** The way back from one look to another: only what changed, and what the change left there, so that it never writes over a later one. */
export function lookBack(was: NoteLook, now: NoteLook): { look: LookPatch; expectedLook: LookPatch } {
  const look: LookPatch = {}, expectedLook: LookPatch = {};
  if (was.icon !== now.icon) { look.icon = was.icon ?? ""; expectedLook.icon = now.icon ?? ""; }
  if (was.cover !== now.cover) { look.cover = was.cover ?? ""; expectedLook.cover = now.cover ?? ""; }
  if (was.cover !== now.cover ? was.at !== undefined : (was.at ?? 50) !== (now.at ?? 50)) look.at = was.at ?? 50;
  if (look.at !== undefined && now.at !== undefined) expectedLook.at = now.at;
  return { look, expectedLook };
}
/** Whether what `expected` names is still so. */
export function stillLooks(look: NoteLook, expected: LookPatch): boolean {
  return (expected.icon === undefined || (expected.icon ?? "") === (look.icon ?? "")) && (expected.cover === undefined || (expected.cover ?? "") === (look.cover ?? ""))
    && (expected.at === undefined || (expected.at ?? 50) === (look.at ?? 50));
}

/** `note` as it is stored with `look`: a note without one carries no key at all, as every note did before. */
export function withLook<T extends { look?: NoteLook }>(note: T, look: NoteLook): T {
  if (hasLook(look)) return { ...note, look };
  const { look: _was, ...rest } = note;
  return rest as T;
}

// ---------------------------------------------------------------- in the header of a file

/** The lines that say it in a file's header, each a plain `key: value` any other program can pass over. */
export function lookLines(note: { look?: unknown }): string[] {
  const { icon, cover, at } = lookOf(note);
  return [...(icon ? [`icon: ${icon}`] : []), ...(cover ? [`cover: ${isPictureCover(cover) ? JSON.stringify(cover) : cover}`] : []), ...(at === undefined ? [] : [`cover_at: ${at}`])];
}
export const LOOK_KEYS: readonly string[] = ["icon", "cover", "cover_at"];

/** The look a header's values say. `whole`: every one of them was understood, so nothing is lost when they leave the text. */
export function lookFromHeader(of: (key: string) => string | undefined): { look: NoteLook; whole: boolean } {
  const plain = (key: string): string | undefined => {
    const v = of(key)?.trim();
    if (!v) return undefined;
    if (/^".*"$/.test(v)) { try { const s: unknown = JSON.parse(v); if (typeof s === "string") return s; } catch { /* as it is written */ } }
    return v.replace(/^(["'])(.*)\1$/, "$2");
  };
  const icon = plain("icon"), cover = plain("cover"), at = plain("cover_at");
  const look = lookOf({ look: { icon, cover, at: at === undefined ? undefined : Number(at) } });
  return { look, whole: (!icon || !!look.icon) && (!cover || !!look.cover) && (!at || placeOf(Number(at)) !== undefined) };
}
