// Finding what the team did, not what a thing is called: "what Priya shared last week", "from Priya", "canvases Sam changed today",
// "handed to me", "what did we decide about pricing". This file reads the phrase and picks what fits it from what the window holds
// already (`TeamIndex.events`, teamFind.ts), so typing asks nobody anything. Pure; frame/palette/byTeam.ts says it in rows.
//
// Only a whole phrase counts, and a name counts only when it is somebody's here. What this person changed is byTime.ts's ("what did
// I change yesterday"), and somebody's tasks are people.ts's. English only.
import { OTHER, spanOf, type ByTimeReading, type TimeSpan } from "./byTime";
import { nameMatch } from "./people";
import type { TeamEvent, TeamIndex } from "./teamFind";
import { fold, variantsOf, wordsIn } from "./words";

/** `others`: any teammate. `all`: this person too. */
export type TeamWho = { who: "others" | "all" | "me" } | { who: "people"; ids: readonly string[]; names: readonly string[] };
/** `shared`: put in front of the team, on its shelf, by an app's own Share or by handing it over. */
export type TeamWhat = "any" | "shared" | "handed" | "changed" | "said" | "decided";
export interface ByTeam {
  by: TeamWho;
  what: TeamWhat;
  /** Handed to whom. */
  to?: TeamWho;
  app?: { ids: readonly string[]; name: string };
  /** Words its name, or a decision, has to hold as well. */
  words: string;
  span: TimeSpan | null;
  /** The words may as well be a title: shown only when something is found. */
  quiet?: true;
  /** Who it was is what is asked ("who changed the launch plan"): each person's own part of an item is listed. */
  each?: true;
}
/** Who and what a phrase may name here. */
export interface TeamKnown {
  people: ReadonlyMap<string, string>;
  apps: readonly { id: string; name: string }[];
  me: string | undefined;
}

const LONGEST = 90, WORDS_MOST = 5, TIME_WORDS = 5;
const OTHERS = "(?:the |my |our )?team|(?:my |our |the )?(?:teammates|colleagues)|others|someone|somebody|anyone|anybody|people", ALL = "we|everyone|everybody", ME = "i|me";
const VERB: readonly [TeamWhat, string, string][] = [
  // what it is, as said of someone ("Priya shared"), as said of a thing ("shared by Priya")
  ["shared", "share[sd]?|kept|(?:put|kept) on the (?:team )?shelf", "shared|kept|put on the (?:team )?shelf"],
  ["handed", "hand(?:s|ed)?(?: over)?|pass(?:es|ed)?(?: on)?|gave|give[sn]?", "handed(?: over)?|passed(?: on)?|given"],
  ["changed", "change[sd]?|edit(?:s|ed)?|update[sd]?|touch(?:ed)?", "changed|edited|updated"],
  // Not "wrote": what Priya wrote is as likely a note of hers as a comment.
  ["said", "say|says|said|comment(?:s|ed)?(?: on)?|mention(?:s|ed)?|discuss(?:es|ed)?|talk(?:s|ed)?", "said|mentioned|discussed"],
  ["decided", "decide[sd]?|agree[sd]?(?: on)?", "decided|agreed(?: on)?"],
  ["any", "do|did|done|doing|up to|work(?:ed|ing)? on", ""],
];
const HELPS = "(?:(?:has|have|had|is|was|are|were|been|just|recently|lately) )*";
/** Words that stand for any item. */
const ANY = /^(?:(?:what|which|whatever|everything|anything|something|things?|stuff|items?|work|new|latest|recent|shared|the|all|any|that|of|is|was|are|were|has|have|had|did|been|got)(?: |$))+$/;
const ASKS = /^(?:what|which|whatever|everything|anything|things|stuff|items)(?: |$)/;
/** What a person's things are called when they are what the person did. */
const DEEDS: readonly [TeamWhat, RegExp][] = [["changed", /^(?:recent |latest )?(?:changes|edits|updates)$/], ["decided", /^(?:recent |latest )?decisions$/], ["said", /^(?:recent |latest )?comments$/], ["shared", /^(?:shares|shared (?:items|things|stuff|work))$/]];

