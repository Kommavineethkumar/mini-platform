// What a page says about something that is paid again and again, or has to be paid by a day: a page of plans, the order of a subscription,
// an account page, an invoice. "Add from this page" hands it to Bills, whose form the person checks (`create.bill`, docs/CONTRACT.md
// § 3.8; docs/design/page-offers.md). Pure, and read on this device from the lines and prices that ./plans.ts and ./money.ts read.
//
// It says less rather than something wrong. With several prices none is chosen. A sum counts as a bill only beside the words that say it is
// due and the day it is due on. "5/1/2027" is handed on as written where nothing says which of its two days is meant. And no line of the
// page leaves here: only the service's name, amounts, days and what a plan is called, never a number of a card, an account or an invoice.
import { addDays, isDay } from "@mini/sdk/days";
import { siteName } from "../../core/icon";
import { IN_WORD, plainDigits } from "../../core/letters";
import { registrableDomain } from "../../core/prompts";
import { pricesIn } from "./money";
import { inMinor, type PlanPrice, plansOn, type Unit } from "./plans";
import { localMoney, saidMoney, type ShopPage } from "./read";

export interface BillDue { amount: number; currency: string; guessed?: true }
export interface PageBill {
  /** The service, in the page's own words. Untrusted. */
  title: string;
  /** What is paid again and again; none for the first months only. */
  prices: PlanPrice[];
  /** What a bill asks for once, when the page shows no price that comes again. */
  due?: BillDue;
  /** The day of the next payment, `YYYY-MM-DD`. */
  next?: string;
  /** That day as the page writes it, when it can be read as two. */
  said?: string;
  /** A free trial that is offered, or the day the person's own ends. */
  trial?: { days: number } | { months: number } | { until: string };
  /** A page of prices for anybody, and not the person's own order, account or bill. */
  open?: true;
}

const LINES = 3000, LINE = 400;
const word = (s: string): RegExp => new RegExp(`(?<!${IN_WORD})(?:${s})(?!${IN_WORD})`, "iu");

// ------------------------------------------------------------------ days

const MONTH_NAMES = new Map<string, ReadonlyMap<string, number>>();
/** The names of the months, long and short, as a language writes them alone and within a date. */
export function monthsOf(lang: string): ReadonlyMap<string, number> {
  const kept = MONTH_NAMES.get(lang);
  if (kept) return kept;
  const out = new Map<string, number>();
  for (const style of ["long", "short"] as const) for (const day of [undefined, "numeric"] as const) {
    try {
      const f = new Intl.DateTimeFormat(lang, { month: style, ...(day ? { day } : {}), timeZone: "UTC" });
      for (let m = 0; m < 12; m++) { const name = f.formatToParts(Date.UTC(2026, m, 15)).find((p) => p.type === "month")?.value.toLowerCase().replace(/\.$/, ""); if (name && /\p{L}{2}/u.test(name)) out.set(name, m + 1); }
    } catch { /* a language this device does not know */ }
  }
  if (lang === "en") out.set("sept", 9);
  MONTH_NAMES.set(lang, out);
  return out;
}
const pad = (n: number): string => String(n).padStart(2, "0");
const real = (y: number, m: number, d: number): string | null => { const day = `${y < 100 ? 2000 + y : y}-${pad(m)}-${pad(d)}`; return isDay(day) ? day : null; };
/** Which comes first in 5/1/2027: the day, the month, or nobody can say. */
function orderOf(page: ShopPage, currency: string | undefined): "day" | "month" | null {
  const [lang = "", region = ""] = (page.lang ?? "").toLowerCase().split(/[-_]/);
  if (region === "us") return "month";
  // English alone is written on both sides; Canada writes both.
  if (region === "ca") return null;
  return region.length === 2 || (lang && lang !== "en") || currency === "INR" ? "day" : null;
}

