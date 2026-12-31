// Amounts and units: what a number and a unit word mean, which units add up, and how an amount reads. Pure.
//
// Units of one family can be added (grams and kilos; teaspoons, tablespoons and cups), and so can all that say how much room
// something takes: 200 ml and a cup are 440 ml, and all that weighs: 200 g and 8 oz are 427 g. A weight is never turned into one of those: a cup of flour and 200 g of flour
// stay "200 g + 1 cup", because the weight of a cup is anyone's guess.

/** `max` is set for a range, like 2 to 3 cloves. */
export interface Amount { min: number; max?: number }

interface Unit { family: string; /** How many of the family's smallest unit. */ factor: number; one: string; many?: string; words?: string }

const plain = (one: string, many: string, words = ""): Unit => ({ family: one, factor: 1, one, many, words });

/** Unit by its id. `words` are the other ways people write it; `one` and `many` are always understood. */
const UNITS = {
  g: { family: "g", factor: 1, one: "g", words: "gm gms gr grm grms gram grams gramme grammes" },
  kg: { family: "g", factor: 1000, one: "kg", words: "kgs kilo kilos kilogram kilograms" },
  ml: { family: "ml", factor: 1, one: "ml", words: "mls millilitre millilitres milliliter milliliters cc" },
  cl: { family: "ml", factor: 10, one: "cl", words: "centilitre centilitres centiliter centiliters" },
  dl: { family: "ml", factor: 100, one: "dl", words: "decilitre decilitres deciliter deciliters" },
  l: { family: "ml", factor: 1000, one: "l", words: "ltr ltrs litre litres liter liters" },
  oz: { family: "oz", factor: 1, one: "oz", words: "ozs ounce ounces" },
  lb: { family: "oz", factor: 16, one: "lb", words: "lbs pound pounds" },
  tsp: { family: "tsp", factor: 1, one: "tsp", words: "tsps teaspoon teaspoons tl" },
  tbsp: { family: "tsp", factor: 3, one: "tbsp", words: "tbsps tbs tblsp tblsps tablespoon tablespoons el" },
  cup: { family: "tsp", factor: 48, one: "cup", many: "cups", words: "c" },
  floz: { family: "floz", factor: 1, one: "fl oz" },
  pint: plain("pint", "pints", "pt pts"),
  quart: plain("quart", "quarts", "qt qts"),
  tin: { family: "tin", factor: 1, one: "tin", many: "tins" },
  can: { family: "tin", factor: 1, one: "can", many: "cans" },
  packet: { family: "packet", factor: 1, one: "packet", many: "packets", words: "pkt pkts sachet sachets" },
  pack: { family: "packet", factor: 1, one: "pack", many: "packs", words: "package packages pkg pkgs" },
  jar: plain("jar", "jars"),
  bag: plain("bag", "bags"),
  bottle: plain("bottle", "bottles"),
  box: plain("box", "boxes"),
  carton: plain("carton", "cartons"),
  tub: plain("tub", "tubs"),
  block: plain("block", "blocks"),
  loaf: plain("loaf", "loaves"),
  clove: plain("clove", "cloves"),
  pinch: plain("pinch", "pinches"),
  dash: plain("dash", "dashes"),
  drop: plain("drop", "drops"),
  splash: plain("splash", "splashes"),
  handful: plain("handful", "handfuls", "handsful"),
  bunch: plain("bunch", "bunches"),
  sprig: plain("sprig", "sprigs"),
  stalk: plain("stalk", "stalks"),
  stick: plain("stick", "sticks"),
  slice: plain("slice", "slices"),
  rasher: plain("rasher", "rashers"),
  leaf: plain("leaf", "leaves"),
  piece: plain("piece", "pieces", "pc pcs"),
  head: plain("head", "heads"),
  knob: plain("knob", "knobs"),
  ball: plain("ball", "balls"),
  sheet: plain("sheet", "sheets"),
  inch: plain("inch", "inches"),
  cm: plain("cm", "cm"),
} satisfies Record<string, Unit>;

export type UnitId = keyof typeof UNITS;

