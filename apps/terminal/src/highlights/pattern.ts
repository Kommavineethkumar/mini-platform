// Can a person's pattern be run on what a program prints? A JavaScript regular expression cannot be stopped once it runs, and some take
// longer than the universe has when a line almost matches. So a pattern is read here first, and one whose ways to match a line could
// multiply is refused. It reads carefully rather than cleverly: a few harmless patterns are refused too, and each refusal says why.
//
// Each part of a pattern is an item: which characters it can take, whether it can take none, and `w`, the logarithm of how many ways it
// can end on one and the same text. Two items multiply only when the first can also take what the second one starts with, all the way
// across what stands between them: `\d+:\d+` cannot (a colon is no digit), `.*a.*b` can.

/** Letters of a line that are searched. A pattern with more to try gets a shorter line. Its cost stays below `ln(tries)`. */
export const LINE_MAX = 2000;
const LENGTHS = [LINE_MAX, 1000, 500, 300, 200] as const;
const TRIES = Math.log(1e7);
const FREE = Math.log(LINE_MAX);
/** Groups that repeat a fixed number of times are written out; past this there is no telling. */
const ITEMS_MAX = 400;
/** A handful of ways: words to choose from, a number of three digits. */
const SOME = Math.log(60);

export type Checked = { ok: true; /** How much of a line to search. */ line: number } | { ok: false; why: string };

/** The characters below 128 as bits, and three more bits: other spaces, ſ and K (which count as s and k in any case), all the rest. */
type Chars = bigint;
const ONE = BigInt(1), NONE = BigInt(0), GAPS = ONE << BigInt(128), TWINS = ONE << BigInt(129), REST = ONE << BigInt(130), OTHER = GAPS | TWINS | REST, ALL = (REST << ONE) - ONE;
const bit = (code: number): Chars => (code < 128 ? ONE << BigInt(code) : code === 0x17f || code === 0x212a ? TWINS : /\s/.test(String.fromCodePoint(Math.min(code, 0x10ffff))) ? GAPS : REST);
function span(a: number, z: number): Chars {
  let s = z > 127 ? OTHER : NONE;
  for (let c = a; c <= Math.min(z, 127); c++) s |= bit(c);
  return s;
}
const DIGIT = span(48, 57), WORD = DIGIT | span(65, 90) | span(97, 122) | bit(95), SPACE = span(9, 13) | bit(32) | GAPS;
const not = (s: Chars): Chars => (ALL & ~s) | REST;
const ANY = not(bit(10));

/** `fixed`: from one place it can end at one place only. `sure`: one text can be taken by it in one way only. */
interface Item { set: Chars; /** What it can start with. */ first: Chars; w: number; empty: boolean; fixed: boolean; sure: boolean }

class No extends Error {}
const no = (why: string): never => { throw new No(why); };
export const WHY = {
  nested: "A repeat inside a repeat can take too long. Use one repeat, such as a+ in place of (a+)+.",
  choices: "Choices that start alike inside a repeat can take too long. Take one out, or take away the repeat.",
  back: "References to an earlier group, such as \\1, can take too long.",
  look: "Repeats inside or after a look-ahead or look-behind can take too long.",
  much: "This pattern has too many open repeats and could take too long. Use fewer, or say more exactly what is between them.",
  flags: "Settings inside a pattern, such as (?i), are not supported. Use Match case instead.",
  big: "This pattern is too large.",
} as const;

class Reader {
  private at = 0;
  constructor(private readonly s: string, private readonly fold: boolean) {}
  private get c(): string { return this.s[this.at] ?? ""; }
  private take(t: string): boolean { if (!this.s.startsWith(t, this.at)) return false; this.at += t.length; return true; }

  all(): Item[] { const items = this.choice(); if (this.at < this.s.length) no(WHY.big); return items; }

  /** a|b|c up to a closing bracket or the end. */
  private choice(): Item[] {
    const ways = [this.sequence()];
    while (this.take("|")) ways.push(this.sequence());
    if (ways.length === 1) return ways[0]!;
    // How many of them could start on the same character.
    const starts = ways.map((x) => firstOf(x));
    const alike = Math.max(...starts.map((a) => starts.filter((b) => b & a).length), 1);
    return [{ set: union(ways.flat()), first: starts.reduce((a, b) => a | b, NONE), w: Math.log(alike) + Math.max(...ways.map(cost)), empty: ways.some(canBeEmpty), fixed: alike === 1 && ways.every((x) => x.length > 0 && x.every((i) => i.fixed)), sure: alike === 1 && ways.every(clear) }];
  }

  private sequence(): Item[] {
    const out: Item[] = [];
    while (this.at < this.s.length && this.c !== "|" && this.c !== ")") {
      const { items, look } = this.atom();
      const q = this.quantifier();
      if (!q) { out.push(...items); } else {
        if (look) no(WHY.look);
        out.push(...repeat(items, q.min, q.max));
      }
      if (out.length > ITEMS_MAX) no(WHY.big);
    }
    return out;
  }

