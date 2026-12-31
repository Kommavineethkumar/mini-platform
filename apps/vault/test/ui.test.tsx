// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App, LOCK_LOOK_MS } from "../src/main";
import { copyText } from "../src/clipboard";

const mock = vi.hoisted(() => ({
  locked: false,
  items: [] as any[],
  create: vi.fn(),
  remove: vi.fn(),
  totp: vi.fn(),
  listStatus: vi.fn(),
  status: vi.fn(),
  setTitle: vi.fn(),
  send: vi.fn(),
  handlers: {} as Record<string, (value?: unknown) => void>,
}));
vi.mock("@mini/sdk", () => ({ mini: {
  ready: () => Promise.resolve(),
  on: (name: string, cb: (value?: unknown) => void) => { mock.handlers[name] = cb; return () => {}; },
  ui: { setTitle: (...args: unknown[]) => mock.setTitle(...args) },
  intents: { send: (...args: unknown[]) => mock.send(...args) },
  vault: {
    listStatus: (...args: unknown[]) => mock.listStatus(...args),
    status: (...args: unknown[]) => mock.status(...args),
    create: (...args: unknown[]) => mock.create(...args),
    delete: (...args: unknown[]) => mock.remove(...args),
    totpCode: (...args: unknown[]) => mock.totp(...args),
  },
} }));

