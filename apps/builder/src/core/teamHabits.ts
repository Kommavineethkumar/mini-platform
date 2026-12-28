// What a team's apps have in common besides its rules (docs/design/builder-team-apps.md, "The team's words and colour"): what the team
// calls things ("job", never "task" or "ticket"), and one of the soft colours for the apps made there. In the same room as the rules
// (teamRules.ts), under the same terms: an entry is its writer's own, and anyone who may write there can take it out.
//
// Everything stays in the workspace or project it was written in. What Builder suggests is read only from the apps that were shown to
// that team, which everyone there can open; never from a person's own apps. Nothing is kept until somebody presses it.
import type { CollabEntry } from "@mini/types";
import { applyStyle, type Hex, readStyle, type Style } from "./app/look";
import { otherWords, tableKind, vagueKind } from "./app/recordKinds";
import { tablesOf } from "./app/records";
import { runnableScripts, stripComments } from "./app/sharedData";
import type { AppMark } from "./appIcon";
import { isRecord, line, newId, ownerOf } from "./teamText";
import type { HouseStyle } from "./vibe/styles";

/** A few words are kept to; a dictionary is read by no one. */
export const MAX_TEAM_WORDS = 12;
export const MAX_TEAM_WORD = 30;
const MAX_NOT = 4;

/** The soft colours that a plan picks from (app/design.ts names the same), by what a person calls them. */
export const SOFT_PALETTE: readonly { hex: Hex; name: string }[] = [
  { hex: "#e2603f", name: "Coral" }, { hex: "#c9820e", name: "Amber" }, { hex: "#2f9e58", name: "Green" }, { hex: "#12948a", name: "Teal" }, { hex: "#1a86b5", name: "Ocean" }, // style-ok: colours for the generated apps, not Mini
  { hex: "#2b7be9", name: "Sky" }, { hex: "#5b66e8", name: "Indigo" }, { hex: "#7a5be0", name: "Violet" }, { hex: "#d6568f", name: "Pink" }, // style-ok: colours for the generated apps, not Mini
];
export const colourName = (hex: string | undefined): string => SOFT_PALETTE.find((c) => c.hex === hex)?.name ?? "";

export interface TeamWord { id: string; say: string; not: readonly string[]; by: string; mine: boolean; at: number; waiting?: true }
export type Called = Pick<TeamWord, "say" | "not">;
export interface TeamHabits {
  /** What the team calls things, oldest first. */
  calls(): TeamWord[];
  addCall(say: string, not: readonly string[]): Promise<void>;
  dropCall(id: string): Promise<void>;
  /** The colour of apps made here, as whoever chose last chose it. Undefined: each app has its own. */
  colour(): { hex: Hex; by: string; at: number } | undefined;
  setColour(hex: Hex | ""): Promise<void>;
}
export interface CallValue { v: 1; say: string; not: string[]; by: string }
export interface ColourValue { v: 1; colour: Hex | ""; by: string }

