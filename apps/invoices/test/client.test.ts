// One client worked out from plain rows: whose names are theirs, their habit, and a statement that ends in what the list says they owe.
import { describe, expect, it } from "vitest";
import { habitOf, habitText, invoicedOf, renamed, whoIs } from "../src/client";
import { addDays } from "../src/days";
import { type Client, leftOf, type Row, waitingOf } from "../src/invoice";
import { currenciesOf, daysOf, firstDay, PERIODS, statementOf, type StatementSheet, statementText } from "../src/statement";
import { statementHtml } from "../src/statementPaper";
import { plainWriter } from "../src/words";

const TODAY = "2026-12-20";
let n = 0;
const row = (more: Partial<Row> = {}): Row => ({ id: `i${++n}`, number: `2026-${String(n).padStart(3, "0")}`, client: "Lindgren", currency: "EUR", date: "2026-11-01", due: "2026-11-15", beforeTax: 10000, taxes: [], total: 10000, payments: [], sent: "2026-11-01", ...more });
const paid = (late: number): Row => row({ payments: [{ date: addDays("2026-11-15", late), amount: 10000 }] });
const kept = (name: string, before?: string[]): Client => ({ id: name, name, address: "", taxNumber: "", currency: "EUR", taxes: [], inclusive: false, ...(before ? { before } : {}) });

describe("whose name it is", () => {
  it("does not mind capitals, knows earlier names, and leaves a name to whoever has it now", () => {
    const all = [kept("Lindgren Studio", ["Lindgren"]), kept("Tern")];
    expect(whoIs("LINDGREN ", all).name).toBe("Lindgren Studio");
    expect(whoIs("lindgren studio", all).has("Lindgren")).toBe(true);
    expect(whoIs("Tern", all).has("Lindgren")).toBe(false);
    const again = [...all, kept("Lindgren")];
    expect(whoIs("lindgren", again).kept?.id).toBe("Lindgren");
    expect(whoIs("Lindgren Studio", again).has("Lindgren")).toBe(false);
  });
  it("shows one who is not kept as the latest invoice spells them", () => {
    const who = whoIs("ACORN", [], ["Acorn", "acorn"]);
    expect([who.name, who.kept, who.has("aCorn"), who.has("Acorn Ltd")]).toEqual(["Acorn", undefined, true, false]);
  });
  it("keeps every name once, and not the one they have", () => {
    const to = (name: string) => ({ name, address: "", taxNumber: "" });
    const twice = renamed(renamed(kept("A"), to("B")), to("C"));
    expect(twice.before).toEqual(["A", "B"]);
    expect(renamed(twice, to("a")).before).toEqual(["B", "C"]);
    expect(renamed(kept("A"), to("a")).before).toBeUndefined();
  });
});

describe("how long they take", () => {
  it("is the middle of three or more paid invoices", () => {
    expect(habitOf([paid(1), paid(2)], TODAY)).toBeNull();
    expect(habitOf([paid(1), paid(2), row(), row({ over: { on: TODAY }, payments: [{ date: TODAY, amount: 10000 }] })], TODAY)).toBeNull();
    expect(habitOf([paid(30), paid(4), paid(-2)], TODAY)).toEqual({ days: 4, count: 3 });
    expect(habitOf([paid(1), paid(4), paid(3), paid(20)], TODAY)?.days).toBe(4);
    expect(Object.is(habitOf([paid(0), paid(-1), paid(0), paid(-1)], TODAY)?.days, 0)).toBe(true);
  });
  it("is said in plain words", () => {
    expect([4, 1, 0, -1, -3].map((days) => habitText({ days, count: 3 }))).toEqual(["Usually pays 4 days late", "Usually pays 1 day late", "Usually pays on the day it is due", "Usually pays 1 day early", "Usually pays 3 days early"]);
  });
  it("adds up this year and all of it, each currency by itself", () => {
    expect(invoicedOf([row(), row({ date: "2025-12-31" }), row({ currency: "USD", total: 500 }), row({ sent: undefined }), row({ over: { on: TODAY } })], TODAY))
      .toEqual([{ currency: "EUR", year: 10000, all: 20000, count: 2 }, { currency: "USD", year: 500, all: 500, count: 1 }]);
  });
});