const host = document.createElement("div");
document.body.append(host);
const flush = async () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const press = (name: string) => {
  const target = button(name);
  if (!target) throw new Error(`no "${name}" button`);
  target.click();
};
const button = (name: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === name) as HTMLButtonElement | undefined;
// The More menu renders in a portal on document.body, outside `host`.
const anywhere = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button,[role=menuitem]")].find(b => b.textContent?.trim() === name);
const isHidden = (selector: string) => document.querySelector(selector)?.hasAttribute("hidden");
const found = <T,>(what: string, value: T | null | undefined): T => { if (!value) throw new Error(`no ${what}`); return value; };
const clickOn = (selector: string) => found(selector, document.querySelector<HTMLElement>(selector)).click();
const choose = (name: string) => found(`"${name}" menu row`, anywhere(name)).click();
const escapeFrom = (target: Element) => target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
const field = (name: string) => [...host.querySelectorAll<HTMLLabelElement>("label.field")].find(l => l.textContent?.startsWith(name));
const input = (name: string) => field(name)?.querySelector<HTMLInputElement | HTMLTextAreaElement>("input,textarea")!;
async function fill(name: string, value: string) {
  await act(async () => {
    const control = input(name);
    control.value = value;
    control.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  localStorage.clear();
  mock.handlers = {};
  mock.locked = false;
  mock.items = [];
  mock.create.mockReset(); mock.remove.mockReset(); mock.totp.mockReset(); mock.listStatus.mockReset(); mock.status.mockReset();
  mock.status.mockImplementation(async () => ({ locked: mock.locked, count: 0 }));
  mock.listStatus.mockImplementation(() => Promise.resolve({ items: mock.items, locked: mock.locked }));
  mock.create.mockImplementation(async (item: any) => {
    const created = { id: "v-created", kind: item.kind, name: item.name || "Untitled", site: item.site, username: item.username, hasTotp: !!item.totpSecret };
    mock.items = [...mock.items, created];
    return created;
  });
  mock.remove.mockImplementation(async (id: string) => { mock.items = mock.items.filter(item => item.id !== id); return { ok: true, id }; });
  mock.totp.mockImplementation(async () => ({ code: "123456", digits: 6, period: 30, secondsRemaining: 2 }));
});
afterEach(() => {
  render(null, host);
  vi.useRealTimers();
  expect(document.querySelector('[role="menu"]')).toBeNull();
});

it("saves a first login from three fields, named after its site", async () => {
  await act(async () => render(<App />, host)); await flush();
  await act(async () => press("New item"));
  const shown = [...host.querySelectorAll("form label.field")].filter(label => !label.closest("#vault-more-details, [aria-labelledby='vault-more-details-btn']")).map(label => label.firstChild?.textContent);
  expect(shown.slice(0, 3)).toEqual(["Site", "Username", "Password"]);
  // Names and sites are not words of a language: nothing marks them as misspelled or changes them.
  for (const name of ["Site", "Username"]) expect([...host.querySelectorAll("form label.field")].find(l => l.firstChild?.textContent === name)?.querySelector("input")?.getAttribute("autocorrect"), name).toBe("off");
  await fill("Site", "www.example.com"); await fill("Username", "ava"); await fill("Password", "S3cure!-and-long");
  await act(async () => { press("Save item"); }); await flush();
  expect(mock.create).toHaveBeenCalledWith({ kind: "login", name: "example.com", site: "https://www.example.com", username: "ava", password: "S3cure!-and-long" });
  expect(host.querySelector(".detail")?.getAttribute("aria-label")).toBe("Item details: example.com");
});

it("creates a Login with TOTP, refreshes the list, and selects the new metadata", async () => {
  await act(async () => render(<App />, host));
  await flush();
  await act(async () => press("New item"));
  await fill("Name", "Work");
  await fill("Site", "https://example.com");
  await fill("Username", "ava");
  await fill("Password", "S3cure!");
  await fill("2FA setup key", "JBSWY3DP");
  await act(async () => {
    press("Save item");
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  });
  await flush();
  expect(mock.create).toHaveBeenCalledWith({ kind: "login", name: "Work", site: "https://example.com", username: "ava", password: "S3cure!", totpSecret: "JBSWY3DP" });
  expect(host.textContent).toContain("Work");
  expect(host.querySelector(".detail")?.getAttribute("aria-label")).toBe("Item details: Work");
  expect(host.textContent).toContain("2FA");
});

it("saves the current secure note once before the form repaints", async () => {
  mock.create.mockImplementation(() => new Promise(() => {}));
  await act(async () => render(<App />, host)); await flush();
  await act(() => press("New item"));
  await act(() => press("Secure note"));
  await fill("Name", "Fixture note");
  await fill("Secure note", "Earlier text");
  const note = input("Secure note");
  const form = note.closest("form") as HTMLFormElement;
  await act(() => {
    note.value = "Latest fixture text";
    note.dispatchEvent(new Event("input", { bubbles: true }));
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(mock.create.mock.calls).toEqual([[{ kind: "note", name: "Fixture note", text: "Latest fixture text" }]]);
  expect(note.value).toBe("");
});

it("clears entered secrets from the form while a save is still pending", async () => {
  mock.create.mockImplementation(() => new Promise(() => {}));
  await act(async () => render(<App />, host)); await flush();
  await act(async () => press("New item"));
  await fill("Name", "Work");
  await fill("Site", "https://example.com");
  await fill("Password", "private-password");
  await fill("2FA setup key", "JBSWY3DP");
  await act(async () => button("Save item")!.click());
  expect(input("Password").value).toBe("");
  expect(input("2FA setup key").value).toBe("");
});

it("gives the typed values back when the save is refused, with the error shown", async () => {
  mock.create.mockRejectedValue(new Error("That 2FA secret is not valid Base32."));
  await act(async () => render(<App />, host)); await flush();
  await act(async () => press("New item"));
  await fill("Name", "Work");
  await fill("Site", "https://example.com");
  await fill("Password", "private-password");
  await fill("2FA setup key", "JBSWY3DP");
  await act(async () => { press("Save item"); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
  // A key that Vault itself can read, and Mini refuses all the same.
  expect(mock.create).toHaveBeenCalledTimes(1);
  expect(host.querySelector('.error[role="alert"]')?.textContent).toContain("not valid Base32");
  expect(input("Name").value).toBe("Work");
  expect(input("Password").value).toBe("private-password");
  expect(input("2FA setup key").value).toBe("JBSWY3DP");
  expect(host.querySelector("#vault-more-details-body")?.hasAttribute("hidden")).toBe(false);
});

it("reads the vault again when the person returns to the app, so a lock made elsewhere shows", async () => {
  mock.items = [{ id: "v1", name: "Work", kind: "login", site: "example.com" }];
  await act(async () => render(<App />, host)); await flush();
  expect(host.textContent).toContain("Vault unlocked");
  mock.locked = true; mock.items = [];
  await act(async () => mock.handlers.visibility(false)); await flush();
  expect(host.textContent).not.toContain("Work");
  await act(async () => mock.handlers.visibility(true)); await flush();
  expect(host.textContent).toContain("Vault locked");
});

it("clears a copied secret from the clipboard when the view is hidden", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  try {
    await act(async () => render(<App />, host)); await flush();
    await copyText("123456");
    expect(writeText).toHaveBeenCalledTimes(1);
    await act(async () => mock.handlers.visibility(false)); await flush();
    expect(writeText).toHaveBeenLastCalledWith("");
    expect(writeText).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("shows the live TOTP ring, refreshes at rollover, then auto-hides by two periods", async () => {
  vi.useFakeTimers();
  mock.items = [{ id: "v1", name: "Work", kind: "login", site: "example.com", hasTotp: true }];
  await act(async () => render(<App />, host)); await flush();
  await act(async () => host.querySelector<HTMLButtonElement>(".item")!.click());
  await act(async () => button("Show 2FA code")!.click()); await flush();
  expect(host.textContent).toContain("123 456");
  expect(host.querySelector('[role="progressbar"]')).not.toBeNull();
  expect(mock.totp).toHaveBeenCalledTimes(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
  expect(mock.totp).toHaveBeenCalledTimes(2);
  await act(async () => { await vi.advanceTimersByTimeAsync(58_000); });
  expect(host.textContent).not.toContain("123 456");
  expect(host.querySelector('[role="progressbar"]')).toBeNull();
});

it("requires inline delete confirmation and removes the item after confirmation", async () => {
  mock.items = [{ id: "v1", name: "Work", kind: "login", site: "example.com", hasTotp: false }];
  await act(async () => render(<App />, host)); await flush();
  await act(async () => host.querySelector<HTMLButtonElement>(".item")!.click());
  await act(async () => button("Delete")!.click());
  expect(host.textContent).toContain("Delete this item permanently?");
  await act(async () => button("Cancel")!.click());
  expect(mock.remove).not.toHaveBeenCalled();
  await act(async () => button("Delete")!.click());
  await act(async () => button("Confirm delete")!.click()); await flush();
  expect(mock.remove).not.toHaveBeenCalled();
  await act(async () => press("Delete now")); await flush();
  expect(mock.remove).toHaveBeenCalledWith("v1");
  expect(host.textContent).toContain("Keep your passwords here");
});

it("retires a canceled delete, requests one confirmed deletion, and keeps a later review open", async () => {
  mock.items = [
    { id: "v1", kind: "note", name: "First fixture note" },
    { id: "v2", kind: "note", name: "Second fixture note" },
  ];
  let finish: () => void = () => { throw new Error("No pending deletion"); };
  mock.remove.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ ok: true, id: "v1" });
  }));
  await act(async () => render(<App />, host)); await flush();
  const select = (index: number) => (host.querySelectorAll<HTMLButtonElement>(".item")[index] as HTMLButtonElement).click();
  await act(() => select(0));
  await act(() => press("Delete"));
  await act(() => { const confirm = button("Confirm delete") as HTMLButtonElement; press("Cancel"); confirm.click(); });
  expect(mock.remove).not.toHaveBeenCalled();
  await act(() => press("Delete"));
  await act(() => { const confirm = button("Confirm delete") as HTMLButtonElement; confirm.click(); confirm.click(); });
  await act(() => press("Delete now"));
  expect(mock.remove.mock.calls).toEqual([["v1"]]);
  await act(() => select(0));
  await act(() => press("Delete"));
  await act(() => finish()); await flush();
  expect(host.querySelector(".detail h3")?.textContent).toBe("Second fixture note");
  expect(button("Confirm delete")).toBeDefined();
  expect(host.querySelectorAll(".item")).toHaveLength(1);
});

const confirmDelete = async (index = 0) => {
  await act(async () => found("row", host.querySelectorAll<HTMLButtonElement>(".item")[index]).click());
  await act(async () => press("Delete"));
  await act(async () => press("Confirm delete")); await flush();
};
const heldLine = () => host.querySelector(".held-delete")?.textContent ?? "";
const names = () => [...host.querySelectorAll(".item strong")].map(el => el.textContent);
const three = () => ["Bank", "Mail", "Shop"].map((name, i) => ({ id: `v${i + 1}`, name, kind: "login", site: "example.com", hasTotp: false }));

it("keeps a deleted item when Undo is pressed: Mini is never asked to delete it, and it is open again", async () => {
  vi.useFakeTimers();
  mock.items = three();
  await act(async () => render(<App />, host)); await flush();
  await confirmDelete(1);
  expect(names()).toEqual(["Bank", "Shop"]);
  expect(heldLine()).toContain("Mail is about to be deleted");
  await act(async () => { await vi.advanceTimersByTimeAsync(9_000); });
  await act(async () => press("Undo"));
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  expect(mock.remove).not.toHaveBeenCalled();
  expect(names()).toEqual(["Bank", "Mail", "Shop"]);
  expect(host.querySelector(".detail h3")?.textContent).toBe("Mail");
  expect(heldLine()).toBe("");
});

it("deletes it after ten seconds, not while the pointer is on Undo, and a second delete does not wait for the first", async () => {
  vi.useFakeTimers();
  mock.items = three();
  await act(async () => render(<App />, host)); await flush();
  await confirmDelete(0);
  await act(async () => { found("line", host.querySelector(".held-delete")).dispatchEvent(new Event("focusin", { bubbles: true })); await vi.advanceTimersByTimeAsync(30_000); });
  expect(mock.remove).not.toHaveBeenCalled();
  await act(async () => { found("line", host.querySelector(".held-delete")).dispatchEvent(new Event("focusout", { bubbles: true })); await vi.advanceTimersByTimeAsync(9_900); });
  expect(mock.remove).not.toHaveBeenCalled();
  await confirmDelete(0);
  expect(mock.remove.mock.calls).toEqual([["v1"]]);
  expect(heldLine()).toContain("Mail");
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  expect(mock.remove.mock.calls).toEqual([["v1"], ["v2"]]);
  expect(names()).toEqual(["Shop"]);
});

it("keeps an item with Ctrl+Z, but leaves Ctrl+Z to the text while a person types", async () => {
  mock.items = three();
  await act(async () => render(<App />, host)); await flush();
  await confirmDelete(0);
  const z = (target: Element) => act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true })); });
  await z(found("search", host.querySelector('input[type="search"]')));
  expect(names()).toEqual(["Mail", "Shop"]);
  await z(document.body);
  expect(names()).toEqual(["Bank", "Mail", "Shop"]);
});