/** The first day named in `text`: read, or as written when it could be two days. */
export function dayIn(text: string, page: ShopPage, today: string, currency?: string): { day: string } | { said: string } | null {
  const s = plainDigits(text), lang = (page.lang ?? "").toLowerCase().split(/[-_]/)[0] ?? "", names = new Map([...monthsOf("en"), ...(/^[a-z]{2,3}$/.test(lang) && lang !== "en" ? monthsOf(lang) : [])]);
  const month = [...names.keys()].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const found: { at: number; got: { day: string } | { said: string } }[] = [];
  /** Without a year it is the next one there is. */
  const named = (d: string | undefined, m: string | undefined, y: string | undefined): string | null => {
    const mo = names.get((m ?? "").toLowerCase()), year = Number(today.slice(0, 4));
    if (!mo) return null;
    return y ? real(Number(y), mo, Number(d)) : [year, year + 1].map((n) => real(n, mo, Number(d))).find((x) => x !== null && x >= today) ?? null;
  };
  const add = (m: RegExpExecArray | null, day: string | null | undefined) => { if (m && day) found.push({ at: m.index, got: { day } }); };
  const iso = /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/.exec(s);
  add(iso, iso && real(Number(iso[1]), Number(iso[2]), Number(iso[3])));
  const dm = new RegExp(`(?<![\\d.,/])(\\d{1,2})(?:st|nd|rd|th|er|º|\\.)?[\\s-]*(?:of |de |d['’])?(${month})(?!${IN_WORD})\\.?(?:[\\s,-]*(?:de |del )?(\\d{4})(?!\\d))?`, "iu").exec(s);
  add(dm, dm && named(dm[1], dm[2], dm[3]));
  const md = new RegExp(`(?<!${IN_WORD})(${month})\\.?[\\s-]*(\\d{1,2})(?:st|nd|rd|th)?(?![\\d/]|[.,]\\d)(?:[\\s,-]*(\\d{4})(?!\\d))?`, "iu").exec(s);
  add(md, md && named(md[2], md[1], md[3]));
  const num = /(?<![\d./-])(\d{1,2})([./-])(\d{1,2})\2(\d{4}|\d{2})(?![\d./-]*\d)/.exec(s);
  if (num) {
    const [, a = "", dot, b = "", y = ""] = num, x = Number(a), z = Number(b), order = x === z || z > 12 || x > 12 ? (x > 12 || x === z ? "day" : "month") : dot === "." ? "day" : orderOf(page, currency);
    const day = order === "day" ? real(Number(y), z, x) : order === "month" ? real(Number(y), x, z) : null;
    if (day) found.push({ at: num.index, got: { day } });
    else if (!order) found.push({ at: num.index, got: { said: num[0] } });
  }
  const away = /(?<![\p{L}])(?:in|within)\s+(\d{1,3})\s+days?(?!\p{L})/iu.exec(s);
  add(away, away && addDays(today, Number(away[1])));
  const near = /(?<!\p{L})(today|tomorrow)(?!\p{L})/iu.exec(s);
  add(near, near && addDays(today, near[1]?.toLowerCase() === "tomorrow" ? 1 : 0));
  // Of two readings at one place the one with the year in it was tried first.
  return found.sort((a, b) => a.at - b.at)[0]?.got ?? null;
}

/** What stands before the day of the next payment, best first: the end of the person's trial, the next payment, the day a bill is due. */
const TRIAL_ENDS = word("(?:free )?trial (?:period )?(?:ends?|until|through|expires|is over|runs until|lasts until)|free until|testphase endet|probe(?:zeit|monat) endet|(?:période d['’])?essai (?:gratuit )?(?:se termine|jusqu['’]au)|prueba (?:gratuita )?(?:termina|hasta)|prova (?:gratuita )?(?:termina|scade)|proefperiode eindigt");
const NEXT = word(
  "next (?:payment|billing|bill|charge|invoice|renewal|debit|instal?ment)(?: date| cycle| due| on| is)*|(?:auto[- ]?)?renew(?:s|al|ed)?(?: date)?|(?:first|upcoming) (?:payment|charge|bill)(?: date)?|billing date|(?:will be|['’]ll be) (?:charged|billed)|autopay date"
  + "|nächste (?:zahlung|abbuchung|rechnung)|verlängert sich|prochain(?:e)? (?:paiement|prélèvement|facture|échéance)|renouvel(?:é|le|lement)|próximo (?:pago|cobro|pagamento)|se renueva|renova(?:ção)?|prossim[oa] (?:pagamento|addebito|rinnovo)|si rinnova|volgende (?:betaling|afschrijving)|wordt verlengd"
  + "|अगला (?:भुगतान|बिल)|नवीनीकरण");
