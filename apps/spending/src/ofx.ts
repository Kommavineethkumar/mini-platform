// The files banks call OFX, QFX, "Quicken" or "Microsoft Money": statements with each payment as a block of its own. Version 1
// is SGML, where a value has no closing tag; version 2 is XML. Both are read by the same pass over the tags. Written from the
// OFX specification (2.2 and 1.6). Nothing is resolved or run: a tag that is not known is passed over. Pure.
import { unescapeHtml } from "@mini/bring/html";
import type { RawFile, RawRow, Way } from "./rawRows";

export const isOfx = (text: string): boolean => /^\s*(?:OFXHEADER\s*:|<\?xml[^>]{0,200}\?>\s*(?:<!--[^>]{0,500}-->\s*)?(?:<\?OFX|<OFX>)|<\?OFX|<OFX>)/i.test(text.slice(0, 3000));

/** Ways to pay. Looked at only when a bank leaves the minus off every amount. */
const OUT = new Set(["DEBIT", "CHECK", "PAYMENT", "POS", "FEE", "SRVCHG", "ATM", "DIRECTDEBIT", "CASH", "REPEATPMT"]);

/** The standard has no marks for thousands, so a lone point or comma is the decimals, also before three digits. */
function plainAmount(t: string): string {
  const m = /^([+-]?)(\d*)[.,](\d{3})$/.exec(t.replace(/\s/g, ""));
  return m ? `${m[1]}${m[2] || "0"}.${m[3]}0` : t;
}

/** Banks cut a name to 32 letters and say the rest, or all of it again, in the memo. */
function words(name: string, memo: string): { what: string; note: string } {
  if (!name) return { what: memo, note: "" };
  const a = name.toLowerCase(), b = memo.toLowerCase();
  if (!memo || a.includes(b)) return { what: name, note: "" };
  return b.startsWith(a) ? { what: memo, note: "" } : { what: name, note: memo };
}

export function readOfx(text: string): RawFile {
  const rows: RawRow[] = [], types: string[] = [];
  let currency = "", account = "", bank = "";
  let tx: Map<string, string> | null = null, inside = "";
  const close = (): void => {
    if (!tx) return;
    const of = (tag: string): string => tx?.get(tag) ?? "";
    const { what, note } = words(of("NAME") || of("PAYEE.NAME"), of("MEMO")), id = of("FITID");
    const type = of("TRNTYPE").toUpperCase();
    types.push(type);
    rows.push({
      line: rows.length + 1, date: of("DTPOSTED").slice(0, 8) || of("DTUSER").slice(0, 8), amount: plainAmount(of("TRNAMT")),
      what: what || (of("CHECKNUM") ? `Cheque ${of("CHECKNUM")}` : ""), ...(note ? { note } : {}), currency: of("CURRENCY.CURSYM") || currency,
      ...(id ? { ref: `${bank}|${account}|${id}` } : {}),
    });
    tx = null;
  };
  for (const m of text.matchAll(/<(\/?)([A-Za-z][A-Za-z0-9_.]{0,60})\s*\/?>([^<]*)/g)) {
    const end = m[1] === "/", tag = (m[2] ?? "").toUpperCase();
    if (tag === "STMTTRN") { close(); if (!end) { tx = new Map(); inside = ""; } continue; }
    if (tx && (tag === "PAYEE" || tag === "CURRENCY" || tag === "ORIGCURRENCY" || tag.endsWith("ACCTTO"))) { inside = end ? "" : `${tag}.`; continue; }
    if (end) continue;
    const value = unescapeHtml((m[3] ?? "").replace(/\s+/g, " ").trim());
    if (tx) { if (value && !tx.has(inside + tag)) tx.set(inside + tag, value); continue; }
    if (tag === "CURDEF") { currency = value; account = ""; bank = ""; }
    else if (tag === "ACCTID") account = value;
    else if (tag === "BANKID") bank = value;
  }
  close();
  const minus = rows.some((r) => r.amount.startsWith("-"));
  if (!minus) rows.forEach((r, i) => { r.way = OUT.has(types[i] ?? "") ? "debit" : "credit" satisfies Way; });
  return { rows, signs: minus ? "minus" : "way" };
}