const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const without = (s: string, re: RegExp): string => s.replace(re, "").trim();

/** The names that may stand for someone, as one pattern: whole, or a whole part of one. */
function namesPattern(people: Iterable<string>): string {
  const out = new Set<string>();
  for (const name of people) {
    const whole = fold(name).trim();
    if (whole.length > 1) out.add(whole);
    whole.split(/[\s-]+/).forEach((p, i) => { if (p.length > (i ? 2 : 1)) out.add(p); });
  }
  return [...out].sort((a, b) => b.length - a.length).map(escaped).join("|");
}

interface Grammar { who: (words: string) => TeamWho | null; active: RegExp; passive: RegExp; from: RegExp; owned: RegExp; decisions: RegExp }
let made: { known: TeamKnown; g: Grammar } | null = null;
function grammarOf(known: TeamKnown): Grammar {
  if (made?.known === known) return made.g;
  const names = namesPattern(known.people.values()), anyone = [ALL, OTHERS, ME, names].filter(Boolean).join("|");
  const who = (words: string): TeamWho | null => {
    const is = (p: string): boolean => new RegExp(`^(?:${p})$`).test(words);
    // Someone called "People" or "Others" is still found by the rest of their name.
    if (is(ME)) return { who: "me" };
    if (is(`${ALL}|us`)) return { who: "all" };
    if (is(OTHERS)) return { who: "others" };
    const found = [...known.people].filter(([, name]) => nameMatch(words, { name }) === 3);
    if (!found.length) return null;
    return found.length === 1 && found[0]?.[0] === known.me ? { who: "me" } : { who: "people", ids: found.map(([id]) => id), names: found.map(([, name]) => name) };
  };
  const did = VERB.map(([, v]) => v).join("|"), was = VERB.map(([, , v]) => v).filter(Boolean).join("|"), to = `(?: (?:with|to|for) (?<to>us|${anyone}))?`;
  const g: Grammar = {
    who,
    active: new RegExp(`^(?:(?<head>.+?) )??(?:(?:that|which) )?(?:(?:did|has|have|had|was|is|are|were) )?(?<by>${anyone}) ${HELPS}(?<verb>${did})(?: (?<given>${[ME, "us", names].filter(Boolean).join("|")})|${to})$`),
    passive: new RegExp(`^(?:(?<head>.+?) )??(?:(?:that|which) )?${HELPS}(?<verb>${was})${to}(?: by (?<by>${anyone}))?$`),
    from: new RegExp(`^(?:(?<head>.+?) )??(?:from|by) (?<by>${anyone})$`),
    owned: new RegExp(`^(?<by>${anyone})'s? (?<head>.+)$`),
    decisions: /^(?:the |our )?(?<team>team )?(?<kind>decisions|comments|discussions)$/,
  };
  made = { known, g };
  return g;
}

