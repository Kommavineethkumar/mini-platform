import { describe, expect, it } from "vitest";
import { webcrypto } from "node:crypto";
import { checkManifest } from "@mini/sdk/vite";
import manifest from "../manifest.json";
import { itemLine, loginName, alphabets, entropy, filterItems, noMatchTitle, generatePassword, generatePassphrase, groups, kindLabel, passphraseEntropy, passphraseWorth, siteLabel, siteUrl, strength, visibleFilters, type Item } from "../src/core";
import { WORDS } from "../src/wordlist";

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
  });
  it("draws from 2,048 different words, so each is worth 11 bits and six words are strong", () => {
    expect(WORDS).toHaveLength(2048);
    expect(new Set(WORDS).size).toBe(2048);
    expect(WORDS.filter(word => !/^[a-z]{3,7}$/.test(word))).toEqual([]);
    expect(passphraseEntropy(6)).toBe(66);
    expect(strength(passphraseEntropy(6))).toBe("Strong");
    expect(strength(passphraseEntropy(3))).toBe("Weak");
  });
  it("draws evenly from the whole list, its far end too", () => {
    const seen = new Map<string, number>();
    for (let i = 0; i < 2048; i++) for (const word of generatePassphrase(10).split("-")) seen.set(word, (seen.get(word) ?? 0) + 1);
    // 20,480 draws, ten a word: a word never drawn, or drawn four times as often as its share, would be a broken draw.
    expect(seen.size).toBeGreaterThan(2030);
    expect(Math.max(...seen.values())).toBeLessThan(40);
    const late = [...seen].reduce((sum, [word, n]) => sum + (WORDS.indexOf(word) >= 1024 ? n : 0), 0);
    expect(late / 20_480).toBeGreaterThan(0.47);
    expect(late / 20_480).toBeLessThan(0.53);
  });
  it("says what a passphrase is worth without rounding it up, and when it is too short", () => {
    expect(passphraseWorth(6)).toBe("Each word is picked at random from 2,048, so this is as hard to guess as 10 random characters.");
    expect(passphraseWorth(3)).toBe("Each word is picked at random from 2,048, so this is as hard to guess as 5 random characters. Use 6 words or more for anything that matters.");
    expect(passphraseWorth(5, true)).toContain("9 random characters. Use 6 words");
  });
  it("calculates entropy and labels its strength", () => {
    expect(entropy(10, 2)).toBe(10);
    expect([0, 40, 60, 80].map(strength)).toEqual(["Weak", "Fair", "Strong", "Excellent"]);
  });
});
it("declares a valid manifest with supported capability and view", () => {
  expect(checkManifest(manifest)).toEqual([]);
  expect(manifest).toMatchObject({ id: "dev.mini.vault", category: "productivity", entry: { ui: "ui/index.html" } });
  expect(manifest.capabilities.map(c => c.id)).toEqual(["vault", "storage.kv"]);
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

it("names a login after its site, and adds whose it is when that name is taken", () => {
  const have = [{ id: "a", name: "example.com", kind: "login", hasTotp: false }];
  expect(loginName("https://www.example.com/sign-in", "ava", [])).toBe("example.com");
  expect(loginName("https://example.com", "ava", have)).toBe("example.com (ava)");
  expect(loginName("https://example.com", "", have)).toBe("example.com");
});

it("says the username under a login that is named after its site, and the site under any other", () => {
  const login = (over: object) => ({ name: "example.com", site: "https://www.example.com/in", username: "ava", kind: "login", ...over }) as Item;
  expect(itemLine(login({}))).toBe("ava");
  expect(itemLine(login({ username: "" }))).toBe("Login");
  expect(itemLine(login({ name: "example.com (ava)" }))).toBe("example.com");
  expect(itemLine(login({ name: "Work mail" }))).toBe("example.com");
  expect(itemLine(login({ name: "Router", site: undefined }))).toBe("ava");
  expect(itemLine(login({ name: "Router", site: undefined, username: undefined }))).toBe("Login");
  expect(itemLine({ name: "Door code", kind: "note" } as Item)).toBe("");
});
