// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/main";

type Meta = { id: string; kind: string; name: string; site?: string; username?: string; hasTotp: boolean; updatedAt?: number };
type Sent = { kind: string; name: string; site?: string; username?: string; totpSecret?: string };
const mock = vi.hoisted(() => ({
  locked: false,
  items: [] as Meta[],
  create: vi.fn(),
  remove: vi.fn(),
  organise: vi.fn(),
  listStatus: vi.fn(),
  kv: new Map<string, string>(),
  handlers: {} as Record<string, (value?: unknown) => void>,
}));
vi.mock("@mini/sdk", () => ({ mini: {
  ready: () => Promise.resolve(),
  on: (name: string, cb: (value?: unknown) => void) => { mock.handlers[name] = cb; return () => {}; },
  ui: { setTitle: () => {} },
  kv: {
    get: async (key: string) => { const v = mock.kv.get(key); return v === undefined ? null : JSON.parse(v) as unknown; },
    set: async (key: string, value: unknown) => { mock.kv.set(key, JSON.stringify(value)); },
    delete: async (key: string) => { mock.kv.delete(key); },
  },
  vault: {
    listStatus: (...args: unknown[]) => mock.listStatus(...args),
    create: (...args: unknown[]) => mock.create(...args),
    delete: (...args: unknown[]) => mock.remove(...args),
    organise: (...args: unknown[]) => mock.organise(...args),
    totpCode: () => Promise.reject(new Error("unused")),
  },
} }));