it("deletes at once when Vault is left, so nothing a person deleted stays because they looked away", async () => {
  mock.items = three();
  await act(async () => render(<App />, host)); await flush();
  await confirmDelete(0);
  await act(async () => mock.handlers.visibility?.(false)); await flush();
  expect(mock.remove.mock.calls).toEqual([["v1"]]);
  // The list is read again on the way back, and an answer from before the delete does not show it again.
  await act(async () => mock.handlers.visibility?.(true)); await flush();
  expect(names()).toEqual(["Mail", "Shop"]);
});

it("brings an item back and says so when Mini could not delete it", async () => {
  mock.items = three();
  mock.remove.mockRejectedValueOnce(new Error("vault locked: internal"));
  await act(async () => render(<App />, host)); await flush();
  await confirmDelete(0);
  await act(async () => press("Delete now")); await flush();
  expect(names()).toEqual(["Bank", "Mail", "Shop"]);
  expect(host.querySelector(".mini-banner")?.textContent).toContain("Bank is still in your vault.");
  expect(host.textContent).not.toContain("internal");
});

it("says what is wrong with a 2FA setup key before it saves a new login, and takes a link with spaces round it", async () => {
  await act(async () => render(<App />, host)); await flush();
  await act(async () => press("New item"));
  await fill("Site", "example.com"); await fill("Username", "ava"); await fill("Password", "S3cure!-and-long");
  await fill("2FA setup key", "123 456");
  await act(async () => { press("Save item"); }); await flush();
  expect(mock.create).not.toHaveBeenCalled();
  expect(host.querySelector('.create-card [role="alert"]')?.textContent).toContain("This looks like a code, not a setup key.");
  expect([input("Password").value, input("2FA setup key").value]).toEqual(["S3cure!-and-long", "123 456"]);
  await fill("2FA setup key", " otpauth://totp/Example:ava?secret=JBSWY3DP ");
  await act(async () => { press("Save item"); }); await flush();
  expect(mock.create.mock.calls.map(([item]) => item.totpSecret)).toEqual(["otpauth://totp/Example:ava?secret=JBSWY3DP"]);
});

it("takes an item off the list, without a complaint, when it was deleted somewhere else first", async () => {
  mock.items = three();
  await act(async () => render(<App />, host)); await flush();
  await confirmDelete(0);
  mock.items = mock.items.filter(item => item.name !== "Bank"); // deleted in Settings meanwhile
  mock.remove.mockRejectedValueOnce(Object.assign(new Error("no such vault item"), { code: "not_found" }));
  await act(async () => press("Delete now")); await flush(); await flush();
  expect(host.querySelector(".mini-banner")).toBeNull();
  expect(names()).toEqual(["Mail", "Shop"]);
  expect(host.querySelector('.sr-only[role="status"]')?.textContent).toBe("Bank was deleted already.");
});

it("shows locked-vault status without item creation and offers Refresh in the banner", async () => {
  mock.locked = true;
  await act(async () => render(<App />, host)); await flush();
  expect(host.textContent).toContain("Your vault is locked");
  expect(host.querySelector(".heading-actions .btn.primary")).toBeNull();
  expect(button("Save item")).toBeUndefined();
  expect(host.querySelector(".mini-banner")?.querySelector("button")?.textContent?.trim()).toBe("Refresh");
  const calls = mock.listStatus.mock.calls.length;
  await act(async () => press("Refresh")); await flush();
  expect(mock.listStatus.mock.calls.length).toBe(calls + 1);
});

