// @vitest-environment happy-dom
// The numbers on an invoice: the one it goes by, and what one of a thing costs.
import { afterEach, expect, it, vi } from "vitest";
import invoice from "../src/core/ready/pages/invoice";
import { use } from "./readyHands";

const old = (id: string, no: string, date: string, more: object = {}) => ({ id, no, date, due: date, to: `Customer ${id}`, about: "", lines: [{ what: "Work", qty: 1, price: 100 }], off: 0, tax: 0, note: "", cur: "USD", paid: "", ...more });
const on = (date: string) => vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${date}T12:00`) });
afterEach(() => { vi.useRealTimers(); });

it("begins again at 1 in a new year where the number has its year, and not where it has none", async () => {
  on("2027-01-04");
  const next = async (...list: [no: string, date: string][]) => {
    let no = "";
    await use(invoice, async (by) => { await by.press("New invoice"); no = by.every("#no")[0]?.value ?? ""; }, { "app:invoices": list.map(([n, date], i) => old(String(i), n, date)) });
    return no;
  };
  expect(await next(["2026-014", "2026-12-20"])).toBe("2027-001");
  expect(await next(["RE 2026/9", "2026-12-20"])).toBe("RE 2027/1");
  expect(await next(["2026-014", "2026-12-20"], ["2027-001", "2027-01-02"], ["2026-015", "2026-12-30"])).toBe("2027-002");
  expect(await next(["A-099", "2026-12-20"])).toBe("A-100");
  // Not the year of the invoice: a number of their own.
  expect(await next(["2024-17", "2026-12-20"])).toBe("2024-18");
});

it("leaves no number out when an invoice was begun and nothing was written in it", () => use(invoice, async (by) => {
  const no = () => by.every("#no")[0]?.value;
  await by.press("New invoice");
  const first = no();
  await by.press("New invoice");
  expect(no()).toBe(first);
  by.type("#to", "Harbor Coffee");
  await by.press("New invoice");
  expect(no()).not.toBe(first);
}, { "app:invoices": [old("1", "A-7", "2026-05-01")] }));
