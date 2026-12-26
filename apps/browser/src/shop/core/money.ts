// The amounts of money in a line of a shop's page, and what each one is: the price to pay, the old price beside it, a member's price,
// an instalment, a delivery cost. Pure, and with no page around it, so the Browser's worker, Bills and the tests read the same way.
//
// A line is a stranger's text. Nothing here follows it; it is only measured. An amount that can be read in two ways is left out.
import { currencyOf, isCurrency, readNumber, type PageWords } from "../../core/compareValues";
import { nativeSpelling } from "../../core/letters";
import { CRORE, EACH_NATIVE, FROM_NATIVE, LAKH, LEADS_NATIVE, MRP_NATIVE, nativeSign, OFF_NATIVE, PER_NATIVE, RUPEE_AFTER, RUPEE_BEFORE, TAKA, UNIT_NATIVE } from "./moneyWords";

/**
 * now: called the price, the sale price or the deal. plain: nothing says what it is. was: the old, list or maximum price beside the real one.
 * from: the lowest of several. member, coupon: only with a membership, a code or a card. part: an instalment. intro: only at first.
 * unit: per kilo or per piece. save: how much less, not a price. ship: delivery. extra: something sold with it. total: the cart's.
 * used: another condition or another seller.
 */
export type PriceKind = "now" | "plain" | "was" | "from" | "member" | "coupon" | "part" | "intro" | "unit" | "save" | "ship" | "extra" | "total" | "used";

export interface Money {
  n: number;
  /** The currency's code, or its sign with the site when the page never says which one it is ("$ shop.example"). */
  u: string;
  /** "month", "year": what is paid again and again. */
  per?: string;
  kind: PriceKind;
  /** Called the maximum retail price or the regular price: beside another one it is the old price, alone on a page it is the price. */
  soft?: true;
  /** As the page wrote it. */
  text: string;
  /** Where it stands in its line. */
  from: number; to: number;
}

// ------------------------------------------------------------------ amounts

