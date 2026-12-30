import { describe, expect, it } from "vitest";
import { reportsWords } from "../src/core/app/reportsWords";
import { saidIn, sayer } from "../src/core/app/say";

describe("translated report error words", () => {
  it("preserves a captured field name that stands first in the translated sentence", () => {
    const say = sayer(saidIn(reportsWords, "de"));
    expect(say.why("The sku must be a number.")).toBe("sku: bitte eine Zahl eingeben.");
    expect(say.why("The ß-test must be a number.")).toBe("ß-test: bitte eine Zahl eingeben.");
  });
  it("still capitalises Mini's own template words, not its argument", () => {
    const say = sayer({ words: {}, errors: [["^No item called (.+)$", "not found: $1"]] });
    expect(say.why("No item called iPhone.!")).toBe("Not found: iPhone.!");
    expect(say.why("Unmatched literal.!")).toBe("Unmatched literal.!");
  });
});
