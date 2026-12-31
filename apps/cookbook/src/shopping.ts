// The one shopping list. Each line is a thing to buy, made of parts: what a dish needs or what the person typed. The parts keep
// where they came from, so a line can say what it is for, and a planned dinner is never put on the list twice unnoticed. Pure.
import { addUp, amountText, isUnit, oneKind, sameFamily, type UnitId } from "./amount";
import { costOut, type KnownOf, readKnown, remember, type Says } from "./costs";
import { dayInWords } from "./days";
import { cutTo, type Dish, ingredientsFor } from "./dish";
import { alike, apart, foodKey, type GroupId, GROUPS, guessGroup, isBasic, isGroup, shopName } from "./food";
import { type Ingredient, ONLY_HOW, readAmount, readIngredient } from "./ingredient";

export interface Part {
  n?: number; unit?: UnitId; size?: string;
  /** An amount in the person's own words, when it is not a number: "a big bag". */
  free?: string;
  /** The line it came from, as it read. */
  text: string;
  /** What asked for it: "meal:<id>" or "dish:<id>". Without it, the person. */
  src?: string; dish?: string; day?: string;
  /** On a shared list: who put it there. */
  who?: { id: string; name: string };
}
export interface Line { id: string; name: string; group: GroupId; parts: Part[]; at: number; ticked?: number }
export interface Shopping {
  lines: Record<string, Line>;
  /** Planned dinners whose things were put on the list, also after they were bought and cleared. */
  meals: Record<string, { date: string; serves: number }>;
  /** Groups the person chose for a thing, by its key: they win over the guess. */
  groups: Record<string, GroupId>;
  /** Where things are bought and what they cost, by their key (costs.ts). */
  known: KnownOf;
}
/** One thing that is needed. */
export type Need = Part & { name: string; key: string; group: GroupId };

export const LINES_MAX = 400;
export const THING_MAX = 80;
export const BASICS = ["Salt", "Water", "Oil"];
export const BASICS_MAX = 60;

export const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

// ------------------------------------------------------------------ reading what was kept

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === "string" && v !== "";

function readPart(v: unknown): Part[] {
  if (!isObj(v) || typeof v.text !== "string") return [];
  const n = typeof v.n === "number" && Number.isFinite(v.n) && v.n > 0 ? v.n : undefined;
  return [{
    text: v.text, ...(n ? { n } : {}), ...(n && isUnit(v.unit) ? { unit: v.unit } : {}), ...(n && str(v.size) ? { size: v.size } : {}),
    ...(str(v.free) ? { free: v.free } : {}), ...(str(v.src) ? { src: v.src } : {}), ...(str(v.dish) ? { dish: v.dish } : {}), ...(str(v.day) ? { day: v.day } : {}),
    ...(isObj(v.who) && str(v.who.id) && str(v.who.name) ? { who: { id: v.who.id, name: v.who.name } } : {}),
  }];
}

export function readShopping(v: unknown): Shopping {
  const s = isObj(v) ? v : {}, out: Shopping = { lines: {}, meals: {}, groups: {}, known: readKnown(s.known) };
  for (const l of Array.isArray(s.lines) ? s.lines : []) {
    if (!isObj(l) || !str(l.id) || !str(l.name)) continue;
    out.lines[l.id] = { id: l.id, name: l.name, group: isGroup(l.group) ? l.group : "other", parts: Array.isArray(l.parts) ? l.parts.flatMap(readPart) : [], at: typeof l.at === "number" ? l.at : 0, ...(typeof l.ticked === "number" ? { ticked: l.ticked } : {}) };
  }
  for (const [id, m] of Object.entries(isObj(s.meals) ? s.meals : {})) if (isObj(m) && str(m.date) && typeof m.serves === "number") out.meals[id] = { date: m.date, serves: m.serves };
  for (const [key, g] of Object.entries(isObj(s.groups) ? s.groups : {})) if (isGroup(g)) out.groups[alike(key)] = g;
  return out;
}

export function readBasics(v: unknown): string[] {
  const items = isObj(v) ? v.items : undefined;
  return Array.isArray(items) ? items.filter(str).slice(0, BASICS_MAX) : BASICS;
}

// ------------------------------------------------------------------ what is needed