/** Codes that are English words or common in product names: read as money only where the page's own currency is that one. */
const WORDY = new Set(["ALL", "AMD", "ANG", "BAM", "CUP", "GEL", "MAD", "MOP", "PEN", "SOS", "TOP", "TRY", "WST", "XXL"]);
const longest = (words: string): string => nativeSpelling(words).split("|").sort((a, b) => b.length - a.length).join("|");
const MANY_WORDS = longest(`${LAKH}|${CRORE}`), WORDS_AFTER = longest(`${RUPEE_AFTER}|${TAKA.replace("|৳", "")}`);
/** A word for the money behind its number: "1,299 रुपये", "2 लाख रुपये". */
const BEHIND = new RegExp(`^(?:${WORDS_AFTER})$`, "u"), BETWEEN = new RegExp(`^(?:\\/-)?[\\s\\u00a0]?(?:(${MANY_WORDS})[\\s\\u00a0])?$`, "u"), IS_CRORE = new RegExp(`^(?:c|${longest(CRORE)})`, "iu");
const SIGN = new RegExp(String.raw`(?<![\p{L}])(?:US|CA|AU|NZ|HK|NT|MX|C|A|S|R|U)?\$|[€£¥₹₩₺₽₪฿₫₴₦₨]|(?<![\p{L}\d])Rs\.?(?=\s?\d)|(?<![\p{L}])[A-Z]{3}(?![\p{L}])|(?<=\d\s?|[-–—]\s?)(?:kr\.?|zł|Kč|Ft|lei)(?![\p{L}])|(?<![\p{L}])(?:kr\.?|Kč)(?=\s?\d)|৳|(?<=\d(?:\/-)?[\s\u00a0]?(?:(?:${MANY_WORDS})[\s\u00a0])?)(?:${WORDS_AFTER})(?![\p{L}\p{M}])|(?<![\p{L}\p{M}])(?:${RUPEE_BEFORE})\.?(?=\s?\d)`, "gu");
/** Languages that part the thousands with a space. */
const SPACED = /^(?:fr|sv|nb|nn|no|fi|pl|cs|sk|ru|uk|hu|bg|et|lv|lt|pt|es)\b/i;
const NUM = String.raw`\d{1,3}(?:[.,'’]\d{2,3})+(?:[.,]\d{1,2})?(?![\d])|\d+(?:[.,]\d{1,2})?(?![\d]|[.,]\d)`;
const NUM_SPACED = String.raw`\d{1,3}(?: \d{3})+(?:[.,]\d{1,2})?(?![\d])|${NUM}`;
/** Signs that stand before the number wherever they are used. */
const BEFORE = new RegExp(`[$£₹₩¥₪฿₦₨৳]|^Rs|^(?:${RUPEE_BEFORE})$`, "u");
const LANG_BEFORE = /^(?:en|nl|ga|mt|hi|ta|te|ml|kn|mr|bn|gu|zh|ja|ko|th)\b/i;
const MANY = new RegExp(`^\\s?(lakhs?|lacs?|crores?|cr|${MANY_WORDS})(?![\\p{L}\\p{M}\\p{N}])`, "iu");
/** "₹85 L", "₹90K": the short forms, for rupees only. Behind a space an L is a size or litres unless the number is a small one: "₹499 L". */
const SHORT = /^(?:([LK])|\s(L)(?=\s*(?:$|[-–—/*+,;)|]|to\b|onwards?\b|per\b)))(?![\p{L}\p{M}\p{N}])/u;
/** "1 crore 20 lakh": the second part of one amount. */
const AND_LAKH = new RegExp(`^\\s(\\d{1,2}(?:\\.\\d{1,2})?)\\s?(?:lakhs?|lacs?|L|${longest(LAKH)})(?![\\p{L}\\p{M}\\p{N}])`, "iu");
/** "₹5.49 - 8.99 Lakh": the word behind the second number is meant for both. */
const RANGE = new RegExp(`^\\s?(?:[-–—]|to)\\s?(?:₹|Rs\\.?)?\\s?(\\d{1,3}(?:\\.\\d{1,2})?)(\\s?(?:lakhs?|lacs?|crores?|cr|${MANY_WORDS})|L)(?![\\p{L}\\p{M}\\p{N}])(?!\\s(?:sold|people|buyers|users|views|ratings|reviews|orders|customers|downloads|kms?|litres?)(?![\\p{L}]))`, "iu");
const EACH: Record<string, string> = {
  month: "month", mo: "month", mth: "month", monat: "month", mtl: "month", monatlich: "month", mois: "month", mes: "month", mese: "month", maand: "month", "mês": "month", monthly: "month", ...Object.fromEntries(Object.entries(EACH_NATIVE).map(([w, unit]) => [nativeSpelling(w), unit])),
  year: "year", yr: "year", annum: "year", jahr: "year", "jährlich": "year", an: "year", "año": "year", anno: "year", jaar: "year", ano: "year", yearly: "year", annually: "year",
  week: "week", wk: "week", woche: "week", semaine: "week", semana: "week", settimana: "week", weekly: "week", day: "day", tag: "day", jour: "day", night: "night", nacht: "night", nuit: "night", user: "user", seat: "user", person: "person",
};
const PER = new RegExp(String.raw`^\s*(?:(?:\/|per|a|an|pro|im|par|al|alla|por|je|${PER_NATIVE})\s*)?(?:user\s*\/\s*)?(${Object.keys(EACH).sort((a, b) => b.length - a.length).join("|")})(?![\p{L}\p{M}])\.?`, "iu");
/** "/ 100 g", "per kg", "a piece": the price of an amount, not of the thing. */
const UNIT = /^\s*\)?\s*(?:\/|per|pro|par|je|al|por)\s*(?:\d+(?:[.,]\d+)?\s*)?(?:kgs?|g|gm|gms|gr|mg|ml|cl|l|ltr|lit(?:er|re)s?|m|m²|m2|cm|oz|fl\.?\s?oz|lbs?|pound|sheet|wash|tablet|capsule|piece|pc|pcs|unit|units|count|ct|stück|stk|unité|unidad|pezzo|stuk|serving|sq\.?\s?ft)(?![\p{L}])/iu;

const UNIT_WORDS = new RegExp(`^\\s*\\)?\\s*(?:\\/|${PER_NATIVE})\\s*(?:\\d+(?:[.,]\\d+)?\\s*)?(?:${longest(UNIT_NATIVE)})(?![\\p{L}\\p{M}])`, "u");

/** "মাসে ৳299", "மாதத்திற்கு ₹299": how often it is paid stands first in most languages of India. */
const PAID_BEFORE = new RegExp(`(?<![\\p{L}\\p{M}])(${longest(Object.keys(EACH_NATIVE).join("|"))})\\s*:?\\s*$`, "u");

const isRupee = (sign: string, u: string): boolean => u === "INR" || /^(?:₹|Rs)/.test(sign);
interface Found { n: number; u: string; from: number; to: number; many?: true }

/** The amounts in a line, in order. `page` settles signs that many countries share and the marks in a number. */
export function amounts(raw: string, page: PageWords = {}): Found[] {
  const line = nativeSpelling(raw);
  if (line.length > 1200 || !/\d/.test(line)) return [];
  const num = new RegExp(page.lang && SPACED.test(page.lang) ? NUM_SPACED : NUM, "gu"), nums = [...line.matchAll(num)].map((m) => ({ s: m[0], from: m.index, to: m.index + m[0].length, taken: false }));
  const out: Found[] = [];
  const signs = [...line.matchAll(SIGN)], first = signs[0], last = signs[signs.length - 1];
  const near = (a: number, b: number) => b >= a && b - a <= 2 && /^[\s\u00a0]*$/.test(line.slice(a, b));
  // Where the line puts its signs, when its first and its last amount agree: "1.299,00 €1.599,00 €" is two amounts, not one.
  let side: "before" | "after" | null = !first || !last ? null
    : !nums.some((x) => near(x.to, first.index)) ? "before" : !nums.some((x) => near(last.index + last[0].length, x.from)) ? "after" : null;
  for (const m of signs) {
    const sign = m[0], at = m.index, end = at + sign.length;
    if (/^[A-Z]{3}$/.test(sign) && (!isCurrency(sign) || (WORDY.has(sign) && page.currency !== sign))) continue;
    // "INR ₹1,299": the code only says again what the sign does.
    if (/^[A-Z]{3}$/.test(sign) && /^\s?[$€£¥₹₩]/.test(line.slice(end))) continue;
    if (BEHIND.test(sign) && /\d(?:\/-)?\D*$/.test(line.slice(Math.max(0, at - 14), at))) {
      const own = nums.find((n) => !n.taken && n.to <= at && BETWEEN.test(line.slice(n.to, at))), many = own && BETWEEN.exec(line.slice(own.to, at))?.[1], n = own ? readNumber(own.s, page.lang, true) : null, u = currencyOf(nativeSign(sign), page);
      if (own && n !== null && u !== null) { own.taken = true; side = "after"; out.push({ n: Math.round(n * (many ? (IS_CRORE.test(many) ? 1e7 : 1e5) : 1) * 100) / 100, u, from: own.from, to: end, ...(many ? { many: true as const } : {}) }); }
      if (own || !RUPEE_BEFORE.split("|").includes(sign)) continue;
    }
    const gap = (a: number, b: number) => (near(a, b) ? b - a : -1);
    // "30,– €" and "49.- CHF" have their dash between the two.
    const dashed = /[.,]?\s?[-–—]{1,2}\s?$/.exec(line.slice(0, at)), leftEnd = dashed ? at - dashed[0].length : at;
    const right = nums.find((n) => !n.taken && gap(end, n.from) >= 0), left = nums.find((n) => !n.taken && gap(n.to, leftEnd) >= 0 && n.to <= at);
    let pick = right ?? left;
    if (right && left) {
      const l = gap(left.to, leftEnd), r = gap(end, right.from);
      pick = BEFORE.test(sign) ? right : side ? (side === "after" ? left : right) : l !== r ? (l < r ? left : right) : LANG_BEFORE.test(page.lang ?? "en") ? right : left;
    }
    if (!pick) continue;
    side = pick === right ? "before" : "after";
    const u = currencyOf(nativeSign(sign.replace(/\.$/, "")), page), n = readNumber(pick.s, page.lang, true);
    pick.taken = true;
    if (u === null || n === null) continue;
    let to = Math.max(end, pick.to), by = 1, many: true | undefined;
    const word = MANY.exec(line.slice(to));
    let more = 0;
    if (word) {
      by = IS_CRORE.test(word[1] ?? "") ? 1e7 : 1e5; to += word[0].length; many = true;
      const rest = by === 1e7 ? AND_LAKH.exec(line.slice(to)) : null;
      if (rest) { const from = to; more = Number(rest[1]) * 1e5; to += rest[0].length; for (const x of nums) if (x.from >= from && x.to <= to) x.taken = true; }
    } else if (pick === right && isRupee(sign, u) && n < 1000 && !/,/.test(pick.s)) {
      const short = SHORT.exec(line.slice(to)), span = short ? null : RANGE.exec(line.slice(to));
      if (short && (short[1] || n < 100)) { by = short[1] === "K" ? 1e3 : 1e5; to += short[0].length; many = true; }
      if (span) {
        // "₹85 - 1.2 Cr" is 85 lakh to anyone who reads it, but the page did not say so: no price is better than ₹85.
        if (n > Number(span[1])) continue;
        by = IS_CRORE.test((span[2] ?? "").trim()) ? 1e7 : 1e5; many = true;
      }
    }
    // "499/-", "49.–", "30,–": the marks that say "and no more".
    to += /^(?:\/-|[.,]?[-–—]{1,2}(?=\s|$|[)*.,;$€£¥₹]))/.exec(line.slice(to))?.[0].length ?? 0;
    // "₹2,999 M" or "$5 million" is not a price anybody pays in a shop.
    if (/^\s?(?:million|billion|mio|bn|mrd)\b/i.test(line.slice(to))) continue;
    out.push({ n: Math.round((n * by + more) * 100) / 100, u, from: Math.min(at, pick.from), to, ...(many ? { many } : {}) });
  }
  return out.sort((a, b) => a.from - b.from);
}

// ------------------------------------------------------------------ what each one is

const w = (s: string) => new RegExp(String.raw`(?<![\p{L}\p{M}\p{N}])(?:${nativeSpelling(s)})(?![\p{L}\p{M}\p{N}])`, "iu");
const SOFT = w(String.raw`m\.?\s?r\.?\s?p\.?(?:\s*\(?(?:incl|inclusive)[^)]{0,30}\)?)?|regular price|normal price|normalpreis|prix normal|precio normal|prezzo normale|ordinarie pris|preço de tabela|${MRP_NATIVE}`);
/** What stands before an amount. The first that fits is it, so the narrow ones come first. */
const LEADS: readonly (readonly [PriceKind, RegExp])[] = ([
  ["save", w("you save|save|saving|savings|discount(?: of)?|sie sparen|sparen|ersparnis|spare|économisez|vous économisez|ahorra|ahorras|risparmi|bespaar|je bespaart|upto|up to|flat|extra|cashback(?: of)?|earn|get|worth")],
  ["total", w("sub\\s?total|cart|basket|bag|order total|grand total|total amount|warenkorb|zwischensumme|panier|sous-total|carrito|carrello|winkelwagen|wallet|balance")],
  ["ship", w("shipping|delivery|postage|versand(?:kosten)?|lieferung|livraison|envío|gastos de envío|spedizione|verzend(?:kosten|ing)?|frete|(?:orders?|purchases?|spend|carts?) (?:over|above|of|below|under)|free (?:over|above|from)|minimum(?: order| purchase)?|min\\.?(?: order| purchase)?")],
  ["part", w("emi|no[- ]cost emi|instal?ments?|payments? of|pay later|klarna|afterpay|clearpay|affirm|raten|monatsrate|rate ab|mensualités?|cuotas?|rate da|termijnen|parcelas?|\\d{1,2}\\s?x(?: de)?|x\\s?\\d{1,2}")],
  ["intro", w("free trial|trial|introductory|intro price|for the first \\w+(?: months?)?|first (?:month|year)|einführungspreis")],
  ["extra", w("dont|davon|protection(?: plan)?|warranty|insurance|gift ?wrap|exchange(?: value| bonus| offer)?|deposit|pfand|garantie(?:verlängerung)?|assembly|installation|add[- ]on|screen care|handling|convenience fee|fee")],
  ["used", w("used|refurbished|renewed|open[- ]box|pre[- ]owned|second[- ]hand|other sellers|all sellers|new & used|new and used|gebraucht|refurbed|b-ware|occasion|reconditionné|usato|segunda mano|tweedehands")],
  ["coupon", w("coupon(?: price)?|with (?:the )?(?:code|coupon|offers?|bank offer|exchange|card)|use code|promo code|voucher|after (?:coupon|cashback|offers?|exchange)|effective price|buy at|bank offer|special offer price with|gutschein|mit code|avec (?:le )?code|con (?:el )?(?:código|codice)|met code|credit card|debit card|upi")],
  ["member", w("members?(?:hip)?(?: price)?|member's|club(?:card)?(?: price)?|prime(?: price| member)?|loyalty(?: price)?|plus price|rewards? price|insider(?: price)?|vip price|nectar(?: price)?|with a? ?free account|subscribe (?:&|and) save|subscription price|mitglieder(?:preis)?|adhérents?|socios?|soci|leden(?:prijs)?|neu ?pass|circle price|black price")],
  ["was", w("was|were|list price|rrp|r\\.r\\.p\\.|srp|msrp|rcp|recommended(?: retail)? price|original(?:ly)?(?: price)?|old price|before|before discount|previous(?:ly)?(?: price)?|compare at(?: price)?|typical price|usual(?:ly)?(?: price)?|lowest price in (?:the )?last 30 days|30-day (?:low|price)|tiefstpreis[^€]{0,30}|(?:prix|precio|prezzo) (?:le )?(?:plus bas|más bajo|più basso)[^€]{0,30}|laagste prijs[^€]{0,30}|actual price|strike price|uvp|unverb\\.? preisempfehlung|statt|vorher|bisher(?:iger preis)?|alter preis|streichpreis|ursprünglich|niedrigster preis[^.]{0,30}|prix (?:de base|conseillé|habituel|barré|initial)|au lieu de|avant|précédent|precio (?:anterior|original|recomendado|habitual)|antes|pvpr|en vez de|prezzo (?:di listino|consigliato|precedente|originale)|invece di|listino|adviesprijs|normaal|was:|oude prijs|preço (?:original|normal)|preço de|de:|(?<=^\\W*)de(?=\\s*$)")],
  ["from", w("from|starts? (?:at|from)|starting (?:at|from|price)|as low as|onwards|ab|à partir de|dès|desde|a partire da|da|vanaf|a partir de|fra|från|od")],
  ["now", w("now|now only|only|just|today|sale(?: price)?|deal(?: price| of the day)?|special price|offer(?: price)?|our price|selling price|final price|current price|discounted price|price|your price|best price|buy now|buy for|jetzt|nur|angebot(?:spreis)?|aktionspreis|sonderpreis|preis|unser preis|neuer preis|maintenant|prix(?: promo| actuel| soldé)?|ahora|precio(?: final| actual)?|oferta|adesso|ora|prezzo(?: scontato| attuale)?|nu|voor|prijs|actie(?:prijs)?|por|preço|agora")],
] as [PriceKind, RegExp][]).map(([kind, own]) => { const more = LEADS_NATIVE[kind as keyof typeof LEADS_NATIVE]; return [kind, more ? new RegExp(`${own.source}|${w(more).source}`, "iu") : own] as const; });
/** What stands right after an amount. */
const TAILS: readonly (readonly [PriceKind, RegExp])[] = [
  ["save", /^\s*(?:\)?\s*)(?:off|discount|savings?|cashback|cash back|back|rabatt|reduziert|de réduction|de descuento|di sconto|korting|less|instant)(?![\p{L}])/iu],
  ["intro", /^\s*(?:\/|per|a|for|für|pendant|durante)?\s*(?:the )?(?:first|1st|ersten?|premiers?|primer(?:os)?|primi|\d+\s?(?:days?|weeks?|months?|mos?|monate?|mois|meses|mesi))(?:\s\w+)?(?:\s(?:months?|year|monate?|mois|meses|mesi))?(?=,|;|\s*then|\s*danach|\s*dann|\s*puis|\s*after|\.|$)/iu],
  ["part", /^\s*(?:\/|per|a|im|par|al)?\s*(?:month|mo|monat|mois|mes|mese)?\.?\s*(?:(?:x|×)\s*\d{1,2}|(?:for|über|pendant|durante)\s*\d{1,2}\s*(?:months?|mos?|monate?|mois|meses|mesi|payments?|instal?ments?))(?![\p{L}\d])/iu],
  ["part", /^\s*(?:mtl|monatlich|pro monat|\/\s?monat)?\.?,?\s*(?:in|bei|über)\s\d{1,2}\s*(?:raten|monatsraten|monate[n]?)(?![\p{L}])/iu],
  ["part", /^\s*(?:\/|per|a)?\s*(?:month|mo)?\.?\s*(?:emi|no[- ]cost emi|instal?ments?|with (?:klarna|afterpay|affirm|emi))(?![\p{L}])/iu],
  ["coupon", /^\s*(?:with|after|using|mit|avec|con|met)\s+(?:the\s+|a\s+)?(?:code|coupon|voucher|offers?|bank offers?|exchange|card|cashback|gutschein|code promo|código|codice|\w+ (?:bank |credit |debit )?card)(?![\p{L}])/iu],
  ["member", /^\s*(?:for|with|as an?|für|pour|para|per|voor)\s+(?:our\s+)?(?:(?:\w+\s)?members?(?:hip)?|prime|clubcard|nectar|plus|mitglieder|(?:les\s)?adhérents|socios|soci|leden|subscribers)(?![\p{L}])/iu],
  ["member", /^\s*(?:member(?:s|ship)?|clubcard|nectar|prime)(?:\s+price)?(?![\p{L}])/iu],
  ["ship", /^\s*(?:shipping|delivery|postage|versand|livraison|envío|spedizione|verzending|away from free)(?![\p{L}])/iu],
  ["ship", /^\s*[-–—,(]?\s*(?:entre|in|within|unter|sous|en|tra|binnen)\s+\d{1,2}\s*(?:(?:et|to|bis|y|e|en|-|–)\s*\d{1,2}\s*)?(?:jours|days|working|business|tage|werktage|días|giorni|dagen|werkdagen)(?![\p{L}])/iu],
  // What a price already holds, or what comes on top of it: a recycling fee, a levy, a deposit.
  ["extra", /^\s*(?:de\s+|d['’]\s?|pour\s+)?(?:éco[- ]?part\w*|copie privée|éco-?contribution|recycling fee|eco fee|pfand|deposit|assumed credit|statiegeld)(?![\p{L}])/iu],
  ["save", new RegExp(`^\\s*${nativeSpelling(OFF_NATIVE)}(?![\\p{L}\\p{M}])`, "u")], ["from", new RegExp(`^\\s*(?:${nativeSpelling(FROM_NATIVE)})(?![\\p{L}\\p{M}])`, "u")],
  ["was", /^\s*\(?(?:uvp|rrp|msrp|m\.?r\.?p\.?|list price|statt)\)?\s*$/iu],
];
const only = (re: RegExp) => new RegExp(String.raw`^\W*(?:${re.source})\W*$`, "iu");
const LABELS = LEADS.map(([kind, re]) => [kind, only(re)] as const), LABEL_SOFT = only(SOFT);
const THEN = w("then|afterwards|danach|dann|puis|después|poi|daarna|after that|renews (?:at|for)|thereafter");

/** What the words before an amount call it. The nearest name counts: "Was, now" is a now. */
function ledBy(words: string): { kind: PriceKind; soft?: true } | null {
  // Only the last part of the sentence belongs to the amount.
  const said = words.split(/[;|•·!]|\.\s(?=\S)|\s[-–—]\s/).pop() ?? "", near = said.slice(-60);
  if (THEN.test(near)) return { kind: "now" };
  let best: { kind: PriceKind; end: number; len: number } | null = null;
  const all = (re: RegExp) => { let last: { end: number; len: number } | null = null; for (const m of near.matchAll(new RegExp(re.source, "giu"))) last = { end: m.index + m[0].length, len: m[0].length }; return last; };
  for (const [kind, re] of LEADS) {
    const hit = all(re);
    // Of two that end at the same place the longer one is the whole name: "member price" is not a "price".
    if (hit && (!best || hit.end > best.end || (hit.end === best.end && hit.len > best.len))) best = { kind, ...hit };
  }
  const soft = all(SOFT);
  if (soft && (!best || soft.end >= best.end)) return { kind: "was", soft: true };
  if (!best) return null;
  // "with coupon price", "EMI starts at", "member price from": a plain word after a narrow one does not widen it.
  if (best.kind === "now" || best.kind === "from") for (const [kind, re] of LEADS) { const hit = kind !== "now" && kind !== "from" && kind !== "save" ? all(re) : null; if (hit && best.end - hit.end <= 22) return { kind }; }
  return { kind: best.kind };
}

/** What a line is the name of when it holds nothing else: "MRP", "Sale price:". */
export function labelOf(line: string): { kind: PriceKind; soft?: true } | null {
  if (!line || line.length > 40 || /\d/.test(line)) return null;
  line = nativeSpelling(line);
  if (LABEL_SOFT.test(line)) return { kind: "was", soft: true };
  const hit = LABELS.find(([, re]) => re.test(line));
  return hit ? { kind: hit[0] } : null;
}

/**
 * The prices in a line and what each is. `above` is the line before it: a name on a line of its own belongs to the amounts below it.
 */
export function pricesIn(raw: string, page: PageWords = {}, above = ""): Money[] {
  const line = nativeSpelling(raw);
  const found = amounts(line, page), out: Money[] = [];
  let start = 0;
  found.forEach((f, i) => {
    const next = found[i + 1], after = line.slice(f.to, next ? next.from : undefined), before = line.slice(start, f.from);
    let per: string | undefined, rest = after, end = f.to, kind: PriceKind | undefined;
    const tail = TAILS.find(([k, re]) => (k !== "was" || !next) && re.test(rest));
    const paid = PER.exec(rest);
    if (paid) { per = EACH[(paid[1] ?? "").toLowerCase()]; }
    if (tail) { kind = tail[0]; end += tail[1].exec(rest)?.[0].length ?? 0; }
    else if (paid) { end += paid[0].length; rest = after.slice(paid[0].length); }
    else { const unit = UNIT.exec(rest) ?? UNIT_WORDS.exec(rest); if (unit) { kind = "unit"; end += unit[0].length; } }
    if (!per) { const first = PAID_BEFORE.exec(before)?.[1]; if (first) per = EACH[first]; }
    const lead = ledBy(before);
    let soft = lead?.soft;
    // "Save ₹200", "Delivery ₹40", "MRP ₹2,999" say it before; a tail only fills in what they leave open.
    if (lead && (!kind || (lead.kind !== "now" && lead.kind !== "from"))) kind = kind === "unit" || kind === "save" ? kind : lead.kind;
    // "+ € 3,99": on top of the price, whatever it is for.
    if (!kind && /(?:^|\s)\+\s*$/.test(before)) kind = "extra";
    if (!kind && i === 0 && !/[\p{L}]/u.test(before)) { const named = labelOf(above); if (named) { kind = named.kind; soft = named.soft; } }
    // "€ 159,–€159,00": said twice, once for the eye and once for a screen reader.
    const same = out[i - 1];
    if (!kind && same && same.n === f.n && same.u === f.u && !before.trim()) { kind = same.kind === "plain" ? undefined : same.kind; soft = same.soft; }
    // "₹4,999 – ₹7,999": the first of a range is where it starts.
    if ((!kind || kind === "now") && next && /^\s*(?:-|–|—|to|bis|à|a|bis zu)\s*$/i.test(after)) kind = "from";
    if ((!kind || kind === "now") && i > 0 && out[i - 1]?.kind === "from" && /^\s*(?:-|–|—|to|bis|à|a)\s*$/i.test(before)) kind = "from";
    out.push({ n: f.n, u: f.u, ...(per ? { per } : {}), kind: kind ?? "plain", ...(soft && kind === "was" ? { soft } : {}), text: line.slice(f.from, f.to).trim(), from: f.from, to: f.to });
    start = Math.min(end, next ? next.from : line.length);
  });
  return out;
}
