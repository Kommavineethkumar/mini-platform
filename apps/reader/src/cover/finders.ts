// Cover details in a PDF: finds what people usually cover, by kind. Careful rather than eager: an order number, a year or a page
// number is none of these, and an address is offered only where a street and a town stand together. Nothing is covered by it. Pure.
import { folded, hits, needle, type Needle } from "./match";
import type { Glyph } from "./glyphs";
import type { PageWords, Run } from "./page";

export type Kind = "email" | "phone" | "account" | "iban" | "card" | "id" | "address" | "amount" | "birth";
export const KINDS: readonly Kind[] = ["email", "phone", "account", "iban", "card", "id", "address", "birth", "amount"];
export const KIND_NAMES: Record<Kind, [one: string, many: string]> = {
  email: ["Email address", "Email addresses"], phone: ["Phone number", "Phone numbers"], account: ["Account number", "Account numbers"], iban: ["IBAN", "IBANs"], card: ["Card number", "Card numbers"],
  id: ["ID or customer number", "ID and customer numbers"], address: ["Address", "Addresses"], birth: ["Date of birth", "Dates of birth"], amount: ["Amount", "Amounts"],
};
export interface Found { kind: Kind; page: number; text: string; glyphs: Glyph[] }
interface Span { kind: Kind; from: number; to: number; /** Only a figure: money when it stands in a column of its own, else as likely a time. */ bare?: boolean }

const digits = (s: string) => s.replace(/\D/g, "");
export function luhn(s: string): boolean {
  let sum = 0;
  const d = digits(s);
  for (let i = 0; i < d.length; i++) { let n = Number(d[d.length - 1 - i]); if (i % 2) { n *= 2; if (n > 9) n -= 9; } sum += n; }
  return d.length > 0 && sum % 10 === 0;
}
export function ibanHolds(s: string): boolean {
  const t = s.replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(t)) return false;
  let rest = 0;
  for (const c of t.slice(4) + t.slice(0, 4)) for (const d of String(Number.parseInt(c, 36))) rest = (rest * 10 + Number(d)) % 97;
  return rest === 1;
}