/** A thing by its name, in the shop's words. */
export function thing(name: string, groups: Shopping["groups"], inTin = false): Pick<Need, "name" | "key" | "group"> {
  const short = cutTo(capital(shopName(name)), THING_MAX), key = foodKey(name);
  return { name: short, key, group: groups[key] ?? guessGroup(short, inTin) };
}

function needOf(i: Ingredient, groups: Shopping["groups"]): Need {
  // For a range the larger number is bought.
  const n = i.amount && (i.amount.max ?? i.amount.min);
  return { ...thing(i.item, groups, i.unit === "tin" || i.unit === "can"), text: i.text, ...(n ? { n } : {}), ...(n && i.unit ? { unit: i.unit } : {}), ...(n && i.size ? { size: i.size } : {}) };
}

/** For so many people what a kitchen always has is not enough: 12 people need a glass of oil, 120 need more than a bottle. */
export const MANY = 20;
const fromTap = (name: string): boolean => foodKey(name).split(" ").at(-1) === "water";

/** What a dish needs for some people, and what is left out: basics the person always has, and what is at home now (`isThere`).
 *  For many people only water from the tap is, because nothing here knows how much of the rest there is. */
export function needsOf(d: Pick<Dish, "name" | "ingredients" | "serves">, servings: number, from: Pick<Part, "src" | "day">, groups: Shopping["groups"], basics: readonly string[], isThere: (name: string) => boolean = () => false): { needs: Need[]; leftOut: string[]; atHome: string[] } {
  const needs: Need[] = [], leftOut: string[] = [], atHome: string[] = [], enough = (name: string): boolean => servings < MANY || fromTap(name);
  for (const i of ingredientsFor(d, servings)) {
    if (i.head) continue;
    const whole = isThere(i.item), split = apart(i.item, basics), sides = split.length > 1 || whole ? split : i.item.split(/\s+(?:and|&)\s+/i), names = whole ? [i.item] : sides.some(isThere) ? sides : split;
    for (const name of names) {
      if (isBasic(name, basics) && enough(name)) leftOut.push(shopName(name).toLowerCase());
      else if (isThere(name) && enough(name)) atHome.push(shopName(name).toLowerCase());
      else needs.push({ ...(names.length > 1 ? { ...thing(name, groups), text: i.text } : needOf(i, groups)), ...from, dish: d.name });
    }
  }
  return { needs, leftOut, atHome };
}

/** Words after a comma that say what the kitchen does with a thing: "cubed", "at room temperature". The shop does not ask. */
const KITCHEN = /^(?:\p{L}+ly )*(?:\p{L}{2,}[a-df-z]ed|cut|torn|beaten|whole|large|medium|small|big|fresh|ripe|optional|boneless|skinless|to|at|plus|in|about|for (?:the )?\p{L}+ing|juice|zest|leaves|skin|rind)\b|\bonly$/iu;
/** Words after a comma that say which one is meant: "blue", "the good one", "for Ana". */
const WHICH = /^(?:the|an?|not|no|any|if|for|from|with|without|or|and|like|same|organic)\b|^(?:(?:dark|light) )?(?:red|blue|green|white|black|yellow|brown|pink|orange|purple|grey|gray)$|^[\d.,]+ ?%/i;

const isKnown = (words: string): boolean => { const i = readIngredient(words); return i.amount !== undefined || guessGroup(shopName(i.item)) !== "other"; };
/** "bread and 6 eggs" are two things. "Salt and vinegar crisps" and "mac and cheese" are one: what follows must be counted, or each side one word we know. */
function atAnd(piece: string): string[] {
  const sides = piece.split(/\s+(?:and|&)\s+/i);
  return sides.length > 1 && sides.every(isKnown) && (sides.slice(1).every((s) => readIngredient(s).amount !== undefined) || sides.every((s) => !/\s/.test(s.trim()))) ? sides : [piece];
}
/** What was typed about a thing without an amount is shown where the amount would be, so that it is not lost: "Milk, the blue one". */
function typedNeed(i: Ingredient, groups: Shopping["groups"]): Need {
  const need = needOf(i.head ? { text: i.text, item: i.text } : i, groups);
  return i.head || need.n || !i.note || KITCHEN.test(i.note) ? need : { ...need, free: i.note };
}

