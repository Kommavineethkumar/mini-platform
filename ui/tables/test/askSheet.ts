// Tables written down in a test, and the four the plain-words tests ask about. The real reader of files is src/file; this one only
// knows the few ways of writing that the tests use.
import type { Column, Kind, Sheet } from "../src/types";

export type Head = string | (Partial<Omit<Column, "look">> & { name: string } & Partial<Column["look"]>);
const YES = /^(yes|y|true)$/i, NO = /^(no|n|false)$/i;

export function keyOf(kind: Kind, cell: string): number | null {
  const s = cell.trim();
  if (!s || kind === "text") return null;
  if (kind === "yesno") return YES.test(s) ? 1 : NO.test(s) ? 0 : null;
  if (kind === "date") { const m = /^(\d{4})-(\d\d)-(\d\d)(?: (\d\d):(\d\d))?$/.exec(s); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0)) : null; }
  const n = Number(s.replace(/[$€£₹,%]|\s?(kg|h)$/g, "").replace("−", "-"));
  return Number.isFinite(n) ? n : null;
}

/** A sheet from headings and rows of cells. A heading given as a word is a text column. */
export function sheetOf(heads: readonly Head[], rows: readonly (readonly string[])[]): Sheet {
  const columns = heads.map((h): Column => {
    const c = typeof h === "string" ? { name: h } : h, kind = c.kind ?? "text", percent = c.percent ?? false;
    return { name: c.name, kind, adds: c.adds ?? (kind === "number" && !percent), look: { prefix: c.prefix ?? "", suffix: c.suffix ?? (percent ? "%" : ""), decimals: c.decimals ?? 0, percent }, ...(c.timed ? { timed: true } : {}) };
  });
  return { columns, rows: rows.length, text: (r, c) => rows[r]?.[c] ?? "", key: (r, c) => keyOf(columns[c].kind, rows[r]?.[c] ?? "") };
}
const lines = (s: string): string[][] => s.trim().split("\n").map((l) => l.split("|").map((c) => c.trim()));

export const money = (name: string): Head => ({ name, kind: "number", prefix: "$", decimals: 2 });
export const number = (name: string, decimals = 0): Head => ({ name, kind: "number", decimals });
export const date = (name: string): Head => ({ name, kind: "date" });
export const yesno = (name: string): Head => ({ name, kind: "yesno" });
export const id = (name: string): Head => ({ name, kind: "number", adds: false });

export const budget = (): Sheet => sheetOf([date("Date"), "Person", "What", "Category", money("Amount"), yesno("Paid")], lines(`
  2026-01-05 | Lin | Lunch     | Food      | $12.50  | Yes
  2026-01-19 | Sam | Train     | Travel    | $48.00  | Yes
  2026-02-02 | Lin | Groceries | Food      | $86.10  | Yes
  2026-02-11 | Ana | Paper     | Office    | $9.99   | No
  2026-03-01 | Lin | Lunch     | Food      | $14.20  | Yes
  2026-03-14 | Sam | Lunch     | Food      | $11.00  | No
  2026-03-20 | Ana | Hotel     | Travel    | $240.00 | Yes
  2026-03-31 | Lin | Taxi      | Travel    | $23.75  | No
  2026-04-02 | Sam | Groceries | Food      | $61.35  | Yes
  2026-04-18 | Ana | Printer   | Office    | $129.00 | Yes
  2026-05-09 | Lin | Lunch     | Food      | $13.40  | Yes
  2026-05-22 | Sam | Coffee    |           | $4.20   | Yes`));

export const orders = (): Sheet => sheetOf(["Order ID", date("Order date"), date("Ship date"), "Customer", "Country", "Product", number("Quantity"), money("Unit price"), money("Total"), "Status"], lines(`
  INV-001 | 2025-11-03 | 2025-11-06 | Acme Ltd    | France  | Desk lamp  | 2  | $20.00  | $40.00   | Shipped
  INV-001 | 2025-11-03 | 2025-11-06 | Acme Ltd    | France  | Chair      | 4  | $75.00  | $300.00  | Shipped
  INV-002 | 2025-12-12 | 2025-12-15 | Birch & Co  | Germany | Desk       | 1  | $310.00 | $310.00  | Shipped
  INV-003 | 2026-01-08 | 2026-01-12 | Cedar       | France  | Desk lamp  | 10 | $18.00  | $180.00  | Returned
  INV-004 | 2026-02-17 | 2026-02-20 | Acme Ltd    | France  | Chair      | 6  | $75.00  | $450.00  | Shipped
  INV-005 | 2026-02-25 |            | Dune Studio | Spain   | Desk       | 2  | $310.00 | $620.00  | Open
  INV-006 | 2026-03-02 |            | Cedar       | France  | Desk lamp  | 3  | $20.00  | $60.00   | Open
  INV-007 | 2026-03-09 |            | Birch & Co  | Germany | Bookshelf  | 1  | $140.00 | $140.00  | On hold`));