describe("a statement", () => {
  it("has the balance before, each invoice and payment, and the balance after it", () => {
    const rows = [row({ date: "2025-12-01", payments: [{ date: "2026-01-05", amount: 4000 }] }), row({ date: "2026-01-05" }), row({ sent: undefined }), row({ over: { on: TODAY } }), row({ currency: "USD" })];
    const s = statementOf(rows, "EUR", { from: "2026-01-01", to: "2026-01-31" }, TODAY);
    expect([s.before, s.invoiced, s.paid, s.balance, s.overdue]).toEqual([10000, 10000, 4000, 16000, null]);
    expect(s.rows.map((e) => [e.date, e.kind, e.amount, e.balance])).toEqual([["2026-01-05", "invoice", 10000, 20000], ["2026-01-05", "payment", -4000, 16000]]);
    expect(currenciesOf(rows)).toEqual(["EUR", "USD"]);
  });
  it("counts one that is dated ahead from the day it was sent, as the list does", () => {
    const rows = [row({ date: "2027-01-01", due: "2027-01-15", sent: "2026-12-18" })], s = statementOf(rows, "EUR", daysOf("this-year", TODAY, ""), TODAY);
    expect([s.balance, s.rows[0]?.date]).toEqual([10000, "2026-12-18"]);
  });
  it("knows the days of each time, at the end of a month too", () => {
    expect(daysOf("this-year", TODAY, "")).toEqual({ from: "2026-01-01", to: TODAY });
    expect(daysOf("last-year", TODAY, "")).toEqual({ from: "2025-01-01", to: "2025-12-31" });
    expect(daysOf("last-3-months", TODAY, "").from).toBe("2026-09-21");
    expect(daysOf("last-3-months", "2027-01-31", "").from).toBe("2026-11-01");
    expect(daysOf("last-3-months", "2028-05-31", "").from).toBe("2028-03-01");
    expect(daysOf("all", TODAY, "2024-02-29")).toEqual({ from: "2024-02-29", to: TODAY });
  });
  it("ends in what the list says they owe today, whatever there is", () => {
    // A small generator with a seed, so a failure can be run again.
    let seed = 20261220;
    const rnd = (most: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * most); };
    for (let run = 0; run < 400; run++) {
      const rows = Array.from({ length: rnd(14) }, (): Row => {
        const total = rnd(5) ? rnd(90000) + 1 : 0, date = addDays(TODAY, 20 - rnd(900)), sent = [date, addDays(date, rnd(9))].map((d) => (d > TODAY ? addDays(TODAY, -rnd(5)) : d))[rnd(2)];
        // Payments in no order, before the invoice too, some beyond its total, and one from a clock that was ahead.
        const payments = Array.from({ length: rnd(4) }, () => ({ date: addDays(date, rnd(200) - 20), amount: rnd(3) ? rnd(total + 1) : total })).map((p) => (p.date > TODAY && rnd(8) ? { ...p, date: TODAY } : p));
        return row({ currency: ["EUR", "USD", "JPY"][rnd(3)] ?? "EUR", total, date, due: addDays(date, rnd(40)), payments, sent: rnd(6) ? sent : undefined, ...(rnd(7) ? {} : { over: { on: TODAY, ...(rnd(2) ? { by: { id: "x", number: "x" } } : {}) } }) });
      });
      const owed = new Map(waitingOf(rows, TODAY).map((x) => [x.currency, x]));
      for (const code of ["EUR", "USD", "JPY"]) {
        const from = addDays(TODAY, -rnd(900));
        for (const days of [...PERIODS.filter((p) => p !== "last-year").map((p) => daysOf(p, TODAY, firstDay(rows, code, TODAY))), { from, to: TODAY }]) {
          const s = statementOf(rows, code, days, TODAY);
          expect([s.balance, s.overdue]).toEqual([owed.get(code)?.total ?? 0, owed.get(code)?.overdue ?? 0]);
          expect(s.before + s.invoiced - s.paid).toBe(s.balance);
          expect(s.rows[s.rows.length - 1]?.balance ?? s.before).toBe(s.balance);
        }
        // Two times side by side fit together.
        const first = statementOf(rows, code, { from: "2000-01-01", to: addDays(from, -1) }, TODAY), next = statementOf(rows, code, { from, to: TODAY }, TODAY);
        expect(next.before).toBe(first.balance);
        expect(statementOf(rows, code, daysOf("all", TODAY, firstDay(rows, code, TODAY)), TODAY).before).toBe(0);
      }
      expect([...owed.values()].reduce((k, x) => k + x.total, 0)).toBe(rows.filter((r) => r.sent && !r.over).reduce((k, r) => k + leftOf(r), 0));
    }
  });
  it("reads the same on paper and as text, on several pages too", () => {
    const rows = [row({ payments: [{ date: "2026-11-20", amount: 2500 }] })], s = statementOf(rows, "EUR", daysOf("this-year", TODAY, ""), TODAY);
    const sheet: StatementSheet = { ...s, me: { name: "Rowan <Reed>", address: "", taxLabel: "VAT", taxNumber: "", howToPay: "IBAN 1" }, client: { name: "Lindgren & Co", address: "1 Road\nTown", taxNumber: "" } };
    const text = statementText(sheet, plainWriter), html = statementHtml(sheet, plainWriter, null, [1, 2]);
    expect(text).toContain("Statement");
    expect(text).toMatch(/Balance before .*2026: .*0\.00/);
    expect(text).toMatch(/Balance on .*: .*75\.00/);
    expect(text).toContain("How to pay:\nIBAN 1");
    expect(html).toContain("Rowan &#60;Reed&#62;");
    expect(html.match(/<article>/g)).toHaveLength(2);
    expect(html.match(/<tr><td/g)).toHaveLength(3);
    expect(html).toContain("Page 2 of 2");
  });
});

it("gives up the widths of a statement's columns on a narrow screen, so no amount is cut off", async () => {
  const { PAPER_CSS, SCREEN_CSS } = await import("../src/paper"), fixed = [...PAPER_CSS.matchAll(/\.lines \.([db])\{width:\d+mm/g)].map((m) => m[1]);
  expect(fixed).toEqual(["d", "b"]);
  expect(SCREEN_CSS.split("@container").find((part) => part.includes("[data-statement]"))).toContain(".lines[data-statement] tbody td{width:auto;padding-right:0}");
  // A row of a grid holds both amounts beside each other however long they are; this one breaks between them.
  expect(SCREEN_CSS).toMatch(/\.lines\[data-statement\] tr\{display:flex;flex-wrap:wrap;/);
});

it("puts New invoice below what is to be paid where both do not fit, and not over the amount", async () => {
  const { readFileSync } = await import("node:fs"), css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  expect(/^\.head \{([^}]*)\}/m.exec(css)?.[1]).toContain("flex-wrap: wrap");
  expect(/^\.sum \{([^}]*)\}/m.exec(css)?.[1]).toContain("min-width: min-content");
});
