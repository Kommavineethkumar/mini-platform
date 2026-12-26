import { afterEach, describe, expect, it, vi } from "vitest";
import { columnDecimals, moneyIn } from "@mini/sdk/view-money";

const plain = (s: string): string => s.replace(/[\u00a0\u202f]/g, " ");
afterEach(() => vi.restoreAllMocks());

describe("amounts in the person's own language", () => {
  it("follows the language, and lakhs for rupees in English", () => {
    expect(plain(moneyIn({ code: "EUR", scale: 2 }, "de-DE").say(123450))).toBe("1.234,50 €");
    expect(moneyIn({ code: "INR", scale: 2 }, "en-US").say(12345600)).toBe("₹1,23,456");
    expect(moneyIn({ code: "USD", scale: 2 }, "en-US").say(-1250)).toBe("-$12.50");
    expect(moneyIn({ code: "JPY", scale: 2 }, "en-US").say(12050)).toBe("¥120.50");
  });
  it("still writes an amount when Intl cannot", () => {
    vi.spyOn(Intl, "NumberFormat").mockImplementation(() => { throw new RangeError("no"); });
    expect(moneyIn({ code: "INR", scale: 2 }, "en-IN").say(12345650)).toBe("₹1,23,456.50");
  });
  it("gives a column the same decimals, and none when all are whole", () => {
    const cash = { code: "USD", scale: 2 };
    expect([columnDecimals([100, 200], cash), columnDecimals([100, 250], cash), columnDecimals([], cash)]).toEqual([0, 2, 0]);
  });
});
