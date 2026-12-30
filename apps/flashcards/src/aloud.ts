// Reads a card aloud with the voices of this device. A voice that sends the words to a server is not used. Where the device has none
// for a text, nothing of this shows. A side is read in the language chosen for it in the deck, else in the one its letters tell.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Card, Pair } from "./decks";
import { keepAloud, keepVoices, marks, type Voices } from "./practiceMarks";
import { turnedOver } from "./picks";

export type Side = "front" | "back";
type Voice = Pick<SpeechSynthesisVoice, "lang" | "localService" | "default">;

// ------------------------------------------------------------------ in which language (pure)

/** Writing that one language, or one far more than others, is written in. */
const SCRIPTS: readonly [RegExp, string][] = [
  [/[\p{Script=Hiragana}\p{Script=Katakana}]/u, "ja"], [/\p{Script=Hangul}/u, "ko"], [/\p{Script=Han}/u, "zh"], [/\p{Script=Devanagari}/u, "hi"], [/\p{Script=Tamil}/u, "ta"], [/\p{Script=Telugu}/u, "te"], [/\p{Script=Kannada}/u, "kn"], [/\p{Script=Malayalam}/u, "ml"], [/\p{Script=Bengali}/u, "bn"], [/\p{Script=Gujarati}/u, "gu"], [/\p{Script=Gurmukhi}/u, "pa"], [/\p{Script=Arabic}/u, "ar"], [/\p{Script=Hebrew}/u, "he"],
  [/[іїєґ]/iu, "uk"], [/\p{Script=Cyrillic}/u, "ru"], [/\p{Script=Greek}/u, "el"], [/\p{Script=Thai}/u, "th"], [/\p{Script=Armenian}/u, "hy"], [/\p{Script=Georgian}/u, "ka"],
];
/** Latin letters that only one of the larger languages has. */
const LETTERS: readonly [RegExp, string][] = [[/[ñ¿¡]/iu, "es"], [/ß/u, "de"], [/[ãõ]/iu, "pt"], [/[őű]/iu, "hu"], [/[łżźśćń]/iu, "pl"], [/[řěů]/iu, "cs"], [/[șț]/iu, "ro"], [/[ğış]/u, "tr"], [/[ơưđạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/iu, "vi"], [/œ|[çê].*[èàù]|[èàù].*[çê]/iu, "fr"]];

/** What the letters of a text say of its language: `sure` when nobody could read it as another. */
export function languageOf(text: string): { lang: string; sure: boolean } | null {
  const plain = text.normalize("NFC"), script = SCRIPTS.find(([r]) => r.test(plain)), letter = script ? undefined : LETTERS.find(([r]) => r.test(plain));
  return script ? { lang: script[1], sure: true } : letter ? { lang: letter[1], sure: false } : null;
}
const base = (lang: string) => lang.toLowerCase().split(/[-_]/)[0] ?? "";

/** The voice for a text, or null when this device has none that could read it. `chosen`: the language the person gave this side. */
export function voiceFor<V extends Voice>(voices: readonly V[], text: string, own: string, chosen?: string): V | null {
  if (!/[\p{L}\p{N}]/u.test(text)) return null;
  const here = voices.filter((v) => v.localService), told = languageOf(text);
  const of = (lang: string): V | undefined => { const at = here.filter((v) => base(v.lang) === base(lang)); return at.find((v) => v.lang.replace("_", "-").toLowerCase() === lang.toLowerCase()) ?? at.find((v) => v.default) ?? at[0]; };
  // Writing of another kind is not read in the language chosen: a Spanish voice has no words for Chinese ones.
  if (chosen && (!told?.sure || base(chosen) === told.lang || isLike(chosen, told.lang))) return of(chosen) ?? null;
  if (told) { const v = of(told.lang); if (v || told.sure) return v ?? null; }
  return of(own) ?? of("en") ?? null;
}
/** Languages that share their letters: Marathi is written as Hindi is, Bulgarian as Russian, Cantonese as Chinese. */
const LIKE: readonly string[][] = [["hi", "mr", "ne", "sa"], ["ru", "bg", "sr", "mk", "uk", "be", "kk", "mn"], ["ar", "fa", "ur"], ["zh", "yue", "ja"], ["bn", "as"]];
const isLike = (a: string, b: string) => LIKE.some((l) => l.includes(base(a)) && l.includes(base(b)));

/** The languages this device has a voice for, by name. */
export function languagesOf(voices: readonly Voice[], locale: string): { value: string; label: string }[] {
  let names: Intl.DisplayNames | null = null;
  try { names = new Intl.DisplayNames([locale], { type: "language" }); } catch { /* their short names then */ }
  const all = [...new Set(voices.filter((v) => v.localService).map((v) => base(v.lang)).filter(Boolean))].map((value) => ({ value, label: names?.of(value) ?? value }));
  return all.sort((a, b) => a.label.localeCompare(b.label));
}

/** A card's words for the ear: a gap is a pause, or the hint in it. */
export const forEar = (text: string): string => text.replace(/\[\.\.\.\]/g, " , ").replace(/\[([^\][\n]*)\]/g, "$1");
/** A sentence at a time: some engines stop in the middle of a long text. */
export const sentences = (text: string): string[] => text.split(/\n+|(?<=[.!?।])\s+|(?<=。)/u).map((s) => s.trim()).filter((s) => /[\p{L}\p{N}]/u.test(s));

// ------------------------------------------------------------------ saying it

const engine = (): SpeechSynthesis | null => (typeof window !== "undefined" && window.speechSynthesis && typeof SpeechSynthesisUtterance === "function" ? window.speechSynthesis : null);
/** Held while they are said: an engine forgets one that nobody holds. */
let saying: SpeechSynthesisUtterance[] = [];
export function hush(): void { if (saying.length) { saying = []; try { engine()?.cancel(); } catch { /* it was done */ } } }
function say(text: string, voice: SpeechSynthesisVoice): void {
  const s = engine();
  if (!s) return;
  hush();
  for (const part of sentences(forEar(text))) {
    const u = new SpeechSynthesisUtterance(part);
    u.voice = voice; u.lang = voice.lang; u.rate = 0.95;
    u.onend = u.onerror = () => { saying = saying.filter((x) => x !== u); };
    saying.push(u);
    s.speak(u);
  }
}

/** The voices of this device. Some engines have them only a moment after they were first asked. */
function useVoices(): readonly SpeechSynthesisVoice[] {
  const [voices, setVoices] = useState<readonly SpeechSynthesisVoice[]>(() => engine()?.getVoices() ?? []);
  useEffect(() => {
    const s = engine(), read = () => setVoices(s?.getVoices() ?? []);
    if (!s) return;
    read();
    s.addEventListener?.("voiceschanged", read);
    return () => s.removeEventListener?.("voiceschanged", read);
  }, []);
  return voices;
}

export interface Aloud {
  /** This device can read something of this. */ any: boolean; can: (side: Side) => boolean; say: (side: Side) => void;
  /** Each side is read as it comes. */ auto: boolean; setAuto: (on: boolean) => void;
  voices: Voices; setVoices: (v: Voices) => void; languages: { value: string; label: string }[];
}
/** Reading aloud in a review. `at`: the card on screen, and `shown` once its back is; `cards`: those of its deck, once they were read. */
export function useAloud(deck: string | undefined, card: Card | undefined, at: string, shown: boolean, cards: readonly Card[] | undefined, readCards: (deck: string) => Promise<void>): Aloud {
  const list = useVoices(), [auto, setAuto] = useState(false), [of, setOf] = useState<{ deck: string; voices: Voices } | null>(null), said = useRef("");
  const voices = of && of.deck === deck ? of.voices : undefined, own = typeof navigator === "undefined" ? "en" : navigator.language || "en";
  useEffect(() => {
    if (!deck) return;
    let live = true;
    void marks().then((m) => { if (live) { setAuto(!!m.aloud); setOf({ deck, voices: m.decks[deck]?.voices ?? {} }); } });
    return () => { live = false; };
  }, [deck]);
  // A card that was added both ways has the deck's back on its front. Which ones are can only be told from all the cards.
  const differ = !!voices && voices.front !== voices.back;
  useEffect(() => { if (deck && differ && !cards) void readCards(deck).catch(() => { /* read as it stands */ }); }, [deck, differ, !cards]);
  const turned = useMemo(() => !!card && !!cards && differ && turnedOver(card, cards), [card?.id, cards, differ]);
  const voice = (side: Side) => (card ? voiceFor(list, (card as Pair)[side], own, voices?.[turned ? (side === "front" ? "back" : "front") : side]) : null);
  const read = (side: Side) => { const v = voice(side); if (v && card) say(card[side], v); };
  useEffect(() => hush, [at]);
  // Once for each side, and only when it is known in which language.
  useEffect(() => {
    const now = `${at}/${shown}`;
    if (!auto || !card || !voices || (differ && !cards) || said.current === now || !list.length) return;
    said.current = now;
    read(shown ? "back" : "front");
  }, [auto, at, shown, voices, cards, list]);
  return {
    any: list.some((v) => v.localService), can: (side) => !!voice(side), say: read, voices: voices ?? {}, languages: languagesOf(list, own),
    auto, setAuto: (on) => { if (!on) hush(); said.current = `${at}/${shown}`; setAuto(on); void keepAloud(on); },
    setVoices: (v) => { if (deck) { setOf({ deck, voices: v }); void keepVoices(deck, v); } },
  };
}
