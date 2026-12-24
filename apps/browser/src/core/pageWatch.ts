// "Tell me when this page changes" (Recipes keeps the watch and its schedule; the Browser reads the page): what counts as a change
// worth a message. Pure: a reading and what was kept go in, a verdict and what to keep next come out. src/pageWatch.ts reads the
// page and stores; `browser.page.compare.v1` is the way in.
//
// A page is compared line by line, because its shortest lines ("Sold out", "In stock") are often the point. Three things keep a
// page that is never the same twice from telling the person every time:
//   1. clocks, dates, counters and lines that only moved are not changes (the rules of Look again, core/lookAgain.ts);
//   2. a change must be there in a second reading a few seconds later ("maybe", then a look with `confirm`), which drops
//      adverts, random picks and anything else drawn anew on every load;
//   3. a change that was told once is not told again for two weeks, so one that goes back and forth is told once each way.
// Whatever still changes at three checks in a row is "noisy": the person is offered a word to look for instead.
import { diffParagraphs, figureChange, normalisePageUrl, noiseKey, swapText, type ChangedEntry } from "./lookAgain";
import type { Tab } from "./types";

export type WatchLook = "any" | "appears" | "gone";
/** What Recipes asks for. Checked here again: it comes over the action's input. */
export interface WatchAsk { look: WatchLook; words: string; title: string; notify: boolean; confirm: boolean; /** The address the person gave: the first look compares where the page ended up with it. */ from: string }

/** What starts the run id of a check's own tab. Only a check gets one (agentActions.ts `navigateAction`). */
export const WATCH_RUN = "page-watch:";
/** The tab a check opened for itself: never what an agent works on by default, and named for what it is in the sidebar. */
export const isWatchTab = (t: Pick<Tab, "agent" | "run">): boolean => t.agent && !!t.run?.id.startsWith(WATCH_RUN);

/** Most text kept per page: what the page reader gives at most. */
export const MAX_WATCH_TEXT = 60_000;
const MAX_WORDS = 120, MAX_TITLE = 80, MAX_LINES = 4000, MAX_LINE = 500;
const TOLD_MS = 14 * 86_400_000, MAX_TOLD = 200, MAX_MAYBE = 200;

/** Control characters and runs of space out, then cut: page text goes into messages as one plain line. */
export const plain = (s: string, max: number): string => {
  const t = s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/g, " ").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

export function readAsk(raw: unknown): WatchAsk | null {
  const o = raw && typeof raw === "object" ? raw as Record<string, unknown> : null;
  if (!o || (o.look !== "any" && o.look !== "appears" && o.look !== "gone")) return null;
  const words = typeof o.words === "string" ? plain(o.words, MAX_WORDS) : "";
  if (o.look !== "any" && !words) return null;
  return { look: o.look, words: o.look === "any" ? "" : words, title: typeof o.title === "string" ? plain(o.title, MAX_TITLE) : "", notify: o.notify === true, confirm: o.confirm === true, from: typeof o.from === "string" ? o.from.slice(0, 4000) : "" };
}

// ---------------------------------------------------------------- the words on the page

const fold = (s: string): string => s.normalize("NFKC").toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, "\"").replace(/\s+/g, " ").trim();
const letter = (c: string | undefined): boolean => !!c && /[\p{L}\p{N}]/u.test(c) && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(c);

/** Is the word or phrase in the text, in any case and spacing? A whole word only: "sale" is not in "wholesale". */
export function hasWords(text: string, words: string): boolean {
  const t = fold(text), w = fold(words);
  if (!w) return false;
  for (let i = t.indexOf(w); i >= 0; i = t.indexOf(w, i + 1)) {
    const before = letter(w[0]) && letter(t[i - 1]), after = letter(w[w.length - 1]) && letter(t[i + w.length]);
    if (!before && !after) return true;
  }
  return false;
}

/** The first line of the page that holds the words, for the message. */
const lineWith = (text: string, words: string): string | undefined => text.split("\n").find((l) => hasWords(l, words));

