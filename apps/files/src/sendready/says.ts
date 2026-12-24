// Pictures ready to send (Labs): what a picture file gives away, read from its own blocks and never looked up anywhere. A place
// stays numbers in memory, only to see which pictures share one, and is neither shown nor written down. Pure.
import { readExif, type Exif, type When } from "../inside/exif";
import { kindOf, takeApart, talks, type Kind, type Taken } from "./blocks";

export interface Place { lat: number; lon: number }
export interface Says {
  kind: Kind;
  /** The size as it is stored, before it is turned. Unknown for the kinds Files cannot take apart. */
  w?: number; h?: number;
  /** How it is turned when shown, 1 to 8 as cameras write it. 1 is upright. */
  turn: number;
  moving?: true;
  place?: Place;
  camera?: { name: string; phone: boolean };
  when?: When;
  person?: string;
  /** A short video the phone keeps behind the photo. */
  clip?: true;
  /** Any block that is not the picture itself. */
  talks: boolean;
}

const place = (lat: number, lon: number): Place | undefined => Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat !== 0 || lon !== 0) ? { lat, lon } : undefined;
function exifPlace(exif: Exif): Place | undefined {
  const gps = exif.inside(0x8825), degrees = (ref: number, value: number) => {
    const parts = exif.parts(gps.get(value), 3), side = exif.text(gps.get(ref))?.toUpperCase();
    if (!parts || !side) return undefined;
    const [d = 0, m = 0, s = 0] = parts;
    return (d + m / 60 + s / 3600) * (/^[SW]/.test(side) ? -1 : 1);
  };
  const lat = degrees(1, 2), lon = degrees(3, 4);
  return lat === undefined || lon === undefined ? undefined : place(lat, lon);
}

const PHONES = /^(apple|google|samsung|xiaomi|redmi|oneplus|huawei|honor|motorola|oppo|vivo|realme|nothing|fairphone|hmd|nokia|lge|htc|asus|tecno|infinix|zte)/i;
function camera(exif: Exif): Says["camera"] {
  const make = exif.text(exif.main.get(0x010f)) ?? "", model = exif.text(exif.main.get(0x0110)) ?? "", first = make.split(" ")[0] ?? "";
  if (!model && !make) return undefined;
  // "Apple" and "iPhone 15" read as the phone's name alone; a model that is only a number needs its maker.
  const name = !model ? make : /^[A-Z]?[\d\s._-]+[A-Z]?$|^SM-/i.test(model) && !model.toLowerCase().includes(first.toLowerCase()) ? `${first} ${model}` : model;
  return { name: [...name].slice(0, 40).join(""), phone: PHONES.test(make) };
}

function readFacts(block: Uint8Array): Partial<Says> {
  const exif = readExif(block);
  if (!exif) return {};
  const shot = exif.inside(0x8769), turn = exif.number(exif.main.get(0x0112)) ?? 1;
  const spot = exifPlace(exif), what = camera(exif), at = exif.when(shot.get(0x9003)) ?? exif.when(shot.get(0x9004)) ?? exif.when(exif.main.get(0x0132));
  const person = exif.text(shot.get(0xa430)) ?? exif.text(exif.main.get(0x013b));
  return { turn: turn >= 1 && turn <= 8 ? turn : 1, ...(spot ? { place: spot } : {}), ...(what ? { camera: what } : {}), ...(at ? { when: at } : {}), ...(person ? { person: [...person].slice(0, 40).join("") } : {}) };
}

/** XMP writes a place as "38,42.8472N": degrees, then minutes with decimals. Some programs keep it only there. */
function xmpPlace(block: Uint8Array): Place | undefined {
  const text = new TextDecoder().decode(block.subarray(0, 256 * 1024));
  const read = (name: string) => {
    const m = new RegExp(`exif:${name}(?:="|>)\\s*(\\d{1,3}),(\\d{1,2}(?:\\.\\d{1,12})?)(?:,(\\d{1,2}))?([NSEW])`).exec(text);
    return m ? (Number(m[1]) + Number(m[2]) / 60 + Number(m[3] ?? 0) / 3600) * (/[SW]/.test(m[4] ?? "") ? -1 : 1) : undefined;
  };
  const lat = read("GPSLatitude"), lon = read("GPSLongitude");
  return lat === undefined || lon === undefined ? undefined : place(lat, lon);
}

