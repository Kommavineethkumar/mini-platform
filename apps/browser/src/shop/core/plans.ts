// Every plan a page sells and how often each is paid: "Individual, ₹119 a month", "Family, ₹179 a month", "₹1,189 a year". Bills links a
// subscription to its public price page and compares that page with itself over time. Pure.
//
// A price without a period is left out: it is not a plan. So is a price "a month, billed yearly", because that is not what is paid each
// month, and the yearly sum may be rounded. What a page calls a plan is the page's own word: show it as text.
import { currencyOf } from "../../core/compareValues";
import { nativeSpelling } from "../../core/letters";
import { amounts, labelOf } from "./money";
import { EACH_NATIVE, PER_NATIVE } from "./moneyWords";
import { shopParts, type Row, type Seen, type ShopPage } from "./read";

export type Unit = "day" | "week" | "month" | "year";
export interface PlanPrice {
  /** What the page calls it; empty when it has no name there. Untrusted. */
  plan: string;
  /** In the smallest parts of `currency`: 11900 for ₹119. */
  amount: number;
  /** ISO 4217. */
  currency: string;
  /** The page says only "$", and nothing on it says whose: taken as US dollars. */
  guessed?: true;
  every: number;
  unit: Unit;
  /** Only at first, or for new customers. */
  intro?: true;
  /** What the page says about tax, when it says it. */
  tax?: "with" | "without";
  /** For each person who uses it. */
  each?: true;
}
export const PLANS_MAX = 40, PLAN_NAME_MAX = 80;

