// The CSV files of other money apps. Each is told by columns only it has, and says exactly what its columns mean: which sign is
// spending, what is only a move between the person's own accounts, and which categories they made. A file that is none of these is
// read by csv.ts as a bank's. The column names are written from memory of each app's export, not checked against a new one. Pure.
import { columnKey } from "@mini/bring/csv";
import type { LeftReason, RawFile, RawRow, Way } from "./rawRows";

type Cell = (...names: string[]) => string;
interface Tool {
  name: string;
  has: readonly string[];
  /** The column with the day, where it is not called that. */
  date?: string;
  signs: RawFile["signs"];
  dayFirst?: boolean;
  amount: readonly string[];
  into?: readonly string[];
  what: readonly string[];
  note?: readonly string[];
  category: readonly string[];
  wider?: readonly string[];
  currency?: readonly string[];
  way?: (cell: Cell) => string;
  skip?: (cell: Cell) => LeftReason | undefined;
  refund?: (cell: Cell) => boolean;
}

/** What Mint, Monarch and Copilot call money that only moves between accounts, or that corrects a balance. */
const MOVE = /^(?:transfers?|internal transfers?|credit card payments?|balance adjustments?|transfer for cash spending)$/i;
const START = /^(?:starting|opening|initial) balance$/i;
const yes = (t: string): boolean => /^(?:true|yes|1)$/i.test(t);

