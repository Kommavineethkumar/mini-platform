// "open budget", "go to library", "find budget note": a sentence that names something in Mini, read as what to look for. The
// verb in front only says that the person wants to get to it, and a word for its kind ("note", "file") says which of the things
// of that name is meant. Pure: leadUse.ts gives it the palette's rows and puts what it makes into the list.
import { calmRows } from "../../state/calmRows";
import type { CrossHit } from "../../state/crossSearch";
import { groupByKind, heldBy, isOtherWord, pinCommandTitleMatch, prepareTokens, rankItems, titleMatch, type PaletteItem, type PaletteKind, type Scope, type UsageCounts } from "../../state/rank";
import { fold, hasWords } from "../../state/words";
import { ALIAS_GROUP_KEY, ASKED_GROUP_KEY, NAMED_GROUP_KEY } from "../picker/rows";
import { liftNamed } from "../picker/named";
import type { PaletteGroup } from "./bar";
import { WORDS_GROUP_KEY } from "./barWords";
import { LINK_GROUP_KEY } from "./linkRow";
import { PASTED_GROUP_KEY } from "./pasteCall";
import { PINNED_GROUP_KEY } from "./pins";

export interface Lead {
  /** `go` and `open` name a place or a thing; `find` may also be about what is written in it. `none`: only a kind was said. */
  verb: "go" | "open" | "find" | "none";
  /** What is left to look for. */
  words: string;
  /** The same with the word for its kind, which may as well be part of a name ("task manager"). */
  full: string;
  /** The kinds that were asked for, best first, and the word that said so. */
  kinds?: readonly PaletteKind[];
  kindWord?: string;
  /** Long, or worded like something to ask: only a thing that is called all of it counts. */
  strict: boolean;
}