// ---------------------------------------------------------------- what changed

export type Change = { kind: "added" | "removed"; text: string } | { kind: "changed"; entry: ChangedEntry };

const linesOf = (text: string): string[] => text.split("\n").map((l) => l.replace(/\s+/g, " ").trim().slice(0, MAX_LINE)).filter(Boolean).slice(0, MAX_LINES);
/** A line with nothing but figures, times and signs says nothing by itself, unless it is an amount. */
const says = (line: string): boolean => /\p{L}/u.test(noiseKey(line)) || (/\p{Sc}/u.test(line) && /\d/.test(line));

/** The changes between two readings that are more than a clock, a counter or a line that moved. */
export function watchChanges(before: string, after: string): Change[] {
  const steps = diffParagraphs(linesOf(before), linesOf(after)).filter((s) => s.kind !== "same");
  const gone = new Map<string, number[]>();
  steps.forEach((s, i) => { if (s.kind === "removed") gone.set(noiseKey(s.text), [...(gone.get(noiseKey(s.text)) ?? []), i]); });
  const skip = new Set<number>(), swaps = new Map<number, ChangedEntry>();
  steps.forEach((s, i) => {
    if (s.kind !== "added") return;
    const twins = gone.get(noiseKey(s.text)) ?? [];
    // The same line elsewhere on the page only moved: that twin goes first.
    const at = Math.max(0, twins.findIndex((j) => steps[j]?.text === s.text));
    const j = twins.splice(at, 1)[0];
    const was = j === undefined ? undefined : steps[j];
    if (j === undefined || !was) return;
    skip.add(j);
    const c = was.text === s.text ? undefined : figureChange(was.text, s.text);
    if (c) swaps.set(i, c); else skip.add(i);
  });
  return steps.flatMap((s, i): Change[] => {
    const entry = swaps.get(i);
    if (entry) return [{ kind: "changed", entry }];
    return skip.has(i) || s.kind === "same" || !says(s.text) ? [] : [{ kind: s.kind, text: s.text }];
  });
}