const findBytes = (b: Uint8Array, words: string, until = b.length): number => {
  const want = [...words].map((c) => c.charCodeAt(0));
  for (let at = b.indexOf(want[0] ?? 0); at >= 0 && at < until; at = b.indexOf(want[0] ?? 0, at + 1)) if (want.every((code, i) => b[at + i] === code)) return at;
  return -1;
};

export function lookAt(b: Uint8Array): { says: Says; taken?: Taken } | undefined {
  const kind = kindOf(b);
  if (!kind) return undefined;
  const taken = takeApart(b);
  if (!taken) {
    if (kind === "bmp") return { says: { kind, w: u32le(b, 18), h: Math.abs(u32le(b, 22) | 0), turn: 1, talks: false } };
    // A HEIC keeps its EXIF somewhere inside. How it is turned is the format's own business, which the browser follows by itself.
    const at = kind === "heic" || kind === "avif" || kind === "jpeg" ? findBytes(b, "Exif\0\0") : -1, facts = at < 0 ? {} : readFacts(b.subarray(at + 6));
    return { says: { kind, talks: at >= 0, ...facts, turn: kind === "jpeg" ? facts.turn ?? 1 : 1 } };
  }
  const says: Says = { kind, w: taken.w, h: taken.h, turn: 1, ...(taken.moving ? { moving: true } : {}), talks: talks(taken) };
  let read = false;
  for (const block of taken.blocks) {
    if (!block.talk) continue;
    const body = b.subarray(block.from + (kind === "jpeg" ? 4 : 8), block.to);
    // The first of its kind counts, as it does for every program that shows pictures.
    if (block.talk === "exif" && !read) { const facts = readFacts(findBytes(body, "Exif\0\0", 1) === 0 ? body.subarray(6) : body); read = facts.turn !== undefined; Object.assign(says, facts); }
    if (block.talk === "xmp" && !says.place) { const spot = xmpPlace(body); if (spot) says.place = spot; }
    if (block.talk === "after" && findBytes(b.subarray(block.from, block.to), "ftyp") >= 0) says.clip = true;
  }
  return { says, taken };
}
const u32le = (b: Uint8Array, at: number) => ((b[at] ?? 0) | ((b[at + 1] ?? 0) << 8) | ((b[at + 2] ?? 0) << 16) | ((b[at + 3] ?? 0) << 24)) >>> 0;

// ---------------------------------------------------------------- in words

const dayDate = (when: When) => new Date(when.day.y, when.day.m - 1, when.day.d, when.time?.h ?? 12, when.time?.min ?? 0);
export function whenWords(when: When, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" }).format(dayDate(when));
}

/** What one picture gives away, in a sentence or two about "it". Empty when it says nothing. */
export function toldOf(says: Says): string {
  const { place: spot, camera: what, when, person, clip } = says;
  const parts = [spot && "where it was taken", what && `which ${what.phone ? "phone" : "camera"} took it`, when && "when"].filter((part): part is string => !!part);
  const lines = [parts.length > 0 && `says ${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0] === "when" ? "when it was taken" : parts[0]}`, person && "has a name written in it", clip && "holds a short video"].filter((line): line is string => !!line);
  return lines.length ? lines.join(", and ") : says.talks ? "has notes written inside" : "";
}

/** What one picture gives away, each as a short sentence without its full stop. */
export function givenAway(says: Says): string[] {
  const { place: spot, camera: what, when, person, clip } = says, it = what?.phone === false ? "camera" : "phone";
  return [
    spot && "Says where it was taken",
    what && when ? `Says which ${it}, and when` : what ? `Says which ${it} took it` : when ? "Says when it was taken" : "",
    person && "Has a name written in it",
    clip && "Also holds a short video",
    !spot && !what && !when && !person && !clip && says.talks && "Has notes written inside",
  ].filter((line): line is string => !!line);
}

