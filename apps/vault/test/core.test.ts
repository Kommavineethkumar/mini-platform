import { describe, expect, it } from "vitest";
import { webcrypto } from "node:crypto";
import { checkManifest } from "@mini/sdk/vite";
import manifest from "../manifest.json";
import { entropy, filterItems, generatePassword, generatePassphrase, groups, passphraseEntropy, strength, type Item } from "../src/core";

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