type Thing = Pick<ByTeam, "app" | "words"> & { quiet?: true };
/** An app by its name, also said as several of its things ("canvases", "trip"). */
function appOf(words: string, known: TeamKnown): ByTeam["app"] | null {
  const same = new Set([words, ...variantsOf(words), words.replace(/e?s$/, "")]);
  const found = known.apps.filter((a) => { const n = fold(a.name); return same.has(n) || variantsOf(n).includes(words); });
  return found[0] ? { ids: found.map((a) => a.id), name: found[0].name } : null;
}
/** Words that end by saying which app: "launch in notes". */
function inApp(words: string, known: TeamKnown): Thing {
  const m = /^(.+) in (?:the )?(.+)$/.exec(words), app = m?.[2] ? appOf(m[2], known) : null;
  return m?.[1] && app ? { app, words: m[1] } : { words };
}
/** Which things: any, an app's, or those with these words in their name. Null: it begins like something to do. */
function thingOf(text: string, known: TeamKnown): Thing | null {
  const s = without(text, /^(?:(?:the|all|any|my|new|latest|recent|which|what) )+/);
  if (!s || ANY.test(`${text} `.trimEnd())) return { words: "" };
  if (OTHER.test(s)) return null;
  const plain = without(without(s, /(?:^| )(?:items|things|stuff|work)$/), /^(?:in|on) (?:the )?/), app = appOf(plain, known);
  if (!plain) return { words: "" };
  if (app) return { app, words: "" };
  const parts = plain.split(" "), last = parts.length > 1 ? appOf(parts.at(-1) ?? "", known) : null, words = (last ? parts.slice(0, -1) : parts).join(" ");
  return parts.length > WORDS_MOST + 1 ? null : { ...(last ? { app: last } : {}), words, quiet: true };
}

type Read = Omit<ByTeam, "span">;
const verbOf = (said: string, at: 1 | 2): TeamWhat => VERB.find((v) => v[at] && new RegExp(`^(?:${v[at]})$`).test(said))?.[0] ?? "any";

/** The phrase without its time. `timed`: it has one. */
function readCore(line: string, timed: boolean, known: TeamKnown): Read | null {
  const g = grammarOf(known);
  let s = without(line, /^(?:show|find|list|see|get) (?:me )?/), app: ByTeam["app"] | undefined;
  const place = /^(.+) (?:in|on) (?:the )?(.+)$/.exec(s), there = place?.[2] ? appOf(place[2], known) : null;
  if (place?.[1] && there) { s = place[1]; app = there; }
  /** The read, unless the words name an app twice or begin like something else. */
  const read = (by: TeamWho | null, what: TeamWhat, head: string | undefined, to?: TeamWho | null): Read | null => {
    const t = head ? thingOf(head, known) : { words: "" };
    if (!by || !t || (app && t.app)) return null;
    return { by, what, ...(to ? { to } : {}), ...(app ?? t.app ? { app: app ?? t.app } : {}), words: t.words, ...("quiet" in t ? { quiet: true as const } : {}) };
  };
  const others: TeamWho = { who: "others" };

  const whose = g.decisions.exec(s);
  if (whose) return whose.groups?.team || timed ? { by: { who: "all" }, what: whose.groups?.kind === "decisions" ? "decided" : "said", ...(app ? { app } : {}), words: "" } : null;

  const a = g.active.exec(s)?.groups;
  if (a?.by && a.verb) {
    const what = verbOf(a.verb, 1), by = g.who(a.by), given = a.given ?? a.to, to = given ? g.who(given) : null;
    if (!by || (given && !to)) return null;
    // What this person did or changed is read by byTime.ts, from the apps themselves.
    if ((by.who === "me" || by.who === "all") && (what === "any" || what === "changed")) return null;
    // Everyone here sees what is shared, so whom it was shared with says nothing; a name there asks for more than is known.
    if (what !== "handed") return to?.who === "people" || (given && what !== "shared") ? null : read(by, what, a.head);
    return read(by, what, a.head, to?.who === "me" || to?.who === "people" ? to : null);
  }
  const p = g.passive.exec(s)?.groups;
  if (p?.verb) {
    const what = verbOf(p.verb, 2), to = p.to ? g.who(p.to) : null, by = p.by ? g.who(p.by) : what === "decided" ? { who: "all" as const } : others;
    const asked = !!p.head && ASKS.test(p.head);
    if (!by || (p.to && !to) || (by.who === "me" && what === "changed")) return null;
    // "Shared" and "changed today" alone are words like any other; "changed today" is what this person changed.
    if (!p.by && !p.to && !asked && !(timed && (what === "shared" || what === "decided")) && !(what === "shared" && / ?recently /.test(` ${s} `))) return null;
    // "What Ravi shared", and nobody here is called Ravi.
    if (asked && !p.by && thingOf(p.head ?? "", known)?.words) return null;
    if (what === "handed") return p.by || p.to ? read(by, what, p.head, to?.who === "me" || to?.who === "people" ? to : null) : null;
    return to?.who === "people" || (to && what !== "shared") ? null : read(by, what, p.head);
  }
  const f = g.from.exec(s)?.groups;
  if (f?.by) { const by = g.who(f.by); return by && by.who !== "me" ? read(by.who === "all" ? others : by, "any", f.head) : null; }
  const o = g.owned.exec(s)?.groups;
  if (o?.by && o.head && !/^(?:i|me|we)$/.test(o.by)) {
    const deed = DEEDS.find(([, re]) => re.test(o.head ?? "")), by = g.who(o.by);
    if (by?.who === "me") return null;
    if (deed) return read(by, deed[0], undefined);
    // "Sam's tasks", "Sam's email": people.ts.
    return /(?:^| )(?:tasks|todos|to-dos|e-?mail(?: address)?|phone|number|birthday)$/.test(o.head) ? null : read(by, "any", o.head);
  }
  return null;
}

