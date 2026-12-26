// Settings › Vault: a search looks through every kind and says what it found, and a revealed value shows once.
import { expect, it } from "vitest";
import type { VaultItemMeta } from "../../api/client";
import { filterItems, foundLine, revealedFields, searchItems } from "./vaultLogic";

const item = (id: string, kind: string, title: string): VaultItemMeta => ({ id, kind, title } as unknown as VaultItemMeta);
const all = [item("3", "note", "GitHub recovery"), item("1", "login", "GitHub"), item("2", "api_key", "GitHub token"), item("4", "note", "GitHub backup codes"), item("5", "login", "Mail"), item("6", "portal_token", "GitHub portal")];

it("a search finds items of every kind, in the order of the switch, and none that Mini manages itself", () => {
  expect(searchItems(all, " github ").map((i) => i.id)).toEqual(["1", "2", "3", "4"]);
  expect(searchItems(all, "  ")).toEqual([]);
  expect(filterItems(all, "login", "").map((i) => i.id)).toEqual(["1", "5"]);
});

it("says what a search found in words", () => {
  expect(foundLine(searchItems(all, "github"))).toBe("Found 1 login, 1 API key and 2 notes.");
  expect(foundLine(searchItems(all, "mail"))).toBe("Found 1 login.");
  expect(foundLine(searchItems(all, "zzz"))).toBe("");
});

it("shows a revealed value once, and not the item's own name as a secret", () => {
  const r = { id: "v1", kind: "login", title: "figma.com", name: "figma.com", username: "mia", password: "p", secret: "p" };
  expect(revealedFields(r)).toEqual([["Password", "p"]]);
  expect(revealedFields({ id: "v2", kind: "api_key", title: "Key", secret: "k" })).toEqual([["Secret", "k"]]);
});