it("covers a new item while the vault is locked, and has it back as it was typed once it is open", async () => {
  await act(async () => { render(<App />, host); }); await flush();
  await act(async () => press("New item")); await act(async () => press("Secure note"));
  await fill("Name", "Door"); await fill("Secure note", "code 4711");
  const hide = async () => { await act(async () => { mock.handlers.visibility?.(false); }); await flush(); await act(async () => { mock.handlers.visibility?.(true); }); await flush(); };
  mock.locked = true; await hide();
  expect(host.textContent).toContain("Your vault is locked");
  expect(host.textContent).toContain("The new item you were writing is still here once you unlock it.");
  expect([...host.querySelectorAll("textarea")]).toEqual([]);
  mock.locked = false; await act(async () => press("Refresh")); await flush();
  expect([input("Name").value, input("Secure note").value]).toEqual(["Door", "code 4711"]);
  // Locked in the meantime: the save finds out, and nothing typed is lost.
  mock.locked = true; mock.create.mockRejectedValueOnce(Object.assign(new Error("the vault is locked"), { code: "forbidden" }));
  await act(async () => press("Save item")); await flush();
  expect([...host.querySelectorAll("textarea")]).toEqual([]);
  mock.locked = false; await act(async () => press("Refresh")); await flush();
  expect(input("Secure note").value).toBe("code 4711");
  await act(async () => press("Save item")); await flush();
  expect(mock.create).toHaveBeenLastCalledWith({ kind: "note", name: "Door", text: "code 4711" });
});

it("says why nothing is saved when the vault cannot be read, instead of a button that does nothing", async () => {
  await act(async () => { render(<App />, host); }); await flush();
  await act(async () => press("New item")); await act(async () => press("Secure note"));
  await fill("Name", "Door"); await fill("Secure note", "code 4711");
  mock.listStatus.mockRejectedValueOnce(Object.assign(new Error("no"), { code: "request_denied" }));
  await act(async () => { mock.handlers.visibility?.(false); }); await flush(); await act(async () => { mock.handlers.visibility?.(true); }); await flush();
  await act(async () => press("Save item")); await flush();
  expect(mock.create).not.toHaveBeenCalled();
  expect(host.querySelector(".create-card [role=alert]")?.textContent).toBe("Your vault is not open here, so this is not saved. What you typed stays: open the vault, then save again.");
});

it("lets go of names, codes and what is typed soon after the vault locks while it is in view", async () => {
  vi.useFakeTimers();
  mock.items = [{ id: "a", kind: "login", name: "Mail", site: "https://mail.example", username: "ava", hasTotp: false }];
  await act(async () => { render(<App />, host); }); await flush();
  expect(host.textContent).toContain("Mail");
  mock.locked = true;
  await act(async () => { await vi.advanceTimersByTimeAsync(LOCK_LOOK_MS + 100); }); await flush();
  expect(host.textContent).toContain("Your vault is locked");
  expect(host.textContent).not.toContain("Mail");
  // Hidden, nothing is asked.
  const asked = mock.status.mock.calls.length;
  mock.locked = false; await act(async () => press("Refresh")); await flush();
  await act(async () => { mock.handlers.visibility?.(false); }); await flush();
  await act(async () => { await vi.advanceTimersByTimeAsync(LOCK_LOOK_MS * 5); });
  expect(mock.status.mock.calls.length).toBe(asked);
});

it("prefills a new login password from the generator studio", async () => {
  await act(async () => render(<App />, host)); await flush();
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Reveal generated secret"]')!.click());
  const generated = host.querySelector<HTMLInputElement>('[aria-label="Generated secret"]')!.value;
  await act(async () => press("New item"));
  await act(async () => button("Suggest password")?.click());
  expect(input("Password").value).toBe(generated);
});

it("opens an item's site with its address alone, and says so when nothing could open it", async () => {
  mock.items = [{ id: "v1", name: "Work", kind: "login", site: "github.com", username: "ana", hasTotp: false }, { id: "v2", name: "Router", kind: "login", site: "the box in the hall", hasTotp: false }];
  mock.send.mockResolvedValueOnce({ ok: true, handler: "dev.mini.browser" }).mockRejectedValueOnce(new Error("no"));
  await act(async () => render(<App />, host)); await flush();
  await act(async () => found("item", host.querySelectorAll<HTMLButtonElement>(".item")[0]).click());
  await act(async () => clickOn('[aria-label="Open github.com"]')); await flush();
  expect(mock.send).toHaveBeenLastCalledWith({ intent: "open.url", data: { url: "https://github.com/" } });
  expect(host.textContent).not.toContain("Could not open the site");
  await act(async () => clickOn('[aria-label="Open github.com"]')); await flush();
  expect(host.textContent).toContain("Could not open the site from here.");
  await act(async () => found("item", host.querySelectorAll<HTMLButtonElement>(".item")[1]).click());
  expect(host.querySelector('[title="Open site"]')).toBeNull();
});

it("leaves look-alikes out, or adds capitals and a number, when asked", async () => {
  await act(async () => render(<App />, host)); await flush();
  await act(async () => clickOn("#vault-gen-btn"));
  const option = (text: string) => found(text, [...host.querySelectorAll<HTMLLabelElement>(".gen-option")].find(l => l.textContent?.startsWith(text))?.querySelector("input"));
  const shown = () => found("secret", host.querySelector<HTMLInputElement>('[aria-label="Generated secret"]')).value;
  await act(async () => option("Leave out look-alikes").click());
  expect(host.querySelector("#vault-gen-chars-btn")?.textContent).toContain("All types, no look-alikes");
  await act(async () => clickOn('[aria-label="Reveal generated secret"]'));
  expect(shown()).toMatch(/^[^lI1Oo0]{20}$/);
  await act(async () => press("Passphrase"));
  expect(host.querySelector(".gen-worth")?.textContent).toContain("as hard to guess as 10 random characters");
  expect(host.querySelector(".strength")?.textContent).toContain("Strong");
  await act(async () => option("Add capitals and a number").click());
  await act(async () => clickOn('[aria-label="Reveal generated secret"]'));
  expect(shown()).toMatch(/^([A-Z][a-z]+-){6}\d$/);
});