  private quantifier(): { min: number; max: number } | null {
    const m = /^(?:([*+?])|\{(\d{1,6})(?:(,)(\d{1,6})?)?\})\??/.exec(this.s.slice(this.at, this.at + 20));
    if (!m) return null;
    this.at += m[0].length;
    if (m[1]) return { min: m[1] === "+" ? 1 : 0, max: m[1] === "?" ? 1 : Infinity };
    const min = Number(m[2]);
    return { min, max: m[3] ? (m[4] ? Number(m[4]) : Infinity) : min };
  }

  private one(set: Chars): { items: Item[]; look: false } { const s = this.fold ? folded(set) : set; return { items: [{ set: s, first: s, w: 0, empty: false, fixed: true, sure: true }], look: false }; }

  private atom(): { items: Item[]; look: boolean } {
    const ch = this.c;
    this.at++;
    if (ch === "^" || ch === "$") return { items: [], look: false };
    if (ch === ".") return this.one(ANY);
    if (ch === "[") return this.one(this.klass());
    if (ch === "\\") {
      if (this.c === "b" || this.c === "B") { this.at++; return { items: [], look: false }; }
      return this.one(this.escape());
    }
    if (ch !== "(") return this.one(bit(ch.codePointAt(0)!));
    let look = false;
    if (this.take("?")) {
      if (this.take(":")) { /* a plain group */ }
      else if (this.take("=") || this.take("!") || this.take("<=") || this.take("<!")) look = true;
      else if (this.take("<")) { const end = this.s.indexOf(">", this.at); this.at = end < 0 ? this.s.length : end + 1; }
      else no(WHY.flags);
    }
    const items = this.choice();
    if (!this.take(")")) no(WHY.big);
    if (!look) return { items, look };
    if (cost(items) > SOME) no(WHY.look);
    return { items: [], look };
  }

  /** What follows a backslash. */
  private escape(): Chars {
    const ch = this.c;
    this.at++;
    switch (ch) {
      case "d": return DIGIT; case "D": return not(DIGIT);
      case "w": return WORD; case "W": return not(this.fold ? folded(WORD) : WORD);
      case "s": return SPACE; case "S": return not(SPACE);
      case "t": return bit(9); case "n": return bit(10); case "v": return bit(11); case "f": return bit(12); case "r": return bit(13); case "0": return bit(0);
      case "p": case "P": { const m = /^\{[^}]*\}/.exec(this.s.slice(this.at)); this.at += m?.[0].length ?? 0; return ALL; }
      case "c": this.at++; return ALL;
      case "x": case "u": { const m = /^(?:\{[0-9a-f]+\}|[0-9a-f]{2,4})/i.exec(this.s.slice(this.at)); this.at += m ? (m[0][0] === "{" ? m[0].length : ch === "x" ? 2 : 4) : 0; return m ? bit(parseInt(m[0].replace(/[{}]/g, "").slice(0, ch === "x" ? 2 : 6), 16)) : ALL; }
      case "k": return no(WHY.back);
      default: return /[1-9]/.test(ch) ? no(WHY.back) : bit(ch.codePointAt(0) ?? 128);
    }
  }

  private klass(): Chars {
    const inverse = this.take("^");
    let set = NONE, some = false; // `some`: a few of the characters past 127, not a whole kind of them
    while (this.at < this.s.length && this.c !== "]") {
      const a = this.member();
      if (this.c === "-" && this.s[this.at + 1] !== "]" && this.at + 1 < this.s.length && a.code !== null) {
        this.at++;
        const z = this.member();
        set |= z.code === null ? a.set | z.set | bit(45) : span(a.code, z.code);
        some ||= (z.code ?? 0) > 127;
      } else { set |= a.set; some ||= (a.code ?? 0) > 127; }
    }
    this.at++;
    // Letters are folded first: [^a] with any case leaves out both.
    return inverse ? not(this.fold ? folded(set) : set) | (some ? OTHER : NONE) : set;
  }
  private member(): { set: Chars; code: number | null } {
    const ch = this.s.codePointAt(this.at)!;
    if (ch === 92) {
      this.at++;
      if (this.take("b")) return { set: bit(8), code: 8 };
      const from = this.at, set = this.escape(), text = this.s.slice(from, this.at);
      if (/^[dDwWsSpP]/.test(text)) return { set, code: null };
      for (let c = 0; c < 128; c++) if (set === bit(c)) return { set, code: c };
      return { set, code: 128 };
    }
    this.at += ch > 0xffff ? 2 : 1;
    return { set: bit(ch), code: ch };
  }
}

