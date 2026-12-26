// Read aloud (aloud/): the language of the words, and which voice reads them. A voice that is not on this device sends what it reads to
// its maker, so none is ever taken by itself: only the person can choose one. No view and no host.

/** What is used of the browser's `SpeechSynthesisVoice`. */
export interface VoiceLike { name: string; lang: string; voiceURI: string; localService: boolean; default: boolean }

const tag = (lang: string): string => lang.replace(/_/g, "-").toLowerCase();
/** The language without its country: "en" of "en-GB". */
export const primary = (lang: string): string => tag(lang).split("-")[0] ?? "";
export const isLocal = (v: VoiceLike): boolean => v.localService === true;

/** Each script with the languages that use it; the first is taken when nothing else says. */
const SCRIPTS: readonly [RegExp, readonly string[]][] = [
  [/\p{Script=Cyrillic}/gu, ["ru", "uk", "bg", "sr", "mk", "be", "kk"]], [/\p{Script=Greek}/gu, ["el"]], [/\p{Script=Hebrew}/gu, ["he", "iw", "yi"]],
  [/\p{Script=Arabic}/gu, ["ar", "fa", "ur", "ps"]], [/\p{Script=Devanagari}/gu, ["hi", "mr", "ne"]], [/\p{Script=Bengali}/gu, ["bn", "as"]],
  [/\p{Script=Tamil}/gu, ["ta"]], [/\p{Script=Telugu}/gu, ["te"]], [/\p{Script=Gujarati}/gu, ["gu"]], [/\p{Script=Kannada}/gu, ["kn"]],
  [/\p{Script=Malayalam}/gu, ["ml"]], [/\p{Script=Gurmukhi}/gu, ["pa"]], [/\p{Script=Sinhala}/gu, ["si"]], [/\p{Script=Thai}/gu, ["th"]], [/\p{Script=Hangul}/gu, ["ko"]],
  [/[\p{Script=Hiragana}\p{Script=Katakana}]/gu, ["ja"]], [/\p{Script=Han}/gu, ["zh", "yue", "cmn"]],
];
const JA = SCRIPTS.length - 2, ZH = SCRIPTS.length - 1, LATIN = -1;
const scriptOf = (lang: string): number => SCRIPTS.findIndex(([, langs]) => langs.includes(primary(lang)));
/** The script most of the letters are in, or null with too few to say. */
function scriptIn(text: string): number | null {
  const seen = SCRIPTS.map(([re]) => text.match(re)?.length ?? 0), latin = text.match(/\p{Script=Latin}/gu)?.length ?? 0;
  // Japanese is written with Chinese letters too; a share of its own says which it is.
  if ((seen[JA] ?? 0) * 8 > (seen[ZH] ?? 0)) { seen[JA] = (seen[JA] ?? 0) + (seen[ZH] ?? 0); seen[ZH] = 0; }
  const most = Math.max(...seen);
  if (Math.max(most, latin) < 2) return null;
  return most > latin ? seen.indexOf(most) : LATIN;
}

/** Small words that are frequent in one language and rare in the others. */
const SMALL: Readonly<Record<string, string>> = {
  en: "the and of to is that was with for it this are we you", de: "der die und das ist nicht ein mit den von sich auch wir", fr: "le les des est une et dans pour que qui pas du nous", es: "el los las que una por con para es del como y",
  it: "il che di per una non sono della con gli è anche", pt: "que não uma os com para do da em dos mais é", nl: "de het een van en dat niet is op zijn voor met", sv: "och att det som en på är av för med inte", pl: "i w nie na się że jest do to z", tr: "ve bir bu için ile da de çok ama", id: "yang dan di ini itu dengan untuk tidak dari",
};
/** The language of a note: by its letters, by its small words, else the person's own. */
export function languageOf(sample: string, person: string): string {
  const some = sample.slice(0, 4000), script = scriptIn(some), own = person || "en";
  if (script === null) return own;
  if (script !== LATIN) {
    if (scriptOf(own) === script) return own;
    const first = SCRIPTS[script]?.[1][0] ?? own;
    if (first === "ar") return /[\u0679\u0688\u0691\u06d2]/.test(some) ? "ur" : /[\u067e\u0686\u0698\u06af]/.test(some) ? "fa" : first;
    return first === "ru" && /[\u0456\u0457\u0454\u0491]/i.test(some) ? "uk" : first;
  }
  const words = some.toLowerCase().match(/\p{L}+/gu) ?? [];
  const found = Object.entries(SMALL).map(([lang, small]) => { const set = new Set(small.split(" ")); return { lang, n: words.filter((w) => set.has(w)).length }; }).sort((a, b) => b.n - a.n);
  const mine = found.find((f) => f.lang === primary(own))?.n ?? 0, [first, second] = found;
  if (first && first.n >= 2 && first.n >= (second?.n ?? 0) * 1.3 && first.n > mine) return first.lang;
  return scriptOf(own) === LATIN ? own : "en";
}
/** The language of one sentence where its letters are not those of the note: a line of Tamil in an English note. */
export function otherLanguage(say: string, lang: string): string | null {
  const s = scriptIn(say);
  return s === null || s === scriptOf(lang) || (s === ZH && scriptOf(lang) === JA) ? null : s === LATIN ? "en" : SCRIPTS[s]?.[1][0] ?? null;
}

