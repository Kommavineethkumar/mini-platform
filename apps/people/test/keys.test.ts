import { describe, expect, it } from "vitest";
import { byName, compareNames, emailKey, fold, initialOf, isFullName, nameKey, phoneKey, plainDigits, samePhone } from "../src/core/keys";

describe("emailKey", () => {
  it("ignores case and space, and nothing else", () => {
    expect(emailKey("  Asha.Rao@Example.com ")).toBe("asha.rao@example.com");
    expect(emailKey("asha.rao@example.com")).not.toBe(emailKey("asharao@example.com"));
    expect(emailKey("asha+news@example.com")).not.toBe(emailKey("asha@example.com"));
  });
});

describe("phoneKey", () => {
  it("is one key for one number however it is written", () => {
    for (const same of [
      ["+91 98765 43210", "0091-98765-43210", "098765 43210", "98765 43210", "(98765) 43210", "91 98765 43210", "tel:+919876543210", "\u202a+91 98765 43210\u202c", "٩٨٧٦٥ ٤٣٢١٠", "९८७६५ ४३२१०"],
      ["+1 (212) 555-0100", "212-555-0100", "1 212 555 0100", "212.555.0100"],
      ["+44 (0)20 7946 0958", "020 7946 0958", "0044 20 7946 0958", "+44 20 7946 0958"],
      ["+33 1 23 45 67 89", "01 23 45 67 89"],
    ]) {
      expect(new Set(same.map(phoneKey)).size, same.join(" / ")).toBe(1);
      expect(samePhone(same[0], same[1])).toBe(true);
    }
  });
  it("tells numbers apart", () => {
    expect(phoneKey("+1 212 555 0100")).not.toBe(phoneKey("+1 312 555 0100"));
    expect(phoneKey("98765 43210")).not.toBe(phoneKey("88765 43210"));
    expect(phoneKey("43210")).not.toBe(phoneKey("98765 43210"));
    expect(phoneKey("555-0100")).not.toBe(phoneKey("212-555-0100"));
  });
  it("does not match two countries", () => {
    expect(samePhone("+91 20 7946 0958", "+44 20 7946 0958")).toBe(false);
    expect(samePhone("+91 20 7946 0958", "020 7946 0958")).toBe(true);
    expect(samePhone("", "")).toBe(false);
  });
  it("matches a short number only when both sides are written the same way", () => {
    expect(samePhone("+65 6123 4567", "+65-6123-4567")).toBe(true);
    expect(samePhone("+65 6123 4567", "6123 4567")).toBe(false);
  });
  it("keeps an extension apart from the number and from other extensions", () => {
    expect(phoneKey("212-555-0100 ext. 12")).toBe("2125550100x12");
    expect(phoneKey("+1 212 555 0100;ext=12")).toBe("2125550100x12");
    expect(phoneKey("+1 212 555 0100 x12")).not.toBe(phoneKey("+1 212 555 0100"));
    expect(phoneKey("ext 4021")).not.toBe(phoneKey("+1 212 555 4021"));
  });
  it("reads letters in a number as part of it", () => {
    expect(phoneKey("1-800-FLOWERS")).not.toBe(phoneKey("1-800-PLUMBER"));
    expect(phoneKey("no number")).not.toBe(phoneKey(""));
  });
});

describe("nameKey", () => {
  it("ignores accents, case, punctuation and order", () => {
    expect(nameKey("Rao, Asha")).toBe(nameKey("asha RAO"));
    expect(nameKey("Zoë O’Neill")).toBe(nameKey("zoe o'neill"));
    expect(nameKey("Søren Łukasz Weiß")).toBe(nameKey("soren lukasz weiss"));
    expect(nameKey("Anne-Marie Dubois")).toBe(nameKey("Anne Marie Dubois"));
    expect(nameKey("S.Priya")).toBe(nameKey("S. Priya"));
  });
  it("works in other scripts, where the vowel signs are the name", () => {
    expect(nameKey("राम कुमार")).toBe(nameKey("कुमार, राम"));
    expect(nameKey("राम कुमार")).not.toBe(nameKey("रोम कुमार"));
    expect(nameKey("Αλέξης Παππάς")).toBe(nameKey("ΑΛΕΞΗΣ ΠΑΠΠΑΣ"));
    expect(nameKey("王小明")).toBe("王小明");
  });
  it("knows what is enough of a name to go by", () => {
    expect(["Asha Rao", "王小明"].map((n) => isFullName(nameKey(n)))).toEqual([true, true]);
    expect(["Mum", "Asha", "妈妈", ""].map((n) => isFullName(nameKey(n)))).toEqual([false, false, false, false]);
  });
});

describe("the list", () => {
  it("has a letter for each name", () => {
    const of = (name: string) => initialOf({ name });
    expect(["asha", " Éva", "Ægir", "Ñandú"].map(of)).toEqual(["A", "E", "A", "N"]);
    expect(["Жанна", "राम", "王小明", "آشا"].map(of)).toEqual(["Ж", "र", "王", "آ"]);
    expect(["3 Musketeers", "(Mum)", "🎂", ""].map(of)).toEqual(["#", "#", "#", "#"]);
  });
  it("is in order, with each letter in one run and # last", () => {
    const names = ["#1 Taxi", "zoe", "Éva", "Edna", "asha", "Asha", "Жанна", "eve", "24h Taxi"];
    const sorted = byName(names.map((name) => ({ name }))).map((p) => p.name);
    expect(sorted).toEqual(["asha", "Asha", "Edna", "Éva", "eve", "zoe", "Жанна", "#1 Taxi", "24h Taxi"]);
    expect(compareNames("Éva", "Eva")).toBe(0);
  });
  it("keeps the length when digits are made plain", () => {
    expect(plainDigits("a٠٩b９")).toBe("a09b9");
    expect(fold("ÉCOLE\u200d")).toBe("ecole");
  });
});