const VERBS: readonly (readonly [RegExp, Lead["verb"]])[] = [
  [/^(?:go|switch|jump|take\s+me)\s+to\s+/i, "go"],
  [/^(?:open(?:\s+up)?|launch|bring\s+up)\s+/i, "open"],
  [/^where(?:['’]?s|\s+is|\s+are|\s+did\s+i\s+(?:put|save|leave))\s+/i, "go"],
  [/^(?:show(?:\s+me)?|find|search(?:\s+for)?|look\s+for|looking\s+for)\s+/i, "find"],
];

const KIND_WORDS: readonly (readonly [string, readonly PaletteKind[]])[] = [
  ["note", ["note", "notebook"]], ["task card ticket", ["task", "capital"]], ["file", ["file", "recent", "document"]], ["folder", ["folder"]],
  ["doc document", ["document", "file", "recent", "note", "notebook"]], ["pdf", ["document", "file"]], ["event meeting appointment", ["event"]],
  ["bookmark", ["bookmark"]], ["tab", ["tab"]], ["site website", ["tab", "bookmark", "teampage", "history"]], ["chat conversation", ["chat"]], ["recipe", ["recipe"]],
  ["routine", ["routine"]], ["session", ["live", "session"]], ["bot", ["bot"]], ["app", ["app", "sysapp"]], ["setting", ["setting"]], ["page", ["notebook", "view", "setting", "tab", "teampage"]],
];
const KINDS = new Map(KIND_WORDS.flatMap(([words, kinds]) => words.split(" ").flatMap((w) => [[w, kinds], [`${w}s`, kinds]] as const)));

/** These begin something to ask for or to make, not the name of a thing that is here. */
const ASKED_FOR = /^(?:an?|some|any|new|in|me|us|out|someone|somebody|something|anything|everything|ways?|the\s+(?:best|cheapest|nearest|closest|latest|web|internet)|web|google|online)(?:\s|$)/i;
/** A sentence, more than a name. */
const SENTENCE = /(?:^|\s)(?:who|what|when|where|why|how|which|whether|if|and|or|then|that|for|to|with|you|your|i|me|can|should|please|near|good|best|cheap)(?=\s|$)/i;
const MAKES = /^(?:new|create|make|add|write|save|start|delete|remove|send|share|ask|tell|remind|in|an?|my|the|this|every|all|take|quick)\s/i;
const CALLED = /^(?:called|named|titled|about)$/i;
const MAX_WORDS = 8, NAME_WORDS = 3;

/** What was typed, as something to get to; null for an ordinary search and for a real question or request. */
export function readLead(typed: string): Lead | null {
  const said = typed.trim().replace(/\s+/g, " ");
  if (/\n/.test(typed.trim()) || said.length > 120) return null;
  const hit = VERBS.map(([re, verb]) => ({ m: re.exec(said), verb })).find((x) => x.m);
  const verb = hit?.verb ?? "none";
  let rest = hit?.m ? said.slice(hit.m[0].length) : said;
  // "where is the budget?" asks for a place here; any other question is one.
  if (/^where/i.test(said)) rest = rest.replace(/\s*\?$/, "");
  if (/[?!:]$|\?/.test(rest) || (verb === "none" && MAKES.test(rest))) return null;
  rest = rest.replace(/^me\s+(?=(?:the|my|our)\s)/i, "").replace(verb === "none" ? /^$/ : /^(?:the|my|our)\s+(?!(?:best|cheapest|nearest|closest|latest|web|internet)\b)/i, "");
  if (!rest || ASKED_FOR.test(rest)) return null;
  const words = rest.split(" ");
  if (words.length > MAX_WORDS) return null;
  const kind = kindIn(words, verb !== "none");
  if (verb === "none" && !kind) return null;
  const left = kind ? kind.left.join(" ") : rest;
  if (left.length < 2 || !/[\p{L}\p{N}]/u.test(left)) return null;
  return { verb, words: left, full: rest, ...(kind ? { kinds: kind.kinds, kindWord: kind.word } : {}), strict: SENTENCE.test(left) || left.split(" ").length > NAME_WORDS };
}

function kindIn(words: readonly string[], first: boolean): { kinds: readonly PaletteKind[]; word: string; left: string[] } | null {
  if (words.length < 2) return null;
  const last = words[words.length - 1] ?? "", at = KINDS.get(last.toLowerCase());
  if (at) {
    const left = words.slice(0, -1);
    if (left.length > 1 && /^(?:in|from)$/i.test(left[left.length - 1] ?? "")) left.pop();
    return { kinds: at, word: last, left };
  }
  const word = words[0] ?? "", front = first ? KINDS.get(word.toLowerCase()) : undefined;
  if (!front) return null;
  const left = words.slice(1);
  if (left.length > 1 && CALLED.test(left[0] ?? "")) left.shift();
  return { kinds: front, word, left };
}

// ---------------------------------------------------------------- its rows

const EACH_MAX = 3, GROUPS_MAX = 4;
const LED = "led:";
export const isLedGroup = (g: Pick<PaletteGroup, "key">): boolean => !!g.key?.startsWith(LED);

export interface Led {
  groups: PaletteGroup[];
  /** The words they were found by, when a slip was forgiven. */
  instead: string | null;
}
const NOTHING: Led = { groups: [], instead: null };

export interface LedFrom {
  all: PaletteItem[];
  scope: Scope;
  usage?: UsageCounts;
  /** What the apps found for `lead.words`, and how it becomes rows. */
  found: readonly CrossHit[];
  rows: (hits: readonly CrossHit[]) => PaletteItem[];
}

/** A keyword of more words than this is a description. */
const KEYWORD_WORDS = 3;
/** The words are in its name or its keywords, and not only in the line under it or in what is said about it. */
const goesBy = (i: PaletteItem, words: string): boolean => isOtherWord(i, words) || hasWords(words, [i.title, ...(i.keywords ?? []).filter((k) => k.split(/\s+/).length <= KEYWORD_WORDS)]);

/** Rows of Mini's own that are called or known by `words`, never those that only mention them. */
function called(items: PaletteItem[], words: string, from: LedFrom, found: readonly CrossHit[]): { rows: PaletteItem[]; found: CrossHit[]; by: string; instead: string | null } {
  const calm = calmRows([rankItems(items, words, from.scope, EACH_MAX, from.usage)], words, found);
  const by = calm.instead ?? words, tokens = prepareTokens(by);
  return { rows: (calm.lists[0] ?? []).filter((i) => heldBy(i, tokens) === "named" && goesBy(i, by)), found: calm.found, by, instead: calm.instead };
}

/** What the sentence names, in the groups and the order that its words alone would have. */
export function ledRows(lead: Lead, from: LedFrom): Led {
  const { kinds } = lead;
  const mine = called(kinds ? from.all.filter((i) => kinds.includes(i.kind)) : from.all, lead.words, from, from.found);
  const says = (title: string, by = mine.by) => Math.max(titleMatch(by, title), titleMatch(lead.full, title));
  // A place or a thing goes by its name; only a search may be about what is in it, and only for a word or two.
  const least = lead.strict ? 2 : lead.verb === "find" ? 0 : 1;
  let rows = mine.rows.filter((i) => !lead.strict || says(i.title) >= 2);
  let found = mine.found.filter((h) => says(h.title, h.close) >= least);
  if (kinds && found.some((h) => kinds.includes(h.kind))) found = found.filter((h) => kinds.includes(h.kind));
  // To open is not to run: an action stands here only when nothing else has the name.
  if (lead.verb !== "find" && (found.length || rows.some((i) => i.kind !== "action"))) rows = rows.filter((i) => i.kind !== "action");
  // "meeting notes" may be the name itself, so what is called all of it goes before what only shares the first word.
  const named = (h: CrossHit) => titleMatch(lead.full, h.title);
  const groups = capped(rows, from.rows([...found].sort((a, b) => named(b) - named(a))), mine.by);
  // The word for a kind may be part of the name: "task manager", "app store".
  const whole = kinds && lead.verb !== "none" ? called(from.all, lead.full, from, []) : null;
  const names = whole && !whole.instead ? whole.rows.filter((i) => i.kind !== "action" || lead.verb === "find") : [];
  if (!names.length) return groups.length ? { groups, instead: mine.instead } : NOTHING;
  const first = capped(names, [], lead.full), have = new Set(names.map((i) => i.id));
  const more = groups.map((g) => ({ ...g, items: g.items.filter((i) => !have.has(i.id)) })).filter((g) => g.items.length);
  const best = Math.max(0, ...more.flatMap((g) => g.items.map((i) => says(i.title))));
  const after = best === 3 || best > titleMatch(lead.full, first[0]?.items[0]?.title ?? "");
  return { groups: (after ? [...more, ...first] : [...first, ...more]).slice(0, GROUPS_MAX), instead: mine.instead && more.length ? mine.instead : null };
}

function capped(rows: PaletteItem[], found: PaletteItem[], by: string): PaletteGroup[] {
  const groups: PaletteGroup[] = groupByKind([...rows, ...found]), pinned = pinCommandTitleMatch(groups, by);
  return liftNamed(pinned, by, pinned !== groups).slice(0, GROUPS_MAX).map((g) => ({ ...g, key: `${LED}${g.key ?? g.kind}`, items: g.items.slice(0, EACH_MAX) }));
}

// ---------------------------------------------------------------- where they stand

/** Groups that stand for exactly what was typed. */
const FIRST: ReadonlySet<string> = new Set([ALIAS_GROUP_KEY, ASKED_GROUP_KEY, NAMED_GROUP_KEY, LINK_GROUP_KEY, PASTED_GROUP_KEY, WORDS_GROUP_KEY, PINNED_GROUP_KEY, "address"]);
const isFirst = (g: PaletteGroup): boolean => g.kind === "calc" || g.kind === "quicklink" || FIRST.has(g.key ?? "");
/** Rows that are always offered, whatever was typed. */
const OFFERED: ReadonlySet<string> = new Set(["verb", "agent", "web"]);

/** The last group that has the words just as they were typed, when it says them better than the rows that were read into them; -1 when none does. */
export function typedBetter(groups: readonly PaletteGroup[], led: Led, lead: Lead, typed: string): number {
  const best = led.groups[0]?.items[0], mine = best ? Math.max(titleMatch(led.instead ?? lead.words, best.title), titleMatch(lead.full, best.title)) : 0;
  const ids = new Set(led.groups.flatMap((g) => g.items.map((i) => i.id))), tokens = prepareTokens(typed);
  let at = -1, most = 0;
  groups.forEach((g, i) => {
    if (OFFERED.has(g.kind) || isFirst(g)) return;
    for (const it of g.items) {
      if (ids.has(it.id) && titleMatch(typed, it.title) < 3) continue;
      const n = Math.max(titleMatch(typed, it.title), heldBy(it, tokens) === "named" ? 2 : 0);
      if (n > most) { most = n; at = i; }
    }
  });
  return most === 3 || (most === 2 && mine < 3) ? at : -1;
}

/** Puts them above everything that is only offered, and under a row that has the words as typed. */
export function placeLed(groups: PaletteGroup[], led: Led, lead: Lead, typed: string): PaletteGroup[] {
  if (!led.groups.length) return groups;
  const better = typedBetter(groups, led, lead, typed);
  const ids = new Set(led.groups.flatMap((g) => g.items.map((i) => i.id)));
  const kept = better < 0 ? null : groups[better];
  // The group that says it better keeps all its rows; everywhere else a row is listed once.
  const own = new Set(kept?.items.map((i) => i.id));
  const mine = led.groups.map((g) => ({ ...g, items: g.items.filter((i) => !own.has(i.id)) })).filter((g) => g.items.length);
  const rest = groups.map((g) => (g === kept ? g : { ...g, items: g.items.filter((i) => !ids.has(i.id)) })).filter((g) => g.items.length);
  const after = kept ? rest.indexOf(kept) + 1 : rest.findIndex((g) => !isFirst(g));
  return after < 0 ? [...rest, ...mine] : [...rest.slice(0, after), ...mine, ...rest.slice(after)];
}

/** The sentence as openNow.ts reads it, without what it does not know: "find the budget" is "open budget" there. */
export const goWords = (lead: Lead): string => `${lead.verb === "go" ? "go to" : "open"} ${fold(lead.words)}${lead.kindWord ? ` ${lead.kindWord}` : ""}`;