/** "Eggs, 12" and "flour, 700 g + 1 cup", as a copied list has them: an amount alone belongs to the thing before it. */
function withAmounts(pieces: readonly string[]): string[] {
  const out: string[] = [];
  for (const p of pieces) {
    const last = out.at(-1), all = p.split(/\s\+\s/);
    if (last !== undefined && all.every((a) => readAmount(a)) && readIngredient(last).amount === undefined) out.splice(-1, 1, ...all.map((a) => `${a} ${readIngredient(last).item}`)); else out.push(p);
  }
  return out;
}
/** Without the headings of a list that was copied here: "Dairy and eggs" over "- Milk, 2 l". */
const withoutGroups = (lines: readonly string[]): string[] => lines.filter((l, i) => !(GROUPS.some((g) => g.name === l.trim()) && /^\s*-\s/.test(lines[i + 1] ?? "")));

/** What the person typed, one thing on each line or with commas between them: "2 onions", "milk, bread and eggs". */
export function typedNeeds(text: string, groups: Shopping["groups"]): Need[] {
  return withoutGroups(text.split(/\r\n?|\n/)).flatMap((line) => {
    // "paneer, cubed" is one thing, "milk, bread, bin bags" are three.
    const pieces = withAmounts(line.split(/\s*(?:;|,(?!\d{3}\b))\s*/).filter((p) => p.trim())).flatMap(atAnd);
    return pieces.every((p) => !ONLY_HOW.test(readIngredient(p).item) && (isKnown(p) || !KITCHEN.test(p.trim()) && !WHICH.test(p.trim()))) ? pieces : [line];
  }).map(readIngredient).filter((i) => i.text).map((i) => typedNeed(i, groups));
}

// ------------------------------------------------------------------ putting it on the list

export const isLeft = (l: Line): boolean => l.ticked === undefined;
export const linesOf = (s: Shopping): Line[] => Object.values(s.lines);

export interface Put { /** Lines that are new or grew, in order. */ lines: Line[]; fresh: number; already: Line[] }

/** Puts needs on the list. A thing that is still to buy grows; what is ticked is bought, so more of it is a new line.
 *  `before`: the lines before a meal was taken out to be put in again; a thing keeps its line, so who gets it still does. */
export function put(s: Shopping, needs: readonly Need[], newId: () => string, now: number, before: readonly Line[] = []): Put {
  const same = new Map(before.filter((l) => isLeft(l) && !s.lines[l.id]).map((l) => [foodKey(l.name), l.id]));
  const open = new Map(linesOf(s).filter(isLeft).map((l) => [foodKey(l.name), l])), touched = new Map<string, Line>(), already: Line[] = [];
  let fresh = 0;
  needs.forEach(({ name, key, group, ...part }, i) => {
    const was = open.get(key);
    // Typed again without an amount: it says nothing new.
    if (was && !part.src && !part.dish && !part.n && !part.free) { already.push(was); return; }
    const next: Line = was ? { ...was, parts: [...was.parts, part] } : { id: same.get(key) ?? newId(), name, group, parts: [part], at: now + i / 1000 };
    if (!was) fresh++;
    open.set(key, next);
    s.lines[next.id] = next;
    touched.set(next.id, next);
  });
  return { lines: [...touched.values()], fresh, already };
}

/** Takes what one meal or dish asked for off the list again, ticked or not. */
export function takeOut(s: Shopping, src: string): void {
  for (const l of linesOf(s)) {
    if (!l.parts.some((p) => p.src === src)) continue;
    const parts = l.parts.filter((p) => p.src !== src);
    if (parts.length) s.lines[l.id] = { ...l, parts }; else delete s.lines[l.id];
  }
}

/** A line with another name, amount or group, and what is said of where it is bought and its cost. Where it came from stays; an amount set by hand stands for all of it. */
export function changeLine(s: Shopping, l: Line, to: { name?: string; amount?: string; group?: GroupId } & Says): Line {
  const key = foodKey(to.name ?? l.name), group = to.group ?? (to.name === undefined || key === foodKey(l.name) ? l.group : s.groups[key] ?? guessGroup(to.name));
  if (to.group) s.groups[key] = to.group;
  let parts = l.parts;
  if (to.amount !== undefined && to.amount !== lineAmount(l)) {
    const read = to.amount ? readAmount(to.amount) : null, plain = l.parts.filter((p) => p.src || p.dish).map(({ n: _n, unit: _u, size: _s, free: _f, ...rest }) => rest);
    parts = [...plain, { text: [to.amount, (to.name ?? l.name).toLowerCase()].filter(Boolean).join(" "), ...(read ?? (to.amount ? { free: to.amount } : {})) }];
  }
  const next: Line = { ...l, name: to.name ?? l.name, group, parts };
  remember(s.known, next.name, lineAmount(next), to, l.name);
  // Renamed to something that is there already: one line, not two.
  const twin = isLeft(l) ? linesOf(s).find((x) => x.id !== l.id && isLeft(x) && foodKey(x.name) === key) : undefined;
  if (!twin) { s.lines[l.id] = next; return next; }
  delete s.lines[l.id];
  const one: Line = { ...twin, parts: [...twin.parts, ...parts], ...(to.group ? { group: to.group } : {}) };
  s.lines[twin.id] = one;
  return one;
}

