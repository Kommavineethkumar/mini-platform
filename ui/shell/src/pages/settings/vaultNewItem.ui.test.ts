// @vitest-environment happy-dom
// Settings › Vault › New item: a strong password made on the spot, and an eye to look at what is typed. Nothing is saved, copied or
// logged before the person says so.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, type VaultItemMeta } from "../../api/client";
import { vaultLocked } from "../../state";
import { must } from "../../testSupport";
import { PASSWORD_LENGTH } from "./passwordMaker";
import { Vault } from "./Vault";

let root: HTMLElement;
const toast = vi.fn();
const LOGIN = { id: "v1", kind: "login", title: "figma.com", username: "mia", createdAt: 1, updatedAt: 1 } as VaultItemMeta;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });
const dialog = () => must(document.querySelector<HTMLElement>('[role="dialog"]'), "the dialog");
const find = (label: string, scope: ParentNode = document) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label);
const press = async (label: string, scope?: ParentNode) => { act(() => must(find(label, scope), label).click()); await settle(); };
const field = (label: string) => must([...dialog().querySelectorAll<HTMLLabelElement>("label")].find((l) => l.textContent === label)?.parentElement?.querySelector("input"), label);
const type = (el: HTMLInputElement, v: string) => act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });

beforeEach(async () => {
  vaultLocked.value = false; toast.mockClear();
  vi.spyOn(api, "vaultStatus").mockResolvedValue({ initialized: true, locked: false, itemCount: 1 });
  vi.spyOn(api, "vaultItems").mockResolvedValue([LOGIN]);
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Vault, { navigate: vi.fn(), openApp: vi.fn(), toast }), root));
  await settle();
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

it("makes a strong password, shows it, and saves the one on screen", async () => {
  const create = vi.spyOn(api, "vaultCreate").mockResolvedValue({ ...LOGIN, id: "v2" });
  const logs = (["log", "info", "warn", "error", "debug"] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}));
  await press("New item");
  expect(field("Password").type).toBe("password");
  await press("Make a strong password");
  const first = field("Password").value;
  expect(first).toHaveLength(PASSWORD_LENGTH);
  expect(field("Password").type).toBe("text");
  expect(dialog().textContent).toContain("20 characters. Use it on the site too.");
  await press("Make another");
  const second = field("Password").value;
  expect(second).not.toBe(first);
  expect(create).not.toHaveBeenCalled();
  type(field("Name"), "github.com");
  await press("Save");
  expect(create).toHaveBeenCalledWith(expect.objectContaining({ kind: "login", title: "github.com", secret: second }));
  expect(JSON.stringify(toast.mock.calls)).not.toContain(second);
  for (const l of logs) expect(JSON.stringify(l.mock.calls)).not.toContain(second);
});

it("keeps what is typed hidden until the eye is pressed, and offers no maker for a key", async () => {
  await press("New item");
  expect(find("Show password", dialog())).toBeUndefined();
  type(field("Password"), "hunter2");
  expect(field("Password").type).toBe("password");
  await press("Show password");
  expect(field("Password")).toMatchObject({ type: "text", value: "hunter2" });
  expect(find("Make a strong password", dialog())).toBeTruthy();
  await press("Hide password");
  expect(field("Password").type).toBe("password");
  const kind = must(dialog().querySelector("select"), "the kind");
  await act(async () => { kind.value = "api_key"; kind.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(field("Key")).toMatchObject({ type: "password", value: "" });
  expect(find("Make a strong password", dialog())).toBeUndefined();
});

it("says so where the computer has no secure randomness, and fills in nothing", async () => {
  await press("New item");
  vi.spyOn(crypto, "getRandomValues").mockImplementation(() => { throw new Error("no"); });
  await press("Make a strong password");
  expect(field("Password").value).toBe("");
  expect(dialog().textContent).toContain("Mini could not make one on this computer. Type your own.");
});

it("editing says what an empty and a filled password do", async () => {
  await press("Edit");
  expect(dialog().textContent).toContain("Leave empty to keep the current value.");
  await press("Make a strong password");
  expect(dialog().textContent).toContain("Save puts this in place of the current password.");
});

it("a save that fails keeps the new password in the form, so the next Save still saves it", async () => {
  const update = vi.spyOn(api, "vaultUpdate").mockRejectedValueOnce(new Error("The vault is busy.")).mockResolvedValueOnce(LOGIN);
  await press("Edit");
  type(field("Password"), "n3w-p4ss");
  await press("Save");
  expect(dialog().textContent).toContain("The vault is busy.");
  expect(field("Password").value).toBe("n3w-p4ss");
  await press("Save");
  expect(update).toHaveBeenLastCalledWith("v1", expect.objectContaining({ secret: "n3w-p4ss" }));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("an empty vault says what it is for and offers one thing; the search and the kinds come with the first item", async () => {
  vi.mocked(api.vaultItems).mockResolvedValue([]);
  act(() => render(null, root));
  act(() => render(h(Vault, { navigate: vi.fn(), openApp: vi.fn(), toast }), root));
  await vi.waitFor(() => expect(root.textContent).toContain("Keep your first login here"));
  expect([...root.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Add a login"]);
  expect(root.querySelector("input")).toBeNull();
  await press("Add a login");
  vi.spyOn(api, "vaultCreate").mockResolvedValue({ ...LOGIN, id: "v2", title: "github.com" });
  vi.mocked(api.vaultItems).mockResolvedValue([{ ...LOGIN, id: "v2", title: "github.com" }]);
  type(field("Name"), "github.com"); type(field("Password"), "correct horse");
  await press("Save");
  await vi.waitFor(() => expect(root.querySelector('button.row[aria-current="true"]')?.textContent).toContain("github.com"));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(root.querySelector('input[placeholder="Search vault"]')).not.toBeNull();
});
