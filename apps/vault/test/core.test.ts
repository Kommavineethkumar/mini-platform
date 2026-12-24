import { describe, expect, it } from "vitest";
import { webcrypto } from "node:crypto";
import { checkManifest } from "@mini/sdk/vite";
import manifest from "../manifest.json";
import { alphabets, entropy, filterItems, noMatchTitle, generatePassword, generatePassphrase, groups, kindLabel, passphraseEntropy, siteLabel, siteUrl, strength, visibleFilters, type Item } from "../src/core";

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
  it("always holds one of each chosen kind, so a site that asks for a number and a symbol takes it", () => {
    for (let i = 0; i < 200; i++) {
      const password = generatePassword(8, ["lower", "upper", "digits", "symbols"]);
      expect(password).toHaveLength(8);
      for (const kind of alphabets(["lower", "upper", "digits", "symbols"])) expect([...password].some(c => kind.includes(c)), password).toBe(true);
    }
    expect(generatePassword(2, ["lower", "upper", "digits"])).toHaveLength(2);
  });
  it("can leave out characters that look alike", () => {
    expect(alphabets(["lower", "upper", "digits"], true).map(a => a.length)).toEqual([24, 24, 8]);
    expect(generatePassword(400, ["lower", "upper", "digits"], true)).not.toMatch(/[lI1Oo0]/);
  });
  it("can add capitals and a number to a passphrase", () => {
    expect(generatePassphrase(4, true)).toMatch(/^([A-Z][a-z]+-){4}\d$/);
    expect(generatePassphrase(0, true)).toBe("");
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

describe("siteUrl", () => {
  it("is the web page a site opens, with https for a bare domain", () => {
    expect(siteUrl("https://github.com/login")).toBe("https://github.com/login");
    expect(siteUrl(" github.com ")).toBe("https://github.com/");
    expect(siteUrl("localhost:3000")).toBe("https://localhost:3000/");
  });
  it("is nothing for what is not a web page, or an address that carries a sign-in", () => {
    for (const site of [undefined, "", "My bank", "javascript:alert(1)", "file:///etc/passwd", "data:text/html,x", "https://ana:secret@example.com"]) expect(siteUrl(site), String(site)).toBeNull();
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
