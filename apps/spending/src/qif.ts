// Quicken's QIF files, which many banks and older money apps still write: one letter and a value on each line, "^" after each
// payment. Written from Quicken's description of the format. Pure.
import type { RawFile, RawRow } from "./rawRows";

export const isQif = (text: string): boolean => /^\s*!(?:type|account|option|clear)\s*:?/i.test(text.slice(0, 500));

/** Accounts that hold money. Lists of categories, securities and payments to repeat are in the same files and are passed over. */
const MONEY = /^!type:\s*(?:bank|cash|ccard|oth a|oth l)\b/i;

/**
 * A day as Quicken writes it: 12/25/2026, 12/25'26, 1/ 5' 6. After an apostrophe it is this century; two digits without one are
 * the last century from 70 on.
 */
function dayOf(cell: string): string {
  const m = /^\s*(\d{1,2})\s*([/.-])\s*(\d{1,2})\s*(['’/.-])\s*(\d{1,4})\s*$/.exec(cell);
  if (!m) return cell;
  const year = Number(m[5]), full = (m[5] ?? "").length > 2 ? year : /['’]/.test(m[4] ?? "") || year < 70 ? 2000 + year : 1900 + year;
  return `${m[1]}${m[2]}${m[3]}${m[2]}${full}`;
}

interface Part { category: string; memo: string; amount: string }

/** "Car:Fuel/Work" is the category Car, Fuel in it, and a class nobody needs here. "[Savings]" is another account. */
function categoryOf(cell: string): Pick<RawRow, "category" | "wider" | "makes" | "skip"> {
  const t = cell.trim();
  if (t.startsWith("[")) return { skip: "move" };
  const parts = (t.split("/")[0] ?? "").split(":").map((p) => p.trim()).filter(Boolean), first = parts[0], last = parts[parts.length - 1];
  return first && last ? { category: last, ...(first === last ? {} : { wider: first }), makes: first } : {};
}

const cents = (t: string): number => Math.round(Number(t.replace(/[,\s]/g, "")) * 1000);

export function readQif(text: string): RawFile {
  const rows: RawRow[] = [];
  let on = false, line = 0, from = 0;
  let one = new Map<string, string>(), parts: Part[] = [];
  const clear = (): void => { one = new Map(); parts = []; from = 0; };
  const end = (): void => {
    if (on && one.size) {
      const amount = one.get("T") ?? one.get("U") ?? "", payee = one.get("P") ?? "", memo = one.get("M") ?? "", number = one.get("N") ?? "";
      const base = { line: from, date: dayOf(one.get("D") ?? ""), currency: "", what: payee || memo || (/^\d+$/.test(number) ? `Cheque ${number}` : "") };
      // A payment split over categories becomes one entry for each, as long as the parts add up to it.
      const whole = parts.length > 1 && parts.every((p) => Number.isFinite(cents(p.amount)) && p.amount) && Math.abs(parts.reduce((n, p) => n + cents(p.amount), 0) - cents(amount)) < 10;
      if (/^opening balance$/i.test(payee)) rows.push({ ...base, amount, skip: "start" });
      else if (whole) for (const p of parts) rows.push({ ...base, amount: p.amount, ...(p.memo || memo ? { note: p.memo || memo } : {}), ...categoryOf(p.category) });
      else rows.push({ ...base, amount, ...(memo && payee ? { note: memo } : {}), ...categoryOf(one.get("L") ?? parts[0]?.category ?? "") });
    }
    clear();
  };
  for (const l of text.replace(/^\uFEFF/, "").split(/\r\n?|\n/)) {
    line++;
    if (l.startsWith("!")) {
      end();
      on = MONEY.test(l);
      continue;
    }
    const key = l.charAt(0), value = l.slice(1).trim(), part = parts[parts.length - 1];
    if (key === "^") { end(); continue; }
    if (!key.trim()) continue;
    from ||= line;
    if (key === "S") parts.push({ category: value, memo: "", amount: "" });
    else if (key === "E") { if (part) part.memo = value; }
    else if (key === "$") { if (part) part.amount = value; }
    else if (!one.has(key)) one.set(key, value);
  }
  end();
  return { rows, from: "Quicken", theirs: true, signs: rows.some((r) => /^\s*-/.test(r.amount)) ? "minus" : "ask" };
}
