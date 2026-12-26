// Reads the step in front aloud, with what goes in at it, so that nobody has to look up from the pan. It uses the voices of this
// device; one that sends the words to a server is not used. The words are made here for the ear: "250 g" is "250 grams".
import { useEffect, useRef, useState } from "preact/hooks";
import { here, keep, kept, OPEN } from "./unfinished";

// ------------------------------------------------------------------ what is said (pure)

const UNITS: Record<string, [one: string, many: string]> = { g: ["gram", "grams"], kg: ["kilo", "kilos"], ml: ["millilitre", "millilitres"], cl: ["centilitre", "centilitres"], dl: ["decilitre", "decilitres"], l: ["litre", "litres"], tsp: ["teaspoon", "teaspoons"], tbsp: ["tablespoon", "tablespoons"], oz: ["ounce", "ounces"], lb: ["pound", "pounds"], "fl oz": ["fluid ounce", "fluid ounces"], min: ["minute", "minutes"], mins: ["minutes", "minutes"], hr: ["hour", "hours"], hrs: ["hours", "hours"], cm: ["centimetre", "centimetres"] };
const PARTS: Record<string, string> = { "½": "half", "⅓": "a third", "⅔": "two thirds", "¼": "a quarter", "¾": "three quarters", "⅛": "an eighth", "⅜": "three eighths", "⅝": "five eighths", "⅞": "seven eighths" };
const WRITTEN: Record<string, string> = { "1/2": "½", "1/3": "⅓", "2/3": "⅔", "1/4": "¼", "3/4": "¾", "1/8": "⅛", "3/8": "⅜", "5/8": "⅝", "7/8": "⅞" };
const AFTER = Object.keys(UNITS).sort((a, b) => b.length - a.length).join("|"), GLYPHS = Object.keys(PARTS).join("");

/** Words as they are said: units whole, "2–3" as "2 to 3", and "1½" as "1 and a half". */
export function forEar(text: string): string {
  return text
    .replace(/(^|[^\d/])(\d+[ -])?(\d)\s?[/⁄]\s?(\d)(?![\d/])/g, (all, before: string, whole: string | undefined, a: string, b: string) => { const g = WRITTEN[`${a}/${b}`]; return g ? `${before}${whole ? whole.slice(0, -1) : ""}${g}` : all; })
    .replace(new RegExp(`(?<=[\\d${GLYPHS}])\\s*[-–—]\\s*(?=[\\d${GLYPHS}])`, "g"), " to ")
    .replace(new RegExp(`([\\d${GLYPHS}])\\s*(${AFTER})\\b\\.?(?!\\p{L})`, "gu"), (_all, n: string, unit: string, at: number, all: string) => {
      const names = UNITS[unit], single = /(?:^|[^\d.,])1$/.test(all.slice(0, at + 1)) || (n !== "1" && !/\d/.test(n) && !/\d\s?$/.test(all.slice(0, at)));
      return `${n} ${names?.[single ? 0 : 1] ?? unit}`;
    })
    .replace(new RegExp(`(\\d)\\s?([${GLYPHS}])`, "g"), (_all, n: string, part: string) => `${n} and ${part === "½" ? "a half" : PARTS[part] ?? part}`)
    .replace(/½ (?=(\p{L}))/gu, (_all, next: string) => (/[aeiou]/i.test(next) ? "half an " : "half a ")).replace(/([⅔¾]) (?=\p{L})/gu, "$1 of a ")
    .replace(new RegExp(`[${GLYPHS}]`, "g"), (part) => PARTS[part] ?? part)
    .replace(/°\s*C\b/g, " degrees").replace(/°\s*F\b/g, " degrees Fahrenheit").replace(/°/g, " degrees").replace(/\s+/g, " ").trim();
}
/** A step with its number, and what goes in at it. `needs`: like "250 g red lentils". */
export const stepAloud = (n: number, of: number, step: string, needs: readonly string[]): string =>
  [of > 1 ? `Step ${n}.` : "", /[.!?]$/.test(step.trim()) ? step : `${step}.`, needs.length ? `You need ${needs.join(", ")}.` : ""].filter(Boolean).map(forEar).join(" ");

/** A sentence at a time: some engines stop in the middle of a long text. "1.2 litres" stays whole. */
export const sentences = (text: string): string[] => text.split(/(?<=[.!?।])\s+|(?<=。)/u).filter((s) => /[\p{L}\p{N}]/u.test(s));