/** Both cases of every letter. */
function folded(s: Chars): Chars {
  let out = s | (s & TWINS ? bit(115) | bit(107) : NONE);
  for (let c = 65; c <= 90; c++) if (out & (bit(c) | bit(c + 32))) out |= bit(c) | bit(c + 32);
  return out & (bit(115) | bit(107)) ? out | TWINS : out;
}
const union = (items: readonly Item[]): Chars => items.reduce((a, i) => a | i.set, NONE);
const canBeEmpty = (items: readonly Item[]): boolean => items.every((i) => i.empty);
function firstOf(items: readonly Item[]): Chars {
  let s = NONE;
  for (const i of items) { s |= i.first; if (!i.empty) return s; }
  return s;
}
const lnFactorial = (n: number): number => { let s = 0; for (let i = 2; i <= n; i++) s += Math.log(i); return s; };

/** The dearest run of items that can trade characters among themselves. */
function cost(items: readonly Item[]): number {
  const best: number[] = [];
  let top = 0;
  items.forEach((to, j) => {
    let before = 0;
    if (to.w > 0) {
      for (let i = j - 1; i >= 0; i--) {
        const from = items[i]!;
        if (from.w > 0 && from.set & to.first && best[i]! > before && reaches(items, i, j)) before = best[i]!;
      }
    }
    best.push(before + to.w);
    top = Math.max(top, before + to.w);
  });
  return top;
}
const reaches = (items: readonly Item[], i: number, j: number): boolean => { const { set } = items[i]!; for (let k = i + 1; k < j; k++) { const m = items[k]!; if (!m.empty && !(m.first & set)) return false; } return true; };

/** Every text in one way: no part is in doubt, and no two parts can trade characters. */
const clear = (items: readonly Item[]): boolean => items.every((i) => i.sure) && cost(items) <= Math.max(0, ...items.map((i) => i.w));

/** It starts with a character that nothing else in it can take, so where each round starts is never in doubt: (?:/[\w-]+)+ */
function marked(items: readonly Item[]): boolean {
  const [head, ...rest] = items;
  return !!head && head.fixed && !head.empty && rest.every((i) => !(i.set & head.set)) && clear(items);
}

function repeat(items: Item[], min: number, max: number): Item[] {
  if (!items.length || max === 0) return [];
  const set = union(items), first = firstOf(items), plain = items.every((i) => i.fixed);
  // Many times over counts as without end.
  const open = max === Infinity || max - min > 64;
  if (open) {
    if (canBeEmpty(items)) no(WHY.nested);
    if (!plain && !marked(items)) no(items.some((i) => !i.sure && i.w < SOME) ? WHY.choices : WHY.nested);
    return [{ set, first, w: FREE, empty: min === 0, fixed: false, sure: true }];
  }
  if (max > 1 && items.length * max > ITEMS_MAX) no(WHY.big);
  if (plain && items.length === 1) return [{ set, first, w: Math.log(max - min + 1), empty: min === 0, fixed: max === min, sure: true }];
  const out: Item[] = [];
  for (let n = 0; n < max; n++) {
    if (n < min) { out.push(...items); continue; }
    // May be there or not: one more way to go on.
    out.push({ set, first, w: Math.LN2 + cost(items), empty: true, fixed: false, sure: clear(items) });
  }
  return out;
}

/** Choices whose first characters all differ take one way each, so they may repeat: (?:foo|bar)+ */
export function checkPattern(source: string, matchCase: boolean): Checked {
  try { new RegExp(source, "u"); }
  catch (e) { return { ok: false, why: plainError(e) }; }
  try {
    const w = cost(new Reader(source, !matchCase).all());
    // What is open costs one line length each time, and so does where a match starts; each comes after the one before it, which halves
    // the ways of two and leaves a sixth of those of three.
    const opens = Math.floor(w / FREE + 1e-9), rest = w - opens * FREE;
    const line = LENGTHS.find((l) => (opens + 1) * Math.log(l) - lnFactorial(opens + 1) + rest <= TRIES);
    return line ? { ok: true, line } : { ok: false, why: WHY.much };
  } catch (e) {
    if (e instanceof No) return { ok: false, why: e.message };
    return { ok: false, why: WHY.big };
  }
}

function plainError(e: unknown): string {
  const said = e instanceof Error ? e.message : "";
  if (/unterminated group|unmatched '?\)|missing \)/i.test(said)) return "A round bracket is open or closed once too often.";
  if (/character class|unterminated.*class|lone quantifier brackets/i.test(said)) return "A bracket is not closed. To look for the bracket itself, put \\ before it.";
  if (/nothing to repeat/i.test(said)) return "There is nothing before a *, + or ? to repeat. To look for the sign itself, put \\ before it.";
  if (/\\ at end/i.test(said)) return "A \\ at the end needs something after it.";
  if (/invalid escape/i.test(said)) return "A \\ stands before a letter that it means nothing for.";
  if (/invalid group/i.test(said)) return WHY.flags;
  return "This is not a complete pattern yet.";
}