/** A short fingerprint of one change, so that what was told is remembered without its words. */
export function changeId(c: Change): string {
  const s = c.kind === "changed" ? `~${swapText(c.entry)}|${noiseKey(c.entry.text)}` : `${c.kind === "added" ? "+" : "-"}${fold(c.text)}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return `${h.toString(36)}.${s.length.toString(36)}`;
}

const quote = (s: string, max = 90): string => `“${plain(s, max)}”`;
/** The changes in one line for a person: "€22 → €24", "“Sold out” became “In stock”", "New: “…” and 2 more changes". */
export function changesLine(list: readonly Change[]): string {
  const swap = list.find((c): c is Extract<Change, { kind: "changed" }> => c.kind === "changed");
  const added = list.filter((c) => c.kind === "added"), removed = list.filter((c) => c.kind === "removed");
  const text = (c: Change | undefined, max?: number) => (c && c.kind !== "changed" ? quote(c.text, max) : "");
  let line = "", said = 1;
  if (swap) line = plain(swapText(swap.entry), 90);
  else if (added.length === 1 && removed.length === 1) { line = `${text(removed[0], 50)} became ${text(added[0], 50)}`; said = 2; }
  else if (added.length) line = `New: ${text(added[0])}`;
  else if (removed.length) line = `Gone: ${text(removed[0])}`;
  const more = list.length - said;
  return more > 0 ? `${line} and ${more} more ${more === 1 ? "change" : "changes"}` : line;
}

// ---------------------------------------------------------------- one reading

export interface WatchPage { url: string; title: string; text: string; status?: number; signIn?: boolean }
/** Why a reading can't be used. The page as it was kept stays, so nothing that is missing here is told as gone. */
export type Problem = "failed" | "error" | "empty" | "moved" | "sign_in" | "check";

const CHECK = /just a moment|verify(ing)? (that )?you are (a )?human|are you a (human|robot)|not a robot|checking (if the site|your browser)|unusual traffic|enable javascript and cookies to continue|access denied/i;
/** The words of a server's own error page, for a site whose answer can't be asked for (askStatusScript). Short pages only. */
const ERROR_PAGE = /^\W*(error\W*)?(4\d\d|5\d\d)\b|\b(error|http)( code)?\W{0,3}(4\d\d|5\d\d)\b|service (temporarily )?unavailable|internal server error|bad gateway|gateway time-?out|temporarily down|down for maintenance|page (could )?not (be )?found|unable to (load|connect)/i;
const SIGN_IN_ADDRESS = /(^|[/.])(log-?in|sign-?in|auth|sso|oauth2?|accounts?)([/.?]|$)/i;
const place = (url: string): string => { const u = normalisePageUrl(url); if (!u) return ""; const p = new URL(u); return `${p.host}${p.pathname.replace(/\/+$/, "")}`; };

/** `from`: the page's address when it was read first (or, at the first look, the address the person gave). */
export function problemOf(page: WatchPage, from: string, first: boolean): Problem | null {
  if (page.status !== undefined && page.status >= 400) return "error";
  if (!normalisePageUrl(page.url)) return "failed";
  if (!page.text.trim()) return "empty";
  if (page.text.length < 1500 && CHECK.test(`${page.title}\n${page.text}`)) return "check";
  if (page.status === undefined && page.text.length < 600 && ERROR_PAGE.test(`${page.title}\n${page.text}`)) return "error";
  if (place(page.url) === place(from)) return null;
  if (page.signIn || SIGN_IN_ADDRESS.test(place(page.url))) return "sign_in";
  return first ? null : "moved";
}

/**
 * Asks the page's own site once more for the page, for its answer's number alone (200, 404, 503): not every engine says what the
 * page itself was answered with, and an error page read as the page would be told as a change. Started here, read a moment later
 * from the same document; a site that does not let the page ask gives 0.
 */
export const askStatusScript = `(function(){window.__miniWatch=-1;setTimeout(function(){if(window.__miniWatch<0)window.__miniWatch=0;},4000);
try{var c=new AbortController();fetch(location.href,{credentials:'same-origin',cache:'no-store',signal:c.signal}).then(function(r){window.__miniWatch=r.status;c.abort();},function(){window.__miniWatch=0;});}catch(e){window.__miniWatch=0;}return true;})()`;
export const readStatusScript = "(typeof window.__miniWatch==='number'?window.__miniWatch:0)";

// ---------------------------------------------------------------- what is kept, and the verdict

export interface WatchKept {
  url: string; title: string; text: string; revision?: string;
  /** Beside what the action keeps for everyone: this part is the watch's own. */
  watch: {
    v: 1; rule: string; at: number;
    /** The words were on the page at the last look. */
    present?: boolean;
    told: { id: string; at: number }[];
    /** The last looks, newest last: "1" told, "0" nothing. */
    log: string;
    /** What the first of two readings found, until the second. */
    maybe?: string[];
  };
}

export function readKept(raw: unknown): WatchKept | null {
  const k = raw as WatchKept | null | undefined, w = k?.watch;
  if (!k || typeof k !== "object" || typeof k.url !== "string" || typeof k.text !== "string" || !w || w.v !== 1 || typeof w.rule !== "string" || typeof w.at !== "number") return null;
  return {
    url: k.url, title: typeof k.title === "string" ? k.title : "", text: k.text.slice(0, MAX_WATCH_TEXT),
    watch: {
      v: 1, rule: w.rule, at: w.at, ...(typeof w.present === "boolean" ? { present: w.present } : {}),
      told: Array.isArray(w.told) ? w.told.filter((t) => t && typeof t.id === "string" && typeof t.at === "number").slice(-MAX_TOLD) : [],
      log: typeof w.log === "string" ? w.log.replace(/[^01]/g, "").slice(-6) : "",
      ...(Array.isArray(w.maybe) ? { maybe: w.maybe.filter((x) => typeof x === "string").slice(0, MAX_MAYBE) } : {}),
    },
  };
}

export type Verdict =
  /** The page as it is now was kept; from here on it is compared. */
  | "first"
  | "same"
  /** Something changed: look once more (`confirm`) before it counts. */
  | "maybe"
  | "found"
  /** Found, and it keeps being found: the watch should ask for a word instead. */
  | "noisy";
export interface Judged {
  verdict: Verdict; keep: WatchKept; line?: string; present?: boolean;
  /** The page reads as it did: nothing to make sure of before it is kept. */
  asBefore?: true;
}

const noisy = (look: WatchLook, log: string): boolean => (look === "any" ? log.endsWith("111") : log.split("1").length - 1 >= 3);

export function judge(kept: WatchKept | null, page: WatchPage, ask: WatchAsk, now: number): Judged {
  const text = page.text.slice(0, MAX_WATCH_TEXT);
  const rule = `${ask.look}|${fold(ask.words)}`;
  const present = ask.look === "any" ? undefined : hasWords(text, ask.words);
  const base = { url: page.url, title: plain(page.title, 200), text };
  const seen = present === undefined ? {} : { present };
  if (!kept || kept.watch.rule !== rule) return { verdict: "first", keep: { ...base, watch: { v: 1, rule, at: now, ...seen, told: [], log: "" } }, ...seen };

  const { maybe, ...was } = kept.watch;
  const told = was.told.filter((t) => now - t.at < TOLD_MS);
  /** Nothing to tell: this reading is what the next one is compared with. */
  const same = (): Judged => ({ verdict: "same", keep: { ...base, watch: { ...was, at: now, ...seen, told, log: `${was.log}0`.slice(-6) } }, ...seen });
  const hold = (ids: string[]): Judged => ({ verdict: "maybe", keep: { ...kept, watch: { ...was, maybe: ids.slice(0, MAX_MAYBE) } }, ...seen });
  const tell = (line: string, ids: string[]): Judged => {
    const log = `${was.log}1`.slice(-6), much = noisy(ask.look, log);
    return { verdict: much ? "noisy" : "found", line, keep: { ...base, watch: { ...was, at: now, ...seen, told: [...told, ...ids.map((id) => ({ id, at: now }))].slice(-MAX_TOLD), log: much ? "" : log } }, ...seen };
  };

  if (present !== undefined) {
    if (present === was.present) return { ...same(), asBefore: true };
    if (!ask.confirm || !maybe) return hold([present ? "in" : "out"]);
    if (present !== (ask.look === "appears")) return same();
    const line = present ? lineWith(text, ask.words) : undefined;
    const shown = line && fold(line) !== fold(ask.words) ? `: ${quote(line)}` : "";
    return tell(present ? `${quote(ask.words)} is on the page now${shown}` : `${quote(ask.words)} is no longer on the page`, []);
  }

  const known = new Set(told.map((t) => t.id));
  const all = watchChanges(kept.text, text).map((change) => ({ change, id: changeId(change) }));
  const fresh = all.filter((c) => !known.has(c.id));
  if (!fresh.length) return all.length ? same() : { ...same(), asBefore: true };
  if (!ask.confirm || !maybe) return hold(all.map((c) => c.id));
  const first = new Set(maybe);
  const both = fresh.filter((c) => first.has(c.id));
  // A line drawn anew on every load leaves its old words "gone" in both readings, with other new words in each.
  const drawnAnew = all.filter((c) => c.change.kind === "added" && !first.has(c.id)).length;
  const gone = both.filter((c) => c.change.kind === "removed").length;
  const real = gone && gone <= drawnAnew ? both.filter((c) => c.change.kind !== "removed") : both;
  return real.length ? tell(changesLine(real.map((c) => c.change)), real.map((c) => c.id)) : same();
}