const CALL_ID = /^calls~[a-z0-9]{1,40}~[^~]{1,80}$/;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** One word or a short name: letters, digits and what joins them. Anything else could be read as more than a word. */
export function cleanWord(raw: unknown): string {
  const text = line(raw, 200).replace(/[^\p{L}\p{M}\p{N} '’&/-]+/gu, " ").replace(/\s+/g, " ").trim();
  return /[\p{L}\p{N}]/u.test(text) && text.length <= MAX_TEAM_WORD ? text : "";
}
const cleanNot = (raw: unknown, say: string): string[] => {
  const out: string[] = [];
  for (const r of Array.isArray(raw) ? raw : []) { const w = cleanWord(r); if (w && !same(w, say) && !out.some((x) => same(x, w))) out.push(w); }
  return out.slice(0, MAX_NOT);
};
/** "task, ticket or to-do" as a person types it. */
export const splitWords = (text: string): string[] => text.split(/[,;\n]|\s+or\s+/i).map((w) => w.trim()).filter(Boolean);

export function readHabit(id: string, raw: unknown): CallValue | ColourValue | undefined {
  if (!isRecord(raw) || raw.v !== 1) return undefined;
  const by = line(raw.by, 60);
  if (id.startsWith("colour~")) return raw.colour === "" || colourName(String(raw.colour)) ? { v: 1, colour: raw.colour as Hex | "", by } : undefined;
  const say = cleanWord(raw.say);
  return say ? { v: 1, say, not: cleanNot(raw.not, say), by } : undefined;
}

interface Room { entries(): CollabEntry<unknown>[]; update(id: string, value: CallValue | ColourValue): Promise<unknown>; remove(id: string): Promise<unknown> }
interface Here { room: Room; me: string; called: string; run(work: () => Promise<unknown>): Promise<void> }

export function teamHabits({ room, me, called, run }: Here): TeamHabits {
  const who = (e: CollabEntry<unknown>, by: string) => (e.by === me ? "You" : by || "A teammate");
  /** Every entry that counts, by the word it is about; two people can add the same one at the same moment. */
  const all = () => room.entries().flatMap((e): TeamWord[] => {
    const v = CALL_ID.test(e.id) && ownerOf(e.id) === e.by ? readHabit(e.id, e.value) as CallValue | undefined : undefined;
    return v ? [{ id: e.id, say: v.say, not: v.not, by: who(e, v.by), mine: e.by === me, at: e.at, ...(e.pending ? { waiting: true as const } : {}) }] : [];
  }).sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const calls = () => {
    const out: TeamWord[] = [];
    for (const w of all()) {
      const had = out.find((x) => same(x.say, w.say));
      if (had) had.not = cleanNot([...had.not, ...w.not], had.say);
      // Said the other way round by somebody else: the first one stands.
      else if (!out.some((x) => x.not.some((n) => same(n, w.say)))) out.push({ ...w, not: w.not.filter((n) => !out.some((x) => same(x.say, n))) });
    }
    return out.slice(0, MAX_TEAM_WORDS);
  };
  return {
    calls,
    async addCall(raw, other) {
      const say = cleanWord(raw), not = cleanNot(other, say), now = calls();
      if (!say) { if (line(raw, 200)) throw new Error(`Use a word or a short name, up to ${MAX_TEAM_WORD} letters.`); return; }
      const taken = now.find((w) => w.not.some((n) => same(n, say)));
      if (taken) throw new Error(`The team says “${taken.say}” and not “${say}”. Remove that first.`);
      const both = not.find((n) => now.some((w) => same(w.say, n)));
      if (both) throw new Error(`“${both}” is one of the team's words. Remove it first.`);
      const had = now.find((w) => same(w.say, say));
      if (had && not.every((n) => had.not.some((x) => same(x, n)))) return;
      if (!had && now.length >= MAX_TEAM_WORDS) throw new Error(`${MAX_TEAM_WORDS} words is the most a team keeps. Remove one first.`);
      const old = all().filter((w) => same(w.say, say));
      await run(() => room.update(`calls~${newId()}~${me}`, { v: 1, say, not: cleanNot([...(had?.not ?? []), ...not], say), by: called }));
      for (const w of old) await run(() => room.remove(w.id));
    },
    async dropCall(id) {
      const it = all().find((w) => w.id === id);
      // With the same word by someone else, which would take its place.
      if (it) for (const w of all()) if (same(w.say, it.say)) await run(() => room.remove(w.id));
    },
    colour() {
      const last = room.entries().filter((e) => e.id === `colour~team~${e.by}`).flatMap((e) => { const v = readHabit(e.id, e.value) as ColourValue | undefined; return v ? [{ hex: v.colour, by: who(e, v.by), at: e.at }] : []; }).sort((a, b) => b.at - a.at)[0];
      return last?.hex ? { ...last, hex: last.hex } : undefined;
    },
    setColour: (hex) => (hex && !colourName(hex) ? Promise.resolve() : run(() => room.update(`colour~team~${me}`, { v: 1, colour: hex, by: called }))),
  };
}

const orList = (xs: readonly string[]): string => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`);
/** "Say job, not task or ticket" */
export const callLine = (w: Called): string => `Say ${w.say}${w.not.length ? `, not ${orList(w.not)}` : ""}`;

// ---------------------------------------------------------------- in an app

/** The style of new apps with the team's colour. Only Mini standard leaves the colour open: a style that an admin set has its own. */
export const inTeamColour = (house: HouseStyle, colour: Hex | undefined): HouseStyle => (house.fit && colour ? { ...house, tint: colour } : house);
/** Whether an app could have the team's colour: it is drawn by Mini, in no style that says otherwise, and has another one. */
export function takesColour(html: string, colour: Hex | undefined): boolean {
  const s = colour ? readStyle(html) : null;
  return Boolean(s?.soft && (!s.of || s.of === "mini") && s.accent !== colour);
}
export const withColour = (html: string, colour: Hex | undefined): string => (colour && takesColour(html, colour) ? applyStyle(html, { ...readStyle(html) as Style, accent: colour }) : html);

const plain = (html: string): string => html.replace(/<[^>]*>/g, " ").replace(/&[a-z#0-9]+;/gi, " ");
const STRINGS = /"((?:\\.|[^"\\\n])*)"|'((?:\\.|[^'\\\n])*)'|`((?:\\.|[^`\\])*)`/g;
/** What of a script's text is there for people: it starts as a sentence does, or runs on for a few words. Names in the code do neither. */
const forPeople = (s: string): boolean => /^\s*[\p{Lu}\p{Lo}]/u.test(s) || /^[^{};=#.[\]<>|_]*$/.test(s) && (/^\s|\s$/.test(s) || s.trim().split(/\s+/).length >= 3);

/** Everything the app may show in words, as well as it can be told without running it. */
export function shownWords(html: string): string {
  const out: string[] = tablesOf(html).flatMap((t) => [t.one, t.many, ...t.fields.map((f) => f.label ?? f.name.replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2"))]);
  const page = html.replace(/<!--[\s\S]*?-->/g, " ").replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, " ");
  for (const m of page.matchAll(/\s(?:placeholder|title|aria-label|alt)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) out.push(m[1] ?? m[2] ?? "");
  out.push(plain(page));
  for (const m of stripComments(runnableScripts(html)).matchAll(STRINGS)) {
    const raw = (m[1] ?? m[2] ?? m[3] ?? "").replace(/\$\{[^{}]*\}/g, " ").replace(/\\n/g, " ").replace(/\\(.)/g, "$1");
    for (const a of raw.matchAll(/\s(?:placeholder|title|aria-label|alt)=(?:"([^"]*)"|'([^']*)')/gi)) out.push(a[1] ?? a[2] ?? "");
    // Markup in a script: each piece between two tags is one text.
    const parts = /<[a-z/]/i.test(raw) ? raw.split(/<[^>]*>/).filter((p) => p.trim()) : [raw].filter(forPeople);
    out.push(...parts);
  }
  return out.join(" \n ");
}
const escaped = (w: string) => w.trim().replace(/[.*+?^${}()|[\]\\/]/g, "\\$&").replace(/\s+/g, "\\s+");
const saidIn = (text: string, w: string): boolean => {
  const end = /[^aeiou]y$/i.test(w) ? `(?:${escaped(w.slice(0, -1))}(?:y|ies))` : `(?:${escaped(w)}(?:e?s)?)`;
  return new RegExp(`(?<![\\p{L}\\p{N}_-])${end}(?![\\p{L}\\p{N}_-])`, "iu").test(text);
};

/** The words an app shows that the team says otherwise: `{ say: "job", said: "task" }`. */
export function otherwise(html: string, calls: readonly Called[]): { say: string; said: string }[] {
  if (!calls.some((c) => c.not.length)) return [];
  const text = shownWords(html);
  return calls.flatMap((c) => c.not.filter((n) => saidIn(text, n) && !saidIn(c.say, n)).map((said) => ({ say: c.say, said })));
}
/** Whether an ask is about the word itself: "call them tickets", "a button “Task”". Then the person gets that word. */
export const asksFor = (ask: string, w: string): boolean =>
  new RegExp(`(?:["“”'‘’«»]\\s*|\\b(?:call(?:ed)?(?:\\s+(?:it|them|this|these|each|one))?|named?|titled?|label(?:led|ed)?|rename\\b.{0,60}\\bto|the words?|say)\\s+(?:an?\\s+|the\\s+)?["“'‘]?)${escaped(w)}(?:e?s)?(?![\\p{L}\\p{N}])`, "iu").test(ask);
/** What a finished app is read for once more: each a sentence that should be true of it. */
export const wordChecks = (html: string, calls: readonly Called[], ask: string): string[] =>
  otherwise(html, calls).filter((o) => !asksFor(ask, o.said)).slice(0, 3)
    .map((o) => `Its screens say "${o.say}" and never "${o.said}" for the same thing (only what people read; the names of tables, fields and saved keys stay as they are).`);
/** "This app says task where Garden says job." */
export function otherwiseLine(team: string, found: readonly { say: string; said: string }[]): string {
  const [a, ...more] = found;
  return a ? `This app says ${a.said} where ${team} says ${a.say}${more.length ? `, and ${more.length} more` : ""}.` : "";
}

// ---------------------------------------------------------------- what the team's apps already do

const MIN_APPS = 2, MAX_OFFERS = 3;
export interface WordOffer extends Called { apps: number }

/** Words worth agreeing on, from the pages of the apps the team was shown, oldest first: what two apps have in common, and what one calls by a name that has others. */
export function wordOffers(pages: readonly string[], calls: readonly Called[]): WordOffer[] {
  const kinds = new Map<string, Map<string, { word: string; apps: number }>>();
  for (const html of pages) {
    const seen = new Set<string>();
    for (const t of tablesOf(html)) {
      const kind = tableKind(t), word = cleanWord(t.one.toLowerCase());
      if (!kind || !word || vagueKind(kind) || seen.has(kind)) continue;
      seen.add(kind);
      const words = kinds.get(kind) ?? new Map<string, { word: string; apps: number }>(), w = words.get(word) ?? { word, apps: 0 };
      w.apps += 1; words.set(word, w); kinds.set(kind, words);
    }
  }
  const known = (w: string) => calls.some((c) => same(c.say, w) || c.not.some((n) => same(n, w)));
  return [...kinds].flatMap(([kind, words]): (WordOffer & { differ: boolean })[] => {
    // The one that most apps use; the earlier one where that is even (a Map keeps the order).
    const all = [...words.values()].sort((a, b) => b.apps - a.apps), say = all[0]?.word ?? "", apps = all.reduce((n, w) => n + w.apps, 0);
    const not = [...new Set([...all.slice(1).map((w) => w.word), ...otherWords(kind)])].filter((w) => !same(w, say)).slice(0, 2);
    return (apps >= MIN_APPS || not.length) && ![say, ...not].some(known) ? [{ say, not, apps, differ: all.length > 1 }] : [];
  }).sort((a, b) => Number(b.differ) - Number(a.differ) || b.apps - a.apps).slice(0, MAX_OFFERS).map(({ differ: _, ...o }) => o);
}

function hueOf(hex: string): number | undefined {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255), max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  if (d < 0.12) return undefined; // grey
  return 60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4);
}
const apart = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
/** The soft colour that most of the team's apps are near, when at least two are and no other has as many. */
export function sharedColour(marks: readonly (AppMark | undefined)[]): { hex: Hex; name: string; apps: number; of: number } | undefined {
  const count = new Map<string, number>();
  for (const m of marks) {
    const hue = m && hueOf(m.colour), near = hue === undefined ? undefined : [...SOFT_PALETTE].sort((a, b) => apart(hueOf(a.hex) ?? 0, hue) - apart(hueOf(b.hex) ?? 0, hue))[0];
    if (near) count.set(near.hex, (count.get(near.hex) ?? 0) + 1);
  }
  const [first, second] = [...count].sort((a, b) => b[1] - a[1]);
  return first && first[1] >= MIN_APPS && first[1] > (second?.[1] ?? 0) ? { hex: first[0] as Hex, name: colourName(first[0]), apps: first[1], of: marks.length } : undefined;
}
