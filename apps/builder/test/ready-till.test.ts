// @vitest-environment happy-dom
// Market till: the day as it is now, and prices in a currency without cents.
import { afterEach, expect, it, vi } from "vitest";
import split from "../src/core/ready/pages/split";
import till from "../src/core/ready/pages/till";
import { use } from "./readyHands";

const saft = { id: "p", name: "Juice", price: 2.5, c: 1, stock: null };
const sold = (at: Date, total: number) => ({ id: String(+at), at: +at, lines: [{ pid: "p", name: "Juice", price: total, qty: 1, c: 1 }], off: 0, total, pay: "cash", given: null });
/** The page, with a way to read what stands on its widget. */
const seen = { ...till, html: till.html.replace("\n</script>\n</body>", '\nwindow.saved = () => JSON.stringify(load("widget", null));\n</script>\n</body>') };
const widget = (by: { win: unknown }) => (by.win as { saved(): string }).saved();
afterEach(() => { vi.useRealTimers(); });

it("left open overnight, or opened the next morning, has taken nothing yet today", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 31, 18, 0) });
  const seed = { "app:currency": "USD", "app:products": [saft], "app:sales": [sold(new Date(2026, 11, 31, 11, 0), 40)] };
  await use(seen, async (by) => {
    expect(by.text("#headline")).toContain("$40.00 taken today");
    vi.setSystemTime(new Date(2027, 0, 1, 8, 0));
    by.tell(by.win.document as unknown as HTMLElement, "visibilitychange");
    expect(by.text("#headline")).not.toContain("taken today");
    expect(widget(by)).toContain("No sales yet today");
    await by.press("Takings");
    expect(by.text("#day-name")).toBe("Today");
  }, seed);
});

it("in yen, two of a thing cost twice what one is said to cost", () => use(till, async (by) => {
  await by.press("Products");
  by.type("#currency", "JPY");
  await by.press("Till");
  await by.press("Juice, ¥3");
  await by.press("One Juice more");
  expect(by.text(".sold-row > .digits")).toBe("¥6");
  expect(by.text("#total")).toBe("¥6");
  await by.press("Finish sale, 2 things");
  await by.press("Takings");
  expect(by.text("#rank .digits")).toBe("¥6");
  // Back in the right currency, the price is what it was.
  await by.press("Products");
  by.type("#currency", "EUR");
  expect(by.text("#shelf")).toContain("€2.50");
}, { "app:currency": "USD", "app:products": [saft], "app:sales": [] }));

it("in Kuwaiti dinar, prices, change and the takings have three decimals", () => use(till, async (by) => {
  await by.press("Edit Juice");
  by.type("#p-price", "1.255");
  await by.send("#edit-form");
  await by.press("Till");
  await by.press("Juice, KWD\u00a01.255");
  await by.press("One Juice more");
  await by.press("Add KWD\u00a05.000");
  expect([by.text("#total"), by.text("#back-sum")]).toEqual(["KWD\u00a02.510", "KWD\u00a02.490"]);
}, { "app:currency": "KWD", "app:view": "products", "app:products": [saft], "app:sales": [] }));

// "1.234" is a thousand and more where the comma stands before the cents, so the app may not write 1 dinar and 234 fils that way.
it.each([["till", till], ["split", split]] as const)("%s reads back what it writes into a field itself", (_id, page) => {
  const from = page.html.indexOf("const THOUSANDS ="), code = page.html.slice(from, page.html.indexOf("\n}\n", from) + 3);
  for (const place of ["en-US", "de-DE"]) {
    const [read, inField] = new Function("unitOf", "now", `${code.replaceAll("toLocaleString()", `toLocaleString("${place}")`)}; return [read, inField];`)(() => 1000, () => ({})) as [(t: string) => number, (n: number) => string];
    expect([1.234, 1234, 0.5].map((n) => read(inField(n)))).toEqual(page === split ? [1234, 1234000, 500] : [1.234, 1234, 0.5]);
  }
});
