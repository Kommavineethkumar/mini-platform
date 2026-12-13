// Stain's rule for card and routing numbers, the shell's copy (./stainNumber.ts), round two hundred and fifteen: the same rule
// in free text (`cardNumbersIn`), read by ./recdo.ts for a recording, the bar's answers, words, fills and previews and an undo
// hint. A card number written with dots, slashes, underscores, fullwidth signs or mixed separators is found as one with
// spaces is; dates, times, phone numbers, addresses and version strings are not. The cases match the Agent's copy
// (apps/agent/test/stain-number.test.tsx), so a change to one shows in both.
import { describe, expect, it } from "vitest";
import { NUMBER_SEP, abaValid, cardGroups, cardNumbersIn, numberKind, numbersMasked, routingNumbersIn } from "./stainNumber";

const CARDS = [
  "4242424242424242", "4242 4242 4242 4242", "4242-4242-4242-4242", "4242.4242.4242.4242", "4242/4242/4242/4242", "4242_4242_4242_4242",
  "4242 4242-4242.4242", "4242/4242 4242_4242", "4242–4242–4242–4242", "４２４２．４２４２．４２４２．４２４２", "４２４２／４２４２／４２４２／４２４２",
  "٤٢٤٢ ٤٢٤٢ ٤٢٤٢ ٤٢٤٢",
];
const spans = (text: string) => cardNumbersIn(text).map((s) => text.slice(s.index, s.end));

describe("card numbers in free text, the shell's copy (round two hundred and fifteen)", () => {
  it("finds a card number however its digits are separated, inside a sentence, by its place in the text as given", () => {
    for (const v of CARDS) {
      expect(numberKind(v), v).toBe("card");
      expect(cardNumbersIn(`Pay with ${v} by Friday.`), v).toEqual([{ index: 9, end: 9 + v.length }]);
    }
    expect(spans("Card 4242.4242.4242.4242 12/28, thanks")).toEqual(["4242.4242.4242.4242"]);
    expect(spans("Ref 12 4242/4242/4242/4242.")).toEqual(["4242/4242/4242/4242"]);
    expect(spans("3782.822463.10005 and 5555_5555_5555_4444")).toEqual(["3782.822463.10005", "5555_5555_5555_4444"]);
    expect(cardGroups([4, 4, 4, 3])).toBe(true);
    expect(cardGroups([2, 2, 4])).toBe(false);
    expect(new RegExp(`^\\d${NUMBER_SEP}\\d$`).test("1/2")).toBe(true);
  });

  it("leaves dates, times, phone numbers, addresses, versions, amounts, failing numbers and longer runs alone", () => {
    for (const text of [
      "On 2026-12-10 and 2026-12-11 at 10:30.", "between 10/12/2026 11/12/2026 and 12/12/2026", "10.12.2026 11.12.2026 12.12.2026",
      "Call +44 20 7946 0958 or 415-555-0132 or (415) 555-0132.", "hosts 192.168.1.1 10.0.0.1 172.16.0.1", "version 10.0.19045.4291 and 1.2.3.4",
      "4242.4242.4242.4241", "4242/4242/4242/4243", "12.4242.4242.4242.4242", "EUR 4242.42 and 4242.43", "/files/2024/12/10/4242.pdf",
      "order 1234.5678 is not a card", "4242.4242\n4242.4242", "",
    ]) {
      expect(cardNumbersIn(text), text).toEqual([]);
    }
  });
});

// Round two hundred and eighteen: white space on either side of a separator, the same cases as the Agent's copy
// (apps/agent/test/stain-number-card.test.tsx).
describe("a card number with white space around its separators, the shell's copy (round two hundred and eighteen)", () => {
  it("is found however many spaces stand around one separator, with a reference before it and an expiry after it", () => {
    for (const v of ["4242 - 4242 - 4242 - 4242", "4242 / 4242 / 4242 / 4242", "4242 . 4242 . 4242 . 4242", "4242  4242  4242  4242",
      "4242 -4242- 4242 _ 4242", "3782 - 822463 - 10005", "４２４２ － ４２４２ － ４２４２ － ４２４２"]) {
      expect(cardNumbersIn(`Pay with ${v} by Friday.`), v).toEqual([{ index: 9, end: 9 + v.length }]);
    }
    expect(spans("Ref 12 - 4242 - 4242 - 4242 - 4242 - 12/28")).toEqual(["4242 - 4242 - 4242 - 4242"]);
    expect(spans("4242 - 4242 - 4242 - 4242 and 5555 / 5555 / 5555 / 4444")).toEqual(["4242 - 4242 - 4242 - 4242", "5555 / 5555 / 5555 / 4444"]);
  });

  it("still leaves dates, times, phones, addresses, versions, amounts, failing numbers and two signs in a row alone", () => {
    for (const text of [
      "2026 - 12 - 10 to 2026 - 12 - 11", "10 / 12 / 2026 and 11 / 12 / 2026", "10:30 - 11:30 - 12:30", "+44 20 7946 0958", "415 - 555 - 0132",
      "192 . 168 . 1 . 1", "1 . 2 . 3 . 4", "version 10 . 0 . 19045 . 4291", "EUR 4242.42 - 4242.42 - 4242.42", "4242 - 4242 - 4242 - 4241",
      "4242 -- 4242 -- 4242 -- 4242", "4242 - - 4242 - - 4242 - - 4242", "4242 -\n4242 - 4242 - 4242",
    ]) {
      expect(cardNumbersIn(text), text).toEqual([]);
    }
  });
});

describe("a labelled routing number inside other words, the shell's copy (round two hundred and twenty-four)", () => {
  const found = (t: string) => routingNumbersIn(t).map((s) => t.slice(s.index, s.end));

  it("is found where a label introduces it and masked by its last three, as the Agent's copy", () => {
    for (const [text, want] of [
      ['"routing": "021000021"', "021000021"], ["routingNumber=021000021", "021000021"], ["ABA 021-000-021", "021-000-021"],
      ["RTN: 021000021", "021000021"], ["transit no. 021000021", "021000021"], ["Our routing number is 021.000.021.", "021.000.021"],
    ] as const) {
      expect(found(text), text).toEqual([want]);
    }
    expect(found("Routing 021000021, account 123456789")).toEqual(["021000021"]);
    expect(numbersMasked('"routing": "021000021"')).toBe('"routing": "•••••• 021"');
    expect(numbersMasked("Card 4242 4242 4242 4242, routing 021000021")).toBe("Card •••• 4242, routing •••••• 021");
    expect(abaValid("021000021")).toBe(true);
    expect(abaValid("990000000")).toBe(false);
  });

  it("leaves an unlabelled number, a zip+4, a phone number and a labelled number failing the check alone", () => {
    for (const text of ["Order 021000021 shipped", "Routing desk, ZIP 94105-1234", "Routing help: 415-555-0132", "routing 021000022",
      "routing 990000000", "routing 0210000210", "routing 021.000.021-rc1", "database 021000021", "ABACUS 021000021",
      "Routing changed on 2024-01-02, then 021000021"]) {
      expect(found(text), text).toEqual([]);
      expect(numbersMasked(text), text).toBe(text);
    }
  });
});