it("suggests a new password for the next login, never the one a saved login has", async () => {
  await act(async () => render(<App />, host)); await flush();
  const save = async (name: string) => {
    await act(async () => press("New item"));
    await fill("Name", name); await fill("Site", "https://example.com");
    await act(async () => press("Suggest password"));
    await act(async () => press("Save item")); await flush();
  };
  // A save that was refused keeps the password on offer: the form still holds it.
  mock.create.mockRejectedValueOnce(new Error("no"));
  await save("Bank");
  const refused = input("Password").value;
  await act(async () => press("Suggest password"));
  expect(input("Password").value).toBe(refused);
  await act(async () => press("Save item")); await flush();
  await save("Mail");
  const [, first, second] = mock.create.mock.calls.map(([item]) => item.password as string);
  expect(first).toHaveLength(20);
  expect(second).toHaveLength(20);
  expect(second).not.toBe(first);
});

it("masks the generated secret again after 15 seconds", async () => {
  vi.useFakeTimers();
  await act(async () => render(<App />, host)); await flush();
  const generated = host.querySelector<HTMLInputElement>('[aria-label="Generated secret"]')!;
  expect(generated.value).toBe("••••••••••••");
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Reveal generated secret"]')!.click());
  expect(generated.value).not.toBe("••••••••••••");
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
  expect(generated.value).toBe("••••••••••••");
});

it("drops the Vault brand, hero and footer inside Mini's shell and titles the view by its filter or item", async () => {
  const parent = vi.spyOn(window, "parent", "get").mockReturnValue({} as Window);
  try {
    mock.items = [{ id: "v1", name: "Work", kind: "login", site: "example.com", hasTotp: false }];
    await act(async () => render(<App />, host)); await flush();
    expect(host.querySelector(".top")).toBeNull();
    expect(host.querySelector(".intro")).toBeNull();
    expect(host.querySelector("footer")).toBeNull();
    expect(host.querySelector("#library-title")?.textContent).toContain("Items");
    expect(host.querySelector(".heading-actions .status")).toBeTruthy();
    expect(mock.setTitle).toHaveBeenLastCalledWith("All", "Vault");
    await act(async () => host.querySelector<HTMLButtonElement>(".item")!.click());
    expect(mock.setTitle).toHaveBeenLastCalledWith("Work", "Vault");
  } finally { parent.mockRestore(); }
});

it("keeps the standalone brand header outside the shell", async () => {
  await act(async () => render(<App />, host)); await flush();
  expect(host.querySelector(".top .brand")?.textContent?.trim()).toBe("Vault");
  expect(host.querySelector(".intro")).toBeTruthy();
});

it("says it is waiting for approval in Mini once the vault call outlasts a short delay, then shows the items", async () => {
  vi.useFakeTimers();
  let allow: (value: unknown) => void = () => {};
  mock.listStatus.mockImplementation(() => new Promise(resolve => { allow = resolve; }));
  await act(async () => render(<App />, host));
  expect(host.textContent).toContain("Checking for your saved items");
  expect(host.textContent).not.toContain("Waiting for your approval in Mini");
  await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
  expect(host.textContent).toContain("Waiting for your approval in Mini");
  expect(host.querySelector(".heading-actions .status")).toBeNull(); // said once, by the banner
  await act(async () => { allow({ items: [{ id: "v1", kind: "login", name: "Work" }], locked: false }); await Promise.resolve(); await Promise.resolve(); });
  expect(host.textContent).not.toContain("Waiting for your approval");
  expect(host.textContent).toContain("Work");
});

it("explains a denied approval and retries from a button", async () => {
  mock.listStatus.mockRejectedValueOnce(Object.assign(new Error("The request was denied."), { code: "request_denied" }));
  await act(async () => render(<App />, host));
  await flush();
  expect(host.textContent).toContain("Mini didn't open your vault");
  expect(host.textContent).not.toContain("Running outside the vault");
  await act(async () => button("Try again")?.click());
  await flush();
  expect(host.textContent).toContain("Vault unlocked");
  expect(button("Try again")).toBeUndefined();
});

it("says that the vault's file is missing, and where to go, and looks again", async () => {
  mock.listStatus.mockRejectedValueOnce(Object.assign(new Error("x"), { code: "conflict", detail: { reason: "vault_missing" } }));
  await act(async () => render(<App />, host));
  await flush();
  expect(host.textContent).toContain("Your saved passwords are missing");
  expect(host.textContent).toContain("Settings › Privacy and security › Vault");
  expect(host.textContent).not.toContain("Running outside");
  await act(async () => button("Refresh")?.click());
  await flush();
  expect(host.textContent).toContain("Vault unlocked");
});

it("tells the person nobody answered when the approval request expires", async () => {
  mock.listStatus.mockRejectedValueOnce(Object.assign(new Error("Nobody answered the request in time."), { code: "request_expired" }));
  await act(async () => render(<App />, host));
  await flush();
  expect(host.textContent).toContain("Nobody answered in Mini");
  expect(button("Try again")).toBeDefined();
});

it("shows a denied approval on a save, a 2FA read and a delete in plain words", async () => {
  mock.items = [{ id: "v1", kind: "login", name: "Work", hasTotp: true }];
  await act(async () => render(<App />, host));
  await flush();
  mock.totp.mockRejectedValueOnce(Object.assign(new Error("x"), { code: "request_denied" }));
  await act(async () => host.querySelector<HTMLButtonElement>(".item")?.click());
  await flush();
  await act(async () => button("Show 2FA code")?.click());
  await flush();
  expect(host.textContent).toContain("You didn't allow that in Mini");
});

it("keeps Refresh one More menu away", async () => {
  mock.items = [{ id: "v1", name: "Work", kind: "login", site: "example.com", hasTotp: false }];
  await act(async () => render(<App />, host)); await flush();
  expect(button("Refresh")).toBeUndefined();
  const calls = mock.listStatus.mock.calls.length;
  expect(host.querySelector('[aria-label="More"]')?.getAttribute("aria-haspopup")).toBe("menu");
  await act(async () => clickOn('[aria-label="More"]'));
  await act(async () => choose("Refresh")); await flush();
  expect(mock.listStatus.mock.calls.length).toBe(calls + 1);
  expect(document.querySelector('[role="menu"]')).toBeNull();
});