export const attendance = (): Sheet => sheetOf(["Name", "Team", "Month", yesno("Present"), number("Hours", 1), "Reason"], lines(`
  Mia Chen  | North | January  | Yes | 7.5 |
  Mia Chen  | North | February | No  |     | Sick
  Mia Chen  | North | March    | Yes | 8   |
  Omar Ali  | South | January  | Yes | 6   |
  Omar Ali  | South | February | Yes | 9.5 |
  Omar Ali  | South | March    | No  |     | Holiday
  Jo Park   | North | January  | Yes | 8   |
  Jo Park   | North | February | Yes | 8   |
  Jo Park   | North | March    | No  |     | Sick`));

export const survey = (): Sheet => sheetOf([id("Respondent ID"), "Department", { name: "Satisfaction", kind: "number" }, { name: "Response rate", kind: "number", percent: true }, "How did you hear about us?", yesno("Would recommend"), "Comments"], lines(`
  101 | Sales   | 4 | 80%  | Friend   | Yes | Good tea
  102 | Sales   | 5 | 90%  | Internet | Yes |
  103 | Support | 2 | 55%  | Friend   | No  | Slow replies
  104 | Support | 3 | 60%  | Radio    | No  | Slow coffee machine
  105 | Finance | 5 | 95%  | Internet | Yes | Nice team
  106 | Finance | 4 | 100% | Friend   | Yes | Steak was good
  107 | Sales   | 3 | 70%  | Radio    | Yes |`));

export const bank = (): Sheet => sheetOf([date("Date"), "Description", money("Money out"), money("Money in"), money("Balance")], lines(`
  2026-01-02 | Rent       | $900.00 |           | $1,100.00
  2026-01-15 | Salary     |         | $2,000.00 | $3,100.00
  2026-01-20 | Groceries  | $64.10  |           | $3,035.90
  2026-02-02 | Rent       | $900.00 |           | $2,135.90
  2026-02-15 | Salary     |         | $2,000.00 | $4,135.90
  2026-02-21 | Groceries  | $71.45  |           | $4,064.45
  2026-03-02 | Rent       | $900.00 |           | $3,164.45
  2026-03-15 | Salary     |         | $2,000.00 | $5,164.45`));

export const household = (): Sheet => sheetOf([date("Date"), "Type", "Category", "Account", money("Amount")], lines(`
  2026-01-05 | Income  | Salary | Joint | $3,000.00
  2026-01-06 | Expense | Rent   | Joint | $1,200.00
  2026-01-09 | Expense | Food   | Visa  | $88.00
  2026-02-05 | Income  | Salary | Joint | $3,000.00
  2026-02-06 | Expense | Rent   | Joint | $1,200.00
  2026-03-08 | Expense | Food   | Visa  | $92.00`));

export const staff = (): Sheet => sheetOf(["First name", "Last name", "Department", "Job title", date("Start date"), money("Salary"), number("Age"), yesno("Remote")], lines(`
  Ann | Lee  | Sales | Rep      | 2020-02-01 | $50,000.00 | 34 | Yes
  Bo  | Park | Sales | Manager  | 2018-05-01 | $80,000.00 | 45 | No
  Cat | Orr  | IT    | Engineer | 2021-09-15 | $70,000.00 | 29 | Yes
  Dan | Fox  | IT    | Manager  | 2016-03-01 | $95,000.00 | 51 | No
  Eve | Lee  | IT    | Engineer | 2024-06-01 | $72,000.00 | 31 | Yes`));

export const tasks = (): Sheet => sheetOf(["Task", "Assignee", "Status", "Priority", date("Due date"), date("Completed"), number("Estimate")], lines(`
  Write brief | Kim | Done        | High   | 2026-04-01 | 2026-04-02 | 3
  Build page  | Raj | In progress | High   | 2026-04-25 |            | 8
  Test page   | Kim | To do       | Low    | 2026-05-02 |            | 5
  Call client | Raj | Done        | Medium | 2026-03-10 | 2026-03-09 | 1`));

export const contacts = (): Sheet => sheetOf(["Name", "Email", "Phone", "City", "Group", "Notes"], lines(`
  Ada Poe   | ada@x.io  | +1 555 0101 | Leeds | Family | Allergic to nuts
  Ben Orr   | ben@x.io  |             | Leeds | Work   |
  Cy Lau    | cy@x.io   | +1 555 0103 | York  | Work   | Met in May
  Dee Fox   |           | +1 555 0104 | York  | Work   |
  Eli Roy   | eli@x.io  |             | Leeds | Family |
  Fay Orr   | fay@x.io  | +1 555 0106 | Hull  | Club   |`));
