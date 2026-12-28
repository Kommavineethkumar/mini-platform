// How the shared records of a made app say their texts in the app's language (teamBar.ts, teamPastView.ts, teamMeetView.ts). A text stands
// in the code in English, in one whole sentence: `say("{0} changed {1}", who, what)`. Builder gives the page the same texts in its own
// language as plain data (apps/builder/src/core/app/teamWords.ts, with say.ts for its own windows); without them, as in Mini's own
// apps, everything stays English.
//
// What a person wrote only ever goes in through `{0}`, never into the text itself, so it is never taken for one of these. What goes to
// Mini or to somebody else (its feed, a note, an inbox) is not said through here: that stays English, as Mini is.

/** `words`: the texts by the English ones. `errors`: what can go wrong, as patterns, for a text with something in it. */
export interface TeamSaid { words: Record<string, string>; errors: ReadonlyArray<readonly [string, string]> }

let own: TeamSaid | null = null;
/** The words of this page, once, before anything is drawn. Null: English. */
export function speak(words: TeamSaid | null): void { own = words; }
/** Whether the app is in another language: its words have no "a", "an" and "s" to put to them. */
export const foreign = (): boolean => !!own;

const told = (text: string): string | undefined => (own && Object.hasOwn(own.words, text) ? own.words[text] : undefined);
/** The text in the app's language, with what goes into it. */
export const say = (text: string, ...put: (string | number)[]): string => (told(text) || text).replace(/\{(\d)\}/g, (_, i) => String(put[Number(i)] ?? ""));

/** "Asha, Ben and Kim", also for what goes to Mini. */
export const plainAnd = (all: readonly string[]): string => (all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`);
/** The same in the app's language. */
export const and = (all: readonly string[]): string => {
  // The page's own language stands for `undefined` here (Builder's language.ts).
  if (own && all.length > 1) try { return new Intl.ListFormat(undefined, { type: "conjunction" }).format(all); } catch { return all.join(", "); }
  return plainAnd(all);
};

/** One sentence of it, or nothing where there are no words for it. */
function whyOne(message: string): string | undefined {
  const said = told(message);
  if (said) return said;
  for (const [pattern, words] of own?.errors ?? []) {
    const m = new RegExp(pattern).exec(message);
    // What stands in it is a name, which stays as it is, or one of these texts again.
    if (m) return words.replace(/\$(\d)/g, (_, i) => { const put = m[Number(i)] ?? ""; return /[.!?]$|^(Someone else|This person)$/.test(put) ? why(put) : put; });
  }
}
/** What went wrong, in the app's language where there are words for it: all of it, or else each of its sentences. */
export function why(message: string): string {
  if (!own) return message;
  const whole = whyOne(message);
  if (whole !== undefined) return whole;
  // Some texts are two sentences, so the longest run that has words goes first.
  const each = message.split(/(?<=[.!?]) (?=\S)/), out: string[] = [];
  for (let from = 0; from < each.length;) {
    let to = each.length + 1, said: string | undefined;
    while (said === undefined && --to > from) said = whyOne(each.slice(from, to).join(" "));
    if (said === undefined) return message;
    out.push(said);
    from = to;
  }
  return out.join(" ");
}
const inWord = new WeakMap<object, object>();
/** The same store, and what it rejects with is in the app's language. */
export function inWords<T extends object>(store: T): T {
  if (!own) return store;
  const had = inWord.get(store) as T | undefined, made = had ?? new Proxy(store, {
    get(of, key) {
      const f: unknown = Reflect.get(of, key);
      return typeof f !== "function" ? f : (...args: unknown[]) => {
        const r: unknown = f.apply(of, args);
        return r instanceof Promise ? r.catch((e: unknown) => { if (e instanceof Error) e.message = why(e.message); throw e; }) : r;
      };
    },
  });
  inWord.set(store, made);
  return made;
}

/** What the app calls one of a table, after "a" or "an" in English only. */
export const aOne = (one: string | undefined, mini = false): string => (foreign() && !mini ? one || say("record") : `${/^[aeiou]/i.test(one || "record") ? "an" : "a"} ${one || "record"}`);
/** What it calls more of them. Only an English word gets an "s" when the app says nothing. */
export const manyOf = (w: { one?: string; many?: string } | undefined): string => w?.many || (foreign() ? w?.one || say("records") : `${w?.one || "record"}s`);
/** "3 deals", "1 deal". A language that bends a word by the number writes it as "Deals (3)". `shown`: the number as people read it. */
export const amount = (count: number, w: { one?: string; many?: string } | undefined, shown: string | number = count): string => say("{0} {1}", shown, count === 1 ? w?.one || say("record") : manyOf(w));
