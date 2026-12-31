// @vitest-environment happy-dom
// The numbers on an invoice: the one it goes by, and what one of a thing costs.
import { afterEach, expect, it, vi } from "vitest";
import invoice from "../src/core/ready/pages/invoice";
import { use } from "./readyHands";

const old = (id: string, no: string, date: string, more: object = {}) => ({ id, no, date, due: date, to: `Customer ${id}`, about: "", lines: [{ what: "Work", qty: 1, price: 100 }], off: 0, tax: 0, note: "", cur: "USD", paid: "", ...more });
const on = (date: string) => vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${date}T12:00`) });
/** The page, with a way to read what stands on its widget. */
const seen = { ...invoice, html: invoice.html.replace("\n</script>\n</body>", '\nwindow.saved = () => JSON.stringify(load("widget", null));\n</script>\n</body>') };
const widget = (by: { win: unknown }) => (by.win as { saved(): string }).saved();
afterEach(() => { vi.useRealTimers(); });

it("begins again at 1 in a new year where the number has its year, and not where it has none", { timeout: 30_000 }, async () => {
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

it("left open overnight, or opened again another day, says what is due that day, on the widget too", async () => {
  on("2026-12-31");
  const list = [old("1", "A-1", "2026-12-20", { due: "2027-01-01" })];
  await use(seen, async (by) => {
    expect(by.text("#headline")).toContain("Due in 1 day");
    vi.setSystemTime(new Date("2027-01-02T09:00"));
    by.tell(by.win.document as unknown as HTMLElement, "visibilitychange");
    expect(by.text("#headline")).toContain("1 day late");
    expect(widget(by)).toContain("1 day late");
  }, { "app:invoices": list });
  // Begun yesterday with nothing in it: an invoice that is written today is of today, and of this year.
  await use(seen, async (by) => {
    expect(widget(by)).toContain("1 day late");
    expect(["#no", "#date"].map((id) => by.every(id)[0]?.value)).toEqual(["2027-001", "2027-01-02"]);
  }, { "app:invoices": [{ ...list[0], no: "2026-014" }, { ...old("2", "2026-015", "2026-12-31", { lines: [{ what: "", qty: 1, price: 0 }] }), to: "" }], "app:current": "2" });
});

it("shows what one costs with the parts of a cent that the sum is made of", () => use(invoice, async (by) => {
  expect(by.text(".goods .each")).toBe("Each|$0.025|$12.50");
  expect(by.text(".goods td:last-child")).toBe("$25.00|$12.50");
  by.type("#currency", "JPY");
  expect(by.text(".goods td")).toBe("Flyers|1000|¥0.025|¥25|Poster|1|¥12.5|¥13");
}, { "app:invoices": [old("1", "A-1", "2026-12-20", { lines: [{ what: "Flyers", qty: 1000, price: 0.025 }, { what: "Poster", qty: 1, price: 12.5 }] })] }));

it("can be in forint, riyal or dinar, and a dinar has three decimals", () => use(invoice, async (by) => {
  by.type("#currency", "KWD");
  by.type("#tax", "5");
  expect(by.text(".sums dd")).toBe("KWD\u00a012.345|KWD\u00a00.617|KWD\u00a012.962");
  for (const cur of ["HUF", "SAR", "MYR"]) { by.type("#currency", cur); expect(by.text(".sums dd.all")).toContain(cur); }
}, { "app:invoices": [old("1", "A-1", "2026-12-20", { lines: [{ what: "Dates", qty: 1, price: 12.345 }] })] }));

it("writes 1.125 hours with a comma where that is how it is read", () => use({ ...invoice, html: invoice.html.replaceAll("toLocaleString()", 'toLocaleString("de-DE")') }, async (by) => {
  expect(by.text(".goods td:nth-child(2)")).toBe("1,125");
  const many = '[aria-label="How many, line 1"]', typed = by.every(many)[0]?.value ?? "";
  // A press in the field that changes nothing leaves the sum as it was.
  by.type(many, typed);
  expect(by.text(".sums dd.all")).toBe("$112.50");
}, { "app:invoices": [old("1", "A-1", "2026-12-20", { lines: [{ what: "Work", qty: 1.125, price: 100 }] })] }));
