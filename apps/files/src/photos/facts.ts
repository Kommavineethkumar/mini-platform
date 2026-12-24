// Go through photos (Labs): what the first part of a photo says of it: when it was taken, its shape, how the camera was held, and the
// small picture cameras keep beside it. The bytes may be anything, so every place is checked before it is read. Pure.
import { dayInName, type Day, type Time } from "../inside/dates";
import { readExif } from "../inside/exif";
import { photoTaken, type Taken } from "../inside/photo";
import { splitEnding } from "../pick/names";
import { kindOf } from "../sendready/blocks";
import { sideways } from "../sendready/turn";

/** How much is read of a photo: its notes and its size mostly stand in the first part; where they reach further, the second is read too. */
export const HEAD = 40 * 1024, HEAD_MORE = 200 * 1024;

export interface Facts {
  /** When it was taken, on the clock where it was taken: milliseconds as if that clock were UTC. */
  at?: number;
  /** Standing upright, in pixels. */
  w?: number; h?: number;
  /** How it is turned, 1 to 8 as cameras write it, and where in the file that is written. */
  turn: number; turnAt?: number; little?: boolean;
  small?: NonNullable<Taken["thumb"]>;
}

export const clock = (day: Day, time?: Time): number => Date.UTC(day.y, day.m - 1, day.d, time?.h ?? 12, time?.min ?? 0, time?.s ?? 0);
const u16 = (b: Uint8Array, at: number) => ((b[at] ?? 0) << 8) | (b[at + 1] ?? 0);
const u32 = (b: Uint8Array, at: number) => u16(b, at) * 65536 + u16(b, at + 2);
const u16le = (b: Uint8Array, at: number) => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8);

function shaped(facts: Facts, w: number, h: number): Facts {
  return w > 0 && h > 0 ? { ...facts, ...(sideways(facts.turn) ? { w: h, h: w } : { w, h }) } : facts;
}
const when = (taken: { day?: Day; time?: Time } | undefined): Partial<Facts> => taken?.day ? { at: clock(taken.day, taken.time) } : {};

function jpeg(b: Uint8Array): Facts {
  const taken = photoTaken(b);
  let facts: Facts = { turn: 1, ...when(taken), ...(taken?.thumb ? { small: taken.thumb } : {}) };
  for (let at = 2; at + 9 < b.length && b[at] === 0xff;) {
    const marker = b[at + 1] ?? 0;
    if (marker === 0xff) { at++; continue; }
    if (marker === 0xda || marker === 0xd9) break;
    const length = u16(b, at + 2), data = at + 4;
    if (length < 2) break;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return shaped(facts, u16(b, data + 3), u16(b, data + 1));
    if (marker === 0xe1 && facts.turnAt === undefined && u32(b, data) === 0x45786966) {
      const exif = readExif(b.subarray(data + 6, Math.min(b.length, at + 2 + length))), entry = exif?.main.get(0x0112), turn = exif?.number(entry);
      if (entry && turn && turn >= 1 && turn <= 8) facts = { ...facts, turn, turnAt: data + 6 + entry.at, little: b[data + 6] === 0x49 };
    }
    at += 2 + length;
  }
  return facts;
}
/** The iPhone's kind (HEIC): its notes are looked for as they are written; Mini draws it already turned, so its shape is learned then. */
function heic(b: Uint8Array): Facts {
  for (let at = b.indexOf(0x45); at >= 0 && at + 14 < b.length; at = b.indexOf(0x45, at + 1)) {
    if (u32(b, at) !== 0x45786966 || u16(b, at + 4) !== 0) continue;
    const exif = readExif(b.subarray(at + 6)), shot = exif?.inside(0x8769), found = shot && (exif?.when(shot.get(0x9003)) ?? exif?.when(shot.get(0x9004)));
    if (found) return { turn: 1, ...when(found) };
  }
  return { turn: 1 };
}

/** Whether a JPEG's own notes go on past these bytes, so that its size was not reached yet. */
export const cutShort = (b: Uint8Array, facts: Facts): boolean => kindOf(b) === "jpeg" && !facts.w;

export function factsOf(b: Uint8Array): Facts {
  const kind = kindOf(b), none: Facts = { turn: 1 };
  if (kind === "jpeg") return jpeg(b);
  if (kind === "heic" || kind === "avif") return heic(b);
  if (kind === "png") return shaped(none, u32(b, 16), u32(b, 20));
  if (kind === "bmp") return shaped(none, u16le(b, 18), u16le(b, 22));
  if (u32(b, 0) === 0x47494638) return shaped(none, u16le(b, 6), u16le(b, 8));
  return none;
}

export interface Taking { at: number; guess?: "hour" | "file" }
/** When a photo was taken as well as can be told: by itself, by its name, or by when the file last changed. `guess` says what is not known: only its hour, or all of it. */
export function takenAt(photo: { name: string; mtime: number }, facts: Facts | undefined): Taking {
  if (facts?.at !== undefined) return { at: facts.at };
  const local = new Date(photo.mtime), changed = Date.UTC(local.getFullYear(), local.getMonth(), local.getDate(), local.getHours(), local.getMinutes(), local.getSeconds());
  const named = dayInName(splitEnding(photo.name, "file")[0]);
  if (!named) return { at: changed, guess: "file" };
  return named.time ? { at: clock(named.day, named.time) } : { at: clock(named.day), guess: "hour" };
}
