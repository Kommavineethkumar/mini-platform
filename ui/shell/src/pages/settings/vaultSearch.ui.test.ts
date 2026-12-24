// @vitest-environment happy-dom
// Settings › Vault: the switch says how many there are of each kind, and a search looks through all of them, naming each result's kind.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, type VaultItemMeta } from "../../api/client";
import { vaultLocked } from "../../state";
import { must } from "../../testSupport";
import { Vault } from "./Vault";

let root: HTMLElement;
const item = (id: string, kind: VaultItemMeta["kind"], title: string, more: Partial<VaultItemMeta> = {}) => ({ id, kind, title, createdAt: 1, updatedAt: 1, ...more }) as VaultItemMeta;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });
const tabs = () => [...root.querySelectorAll('[role="radio"]')].map((t) => t.textContent);
const rows = () => [...root.querySelectorAll<HTMLButtonElement>("button.row")];
const box = () => must(root.querySelector<HTMLInputElement>('input[placeholder="Search vault"]'), "the search");
const search = async (v: string) => { act(() => { box().value = v; box().dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };

beforeEach(async () => {
  vaultLocked.value = false;
  vi.spyOn(api, "vaultStatus").mockResolvedValue({ initialized: true, locked: false, itemCount: 3 });
  vi.spyOn(api, "vaultItems").mockResolvedValue([item("1", "login", "GitHub", { username: "mia" }), item("2", "login", "Mail"), item("3", "note", "GitHub recovery")]);
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Vault, { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), root));
  await settle();
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

it("counts each kind on the switch, and leaves a kind with none without a number", () => {
  expect(tabs()).toEqual(["Logins 2", "API keys", "Notes 1"]);
});

it("finds items of every kind and says which kind each one is", async () => {
  await search("github");
  expect(rows().map((r) => r.querySelector(".muted")?.textContent)).toEqual(["Login · mia", "Secure note"]);
  expect(root.querySelector(".vault-found")?.textContent).toBe("Found 1 login and 1 note.");
  expect(tabs()).toEqual([]);
});

it("Escape clears the search and shows the kind of the item that was picked", async () => {
  await search("github");
  act(() => must(rows()[1], "the note").click());
  act(() => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await settle();
  expect(box().value).toBe("");
  expect(root.querySelector('[role="radio"][aria-checked="true"]')?.textContent).toBe("Notes 1");
  expect(rows().map((r) => r.getAttribute("aria-current"))).toEqual(["true"]);
});

it("a search with no match says so, and Clear search puts the keyboard back in the field", async () => {
  await search("zzz");
  expect(root.textContent).toContain("Nothing in the vault matches “zzz”");
  act(() => must([...root.querySelectorAll("button")].find((b) => b.textContent === "Clear search"), "Clear search").click());
  await settle();
  expect(document.activeElement).toBe(box());
  expect(rows()).toHaveLength(2);
});