/** Two photos this close were taken at the same place: a phone is off by some metres, and a home is not one point. */
const NEAR_METRES = 120;
const metres = (a: Place, b: Place) => {
  const rad = Math.PI / 180, x = (((b.lon - a.lon + 540) % 360) - 180) * rad * Math.cos(((a.lat + b.lat) / 2) * rad), y = (b.lat - a.lat) * rad;
  return Math.hypot(x, y) * 6_371_000;
};
/** The most pictures that share one place, and on how many days they were taken there. */
export function samePlace(all: readonly Says[]): { count: number; days: number } {
  let best: Says[] = [];
  for (const one of all) {
    const near = one.place ? all.filter((other) => one.place && other.place && metres(one.place, other.place) <= NEAR_METRES) : [];
    if (near.length > best.length) best = near;
  }
  return { count: best.length, days: new Set(best.flatMap(({ when }) => when ? [`${when.day.y}-${when.day.m}-${when.day.d}`] : [])).size };
}

export interface Told { icon: string; line: string; more: string; /** The one that can do harm. */ strong?: true }
const ofThese = (n: number, all: number) => all === 1 ? "It" : n === all ? all === 2 ? "Both" : `All ${n}` : `${n} of these ${all}`;
const verb = (n: number, all: number, one: string, many: string) => (all === 1 || n === 1 ? one : many);

/** What these pictures give away together, the worst first. */
export function together(all: readonly Says[], locale?: string): Told[] {
  const out: Told[] = [], total = all.length, count = (has: (says: Says) => unknown) => all.filter(has).length;
  const placed = count((says) => says.place), same = samePlace(all);
  if (placed) {
    const shared = same.count > 1;
    out.push({
      icon: "warn", strong: true,
      line: shared ? `${ofThese(same.count, total)} were taken at the same place${same.days > 1 ? `, on ${same.days} different days` : ""}` : `${ofThese(placed, total)} ${verb(placed, total, "says", "say")} where ${verb(placed, total, "it was", "they were")} taken`,
      more: shared && same.days > 1 ? "The photos hold the exact spot. A stranger could work out where you live or work." : placed === 1 ? "The photo holds the exact spot, to within a few steps." : "The photos hold the exact spot, to within a few steps.",
    });
  }
  const named = count((says) => says.camera), dated = all.flatMap(({ when }) => when ? [when] : []), some = Math.max(named, dated.length);
  if (some) {
    const cameras = [...new Set(all.flatMap(({ camera: what }) => what ? [what.name] : []))], it = all.some(({ camera: what }) => what?.phone === false) ? "camera" : "phone";
    const dates = dated.map(dayDate).sort((a, b) => a.getTime() - b.getTime()), first = dates[0], last = dates.at(-1);
    const span = first && last ? new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric" }).formatRange(first, last) : "";
    out.push({ icon: "clock", line: `${ofThese(some, total)} ${verb(some, total, "says", "say")} ${named && first ? `which ${it}, and when` : named ? `which ${it}` : "when"}`,
      more: [cameras.length > 2 ? `${cameras.length} different ones` : cameras.join(" and "), span].filter(Boolean).join(" · ") });
  }
  const people = [...new Set(all.flatMap(({ person }) => person ? [person] : []))], withName = count((says) => says.person);
  if (withName) out.push({ icon: "user", line: `${ofThese(withName, total)} ${verb(withName, total, "has", "have")} a name written inside`, more: people.slice(0, 2).join(" and ") });
  const clips = count((says) => says.clip);
  if (clips) out.push({ icon: "play", line: `${ofThese(clips, total)} also ${verb(clips, total, "holds", "hold")} a short video`, more: "Phones keep the seconds around a photo, sometimes with sound." });
  const notes = count((says) => givenAway(says)[0] === "Has notes written inside");
  if (notes) out.push({ icon: "note", line: `${ofThese(notes, total)} ${verb(notes, total, "has", "have")} notes written inside`, more: "Such as the program that made it, or a caption." });
  return out;
}