// Words that name what stands after them. Left as they are; only what they name is covered.
const SAYS = {
  account: /(?:\b(?:account|acct|a\/c)\b(?: ?(?:number|no|num|nr|#))?|\bsort[ -]code|\brouting(?: number)?|\bBSB\b|\bBIC(?:\/SWIFT)?\b|\bSWIFT(?:\/BIC)?(?: code)?\b|\b(?:konto(?:nummer)?|bankleitzahl|BLZ|rekening(?:nummer)?|n[°º] de compte|num[eé]ro de compte|kontonummer|cuenta|numer konta)\b)/giu,
  id: /(?:\b(?:national insurance|NI|social security|SSN|passport|driving licen[cs]e|driver'?s? licen[cs]e|identity card|id card|tax(?:payer)?(?: (?:id|reference|identification))?|UTR|VAT id|NHS|customer|client|member(?:ship)?|patient|student|employee|policy|payroll|personal|steuer-?id(?:entifikationsnummer)?|sozialversicherungsnummer|reisepass|ausweis|kundennummer|personnummer|PESEL|NIE|DNI|BSN|codice fiscale|num[eé]ro client)\b\.?(?: ?(?:number|no|num|nr|id|ref(?:erence)?|#))?|\bDNI\/NIE\b)/giu,
  birth: /\b(?:date of birth|d\.?o\.?b\.?|born(?: on)?|birth ?date|birthday|geburtsdatum|geb\.?|geboren(?: am)?|n[eé]e? le|date de naissance|fecha de nacimiento|nacid[oa] el|data di nascita|nat[oa] il|data urodzenia|geboortedatum|f[öo]dd)(?![\p{L}])/giu,
  phone: /\b(?:tel(?:ephone|efon|éfono)?|phone|mobile|mobil|cell|call(?: us)?(?: on)?|fax|handy|whatsapp|ring|text)\b/iu,
};
const MONTH = "(?:jan|feb|mar|m[aä]r|apr|may|mai|jun|jul|aug|sep|oct|okt|nov|dec|dez)[\\p{L}]{0,7}\\.?";
const DATE = new RegExp(`\\b(?:\\d{1,2}(?:st|nd|rd|th|\\.)? ?(?:of )?${MONTH},? ?\\d{2,4}|${MONTH} \\d{1,2}(?:st|nd|rd|th)?,? \\d{4}|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[./ -]\\d{1,2}[./ -]\\d{2,4})\\b`, "iu");
const WHOLE_DATE = new RegExp(`^${DATE.source}$`, "iu");
const NOT_MINE = /\b(?:order|invoice|receipt|ref(?:erence)?|booking|ticket|page|version|item|article|serial|tracking|bestell(?:ung|nummer)|rechnung(?:snummer)?|facture|commande|case|room|unit|licence plate|model|isbn|ean|company|registered|registration)\b[^\d\n]{0,18}$/iu;
const MONEY = "(?:£|€|\\$|¥|₹|zł|kr|CHF|EUR|GBP|USD|SEK|NOK|DKK|PLN|INR|AUD|CAD|JPY|CZK)", FIGURE = "\\d{1,3}(?:[ ,.'’\u00a0\u202f]\\d{3})+(?:[.,]\\d{2})?|\\d+(?:[.,]\\d{2})?";
const AMOUNT = new RegExp(`[-+−(]? ?${MONEY} ?[-+−]?(?:${FIGURE})\\)?(?![\\d])|(?<![\\d.,])[-+−]?(?:${FIGURE}) ?(?:${MONEY}|euros?|pounds|dollars)(?![\\p{L}\\d])`, "giu");
/** Figures with pence and no sign of a currency, as in the columns of a statement. */
const PENCE = /(?<![\d.,:/-])[-+−]?(?:\d{1,3}(?:,\d{3})+\.\d{2}|\d{1,3}(?:\.\d{3})+,\d{2}|\d{1,6}[.,]\d{2})(?![\d.,:/%-]|\s?(?:%|am\b|pm\b|kg\b|km\b|cm\b|mm\b|m²|m2|uhr\b|h\b))/giu;
const EMAIL = /[\p{L}\p{N}._%+'-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/giu;
const IBAN = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g;
const CARD = /(?<![\d])\d(?:[ -]?\d){12,18}(?![\d])/g;
const MASKED = /(?:[*•xX·]{4}[ -]?){2,3}[*•xX·\d]{0,4}[ -]?\d{4}\b/g;
const PHONE = /(?<![\p{L}\d/.,-])(?:\+|00)[1-9]\d{0,2}(?:[ .\-/]?\(?\d{1,5}\)?){2,6}(?!\d)|(?<![\p{L}\d/.,-])\(?0\d{1,5}\)?(?:[ .\-/]\d{2,8}){1,5}(?!\d)|(?<![\p{L}\d/.,-])0\d{9,10}(?!\d)|(?<![\d(-])\(?[2-9]\d{2}\)?[ .-][2-9]\d{2}[ .-]\d{4}(?!\d)/gu;
const NINO = /\b(?!BG|GB|KN|NK|NT|TN|ZZ)[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z] ?\d{2} ?\d{2} ?\d{2} ?[A-D]\b/g, SSN = /(?<![\d-])(?!000|666|9)\d{3}-(?!00)\d{2}-(?!0000)\d{4}(?![\d-])/g;

/** Small or capital, letter by letter: a flag would make every name's capital mean nothing. */
const ci = (s: string) => s.replace(/(?<!\\)[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`);
const STREET = ci("(?:street|st|road|rd|avenue|ave|lane|ln|row|close|court|ct|drive|dr|place|pl|square|sq|terrace|gardens|grove|crescent|way|walk|hill|mews|parade|quay|boulevard|blvd|wharf|yard|green|park|rise|view)\\b\\.?");
/** "14 Alder Row", "Flat 2, 14 Alder Row". */
const EN_STREET = new RegExp(`(?:${ci("(?:flat|apartment|apt|unit|suite)")}\\.? ?\\d+[a-z]?,? )?\\b\\d{1,5}[a-z]?(?:[-–]\\d{1,5})?,? (?:\\p{Lu}[\\p{L}'’-]+ ){1,3}${STREET}`, "gu");
/** "Lindenstraße 14", "Rue du Four 8", "ul. Długa 5". */
const EU_STREET = /\b(?:\p{Lu}[\p{L}-]*(?:stra(?:ß|ss)e|str\.|weg|gasse|platz|allee|ufer|damm|straat|laan|gracht|plein|gatan|vägen|gade|vej|veien)|(?:rue|avenue|via|viale|piazza|calle|avenida|plaza|ul\.|aleja|rua) (?:(?:de|du|des|la|le|del|della|di|da|do|los|las|l['’])\s?)*\p{Lu}[\p{L}'’-]+(?: \p{Lu}[\p{L}'’-]+)?),? \d{1,4} ?[a-z]?\b|\b\d{1,4}(?: ?(?:bis|ter))?,? (?:rue|avenue|boulevard|place|quai) (?:(?:de|du|des|la|le|l['’])\s?)*\p{Lu}[\p{L}'’-]+(?: \p{Lu}[\p{L}'’-]+)?/gu;
/** The town, with the code that makes it one. */
const TOWN = /\b[A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2}\b|\b(?:[\p{Lu}][\p{L}'’.-]+ ?){1,3}, ?[A-Z]{2} \d{5}(?:-\d{4})?\b|(?<![\d.,£€$] ?)\b(?:[A-Z]{1,2}-)?(?:\d{5}|\d{4} ?[A-Z]{2}|\d{2}-\d{3}|\d{3} \d{2}|\d{4})\s\p{Lu}[\p{L}-]{2,}(?:[ -]\p{Lu}[\p{L}-]+)?/gu;

const all = (re: RegExp, text: string): { from: number; to: number; text: string }[] => [...text.matchAll(re)].map((m) => ({ from: m.index, to: m.index + m[0].length, text: m[0] }));
/** What a label names: on the same line after it, past a colon and spaces. */
const after = (text: string, at: number, shape: RegExp): { from: number; to: number } | null => {
  const rest = text.slice(at, at + 90).split("\n")[0] ?? "", lead = /^(?:\s*(?:number|no\.?|nr\.?|#|is|and|,)?)*[\s:.#–-]*/iu.exec(rest)?.[0].length ?? 0, m = shape.exec(rest.slice(lead));
  return m && m.index === 0 ? { from: at + lead, to: at + lead + m[0].trimEnd().length } : null;
};

function inLine(text: string): Span[] {
  const out: Span[] = [], taken = (from: number, to: number) => out.some((s) => s.from < to && from < s.to), put = (kind: Kind, from: number, to: number, bare?: boolean) => { if (!taken(from, to)) out.push({ kind, from, to, ...(bare ? { bare } : {}) }); };
  for (const m of all(EMAIL, text)) put("email", m.from, m.to - (/[.'-]+$/.exec(m.text)?.[0].length ?? 0));
  for (const m of all(IBAN, text)) {
    if (/\s/.test(m.text) || m.text.length > 14) {
      // The words after it may look like one more group of four.
      for (let s = m.text; s.length >= 15; s = s.slice(0, Math.max(0, s.lastIndexOf(" ")))) if (ibanHolds(s)) { put("iban", m.from, m.from + s.length); break; }
      if (!taken(m.from, m.to) && /\bIBAN\b[^A-Z0-9]{0,6}$/i.test(text.slice(0, m.from))) put("iban", m.from, m.to);
    }
  }
  for (const m of all(CARD, text)) if (luhn(m.text) && !/^(\d)\1+$/.test(digits(m.text)) && (/[ -]/.test(m.text) || !NOT_MINE.test(text.slice(0, m.from)))) put("card", m.from, m.to);
  for (const m of all(MASKED, text)) put("card", m.from, m.to);
  for (const m of all(SAYS.birth, text)) { const d = after(text, m.to, new RegExp(`^${DATE.source}`, "iu")); if (d) put("birth", d.from, d.to); }
  for (const m of all(SAYS.account, text)) { const d = after(text, m.to, /^(?:[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?\b|\d{2}[- ]\d{2}[- ]\d{2}(?!\d)|\d[\d -]{4,24}\d(?!\d))/); if (d && digits(text.slice(d.from, d.to)).length !== 4) put("account", d.from, d.to); }
  for (const m of all(NINO, text)) put("id", m.from, m.to);
  for (const m of all(SSN, text)) put("id", m.from, m.to);
  for (const m of all(SAYS.id, text)) { const d = after(text, m.to, /^(?=[A-Z0-9 ./-]*\d[A-Z0-9 ./-]*\d[A-Z0-9 ./-]*\d)[A-Z0-9]+(?:[./-][A-Z0-9]+|\s(?=\d|[A-Z]{1,2}\b(?!\s[a-z]))[A-Z0-9]+)*/); if (d && !/^\d{4}$/.test(text.slice(d.from, d.to))) put("id", d.from, d.to); }
  for (const m of all(PHONE, text)) {
    const n = digits(m.text).length, before = text.slice(0, m.from);
    if (n < 8 || n > 15 || NOT_MINE.test(before) || WHOLE_DATE.test(m.text.trim()) || /^0?\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/.test(m.text.trim())) continue;
    // "0131 4960 1187" with nothing that says phone, among other figures, may be anything.
    if (!/^[+(]|^00/.test(m.text) && n < 9 && !SAYS.phone.test(before.slice(-24))) continue;
    put("phone", m.from, m.to);
  }
  for (const m of all(AMOUNT, text)) { const lead = /^\s*/.exec(m.text)?.[0].length ?? 0; put("amount", m.from + lead, m.to); }
  for (const m of all(PENCE, text)) if (!/\b(?:at|version|v|section|clause|§|kl\.|um|ab|um|chapter|no\.?|page)\s?$/iu.test(text.slice(0, m.from)) && !DATE.test(text.slice(Math.max(0, m.from - 1), m.to + 6))) put("amount", m.from, m.to, !/\d[.,]\d{3}/.test(m.text));
  return out;
}
/** A street with its town on the same line or the ones right under it. */
function addressesIn(text: string): Span[] {
  const out: Span[] = [];
  for (const m of [...all(EN_STREET, text), ...all(EU_STREET, text)]) {
    const near = text.slice(m.to, m.to + 90), lines = near.split("\n").slice(0, 3).join("\n"), town = all(TOWN, lines)[0];
    if (!town || /[.!?]\s+\p{Lu}[\p{L}]+\s+\p{Ll}/u.test(lines.slice(0, town.from))) continue;
    out.push({ kind: "address", from: m.from, to: m.to + town.to });
  }
  return out;
}

const glyphsIn = (run: Run, from: number, to: number): Glyph[] => [...new Set(run.at.slice(from, to).filter((g) => g !== null))];
const key = (g: readonly Glyph[]): string => g.map((o) => `${Math.round(o.x * 4)},${Math.round(o.y * 4)}`).join(";");

/** Everything of these kinds on one page, in reading order. */
export function findOn(p: PageWords): Found[] {
  const out: Found[] = [], seen = new Set<string>(), used = new Map<Glyph, Kind>();
  const put = (run: Run, s: Span) => {
    const glyphs = glyphsIn(run, s.from, s.to), k = key(glyphs);
    if (!glyphs.length || seen.has(k) || (s.kind !== "address" && glyphs.every((g) => used.has(g)))) return;
    seen.add(k);
    for (const g of glyphs) used.set(g, s.kind);
    out.push({ kind: s.kind, page: p.page, text: run.text.slice(s.from, s.to).replace(/\s+/g, " ").trim(), glyphs });
  };
  const pieceOf = new Map(p.pieces.flatMap((q) => q.words.flatMap((w) => w.glyphs.map((g) => [g, q] as const))));
  const alone = (run: Run, s: Span) => { const all = glyphsIn(run, s.from, s.to), q = pieceOf.get(all[0] as Glyph); return !!q && q.words.reduce((n, w) => n + w.glyphs.length, 0) <= all.length + 1; };
  for (const run of p.rows) for (const s of inLine(run.text)) if (!s.bare || alone(run, s)) put(run, s);
  // A label over its value, as at the head of a statement: "Account number" and the number under it.
  for (const run of p.flows) {
    const [head = "", next = ""] = run.text.split("\n");
    for (const [kind, says] of [["account", SAYS.account], ["id", SAYS.id], ["birth", SAYS.birth]] as const) {
      const label = all(says, head).find((m) => m.from < 3 && head.length - m.to < 4);
      if (label && next.length < 60) { const both = inLine(`${head} ${next}`).find((s) => s.kind === kind && s.from > head.length); if (both) put(run, both); }
    }
  }
  const spots = new Map<string, { run: Run; s: Span; glyphs: Glyph[] }>();
  for (const run of p.flows) for (const s of addressesIn(run.text)) { const glyphs = glyphsIn(run, s.from, s.to), k = String(glyphs[0] && p.words.findIndex((w) => w.glyphs.includes(glyphs[0] as Glyph))), had = spots.get(k); if (!had || had.glyphs.length > glyphs.length) spots.set(k, { run, s, glyphs }); }
  for (const { run, s } of spots.values()) put(run, s);
  return out;
}

/** Every mention of a name or a number on a page. */
export function mentions(p: PageWords, look: Needle): { text: string; glyphs: Glyph[] }[] {
  const out: { text: string; glyphs: Glyph[] }[] = [], seen = new Set<Glyph>();
  for (const run of [...p.rows, ...p.flows]) for (const h of hits(folded(run.text), look)) {
    const glyphs = glyphsIn(run, h.from, h.to);
    if (!glyphs.length || glyphs.some((g) => seen.has(g))) continue;
    for (const g of glyphs) seen.add(g);
    out.push({ text: run.text.slice(h.from, h.to).replace(/\s+/g, " "), glyphs });
  }
  return out;
}

/** The same number written elsewhere without its label is the same number: once an account number is known, all of it is found. */
export function spread(pages: readonly PageWords[], found: readonly Found[]): Found[] {
  const out = [...found], had = new Set(found.flatMap((f) => f.glyphs));
  for (const kind of ["account", "id", "iban", "card", "birth"] as const) for (const text of new Set(found.filter((f) => f.kind === kind).map((f) => f.text))) {
    const look = needle(text);
    if (!look || look.solid.length < 6) continue;
    for (const p of pages) for (const m of mentions(p, look)) if (!m.glyphs.some((g) => had.has(g))) { for (const g of m.glyphs) had.add(g); out.push({ kind, page: p.page, ...m }); }
  }
  return out;
}

const TITLE = "(?:mrs?|ms|mx|miss|dr|prof|herrn?|frau|mme|madame|monsieur|m\\.|sr|sra|sig|sig\\.ra)\\.?", NAME = "\\p{Lu}[\\p{Ll}\\p{M}'’]+(?:-\\p{Lu}[\\p{Ll}\\p{M}'’]+)?";
const FULL = `(?:${NAME}|\\p{Lu}\\.)(?: (?:(?:van|von|de|der|den|da|di|del|la|le|bin|al) )*${NAME}){1,3}`;
const LABEL = /\b(?:account (?:holder|name)|name(?: of (?:tenant|pupil|child|holder|the tenant))?|tenant|landlord|customer|client|patient|pupil|employee|payee|between|and|by|signed|parent(?: of)?|child|holder|kontoinhaber(?:in)?|mieter(?:in)?|kunde|titulaire|locataire|for the attention of|to)(?:\(s\))?\s*[:(]?\s*/giu;
const NAMED = new RegExp(`^(?:${ci(TITLE)} )?(${FULL})(?![\\p{L}])`, "u");
const JUST_TITLE = new RegExp(`^${ci(TITLE)} `, "u");
const TITLED = new RegExp(`(?:\\b${TITLE} )(${FULL}|${NAME})(?![\\p{L}])`, "gu");
const NO_NAME = /\b(?:Bank|Ltd|Limited|Street|Road|Row|School|Council|Statement|Account|Number|Date|Page|Total|Balance|Agreement|House|Flat|The|This|Any|Rent|Deposit|January|February|March|April|May|June|July|August|September|October|November|December|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|GmbH|Services|Group|Company|Property|Lettings|Homes|Sort|Code|Paid|Opening|Closing|Customer|Direct|Debit|Card|Payment|Transfer|Standing|Order|Sheet)\b/u;

/** Names the pages themselves say are names, the most mentioned first. Only offered; a guess never covers anything. */
export function namesIn(pages: readonly PageWords[], most = 4): { name: string; count: number }[] {
  const known = new Map<string, string>();
  const put = (n: string | undefined) => { const name = n?.replace(/\s+/g, " ").trim(); if (name && !JUST_TITLE.test(name) && !NO_NAME.test(name) && name.length <= 60) { const k = folded(name).solid; if (k.length > 3 && !known.has(k)) known.set(k, name); } };
  for (const p of pages) for (const run of p.rows) {
    for (const m of run.text.matchAll(LABEL)) put(NAMED.exec(run.text.slice(m.index + m[0].length))?.[1]);
    const sentence = run.text.replace(new RegExp(`\\b(Mrs?|Ms|Mx|Miss|Dr|Prof|Herrn?|Frau|Mme|Madame|Monsieur|Sra?|Sig)\\b\\.?`, "gu"), (t) => t.toLowerCase());
    for (const m of sentence.matchAll(TITLED)) put(m[1]);
  }
  const names = [...known.values()].flatMap((name) => { const look = needle(name); return look ? [{ name, look }] : []; });
  // "Łukasz" of "Dear Ms Łukasz" is in "Zoë Łukasz" already.
  const whole = names.filter((a) => !names.some((b) => b !== a && b.look.solid.length > a.look.solid.length && hits(folded(b.name), a.look).length > 0));
  return whole.map(({ name, look }) => ({ name, count: pages.reduce((n, p) => n + mentions(p, look).length, 0) })).filter((n) => n.count > 0).sort((a, b) => b.count - a.count).slice(0, most);
}
