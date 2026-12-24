// Settings › Vault: when a search finds nothing in the kind on screen, where else it finds something.
import { expect, it } from "vitest";
import type { VaultItemMeta } from "../../api/client";
import { matchesElsewhere, revealedFields } from "./vaultLogic";

const item = (id: string, kind: string, title: string): VaultItemMeta => ({ id, kind, title } as unknown as VaultItemMeta);
const all = [item("1", "login", "GitHub"), item("2", "api_key", "GitHub token"), item("3", "note", "GitHub recovery"), item("4", "note", "GitHub backup codes"), item("5", "login", "Mail")];

it("names the other kinds a search finds something in, most first", () => {
  expect(matchesElsewhere(all, "login", "github")).toEqual([
    { kind: "note", plural: "Notes", count: 2 },
    { kind: "api_key", plural: "API keys", count: 1 },
  ]);
});

it("says nothing without a search or without a match", () => {
  expect(matchesElsewhere(all, "login", "  ")).toEqual([]);
  expect(matchesElsewhere(all, "login", "mail")).toEqual([]);
});

it("shows a revealed value once, and not the item's own name as a secret", () => {
  const r = { id: "v1", kind: "login", title: "figma.com", name: "figma.com", username: "mia", password: "p", secret: "p" };
  expect(revealedFields(r)).toEqual([["Password", "p"]]);
  expect(revealedFields({ id: "v2", kind: "api_key", title: "Key", secret: "k" })).toEqual([["Secret", "k"]]);
});
