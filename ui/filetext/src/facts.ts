// The plain facts on an invoice, a bill or a receipt, found with rules and no AI: its own date, the total with its currency, who it
// is from, its number, and what stands after a label. Used by Recipes ("Find the date, amount and sender").
//
// It is honest about doubt. A fact that is not there, or that could be one of two things, is left empty and said so: a file put away
// under a wrong name is worse than one left where it is. Numbers and days are read the way several countries write them. A day that
// could be read two ways goes by the other days on the page, then by the way the person writes theirs, and `note` says so.
//
// The text is somebody else's words. What comes out is data for a step's input, one line each and cut short, never an instruction. Pure.
import { type Day, type DayOrder, findDay, type FoundDay } from "./days";
import { DETAIL, titleLine, usable } from "./titles";

export const FACTS = ["date", "sender", "amount", "number"] as const;
export type Fact = (typeof FACTS)[number];
export interface FactsAsked {
  /** What has to be there for `complete`. */
  what?: readonly Fact[];
  /** Also what stands after this label, such as "Customer number". */
  after?: string;
  /** How the person writes days: which comes first in 03/04/2026. Not known: such a day is left out. */
  order?: DayOrder | undefined;
}
export interface Facts {
  /** 2026-12-24 */
  date: string;
  /** Who it is from, without "Ltd" or "GmbH". */
  sender: string;
  /** 1234.56 */
  amount: string;
  /** EUR, or the sign as the page has it where that could be several ("$"). */
  currency: string;
  /** "1234.56 EUR" */
  total: string;
  number: string;
  /** What stands after the label that was asked for. */
  after: string;
  /** "2026-12-24 Acme 120.00 EUR", fit for a file's name: what was found of the facts asked for. */
  name: string;
  /** The sender, fit for a folder's name. */
  folder: string;
  /** One line for a list: "2026-12-24, Acme, 120.00 EUR". What was not found is said there. */
  line: string;
  /** What was asked for and not found, in words: "the date and the amount". Empty when all of it was. */
  missing: string;
  /** All that was asked for was found. */
  complete: boolean;
  /** Why something is missing, and how something in doubt was read. */
  note: string;
}