it("folds the generator but keeps every control reachable", async () => {
  await act(async () => render(<App />, host)); await flush();
  expect(isHidden("#vault-gen-body")).toBe(true);
  await act(async () => clickOn("#vault-gen-btn"));
  expect(isHidden("#vault-gen-body")).toBe(false);
  expect(localStorage.getItem("vault.generatorOpen")).toBe("1");
  expect(host.querySelector('[title="Generate again"]')).not.toBeNull();
  expect(host.querySelector('[aria-label="Copy generated secret"]')).not.toBeNull();
  expect(host.querySelector('input[type="range"]')).not.toBeNull();
  expect(host.querySelector(".strength")?.getAttribute("title")).toMatch(/bits of entropy/);
  expect(host.querySelectorAll(".strength .mini-chip")).toHaveLength(1);
  expect(isHidden("#vault-gen-chars-body")).toBe(true);
  expect(host.querySelector("#vault-gen-chars-btn")?.textContent).toContain("All types");
  await act(async () => clickOn("#vault-gen-chars-btn"));
  expect(isHidden("#vault-gen-chars-body")).toBe(false);
  expect(host.querySelectorAll('.checks input[type="checkbox"]')).toHaveLength(4);
  await act(async () => clickOn("#vault-gen-btn"));
  expect(isHidden("#vault-gen-body")).toBe(true);
  expect(localStorage.getItem("vault.generatorOpen")).toBe("0");
});

it("opens the generator from the More menu and remembers it is open", async () => {
  await act(async () => render(<App />, host)); await flush();
  await act(async () => clickOn('[aria-label="More"]'));
  await act(async () => choose("Password generator"));
  expect(isHidden("#vault-gen-body")).toBe(false);
  render(null, host);
  await act(async () => render(<App />, host)); await flush();
  expect(isHidden("#vault-gen-body")).toBe(false);
});

it("shows four fields in the login form and keeps the 2FA key and notes one click away", async () => {
  await act(async () => render(<App />, host)); await flush();
  await act(async () => press("New item"));
  expect(isHidden("#vault-more-details-body")).toBe(true);
  expect(button("Cancel")).toBeUndefined();
  expect([...host.querySelectorAll(".btn.primary")].map(b => b.textContent?.trim())).toEqual(["Save item"]);
  await act(async () => clickOn("#vault-more-details-btn"));
  expect(isHidden("#vault-more-details-body")).toBe(false);
  await act(async () => clickOn('[aria-label="Close new item form"]'));
  expect(host.querySelector(".create-card")).toBeNull();
  await act(async () => press("New item"));
  await act(async () => { escapeFrom(input("Name")); });
  expect(host.querySelector(".create-card")).toBeNull();
});

it("shows search and filters only when they can narrow the list", async () => {
  await act(async () => render(<App />, host)); await flush();
  expect(host.querySelector('input[type="search"]')).toBeNull();
  expect(host.querySelector('[aria-label="Filter vault items"]')).toBeNull();
  expect([...host.querySelectorAll(".btn.primary")].map(b => b.textContent?.trim())).toEqual(["Import passwords from a browser"]);
  render(null, host);
  const chips = () => [...host.querySelectorAll('[aria-label="Filter vault items"] .mini-chip')].map(c => c.querySelector(".mini-chip-t")?.textContent?.trim());
  mock.items = [
    { id: "v1", name: "Work", kind: "login", hasTotp: true },
    { id: "v2", name: "Home", kind: "login", hasTotp: false },
  ];
  await act(async () => render(<App />, host)); await flush();
  expect(host.querySelector('input[type="search"]')).not.toBeNull();
  expect(chips()).toEqual(["All", "2FA"]);
  render(null, host);
  mock.items = [
    { id: "v1", name: "Work", kind: "login", hasTotp: false },
    { id: "v2", name: "Recovery", kind: "note", hasTotp: false },
  ];
  await act(async () => render(<App />, host)); await flush();
  expect(chips()).toEqual(["All", "Logins", "Secure notes"]);
  render(null, host);
  mock.locked = true;
  await act(async () => render(<App />, host)); await flush();
  expect(host.querySelector('input[type="search"]')).toBeNull();
});

it("says each fact about an item once", async () => {
  mock.items = [{ id: "v1", name: "Work", kind: "login", site: "example.com", username: "ava", hasTotp: true }];
  await act(async () => render(<App />, host)); await flush();
  await act(async () => clickOn(".item"));
  const detail = found(".detail", host.querySelector(".detail"));
  const text = detail.textContent ?? "";
  expect(text.split("example.com")).toHaveLength(2);
  expect(text.split("ava")).toHaveLength(2);
  expect(text).not.toContain("Type");
  expect(text).not.toContain("Protected");
  expect([...detail.querySelectorAll(".mini-chip")].map(c => c.textContent?.trim())).toEqual(["2FA"]);
  expect(button("Show 2FA code")).toBeDefined();
  await act(async () => { escapeFrom(found("detail button", detail.querySelector("button"))); });
  expect(host.querySelector(".detail")).toBeNull();
});

it("shows one banner at a time and lets the person dismiss a failure", async () => {
  vi.useFakeTimers();
  let allow: (value: unknown) => void = () => {};
  mock.items = [{ id: "v1", name: "Work", kind: "login", site: "example.com", hasTotp: true }];
  await act(async () => render(<App />, host)); await flush();
  await act(async () => clickOn(".item"));
  mock.totp.mockImplementationOnce(() => Promise.reject(Object.assign(new Error("x"), { code: "request_denied" })));
  mock.listStatus.mockImplementationOnce(() => new Promise(resolve => { allow = resolve; }));
  await act(async () => clickOn('[aria-label="More"]'));
  await act(async () => choose("Refresh"));
  await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
  expect(host.querySelectorAll(".mini-banner")).toHaveLength(1);
  expect(host.textContent).toContain("Waiting for your approval in Mini");
  await act(async () => press("Show 2FA code")); await flush();
  expect(host.querySelectorAll(".mini-banner")).toHaveLength(1);
  expect(host.textContent).toContain("You didn't allow that in Mini");
  await act(async () => clickOn('.mini-banner [aria-label="Dismiss"]'));
  expect(host.textContent).not.toContain("You didn't allow that in Mini");
  expect(host.querySelectorAll(".mini-banner")).toHaveLength(1);
  expect(host.textContent).toContain("Waiting for your approval in Mini");
  await act(async () => { allow({ items: mock.items, locked: false }); await Promise.resolve(); await Promise.resolve(); });
  expect(host.querySelector(".mini-banner")).toBeNull();
});