/** Units that weigh or measure, so a number and the unit alone already say something. */
const MEASURES: ReadonlySet<string> = new Set(["g", "ml", "oz", "tsp", "floz", "pint", "quart", "inch", "cm"]);
/** Things that come in a size: "1 (400 g) tin". */
const CONTAINERS: ReadonlySet<string> = new Set(["tin", "packet", "jar", "bag", "bottle", "box", "carton", "tub", "block", "loaf", "piece", "ball"]);

const WORDS = new Map<string, UnitId>();
for (const [id, u] of Object.entries(UNITS) as [UnitId, Unit][]) for (const w of [u.one, u.many ?? "", ...(u.words ?? "").split(" ")]) if (w) WORDS.set(w, id);

export const isUnit = (v: unknown): v is UnitId => typeof v === "string" && Object.hasOwn(UNITS, v);
export const isMeasure = (id: UnitId): boolean => MEASURES.has(UNITS[id].family);
export const isContainer = (id: UnitId): boolean => CONTAINERS.has(UNITS[id].family);

/** The unit a word means. `T` and `t` are the American short forms for a tablespoon and a teaspoon, and EL and TL the German ones. */
export function readUnit(word: string): UnitId | null {
  const w = word.replace(/\.$/, "");
  if (w === "T") return "tbsp";
  if (w === "t") return "tsp";
  return WORDS.get(w.toLowerCase()) ?? null;
}

// ------------------------------------------------------------------ numbers

const GLYPHS: Record<string, number> = { "½": 1 / 2, "⅓": 1 / 3, "⅔": 2 / 3, "¼": 1 / 4, "¾": 3 / 4, "⅕": 1 / 5, "⅖": 2 / 5, "⅗": 3 / 5, "⅘": 4 / 5, "⅙": 1 / 6, "⅚": 5 / 6, "⅛": 1 / 8, "⅜": 3 / 8, "⅝": 5 / 8, "⅞": 7 / 8 };
const GLYPH = `[${Object.keys(GLYPHS).join("")}]`;
/** How a number may be written: 2 1/2, 2½, ½, 1/2, 1.5, 1,5, 1,000. */
export const NUMBER = `(?:\\d+\\s+\\d+\\s*[/⁄]\\s*\\d+|\\d+\\s*[/⁄]\\s*\\d+|\\d+\\s?${GLYPH}|${GLYPH}|\\d+(?:[.,]\\d+)*)`;
const LARGEST = 100_000;

/** The value of one written number, or null: 1/0, 0 and 1.2.3 say nothing. */
export function readNumber(text: string): number | null {
  const t = text.trim();
  const glyph = t.slice(-1), fraction = /^(?:(\d+)\s+)?(\d+)\s*[/⁄]\s*(\d+)$/.exec(t);
  let n: number;
  if (GLYPHS[glyph]) n = Number(t.slice(0, -1) || 0) + GLYPHS[glyph];
  else if (fraction) n = Number(fraction[1] ?? 0) + Number(fraction[2]) / Number(fraction[3]);
  else if (/^[1-9]\d{0,2}(,\d{3})+$/.test(t)) n = Number(t.replaceAll(",", ""));
  else n = Number(t.replace(",", "."));
  return Number.isFinite(n) && n > 0 && n <= LARGEST ? n : null;
}

const PARTS: readonly [number, string][] = [[0, ""], [1 / 8, "⅛"], [1 / 4, "¼"], [1 / 3, "⅓"], [3 / 8, "⅜"], [1 / 2, "½"], [5 / 8, "⅝"], [2 / 3, "⅔"], [3 / 4, "¾"], [7 / 8, "⅞"], [1, ""]];
const FRIENDLY = [0, 1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4, 1];
/** From here on a part of a whole no longer matters in a kitchen. */
const WHOLE_FROM = 10;
/** How far a friendly number may be from the exact one before a smaller unit says it better. */
const CLOSE = 0.04;

/** The nearest number a measuring spoon or an eye can do: 0.66 is ⅔, 2.52 is 2½, 11.7 is 12, and never less than ⅛. Eighths are for
 *  cups: 1⅛ cups is a cup and two spoons. */