/** "Who said pricing", "where did we discuss the launch", "did anyone mention the budget": the words are what was said. */
const SPOKEN = /^(?:who (?:said|mentioned|talked about|asked about|commented on)|(?:where|when) (?:did|have) (?:we|the team|anyone|anybody|someone|somebody) (?:decide(?:d)? (?:on|about)|discuss(?:ed)?|talk(?:ed)? about|mention(?:ed)?|sa(?:y|id))|(?:did|has|have) (?:anyone|anybody|someone|somebody|we) (?:say|said|mention(?:ed)?|discuss(?:ed)?|talk(?:ed)? about|ask(?:ed)? about)) (?:anything about |something about |about )?(.+)$/;

/** "Who changed the launch plan", "who has worked on budget", "who shared the logo with me". */
const WHOSE = new RegExp(`^who(?:'s|s)? ${HELPS}(${VERB.filter(([w]) => w !== "said" && w !== "decided").map(([, v]) => v).join("|").replace("do|did|done|doing|up to|", "")}) (.+)$`);
/** "Who do I ask about pricing", "who knows about the launch plan". */
const WHOM = /^(?:who(?:m)? (?:(?:do|can|could|should) (?:i|we) (?:ask|talk to|speak to)|to ask|to talk to|knows(?: (?:the most|most|more|anything|something))?) (?:about|on)) (.+)$/;
function readWho(what: TeamWhat, rest: string, r: ByTimeReading, known: TeamKnown): ByTeam | null {
  for (const { rest: thing, span } of times(rest, r)) {
    const named = thing.replace(/ (?:with|to) (?:me|us|the team)$/, ""), place = inApp(named, known), t = place.app ? place : named ? thingOf(named, known) : null;
    // "Who shared this" and "who changed anything" name no item.
    if (t && (t.words || t.app) && !/^(?:this|that|it|these|those)$/.test(t.words)) return { by: { who: "all" }, what, ...(t.app ? { app: t.app } : {}), words: t.words.replace(/^(?:the|our|my) /, ""), span, each: true };
  }
  return null;
}

/** "What did I miss", "what's new from Priya", "what happened to the launch plan". "What's new" alone is Mini's own news. */
const MISSED = /^(?:(?:show me |tell me )?what (?:did|have) (?:i|we) miss(?:ed)?|catch me up)(?: (?:in|on|with) (.+))?$/;
const NEWS = /^(?:what(?:'s|s| is| was) new|anything new|any news|what(?:'s|s| has| is)? (?:happened|happening)) (from|with|in|on|to|about) (.+)$/;
function readNews(line: string, r: ByTimeReading, known: TeamKnown): ByTeam | null {
  for (const { rest, span } of times(line, r)) {
    const all: ByTeam = { by: { who: "others" }, what: "any", words: "", span }, missed = MISSED.exec(rest), news = missed ? null : NEWS.exec(rest);
    const about = missed?.[1] ?? news?.[2];
    if (missed && !about) return all;
    if (!about) continue;
    const by = grammarOf(known).who(about);
    if (by) return by.who === "me" ? null : by.who === "all" ? all : { ...all, by };
    // "New from" is only ever somebody.
    const t = news?.[1] === "from" ? null : thingOf(about, known);
    if (t && (t.app || t.words) && !/^(?:this|that|it|these|those|me)$/.test(t.words)) return { ...all, ...(t.app ? { app: t.app } : {}), words: t.words.replace(/^(?:the|our) /, "") };
  }
  return null;
}

