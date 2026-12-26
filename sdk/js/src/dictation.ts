// What becomes of words somebody dictated, before they land anywhere: names and terms spelled their way, a spoken phrase swapped for
// the text saved for it, and the writing style of the place they go to. One engine for every place in Mini that takes dictation.
//
// It runs on this device, asks no model and is the same every time. Pure: no storage, no DOM, no clock of its own. What it may never do:
// - change a word inside a link, an address, a path or code;
// - go over a word twice: what a fix or a saved text wrote is not looked at again, so nothing expands without end;
// - lose what was heard: every result has the exact words (`heard`) and says what was changed (`changes`), so it can be shown and undone.

/** What is heard, and what to write instead. */
export interface WordFix { /** What is heard. */ from: string; /** What to write instead. */ to: string }
/** A phrase to say, and the text it stands for. `{date}` and friends in it are filled in when it is said. */
export interface Snippet { say: string; text: string }

/** `said`: only names, terms and saved texts. The others also leave out "um", and know "new line", "new paragraph" and "bullet point". */
export type StyleId = "said" | "tidy" | "short" | "formal" | "casual";
export const STYLE_IDS: readonly StyleId[] = ["said", "tidy", "short", "formal", "casual"];
export const isStyle = (v: unknown): v is StyleId => typeof v === "string" && (STYLE_IDS as readonly string[]).includes(v);

/** The places dictated words go to, each with a style of its own. */
export type Place = "agent" | "notes" | "board" | "messages";
export const PLACES: readonly Place[] = ["agent", "notes", "board", "messages"];
export type Styles = Record<Place, StyleId>;
/** The Agent reads everything as it was said, and nothing changes there until the person asks for it. */
export const DEFAULT_STYLES: Styles = { agent: "said", notes: "tidy", board: "short", messages: "tidy" };

export interface Lexicon {
  fixes: readonly WordFix[];
  /** Names and terms that are only to be spelled this way. */
  terms: readonly string[];
  snippets: readonly Snippet[];
  /** Fixes a team shares. They come after the person's own, and never change the whole of what was said. */
  team?: readonly WordFix[];
}
export const NO_WORDS: Lexicon = { fixes: [], terms: [], snippets: [] };

/** `word`: a name or a term. `snippet`: a saved text. `style`: how it is written (fillers, marks, capitals, line breaks). */
export interface Change { kind: "word" | "snippet" | "style"; from: string; to: string }
export interface Dictated { text: string; heard: string; changes: Change[] }

export interface DictateOptions {
  style?: StyleId;
  /** The language it was said in ("en-IN"), or "" when that is not known. */
  lang?: string;
  /** For `{date}` and `{time}`. */
  now?: Date;
  /** How dates are written; the device's own way when left out. */
  locale?: string;
}

// ------------------------------------------------------------------ words

const LETTER = /[\p{L}\p{N}\p{M}]/u;
/** Written without spaces between words, so a name has no edge to look for. */
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
const key = (s: string): string => s.toLowerCase();
const sameKey = (s: string): string => key(s).replace(/\s+/g, " ").trim();
const charBefore = (s: string, at: number): string => { const c = s.charAt(at - 1); return c >= "\udc00" && c <= "\udfff" ? s.slice(at - 2, at) : c; };
const charAfter = (s: string, at: number): string => { const c = s.codePointAt(at); return c === undefined ? "" : String.fromCodePoint(c); };
/** A match that starts and ends where a word does. A combining mark after it belongs to the word, so that is not its end. */
const whole = (s: string, at: number, m: string): boolean => NO_SPACES.test(m) || (!LETTER.test(charBefore(s, at)) && !LETTER.test(charAfter(s, at + m.length)));

