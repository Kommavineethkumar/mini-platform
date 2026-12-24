// @vitest-environment happy-dom
// New item, Secure note, Start from: what is asked, what is handed to Mini, and that nothing typed stays behind.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/main";

type Any = Record<string, unknown>;
const mock = vi.hoisted(() => ({ items: [] as Record<string, unknown>[], create: vi.fn(), caps: vi.fn(), open: vi.fn(), handlers: {} as Record<string, (v?: unknown) => void> }));
vi.mock("@mini/sdk", () => ({ mini: {
  ready: () => Promise.resolve(), on: (name: string, cb: (v?: unknown) => void) => { mock.handlers[name] = cb; return () => {}; },
  ui: { setTitle: () => {}, openView: (...a: unknown[]) => mock.open(...a) }, cap: (...a: unknown[]) => mock.caps(...a),
  vault: { listStatus: async () => ({ locked: false, items: mock.items }), create: (item: Any) => mock.create(item), delete: async () => ({}) },
} }));

const must = <T,>(v: T | null | undefined, what = "that"): T => { if (v == null) throw new Error(`${what} is not on the page`); return v; };
const host = document.createElement("div"); document.body.append(host);
const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
const button = (name: string) => must([...host.querySelectorAll("button")].find(b => b.textContent?.trim() === name), name);
const press = async (name: string) => { await act(async () => button(name).click()); await flush(); };
const input = (id: string) => must(host.querySelector<HTMLInputElement>(`#vault-note-${id}`), id);
const nameField = () => must([...host.querySelectorAll("label.field")].find(l => l.textContent?.startsWith("Name in the list"))?.querySelector("input"), "the name");
async function type(control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string) {
  await act(async () => { control.value = value; control.dispatchEvent(new Event(control.tagName === "SELECT" ? "change" : "input", { bubbles: true })); });
}
const submit = async () => { await act(async () => { must(host.querySelector("form")).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await flush(); };
const start = async (form: string) => { await act(async () => render(<App />, host)); await flush(); await press("New item"); await press("Secure note"); await press(form); };

beforeEach(() => {
  localStorage.clear(); mock.items = []; mock.caps.mockReset(); mock.open.mockReset(); mock.create.mockReset();
  mock.create.mockImplementation(async (item: Any) => { const made = { id: "n1", kind: item.kind, name: item.name, hasTotp: false }; mock.items = [...mock.items, made]; return made; });
});
afterEach(() => { render(null, host); });

it("a Wi-Fi password becomes a plain secure note, named without its secret", async () => {
  await start("Wi-Fi");
  expect(button("Wi-Fi").getAttribute("aria-pressed")).toBe("true");
  await type(input("wifi-network"), "Home");
  await type(input("wifi-password"), "blue kettle 9");
  await type(input("wifi-security"), "WPA2 or WPA3");
  expect(nameField().placeholder).toBe("Wi-Fi Home");
  await submit();
  expect(mock.create.mock.calls).toEqual([[{ kind: "note", name: "Wi-Fi Home", text: "Network: Home\nPassword: blue kettle 9\nSecurity: WPA2 or WPA3" }]]);
  expect(mock.caps).not.toHaveBeenCalled();
  expect(host.querySelector(".detail h3")?.textContent).toBe("Wi-Fi Home");
  expect(document.documentElement.innerHTML).not.toContain("blue kettle");
  await press("Read or edit in Settings");
  expect(mock.open).toHaveBeenCalledWith({ app: "core", view: "settings", params: { section: "vault" } });
});

it("takes the person's own name and what they add under the fields", async () => {
  await start("Code");
  await type(input("code-for"), "Garage");
  await type(input("code-code"), "4821");
  await type(nameField(), "Garage door, north side");
  await press("More detailsAnything else to keep with it");
  await type(must(host.querySelector("textarea")), "Press # after it.");
  await submit();
  expect(mock.create).toHaveBeenCalledWith({ kind: "note", name: "Garage door, north side", text: "What it is for: Garage\nCode: 4821\n\nPress # after it." });
});

it("covers a password as it is typed, shows it on a press, and covers it again when Vault is hidden", async () => {
  await start("Wi-Fi");
  expect(input("wifi-password").type).toBe("password");
  expect(input("wifi-password").autocomplete).toBe("off");
  await press("Show");
  expect(input("wifi-password").type).toBe("text");
  await act(async () => mock.handlers.visibility?.(false)); await flush();
  expect(input("wifi-password").type).toBe("password");
});

it("does not save a needed field that holds only spaces, and says which", async () => {
  await start("Membership");
  await type(input("membership-organisation"), "City library");
  await type(input("membership-number"), "   ");
  await submit();
  expect(mock.create).not.toHaveBeenCalled();
  expect(host.querySelector('.error[role="alert"]')?.textContent).toBe("Fill in “Number” first.");
});

it("drops what was typed when the form closes or the save is on its way, and gives it back when Mini refuses", async () => {
  await start("Wi-Fi");
  await type(input("wifi-network"), "Home");
  await type(input("wifi-password"), "blue kettle 9");
  await act(async () => must(host.querySelector<HTMLElement>('[aria-label="Close new item form"]')).click()); await flush();
  await press("Discard it");
  await press("New item"); await press("Secure note");
  expect(button("Blank").getAttribute("aria-pressed")).toBe("true");
  await press("Wi-Fi");
  expect(input("wifi-password").value).toBe("");

  let refuse: (e: Error) => void = () => {};
  mock.create.mockImplementation(() => new Promise((_, no) => { refuse = no; }));
  await type(input("wifi-network"), "Home");
  await type(input("wifi-password"), "blue kettle 9");
  await submit();
  expect(input("wifi-password").value).toBe("");
  await act(async () => refuse(new Error("The vault is full."))); await flush();
  expect(input("wifi-password").value).toBe("blue kettle 9");
  expect(host.querySelector('.error[role="alert"]')?.textContent).toBe("The vault is full.");
});

it("asks once before Escape drops a form that holds something, and only then", async () => {
  await start("Wi-Fi");
  const pressEscape = async () => { await act(async () => { must(host.querySelector("form")).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); };
  await type(input("wifi-network"), "Home");
  await pressEscape();
  expect(host.textContent).toContain("Press Esc again to drop what you typed.");
  await pressEscape();
  expect(host.querySelector(".create-card")).toBeNull();
  await press("New item"); await press("Secure note"); await press("Identity document");
  await pressEscape(); // only a first choice nobody made
  expect(host.querySelector(".create-card")).toBeNull();
});

it("a blank note is what it was: a name and a text", async () => {
  await start("Blank");
  expect([...host.querySelectorAll("form label.field")].map(l => l.textContent)).toEqual(["Name", "Secure note"]);
});