const DUE_BY = word("due (?:date|on|by)|(?:payment|amount|balance|bill|invoice|total)(?: is)? due|pay(?:able)? (?:by|before|on or before)|last date(?: (?:to pay|of payment|for payment))?|fällig(?: am|keitsdatum)?|zahlbar bis|échéance|date limite|vencimiento|vence|fecha límite|scadenza|scade|vervaldatum|te betalen voor|vencimento|देय तिथि|अंतिम तिथि");
/** A day that is over, or about something else. */
const PASSED = word("last (?:payment|charged|billed|invoice)|paid (?:on|by)|payment received|ordered(?: on)?|order(?:ed)? date|invoice date|bill date|issued|purchased|started|member since|joined|delivery|delivered|arriv\\w+|refund\\w*|return\\w*|bezahlt|rechnungsdatum|payé|pagado|pagato");

type Said = { day: string } | { said: string };
/** The day beside a cue: after it on the line, before it, or alone on one of the next two lines. Only one that is still to come. */
function dayBy(cue: RegExp, lines: readonly string[], page: ShopPage, today: string, currency?: string): Said | null {
  const ahead = (d: Said | null): Said | null => (d && (!("day" in d) || (d.day >= today && d.day <= addDays(today, 1200))) ? d : null);
  let written: Said | null = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i] ?? "", m = l.length <= LINE ? cue.exec(l) : null;
    if (!m) continue;
    const rest = l.slice(m.index + m[0].length).split(/(?:[!?;|•]|(?<!\d)\.)(?=\s+\p{Lu}|\s*$)/u)[0]?.slice(0, 90) ?? "", before = l.slice(Math.max(0, m.index - 40), m.index);
    let got = PASSED.test(rest.slice(0, 40)) ? null : dayIn(rest, page, today, currency);
    // "On 5 January you will be charged ₹119", and "Next payment" over "5 January 2027".
    if (!got && !PASSED.test(before)) got = dayIn(before, page, today, currency);
    for (let j = i + 1; !got && j <= i + 2; j++) { const under = lines[j] ?? ""; if (under.length > 40 || cue.test(under) || PASSED.test(under)) break; got = dayIn(under, page, today, currency); }
    const ok = ahead(got);
    if (ok && "day" in ok) return ok;
    written ??= ok;
  }
  return written;
}

// ------------------------------------------------------------------ sums

const OWED = word("(?:total |net )?(?:amount|balance|payment|total|bill)(?: is| now)? (?:due|payable|to (?:be )?pa(?:y|id))|(?:total|amount) (?:outstanding|payable)|please pay|you owe|due(?: now)?|bill amount|current bill|zu zahlen(?:der betrag)?|(?:zahl|rechnungs)betrag|(?:montant|total|solde) (?:à payer|dû)|net à payer|(?:importe|total) a pagar|totale? (?:da pagare|dovuto)|importo dovuto|te betalen|(?:total|valor) a pagar|(?:कुल )?देय राशि|भुगतान राशि");
const LATE = word("after (?:the )?due(?: date)?|if paid (?:late|after)|late(?: payment)?(?: fee| charge)?|overdue fee|minimum|min\\.?|previous|last (?:bill|month)|arrears|mindestbetrag|mínimo|minimo|minimum");
const TOTAL = word("(?:order |grand )?total(?: paid| charged| today)?|(?:amount|you) paid|(?:you )?(?:were|was|have been) charged|amount charged|gesamt(?:betrag|summe)?|montant total|importe total|totale|totaal|कुल");
/** "Renews every year", "Yearly plan", "billed quarterly": how often a sum comes again. */
const PLAN = "(?:plan|subscription|membership|billing|renewal|pack)", AGAIN = "(?:auto[- ]?)?(?:renews?|billed|charged|paid|renewed)";
const ROUNDS: readonly (readonly [RegExp, number, Unit])[] = ([["year", 1, "year", "yearly|annual|annually"], ["month", 1, "month", "monthly"], ["quarter|3 months", 3, "month", "quarterly|3[- ]months?"], ["6 months", 6, "month", "half[- ]yearly|6[- ]months?"], ["week", 1, "week", "weekly"]] as const)
  .map(([noun, every, unit, adverb]) => [word(`${AGAIN} (?:automatically )?(?:every|each|once a|per) (?:${noun})|${AGAIN} (?:automatically )?(?:${adverb})|(?:${adverb}) ${PLAN}|every (?:${noun}) until`), every, unit]);

