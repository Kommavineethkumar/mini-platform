import { describe, expect, it } from "vitest";
import { webcrypto } from "node:crypto";
import { checkManifest } from "@mini/sdk/vite";
import manifest from "../manifest.json";
import { entropy, filterItems, noMatchTitle, generatePassword, generatePassphrase, groups, kindLabel, passphraseEntropy, siteLabel, strength, visibleFilters, type Item } from "../src/core";

Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
const items: Item[] = [
  { id: "1", name: "Work", kind: "login", username: "Ava", site: "example.com", hasTotp: true },
  { id: "2", name: "Model", kind: "api_key", hasTotp: false },
  { id: "3", name: "Recovery", kind: "note", hasTotp: false },
];
describe("vault metadata", () => {
  it("filters kinds and searches metadata case-insensitively", () => {
    expect(filterItems(items, " EXAMPLE ", "login").map(i => i.id)).toEqual(["1"]);
    expect(filterItems(items, "ava", "totp").map(i => i.id)).toEqual(["1"]);
    expect(filterItems(items, "", "api_key").map(i => i.id)).toEqual(["2"]);
    expect(filterItems(items, "", "note").map(i => i.id)).toEqual(["3"]);
    expect(filterItems(items, "", "all")).toHaveLength(3);
  });
});
describe("filter chips", () => {
  const login = (id: string, hasTotp = false): Item => ({ id, name: id, kind: "login", hasTotp });
  it("offers only the chips that would split the list", () => {
    expect(visibleFilters([], "all")).toEqual(["all"]);
    expect(visibleFilters([login("a"), login("b")], "all")).toEqual(["all"]);
    expect(visibleFilters([login("a"), { id: "n", name: "n", kind: "note", hasTotp: false }], "all")).toEqual(["all", "login", "note"]);
    expect(visibleFilters([login("a", true), login("b", true)], "all")).toEqual(["all"]);
    expect(visibleFilters([login("a", true), login("b")], "all")).toEqual(["all", "totp"]);
    expect(visibleFilters(items, "all")).toEqual(["all", "login", "api_key", "note", "totp"]);
  });
  it("keeps the chosen chip even when nothing matches it", () => {
    expect(visibleFilters([login("a")], "api_key")).toEqual(["all", "api_key"]);
  });
  it("names each kind in plain words", () => {
    expect(["login", "api_key", "note", "other"].map(kindLabel)).toEqual(["Login", "API key", "Secure note", "Secure note"]);
  });
});
describe("generator", () => {
  it("generates within the chosen alphabet", () => {
    const password = generatePassword(200, ["digits"]);
    expect(password).toMatch(/^\d{200}$/);
    expect(generatePassword(12, [])).toBe("");
    expect(new Set(groups.digits).size).toBe(10);
  });
  it("generates the requested number of independent words", () => {
    expect(generatePassphrase(6).split("-")).toHaveLength(6);
    expect(generatePassphrase(0)).toBe("");
    expect(passphraseEntropy(6)).toBeGreaterThan(35);
  });
  it("calculates entropy and labels its strength", () => {
    expect(entropy(10, 2)).toBe(10);
    expect([0, 40, 60, 80].map(strength)).toEqual(["Weak", "Fair", "Strong", "Excellent"]);
  });
});
it("declares a valid manifest with supported capability and view", () => {
  expect(checkManifest(manifest)).toEqual([]);
  expect(manifest).toMatchObject({ id: "dev.mini.vault", category: "productivity", entry: { ui: "ui/index.html" } });
  expect(manifest.capabilities.map(c => c.id)).toEqual(["vault"]);
});

describe("noMatchTitle", () => {
  it("says what was looked for in plain words", () => {
    expect(noMatchTitle(" bank ", "")).toBe("Nothing matches “bank”");
    expect(noMatchTitle("bank", "API keys")).toBe("No API keys match “bank”");
    expect(noMatchTitle("bank", "Logins")).toBe("No logins match “bank”");
    expect(noMatchTitle("", "2FA")).toBe("No 2FA items here");
    expect(noMatchTitle("", "")).toBe("No matches found");
  });
});

describe("siteLabel", () => {
  it("shows a web address as its bare domain", () => {
    expect(siteLabel("https://www.github.com/login")).toBe("github.com");
    expect(siteLabel("https://mail.example.com")).toBe("mail.example.com");
  });
  it("keeps anything else as saved", () => {
    expect(siteLabel("github.com")).toBe("github.com");
    expect(siteLabel("")).toBe("");
  });
});
