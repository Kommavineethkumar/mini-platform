// The words of the private facts check (private-facts.ts) in the languages other than English that Mini reads: one matcher made of
// the lists in private-lists/*.ts. A word it lacks means a private matter goes unseen or one question too many, never a yes.
import { private_ as de } from "./private-lists/de";
import { private_ as es } from "./private-lists/es";
import { private_ as fr } from "./private-lists/fr";
import { private_ as hi } from "./private-lists/hi";
import { private_ as it } from "./private-lists/it";
import { private_ as ja } from "./private-lists/ja";
import { private_ as pt } from "./private-lists/pt";
import { private_ as ta } from "./private-lists/ta";
import { private_ as zh } from "./private-lists/zh";
import { foldLatin, type PrivateWords } from "./languages/shared";

export type Topic = keyof PrivateWords["matters"];
export type AppKey = keyof PrivateWords["apps"];
export type PlaceKey = keyof PrivateWords["places"];

const ALL: readonly (readonly [string, PrivateWords])[] = [["de", de], ["es", es], ["fr", fr], ["it", it], ["pt", pt], ["hi", hi], ["ta", ta], ["ja", ja], ["zh", zh]];
/** The codes of those languages, for what the runtime itself knows of them (the names of the months). */
export const PRIVATE_CODES: readonly string[] = ALL.map(([code]) => code);

const E = "\\p{L}\\p{M}\\p{N}";
const whole = (p: string, joined?: true) => (joined ? `(?:${p})` : `(?<![${E}])(?:${p})(?![${E}])`);
const one = (p: string, w: PrivateWords, flags = "u") => new RegExp(whole(p, w.joined), flags);
/** One pattern over all languages. */
const any = (pick: (w: PrivateWords) => string | undefined) => {
  const spaced = ALL.filter(([, w]) => !w.joined).map(([, w]) => pick(w)).filter(Boolean).join("|"), joined = ALL.filter(([, w]) => w.joined).map(([, w]) => pick(w)).filter(Boolean).join("|");
  return new RegExp([spaced && whole(spaced), joined && `(?:${joined})`].filter(Boolean).join("|"), "gu");
};
const lazy = <T>(make: () => T) => { let v: T | undefined; return () => (v ??= make()); };

/** How a text is looked at here: lower case, no accents. Same length as `s.normalize("NFC")` for the letters these languages use. */
export const plainText = (s: string): string => foldLatin(s).toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/\u093c/g, "");

const TOPICS: readonly Topic[] = ["health", "pay", "law", "job", "home"];
const matters = Object.fromEntries(TOPICS.map((t) => [t, lazy(() => any((w) => w.matters[t]))])) as Record<Topic, () => RegExp>;
const looseWords = lazy(() => any((w) => w.loose)), secrets = lazy(() => any((w) => w.secret)), searches = lazy(() => any((w) => w.search));
const found = (re: RegExp, s: string) => { re.lastIndex = 0; return re.test(s); };

/** Where a text (already `plainText`) names a private matter of this topic. */
export const mattersIn = (topic: Topic, text: string): { at: number; word: string; loose: boolean }[] =>
  [...text.matchAll(matters[topic]())].slice(0, 20).map((m) => ({ at: m.index, word: m[0], loose: found(looseWords(), m[0]) }));
export const hasMatter = (topic: Topic, text: string): boolean => found(matters[topic](), text);
export const isSearchLabel = (text: string): boolean => found(searches(), text);
/** What follows "Passwort:" and the like. */
export const secretsIn = (text: string): string[] => [...text.matchAll(new RegExp(`(?:${secrets().source})\\s*(?:\\p{L}{1,5}\\s+)?[:=：]?\\s*([^\\s,.;、。]{4,40})`, "gu"))].map((m) => m[m.length - 1]).filter((x) => /\d/.test(x) || /[^\p{L}\p{M}]/u.test(x));

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]/u;
export const PLAIN_WORDS = lazy(() => new Set(ALL.flatMap(([, w]) => w.plain.split(/\s+/))));
const plainJoined = lazy(() => new RegExp(ALL.flatMap(([, w]) => w.plain.split(/\s+/)).filter((x) => CJK.test(x)).sort((a, b) => b.length - a.length).map((x) => [...x].join(" ?")).join("|") || "$^", "gu"));
/** The telling part of a text without spaces between its words (its letters stand apart, " 歯 医 者 "), as pairs of letters. */
export function tellingPairs(words: string): string[] {
  const left = words.replace(plainJoined(), "\n"), out: string[] = [];
  for (const run of left.match(/(?:[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー] ?){2,}/gu) ?? []) { const l = run.trim().split(" "); for (let i = 0; i + 2 <= l.length; i += 2) out.push(`${l[i]} ${l[i + 1]}`); }
  return out;
}
export const isJoined = (s: string): boolean => CJK.test(s);
/** Letters of a script without spaces between words, each as a word of its own. */
export const apart = (s: string): string => s.replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]/gu, " $& ");

const KEPT = /(?<!\p{L})(?:privat|prive|privad|particular|secret|segret|geheim|vertraulich|confidenc|confidentiel|riservat|riserbo|en paz|in ruhe|in pace|em paz|tranquil)|निजी|गोपनीय|प्राइवेट|गुप्त|தனிப்பட்ட|ரகசிய|秘密|非公開|内緒|プライベート|内密|保密|私人|隐私|隱私|不公开|不公開/u;
const asks = ALL.map(([, w]) => lazy(() => ({
  joined: w.joined, passOn: one(w.passOn, w), refused: one(w.refused, w), lookedUp: one(w.lookedUp, w, "gu"), mine: one(w.mine, w),
  facts: { contact: one(w.facts.contact, w), money: one(w.facts.money, w), code: one(w.facts.code, w) } as Partial<Record<string, RegExp>>,
  apps: Object.fromEntries(Object.entries(w.apps).map(([k, p]) => [k, one(p, w)])) as Record<AppKey, RegExp>,
  places: { board: one(w.places.board, w), message: one(w.places.message, w), form: one(w.places.form, w) } as Record<PlaceKey, RegExp>,
})));
/** Whether the person's message plainly asks, in one of these languages, for this kind of thing to go to such a place. */
export function askedToPassOn(message: string, o: { place: PlaceKey; kind: string; app?: AppKey; /** The app's things may be asked for as a whole. */ whole: boolean; item?: string }): boolean {
  const msg = plainText(message);
  // "Write to the team, my calendar is private": then none of it was asked for.
  if (KEPT.test(msg)) return false;
  return asks.some((get) => {
    const w = get();
    if (!w.places[o.place].test(msg)) return false;
    return msg.split(/[.;!?\n。！？；]+/).some((clause) => {
      const said = clause.replace(w.lookedUp, " ");
      if (!w.passOn.test(said) || w.refused.test(said)) return false;
      if (w.facts[o.kind]?.test(said)) return true;
      if (o.whole && o.app && (w.joined || w.mine.test(said)) && w.apps[o.app].test(said)) return true;
      return !!o.item && o.item.length > 3 && said.includes(o.item);
    });
  });
}
