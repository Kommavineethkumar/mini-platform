// Read aloud (Labs): the language of the words, and which voice reads them. Only voices on this device are ever ranked or
// picked (engine.ts), so there is no answer here that could send a PDF's words away. Pure: no DOM, no SDK.

import { isLocal, localVoices, type VoiceLike } from "./engine";

const tag = (lang: string): string => lang.replace(/_/g, "-").toLowerCase();
/** The language without its country: "en" of "en-GB". */
export const primary = (lang: string): string => tag(lang).split("-")[0] ?? "";

// ---------------------------------------------------------------- the language of the words

type Script = "latin" | "cyrillic" | "greek" | "hebrew" | "arabic" | "devanagari" | "bengali" | "tamil" | "telugu" | "gujarati" | "kannada" | "malayalam" | "gurmukhi" | "thai" | "korean" | "japanese" | "chinese";
/** Each script with the languages that use it; the first is taken when nothing else says. */
const SCRIPTS: readonly [Script, RegExp, readonly string[]][] = [
  ["cyrillic", /\p{Script=Cyrillic}/gu, ["ru", "uk", "bg", "sr", "mk", "be", "kk"]],
  ["greek", /\p{Script=Greek}/gu, ["el"]],
  ["hebrew", /\p{Script=Hebrew}/gu, ["he", "iw", "yi"]],
  ["arabic", /\p{Script=Arabic}/gu, ["ar", "fa", "ur", "ps"]],
  ["devanagari", /\p{Script=Devanagari}/gu, ["hi", "mr", "ne"]],
  ["bengali", /\p{Script=Bengali}/gu, ["bn", "as"]],
  ["tamil", /\p{Script=Tamil}/gu, ["ta"]],
  ["telugu", /\p{Script=Telugu}/gu, ["te"]],
  ["gujarati", /\p{Script=Gujarati}/gu, ["gu"]],
  ["kannada", /\p{Script=Kannada}/gu, ["kn"]],
  ["malayalam", /\p{Script=Malayalam}/gu, ["ml"]],
  ["gurmukhi", /\p{Script=Gurmukhi}/gu, ["pa"]],
  ["thai", /\p{Script=Thai}/gu, ["th"]],
  ["korean", /\p{Script=Hangul}/gu, ["ko"]],
  ["japanese", /[\p{Script=Hiragana}\p{Script=Katakana}]/gu, ["ja"]],
  ["chinese", /\p{Script=Han}/gu, ["zh", "yue", "cmn"]],
];
const scriptOf = (lang: string): Script => SCRIPTS.find(([, , langs]) => langs.includes(primary(lang)))?.[0] ?? "latin";

/** The script most of `text` is in, or null when it has too few letters to say. */
function scriptIn(text: string): Script | null {
  const count = (re: RegExp) => text.match(re)?.length ?? 0;
  const seen = SCRIPTS.map(([s, re]) => [s, count(re)] as [Script, number]);
  seen.push(["latin", count(/\p{Script=Latin}/gu)]);
  const of = (s: Script) => seen.find((x) => x[0] === s) as [Script, number];
  // Japanese is written with Chinese characters too; a share of kana says which it is.
  if (of("japanese")[1] * 8 > of("chinese")[1]) { of("japanese")[1] += of("chinese")[1]; of("chinese")[1] = 0; }
  const [best, n] = seen.reduce((a, b) => (b[1] > a[1] ? b : a));
  return n >= 4 ? best : null;
}

/** The language to read in: the PDF's own when it names one its letters can be in, else the person's, else the one its script is mostly used for. */
export function readingLanguage(named: unknown, sample: string, person: string): string {
  const own = typeof named === "string" && /^[a-z]{2,3}(?:[-_][a-z0-9]{2,8})*$/i.test(named.trim()) ? named.trim() : "";
  const script = scriptIn(sample);
  for (const lang of [own, person]) if (lang && (!script || scriptOf(lang) === script)) return lang;
  return SCRIPTS.find(([s]) => s === script)?.[2][0] ?? (person || "en");
}

/** A language's name in the person's own words ("French"), or its tag. */
export function languageName(lang: string, person: string): string {
  try { return new Intl.DisplayNames([person || "en"], { type: "language" }).of(tag(lang)) ?? lang; } catch { return lang; }
}

// ---------------------------------------------------------------- choosing a voice

/** Voices that come with macOS as jokes or as sounds from the 1980s, listed beside the real ones and often before them. */
const NOVELTY = /^(?:albert|bad news|bahh|bells|boing|bubbles|cellos|deranged|fred|good news|hysterical|jester|junior|kathy|organ|pipe organ|princess|ralph|superstar|trinoids|whisper|wobble|zarvox|eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)\b/i;
const BETTER = /\b(?:enhanced|premium|natural)\b/i;

function score(v: VoiceLike, lang: string, person: string): number {
  const own = primary(v.lang) === primary(lang) && primary(lang) !== "";
  if (!own && scriptOf(v.lang) !== scriptOf(lang)) return -1;
  let n = own ? 1000 : primary(v.lang) === primary(person) ? 500 : 0;
  if (tag(v.lang) === tag(lang)) n += 100;
  else if (tag(v.lang) === tag(person)) n += 80;
  if (NOVELTY.test(v.name)) n -= 60;
  if (BETTER.test(v.name)) n += 20;
  if (v.default) n += 10;
  return n;
}

/** The voices to offer for `lang`, the likeliest first: every one on this device, those of its language before the others. */
export function rankVoices<V extends VoiceLike>(voices: readonly V[], lang: string, person: string): V[] {
  return localVoices(voices).map((v, i) => ({ v, i, n: score(v, lang, person) })).sort((a, b) => b.n - a.n || a.i - b.i).map((x) => x.v);
}

/** The voice that reads: the one asked for while it is still here, else the best one that can say these letters. Null when there is none. */
export function pickVoice<V extends VoiceLike>(voices: readonly V[], lang: string, person: string, wanted?: string | null): V | null {
  const here = localVoices(voices);
  const asked = wanted ? here.find((v) => v.voiceURI === wanted) : undefined;
  if (isLocal(asked)) return asked;
  const best = rankVoices(here, lang, person)[0];
  return best && score(best, lang, person) >= 0 ? best : null;
}
