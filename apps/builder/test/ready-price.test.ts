// @vitest-environment happy-dom
// Price calculator: the same price, said as a markup and as a margin.
import { expect, it } from "vitest";
import price from "../src/core/ready/pages/price";
import { use } from "./readyHands";

const table = (pct: number) => ({ id: "t", name: "Table", makes: 1, minutes: 0, rate: 0, mode: "markup", pct, tax: 0, round: "none", batch: 1, off: 0, stuff: [{ name: "Oak", qty: 1, price: 1000 }], others: [] });
it("said as a margin and back as a markup, the price stays the same to the cent", () => use(price, async (by) => {
  const pick = (id: string) => { const el = by.win.document.querySelector(id) as unknown as HTMLInputElement; el.checked = true; by.tell(el, "change"); };
  expect(by.text("#amount")).toBe("$1,500.00");
  pick("#mode-margin");
  expect(by.text("#amount")).toBe("$1,500.00");
  pick("#mode-markup");
  expect(by.text("#amount")).toBe("$1,500.00");
  expect(by.every("#pct")[0]?.value).toBe("50");
}, { "app:currency": "USD", "app:products": [table(50)], "app:current": "t" }));
