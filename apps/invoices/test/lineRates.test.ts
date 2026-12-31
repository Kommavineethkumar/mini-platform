import { describe, expect, it } from "vitest";
import { ownTaxes, taxesIn } from "../src/LineRates";

describe("the taxes of a line that has a rate of its own", () => {
  const { taxes, extra } = taxesIn({ taxes: [{ name: "VAT", rate: 19 }], usualTaxes: [{ name: "VAT", rate: 19 }], lines: [{}, { taxes: [{ name: "City", rate: 2 }] }] }), typed = taxes.map((t) => ({ name: t.name, rate: String(t.rate) }));
  it("leave out one that only another line has, and that nothing is typed for", () => {
    expect(extra).toEqual(["City"]);
    expect(ownTaxes({ rates: ["5"] }, typed, extra)).toEqual([{ name: "VAT", rate: 5 }]);
    expect(ownTaxes({ rates: ["5", "0"] }, typed, extra)).toEqual([{ name: "VAT", rate: 5 }, { name: "City", rate: 0 }]);
    expect(ownTaxes({ rates: ["", "3"] }, typed, extra)).toEqual([{ name: "VAT", rate: 19 }, { name: "City", rate: 3 }]);
  });
  it("keep a usual one of 0 %, and are nothing where nothing is typed", () => {
    expect(ownTaxes({ rates: ["", "7"] }, [{ name: "VAT", rate: "0" }, { name: "Local", rate: "1" }], [])).toEqual([{ name: "VAT", rate: 0 }, { name: "Local", rate: 7 }]);
    expect(ownTaxes({ rates: ["", " "] }, typed, extra)).toBeUndefined();
  });
});