/** A language's or a country's name in the person's own words ("French"), or its code. */
export function languageName(lang: string, person = ""): string {
  try { return new Intl.DisplayNames([person || "en"], { type: "language" }).of(primary(lang)) ?? lang; } catch { return lang; }
}
function regionName(lang: string, person = ""): string {
  const region = tag(lang).split("-").slice(1).find((p) => /^(?:[a-z]{2}|\d{3})$/.test(p));
  try { return region ? new Intl.DisplayNames([person || "en"], { type: "region" }).of(region.toUpperCase()) ?? "" : ""; } catch { return ""; }
}
/** "Zira" of "Microsoft Zira - English (United States)". */
export const voiceName = (v: Pick<VoiceLike, "name">): string => v.name.replace(/\s+-\s+.*$/, "").replace(/^(?:Microsoft|Google|com\.apple\.\S+\.)\s*/i, "").replace(/\s+(?:Desktop|Mobile)$/i, "").trim() || v.name;

// ---- choosing

/** Voices that come with macOS as jokes or as sounds from the 1980s, listed beside the real ones and often before them. */
const NOVELTY = /^(?:albert|bad news|bahh|bells|boing|bubbles|cellos|deranged|fred|good news|hysterical|jester|junior|kathy|organ|pipe organ|princess|ralph|superstar|trinoids|whisper|wobble|zarvox|eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)\b/i;
const BETTER = /\b(?:enhanced|premium|natural)\b/i;
export const isNovelty = (v: VoiceLike): boolean => NOVELTY.test(v.name);

function score(v: VoiceLike, lang: string, person: string): number {
  const own = primary(v.lang) === primary(lang);
  if (!own && scriptOf(v.lang) !== scriptOf(lang)) return -1;
  let n = own ? 1000 : primary(v.lang) === primary(person) ? 500 : 0;
  if (tag(v.lang) === tag(lang)) n += 100; else if (tag(v.lang) === tag(person)) n += 80;
  if (isNovelty(v)) n -= 300;
  if (BETTER.test(v.name)) n += 20;
  if (v.default) n += 10;
  return n;
}
/** The best voice on this device that can say these letters, or null. */
export function pickVoice<V extends VoiceLike>(voices: readonly V[], lang: string, person: string): V | null {
  let best: V | null = null, most = -1;
  for (const v of voices) { const n = isLocal(v) ? score(v, lang, person) : -1; if (n > most) { best = v; most = n; } }
  return best;
}

export interface VoiceRow<V> { voice: V; name: string; /** Where it is from, and whether it is an online one. */ sub: string; online: boolean }
export interface VoiceGroup<V> { lang: string; name: string; /** The note's language or the person's: in sight at once. */ first: boolean; rows: VoiceRow<V>[] }
/** The voices by language: the note's first, then the person's, then the others by name. In each, those on this device before online ones. */
export function groupVoices<V extends VoiceLike>(voices: readonly V[], lang: string, person: string): VoiceGroup<V>[] {
  const by = new Map<string, V[]>(), seen = new Set<string>();
  for (const v of voices) { if (seen.has(v.voiceURI)) continue; seen.add(v.voiceURI); const p = primary(v.lang); by.set(p, [...(by.get(p) ?? []), v]); }
  const rank = (p: string) => (p === primary(lang) ? 0 : p === primary(person) ? 1 : 2);
  return [...by].map(([p, list]) => ({
    lang: p, name: languageName(p, person), first: rank(p) < 2,
    rows: list.map((v, i) => ({ v, i, n: (isLocal(v) ? 5000 : 0) + score(v, tag(lang).startsWith(p) ? lang : person, person) })).sort((a, b) => b.n - a.n || a.i - b.i)
      .map(({ v }) => ({ voice: v, name: voiceName(v), online: !isLocal(v), sub: [regionName(v.lang, person), isLocal(v) ? "" : "online"].filter(Boolean).join(", ") })),
  })).sort((a, b) => rank(a.lang) - rank(b.lang) || a.name.localeCompare(b.name));
}

const SAMPLES: Readonly<Record<string, string>> = {
  en: "This is how your note will sound.", de: "So klingt deine Notiz.", fr: "Voici comment votre note sera lue.", es: "Así sonará tu nota.", it: "Ecco come suonerà la tua nota.", pt: "É assim que a sua nota vai soar.", nl: "Zo klinkt je notitie.",
  ta: "உங்கள் குறிப்பு இப்படி ஒலிக்கும்.", hi: "आपका नोट ऐसा सुनाई देगा।", ja: "ノートはこのように聞こえます。", zh: "您的笔记听起来是这样的。",
};
/** What "Try" says: never words of the note, as an online voice would send them. */
export const sampleFor = (lang: string): string => SAMPLES[primary(lang)] ?? `${languageName(lang, lang)}. 1, 2, 3.`;

/** What to do on a computer with no voice, in the words its own settings use. */
export function howToAdd(system: string): string {
  if (system === "mac") return "Add one in System Settings, under Accessibility and then Read & Speak (Spoken Content on older versions). Then look again.";
  if (system === "windows") return "Add one in Windows Settings, under Time & language and then Speech. Then open Mini again.";
  if (system === "linux") return "Install speech-dispatcher and a voice for it, such as espeak-ng, and open Mini again.";
  return "Add one in this device’s settings for speech. Then look again.";
}