export function friendly(n: number, unit?: UnitId): number {
  if (n >= WHOLE_FROM) return Math.round(n);
  if (n < 3 / 16) return 1 / 8;
  const whole = Math.floor(n), part = n - whole;
  let best = 0;
  for (const v of unit === "cup" && n > 1 ? PARTS.map(([p]) => p) : FRIENDLY) if (Math.abs(v - part) < Math.abs(best - part) - 1e-9) best = v;
  return whole + best || 1 / 4;
}

/** 2.5 as "2½"; other numbers with at most two decimals. */
function numberText(n: number): string {
  const whole = Math.floor(n + 1e-6), part = n - whole;
  const hit = PARTS.find(([v]) => Math.abs(v - part) < 1e-3);
  if (!hit) return String(Math.round(n * 100) / 100);
  return hit[1] ? `${whole || ""}${hit[1]}` : String(whole);
}

// ------------------------------------------------------------------ how an amount reads

const isMetric = (unit: UnitId | undefined): boolean => unit !== undefined && (UNITS[unit].family === "g" || UNITS[unit].family === "ml");
const sayNumber = (n: number, unit: UnitId | undefined): string => (isMetric(unit) ? String(Math.round(n * 100) / 100) : numberText(n));

const unitWord = (unit: UnitId, n: number): string => { const u: Unit = UNITS[unit]; return n > 1 && u.many ? u.many : u.one; };

/** "2½ cups", "700 g", "2–3 cloves", "5". `size` is what one of them holds: "2 tins (400 g)". */
export function amountText(a: Amount, unit?: UnitId, size?: string): string {
  const range = a.max === undefined ? "" : `–${sayNumber(a.max, unit)}`;
  return [sayNumber(a.min, unit) + range, unit ? unitWord(unit, a.max ?? a.min) : "", size ? `(${size})` : ""].filter(Boolean).join(" ");
}

// ------------------------------------------------------------------ more or less of it

/** Grams and millilitres to what a kitchen scale is used for: 7.5 g, 85 g, 230 g, 1.25 kg. */
export function roundMetric(n: number): number {
  const step = n < 10 ? 0.5 : n < 50 ? 1 : n < 250 ? 5 : n < 1000 ? 10 : 50;
  return Math.max(step, Math.round(n / step) * step);
}

const fits = (n: number, unit?: UnitId): boolean => Math.abs(friendly(n, unit) - n) <= n * CLOSE;
const exact = (n: number): boolean => Math.abs(friendly(n) - n) < 1e-6;

/** What a measuring jug shows of centilitres and decilitres. */
const halves = (n: number): number => Math.max(0.5, Math.round(n * 2) / 2);

/** The unit an amount is best said in, given the one it was written in: up only for a round number, down when this one is too coarse. */
function bestUnit(n: number, unit: UnitId): UnitId {
  const total = n * UNITS[unit].factor;
  switch (UNITS[unit].family) {
    case "g": return roundMetric(total) >= 1000 ? "kg" : "g";
    case "ml": return (unit === "cl" || unit === "dl") && Math.abs(halves(n) - n) <= n * 0.1 ? unit : roundMetric(total) >= 1000 ? "l" : "ml";
    case "oz": return unit === "lb" ? (fits(n) ? "lb" : "oz") : total >= 16 && exact(total / 16) ? "lb" : "oz";
    case "tsp":
      if (total >= 24 && exact(total / 48)) return "cup";
      if (total >= 48 || (unit === "cup" && total >= 12 && fits(n))) return "cup";
      if (unit === "tsp") return total >= 3 && exact(total / 3) ? "tbsp" : "tsp";
      return total >= 3 ? "tbsp" : "tsp";
    default: return unit;
  }
}

function rounded(n: number, unit: UnitId | undefined): number {
  if (!unit || !isMetric(unit)) return friendly(n, unit);
  return unit === "cl" || unit === "dl" ? halves(n) : roundMetric(n * UNITS[unit].factor) / UNITS[unit].factor;
}

/** From here on nobody counts pinches: they are said in teaspoons, 16 to one. */
const PINCHES = 8;
const inSpoons = (n: number): number => n / 16;

