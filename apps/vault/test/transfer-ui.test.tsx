// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/main";

type Meta = { id: string; kind: string; name: string; site?: string; username?: string; hasTotp: boolean };
type Sent = { kind: string; name: string; site?: string; username?: string; password?: string; totpSecret?: string };
const mock = vi.hoisted(() => ({
  locked: false,
  items: [] as Meta[],
  create: vi.fn(),
  passwords: {} as Record<string, string>,
  remove: vi.fn(),
  listStatus: vi.fn(),
  cap: vi.fn(),
  handlers: {} as Record<string, (value?: unknown) => void>,
}));
vi.mock("@mini/sdk", () => ({ mini: {
  ready: () => Promise.resolve(),
  on: (name: string, cb: (value?: unknown) => void) => { mock.handlers[name] = cb; return () => {}; },
  ui: { setTitle: () => {} },
  cap: (...args: unknown[]) => mock.cap(...args),
  vault: {
    listStatus: (...args: unknown[]) => mock.listStatus(...args),
    create: (...args: unknown[]) => mock.create(...args),
    delete: (...args: unknown[]) => mock.remove(...args),
    totpCode: () => Promise.reject(new Error("unused")),
  },
} }));

const host = document.createElement("div");
document.body.append(host);
const flush = async () => act(async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); });
const found = <T,>(what: string, value: T | null | undefined): T => { if (value === null || value === undefined) throw new Error(`no ${what}`); return value; };
const card = () => found("card", host.querySelector(".transfer-card"));
const cardText = () => card().textContent ?? "";
const alertText = () => found("alert", host.querySelector('.transfer-card [role="alert"]')).textContent;
const row = (name: string) => found(`${name} row`, [...host.querySelectorAll<HTMLButtonElement>(".item")].find(r => r.textContent?.includes(name)));
const button = (name: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === name) as HTMLButtonElement | undefined;
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`no "${name}" button`); await act(async () => b.click()); await flush(); };
const menuRow = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find(b => b.textContent?.trim() === name);
const openMenu = () => act(async () => found("More", document.querySelector<HTMLElement>('[aria-label="More"]')).click());
const closeMenu = () => act(async () => { document.querySelector('[role="menu"]')?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
const choose = async (name: string) => { await openMenu(); const row = menuRow(name); if (!row) throw new Error(`no "${name}" menu row`); await act(async () => row.click()); await flush(); };
async function pick(text: string | ArrayBuffer, name = "passwords.csv", size?: number) {
  const file = new File([text], name, { type: "text/csv" });
  const read = vi.spyOn(file, "arrayBuffer");
  if (size !== undefined) Object.defineProperty(file, "size", { value: size });
  const input = found("file control", host.querySelector<HTMLInputElement>('input[type="file"]'));
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  await flush(); await flush();
  return read;
}
const start = async () => { await act(async () => render(<App />, host)); await flush(); };
const SECRET = "Tr0ub4dor-shared";
const logged: unknown[][] = [];

beforeEach(() => {
  localStorage.clear();
  logged.length = 0;
  for (const level of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { logged.push(args); });
  mock.locked = false;
  mock.items = [];
  mock.create.mockReset(); mock.remove.mockReset(); mock.listStatus.mockReset(); mock.cap.mockReset();
  mock.passwords = {};
  // What the host does: compares the saved passwords itself and answers with groups of ids.
  mock.cap.mockImplementation(async (cap: string, op: string) => {
    if (cap !== "vault" || op !== "reuseReport") throw Object.assign(new Error(`vault has no operation ${op}.`), { code: "not_found" });
    const byPassword = new Map<string, string[]>();
    for (const item of mock.items) { const pw = mock.passwords[item.id]; if (pw) byPassword.set(pw, [...(byPassword.get(pw) ?? []), item.id]); }
    return { groups: [...byPassword.values()].filter(ids => ids.length > 1) };
  });
  mock.listStatus.mockImplementation(() => Promise.resolve({ items: mock.items, locked: mock.locked }));
  let n = 0;
  mock.create.mockImplementation(async (item: Sent) => {
    const created = { id: `new-${++n}`, kind: item.kind, name: item.name, site: item.site, username: item.username, hasTotp: !!item.totpSecret };
    mock.items = [...mock.items, created];
    if (item.password) mock.passwords[created.id] = item.password;
    return created;
  });
  mock.remove.mockImplementation(async (id: string) => { mock.items = mock.items.filter(item => item.id !== id); return { ok: true, id }; });
});
afterEach(() => {
  render(null, host);
  vi.restoreAllMocks();
  expect(document.querySelector('[role="menu"]')).toBeNull();
});

const file = `name,url,username,password\nMail,https://mail.example,ava,${SECRET}\nBank,https://bank.example,ava,bank-only-pass\nShop,https://shop.example,ava,${SECRET}\nOld,https://old.example,ava,old-pass\nEmpty,https://empty.example,ava,\n`;
const existing = () => [{ id: "v-old", kind: "login", name: "Old", site: "https://old.example", username: "ava", hasTotp: false }];

it("shows what a chosen file holds before anything is saved, then imports and reports taken and skipped counts", async () => {
  mock.items = existing();
  await start();
  await choose("Import logins…");
  expect(host.textContent).toContain("Chrome, Firefox, Bitwarden or 1Password");
  await pick(file);
  expect(mock.create).not.toHaveBeenCalled();
  expect(host.textContent).toContain("3 logins to add, from Chrome");
  expect(host.textContent).toContain("1 row has no password");
  expect(host.textContent).toContain("1 login is already in your vault (same site and username)");
  await press("Import 3 logins");
  expect(mock.create.mock.calls.map(c => c[0])).toEqual([
    { kind: "login", name: "Mail", site: "https://mail.example", username: "ava", password: SECRET },
    { kind: "login", name: "Bank", site: "https://bank.example", username: "ava", password: "bank-only-pass" },
    { kind: "login", name: "Shop", site: "https://shop.example", username: "ava", password: SECRET },
  ]);
  const report = cardText();
  expect(report).toContain("Added 3 of 5 rows");
  expect(report).toContain("Skipped 2");
  expect(report).toContain("1 row has no password");
  expect(report).toContain("still holds your passwords");
  // The list behind the report shows the new logins.
  expect(host.querySelectorAll(".item")).toHaveLength(4);
  await press("Done");
  expect(host.querySelector(".transfer-card")).toBeNull();
});

it("marks logins that reuse a password, also one saved before Vault was opened, and never shows or logs the password", async () => {
  mock.items = [...existing(), { id: "v-forum", kind: "login", name: "Forum", site: "https://forum.example", username: "ava", hasTotp: false }];
  mock.passwords = { "v-forum": SECRET };
  await start();
  await choose("Import logins…");
  await pick(file);
  await press("Import 3 logins");
  const report = cardText();
  expect(report).toContain("2 of the added logins share a password with another login in your vault");
  expect(report).toContain("Vault never sees them");
  await press("Done");
  const marked = () => [...host.querySelectorAll(".item")].filter(row => row.textContent?.includes("Reused password")).map(row => row.querySelector("strong")?.textContent);
  expect(marked()).toEqual(["Forum", "Mail", "Shop"]);
  await act(async () => row("Mail").click());
  expect(found("details", host.querySelector(".detail")).textContent).toContain("Uses the same password as Forum and Shop.");
  // Deleting twins clears the marks, down to none when one login is left with that password.
  await act(async () => row("Shop").click());
  await press("Delete");
  await press("Confirm delete");
  expect(marked()).toEqual(["Forum", "Mail"]);
  await act(async () => row("Forum").click());
  await press("Delete");
  await press("Confirm delete");
  expect(host.textContent).not.toContain("Reused password");
  // Vault asked Mini for the report and sent no password with the question.
  expect(mock.cap.mock.calls.every(call => JSON.stringify(call) === '["vault","reuseReport",{}]')).toBe(true);

  for (const text of [document.body.innerHTML, JSON.stringify(logged), JSON.stringify({ ...localStorage })]) {
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain("bank-only-pass");
  }
  for (const control of document.querySelectorAll<HTMLInputElement>("input,textarea")) expect(control.value).not.toContain(SECRET);
});

it("marks a login typed into the form with a password another new login already uses", async () => {
  await start();
  for (const name of ["One", "Two"]) {
    await press("New item");
    const set = async (label: string, value: string) => act(async () => {
      const control = found(label, [...host.querySelectorAll<HTMLLabelElement>("label.field")].find(l => l.textContent?.startsWith(label))?.querySelector("input"));
      control.value = value;
      control.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await set("Name", name); await set("Site", `https://${name.toLowerCase()}.example`); await set("Password", SECRET);
    await press("Save item");
  }
  expect([...host.querySelectorAll(".item")].filter(row => row.textContent?.includes("Reused password"))).toHaveLength(2);
  expect(document.body.innerHTML).not.toContain(SECRET);
});

it("marks nothing, and says nothing about reuse, when Mini gives no report", async () => {
  mock.cap.mockRejectedValue(Object.assign(new Error("vault has no operation reuseReport."), { code: "not_found" }));
  mock.items = existing();
  await start();
  await choose("Import logins…");
  await pick(file);
  await press("Import 3 logins");
  expect(cardText()).toContain("Added 3 of 5 rows");
  expect(cardText()).not.toContain("share a password");
  await press("Done");
  expect(host.textContent).not.toContain("Reused password");
});

it("clears the marks when the vault is locked", async () => {
  mock.items = [{ id: "a", kind: "login", name: "A", site: "a.example", hasTotp: false }, { id: "b", kind: "login", name: "B", site: "b.example", hasTotp: false }];
  mock.passwords = { a: SECRET, b: SECRET };
  await start();
  expect(host.textContent).toContain("Reused password");
  mock.locked = true;
  await choose("Refresh");
  expect(host.textContent).not.toContain("Reused password");
  expect(host.textContent).toContain("Your vault is locked");
});

it("refuses a 50 MB file without reading it, and a file that is not a password export without saving anything", async () => {
  await start();
  await press("Import logins");
  const read = await pick("name,url,username,password\n", "passwords.csv", 50 * 1024 * 1024);
  expect(read).not.toHaveBeenCalled();
  expect(alertText()).toBe("This file is too large to import (over 10 MB). A password export is usually much smaller.");
  await pick("date,amount\n2026-01-01,12\n");
  expect(alertText()).toContain("This does not look like a password export.");
  await pick("");
  expect(alertText()).toBe("This file is empty.");
  expect(button("Import 0 logins")).toBeUndefined();
  expect(mock.create).not.toHaveBeenCalled();
});

it("says so when a file holds nothing new, and offers no import", async () => {
  mock.items = existing();
  await start();
  await choose("Import logins…");
  await pick("name,url,username,password\nOld,https://old.example/,ava,whatever\n");
  expect(host.textContent).toContain("Nothing to add from this file");
  expect(host.textContent).toContain("1 login is already in your vault");
  expect([...host.querySelectorAll("button")].some(b => /^Import \d/.test(b.textContent ?? ""))).toBe(false);
});

it("when the import is stopped part way, says how many were added and how many were not", async () => {
  let n = 0;
  mock.create.mockImplementation(async (item: Sent) => {
    if (++n === 2) throw Object.assign(new Error("denied"), { code: "request_denied" });
    const created = { id: `new-${n}`, kind: "login", name: item.name, site: item.site, username: item.username, hasTotp: false };
    mock.items = [...mock.items, created];
    return created;
  });
  await start();
  await press("Import logins");
  await pick(file);
  await press("Import 4 logins");
  const report = cardText();
  expect(mock.create).toHaveBeenCalledTimes(2);
  expect(report).toContain("Added 1 of 5 rows");
  expect(report).toContain("The import stopped early.");
  expect(report).toContain("You didn't allow that in Mini.");
  expect(report).toContain("3 logins were not added because the import stopped");
  expect(report).toContain("Import the same file again to add the rest");
  expect(host.querySelectorAll(".item")).toHaveLength(1);
});

it("drops a file that is waiting for review when the app is hidden", async () => {
  await start();
  await press("Import logins");
  await pick(file);
  expect(button("Import 4 logins")).toBeDefined();
  await act(async () => mock.handlers.visibility?.(false));
  await act(async () => mock.handlers.visibility?.(true));
  await flush();
  expect(button("Import 4 logins")).toBeUndefined();
  expect(mock.create).not.toHaveBeenCalled();
});

it("exports to CSV only after a warning that the file is not encrypted", async () => {
  mock.items = [...existing(), { id: "v-key", kind: "api_key", name: "Model", site: "OpenAI", hasTotp: false }];
  const blobs: Blob[] = [];
  const createUrl = vi.fn((blob: Blob) => { blobs.push(blob); return "blob:vault-test"; });
  Object.defineProperty(URL, "createObjectURL", { value: createUrl, configurable: true });
  Object.defineProperty(URL, "revokeObjectURL", { value: vi.fn(), configurable: true });
  const clicks: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { clicks.push(this.download); });
  await start();
  await choose("Export…");
  expect(cardText()).toContain("This file is not encrypted");
  expect(cardText()).toContain("It does not hold passwords");
  expect(createUrl).not.toHaveBeenCalled();
  await press("Cancel");
  expect(host.querySelector(".transfer-card")).toBeNull();
  expect(createUrl).not.toHaveBeenCalled();

  await choose("Export…");
  await press("Export unencrypted file");
  expect(createUrl).toHaveBeenCalledTimes(1);
  expect(clicks).toHaveLength(1);
  expect(clicks[0]).toMatch(/^vault-list-\d{4}-\d{2}-\d{2}\.csv$/);
  const text = await found("file", blobs[0]).text();
  expect(text).toContain("name,kind,site,username,two_factor");
  expect(text).toContain("Old,Login,https://old.example,ava,no");
  expect(text).toContain("Model,API key,OpenAI,,no");
  expect(text).not.toContain("v-old");
  expect(cardText()).toContain("is not encrypted");
  await press("Done");
});

const twoLogins = () => [...existing(), { id: "v-mail", kind: "login", name: "Mail", site: "https://mail.example", username: "ava", hasTotp: false }, { id: "v-key", kind: "api_key", name: "Model", site: "OpenAI", hasTotp: false }];
const chooseWithPasswords = async () => {
  const radio = found("with passwords", [...host.querySelectorAll<HTMLLabelElement>(".transfer-choice label")].find(l => l.textContent === "Logins with passwords")?.querySelector("input"));
  await act(async () => { radio.click(); });
};

it("exports logins with passwords only through Mini: Vault asks, Mini writes the file, and no password reaches Vault", async () => {
  mock.items = twoLogins();
  const createUrl = vi.fn(() => "blob:vault-test");
  Object.defineProperty(URL, "createObjectURL", { value: createUrl, configurable: true });
  let answer: (value: unknown) => void = () => {};
  mock.cap.mockImplementation((_cap: string, op: string) => op === "exportLogins" ? new Promise(resolve => { answer = resolve; }) : Promise.resolve({ groups: [] }));
  await start();
  await choose("Export…");
  // The list without passwords stays the first choice.
  expect(button("Export unencrypted file")).toBeDefined();
  expect(button("Export logins with passwords")).toBeUndefined();
  await chooseWithPasswords();
  expect(cardText()).toContain("This file is not encrypted");
  expect(cardText()).toContain("Mini writes your 2 logins with their passwords");
  expect(cardText()).toContain("Mini asks you first, every time");
  expect(mock.cap.mock.calls.some(call => call[1] === "exportLogins")).toBe(false);

  await press("Export logins with passwords");
  expect(mock.cap.mock.calls.filter(call => call[1] === "exportLogins")).toEqual([["vault", "exportLogins", {}]]);
  expect(cardText()).toContain("Waiting for your answer in Mini");
  expect(found("export button", button("Export logins with passwords")).disabled).toBe(true);
  await act(async () => { answer({ ok: true, count: 2, fileName: "vault-logins-2026-12-16.csv", folder: "/home/ava/Downloads" }); });
  await flush();
  expect(cardText()).toContain("Mini saved 2 logins with their passwords");
  expect(cardText()).toContain("vault-logins-2026-12-16.csv, in /home/ava/Downloads");
  expect(cardText()).toContain("It is not encrypted");
  expect(cardText()).toContain("Delete it as soon as you are done");
  // Nothing was downloaded from this window: the file never passed through Vault.
  expect(createUrl).not.toHaveBeenCalled();
  await press("Done");
});

it("says so in plain words when the person does not allow the export, or Mini refuses it", async () => {
  mock.items = twoLogins();
  const refuse = (error: unknown) => mock.cap.mockImplementation((_cap: string, op: string) => op === "exportLogins" ? Promise.reject(error) : Promise.resolve({ groups: [] }));
  refuse(Object.assign(new Error("The request was denied."), { code: "request_denied" }));
  await start();
  await choose("Export…");
  await chooseWithPasswords();
  await press("Export logins with passwords");
  expect(alertText()).toBe("You didn't allow that in Mini. Try again and choose Allow when Mini asks.");
  await press("Done");

  refuse(Object.assign(new Error("the vault is locked"), { code: "forbidden" }));
  await choose("Export…");
  await chooseWithPasswords();
  await press("Export logins with passwords");
  expect(alertText()).toBe("Mini did not export your logins. No file was written. Mini said: the vault is locked");
});

it("offers no export with passwords when the vault holds no login", async () => {
  mock.items = [{ id: "v-key", kind: "api_key", name: "Model", site: "OpenAI", hasTotp: false }];
  await start();
  await choose("Export…");
  expect(host.querySelector(".transfer-choice")).toBeNull();
  expect(button("Export unencrypted file")).toBeDefined();
});

it("offers import and export only when they apply", async () => {
  await start();
  await openMenu();
  expect(menuRow("Import logins…")).toBeDefined();
  expect(menuRow("Export…")).toBeUndefined();
  await closeMenu();
  render(null, host);
  mock.locked = true;
  await start();
  await openMenu();
  expect(menuRow("Refresh")).toBeDefined();
  expect(menuRow("Import logins…")).toBeUndefined();
  expect(menuRow("Export…")).toBeUndefined();
  await closeMenu();
});

it("refuses a file that is not UTF-8 text instead of saving passwords with replaced letters", async () => {
  await start();
  await choose("Import logins…");
  // Windows-1252: the é in the password is the single byte 0xE9, which is not valid UTF-8.
  const head = new TextEncoder().encode("name,url,username,password\nMail,https://mail.example,ava,caf");
  await pick(new Uint8Array([...head, 0xe9, 0x0a]).buffer);
  expect(alertText()).toBe("This file is not UTF-8 text, so its passwords could be read wrongly. Save it as UTF-8 and choose it again.");
  expect(cardText()).not.toContain("to add");
  expect(button("Import 1 login")).toBeUndefined();
  expect(mock.create).not.toHaveBeenCalled();
  // A UTF-8 file with the same letter is still read.
  await pick("name,url,username,password\nMail,https://mail.example,ava,café\n");
  expect(cardText()).toContain("1 login to add");
});