/** The language a text is in, where its letters say so. Latin letters do not: then the person's own is taken. */
const SCRIPTS: readonly [RegExp, string][] = [[/\p{Script=Devanagari}/u, "hi"], [/\p{Script=Tamil}/u, "ta"], [/\p{Script=Telugu}/u, "te"], [/\p{Script=Kannada}/u, "kn"], [/\p{Script=Malayalam}/u, "ml"], [/\p{Script=Bengali}/u, "bn"], [/\p{Script=Gujarati}/u, "gu"], [/\p{Script=Gurmukhi}/u, "pa"], [/\p{Script=Arabic}/u, "ar"], [/\p{Script=Hebrew}/u, "he"], [/[\p{Script=Hiragana}\p{Script=Katakana}]/u, "ja"], [/\p{Script=Hangul}/u, "ko"], [/\p{Script=Han}/u, "zh"], [/\p{Script=Cyrillic}/u, "ru"], [/\p{Script=Greek}/u, "el"], [/\p{Script=Thai}/u, "th"]];
export function pickVoice<V extends Pick<SpeechSynthesisVoice, "lang" | "localService" | "default">>(voices: readonly V[], text: string, own: string): V | null {
  const script = SCRIPTS.find(([r]) => r.test(text))?.[1], wanted = script ?? own, base = wanted.slice(0, 2).toLowerCase();
  const at = voices.filter((v) => v.localService && v.lang.slice(0, 2).toLowerCase() === base);
  // The app's own words are English: where the person's language has no voice, an English one still reads a dish in Latin letters.
  return at.find((v) => v.lang.replace("_", "-").toLowerCase() === wanted.toLowerCase()) ?? at.find((v) => v.default) ?? at[0] ?? (script ? null : voices.find((v) => v.localService && /^en/i.test(v.lang)) ?? null);
}

// ------------------------------------------------------------------ saying it

const engine = (): SpeechSynthesis | null => (typeof window !== "undefined" && window.speechSynthesis && typeof SpeechSynthesisUtterance === "function" ? window.speechSynthesis : null);
/** Held while they are said: an engine forgets one that nobody holds. */
let saying: SpeechSynthesisUtterance[] = [];
/** The voices; some engines have them only a moment after they were first asked. */
async function voicesOf(s: SpeechSynthesis): Promise<SpeechSynthesisVoice[]> {
  const now = s.getVoices();
  if (now.length) return now;
  return new Promise((done) => {
    const end = (): void => { clearTimeout(timer); s.removeEventListener?.("voiceschanged", end); done(s.getVoices()); }, timer = setTimeout(end, 1500);
    s.addEventListener?.("voiceschanged", end);
  });
}
let turn = 0;
export function hush(): void { turn++; if (saying.length) { saying = []; try { engine()?.cancel(); } catch { /* it was done */ } } }
/** Says it in place of what is being said, or with `after` behind it. False when this device has no voice for it. */
export async function say(text: string, after = false): Promise<boolean> {
  const s = engine();
  if (!s) return false;
  if (!after) hush();
  const mine = turn, voice = pickVoice(await voicesOf(s), text, navigator.language || "en");
  if (mine !== turn) return true;
  if (!voice) return false;
  for (const part of sentences(text)) {
    const u = new SpeechSynthesisUtterance(part);
    u.voice = voice; u.lang = voice.lang; u.rate = 0.95;
    u.onend = u.onerror = () => { saying = saying.filter((x) => x !== u); };
    saying.push(u);
    s.speak(u);
  }
  return true;
}

const KEY = `${OPEN}aloud`;
/** Reading aloud, on or off, as it was the last time. `text`: what is in front now; another one is read as it comes. */
export function useAloud(text: string): { can: boolean; on: boolean; problem: string; toggle: () => void; again: () => void } {
  const [on, setOn] = useState(false), [problem, setProblem] = useState(""), last = useRef("");
  const read = (words: string): void => { last.current = words; void say(words).then((yes) => { if (!yes) { last.current = ""; setProblem("This device has no voice for this. You can add one in the device's own settings."); setOn(false); } }); };
  useEffect(() => { let live = true; engine()?.getVoices(); void kept(KEY, here()).then((v) => { if (live && (v as { on?: unknown } | null)?.on === true) setOn(true); }); return () => { live = false; hush(); }; }, []);
  useEffect(() => {
    if (!on) return;
    // No step in front, as with all of them on screen: it goes quiet, and reads again once one is.
    if (!text) { hush(); last.current = ""; } else if (last.current !== text) read(text);
  }, [on, text]);
  const toggle = (): void => {
    setProblem("");
    if (on) { hush(); last.current = ""; }
    setOn(!on);
    void keep(KEY, on ? null : { on: true }, here());
  };
  return { can: !!engine(), on, problem, toggle, again: () => read(text) };
}
