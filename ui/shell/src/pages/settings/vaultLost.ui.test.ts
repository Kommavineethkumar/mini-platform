// @vitest-environment happy-dom
// Settings › Vault: a vault whose file is gone or damaged is said, and no new one is offered as if there had never been one.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { must } from "../../testSupport";
import { Vault } from "./Vault";

let root: HTMLElement;
const navigate = vi.fn();
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const show = async (status: object) => {
  vi.spyOn(api, "vaultStatus").mockResolvedValue(status as never);
  act(() => render(h(Vault, { navigate, openApp: vi.fn(), toast: vi.fn() }), root));
  await settle();
};

beforeEach(() => { navigate.mockReset(); root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

it("says that the passwords are missing, and leads to the backup", async () => {
  await show({ available: false, problem: "x", reason: "vault_missing" });
  expect(root.textContent).toContain("Your saved passwords are missing");
  expect(root.textContent).not.toContain("Set up your vault");
  act(() => must(button("Restore from a backup"), "restore").click());
  expect(navigate).toHaveBeenCalledWith("settings", { section: "privacy", row: "backup-restore" });
});

it("starts an empty vault only when asked, and says why when that fails", async () => {
  await show({ available: false, problem: "x", reason: "vault_damaged" });
  expect(root.textContent).toContain("Mini keeps the damaged file.");
  const start = vi.spyOn(api, "vaultStartEmpty").mockRejectedValueOnce(new Error("The disk is full."));
  act(() => must(button("Start with an empty vault"), "start").click()); await settle();
  expect(root.textContent).toContain("The disk is full.");
  start.mockResolvedValue({} as never);
  vi.spyOn(api, "vaultStatus").mockResolvedValue({ initialized: false, locked: false, itemCount: 0 });
  act(() => must(button("Start with an empty vault"), "start").click()); await settle();
  expect(root.textContent).toContain("Set up your vault");
});

it("gives Mini's own words for any other reason, with another try", async () => {
  await show({ available: false, problem: "The vault file was made by a newer version of Mini.", reason: null });
  expect(root.textContent).toContain("made by a newer version");
  expect(button("Start with an empty vault")).toBeUndefined();
  expect(button("Try again")).toBeDefined();
});