// ------------------------------------------------------------------ how it reads

/** The amount of a line: compatible units added, others kept apart ("200 g + 1 cup"). */
export function lineAmount(l: Pick<Line, "parts">): string {
  const sums: { unit?: UnitId; size?: string; parts: { n: number; unit?: UnitId }[] }[] = [];
  for (const p of oneKind(l.parts.flatMap(({ n, unit, size }) => (n ? [{ n, unit, size }] : [])))) {
    const same = sums.find((x) => sameFamily(x.unit, p.unit) && x.size === p.size), one = { n: p.n, ...(p.unit ? { unit: p.unit } : {}) };
    if (same) same.parts.push(one); else sums.push({ unit: p.unit, size: p.size, parts: [one] });
  }
  const said = sums.map((x) => { const all = addUp(x.parts); return amountText({ min: all.n }, all.unit, x.size); });
  return [...said, ...l.parts.flatMap((p) => (p.free ? [p.free] : []))].join(" + ");
}

export const lineText = (l: Line): string => [l.name, lineAmount(l)].filter(Boolean).join(", ");

/** "200 g paneer, cubed: Palak paneer, Thursday" */
export function partText(p: Part, today: string): string {
  const by = p.who?.name ?? "you", dish = p.dish ? `, for ${p.dish}${p.day ? ` (${dayInWords(p.day, today)})` : ""}` : "";
  return `${p.text}${dish}${p.who || !dish ? `, added by ${by}` : ""}`;
}

export interface ItemOut { id: string; name: string; amount: string; ticked: boolean; group: GroupId; for: string[]; /** On a shared list: "Asha got it". */ got?: string; /** And who will, while it is still to buy: "Asha gets it". */ gets?: string; mine?: boolean; /** Where it is bought. */ from?: string; /** What this much of it costs, going by what it cost before. */ cost?: number; currency?: string }
export interface GroupOut { id: GroupId; name: string; items: ItemOut[] }

export const itemOut = (l: Line, today: string, known: KnownOf): ItemOut => ({ id: l.id, name: l.name, amount: lineAmount(l), ...costOut(lineAmount(l), known[foodKey(l.name)]), ticked: !isLeft(l), group: l.group, for: l.parts.map((p) => partText(p, today)) });

/** The list in its groups, in the order they were added, with what is ticked at the end of each group. */
export function groupsOf(s: Shopping, today: string): GroupOut[] {
  const lines = linesOf(s).sort((a, b) => (a.ticked ?? 0) - (b.ticked ?? 0) || a.at - b.at);
  return GROUPS.map((g) => ({ id: g.id, name: g.name, items: lines.filter((l) => l.group === g.id).map((l) => itemOut(l, today, s.known)) })).filter((g) => g.items.length);
}

/** What is still to buy, as text to send or print. */
export function listText(groups: readonly { name: string; items: readonly ItemOut[] }[]): string {
  return groups.map((g) => ({ name: g.name, items: g.items.filter((i) => !i.ticked) })).filter((g) => g.items.length)
    .map((g) => [g.name, ...g.items.map((i) => `- ${[i.name, i.amount].filter(Boolean).join(", ")}`)].join("\n")).join("\n\n");
}

/** Things by name: the whole name, else a part of it. What is still to buy comes first. */
export function findLines(s: Shopping, name: string): Line[] {
  const key = foodKey(name), all = linesOf(s).sort((a, b) => Number(!isLeft(a)) - Number(!isLeft(b)) || a.at - b.at), same = all.filter((l) => foodKey(l.name) === key);
  return same.length ? same : key ? all.filter((l) => foodKey(l.name).includes(key)) : [];
}