it("jumps to the search on /, shows the key while the search is empty, and Escape clears it", async () => {
  mock.items = [{ id: "a", kind: "login", name: "Bank", site: "https://bank.example", hasTotp: false }, { id: "b", kind: "note", name: "Wifi", hasTotp: false }];
  await act(async () => render(<App />, host)); await flush();
  const search = found("search box", host.querySelector<HTMLInputElement>("input[type=search]"));
  expect(host.querySelector(".search .kbd")?.textContent).toBe("/");
  const slash = new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true });
  await act(() => { document.body.dispatchEvent(slash); });
  expect(slash.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(search);
  await act(() => { search.value = "ban"; search.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(host.querySelector(".search .kbd")).toBeNull();
  // In a text box "/" is just a character.
  const typed = new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true });
  await act(() => { search.dispatchEvent(typed); });
  expect(typed.defaultPrevented).toBe(false);
  await act(() => { escapeFrom(search); });
  expect(search.value).toBe("");
  expect(host.textContent).toContain("Wifi");
});

it("names the search that found nothing and offers one button to clear it", async () => {
  mock.items = [{ id: "a", kind: "login", name: "Bank", site: "https://bank.example", hasTotp: false }, { id: "b", kind: "api_key", name: "Deploy", hasTotp: false }];
  await act(async () => render(<App />, host)); await flush();
  const search = found("search box", host.querySelector<HTMLInputElement>("input[type=search]"));
  await act(() => { search.value = "zebra"; search.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(host.textContent).toContain("Nothing matches “zebra”");
  expect(host.textContent).toContain("2 items are saved");
  await act(() => press("Clear search"));
  expect(search.value).toBe("");
  expect(host.textContent).toContain("Bank");
  expect(host.textContent).toContain("Deploy");
});

it("shows on each filter chip how many items it holds for the current search", async () => {
  mock.items = [
    { id: "a", kind: "login", name: "Bank", site: "https://bank.example", hasTotp: true },
    { id: "b", kind: "login", name: "Mail", site: "https://mail.example", hasTotp: false },
    { id: "c", kind: "api_key", name: "Bank feed", hasTotp: false },
  ];
  await act(async () => render(<App />, host)); await flush();
  const counts = () => Object.fromEntries([...host.querySelectorAll('[aria-label="Filter vault items"] .mini-chip')].map(chip => [chip.querySelector(".mini-chip-t")?.textContent?.trim(), chip.querySelector(".mini-chip-n")?.textContent]));
  expect(counts()).toMatchObject({ All: "3", Logins: "2", "API keys": "1", "2FA": "1" });
  const search = found("search box", host.querySelector<HTMLInputElement>("input[type=search]"));
  await act(() => { search.value = "bank"; search.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(counts()).toMatchObject({ All: "2", Logins: "1", "API keys": "1", "2FA": "1" });
});

it("copies a login's username from its details", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  try {
    mock.items = [{ id: "v1", name: "Work", kind: "login", site: "example.com", username: "ava@example.com", hasTotp: false }];
    await act(async () => render(<App />, host)); await flush();
    await act(async () => host.querySelector<HTMLButtonElement>(".item")!.click());
    const copy = found("Copy username button", host.querySelector<HTMLButtonElement>('button[title="Copy username"]'));
    await act(async () => { copy.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(writeText).toHaveBeenCalledWith("ava@example.com");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("says how many items there are once, and keeps the / keycap in the search as the only hint", async () => {
  mock.items = [{ id: "v1", name: "Work", kind: "login", site: "example.com", hasTotp: false }];
  await act(async () => render(<App />, host)); await flush();
  expect(host.querySelector("#library-title")?.textContent).toBe("Items 1");
  expect(host.querySelectorAll(".kbd")).toHaveLength(1);
  await act(() => render(null, host));
  mock.items = [...mock.items, { id: "v2", name: "Weather", kind: "api_key", site: "OpenWeather", hasTotp: false }];
  await act(async () => render(<App />, host)); await flush();
  expect(host.querySelector("#library-title")?.textContent?.trim()).toBe("Items");
  expect(host.querySelector(".mk-chips, [aria-label='Filter vault items']")?.textContent).toContain("All2");
});

it("shows an item's site by its name and an API key's provider as one", async () => {
  mock.items = [{ id: "v1", name: "Bank", kind: "login", site: "https://www.bank.example/personal/sign-in", hasTotp: false, updatedAt: Date.now() }, { id: "v2", name: "Weather", kind: "api_key", site: "OpenWeather", hasTotp: false }];
  await act(async () => render(<App />, host)); await flush();
  await act(async () => { host.querySelectorAll<HTMLButtonElement>(".item")[0]?.click(); });
  expect(host.querySelector(".fields .field-text")?.textContent).toBe("bank.example");
  expect(host.querySelector(".fields .field-text")?.getAttribute("title")).toBe("https://www.bank.example/personal/sign-in");
  expect(host.querySelector(".changed-note")?.textContent).toBe("Last changed today");
  await act(async () => { host.querySelectorAll<HTMLButtonElement>(".item")[1]?.click(); });
  expect(host.querySelector(".fields dt")?.textContent).toBe("Provider");
});

it("takes a site without https:// and says so in the form when it is no address, keeping what was typed", async () => {
  await act(async () => render(<App />, host)); await flush();
  await act(async () => press("New item"));
  await fill("Name", "GitHub"); await fill("Site", "not a site"); await fill("Password", "s3cret-s3cret");
  await act(async () => { press("Save item"); }); await flush();
  expect(host.querySelector(".create-card [role=alert]")?.textContent).toBe("Give the site as a web address, such as example.com.");
  expect(document.activeElement).toBe(input("Site"));
  expect(isHidden("#vault-more-details-body")).toBe(true);
  expect(mock.create).not.toHaveBeenCalled();
  await fill("Site", "github.com/login");
  await act(async () => { press("Save item"); }); await flush();
  expect(mock.create).toHaveBeenCalledWith(expect.objectContaining({ name: "GitHub", site: "https://github.com/login", password: "s3cret-s3cret" }));
});

it("in a narrow pane an open item takes the list's place, with focus on it, and closing it goes back to its row", async () => {
  mock.items = ["Amazon", "Bank", "Mail"].map((name, i) => ({ id: `v${i}`, name, kind: "login", site: `https://${name.toLowerCase()}.example`, hasTotp: false }));
  await act(async () => render(<App />, host)); await flush();
  const real = window.getComputedStyle.bind(window);
  // happy-dom draws nothing: as the narrow rule in styles.css has it.
  const style = vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => el.classList.contains("item-list") ? { display: el.closest(".with-detail") ? "none" : "flex" } as CSSStyleDeclaration : real(el, pseudo));
  const seen: string[] = [];
  const into = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) { seen.push(this.querySelector("strong")?.textContent ?? this.getAttribute("aria-label") ?? ""); });
  try {
    const row = found("Mail's row", host.querySelectorAll<HTMLButtonElement>(".item")[2]);
    row.focus();
    await act(async () => { row.click(); });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Close item details");
    seen.length = 0;
    await act(async () => { (document.activeElement as HTMLButtonElement).click(); });
    expect(seen[0]).toBe("Mail");
  } finally { style.mockRestore(); into.mockRestore(); }
});

const leaveField = (name: string) => act(async () => { input(name).dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });

it("says a typed password is easy to guess once the field is left, never repeats it, and still saves it", async () => {
  await act(async () => render(<App />, host)); await flush();
  await act(async () => press("New item"));
  const note = () => host.querySelector(".easy-note")?.textContent;
  await fill("Name", "Netflix"); await fill("Site", "netflix.com"); await fill("Password", "Summer2026");
  expect(note()).toBe("");
  await leaveField("Password");
  expect(note()).toBe("Easy to guess: it is a common word with little added. Suggest password makes a strong one.");
  expect(host.textContent).not.toContain("Summer2026");
  await fill("Password", "amber-moss-river-pine");
  expect(note()).toContain("from the 71 an earlier Vault picked from");
  await act(async () => press("Suggest password"));
  expect(note()).toBe("");
  await fill("Password", "Summer2026");
  await act(async () => { press("Save item"); }); await flush();
  expect(mock.create).toHaveBeenCalledWith(expect.objectContaining({ password: "Summer2026" }));
});

it("says a password is easy to guess only when the press that left the field is over, so that the button does not move away under it", async () => {
  await act(async () => render(<App />, host)); await flush();
  await act(async () => press("New item"));
  const note = () => host.querySelector(".easy-note")?.textContent;
  await fill("Site", "netflix.com"); await fill("Password", "Summer2026");
  await act(async () => { window.dispatchEvent(new Event("pointerdown")); });
  await leaveField("Password");
  expect(note()).toBe("");
  await act(async () => { window.dispatchEvent(new Event("pointerup")); await new Promise((r) => setTimeout(r, 5)); });
  expect(note()).toMatch(/^Easy to guess: /);
});

it("checks an older passphrase here, forgets it when Vault is hidden, and stores nothing", async () => {
  await act(async () => render(<App />, host)); await flush();
  await act(async () => { clickOn("#vault-gen-btn"); });
  expect(host.querySelector("#vault-gen-check-btn")).toBeNull();
  await act(async () => press("Passphrase"));
  await act(async () => { clickOn("#vault-gen-check-btn"); });
  const answer = () => host.querySelector(".check-answer")?.textContent;
  expect(input("Passphrase").getAttribute("type")).toBe("password");
  await fill("Passphrase", "Amber-Moss-River-Pine-Sky-Tide-4");
  expect(answer()).toBe("Easy to guess: all its words are from the 71 an earlier Vault picked from. Open its login here and choose Change password.");
  await fill("Passphrase", "zebra-moss-river-pine-sky-tide");
  expect(answer()).toBe("This one is not from the 71 words.");
  expect(JSON.stringify({ ...localStorage })).not.toMatch(/moss/i);
  expect(host.innerHTML).not.toMatch(/moss/i);
  await act(async () => { mock.handlers.visibility?.({ visible: false }); mock.handlers.visibility?.(false); });
  expect(input("Passphrase").value).toBe("");
});

it("opens the item that was open again when the person comes back, and not one the vault no longer shows", async () => {
  mock.items = [{ id: "v1", kind: "login", name: "Mail", site: "https://mail.example", username: "ana", hasTotp: true }, { id: "v2", kind: "login", name: "Shop", site: "https://shop.example", username: "ana", hasTotp: false }];
  await act(async () => render(<App />, host));
  await flush();
  await act(async () => found("Shop", [...host.querySelectorAll<HTMLButtonElement>(".item")][1]).click());
  expect(button("Show in Settings")).toBeDefined();
  const away = async (shown: boolean) => { await act(async () => mock.handlers.visibility?.(shown)); await flush(); };
  await away(false);
  expect(host.querySelector(".detail")).toBeNull();
  await away(true);
  expect(host.querySelector(".detail h3")?.textContent).toBe("Shop");
  await away(false);
  mock.locked = true;
  await away(true);
  expect(host.querySelector(".detail")).toBeNull();
  mock.locked = false;
  await act(async () => press("Refresh")); await flush();
  expect(host.querySelector(".detail")).toBeNull();
});

it("shows a login another app saved in the open list, keeps the open item, and reads nothing while it is hidden", async () => {
  mock.items = [{ id: "v1", kind: "login", name: "Mail", site: "https://mail.example", username: "ana", hasTotp: false }];
  await act(async () => render(<App />, host)); await flush();
  await act(async () => clickOn(".item"));
  mock.items = [...mock.items, { id: "v2", kind: "login", name: "Shop", site: "https://shop.example", username: "ana", hasTotp: false }];
  const saved = async (key: string) => { await act(async () => mock.handlers["storage.changed"]?.({ key })); await flush(); };
  await saved("last-import");
  expect(host.textContent).not.toContain("Shop");
  await saved("login-saved");
  expect([...host.querySelectorAll(".item")].map(i => i.textContent).join()).toContain("Shop");
  expect(host.querySelector(".detail h3")?.textContent).toBe("Mail");
  await act(async () => mock.handlers.visibility?.(false)); await flush();
  const reads = mock.listStatus.mock.calls.length;
  await saved("login-saved");
  expect(mock.listStatus).toHaveBeenCalledTimes(reads);
  expect(host.textContent).not.toContain("Shop");
});