const MOST_CHARS = 200_000, MOST_ROWS = 3000, MOST_CELLS = 40;
type Rows = readonly (readonly string[])[];
/** Lines, each cut where a wide gap or a tab stands. An empty line is an empty row. */
const rowsOf = (text: string): Rows => text.slice(0, MOST_CHARS).split(/\r\n|\r|\n/, MOST_ROWS).map((line) => line.slice(0, 400).normalize("NFC").replace(/[\u00a0\u202f\u2007]/g, " ").split(/\t| {3,}|\s\|\s/, MOST_CELLS).map((c) => c.replace(/[*_`|]/g, " ").replace(/ +/g, " ").trim()).filter(Boolean));

/** One of these words at the start of a cell, and nothing that goes on as the same word. */
const starts = (words: string) => new RegExp(`^[\\s•·–-]{0,4}(?:${words})(?![\\p{L}\\p{N}])`, "iu");
interface Hit { row: number; cell: number; rest: string }
function* labelled(rows: Rows, label: RegExp): Generator<Hit> {
  for (const [row, cells] of rows.entries()) for (const [cell, text] of cells.entries()) {
    const m = label.exec(text);
    if (m) yield { row, cell, rest: text.slice(m.index + m[0].length).replace(/^[\s:.#№°–-]+/, (s) => (/[-–]\s*$/.test(s) && !/[:.#]/.test(s) ? "-" : "")) };
  }
}
/** What stands after a label: in its own cell, in the next one, or under it. */
function* beside(rows: Rows, { row, cell, rest }: Hit, under: boolean): Generator<string> {
  if (rest) yield rest;
  for (const next of rows[row]?.slice(cell + 1) ?? []) yield next;
  const below = rows[row + 1] ?? [];
  if (under && !rest && below.length) { const one = below[cell] ?? (below.length === 1 ? below[0] : undefined); if (one) yield one; }
}

// ---- the day ----

const OWN_DAY = starts("invoice date|(?:tax |bill(?:ing)? |statement |receipt |issue |order |document )date|date of (?:issue|invoice)|date issued|rechnungsdatum|ausstellungsdatum|belegdatum|datum der rechnung|date de (?:la )?(?:facture|facturation)|date d[’'](?:émission|emission)|fecha de (?:la )?(?:factura|emisión|expedición)|data (?:della )?fattura|data di emissione|data d[ae] (?:fatura|emissão)|factuurdatum|発行日|請求日");
const ANY_DAY = starts("date|dated|issued(?: on)?|datum|fecha|data");
/** Days that are not the page's own. */
const OTHER_DAY = /\b(?:due|pay(?:ment|able)? by|valid|expir\w*|deliver\w*|birth|period|from|until|to|fällig\w*|zahlbar|liefer\w*|leistung\w*|échéance|livraison|vencimiento|entrega|scadenza|vervaldatum|vencimento)\b/iu;
const TWO_WAYS = /(?<![\d./-])(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})(?![\d/]|[.-]\d)/g;
/** Years written short, and the signs East Asia writes a day with. */
const whole = (text: string) => text.replace(/(\d{4})\s?年\s?(\d{1,2})\s?月\s?(\d{1,2})\s?日/g, "$1-$2-$3").replace(TWO_WAYS, (all, a: string, sep: string, b: string, y: string) => (y.length === 2 ? `${a}${sep}${b}${sep}20${y}` : all));

/** Which way the page itself writes days, going by those that can only be read one way. */
function ownOrder(text: string): DayOrder | undefined {
  let day = false, month = false;
  for (const [, a, sep, b] of text.matchAll(TWO_WAYS)) { if (sep === "." || Number(a) > 12) day = true; else if (Number(b) > 12) month = true; }
  return day === month ? undefined : day ? "dmy" : "mdy";
}
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const written = ({ y, m, d }: Day, order: DayOrder) => (order === "mdy" ? `${MONTHS[m - 1]} ${d}, ${y}` : `${d} ${MONTHS[m - 1]} ${y}`);
const iso = ({ y, m, d }: Day) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

function dayOf(rows: Rows, text: string, person: DayOrder | undefined): { day?: Day; said?: string } {
  const page = ownOrder(text), order = page ?? person;
  let doubt: string | undefined;
  /** The day in a text, with what to say of one that could be read two ways. */
  const read = (raw: string): (FoundDay & { said?: string }) | undefined => {
    const t = whole(raw), sure = findDay(t);
    if (sure) return sure;
    const guess = findDay(t, order ?? "dmy");
    if (!guess) return undefined;
    const as = t.slice(guess.at, guess.at + guess.length);
    if (!order) { doubt ??= as; return undefined; }
    return { ...guess, ...(page ? {} : { said: `${as} was read as ${written(guess.day, order)}, the way you write dates.` }) };
  };
  const done = (f: FoundDay & { said?: string }) => ({ day: f.day, ...(f.said ? { said: f.said } : {}) });
  for (const label of [OWN_DAY, ANY_DAY]) for (const hit of labelled(rows, label)) for (const value of beside(rows, hit, true)) {
    const f = read(value.slice(0, 80));
    if (f && f.at < 4) return done(f);
  }
  const loose: (FoundDay & { said?: string })[] = [];
  for (const [i, cells] of rows.entries()) for (const [c, cell] of cells.entries()) {
    if (OTHER_DAY.test(cell) || OTHER_DAY.test(cells[c - 1] ?? "") || (cells.length === 1 && /:$/.test(rows[i - 1]?.[0] ?? "") && OTHER_DAY.test(rows[i - 1]?.[0] ?? ""))) continue;
    const f = read(cell);
    if (!f) continue;
    // A letter: its day stands on its own near the top.
    if (i < 25 && cell.length <= 40 && cell.length - f.length <= 14) return done(f);
    loose.push(f);
  }
  // Somewhere in the text: only when there is no other to take it for.
  const first = loose[0];
  if (first && loose.every((f) => iso(f.day) === iso(first.day))) return done(first);
  return { ...(doubt && !loose.length ? { said: `The date ${doubt} can be read two ways, so it was left out.` } : loose.length ? { said: "There are several dates, and none says it is the document’s own." } : {}) };
}

// ---- money ----

const CODES = "USD|EUR|GBP|INR|JPY|CNY|CHF|SEK|NOK|DKK|PLN|CZK|HUF|RON|BGN|TRY|RUB|UAH|ILS|AED|SAR|QAR|KWD|BHD|OMR|JOD|EGP|ZAR|NGN|KES|GHS|MAD|BRL|MXN|ARS|CLP|COP|PEN|CAD|AUD|NZD|SGD|HKD|TWD|KRW|THB|MYR|IDR|PHP|VND|PKR|BDT|LKR|NPR";
const SIGNS: Readonly<Record<string, string>> = {
  "us$": "USD", "c$": "CAD", "ca$": "CAD", "a$": "AUD", "au$": "AUD", "nz$": "NZD", "hk$": "HKD", "s$": "SGD", "r$": "BRL", "mx$": "MXN", "nt$": "TWD", "€": "EUR", "£": "GBP", "₹": "INR", "₩": "KRW", "₪": "ILS", "₺": "TRY", "₽": "RUB", "₴": "UAH", "₦": "NGN", "₱": "PHP", "฿": "THB", "₫": "VND",
  "zł": "PLN", "kč": "CZK", "ft": "HUF", "lei": "RON", "fr.": "CHF", "sfr.": "CHF", euro: "EUR", euros: "EUR", "円": "JPY", "元": "CNY",
};
/** Signs that several countries share: the page's own code decides, and without one the sign stays as it is. */
const SHARED: Readonly<Record<string, { sign: string; codes: readonly string[] }>> = {
  $: { sign: "$", codes: ["USD", "CAD", "AUD", "NZD", "SGD", "HKD", "MXN", "TWD", "ARS", "CLP", "COP"] }, "¥": { sign: "¥", codes: ["JPY", "CNY"] },
  kr: { sign: "kr", codes: ["SEK", "NOK", "DKK"] }, rs: { sign: "Rs", codes: ["INR", "PKR", "LKR", "NPR"] },
};
const SIGN = `(?:US|CA?|AU?|NZ|HK|S|R|MX|NT)?\\$|[€£₹¥₩₪₺₽₴₦₱฿₫円元]|(?:${CODES})(?![a-z])|(?:zł|kč|ft|lei|kr|euros?)(?![\\p{L}])|rs\\.?(?![\\p{L}])|s?fr\\.`;
const NUMBER = "\\d{1,3}(?:[.,'’ ]\\d{2,3})+(?:[.,]\\d{1,3})?(?!\\d)|\\d+(?:[.,]\\d{1,3})?(?![\\d]|[.,]\\d)";
const MONEY = new RegExp(`(?<![\\p{L}\\d.,/-])(\\(|[-−–])?\\s?(${SIGN})?\\s?([-−–])?\\s?(${NUMBER})(?:\\s?([-−])(?!\\d))?\\s?(${SIGN})?`, "giu");
const NO_CENTS = new Set(["JPY", "KRW", "VND", "CLP", "IDR", "HUF"]), THREE = new Set(["KWD", "BHD", "OMR", "JOD"]);

/** "1.234,56", "1,23,456.00", "1 234,56" and "1'234.50" as 1234.56. Nothing when its groups make no number. */
export function plainNumber(raw: string, currency = ""): string | undefined {
  let s = raw.trim();
  if (/[ '’]/.test(s)) { if (!/^\d{1,3}(?:[ '’]\d{3})+(?:[.,]\d{1,2})?$/.test(s)) return undefined; s = s.replace(/[ '’]/g, ""); }
  const marks = s.match(/[.,]/g) ?? [], last = marks[marks.length - 1];
  if (!last) return /^\d+$/.test(s) ? s : undefined;
  const at = s.lastIndexOf(last), tail = s.slice(at + 1), same = marks.every((m) => m === last);
  const cents = !same || (marks.length === 1 && (tail.length < 3 || THREE.has(currency)));
  if (cents && tail.length > (THREE.has(currency) ? 3 : 2)) return undefined;
  const front = cents ? s.slice(0, at) : s;
  // Groups of three, or India's: two, two, and three at the end.
  if (/[.,]/.test(front) && !/^\d{1,3}(?:([.,])\d{3})(?:\1\d{3})*$/.test(front) && !/^\d{1,2}(?:,\d{2})*,\d{3}$/.test(front)) return undefined;
  return front.replace(/[.,]/g, "") + (cents ? `.${tail}` : "");
}

interface Money { value: string; sign: string; at: number; length: number }
function moneyIn(text: string): Money[] {
  const out: Money[] = [];
  for (const m of text.matchAll(MONEY)) {
    const sign = m[2] ?? m[6] ?? "", low = sign.toLowerCase().replace(/^rs\.$/, "rs"), currency = SIGNS[low] ?? (new RegExp(`^(?:${CODES})$`, "i").test(sign) ? sign.toUpperCase() : low), n = plainNumber(m[4] ?? "", currency);
    if (n !== undefined) out.push({ value: (m[1] || m[3] || m[5] ? "-" : "") + n, sign: currency, at: m.index, length: m[0].length });
  }
  return out;
}

/** The labels of what is to be paid, the surest first. */
const TOTALS: readonly { label: RegExp; under: boolean }[] = [
  { under: true, label: starts("(?:total )?amount due|balance due|total due|(?:total|amount|net) payable|(?:amount|total) to pay|to pay|please pay|zu zahlen(?:der betrag)?|zahlbetrag|zahlungsbetrag|net à payer|(?:montant|total) à payer|total a pagar|importe a pagar|totale da pagare|(?:totaal )?te betalen|valor a pagar|ご請求金額") },
  { under: true, label: starts("grand total|invoice (?:total|amount|value)|total (?:invoice )?(?:amount|value|price|cost)|gross total|total gross|order total|total (?:paid|charged)|amount (?:paid|charged)|gesamtbetrag|rechnungsbetrag|rechnungssumme|endbetrag|endsumme|gesamtsumme|bruttobetrag|gesamt brutto|total ttc|montant (?:total )?ttc|montant total|importe total|total factura|totale (?:fattura|documento)|totaalbedrag|valor total|total geral|合計|総額") },
  { under: false, label: starts("total|gesamt|summe|totale|totaal") },
];
/** Between a label and its amount there may be a sign, or that tax is in it. "Total tax" and "Total excl. VAT" are something else. */
const BETWEEN = new RegExp(`^[\\W_]*(?:(?:incl|inc|inkl|including|includes|iva incl|mit|con)(?![a-z])[^\\d]*|(?:ttc|${CODES})[\\W_]*)?$`, "iu");

function amountOf(rows: Rows, text: string): { amount?: string; currency?: string; said?: string } {
  const signs = new Set<string>();
  const currencyOf = (sign: string): string => {
    const shared = SHARED[sign];
    if (!shared) return sign;
    const named = shared.codes.filter((c) => new RegExp(`(?<![A-Za-z])${c}(?![A-Za-z])`).test(text));
    if (named.length === 1) return named[0] ?? shared.sign;
    return sign === "rs" && /GSTIN|₹/.test(text) ? "INR" : shared.sign;
  };
  for (const cell of rows.flat()) for (const m of moneyIn(cell)) if (m.sign) signs.add(currencyOf(m.sign));
  let many = false;
  for (const { label, under } of TOTALS) {
    const found = new Map<string, string>();
    for (const hit of labelled(rows, label)) {
      const cells = [...beside(rows, hit, under)], own = hit.rest ? moneyIn(hit.rest) : [];
      // In the label's own cell, right after it; else the last amount of the line, past a quantity.
      const first = own[0], inOwn = first && BETWEEN.test(hit.rest.slice(0, first.at)) ? own[own.length - 1] : undefined;
      if (hit.rest && !inOwn && !BETWEEN.test(hit.rest)) continue;
      const money = inOwn ?? cells.slice(hit.rest ? 1 : 0).flatMap((cell) => moneyIn(cell).filter((m) => m.length >= cell.length - 6)).pop();
      if (!money || Number(money.value) === 0) continue;
      const sign = money.sign ? currencyOf(money.sign) : (new RegExp(`(?<![A-Za-z])(?:${CODES})(?![A-Za-z])`).exec((rows[hit.row] ?? []).join(" "))?.[0] ?? "");
      found.set(String(Number(money.value)), `${money.value} ${sign}`);
    }
    if (!found.size) continue;
    if (found.size > 1) { many = true; continue; }
    const [value = "", sign = ""] = ([...found.values()][0] ?? "").split(" "), currency = sign || (signs.size === 1 ? ([...signs][0] ?? "") : "");
    const [units = "", cents] = value.split("."), amount = cents !== undefined ? `${units}.${cents.padEnd(2, "0")}` : NO_CENTS.has(currency) || currency === "¥" ? units : `${units}.00`;
    return { amount, ...(currency ? { currency } : { said: "It doesn’t say in which currency." }) };
  }
  return many ? { said: "It gives more than one total, so the amount was left out." } : {};
}

// ---- who it is from ----

const LEGAL = /[\s,]+(?:gmbh(?: ?& ?co\.? ?kg(?:aa)?)?|mbh|ag|kg|ohg|ug(?: \(haftungsbeschränkt\))?|e\. ?k|ltd|limited|inc|incorporated|llc|llp|plc|corp|corporation|& co|co|s\.? ?[àa]\.? ?r\.? ?l|sarl|s\.a\.s|sas|s\.?a|s\.?l\.?u?|s\.?r\.?l\.?s?|s\.?p\.?a|b\.? ?v|n\.? ?v|oy|ab|a\/s|aps|sp\.? ?z ?o\.? ?o|pty|pvt|private|lda|ltda|kft|s\.r\.o|a\.s)\.?$/i;
const FROM = starts("from|seller|supplier|vendor|issued by|sold by|billed by|merchant|absender|rechnungssteller|verkäufer|lieferant|fournisseur|vendeur|émetteur|proveedor|emisor|vendedor|fornitore|cedente|leverancier|fornecedor|emitente");
const TO = /^(?:bill(?:ed|ing)? (?:to|address)|invoiced? to|sold to|ship(?:ped|ping)? (?:to|address)|deliver(?:ed|y)? (?:to|address)|customer|client|buyer|to|attention|attn\.?|rechnungs(?:adresse|empfänger)|lieferadresse|kunde|käufer|an|factur(?:é|ar) [àa]|adresse de (?:facturation|livraison)|cliente|destinat(?:ario|aire)|fatturare a|factuuradres|klant|faturar a)\s*(?::.*)?$/iu;
const PAPER = /^(?:(?:tax|sales|vat|pro[ -]?forma|commercial|original|copy|paid|your)\s)?(?:invoice|receipt|bill|statement|quote|quotation|estimate|credit note|purchase order|order(?: confirmation)?|rechnung|quittung|beleg|gutschrift|angebot|facture|reçu|devis|avoir|factura|recibo|fattura|ricevuta|factuur|bon|fatura|nota fiscal|請求書|領収書)(?![\p{L}])(.{0,40})$/iu;

const withoutLegal = (name: string): string => { let n = name.trim(); for (let i = 0; i < 4 && LEGAL.test(n); i++) n = n.replace(LEGAL, "").replace(/[\s,&]+$/, ""); return n; };
const company = (raw: string | undefined): string | undefined => {
  const plain = raw?.replace(/<[^>]*>|\([^)]*@[^)]*\)/g, " ").split(/\s[|•·]\s/)[0];
  const name = usable(plain);
  if (!name || name.length > 60 || name.split(" ").length > 8) return undefined;
  const bare = withoutLegal(name);
  return bare.replace(/[^\p{L}\p{N}]/gu, "").length >= 2 ? bare : undefined;
};

function senderOf(rows: Rows, isPaper: boolean): string | undefined {
  // Who it is to, and the lines of their address under that.
  const theirs = new Set<string>();
  for (const [r, cells] of rows.entries()) for (const [c, cell] of cells.entries()) {
    if (!TO.test(cell)) continue;
    theirs.add(`${r}:${c}`);
    if (/:\s*\S/.test(cell)) continue;
    for (let n = 1; n <= 5; n++) {
      const under = rows[r + n] ?? [];
      if (!under.length && n > 1) break;
      theirs.add(`${r + n}:${under.length > c ? c : under.length === 1 ? 0 : -1}`);
    }
  }
  const ours = rows.map((cells, r) => cells.filter((_, c) => !theirs.has(`${r}:${c}`)));
  for (const hit of labelled(rows, FROM)) for (const value of beside(rows, hit, true)) {
    if (findDay(value) || moneyIn(value).some((m) => m.length >= value.length - 2)) break;
    const name = company(value);
    if (name) return name;
    break;
  }
  const formal = (cell: string) => LEGAL.test(cell.replace(/[.,\s]+$/, (s) => (s.includes(".") ? "." : ""))) && /^[\p{Lu}\p{N}]/u.test(cell) && cell.split(" ").length <= 9 && !cell.includes(":");
  const filled = ours.map((cells, r) => ({ cells, r })).filter(({ cells }) => cells.length);
  for (const { cells } of filled.slice(0, 25)) for (const cell of cells) { const name = formal(cell) ? company(cell) : undefined; if (name) return name; }
  if (!isPaper) return undefined;
  // The first words on the page that are a name, past "INVOICE", its number, a day and an address.
  let misses = 0;
  for (const { cells, r } of filled.slice(0, 8)) for (const cell of cells) {
    if (PAPER.test(cell) || DETAIL.test(cell) || findDay(whole(cell)) || /:/.test(cell) || moneyIn(cell).length) continue;
    const name = company(titleLine(cell, cells.length > 1 ? undefined : (rows[r + 1] ?? []).join(" ")) ?? (r === 0 ? cell : undefined));
    if (name) return name;
    if (++misses > 3) return undefined;
  }
  const rest = new Set(filled.flatMap(({ cells }) => cells.filter(formal).map(company)).filter((n) => n !== undefined));
  return rest.size === 1 ? [...rest][0] : undefined;
}

// ---- its number, and what stands after a label ----

const NO = "(?:\\s?(?:number|num\\.?|no\\.?|nr\\.?|n°|nº|n\\.º|#|id|numero|número|núm\\.?|nummer|n\\.))";
const NUMBERS: readonly { label: RegExp; under: boolean }[] = [
  { under: true, label: new RegExp(`^(?:(?:tax |vat )?(?:invoice|receipt|bill|credit note|rechnung|beleg|facture|factura|fattura|factuur|fatura)${NO}|rechnungs-?(?:nummer|nr\\.?)|beleg-?(?:nummer|nr\\.?)|factuurnummer|(?:numéro|n°|no\\.?|nº|número|numero) (?:de |da |della )?(?:facture|factura|fattura|fatura)|請求書番号)(?![\\p{L}])`, "iu") },
  { under: false, label: starts("(?:tax )?invoice|receipt|rechnung|facture|factura|fattura|factuur|fatura") },
  { under: true, label: new RegExp(`^(?:(?:order|quote|statement|account|reference|ref\\.?|document|bestell|auftrags?|kunden|commande|pedido)-?${NO}|reference|ref\\.?|bestellnummer|auftragsnummer)(?![\\p{L}])`, "iu") },
];
function numberOf(rows: Rows): string | undefined {
  for (const { label, under } of NUMBERS) for (const hit of labelled(rows, label)) {
    const [value] = beside(rows, hit, under), m = /^[\s:.#№°-]*([\p{L}\d][\p{L}\d/_.-]{0,29})(?=$|[\s,;)])/u.exec(value ?? "")?.[1]?.replace(/[.-]+$/, "");
    if (m && /\d/.test(m) && !findDay(whole(value ?? ""))) return m;
  }
  return undefined;
}

function afterLabel(rows: Rows, label: string): string | undefined {
  const want = label.normalize("NFC").replace(/[\s:.]+$/, "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!want) return undefined;
  const at = new RegExp(`(?<![\\p{L}\\p{N}])${want.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu");
  for (const hit of labelled(rows, at)) for (const value of beside(rows, hit, true)) { const line = oneLine(value, 200); if (line) return line; }
  return undefined;
}

// ---- together ----

const oneLine = (s: string, most: number) => s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").replace(/\{\{|\}\}/g, "").replace(/\s+/g, " ").trim().slice(0, most).trim();
/** Names Windows keeps for itself, which a synced folder would trip over. */
const TAKEN = /^(?:con|prn|aux|nul|com\d|lpt\d)$/i;
/** Fit for the name of a file or a folder on any computer. */
export function fileSafe(text: string, most = 120): string {
  const s = oneLine(text, 400).replace(/[\\/]+/g, "-").replace(/[:*?"<>|]+/g, " ").replace(/\s+/g, " ").replace(/^[.\s-]+|[.\s]+$/g, "");
  const cut = [...s].slice(0, most).join("").replace(/[.\s]+$/, "");
  return TAKEN.test(cut) ? `${cut} -` : cut;
}
const and = (l: readonly string[]) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`);
const WORDS: Readonly<Record<Fact, string>> = { date: "the date", sender: "the sender", amount: "the amount", number: "the number" };

export function findFacts(text: string, asked: FactsAsked = {}): Facts {
  const rows = rowsOf(text), what = asked.what?.length ? FACTS.filter((f) => asked.what?.includes(f)) : (["date", "sender", "amount"] as const);
  const own = text.slice(0, MOST_CHARS), day = dayOf(rows, own, asked.order), sum = amountOf(rows, own);
  const isPaper = sum.amount !== undefined || rows.slice(0, 40).some((cells) => cells.some((c) => PAPER.test(c)));
  const date = day.day ? iso(day.day) : "", sender = senderOf(rows, isPaper) ?? "", amount = sum.amount ?? "", currency = sum.currency ?? "", number = numberOf(rows) ?? "";
  const total = [amount, currency].filter(Boolean).join(" "), after = (asked.after && afterLabel(rows, asked.after)) || "";
  const value: Record<Fact, string> = { date, sender, amount: total, number };
  const gone = what.filter((f) => !value[f]), label = asked.after?.replace(/[\s:.]+$/, "").trim();
  const missing = and([...gone.map((f) => WORDS[f]), ...(label && !after ? [`what stands after “${oneLine(label, 40)}”`] : [])]);
  const said = [
    ...(what.includes("date") && day.said ? [day.said] : []), ...(what.includes("amount") && sum.said ? [sum.said] : []),
  ];
  return {
    date, sender, amount, currency, total, number, after,
    name: fileSafe(what.map((f) => value[f]).filter(Boolean).join(" ")), folder: fileSafe(sender, 80),
    line: what.map((f) => value[f] || `no ${WORDS[f].slice(4)} found`).join(", "),
    missing, complete: !missing,
    note: text.trim() ? [...(missing ? [`Not found: ${missing}.`] : []), ...said].join(" ") : "",
  };
}