/** The one sum that stands beside `label`. Null when there is none, or when two differ. */
function sumBy(label: RegExp, lines: readonly string[], page: ShopPage, currency: string | undefined): BillDue | null {
  const words = { ...(page.lang ? { lang: page.lang } : {}), ...(currency ? { currency } : {}), site: page.url }, sums = new Map<string, BillDue>();
  lines.forEach((l, i) => {
    if (l.length > LINE || LATE.test(l)) return;
    const m = label.exec(l), above = (lines[i - 1] ?? "").length <= 60 && label.test(lines[i - 1] ?? "") && !LATE.test(lines[i - 1] ?? "") && !/\d/.test(lines[i - 1] ?? "");
    if (!m && !above) return;
    // The first amount after the label; on a line of its own the only one.
    const all = pricesIn(l, words), hit = m ? all.find((p) => p.from >= m.index) ?? (all.length === 1 ? all[0] : undefined) : all.length === 1 ? all[0] : undefined, sum = hit && !/^(?:save|was|ship|coupon)$/.test(hit.kind) ? inMinor(hit.n, hit.u) : null;
    if (sum) sums.set(`${sum.currency}${sum.amount}`, sum);
  });
  return sums.size === 1 ? [...sums.values()][0] ?? null : null;
}

// ------------------------------------------------------------------ a free trial

const FREE = "(?:free|kostenlos|gratis|gratuit(?:e?s)?|gratuitos?|gratuiti?)", SPAN = "(\\d{1,3}|one|two|three)[\\s-]*(days?|weeks?|months?|tage?|wochen?|monate?n?|jours?|semaines?|mois|días?|semanas?|mes(?:es)?|giorni|settiman[ae]|mes[ei]|dagen|we(?:ek|ken)|maand(?:en)?|दिन|महीने|महीना)";
const TRIALS: readonly RegExp[] = [
  new RegExp(`${SPAN}[\\s-]*(?:of |for |de |d['’])?(?:${FREE}|trial|testen|essai|prueba|prova)(?!\\s*(?:returns?|delivery|shipping|exchange|replacement|cancell?ation|retour|versand|livraison))`, "iu"),
  new RegExp(`(?:${FREE}|[€$£₹]\\s?0(?:[.,]00)?|0(?:[.,]00)?\\s?€)\\s*(?:trial )?(?:for |für |pendant |durante |per |voor )?(?:the first |up to |die ersten |les |i primi )?${SPAN}`, "iu"),
  new RegExp(`(?:first|erste[rn]?|premiers?|primer(?:os)?|primi|eerste)\\s+()(month|week|monat|mois|mes|mese|maand)\\s+(?:is |ist |est |es |è )?${FREE}`, "iu"),
];
const COUNT: Record<string, number> = { one: 1, two: 2, three: 3, "": 1 };
/** The trial the page offers, when it offers one. Two plans with two trials leave it open. */
function trialOn(lines: readonly string[]): { days: number } | { months: number } | null {
  const found = new Map<string, { days: number } | { months: number }>();
  for (const l of lines) {
    if (l.length > LINE) continue;
    for (const re of TRIALS) {
      const m = re.exec(plainDigits(l)), n = m ? COUNT[(m[1] ?? "").toLowerCase()] ?? Number(m[1]) : 0, unit = (m?.[2] ?? "").toLowerCase();
      if (!m || !(n > 0)) continue;
      const days = /^(?:d|tag|jour|dí|gior|दिन)/.test(unit) ? n : /^(?:w|sem|sett)/.test(unit) ? n * 7 : 0, t = days ? { days } : { months: n };
      if (days ? days <= 366 : n <= 12) found.set(JSON.stringify(t), t);
      break;
    }
  }
  return found.size === 1 ? [...found.values()][0] ?? null : null;
}