/** What a typed line asks of the team's items, or null when it is a search like any other. */
export function readByTeam(typed: string, r: ByTimeReading, known: TeamKnown): ByTeam | null {
  const line = fold(typed).trim().replace(/\s+/g, " ").replace(/[?.!]+$/, "").trim();
  if (line.length < 4 || line.length > LONGEST || !line.includes(" ")) return null;
  const spoken = SPOKEN.exec(line)?.[1];
  if (spoken) {
    for (const { rest, span } of times(spoken, r)) if (rest && rest.split(" ").length <= WORDS_MOST) return { by: { who: "all" }, what: "said", ...inApp(rest, known), span };
    return null;
  }
  // Whom to ask is whoever had a hand in it: nobody's knowledge is guessed at, and the heading says what is listed.
  const askAbout = WHOM.exec(line)?.[1];
  if (askAbout) return readWho("any", askAbout, r, known);
  const news = readNews(line, r, known);
  if (news) return news;
  const whose = WHOSE.exec(line);
  if (whose?.[1] && whose[2]) return readWho(verbOf(whose[1], 1), whose[2], r, known);
  const about = /^(.+?) (?:about|called|named|titled) (.+)$/.exec(line);
  const plain = readTimed(line, r, known);
  if (plain || !about?.[1] || !about[2] || about[2].split(" ").length > WORDS_MOST + TIME_WORDS) return plain;
  // "decided about pricing last week": the time is the end of the words then.
  const base = (what: string): ByTeam | null => { const b = readTimed(what, r, known) ?? readTimed(`${what} recently`, r, known); return b && !b.words ? b : null; };
  for (const { rest, span } of times(about[2], r)) {
    if (!rest) continue;
    const b = base(about[1]) ?? (span || /^(?:the |our )?(?:decisions|comments|discussions)$/.test(about[1]) ? readCored(about[1], true, known) : null);
    if (b && !(b.span && span)) return { ...b, ...(b.app ? { words: rest } : inApp(rest, known)), span: span ?? b.span };
  }
  return null;
}
const readCored = (line: string, timed: boolean, known: TeamKnown): ByTeam | null => { const c = readCore(line, timed, known); return c && { ...c, span: null }; };

/** The line with the words that name a time taken off its end, the most of them first, then the line as it is. */
function* times(line: string, r: ByTimeReading): Generator<{ rest: string; span: TimeSpan | null }> {
  const t = line.split(" ");
  for (let i = Math.max(0, t.length - TIME_WORDS); i < t.length; i++) {
    const tail = t.slice(i).join(" "), link = /^(?:from|on|in|during|over|since|within) /.exec(tail)?.[0] ?? "", span = spanOf(tail.slice(link.length), r);
    if (!span || span.from > r.now) continue;
    yield { rest: t.slice(0, i).join(" "), span: link === "since " ? { from: span.from, to: r.now + 1, said: { ...span.said, prep: "since" } } : span };
  }
  yield { rest: line, span: null };
}
function readTimed(line: string, r: ByTimeReading, known: TeamKnown): ByTeam | null {
  for (const { rest, span } of times(line, r)) {
    const core = rest ? readCore(rest, !!span, known) : null;
    if (core) return { ...core, span };
  }
  return null;
}