const eachIs = (unit: Unit): string => Object.entries(EACH_NATIVE).filter(([, u]) => u === unit).map(([w]) => nativeSpelling(w)).join("|");
const UNITS: readonly (readonly [Unit, number, string])[] = [
  ["month", 3, "quarter|quarterly|vierteljahr|vierteljährlich|trimestre"], ["month", 6, "half[- ]year|six months|halbjahr|halbjährlich|semestre"], ["week", 2, "fortnight|fortnightly"],
  ["month", 1, `months?|mo|mos|mth|mths|monthly|monat(?:e|en)?|monatlich|mtl|mois|mes(?:es)?|mensual|mese|mesi|mensile|maand(?:en)?|mês|${eachIs("month")}`],
  ["year", 1, `years?|yr|yrs|yearly|annum|annual|annually|jahre?|jährlich|jährl|an|ans|annuel|año|años|anual|anno|anni|annuale|jaar|ano|anos|${eachIs("year")}`],
  ["week", 1, "weeks?|wk|weekly|wochen?|wöchentlich|semaines?|semanas?|settiman[ae]|we(?:ek|ken)"], ["day", 1, "days?|daily|tage?|täglich|jours?|días?|giorni?|dagen|dag"],
];
const NAMES = UNITS.map((u) => u[2]).join("|");
const unitOf = (word: string): readonly [Unit, number] | null => { const hit = UNITS.find(([, , re]) => new RegExp(`^(?:${re})$`, "iu").test(word)); return hit ? [hit[0], hit[1]] : null; };
const PERSON = String.raw`(?:(?:active\s+)?(?:user|seat|member|person|editor|agent|employee|nutzer|benutzer|utilisateur|usuario|utente|gebruiker)s?)`;
/** "/month", "per user / month", "every 3 months", "for 6 months", "a year", "€/mois". */
const AFTER = new RegExp(String.raw`^[\s*)]*(?:(?:(?:\/|per|a|an|pro|je|par|por|al|alla|every|for|for the first|alle|für|pour|voor)\s*)?(?<who>${PERSON})\s*[,/]?\s*)?(?:(?:\/|${PER_NATIVE}|per|a|an|pro|im|par|por|al|alla|every|each|billed|paid|for the first|for|alle|für|pour|pendant|voor|first)\s*)*(?<n>\d{1,2})?\s*(?<unit>${NAMES})(?![\p{L}\p{M}])\.?`, "iu");
/** "3 months for", "Monthly:", "Annual plan". */
const BEFORE_FOR = new RegExp(String.raw`(?<n>\d{1,2})\s+(?<unit>${NAMES})\s+(?:for|für|pour|por|per|voor)\s*(?:only|just|nur)?\s*$`, "iu");
const BEFORE = /(?<![\p{L}])(?<unit>monthly|yearly|annual|annually|weekly|quarterly|monatlich|jährlich|mensual|anual|mensuel|annuel|mensile|annuale|maandelijks|jaarlijks)(?:\s+(?:plan|price|subscription|billing|payment))?\s*(?::|(?:at|for|as)(?=\s))?\s*$/iu;
const LINE = new RegExp(String.raw`^[\s*(]*(?:(?:\/|per|a|billed|paid|pro|par|por|al|per)\s*)*(?:${PERSON}\s*[,/]?\s*(?:(?:\/|per|a)\s*)?)?(?:\d{1,2}\s*)?(?:${NAMES})(?:\s+(?:plan|billing|billed))?[\s*).:]*$`, "iu");
const YEARLY_BILL = /(?:billed|paid|charged|when billed|abgerechnet|facturé|facturado|gefactureerd)\s+(?:once\s+)?(?:annually|yearly|per year|a year|jährlich|annuellement|anualmente|jaarlijks)|(?:jährlich|yearly|annually) (?:abgerechnet|billed)/iu;
/** Said once for the whole page: every price "a month" on it is a twelfth of a year. */
const YEAR_BASIS = /\b(?:based on|shown (?:for|with|as)|assum\w+|prices? (?:are |is )?for)\s+(?:an?\s+)?(?:annual|yearly)\s+(?:subscription|plan|billing|payment|commitment|contract)/iu, BY_MONTH = /\b(?:billed|paid)\s+(?:monthly|by the month|every month|month[- ]to[- ]month)\b/iu;
/** "₹1,390 for a year, equivalent to ₹115.84 per month": arithmetic, not what is paid. */
const SAME_AS = /(?:equivalent|works out|comes to|equals|that['’]s|that is|entspricht|umgerechnet|soit|equivale|omgerekend)[^\d]{0,20}$/iu;
const FIRST = /\b(?:first|introductory|intro offer|trial|try|new (?:customers?|subscribers?|members?)|limited time|ersten?|neukunden|premiers?|primer(?:os)?|primi|eerste)\b/iu, THEN = /\b(?:then|after(?:wards| that)?|thereafter|danach|dann|puis|ensuite|después|luego|poi|daarna|renews)\b/iu;
const WITH_TAX = /\b(?:incl(?:\.|uding|usive(?: of)?)?|inkl\.?|incluid[ao]s?|compris[e]?|inclus[ei]?)\s+(?:of\s+)?(?:all\s+)?(?:\d{1,2}\s?%\s?)?(?:tax(?:es)?|vat|gst|mwst|ust|tva|iva|btw)\b|\b(?:tax(?:es)?|vat|gst|tva|iva|btw)\s+(?:included|inclus|incluido|inclusa|inbegrepen)\b|\bttc\b/iu;
const NO_TAX = /\b(?:excl(?:\.|uding|usive(?: of)?)?|exkl\.?|plus|zzgl\.?|before|without|hors|sin|esclusa|\+)\s+(?:of\s+)?(?:applicable\s+|local\s+)?(?:tax(?:es)?|vat|gst|mwst|ust|tva|iva|btw)\b|\+\s?(?:gst|vat|tax)\b|\b(?:tax(?:es)?|vat|gst)\s+(?:not included|extra|excluded)\b|(?:may|will) be added at checkout/iu;

// ------------------------------------------------------------------ what a plan is called

const BADGE = /^(?:most popular|popular|recommended|best value|best seller|our pick|new|save.*|sale|limited.*|current plan|includes?|features?|plans?|pricing|prices?|our plans|choose.*|compare.*|select.*|get.*|start.*|try.*|buy.*|subscribe.*|sign.*|learn.*|contact.*|upgrade.*|see.*|view.*|go .*|continue.*|free trial.*|beliebt.*|empfohlen.*|or|and|from|only|just|billed.*|paid.*|cancel.*|per .*|faq.*|terms.*|monthly|yearly|annual(?:ly)?|month|year)$/iu;
const words = (s: string): number => s.split(/\s+/).filter(Boolean).length;
/** "Premium for Families", "Cloud 200 GB", and not "Mix your playlists", which is what a plan can do. */
const titled = (s: string): boolean => { const w = s.split(/\s+/).filter(Boolean); return w.filter((x) => !/^\p{Ll}/u.test(x)).length * 2 > w.length; };
/** A short line that could be a name: no sentence, no price, no button. */
const nameLike = (s: string): boolean => s.length <= 40 && words(s) <= 4 && (words(s) <= 2 || titled(s)) && /\p{L}{2}/u.test(s) && !/[.!?,;✓✔•]|^[^\p{L}\p{N}]|^(?:for|für|pour|para|per|with|everything|all|up to|\d)\b/iu.test(s) && !BADGE.test(s) && !labelOf(s) && !LINE.test(s) && !WITH_TAX.test(s) && !NO_TAX.test(s);
const tidy = (s: string): string => s.replace(/[\s:|–—-]+$/u, "").replace(/^[\s:|–—-]+/u, "").replace(/\s+/g, " ").slice(0, PLAN_NAME_MAX).trim();

const PAID_TAIL = new RegExp(String.raw`\s*(?:[,:(–—-]\s*)(?:(?:paid|billed)\s+)?(?:${NAMES})(?:\s+(?:plan|billing))?\)?$`, "iu");
/** The words before the amount on its line, else the nearest line above that reads like a name and is no other price's. */
function nameFor(rows: readonly Row[], at: number, before: string, period: string): string {
  const own = tidy(before.replace(BEFORE_FOR, "").replace(BEFORE, "").replace(/\b(?:from|only|just|now|starting at|starts at|price|ab|nur)\b/giu, " ")).replace(/\b(?:plan|subscription)$/iu, "").trim();
  if (own && nameLike(own)) return own;
  // "Standard with ads: $8.99 / month": a colon says that it is the name.
  if (/:\s*$/.test(before) && own.length > 1 && own.length <= 40 && words(own) <= 6 && /\p{L}{2}/u.test(own) && !BADGE.test(own) && !/[.!?]/.test(own)) return own;
  for (let i = at - 1, seen = 0; i >= 0 && seen < 7; i--, seen++) {
    const text = rows[i]?.text ?? "";
    // Above another price is another plan, unless it is the same one paid another way or its old price.
    if (/\d/.test(text) && amounts(text).length && i < at - 5) break;
    // "Solo, yearly": the name of the plan and how it is paid.
    const alone = text.replace(PAID_TAIL, "");
    if (alone !== text && nameLike(alone)) return tidy(alone);
    if (nameLike(text) && text !== period) return tidy(text);
  }
  return "";
}

const parts = (currency: string): number => { try { return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2; } catch { return 2; } };

/** An amount as it is kept, or null for none and for a sign that is not known. `u`: a currency's code, or "$" with the site. */
export function inMinor(n: number, u: string): Pick<PlanPrice, "amount" | "currency" | "guessed"> | null {
  const code = /^[A-Z]{3}$/.test(u) ? u : u.startsWith("$") ? "USD" : null;
  return code && n > 0 ? { amount: Math.round(n * 10 ** parts(code)), currency: code, ...(code !== u ? { guessed: true as const } : {}) } : null;
}

/** The plans on a page, in the page's order. */
export function plansOn(page: ShopPage): PlanPrice[] {
  const { seen, rows, words: known, data } = shopParts(page, true), out: PlanPrice[] = [], index = new Map(rows.map((r, i) => [r.line, i])), taken = new Set<number>();
  const taxes = new Set(rows.flatMap((r): ("with" | "without")[] => [...(WITH_TAX.test(r.text) ? ["with" as const] : []), ...(NO_TAX.test(r.text) ? ["without" as const] : [])])), pageTax = taxes.size === 1 ? [...taxes][0] : undefined;
  const add = (p: PlanPrice): void => { if (out.length < PLANS_MAX && !out.some((x) => x.plan === p.plan && x.amount === p.amount && x.currency === p.currency && x.every === p.every && x.unit === p.unit && x.intro === p.intro)) out.push(p); };

  const yearBasis = rows.some((r) => r.text.length <= 200 && YEAR_BASIS.test(r.text));
  /** Said under a price "a month", before the next plan or price begins: it is paid by the year. */
  const billedByYear = (i: number): boolean => {
    for (let j = i + 1; j <= i + 4; j++) {
      const text = rows[j]?.text ?? "", alone = text.replace(PAID_TAIL, "");
      // "Plus, billed yearly" is the next plan.
      if (alone !== text && nameLike(alone)) return false;
      if (YEARLY_BILL.test(text)) return true;
      if (nameLike(text) || (/\d/.test(text) && amounts(text).length)) return false;
    }
    return false;
  };

  seen.forEach((m: Seen, k) => {
    if (/^(?:was|save|ship|extra|total|used|unit|coupon)$/.test(m.kind) && !(m.kind === "was" && m.soft)) return;
    const i = index.get(m.line), row = i === undefined ? undefined : rows[i];
    if (i === undefined || !row) return;
    const next = seen[k + 1]?.line === m.line ? seen[k + 1] : undefined, prev = seen[k - 1]?.line === m.line ? seen[k - 1] : undefined;
    // "1 yearEquivalent to": two elements with nothing between them.
    const after = row.text.slice(m.to, next?.from).replace(/(\p{Ll})(?=\p{Lu})/gu, "$1 "), before = row.text.slice(prev?.to ?? 0, m.from), below = rows[i + 1]?.text ?? "", above = rows[i - 1]?.text ?? "";
    if (SAME_AS.test(before)) return;
    let hit = AFTER.exec(after)?.groups, period = "", lead = false;
    if (!hit) { hit = BEFORE_FOR.exec(before)?.groups ?? BEFORE.exec(before)?.groups; lead = !!hit; }
    if (!hit && !after.trim()) {
      // "Monthly" over the price is its label, unless the price before it took that line as its own; "/ month" stands under it.
      const over = !before.trim() && LINE.test(above) && !/^\s*(?:\/|per\b|a\b)/i.test(above) && !taken.has(i - 1), at = over ? i - 1 : LINE.test(below) ? i + 1 : -1;
      if (at >= 0) { period = rows[at]?.text ?? ""; hit = AFTER.exec(period)?.groups; taken.add(at); }
    }
    const unit = hit?.unit ? unitOf(hit.unit) : null, amount = inMinor(m.n, m.u);
    if (!hit || !unit || !amount) return;
    // An instalment names its number of months too; "₹167 x 6 months" is not a plan.
    if (m.kind === "part" && !/^\s*(?:\/|per|a)/i.test(after)) return;
    if (m.kind === "part" && /emi|instal|klarna|afterpay|raten/i.test(`${row.text} ${above}`)) return;
    if (unit[0] !== "year" && (YEARLY_BILL.test(after) || (!next && billedByYear(i)) || (yearBasis && !BY_MONTH.test(`${after} ${/\d/.test(below) && amounts(below).length ? "" : below}`)))) return;
    const count = hit.n ? Number(hit.n) : 1, near = `${before} ${after}`;
    // "₹99 for 3 months, then ₹199/month" is an offer; "₹499 for 6 months" is how that plan is sold.
    const intro = m.kind === "intro" ? count === 1 || FIRST.test(near) || THEN.test(row.text.slice(m.to)) || THEN.test(below) : (FIRST.test(before) && !THEN.test(before)) || (lead && THEN.test(row.text.slice(m.to)));
    if (count < 1) return;
    const tax = WITH_TAX.test(row.text) || WITH_TAX.test(below) ? ("with" as const) : NO_TAX.test(row.text) || NO_TAX.test(below) ? ("without" as const) : pageTax;
    add({ plan: nameFor(rows, i, before, period), ...amount, ...(unit[0] === "month" && (count * unit[1]) % 12 === 0 ? { every: (count * unit[1]) / 12, unit: "year" as const } : { every: count * unit[1], unit: unit[0] }), ...(intro ? { intro: true as const } : {}), ...(tax ? { tax } : {}), ...(hit.who || new RegExp(PERSON, "iu").test(after.slice(0, 40)) ? { each: true as const } : {}) });
  });

  // What only the shop's data states, with its period: a page that draws its prices later.
  for (const o of data?.offers ?? []) {
    const unit = o.per === "month" || o.per === "year" || o.per === "week" || o.per === "day" ? o.per : null, amount = o.n !== undefined && o.u ? inMinor(o.n, currencyOf(o.u, known) ?? o.u) : null;
    if (unit && amount && !out.some((x) => x.amount === amount.amount && x.unit === unit)) add({ plan: tidy(o.name || (data?.name ?? "")), ...amount, every: 1, unit });
  }
  // "$5 per month, $60 billed yearly, $7 per month billed monthly": of two monthly prices, the one that is a twelfth of the year is arithmetic.
  const month = (p: PlanPrice) => p.unit === "month" && p.every === 1 && !p.intro, like = (a: PlanPrice, b: PlanPrice) => a.plan === b.plan && a.currency === b.currency;
  return out.filter((p) => !(month(p) && out.some((y) => like(p, y) && y.unit === "year" && y.every === 1 && Math.abs(y.amount - p.amount * 12) <= 12) && out.some((q) => like(p, q) && month(q) && q.amount > p.amount)));
}