// ------------------------------------------------------------------ whose bill it is

const fold = (s: string): string => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
/** A name without mail addresses and long numbers: those of an invoice, an account or a card stand in titles too. */
const clean = (s: string): string => s.replace(/\S*@\S*/g, " ").replace(/\S*\d(?:[ .-]?\d){4,}\S*/g, " ").replace(/\s+/g, " ").replace(/^[\s:|·–—#-]+|[\s:|·–—#-]+$/g, "").trim();
/** What the service is called: the name the site gives itself, the part of the title that is also its address, or the address. */
function serviceOf(page: ShopPage, site: string): string {
  let host = "";
  try { host = registrableDomain(new URL(page.url).hostname.toLowerCase()); } catch { /* no address */ }
  const own = fold(host ? siteName(host) : ""), said = clean(site);
  if (said && said.length <= 40 && !/[.!?]\s/.test(said)) return said;
  const parts = [page.title ?? "", page.heading ?? ""].flatMap((t) => t.split(/\s[-–—|·:]\s|[|·:]\s/)).map(clean).filter((p) => p && p.length <= 40);
  const named = parts.find((p) => own.length > 1 && fold(p) === own);
  if (named) return named;
  // "Bitwarden Pricing": the words of it that are the address.
  for (const p of parts) for (let a = 0, w = p.split(" "); a < w.length; a++) for (let b = a + 1; b <= w.length; b++) if (own.length > 2 && fold(w.slice(a, b).join(" ")) === own) return w.slice(a, b).join(" ");
  return host ? siteName(host).replace(/^\p{Ll}/u, (c) => c.toUpperCase()) : parts[0] ?? "";
}

/** A short line that only the person's own page has: their plan, their order, their invoice, the end of their card's number. */
const OWN = /^(?:(?:your|my) (?:current )?(?:plan|subscription|membership|order|bill|invoice)|current plan|(?:billing|payment|order) history|order (?:number|no\b|id|summary|total|confirm\w+)|thank(?:s| you) for your (?:order|purchase|payment)|(?:tax )?invoice)(?!\p{L})|(?:ending|ends) (?:in|with) \d{4}(?!\d)/iu;

/** What the page says of a bill or a subscription, or null when it says nothing of one. */
export function billOn(page: ShopPage, o: { site?: string; today: string }): PageBill | null {
  const lines = page.lines.slice(0, LINES), title = serviceOf(page, o.site ?? ""), currency = saidMoney(lines) ?? localMoney(page.url, page.lang), rupees = currency === "INR" || lines.some((l) => l.length <= LINE && /[₹]|(?<!\p{L})(?:Rs\.?|INR)\s?\d/u.test(l)) ? "INR" : currency;
  const ends = dayBy(TRIAL_ENDS, lines, page, o.today, rupees), next = dayBy(NEXT, lines, page, o.today, rupees), by = dayBy(DUE_BY, lines, page, o.today, rupees);
  const until = ends && "day" in ends ? ends.day : undefined, when = until ? { day: until } : next ?? ends;
  const day = (d: Said | null) => (!d ? {} : "day" in d ? { next: d.day } : { said: d.said });
  let prices = plansOn({ ...page, lines }).filter((p) => !p.intro);
  if (!prices.length) {
    // "Order total ₹1,189", and elsewhere "Renews every year".
    const round = ROUNDS.filter(([re]) => lines.some((l) => l.length <= LINE && re.test(l))), sum = round.length === 1 ? sumBy(TOTAL, lines, page, rupees) ?? sumBy(OWED, lines, page, rupees) : null, [once] = round;
    if (sum && once) prices = [{ plan: "", ...sum, every: once[1], unit: once[2] }];
  }
  if (prices.length) {
    const trial = until ? { until } : when ? null : trialOn(lines), own = !!when || !!by || lines.some((l) => l.length <= 60 && OWN.test(l));
    return { title, prices, ...day(when ?? by), ...(trial ? { trial } : {}), ...(own ? {} : { open: true as const }) };
  }
  const due = by || next ? sumBy(OWED, lines, page, rupees) : null;
  return due ? { title, prices: [], due, ...day(by ?? next) } : null;
}