const TOOLS: readonly Tool[] = [
  // What was paid in a year, saved in Invoices: money that came in, with its tax. What was given back to a client went out again.
  { name: "Invoices", has: ["paidon", "number", "client", "currency", "beforetax", "total"], date: "paidon", signs: "way", amount: ["total"], what: ["client", "number"], note: ["number"], category: [], currency: ["currency"], way: (c) => (/^\s*[-−(]/.test(c("total")) ? "outflow" : "inflow") },
  // Money that comes in for a category is a refund in YNAB. Income has a group of its own.
  { name: "YNAB", has: ["payee", "outflow", "inflow"], signs: "split", amount: ["outflow"], into: ["inflow"], what: ["payee", "memo"], note: ["memo"], category: ["subcategory", "category"], wider: ["categorygroup", "mastercategory"],
    skip: (c) => (/^transfer\s*:/i.test(c("payee")) ? "move" : START.test(c("payee")) ? "start" : undefined), refund: (c) => !!c("subcategory", "category") && !/^(?:inflow|income)\b/i.test(c("categorygroup", "mastercategory")) },
  { name: "Mint", has: ["originaldescription", "transactiontype", "accountname", "amount"], signs: "way", dayFirst: false, amount: ["amount"], what: ["description", "originaldescription"], note: ["notes"], category: ["category"],
    way: (c) => c("transactiontype"), skip: (c) => (MOVE.test(c("category")) ? "move" : undefined) },
  { name: "Monarch", has: ["merchant", "originalstatement", "amount"], signs: "minus", dayFirst: false, amount: ["amount"], what: ["merchant", "originalstatement"], note: ["notes"], category: ["category"], skip: (c) => (MOVE.test(c("category")) ? "move" : undefined) },
  { name: "Copilot", has: ["name", "parentcategory", "excluded", "amount"], signs: "plus", dayFirst: false, amount: ["amount"], what: ["name"], note: ["note"], category: ["category"], wider: ["parentcategory"],
    skip: (c) => (MOVE.test(c("type")) || MOVE.test(c("category")) ? "move" : yes(c("excluded")) ? "excluded" : undefined) },
  { name: "Money Manager", has: ["date", "category", "incomeexpense", "amount"], signs: "way", amount: ["amount"], what: ["note", "description"], note: ["description"], category: ["category"], currency: ["currency"], way: (c) => c("incomeexpense") },
  { name: "Wallet", has: ["account", "refcurrencyamount", "paymenttype", "amount"], signs: "way", amount: ["amount"], what: ["payee", "note"], note: ["note"], category: ["category"], currency: ["currency"],
    way: (c) => c("type"), skip: (c) => (yes(c("transfer")) ? "move" : undefined) },
  { name: "Spendee", has: ["wallet", "type", "categoryname", "amount"], signs: "way", amount: ["amount"], what: ["note"], category: ["categoryname"], currency: ["currency"], way: (c) => c("type") },
  { name: "Toshl", has: ["account", "category", "expenseamount", "incomeamount"], signs: "split", amount: ["expenseamount"], into: ["incomeamount"], what: ["description"], category: ["category"], currency: ["currency"] },
];

const NO_CATEGORY = /^(?:uncategori[sz]ed|none|no category|-)?$/i;

/** "Expense", "Exp.", "debit", "Income": which way, or "move" for a transfer between accounts. */
function wayIn(word: string): Way | "move" | undefined {
  const w = word.trim().toLowerCase();
  if (/^(?:debit|exp\.?|expenses?|outflow)$/.test(w)) return "debit";
  if (/^(?:credit|income|inflow)$/.test(w)) return "credit";
  return /^(?:outgoing |incoming )?transfers?\b/.test(w) ? "move" : undefined;
}

/** The rows as that app means them, or null when no app here writes these columns. */
export function readTool(lines: readonly { line: number; cells: string[] }[]): RawFile | null {
  let tool: Tool | undefined, keys: string[] = [], at = -1;
  // The names are on the first line. A few are looked at, for a file a spreadsheet put a title on.
  for (const [i, l] of lines.slice(0, 5).entries()) {
    keys = l.cells.map(columnKey);
    tool = TOOLS.find((t) => t.has.every((k) => keys.includes(k)) && keys.includes(t.date ?? "date"));
    if (tool) { at = i; break; }
  }
  if (!tool) return null;
  const t = tool, places = new Map<string, number>();
  keys.forEach((k, i) => { if (!places.has(k)) places.set(k, i); });
  const rows = lines.slice(at + 1).map(({ line, cells }): RawRow => {
    const cell: Cell = (...names) => { for (const n of names) { const text = cells[places.get(n) ?? -1]; if (text) return text; } return ""; };
    const what = cell(...t.what), note = t.note ? cell(...t.note) : "", category = cell(...t.category), wider = t.wider ? cell(...t.wider) : "", way = t.way ? wayIn(t.way(cell)) : undefined;
    const skip = t.skip?.(cell) ?? (way === "move" ? "move" : t.way && !way ? "kind" : undefined);
    return {
      line, date: cell(t.date ?? "date"), amount: cell(...t.amount), ...(t.into ? { into: cell(...t.into) } : {}), ...(way && way !== "move" ? { way } : {}), what, ...(note && note !== what ? { note } : {}),
      ...(NO_CATEGORY.test(category) ? {} : { category, ...(wider ? { wider } : {}) }), currency: t.currency ? cell(...t.currency) : "", skip, ...(t.refund?.(cell) ? { refund: true } : {}),
    };
  });
  return { rows, from: t.name, theirs: true, signs: t.signs, ...(t.dayFirst === undefined ? {} : { dayFirst: t.dayFirst }) };
}

/** Files of Mini's own apps that look like payments and are none, and what to do instead. */
const NOT_THESE: readonly { has: readonly string[]; help: string }[] = [
  { has: ["date", "number", "client", "currency", "beforetax", "total"], help: "This file lists invoices by their date, paid or not. In Invoices, open Total for a year, choose By payment date and save that file. It can be imported here as money that came in." },
  { has: ["date", "kind", "what", "paidby", "for", "amount", "currency"], help: "This file has what everyone in a group paid, not your part of it. Shared costs can write your part here itself: open the group there, then More, then My shares in Spending." },
];
export function notThese(lines: readonly { cells: string[] }[]): string | undefined {
  const keys = lines.slice(0, 1).flatMap((l) => l.cells.map(columnKey));
  return NOT_THESE.find((t) => t.has.every((k) => keys.includes(k)))?.help;
}
