// What the word lists of the other languages share.
export interface RuleLanguage { code: string; name: string }
/** How rules are said in one language, as steps toward plain English. */
export interface RuleTable extends RuleLanguage {
  /** Words that say "never" or "ask me" in it: without one the text is not tried in this language. */
  sign: RegExp;
  /** In order. The first of a pair is a pattern for whole words (`joined` languages: anywhere), the second what it becomes. */
  words: readonly (readonly [string, string])[];
  /** Written without spaces between words, or with endings on them. */
  joined?: true;
  /** "No envíes nada a nadie": more than one "not" is still one. */
  manyNots?: true;
}

export const CLOCK = "(\\d{1,2})(?:\\s?[:.hH]\\s?(\\d{2}))?:?";
const DAYS_EN = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
export const days = (list: string[]): [string, string][] => list.map((d, i) => [d, DAYS_EN[i]]);
/** Verb forms: the stem with any of these endings. */
export const v = (stems: string, endings: string) => `(?:${stems})(?:${endings})`;
export const AR = "ar|arme|arle|o|as|a|es|e|en|emos|ando|ado|ada|ada?s";
export const ER = "er|erme|o|es|e|a|as|an|amos|iendo|ido";

/** Latin letters without their accents, one for one, so that places stay the same; other scripts keep their marks. */
export const foldLatin = (s: string): string => (/[^\0-\x7f]/.test(s) ? [...s.normalize("NFC")].map((c) => { const d = c.normalize("NFD"); return d.length > 1 && /^\p{Script=Latin}/u.test(d) ? d[0] : c; }).join("") : s);

/**
 * What the private facts check (private-facts.ts) needs to know of a language. Every value is a pattern in lower case and
 * without accents ("zahnarzt\\\\p{L}*"), found at the start of a word (`joined`: anywhere) and up to the end of one.
 */
export interface PrivateWords {
  /** Written without spaces between words, or with endings on them. */
  joined?: true;
  /** Matters people keep to themselves. Only words that can hardly mean anything else, here or in another of the languages. */
  matters: Record<"health" | "pay" | "law" | "job" | "home", string>;
  /** Those of `matters` that a note or a file says as often about a program or a customer. */
  loose?: string;
  /** "Password", "door code": what stands before a secret. */
  secret: string;
  /** Words that say little by themselves in a title, with spaces between: "meeting", "weekly", "lunch", the days and months. */
  plain: string;
  /** Asks for something to be passed on: "send", "put", "tell". */
  passOn: string;
  /** "Without", "don't", "except". */
  refused: string;
  /** Only says where to look, and is left out: "from my calendar", "check my notes and". */
  lookedUp: string;
  /** "My", "the", "all": in front of what is asked for. Not needed in a `joined` language. */
  mine: string;
  /** What a person calls such a fact. */
  facts: { contact: string; money: string; code: string };
  /** What a person calls what an app holds, by the app's key. */
  apps: Record<"schedule" | "spending" | "bills" | "sharedcosts" | "people" | "keepintouch" | "habits" | "belongings" | "trips" | "memory" | "chats" | "notes" | "files" | "tasks", string>;
  /** Where something goes: the team's board, a message to somebody, a form on a site. */
  places: { board: string; message: string; form: string };
  /** The label of a search box. */
  search: string;
}
