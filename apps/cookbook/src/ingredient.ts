// One ingredient line, as people write it: an amount, a unit, the thing, and a note. Whatever is not understood is kept exactly
// as written: `text` is always the person's own line, and the rest is only there when it was read with confidence. Pure.
import { type Amount, amountText, isContainer, isMeasure, NUMBER, readNumber, readUnit, sameFamily, scaleAmount, addUp, timesOf, type UnitId } from "./amount";
import { countWord, guessGroup, inSentence } from "./food";

export interface Ingredient {
  /** The line as the person wrote it. */
  text: string;
  /** A heading between ingredients, like "For the sauce:". */
  head?: true;
  amount?: Amount;
  unit?: UnitId;
  /** What one of them holds: "400 g" of a tin. */
  size?: string;
  /** What it is, like "onions" or "large eggs". The whole line when it was not understood. */
  item: string;
  /** How it is cut, or what it is for. */
  note?: string;
}

/** The longest line of a dish. */
export const LINE_MAX = 300;

/** One line without its bullet, tick box or stray spaces. */
export function tidyLine(raw: string): string {
  return raw.replaceAll("**", "").replace(/[\s\u00a0\u200b]+/g, " ").trim().replace(/^(?:[-*•·◦▪●‣▢☐□✓✔–—]|\[[ xX]?\])\s*(?=\S)/u, "").trim();
}

// ------------------------------------------------------------------ reading

const NUMBER_WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, half: 1 / 2, quarter: 1 / 4 };
const LEAD = new RegExp(`^(${NUMBER})(?:\\s*(?:-|–|—|to|or)\\s*(${NUMBER}))?`);
/** An amount and a unit with nothing after them, like "400 g" or "7oz". */
const WHOLE_MEASURE = new RegExp(`^(?:about |approx\\.? |~ ?)?(${NUMBER})(?:\\s*(?:-|–)\\s*(${NUMBER}))?[\\s-]*([a-zA-Z]+(?: oz)?\\.?)(?: each)?$`);
const SIZES = /^(?:small|medium|large|big|heaped|heaping|rounded|level|generous|scant|good)\s+/i;
const TO_NOTE = /[\s,]+((?:or |plus )?(?:to taste|to serve|to garnish|to finish|to decorate|as needed|as required|if needed|if you like|optional|for (?:the )?(?:[\p{L}-]+ )?[\p{L}]+ing(?: [\p{L} ]+)?|for (?:the )?garnish|(?:plus|and) (?:more|extra)\b.*))$/iu;
/** "Pinch of salt", "handful spinach": one of it, though nobody wrote the one. */
const ONE_OF = /^(?=(?:(?:small|large|big|good|generous) )?(?:(?:pinch|handful|knob|dash|splash|bunch|sprig) (?!or\b|and\b)|drop of )\S)/i;
/** What comes before the first comma, when it is not yet the thing: "boneless, skinless chicken thighs". */
export const ONLY_HOW = /^(?:boneless|skinless|fresh|dried|ripe|large|small|medium|firm|good-quality|unsalted|salted|lean|raw|frozen|sweet|hot|cold|warm)$/i;
/** A second amount inside the thing: "1 egg + 1 yolk". */
const MORE_AMOUNT = new RegExp(`(?:\\+|\\b(?:plus|and|with)\\b)\\s*(?:${NUMBER})(?=\\s|$)`, "i");

interface Count { amount: Amount; unit?: UnitId; size?: string; aside?: string; rest: string }

function amountOf(low: string, high?: string): Amount | null {
  const min = readNumber(low), max = high === undefined ? null : readNumber(high);
  if (min === null || (high !== undefined && max === null)) return null;
  if (max === null || max === min) return { min };
  // American "1-1/2 cups" is one and a half; any other range runs upward.
  if (max < min) return Number.isInteger(min) && max < 1 ? { min: min + max } : null;
  return { min, max };
}

/** The unit at the start of `s`, with what follows it. "1 clove" alone is the spice, not a unit of nothing. */
function unitAt(s: string): { unit: UnitId; rest: string } | null {
  const fluid = /^(?:fl\.?\s*oz|fluid ounces?)\.?(?=\s|$)/i.exec(s);
  if (fluid) return { unit: "floz", rest: s.slice(fluid[0].length).trim() };
  const m = /^([a-zA-Z]+)\.?(?=[\s/,)-]|$)/.exec(s);
  const unit = m?.[1] ? readUnit(m[1]) : null;
  if (!m || !unit) return null;
  const rest = s.slice(m[0].length).replace(/^\s*[/-]\s*(?=\d)/, "/").trim();
  return rest || isMeasure(unit) ? { unit, rest } : null;
}