/** Links, mail addresses, paths, file names, #tags and @names, and code between backticks: nothing in them is a spoken word. */
const LEAVE = /`[^`\n]+`|\b[a-z][a-z0-9+.-]*:\/\/[^\s<>"“”]+|\bwww\.[^\s<>"“”]+|[^\s@<>()"“”,;:]+@[^\s@<>()"“”,;:]+\.[^\s@<>()"“”,;:]+|(?<![^\s(])(?:~|\.{1,2})?\/[^\s/]+(?:\/[^\s/]+)+|\b[a-z]:\\[^\s]+|(?<![^\s(])[@#][\p{L}\p{N}_-]+|\b[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*\.(?:com|org|net|io|dev|app|ai|in|uk|de|fr|js|ts|tsx|jsx|json|md|py|rs|go|css|html|txt|pdf|csv|png|jpg|sh|yml|yaml|toml)(?:\/[^\s<>"“”]*)?(?![\p{L}\p{N}])|\b[\p{L}\p{N}]+(?:_[\p{L}\p{N}]+)+\b/giu;

/** A stretch of the text. Only `open` ones may still change. */
interface Piece { text: string; is: "open" | "word" | "snippet" | "kept"; /** What was heard there, when it was changed. */ was?: string }
const open = (text: string): Piece => ({ text, is: "open" });
const joined = (list: readonly Piece[]): string => list.map((p) => p.text).join("");

interface Found { at: number; len: number; text: string; is: Piece["is"] }
/** The open pieces with what `find` finds in each taken out. Its finds are in order and do not overlap. A word's neighbours are looked at across pieces. */
function cut(list: readonly Piece[], find: (text: string, before: string, after: string) => Found[]): Piece[] {
  return list.flatMap((p, i) => {
    if (p.is !== "open" || !p.text) return [p];
    const out: Piece[] = [];
    let done = 0;
    for (const f of find(p.text, list[i - 1]?.text ?? "", list[i + 1]?.text ?? "")) {
      const was = p.text.slice(f.at, f.at + f.len);
      if (f.at > done) out.push(open(p.text.slice(done, f.at)));
      out.push({ text: f.text, is: f.is, ...(was === f.text ? {} : { was }) });
      done = f.at + f.len;
    }
    if (done < p.text.length) out.push(open(p.text.slice(done)));
    return out;
  });
}
const parted = (text: string): Piece[] => cut([open(text)], (t) => [...t.matchAll(LEAVE)].map((m) => ({ at: m.index, len: m[0].length, text: m[0], is: "kept" as const })));

/** Every fix made once: whole words, however they were capitalised, the longest first. */
function fixing(fixes: readonly WordFix[]): (list: readonly Piece[]) => Piece[] {
  if (!fixes.length) return (list) => [...list];
  const byWord = new Map<string, string>();
  for (const f of fixes) if (!byWord.has(sameKey(f.from))) byWord.set(sameKey(f.from), f.to);
  const any = new RegExp([...fixes].sort((a, b) => b.from.length - a.from.length).map((f) => escaped(f.from)).join("|"), "giu");
  return (list) => cut(list, (text) => {
    const out: Found[] = [];
    any.lastIndex = 0;
    for (let m = any.exec(text); m; m = any.exec(text)) {
      const to = byWord.get(sameKey(m[0]));
      // Not a word of its own: look again right behind its first letter, so a longer word that only starts alike hides nothing.
      if (to === undefined || !whole(text, m.index, m[0])) { any.lastIndex = m.index + (charAfter(text, m.index).length || 1); continue; }
      out.push({ at: m.index, len: m[0].length, text: to, is: "word" });
    }
    return out;
  });
}

// ------------------------------------------------------------------ names and terms

const plainLetters = (s: string): string => key(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]/gu, "");
/** Ordinary words that are names too. Heard in small letters they are the ordinary word. */
const ORDINARY = new Set("will may mark grace hope bill rose art jack chase faith joy apple slack notion linear square stripe word excel zoom box target teams drive sheets docs meet chat signal bear things craft arc edge go rust swift ruby python shell bash java spark kit amber dawn eve june april august summer penny pat rob sue ray gene dean frank miles max art drew earnest guy iris ivy jade lance olive pearl reed rich robin sandy skip violet wade ward".split(" "));

/** Letters that are always said the same, written one way. */
const saidAlike = (plain: string): string => plain.replace(/ph/g, "f").replace(/ck|q|c(?![eiyh])/g, "k").replace(/c(?=[eiy])/g, "s").replace(/x/g, "ks");
/**
 * What a word sounds like, roughly and for Latin letters only: no vowels after the first letter, letters that are said alike are one.
 * Two spellings of a name share it ("Sofia", "Sophia"); it is only ever used together with how many letters differ.
 */
export function soundOf(word: string): string {
  const s = plainLetters(word);
  if (!/^[a-z0-9]+$/.test(s)) return "";
  const t = saidAlike(s).replace(/^kn/, "n").replace(/^wr/, "r").replace(/^ps/, "s").replace(/ght/g, "t").replace(/z/g, "s").replace(/dg|j/g, "g").replace(/v/g, "f").replace(/([bdgkpt])h/g, "$1").replace(/(.)\1+/g, "$1");
  return t.charAt(0).replace(/[aeiouy]/, "a") + t.slice(1).replace(/[aeiouyhw]/g, "").replace(/(.)\1+/g, "$1");
}

/** How many letters have to change to get from one to the other; two that changed places are one change. Stops counting above `most`. */
function apart(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let before: number[] = [], row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      let n = Math.min((row[j] ?? 0) + 1, (next[j - 1] ?? 0) + 1, (row[j - 1] ?? 0) + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) n = Math.min(n, (before[j - 2] ?? 0) + 1);
      next.push(n);
    }
    before = row; row = next;
  }
  return row[b.length] ?? 0;
}

interface Term { to: string; plain: string; sound: string; words: number; /** It has a capital, so it is a name and not an ordinary word. */ name: boolean }
const WORDS_IN = /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu;
const wordCount = (s: string): number => s.match(WORDS_IN)?.length ?? 0;
/** The shortest name that is looked for by its sound: in a shorter one a letter more or less is another name. */
const SOUND_MIN = 5;
/** A word in small letters is most likely what it says, so it has to be a long one to be taken for a name. */
const SOUND_MIN_SMALL = 8;

/** Whether this stretch of what was heard is that name, spelled otherwise. */
function isTerm(heard: string, words: number, t: Term, startsSentence: boolean): boolean {
  if (sameKey(heard) === sameKey(t.to)) return !(words === 1 && ORDINARY.has(t.plain) && heard === key(heard));
  const plain = plainLetters(heard);
  // In two words what is one ("git hub"), or the other way round, or without its accents.
  if (plain === t.plain) {
    if (!t.name) return false;
    // The same letters: an accent or a hyphen is missing. Small letters may be an ordinary word ("resume"), unless it is a long one.
    if (words === t.words) return heard !== key(heard) || plain.length >= SOUND_MIN_SMALL;
    return /\p{L}\p{Lu}|[\d&-]/u.test(t.to) || plain.length >= SOUND_MIN_SMALL;
  }
  if (words !== t.words || !t.name || !t.sound || plain.length < SOUND_MIN || t.plain.length < SOUND_MIN || /\d/.test(plain + t.plain)) return false;
  const capital = /\p{Lu}/u.test(heard) && !(startsSentence && words === 1);
  if (!capital && t.plain.length < SOUND_MIN_SMALL) return false;
  const most = t.plain.length >= 10 ? 2 : 1;
  // Only an "s" more is more than one of it, or whose it is.
  if (plain === `${t.plain}s` || t.plain === `${plain}s`) return false;
  return soundOf(heard) === t.sound && apart(saidAlike(plain), saidAlike(t.plain), most) <= most;
}

function spelling(terms: readonly string[]): (list: readonly Piece[]) => Piece[] {
  const all = terms.map((to): Term => ({ to, plain: plainLetters(to), sound: soundOf(to), words: wordCount(to), name: /\p{Lu}/u.test(to) })).filter((t) => t.plain);
  if (!all.length) return (list) => [...list];
  const most = Math.min(6, Math.max(...all.map((t) => t.words)) + 1);
  return (list) => cut(list, (text, before) => {
    const words = [...text.matchAll(WORDS_IN)].map((m) => ({ at: m.index, end: m.index + m[0].length }));
    const out: Found[] = [];
    for (let i = 0; i < words.length; i++) {
      const first = words[i];
      if (!first) continue;
      const lead = text.slice(0, first.at);
      const starts = i === 0 ? !before.trim() || /[.!?\n]\s*$/.test(before + lead) : /[.!?\n]\s*$/.test(lead);
      let hit: Found | null = null, taken = 0;
      for (let n = Math.min(most, words.length - i); n > 0 && !hit; n--) {
        const last = words[i + n - 1];
        if (!last) continue;
        const heard = text.slice(first.at, last.end);
        // Joined by a space, a hyphen or an apostrophe: a comma or a full stop is between two things.
        if (n > 1 && /[^\p{L}\p{N}\p{M}\s'’&+.-]|[.!?]\s|\n/u.test(heard)) continue;
        const same = all.find((t) => sameKey(t.to) === sameKey(heard)) ?? all.find((t) => isTerm(heard, n, t, starts));
        if (same && isTerm(heard, n, same, starts)) { hit = { at: first.at, len: heard.length, text: same.to, is: "word" }; taken = n; }
      }
      if (hit) { out.push(hit); i += taken - 1; }
    }
    return out;
  });
}

/** The person's fixes and terms and then the team's fixes, on what is still open. */
function spelled(list: readonly Piece[], w: Lexicon): Piece[] {
  const team = w.team ?? [];
  const mine = spelling(w.terms)(fixing(w.fixes)(list));
  if (!team.length) return mine;
  // A teammate's fix never touches a word the person has a fix for, nor one they fix to.
  const kept = fixing([...w.fixes.map(({ to }) => ({ from: to, to })), ...w.terms.map((to) => ({ from: to, to }))])(mine);
  const all = fixing(team)(kept);
  // And never the whole of what was said: a bare answer ("Yes") stays the person's own.
  return kept.some((p) => p.is !== "open") || all.some((p) => p.is === "open" && LETTER.test(p.text)) ? all : mine;
}

export const applyFixes = (text: string, fixes: readonly WordFix[]): string => joined(fixing(fixes)(parted(text)));
/** The person's own fixes first, then the team's on the words those left alone. */
export const applyAllFixes = (text: string, own: readonly WordFix[], team: readonly WordFix[]): string => joined(spelled(parted(text), { fixes: own, terms: [], snippets: [], team }));

// ------------------------------------------------------------------ saved texts

/** Said right before a phrase, it stays the phrase: "literal my home address". */
const LITERAL = "literal(?:ly)?";
const BLANK = /\{(date|time|day|tomorrow|month|year)\}/gi;
/** What can be put in a saved text, with what it becomes. */
export const BLANKS: readonly { name: string; what: string }[] = [{ name: "date", what: "today's date" }, { name: "time", what: "the time now" }, { name: "day", what: "the day of the week" }, { name: "tomorrow", what: "tomorrow's date" }, { name: "month", what: "the month" }, { name: "year", what: "the year" }];

/** A saved text with its blanks filled in. Anything else between braces stays as it is. */
export function filled(text: string, now = new Date(), locale?: string): string {
  const say = (o: Intl.DateTimeFormatOptions, d = now) => { try { return new Intl.DateTimeFormat(locale || undefined, o).format(d); } catch { return new Intl.DateTimeFormat(undefined, o).format(d); } };
  const date: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric" };
  return text.replace(BLANK, (_, name: string) => {
    switch (name.toLowerCase()) {
      case "date": return say(date);
      case "time": return say({ hour: "numeric", minute: "2-digit" });
      case "day": return say({ weekday: "long" });
      case "tomorrow": return say(date, new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 12));
      case "month": return say({ month: "long" });
      default: return say({ year: "numeric" });
    }
  });
}

/** A phrase as it is compared: its words, however they were capitalised and whatever marks are between them. */
export const phraseKey = (say: string): string => (say.match(/[\p{L}\p{N}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu) ?? []).join(" ").toLowerCase().replace(/’/g, "'");
const phrasePattern = (k: string): string => k.split(" ").map((w) => escaped(w).replace(/'/g, "['’]?")).join("[\\s,-]+");

function expanding(w: Lexicon, o: DictateOptions): (list: readonly Piece[]) => Piece[] {
  const byPhrase = new Map<string, string>();
  for (const s of w.snippets) {
    const k = phraseKey(s.say);
    if (!k || byPhrase.has(k)) continue;
    byPhrase.set(k, s.text);
  }
  // A name in a phrase may be misheard as it always is: "Pria's address" is "Priya's address" too.
  for (const [k, text] of [...byPhrase]) for (const f of [...w.fixes, ...(w.team ?? [])]) {
    const heard = phraseKey(applyFixes(k, [{ from: f.to, to: f.from }]));
    if (heard && !byPhrase.has(heard)) byPhrase.set(heard, text);
  }
  if (!byPhrase.size) return (list) => [...list];
  const phrases = [...byPhrase.keys()].sort((a, b) => b.length - a.length);
  const any = new RegExp(`(?:(${LITERAL})[\\s,]+)?(${phrases.map(phrasePattern).join("|")})`, "giu");
  const plain = (s: string) => phraseKey(s).replace(/'/g, "");
  const texts = new Map([...byPhrase].map(([k, t]) => [k.replace(/'/g, ""), t]));
  return (list) => {
    const alone = list.length === 1;
    return cut(list, (text) => {
      const out: Found[] = [];
      any.lastIndex = 0;
      for (let m = any.exec(text); m; m = any.exec(text)) {
        const saved = texts.get(plain(m[2] ?? ""));
        if (saved === undefined || !whole(text, m.index, m[0])) { any.lastIndex = m.index + (charAfter(text, m.index).length || 1); continue; }
        if (m[1]) { out.push({ at: m.index, len: m[0].length, text: m[2] ?? "", is: "kept" }); continue; }
        const put = filled(saved, o.now, o.locale);
        let len = m[0].length;
        const rest = text.slice(m.index + len);
        // The recogniser ends a sentence that was only the phrase, or one the saved text already ends: that mark is not part of it.
        if ((alone && !text.slice(0, m.index).trim() && /^\s*[.!?,]?\s*$/.test(rest)) || /\n|[.!?]$|:\/\/\S+$|@\S+$/.test(put)) len += /^[.,]/.exec(rest)?.[0].length ?? 0;
        out.push({ at: m.index, len, text: put, is: "snippet" });
        any.lastIndex = m.index + len;
      }
      return out;
    });
  };
}

// ------------------------------------------------------------------ writing styles

/** English words nothing else is likely to have, for a recording whose language nobody set. "um" is a word in German and Portuguese. */
const ENGLISH = /(?:^|[^\p{L}])(?:the|and|you|with|for|have|this|that|my|please|we|what|can|should|about|tomorrow|today)(?=$|[^\p{L}])/iu;
const isEnglish = (text: string, lang: string): boolean => (lang ? /^en\b/i.test(lang) : ENGLISH.test(text));

const FILLERS_EN = "u+m+|u+h+m*|e+r+m*|h+m+|mhm";
const FILLERS_ANY = "ä+h+m*|e+u+h+|h+m{2,}";
/** A spoken "new line" is these words, and not the thing, after one of these ("a new line", "our new line"). */
const TALKED = new Set("the a an this that each every no extra missing trailing leading word words literal literally our their your his her its my of on in per one some any another add".split(" "));
/** Nor before one of these ("new line items", "new line of shoes"). */
const THING = /^[\s]*(?:of|items?|managers?|breaks?|characters?|numbers?|lists?)\b/i;
const SPOKEN = /\b(new paragraph|new line|newline|next bullet(?: point)?|new bullet(?: point)?|bullet point)\b/gi;
const REPEATED = /(^|[^\p{L}\p{N}'’])(the|a|an|i|we|and|of|to|my|is)((?:[\s,]+\2)+)(?=$|[^\p{L}\p{N}'’])/giu;
const ABBREVIATION = /(?:^|[\s(])(?:(?:\p{L}\.)+\p{L}|vs|etc|mr|mrs|ms|dr|prof|st|no|approx|incl|e\.g|i\.e)$/iu;
/** Scripts with capital letters, where a sentence starts with one. */
const CAPITALS = /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Armenian}]/u;
const ASKS = /^(?:who|what|when|where|why|how|which|whose|can|could|should|would|will|is|are|was|were|do|does|did|have|has|may|shall|am)\b/i;

/** Written out, only where there is one way to do it: "it's" may be "it is" or "it has", so that stays. */
const LONG: Record<string, string> = {
  "can't": "cannot", "won't": "will not", "don't": "do not", "doesn't": "does not", "didn't": "did not", "isn't": "is not", "aren't": "are not", "wasn't": "was not", "weren't": "were not",
  "haven't": "have not", "hasn't": "has not", "hadn't": "had not", "couldn't": "could not", "shouldn't": "should not", "wouldn't": "would not", "mustn't": "must not",
  "i'm": "I am", "you're": "you are", "we're": "we are", "they're": "they are", "i've": "I have", "you've": "you have", "we've": "we have", "they've": "they have",
  "i'll": "I will", "you'll": "you will", "we'll": "we will", "they'll": "they will", "it'll": "it will", gonna: "going to", wanna: "want to", gotta: "have to",
};
const SHORT: Record<string, string> = Object.fromEntries(Object.entries(LONG).filter(([k]) => k.includes("'") && !["mustn't", "it'll", "hadn't"].includes(k)).map(([a, b]) => [key(b), a]));
const swaps = (table: Record<string, string>) => new RegExp(`(^|[^\\p{L}\\p{N}'’])(${Object.keys(table).sort((a, b) => b.length - a.length).map((k) => escaped(k).replace(/'/g, "['’]")).join("|")})(?=$|[^\\p{L}\\p{N}'’])`, "giu");
const TO_LONG = swaps(LONG), TO_SHORT = swaps(SHORT);
/** "Don't we" and "do we not": turned round, the long form is not where the short one was. And "you are" at the end of a sentence has no short form. */
const TURNED = /^\s+(?:i|you|we|they|he|she|it|this|that|there)\b/i;
const ENDS = /^\s*(?:$|[.,!?;:\n])/;
/** With the capital of the word it takes the place of. */
const likeIt = (was: string, to: string): string => (/^\p{Lu}/u.test(was) ? to.charAt(0).toUpperCase() + to.slice(1) : to.replace(/^I(?=')/, "I"));

/** One open stretch at a time is changed; a mark that stands for a fix or a saved text holds its place meanwhile. */
const HOLD = "\ue000";
const HOLDS = new RegExp(`${HOLD}(\\d+)${HOLD}`, "g");

function styled(list: readonly Piece[], style: StyleId, lang: string): string {
  if (style === "said") return joined(list).trim();
  const held: string[] = [];
  let t = list.map((p) => { if (p.is === "open") return p.text.split(HOLD).join(""); held.push(p.text); return `${HOLD}${held.length - 1}${HOLD}`; }).join("");
  const english = isEnglish(joined(list.filter((p) => p.is === "open")), lang);
  const back = (s: string) => s.replace(HOLDS, (_, i: string) => held[Number(i)] ?? "");

  // "Um, I think, uh, it is fine": the sound goes with the pause on one side of it.
  const filler = new RegExp(`(^|[\\s,(])(?:${english ? `${FILLERS_EN}|` : ""}${FILLERS_ANY})(?=$|[\\s,.!?;:)])([,;:]?)(\\s*)`, "giu");
  for (let was = ""; was !== t;) { was = t; t = t.replace(filler, (_, lead: string, mark: string, gap: string) => (lead === "," && !mark ? "," : lead) + (lead.trim() && gap ? gap : "")); }
  t = t.replace(/,\s*(?=[,.!?;:])/g, "").replace(/^[\s,.;:]+/, "");
  if (english) {
    t = t.replace(REPEATED, (_, lead: string, w: string) => lead + w);
    t = lines(t);
    if (style === "formal") t = t.replace(TO_LONG, (all: string, lead: string, w: string, at: number) => { const k = key(w).replace(/’/g, "'"); return /n't$/.test(k) && TURNED.test(t.slice(at + all.length)) ? all : lead + likeIt(w, LONG[k] ?? w); });
    if (style === "casual") t = t.replace(TO_SHORT, (all: string, lead: string, w: string, at: number) => { const to = SHORT[key(w).replace(/\s+/g, " ")] ?? w; return !/n't$/.test(to) && ENDS.test(t.slice(at + all.length)) ? all : lead + likeIt(w, to); });
    t = t.replace(/(^|[^\p{L}\p{N}'’._-])i(?=$|[\s,?!;:)]|\.(?:\s|$)|['’](?:m|ll|ve|d)\b)/gu, "$1I");
  }
  t = t.replace(/[ \t]{2,}/g, " ").replace(/[ \t]+([,.!?;:])(?=\s|$)/g, "$1").replace(/[ \t]*\n[ \t]*/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (style === "short") t = t.replace(/\n+- /g, ", ").replace(/^- /, "").replace(/([.!?,;:])?\n+/g, (_, m?: string) => (m ? `${m} ` : ". ")).trim();
  // Capitals, where a sentence starts with an ordinary word in small letters: "iPhone" and a held name keep their own.
  t = t.replace(/(^|[.!?]["”’)]?\s+|\n(?:- )?|^- )(\p{Ll}[\p{L}\p{M}'’]*)/gu, (all, lead: string, w: string, at: number) =>
    !CAPITALS.test(w) || /\p{Lu}/u.test(w) || (/^\.\s/.test(lead) && ABBREVIATION.test(back(t.slice(0, at)))) ? all : lead + w.charAt(0).toUpperCase() + w.slice(1));
  if (style === "short" || style === "casual") {
    const end = back(t);
    // A row of dots is a pause somebody meant, and "etc." is a word.
    if (/[^.]\.$/.test(end) && !ABBREVIATION.test(end.slice(0, -1))) t = t.replace(/\.$/, "");
  } else t = t.split("\n").map((l) => ended(l, back(l), english)).join("\n");
  return back(t);
}

/** A sentence gets its full stop. A few words are a title, a list item is a line, and what may be a question is not told apart from here. */
function ended(line: string, seen: string, english: boolean): string {
  if (!english || line.startsWith("- ") || !/[\p{L}\p{N}]$/u.test(line) || (seen.match(/\S+/g)?.length ?? 0) < 4) return line;
  const last = line.split(/[.!?]\s+/).at(-1) ?? line;
  return ASKS.test(last) ? line : `${line}.`;
}

/** "Milk new line eggs", "bullet point milk": the break that was spoken. */
function lines(t: string): string {
  let out = "", done = 0;
  for (const m of t.matchAll(SPOKEN)) {
    const end = m.index + m[0].length, before = out + t.slice(done, m.index);
    const said = /([\p{L}\p{N}'’]+)[^\p{L}\p{N}'’.!?\n]*$/u.exec(before)?.[1]?.toLowerCase() ?? "";
    if (TALKED.has(said) || THING.test(t.slice(end))) continue;
    const is = m[0].toLowerCase();
    const lead = before.replace(/[\s,]+$/, "");
    out = lead + (is.includes("bullet") ? `${lead ? "\n" : ""}- ` : is === "new paragraph" ? "\n\n" : "\n");
    done = end + (/^[\s]*[,.;:]?\s*/.exec(t.slice(end))?.[0].length ?? 0);
  }
  return out + t.slice(done);
}

// ------------------------------------------------------------------ all of it

/** The words to put down for what was heard, and what was changed on the way. */
export function dictate(heard: string, words: Lexicon, o: DictateOptions = {}): Dictated {
  const exact = heard.trim();
  if (!exact) return { text: "", heard: exact, changes: [] };
  const list = spelled(expanding(words, o)(parted(exact)), words);
  const plain = joined(list).trim(), style = o.style ?? "said";
  const text = styled(list, style, o.lang ?? "") || plain;
  const changes: Change[] = [];
  for (const p of list) {
    if (p.was === undefined || p.was === p.text) continue;
    const kind = p.is === "snippet" ? "snippet" as const : p.is === "word" ? "word" as const : "style" as const;
    if (!changes.some((c) => c.kind === kind && c.from === p.was && c.to === p.text)) changes.push({ kind, from: p.was, to: p.text });
  }
  if (text !== plain) changes.push({ kind: "style", from: plain, to: text });
  return { text, heard: exact, changes };
}

/**
 * The words while they are still being said: what is settled is spelled right, and the guess at the end stays as it is until it is
 * settled, so nothing on screen turns into a name and back. Saved texts wait for the end for the same reason.
 */
export function dictateLive(settled: string, guess: string, words: Lexicon): string {
  const done = settled.trim() ? joined(spelled(parted(settled), words)) : settled;
  // The words before the last one hardly change any more, so names in them are right already.
  const at = guess.trimEnd().search(/\S+$/u), sure = at > 0 ? guess.slice(0, at) : "";
  return done + (sure ? joined(fixing(words.fixes)(parted(sure))) : "") + (sure ? guess.slice(at) : guess);
}

/** "2 words, a snippet and the style", for a line that says what was changed. */
export function changedLine(changes: readonly Change[]): string {
  const n = (k: Change["kind"]) => changes.filter((c) => c.kind === k).length;
  const w = n("word"), s = n("snippet");
  const parts = [w === 1 ? "1 word" : w ? `${w} words` : "", s === 1 ? "a snippet" : s ? `${s} snippets` : "", n("style") ? "the style" : ""].filter(Boolean);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0] ?? "";
}

// ------------------------------------------------------------------ a hint for the speech model

/** The most a hint holds. Whisper reads the last 224 tokens of it, which is about this many letters of names. */
export const HINT_MAX = 600;
/** The names and terms to tell the speech model about, or "" for none. Only how they are spelled: never what is saved under a phrase. */
export function hintFor(words: Pick<Lexicon, "fixes" | "terms" | "team">, max = HINT_MAX): string {
  const seen = new Set<string>(), out: string[] = [];
  let len = 0;
  for (const raw of [...words.terms, ...words.fixes.map((f) => f.to), ...(words.team ?? []).map((f) => f.to)]) {
    const t = raw.replace(/\s+/g, " ").trim();
    if (!t || t.length > 60 || seen.has(key(t)) || !/\p{L}/u.test(t)) continue;
    if (len + t.length + 2 > max) break;
    seen.add(key(t)); out.push(t); len += t.length + 2;
  }
  return out.join(", ");
}

// ------------------------------------------------------------------ between Voice and an app that listens by itself

/** The link (docs/INTEGRATION.md) on which Voice gives its words to an app of Mini's that takes dictation of its own. */
export const VOICE_WORDS_LINK = "voice.words";
export const VOICE_WORDS_VERSION = "1.0.0";
/** What `get` answers: the words, and the style of the place that asked. */
export interface SharedWords extends Lexicon { style: StyleId }
const pairs = <T>(v: unknown, one: (r: Record<string, unknown>) => T | null, most: number): T[] => (Array.isArray(v) ? v.slice(0, most).flatMap((r) => { const x = r && typeof r === "object" ? one(r as Record<string, unknown>) : null; return x ? [x] : []; }) : []);
const str = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
/** What came over the link, checked. Null when it is not that. */
export function parseSharedWords(v: unknown): SharedWords | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  const fix = (x: Record<string, unknown>) => (str(x.from) && str(x.to) ? { from: x.from, to: x.to } : null);
  return {
    fixes: pairs(r.fixes, fix, 500), team: pairs(r.team, fix, 200),
    terms: Array.isArray(r.terms) ? r.terms.filter(str).slice(0, 500) : [],
    snippets: pairs(r.snippets, (x) => (str(x.say) && str(x.text) ? { say: x.say, text: x.text } : null), 200),
    style: isStyle(r.style) ? r.style : "said",
  };
}