const host = document.createElement("div");
document.body.append(host);
const flush = async () => act(async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); });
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
  mock.kv.clear();
  mock.create.mockReset(); mock.remove.mockReset(); mock.organise.mockReset(); mock.organise.mockResolvedValue({ items: [] }); mock.listStatus.mockReset();
  mock.listStatus.mockImplementation(() => Promise.resolve({ items: mock.items, locked: mock.locked }));
  let n = 0;
  mock.create.mockImplementation(async (item: Sent) => {
    const created = { id: `new-${++n}`, kind: item.kind, name: item.name, site: item.site, username: item.username, hasTotp: !!item.totpSecret, updatedAt: 1_766_000_000_000 + n };
    mock.items = [...mock.items, created];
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
  await choose("Import…");
  expect(host.textContent).toContain("LastPass, Dashlane, KeePass, Proton Pass or NordPass");
  await pick(file);
  expect(mock.create).not.toHaveBeenCalled();
  expect(host.textContent).toContain("3 logins to add, from Chrome or a browser like it");
  expect(host.textContent).toContain("1 row has no password");
  expect(host.textContent).toContain("1 login is already in your vault (same site and username)");
  await press("Add 3 logins");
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

it("marks logins that reuse a password, and never shows or logs the password", async () => {
  mock.items = existing();
  await start();
  await choose("Import…");
  await pick(file);
  await press("Add 3 logins");
  const report = cardText();
  expect(report).toContain("2 of the added logins share a password with another one");
  expect(report).toContain("Logins you saved earlier are not checked");
  await press("Done");
  const marked = [...host.querySelectorAll(".item")].filter(row => row.textContent?.includes("Reused password")).map(row => row.querySelector("strong")?.textContent);
  expect(marked).toEqual(["Mail", "Shop"]);
  await act(async () => row("Mail").click());
  expect(found("details", host.querySelector(".detail")).textContent).toContain("Uses the same password as Shop.");
  // Deleting the twin clears the mark.
  await act(async () => row("Shop").click());
  await press("Delete");
  await press("Confirm delete");
  expect(host.textContent).not.toContain("Reused password");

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

it("refuses a 50 MB file without reading it, and a file that is not a password export without saving anything", async () => {
  await start();
  await press("Import passwords from a browser");
  const read = await pick("name,url,username,password\n", "passwords.csv", 50 * 1024 * 1024);
  expect(read).not.toHaveBeenCalled();
  expect(alertText()).toBe("This file is too large to import (over 10 MB). A password export is usually much smaller.");
  await pick("date,amount\n2026-01-01,12\n");
  expect(alertText()).toContain("This does not look like a password export.");
  await pick("");
  expect(alertText()).toBe("This file is empty.");
  expect(button("Add 0 logins")).toBeUndefined();
  expect(mock.create).not.toHaveBeenCalled();
});

it("says so when a file holds nothing new, and offers no import", async () => {
  mock.items = existing();
  await start();
  await choose("Import…");
  await pick("name,url,username,password\nOld,https://old.example/,ava,whatever\n");
  expect(host.textContent).toContain("Nothing to add from this file");
  expect(host.textContent).toContain("1 login is already in your vault");
  expect([...host.querySelectorAll("button")].some(b => /^Add \d/.test(b.textContent ?? ""))).toBe(false);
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
  await press("Import passwords from a browser");
  await pick(file);
  await press("Add 4 logins");
  const report = cardText();
  expect(mock.create).toHaveBeenCalledTimes(2);
  expect(report).toContain("Added 1 of 5 rows");
  expect(report).toContain("The import stopped early.");
  expect(report).toContain("You didn't allow that in Mini.");
  expect(report).toContain("3 rows were not added because the import stopped");
  expect(report).toContain("Import the same file again to add the rest");
  expect(host.querySelectorAll(".item")).toHaveLength(1);
});

it("drops a file that is waiting for review when the app is hidden", async () => {
  await start();
  await press("Import passwords from a browser");
  await pick(file);
  expect(button("Add 4 logins")).toBeDefined();
  await act(async () => mock.handlers.visibility?.(false));
  await act(async () => mock.handlers.visibility?.(true));
  await flush();
  expect(button("Add 4 logins")).toBeUndefined();
  expect(cardText()).toContain("Vault was hidden, so it let go of the file and the passwords in it. Nothing was added.");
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
  await choose("Save a list without passwords…");
  expect(cardText()).toContain("This file is not encrypted");
  expect(cardText()).toContain("It is not a backup: passwords");
  expect(createUrl).not.toHaveBeenCalled();
  await press("Cancel");
  expect(host.querySelector(".transfer-card")).toBeNull();
  expect(createUrl).not.toHaveBeenCalled();

  await choose("Save a list without passwords…");
  await press("Save unencrypted list");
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

it("offers import and export only when they apply", async () => {
  await start();
  await openMenu();
  expect(menuRow("Import…")).toBeDefined();
  expect(menuRow("Save a list without passwords…")).toBeUndefined();
  await closeMenu();
  render(null, host);
  mock.locked = true;
  await start();
  await openMenu();
  expect(menuRow("Refresh")).toBeDefined();
  expect(menuRow("Import…")).toBeUndefined();
  expect(menuRow("Save a list without passwords…")).toBeUndefined();
  await closeMenu();
});

it("refuses a file that is not UTF-8 text instead of saving passwords with replaced letters", async () => {
  await start();
  await choose("Import…");
  // Windows-1252: the é in the password is the single byte 0xE9, which is not valid UTF-8.
  const head = new TextEncoder().encode("name,url,username,password\nMail,https://mail.example,ava,caf");
  await pick(new Uint8Array([...head, 0xe9, 0x0a]).buffer);
  expect(alertText()).toBe("This file is not UTF-8 text, so its passwords could be read wrongly. Save it as UTF-8 and choose it again.");
  expect(cardText()).not.toContain("to add");
  expect(button("Add 1 login")).toBeUndefined();
  expect(mock.create).not.toHaveBeenCalled();
  // A UTF-8 file with the same letter is still read.
  await pick("name,url,username,password\nMail,https://mail.example,ava,café\n");
  expect(cardText()).toContain("1 login to add");
});

it("takes back what an import added: at once, with a question first, and never keeps a secret to do it", async () => {
  mock.items = existing();
  await start();
  await choose("Import…");
  await pick(file);
  await press("Add 3 logins");
  expect(cardText()).toContain("Mini can't delete it from here");
  const kept = [...mock.kv.values()].join();
  expect(kept).toContain("new-1");
  for (const never of [SECRET, "bank-only-pass", "mail.example", "Mail", "ava"]) expect(kept).not.toContain(never);

  await press("Take them back");
  expect(cardText()).toContain("Take back 3 items?");
  expect(cardText()).toContain("Mini can't bring them back");
  expect(mock.remove).not.toHaveBeenCalled();
  await press("Delete 3 items");
  expect(mock.remove.mock.calls.map(c => c[0])).toEqual(["new-1", "new-2", "new-3"]);
  expect(cardText()).toContain("Took back 3 items.");
  expect(mock.items.map(i => i.id)).toEqual(["v-old"]);
  expect(host.querySelectorAll(".item")).toHaveLength(1);
  // Nothing of the import is left; all there is, is when Vault last changed something (saved.ts): a time and no more.
  expect([...mock.kv].map(([key, value]) => [key, typeof JSON.parse(value)])).toEqual([["login-saved", "number"]]);
});

it("offers the last import later from the import window, and leaves what changed since", async () => {
  await start();
  await press("Import passwords from a browser");
  await pick(file);
  await press("Add 4 logins");
  await press("Done");
  // The person gives one of them a new password, and deletes another.
  mock.items = mock.items.filter(i => i.id !== "new-2").map(i => (i.id === "new-1" ? { ...i, updatedAt: 1_767_000_000_000 } : i));
  render(null, host);
  await start();
  await choose("Import…");
  expect(cardText()).toContain("Last import: 4 logins from Chrome or a browser like it");
  await press("Take them back");
  expect(cardText()).toContain("Take back 2 items?");
  expect(cardText()).toContain("1 item you changed since stays.");
  await press("Keep them");
  expect(mock.remove).not.toHaveBeenCalled();
  await press("Take them back");
  await press("Delete 2 items");
  expect(mock.remove.mock.calls.map(c => c[0])).toEqual(["new-3", "new-4"]);
  expect(cardText()).toContain("Took back 2 items. 1 item stays, because it changed since the import.");
  await press("Done");
  await choose("Import…");
  expect(cardText()).not.toContain("Last import");
});

it("keeps the way back when taking back stops part way", async () => {
  await start();
  await press("Import passwords from a browser");
  await pick(file);
  await press("Add 4 logins");
  let n = 0;
  mock.remove.mockImplementation(async (id: string) => { if (++n === 2) throw Object.assign(new Error("locked"), { code: "forbidden" }); mock.items = mock.items.filter(i => i.id !== id); return { ok: true, id }; });
  await press("Take them back");
  await press("Delete 4 items");
  expect(alertText()).toContain("It stopped early.");
  expect(cardText()).toContain("Took back 1 item.");
  expect([...mock.kv.keys()].sort()).toEqual(["last-import", "login-saved"]);
  await press("Done");
  await choose("Import…");
  await press("Take them back");
  expect(cardText()).toContain("Take back 3 items?");
});

it("reads Bitwarden's JSON with its secure notes, and turns away the encrypted one in plain words", async () => {
  await start();
  await press("Import passwords from a browser");
  await pick(JSON.stringify({ encrypted: true, passwordProtected: true, data: "2.x" }), "bitwarden.json");
  expect(alertText()).toContain("This Bitwarden file is encrypted");
  await pick(JSON.stringify({ encrypted: false, folders: [{ id: "f", name: "Home" }], items: [
    { type: 1, name: "Mail", folderId: "f", login: { uris: [{ uri: "https://mail.example" }], username: "ava", password: SECRET } },
    { type: 2, name: "Door", notes: "Code 1234", secureNote: { type: 0 } },
  ] }), "bitwarden.json");
  expect(cardText()).toContain("1 login and 1 secure note to add, from Bitwarden");
  expect(cardText()).toContain("The folder or tag “Home” comes along as a tag.");
  await press("Add 2 items");
  expect(mock.organise.mock.calls).toEqual([[["new-1"], { addTags: ["Home"] }]]);
  expect(cardText()).not.toContain("saved without the tag");
  expect(mock.create.mock.calls[1]?.[0]).toEqual({ kind: "note", name: "Door", text: "Code 1234" });
  expect(cardText()).toContain("Added 2 of 2 items");
  expect(cardText()).not.toContain("1234");
});

it("puts the folders of a file on as tags once the logins are there, and says so when Mini takes none", async () => {
  mock.organise.mockRejectedValue(Object.assign(new Error("vault is locked"), { code: "forbidden" }));
  await start();
  await choose("Import…");
  await pick("url,username,password,totp,extra,name,grouping,fav\nhttps://a.example,rosa,INVENTED-1,,,A,Work,0\nhttps://b.example,rosa,INVENTED-2,,,B,Home,0\nhttps://c.example,rosa,INVENTED-3,,,C,work,0\nhttps://d.example,rosa,INVENTED-4,,,D,,0\n");
  expect(cardText()).toContain("2 folders or tags come along as tags.");
  await press("Add 4 logins");
  // Asked once: a vault that locked takes none of the rest either.
  expect(mock.organise.mock.calls).toEqual([[["new-1", "new-3"], { addTags: ["Work"] }]]);
  expect(cardText()).toContain("Added 4 of 4 rows");
  expect(cardText()).toContain("3 items were saved without the tag of their folder");
});

it("can take back what a window closed half way had added: the record is there from the first item on", async () => {
  let goOn = () => {};
  const make = found("create", mock.create.getMockImplementation());
  let n = 0;
  mock.create.mockImplementation(async (item: Sent) => { if (++n === 2) await new Promise<void>((go) => { goOn = go; }); return make(item) as unknown; });
  await start();
  await choose("Import…");
  await pick("name,url,username,password\nA,https://a.example,rosa,INVENTED-1\nB,https://b.example,rosa,INVENTED-2\nC,https://c.example,rosa,INVENTED-3\n");
  await press("Add 3 logins");
  expect(cardText()).toContain("Adding 2 of 3");
  expect(JSON.parse(found("record", mock.kv.get("last-import")))).toMatchObject({ logins: 1, items: [["new-1", expect.any(Number)]] });
  await act(async () => { goOn(); });
  await flush();
  expect(JSON.parse(found("record", mock.kv.get("last-import")))).toMatchObject({ logins: 3 });
});