/** "400 g tin" and "2 x 400 g tins": the measure is the size, and the tins are what is counted. */
function sized(count: number, measure: Amount, unit: UnitId, rest: string): Count | null {
  const inner = unitAt(rest.replace(/^-\s*/, ""));
  if (!inner || !isContainer(inner.unit) || !inner.rest) return null;
  return { amount: { min: count }, unit: inner.unit, size: amountText(measure, unit), rest: inner.rest };
}

/** "1.500 g" is a kilo and a half where a point stands between thousands: nobody weighs a gram and a half to a thousandth. */
const POINTS = /^[1-9]\d{0,2}\.\d{3}$/;

/** " 14-oz cans tomatoes", behind a number or "one". */
function tinsAt(amount: Amount, s: string): Count | null {
  const each = amount.max === undefined ? new RegExp(`^\\s+(${NUMBER})[\\s-]*`).exec(s) : null, size = each?.[1] ? readNumber(each[1]) : null, unit = each && size ? unitAt(s.slice(each[0].length)) : null;
  return size && unit && isMeasure(unit.unit) ? sized(amount.min, { min: size }, unit.unit, unit.rest) : null;
}

/** The amount a line starts with, or null when it does not start with one. */
function countAt(line: string): Count | null {
  let s = line.replace(/^(?:about|approx\.?|approximately|around|roughly|circa|~)\s*(?=[\d½⅓⅔¼¾⅛]|an?\s)/i, "");
  const word = /^(a|an|one|two|three|four|five|six|seven|eight|nine|ten|twelve|half|quarter)(?:\s+(?:an?|of an?))?\s+(?=\S)/i.exec(s);
  let amount: Amount | null = null, written: (string | undefined)[] = [];
  if (word?.[1]) {
    if (/^(?:a|an)\s+(?:few|little|bit|lot)\b/i.test(s)) return null;
    amount = { min: NUMBER_WORDS[word[1].toLowerCase()] ?? 1 };
    s = s.slice(word[0].length).replace(/^couple\s+(?:of\s+)?/i, () => { amount = { min: 2 }; return ""; });
    const tins = amount && tinsAt(amount, ` ${s}`);
    if (tins) return tins;
  } else {
    // "1 and 1/2" is one number.
    s = s.replace(/^(\d+)\s+(?:and|&)\s+(?=\d+\s*\/|[½⅓⅔¼¾⅛])/, "$1 ");
    const m = LEAD.exec(s);
    if (!m?.[1]) return null;
    const after = s.slice(m[0].length);
    if (/^\s*[%°]/.test(after)) return null;
    amount = amountOf(m[1], m[2]);
    written = [m[1], m[2]];
    s = after;
    if (!amount) return null;
    const times = /^\s*[x×*]\s*(?=\d)/i.exec(s);
    if (times) {
      const each = new RegExp(`^(${NUMBER})[\\s-]*`).exec(s.slice(times[0].length)), size = each?.[1] ? readNumber(each[1]) : null;
      const unit = each && size ? unitAt(s.slice(times[0].length + each[0].length)) : null;
      if (!size || !unit?.rest) return null;
      return sized(amount.min, { min: size }, unit.unit, unit.rest) ?? { amount, size: amountText({ min: size }, unit.unit), rest: unit.rest };
    }
    // "2 14-oz cans tomatoes"
    const tins = tinsAt(amount, s);
    if (tins) return tins;
    // "6 x eggs" are six eggs.
    s = s.replace(/^\s*[x×]\s+(?=\p{L})/iu, " ");
    // A number glued to a word is a name (7-Up, 3-bean mix), unless the word is a unit (200g, 2-inch).
    if (/^[-\p{L}]/u.test(s) && !unitAt(s.replace(/^-/, ""))) return null;
    s = s.replace(/^-/, "").trim();
  }
  const dozen = /^dozen\s+/i.exec(s);
  if (dozen) { amount = { min: amount.min * 12, ...(amount.max ? { max: amount.max * 12 } : {}) }; s = s.slice(dozen[0].length); }

  const sizeWord = SIZES.exec(s);
  const found = unitAt(sizeWord ? s.slice(sizeWord[0].length) : s);
  if (!found) return { amount, rest: s };
  if (isMeasure(found.unit)) {
    const tin = sized(1, amount, found.unit, found.rest);
    if (tin) return tin;
    if ((found.unit === "g" || found.unit === "ml") && written.some((w) => w && POINTS.test(w))) amount = { min: amount.min * 1000, ...(amount.max === undefined ? {} : { max: amount.max * 1000 }) };
    /** A second measure of the same kind, which counts to the first. */
    const plus = (after: RegExpExecArray | null, smaller: boolean): boolean => {
      const second = after ? unitAt(found.rest.slice(after[0].length)) : null, n = after?.[1] ? readNumber(after[1]) : null;
      if (!second || !n || !amount || amount.max !== undefined || !sameFamily(found.unit, second.unit) || (smaller && !((timesOf({ n: 1, unit: found.unit }, { n: 1, unit: second.unit }) ?? 0) > 1))) return false;
      const all = addUp([{ n, unit: second.unit }, { n: amount.min, unit: found.unit }]);
      amount = { min: all.n };
      found.unit = all.unit ?? found.unit;
      found.rest = second.rest;
      return true;
    };
    // "1 lb 2 oz beef"
    plus(new RegExp(`^(${NUMBER})\\s*`).exec(found.rest), true);
    // The same amount again in other units: "200 g/7 oz", "1kg/2lb 4oz", "100 ml/3½ fl oz".
    found.rest = found.rest.replace(new RegExp(`^/\\s*${NUMBER}\\s*(?:fl\\.?\\s*oz\\b|fluid ounces?|[a-zA-Z]+)\\.?(?:\\s*${NUMBER}\\s*(?:oz|ounces?|g|grams?|ml)\\b\\.?)?\\s*`), "");
    // "2 inch piece of ginger"
    if (found.unit === "inch" || found.unit === "cm") found.rest = found.rest.replace(/^pieces?\s+(?:of\s+)?/i, "");
    // "1 cup plus 2 tbsp flour"
    if (plus(new RegExp(`^(?:\\+|plus|and)\\s*(${NUMBER})\\s*`, "i").exec(found.rest), false)) return { amount, unit: found.unit, rest: found.rest };
  }
  return { amount, unit: found.unit, rest: found.rest, ...(sizeWord ? { aside: sizeWord[0].trim() } : {}) };
}

