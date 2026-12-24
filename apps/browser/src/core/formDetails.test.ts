// The saved details: checked again when read back, and written the way a field takes them.
import { describe, expect, it } from "vitest";
import { DETAIL_LIMITS, cleanSet, detailProblems, fullName, isEmptySet, newSet, readDetails, textsFor, type DetailSet } from "./formDetails";

const ann = cleanSet({ id: "a", label: "Home", given: "Ann", family: "Lee", email: "ann@example.com", phone: "+1 (212) 555-0100", line1: "1 High St", line2: "Flat 2", city: "Albany", region: "ny", postcode: "12 207", country: "US" }) as DetailSet;

describe("what is read back", () => {
  it("drops what is not a set, what is empty, doubles, and more than the most", () => {
    const sets = [null, "x", [], { given: "no id" }, { id: "e", label: "Empty" }, { id: "a", given: "Ann" }, { id: "a", given: "Twice" }];
    expect(readDetails({ sets: sets.slice(3) }).sets.map((s) => s.given)).toEqual(["Ann"]);
    expect(readDetails({ sets: Array.from({ length: 9 }, (_, i) => ({ id: `s${i}`, given: "x" })) }).sets).toHaveLength(DETAIL_LIMITS.sets);
    for (const bad of [undefined, null, 3, "x", [], { sets: "x" }]) expect(readDetails(bad).sets).toEqual([]);
  });
  it("keeps text to one short line that can be seen, known keys only, and a real country", () => {
    const s = cleanSet({ id: "a", label: "", given: "  An\u202en\n Marie ", city: 5, line1: "x".repeat(5000), country: "Narnia", password: "p" }) as DetailSet;
    expect(s).toMatchObject({ label: "My details", given: "Ann Marie", city: "", country: "" });
    expect(s.line1).toHaveLength(DETAIL_LIMITS.text);
    expect(s).not.toHaveProperty("password");
    expect(isEmptySet(newSet("n", "Work"))).toBe(true);
  });
  it("says when an email address is not one", () => {
    expect(detailProblems({ ...ann, email: "ann" })).toHaveProperty("email");
    expect(detailProblems(ann)).toEqual({});
    expect(detailProblems({ ...ann, email: "" })).toEqual({});
  });
});

describe("how a detail is written", () => {
  it("joins the names, family first in Chinese, Japanese and Korean", () => {
    expect(fullName(ann)).toBe("Ann Lee");
    expect(fullName({ given: "太郎", family: "山田" })).toBe("山田太郎");
    expect(fullName({ given: "Cher", family: "" })).toBe("Cher");
  });
  it("shortens a phone number, a postcode and a region to fit, and nothing else", () => {
    expect(textsFor("tel", ann)).toEqual(["+1 (212) 555-0100", "+12125550100", "12125550100"]);
    expect(textsFor("tel", ann, { digits: true })).toEqual(["12125550100"]);
    expect(textsFor("telNational", ann)).toEqual(["2125550100"]);
    expect(textsFor("telNational", { ...ann, phone: "+44 7700 900123" })).toBe("blank");
    expect(textsFor("postcode", ann, { max: 5 })).toEqual(["12207"]);
    expect(textsFor("region", ann)).toEqual(["New York", "NY"]);
    expect(textsFor("region", ann, { max: 2 })).toEqual(["NY"]);
    expect(textsFor("country", ann, { max: 2 })).toEqual(["US"]);
    expect(textsFor("email", ann, { max: 5 })).toBe("nofit");
    expect(textsFor("organization", ann)).toBe("blank");
  });
  it("puts the address in one line, one line of two, or the whole of it", () => {
    expect(textsFor("address", ann)).toEqual(["1 High St, Flat 2", "1 High St"]);
    expect(textsFor("address", ann, { hasLine2: true })).toEqual(["1 High St"]);
    expect(textsFor("address", ann, { multiline: true })).toEqual(["1 High St\nFlat 2"]);
    expect(textsFor("address", ann, { multiline: true, wholeAddress: true })).toEqual(["1 High St\nFlat 2\nAlbany\nNY 12 207\nUnited States"]);
  });
});
