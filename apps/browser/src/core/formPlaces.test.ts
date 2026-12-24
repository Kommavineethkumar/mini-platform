// Countries and regions in a page's own lists: by code and by name.
import { describe, expect, it } from "vitest";
import { countryChoices, countryName, matchCountry, matchRegion, matchWords, plainWords, regionOf } from "./formPlaces";

const list = (...rows: [string, string][]) => rows.map(([value, text]) => ({ value, text }));

describe("a country in a list", () => {
  it("is found by its two letter code, its three letter code or its name", () => {
    expect(matchCountry(list(["", "Choose"], ["DE", "Deutschland"], ["GB", "Vereinigtes Königreich"]), "GB")).toBe(2);
    expect(matchCountry(list(["", ""], ["DEU", "1"], ["GBR", "2"]), "GB")).toBe(2);
    expect(matchCountry(list(["222", "France"], ["223", "United Kingdom"]), "GB")).toBe(1);
    expect(matchCountry(list(["1", "CANADA"], ["2", "U.S.A."]), "US")).toBe(1);
  });
  it("is found in the page's languages, with or without accents", () => {
    expect(matchCountry(list(["1", "Allemagne"], ["2", "Etats-Unis"]), "US")).toBe(1);
    expect(matchCountry(list(["1", "日本"], ["2", "アメリカ合衆国"]), "US")).toBe(1);
    expect(matchCountry(list(["1", "Niemcy"], ["2", "Hiszpania"]), "ES", "pl")).toBe(1);
  });
  it("goes by the name when codes and names disagree, and never picks a dialling code", () => {
    expect(matchCountry(list(["CH", "China"], ["SZ", "Switzerland"]), "CH")).toBe(1);
    expect(matchCountry(list(["US", "+1 United States"], ["GB", "+44 United Kingdom"]), "GB")).toBe(-1);
  });
  it("answers -1 when it is not there, or the code is not one", () => {
    expect(matchCountry(list(["DE", "Germany"]), "GB")).toBe(-1);
    expect(matchCountry(list(["XX", "Nowhere"]), "XX")).toBe(-1);
  });
  it("has a name for every choice", () => {
    const all = countryChoices();
    expect(all).toHaveLength(249);
    expect(all.filter((c) => c.label === c.value)).toEqual([]);
    expect(countryName("GB")).toBe("United Kingdom");
  });
});

describe("a region in a list", () => {
  it("is found by code or by name, whichever was saved", () => {
    const byCode = list(["", "State"], ["CA", "CA"], ["NY", "NY"]), byName = list(["12", "California"], ["43", "New York"]);
    expect(matchRegion(byCode, "California", "US")).toBe(1);
    expect(matchRegion(byName, "ny", "US")).toBe(1);
    expect(matchRegion(list(["US-NY", "NY state"], ["US-CA", "CA state"]), "CA", "US")).toBe(1);
    expect(matchRegion(list(["PR", "Paraná"], ["SP", "São Paulo"]), "sao paulo", "BR")).toBe(1);
  });
  it("reads a code in the saved country only", () => {
    expect(regionOf("WA", "AU").name).toBe("Western Australia");
    expect(regionOf("WA", "US").name).toBe("Washington");
    expect(regionOf("Kent", "GB")).toEqual({ name: "Kent" });
    expect(matchRegion(list(["KEN", "Kent"], ["ESS", "Essex"]), "Essex", "GB")).toBe(1);
    expect(matchRegion(list(["CA", "Cagliari"]), "California", "")).toBe(-1);
  });
});

it("compares words without case, accents or punctuation, and keeps a Japanese letter whole", () => {
  expect(plainWords("  Ville / Commune* ")).toBe("ville commune");
  expect(plainWords("Straße")).toBe("strasse");
  expect(plainWords("パスワード")).toBe("パスワード");
  expect(matchWords([{ value: "1", text: "Zürich" }], "zurich")).toBe(0);
  expect(matchWords([{ value: "", text: "" }], "")).toBe(-1);
});