/** Brackets taken out of a line: notes, and the first measure among them. */
function brackets(line: string): { line: string; notes: string[]; measure?: string } {
  const notes: string[] = [];
  let measure: string | undefined;
  const rest = line.replace(/\s*[([]([^()[\]]*)[)\]]/g, (_all, inside: string) => {
    const t = inside.trim(), m = WHOLE_MEASURE.exec(t), unit = m?.[3] ? readUnit(m[3]) : null, amount = m?.[1] ? amountOf(m[1], m[2]) : null;
    if (unit && amount) measure ??= amountText(amount, unit); else if (t) notes.push(t);
    return "";
  });
  return { line: rest.replace(/\s+/g, " ").trim(), notes, ...(measure ? { measure } : {}) };
}

const isHeading = (text: string): boolean => (/:$/.test(text) && !/\d/.test(text)) || /^for the [\p{L} ]{2,40}$/iu.test(text);

/** "eggs 6", as a list for the shop has it: only behind a food that is known, for "Type 55" is no amount. */
function foodAndNumber(line: string): RegExpExecArray | null {
  const m = /^(\p{L}[\p{L}\p{M} '’-]*)\s+([1-9]\d?)$/u.exec(line);
  return m?.[1] && guessGroup(m[1]) !== "other" ? m : null;
}

export function readIngredient(raw: string): Ingredient {
  const text = tidyLine(raw).slice(0, LINE_MAX), asWritten: Ingredient = { text, item: text };
  if (isHeading(text)) return { text: text.replace(/\s*:$/, ""), head: true, item: "" };
  const b = brackets(text), notes = b.notes;
  let line = b.line;

  // "Juice of 1 lemon" and "zest and juice 1 lemon" are one lemon.
  const part = /^((?:(?:grated |finely grated )?(?:juice|zest|rind)(?: and (?:juice|zest))?)) (?:(?:of|from) (?=\S)|(?=[\d½¼]))/i.exec(line);
  if (part?.[1]) { line = line.slice(part[0].length); notes.unshift(part[1].toLowerCase()); }

  let count = countAt(line.replace(ONE_OF, "1 "));
  if (!count) {
    // The amount at the end: "Onion – 2, chopped", "Paneer: 200 g", "flour 200 g", "eggs x 2".
    const after = new RegExp(`^(.+?)(?:\\s*[:–—]\\s*|\\s+-+\\s*|\\s*-+\\s+|\\s+[x×]\\s*)(?=(?:about )?(?:${NUMBER}|an? ))(.+)$`, "i").exec(line)
      ?? new RegExp(`^([^\\d]+?)\\s+(${NUMBER}\\s*[a-zA-Z]+\\.?)$`).exec(line) ?? foodAndNumber(line);
    const end = after?.[2] ? /^([^,]*)(?:,\s*(.*))?$/.exec(after[2]) : null, tail = end?.[1] ? countAt(`${end[1]} x`) : null;
    if (after?.[1] && end && tail && !MORE_AMOUNT.test(tail.rest)) {
      const left = tail.rest.replace(/x$/, "").trim();
      if (left) notes.push(left);
      if (end[2]) notes.push(end[2]);
      count = { ...tail, rest: after[1] };
    } else if (b.measure) {
      count = countAt(`${b.measure} ${line}`);
      b.measure = undefined;
    }
  }
  if (!count) {
    // "a few sprigs of thyme" has no number to change, and is still thyme.
    const some = /^((?:a few|a little|a bit of|a lot of|some|plenty of)(?: ([a-zA-Z]+)(?= of ))?) (?:of )?(?=\S)/i.exec(line);
    if (some?.[1] && (!some[2] || readUnit(some[2]))) { line = line.slice(some[0].length); notes.unshift(some[1].toLowerCase()); }
  }
  if (count && MORE_AMOUNT.test(count.rest)) return asWritten;

  let item = (count?.rest.replace(/^an?\s+(?=\S)/i, "") ?? line).replace(/^of\s+(?:an?\s+)?/i, "").trim();
  // The first comma, or a dash with spaces around it, begins the note.
  for (let from = 0; ;) {
    const cut = /\s*,\s*|\s+[-–—]\s+/.exec(item.slice(from));
    if (!cut) break;
    const at = from + cut.index;
    if (ONLY_HOW.test(item.slice(from, at).trim())) { from = at + cut[0].length; continue; }
    notes.push(item.slice(at + cut[0].length));
    item = item.slice(0, at);
    break;
  }
  for (let m = TO_NOTE.exec(item); m; m = TO_NOTE.exec(item)) { notes.unshift((m[1] ?? "").trim()); item = item.slice(0, m.index); }
  if (!/[\p{L}]/u.test(item)) return asWritten;

  // "3 garlic cloves" are three cloves of garlic.
  const cloves = /^(.*\bgarlic) cloves?$/i.exec(item);
  if (count && !count.unit && cloves?.[1]) { count.unit = "clove"; item = cloves[1]; }
  if (count?.aside) notes.unshift(count.aside);
  if (count?.unit && isContainer(count.unit) && b.measure) count.size = b.measure;
  const note = notes.map((n) => n.trim()).filter(Boolean).join(", ");
  return {
    text, item,
    ...(count ? { amount: count.amount } : {}), ...(count?.unit ? { unit: count.unit } : {}), ...(count?.size ? { size: count.size } : {}), ...(note ? { note } : {}),
  };
}

/** An amount typed by itself, like "2 tins" or "500 g". Null when it is something else, like "a big bag". */
export function readAmount(text: string): Pick<Ingredient, "unit" | "size"> & { n: number } | null {
  const i = readIngredient(`${oneSpace(text)} it`), n = i.amount && (i.amount.max ?? i.amount.min);
  return n && i.item === "it" && !i.note ? { n, ...(i.unit ? { unit: i.unit } : {}), ...(i.size ? { size: i.size } : {}) } : null;
}
const oneSpace = (s: string): string => s.replace(/\s+/g, " ").trim();

// ------------------------------------------------------------------ for more or fewer people

/** The line for `by` times as much. A line without an amount stays as it is. */
export function scaleIngredient(i: Ingredient, by: number): Ingredient {
  if (by === 1 || !i.amount || i.head) return i;
  const { amount, unit } = scaleAmount(i.amount, i.unit, by);
  const { unit: _was, ...rest } = i;
  const item = inSentence(unit ? i.item : countWord(i.item, amount.max ?? amount.min));
  const said = [amountText(amount, unit, i.size), item].join(" ");
  return { ...rest, amount, ...(unit ? { unit } : {}), item, text: i.note ? `${said}, ${i.note}` : said };
}

/** Whether a line has a number that was not read, so that it does not change with the servings. */
export const hasUnread = (i: Ingredient): boolean => !i.amount && !i.head && /\d|[½⅓⅔¼¾⅛]/.test(i.text);