/** An amount made larger or smaller, in numbers a kitchen can use. */
export function scaleAmount(a: Amount, unit: UnitId | undefined, by: number): { amount: Amount; unit?: UnitId } {
  if (unit === "pinch" && by > 1 && a.min * by >= PINCHES) return scaleAmount(a, "tsp", inSpoons(by));
  const best = unit && bestUnit(a.min * by, unit);
  const factor = unit && best ? by * UNITS[unit].factor / UNITS[best].factor : by;
  const min = rounded(a.min * factor, best), max = a.max === undefined ? min : rounded(a.max * factor, best);
  return { amount: max > min ? { min, max } : { min }, ...(best ? { unit: best } : {}) };
}

/** Whether two amounts can be added: both counted, or units of one family. */
export const sameFamily = (a: UnitId | undefined, b: UnitId | undefined): boolean => (a && b ? UNITS[a].family === UNITS[b].family : a === b);

/** Millilitres in the smallest unit of what says how much room something takes. */
const ROOM: Readonly<Record<string, number>> = { ml: 1, tsp: 5, floz: 29.57 };
const FLOZ_TSP = 6, OZ_G = 28.35;

/** Amounts of one thing, so that as few as can be are left to add up: many pinches in teaspoons, also where spoons are there to
 *  add them to; spoons, cups and fluid ounces in millilitres where some of it is, and fluid ounces in spoons beside spoons; ounces and
 *  pounds in grams beside grams. */
export function oneKind<T extends { n: number; unit?: UnitId; size?: string }>(parts: readonly T[]): T[] {
  const loose = (p: T, family: string): boolean => !p.size && p.unit !== undefined && UNITS[p.unit].family === family;
  const pinches = parts.reduce((sum, p) => sum + (loose(p, "pinch") ? p.n : 0), 0), spoons = parts.some((p) => loose(p, "tsp"));
  const grams = parts.some((p) => loose(p, "g"));
  const said = parts.map((p) => (grams && p.unit && loose(p, "oz") ? { ...p, n: p.n * UNITS[p.unit].factor * OZ_G, unit: "g" as const } : loose(p, "pinch") && (pinches >= PINCHES || spoons) ? { ...p, n: inSpoons(p.n), unit: "tsp" as const } : p));
  const kinds = Object.keys(ROOM).filter((family) => said.some((p) => loose(p, family)));
  if (kinds.length < 2) return said;
  if (!kinds.includes("ml")) return said.map((p) => (loose(p, "floz") ? { ...p, n: p.n * FLOZ_TSP, unit: "tsp" as const } : p));
  return said.map((p) => {
    const u = p.unit && !p.size ? UNITS[p.unit] : null, ml = u && ROOM[u.family];
    return u && ml ? { ...p, n: p.n * u.factor * ml, unit: "ml" as const } : p;
  });
}

/** How many times as much `a` is as `b`: 1 kg is 2 times 500 g, and a cup 1.2 times 200 ml. Nothing when they measure different things. */
export function timesOf(a: { n: number; unit?: UnitId }, b: { n: number; unit?: UnitId }): number | undefined {
  const [x, y] = oneKind([a, b]).map((p) => ({ unit: p.unit, n: p.n * (p.unit ? UNITS[p.unit].factor : 1) }));
  return x && y && y.n > 0 && sameFamily(x.unit, y.unit) ? x.n / y.n : undefined;
}

/** Several amounts of one family as one to buy: never less than asked, and only whole things of what is counted. */
export function addUp(parts: readonly { n: number; unit?: UnitId }[]): { n: number; unit?: UnitId } {
  const first = parts[0]?.unit;
  const base = parts.reduce((sum, p) => sum + p.n * (p.unit ? UNITS[p.unit].factor : 1), 0);
  if (!first) return { n: Math.ceil(base - 1e-6) };
  if (!isMeasure(first)) return { n: Math.ceil(base - 1e-6), unit: first };
  if (isMetric(first)) {
    const step = base >= 1000 ? 10 : base >= 10 ? 1 : 0.5, n = Math.ceil(base / step - 1e-6) * step;
    const [small, large]: [UnitId, UnitId] = UNITS[first].family === "g" ? ["g", "kg"] : ["ml", "l"];
    return n >= 1000 ? { n: n / 1000, unit: large } : { n, unit: small };
  }
  const n = base / UNITS[first].factor, unit = parts.every((p) => p.unit === first) && exact(n) ? first : bestUnit(n, first);
  return { n: friendly(base / UNITS[unit].factor, unit), unit };
}