// ---------------------------------------------------------------- what fits it

/** What apps and Mini say was done when something was put in front of others. */
const SHARED = /^(?:shared|handed|put it on the team shelf)\b/;
function isWho(w: TeamWho, id: string, me: string | undefined): boolean {
  if (w.who === "people") return w.ids.includes(id);
  return w.who === "all" || (id === me) === (w.who === "me");
}
function fits(b: ByTeam, e: TeamEvent, me: string | undefined, words: readonly string[]): boolean {
  const did = b.what === "any" || (b.what === "shared" ? e.did === "kept" || e.did === "handed" || (e.did === "changed" && !!e.words?.some((w) => SHARED.test(w))) : e.did === b.what);
  if (!did || !isWho(b.by, e.by.id, me) || (b.to && !(e.to && isWho(b.to, e.to.id, me)))) return false;
  if (b.span && (e.at < b.span.from || e.at >= b.span.to)) return false;
  if (b.app && !b.app.ids.includes(e.item.appId)) return false;
  if (!e.item.title && !e.decision) return false;
  if (!words.length) return true;
  const has = wordsIn(`${e.item.title} ${e.decision?.text ?? ""}`);
  return words.every((w) => has.some((h) => h.startsWith(w) || variantsOf(w).includes(h)));
}

/** What fits, the newest first: each item once with the last that was done with it, or each decision when those are asked for. */
export function findByTeam(b: ByTeam, index: TeamIndex, me: string | undefined): TeamEvent[] {
  const out: TeamEvent[] = [], seen = new Set<string>(), words = wordsIn(b.words);
  for (const e of index.events) {
    const id = b.each ? `${e.item.id} ${e.by.id}` : b.what === "decided" ? `${e.item.id} ${e.decision?.id ?? ""}` : e.item.id;
    if (seen.has(id) || !fits(b, e, me, words)) continue;
    seen.add(id);
    out.push(e);
  }
  return out;
}
/** Changes from before this phrase's time may be gone from the room, so what is found may not be all. */
export const mayMiss = (b: ByTeam, index: TeamIndex): boolean => index.changesFrom !== undefined && b.what !== "decided" && b.what !== "handed" && b.what !== "said" && (b.span?.from ?? 0) < index.changesFrom;

/** The phrase to offer when this one found nothing, without its time, app and words; null when it has none of them. */
export function widerTeam(b: ByTeam): { typed: string; says: string } | null {
  if (!b.span && !b.app && !b.words) return null;
  if (b.each) {
    // The same without its time, else whatever anybody did with it.
    const it = b.words || b.app?.name || "", did = { any: "worked on", shared: "shared", handed: "handed over", changed: "changed", said: "discussed", decided: "decided" }[b.what];
    return b.span ? { typed: `who ${did} ${it}`, says: "who did at any time" } : b.what === "any" ? null : { typed: `who worked on ${it}`, says: "everyone who did something with it" };
  }
  const name = b.by.who === "people" ? b.by.names[0] : undefined, to = b.to?.who === "me" ? "me" : b.to?.who === "people" ? b.to.names[0] : "";
  if (to) return { typed: `handed to ${to}`, says: `everything handed to ${to === "me" ? "you" : to}` };
  if (name) return { typed: `from ${name}`, says: `everything from ${name}` };
  if (b.what === "decided") return { typed: "team decisions", says: "all decisions" };
  if (b.what === "said") return { typed: "team comments", says: "all discussions" };
  return b.by.who === "me" ? { typed: "what I shared", says: "everything you shared" } : { typed: "from the team", says: "everything from the team" };
}

/** The words to look for in everything the team said, which only the team's Portal can answer: null when the phrase asks for something else. */
export const inWhatWasSaid = (b: ByTeam): string | null => (b.quiet || !(b.what === "said" || (b.what === "decided" && b.words)) ? null : b.words.replace(/^(?:the|our|my|a|an) (?=.)/, ""));
