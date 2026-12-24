// Words made ready for a voice: what is said of a paragraph, in pieces an engine does not cut off, and in which language. Pure.

/** Engines stop in the middle of a long text; a sentence or two at a time is safe. */
const PIECE = 220;

/** The paragraph as it is said. An address is not read out letter by letter. */
export const spoken = (text: string): string => text.replace(/\bhttps?:\/\/\S+/gi, "link").replace(/[\ufffc\u00ad\u200b\u2060\ufeff]/g, "").replace(/\s+/g, " ").trim();

/** Sentences put together up to PIECE letters. A sentence longer than that is cut at a comma or a space, else where it is. */
export function pieces(text: string): string[] {
  const out: string[] = [];
  let now = "";
  const put = (s: string) => { if (now && now.length + s.length > PIECE) { out.push(now.trim()); now = ""; } now += s; };
  for (const sentence of text.match(/[^.!?…。！？।]+(?:[.!?…。！？।]+["'”’»)\]」』]*\s*|$)|[.!?…。！？।]+\s*/gu) ?? []) {
    let rest = sentence;
    while (rest.length > PIECE) {
      const part = rest.slice(0, PIECE), at = Math.max(part.lastIndexOf(", "), part.lastIndexOf("; "), part.lastIndexOf("、"), part.lastIndexOf("，")), space = part.lastIndexOf(" ");
      const cut = at > PIECE * 0.4 ? at + 1 : space > 0 ? space + 1 : /[\ud800-\udbff]$/.test(part) ? PIECE - 1 : PIECE;
      put(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    put(rest);
  }
  if (now.trim()) out.push(now.trim());
  return out.filter((p) => /[\p{L}\p{N}]/u.test(p));
}

const SCRIPTS: [RegExp, string][] = [
  [/[\p{Script=Hiragana}\p{Script=Katakana}]/gu, "ja"], [/\p{Script=Hangul}/gu, "ko"], [/\p{Script=Han}/gu, "zh"], [/\p{Script=Tamil}/gu, "ta"], [/\p{Script=Devanagari}/gu, "hi"], [/\p{Script=Telugu}/gu, "te"],
  [/\p{Script=Kannada}/gu, "kn"], [/\p{Script=Malayalam}/gu, "ml"], [/\p{Script=Bengali}/gu, "bn"], [/\p{Script=Gujarati}/gu, "gu"], [/\p{Script=Gurmukhi}/gu, "pa"], [/\p{Script=Arabic}/gu, "ar"], [/\p{Script=Hebrew}/gu, "he"],
  [/\p{Script=Cyrillic}/gu, "ru"], [/\p{Script=Greek}/gu, "el"], [/\p{Script=Thai}/gu, "th"],
];
/** Small words that are frequent in one language and rare in the others. */
const SMALL: Record<string, string> = {
  en: "the and of to is that was with for it this are", de: "der die und das ist nicht ein mit den von sich auch", fr: "le les des est une et dans pour que qui pas du", es: "el los las que una por con para es del como y",
  it: "il che di per una non sono della con gli è anche", pt: "que não uma os com para do da em dos mais é", nl: "de het een van en dat niet is op zijn voor met",
};

/** Languages that share a script are told apart by the letters only they have. */
const ownLetters = (s: string, lang: string): string => lang === "ar" ? (/[\u0679\u0688\u0691\u06d2]/.test(s) ? "ur" : /[\u067e\u0686\u0698\u06af]/.test(s) ? "fa" : "ar") : lang === "ru" && /[\u0456\u0457\u0454\u0491]/i.test(s) ? "uk" : lang;

/** The language of a text: by its letters, or by its small words. Undefined when neither says; then the device's own voice reads it. */
export function languageOf(text: string): string | undefined {
  const some = text.slice(0, 4000), letters = some.match(/\p{L}/gu)?.length ?? 0;
  if (!letters) return undefined;
  const count = (r: RegExp) => some.match(r)?.length ?? 0;
  // Japanese is written with Chinese letters too, and a little of its own is enough to know it.
  if (count(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu) > letters * 0.1) return "ja";
  for (const [r, lang] of SCRIPTS) if (count(r) > letters * 0.5) return ownLetters(some, lang);
  const words = some.toLowerCase().match(/\p{L}+/gu) ?? [];
  const found = Object.entries(SMALL).map(([lang, small]) => { const set = new Set(small.split(" ")); return { lang, n: words.filter((w) => set.has(w)).length }; }).sort((a, b) => b.n - a.n);
  const [first, second] = found;
  return first && second && first.n >= 5 && first.n >= second.n * 1.5 ? first.lang : undefined;
}

export interface VoiceLike { name: string; lang: string; default: boolean; localService: boolean }
const tongue = (lang: string) => lang.toLowerCase().split(/[-_]/)[0] ?? "";
/**
 * A voice that speaks on this device: one that sends the words to a server is never taken. With a language, only a voice of that
 * language will do. Without one it is a voice in the person's own language, else the device's own.
 */
export function voiceFor<V extends VoiceLike>(voices: readonly V[], lang: string | undefined, mine: string): V | null {
  const here = voices.filter((v) => v.localService), same = here.filter((v) => tongue(v.lang) === (lang ?? tongue(mine)));
  // Some engines call one voice of every language the default one, so it only settles which of a language to take.
  return same.find((v) => v.default) ?? same.find((v) => v.lang.replace("_", "-").toLowerCase() === mine.toLowerCase()) ?? same[0] ?? (lang ? null : here.find((v) => v.default) ?? here[0] ?? null);
}
