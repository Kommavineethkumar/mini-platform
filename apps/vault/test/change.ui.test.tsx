// @vitest-environment happy-dom
// "Change password" from start to finish, and what must not happen on the way: a save that could reach another login, a new
// password that is lost once a site may have it, or one that shows up in a message, a title, another view's params or storage.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/main";

type Meta = { id: string; kind: string; name: string; site?: string; username?: string; hasTotp: boolean; updatedAt?: number };
const mock = vi.hoisted(() => ({
  items: [] as Meta[], locked: false, listFails: false, slot: "sidebar-panel", params: undefined as unknown,
  cap: vi.fn(), send: vi.fn(), openView: vi.fn(), setTitle: vi.fn(), create: vi.fn(), status: vi.fn(), remove: vi.fn(),
  handlers: {} as Record<string, (value?: unknown) => void>, kv: {} as Record<string, unknown>,
}));
vi.mock("@mini/sdk", () => ({ mini: {
  ready: () => Promise.resolve(),
  on: (name: string, cb: (value?: unknown) => void) => { mock.handlers[name] = cb; return () => {}; },
  get view() { return { id: "main", slot: mock.slot, params: mock.params }; },
  ui: { setTitle: (...a: unknown[]) => mock.setTitle(...a), openView: (...a: unknown[]) => mock.openView(...a) },
  intents: { send: (...a: unknown[]) => mock.send(...a) },
  cap: (...a: unknown[]) => mock.cap(...a),
  kv: { get: async (k: string) => mock.kv[k] ?? null, set: async (k: string, v: unknown) => { mock.kv[k] = v; }, delete: async (k: string) => { delete mock.kv[k]; } },
  vault: {
    listStatus: async () => { if (mock.listFails) throw new Error("no answer"); return { locked: mock.locked, items: mock.locked ? [] : mock.items }; },
    status: () => mock.status(),
    create: (...a: unknown[]) => mock.create(...a),
    delete: (...a: unknown[]) => mock.remove(...a), totpCode: async () => ({}),
  },
} }));

const host = document.createElement("div"); document.body.append(host);
const must = <T,>(v: T | null | undefined, what = "that"): T => { if (v == null) throw new Error(`no ${what}`); return v; };
const flush = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); });
const find = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button,[role=menuitem]")].find(b => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const press = async (name: string) => { await act(async () => { const b = must(find(name), `"${name}" button`); b.focus(); b.click(); }); await flush(); };
const row = (name: string) => must([...host.querySelectorAll<HTMLButtonElement>(".item")].find(r => r.textContent?.includes(name)), name);
const open = async (name: string) => { await act(async () => row(name).click()); await flush(); };
const card = () => host.querySelector<HTMLElement>(".change-card");
const text = () => host.textContent ?? "";
const start = async () => { await act(async () => render(<App />, host)); await flush(); };
const visible = async (shown: boolean) => { await act(async () => must(mock.handlers.visibility)(shown)); await flush(); };
let clip = "";
const KEPT = "Pear Mail (ava): new password, not saved on the login yet";
const denied = () => Object.assign(new Error("denied"), { code: "request_denied" });
const expired = () => Object.assign(new Error("expired"), { code: "request_expired" });
/** The secure notes the app made, by name, with the password each holds. */
const KEPT2 = "Pear Mail (ava): new password 2, not saved on the login yet";
let notes: Record<string, string> = {};
const names = () => mock.items.map(i => i.name);
const alert = () => host.querySelector('.change-card [role="alert"]')?.textContent ?? "";
const quit = () => { act(() => render(null, host)); mock.handlers = {}; };

beforeEach(() => {
  localStorage.clear();
  clip = ""; notes = {};
  vi.stubGlobal("navigator", { clipboard: { writeText: async (t: string) => { clip = t; } } });
  Object.assign(mock, { locked: false, listFails: false, slot: "sidebar-panel", params: undefined, handlers: {}, kv: {} });
  mock.items = [
    { id: "v1", kind: "login", name: "Pear Mail", site: "https://pear.example/login", username: "ava", hasTotp: false, updatedAt: Date.now() - 430 * 86_400_000 },
    { id: "v2", kind: "login", name: "Garden", site: "garden.example", username: "ava", hasTotp: false, updatedAt: Date.now() },
    { id: "v3", kind: "login", name: "Garden shared", site: "https://garden.example/login", username: "ava", hasTotp: false, updatedAt: Date.now() },
    { id: "v4", kind: "note", name: "Door code", hasTotp: false, updatedAt: Date.now() },
  ];
  for (const f of [mock.cap, mock.send, mock.openView, mock.setTitle, mock.create, mock.status, mock.remove]) f.mockReset();
  mock.send.mockResolvedValue({ ok: true });
  mock.status.mockImplementation(async () => ({ locked: mock.locked, count: 0 }));
  let made = 0;
  mock.create.mockImplementation(async (item: { kind: string; name: string; text: string }) => {
    const meta = { id: `n${++made}`, kind: item.kind, name: item.name, hasTotp: false, updatedAt: Date.now() };
    mock.items = [...mock.items, meta]; notes[item.name] = item.text;
    return meta;
  });
  mock.remove.mockImplementation(async (id: string) => { mock.items = mock.items.filter(i => i.id !== id); return { ok: true, id }; });
  mock.cap.mockImplementation(async (_cap: string, _op: string, args: { site: string; username: string }) => {
    const item = must(mock.items.find(i => i.site?.includes(args.site) && i.username === args.username));
    item.updatedAt = Date.now();
    return { status: "updated", item };
  });
});
afterEach(() => { act(() => render(null, host)); vi.useRealTimers(); vi.unstubAllGlobals(); });

/** To the third step: the new password is copied and waits to be saved. */
async function copied(name = "Pear Mail") {
  await start(); await open(name); await press("Change password");
  await press("It is already open"); await press("Copy new password");
  expect(clip).toHaveLength(20);
  return clip;
}

it("opens the site's own page, copies a new password, and stores it on this login once the person presses Save", async () => {
  await start();
  await open("Pear Mail");
  expect(text()).toContain("Last changed 14 months ago");
  await press("Change password");
  expect(text()).toContain("Vault keeps the old password until you save the new one here.");
  expect(document.activeElement?.textContent).toBe("Open password page");
  await press("Open password page");
  expect(mock.send.mock.calls).toEqual([[{ intent: "open.url", data: { url: "https://pear.example/.well-known/change-password" } }]]);
  expect(mock.openView).not.toHaveBeenCalled(); // already in the side panel
  await press("Open the site");
  expect(mock.send).toHaveBeenLastCalledWith({ intent: "open.url", data: { url: "https://pear.example/" } });
  expect(host.querySelector<HTMLInputElement>('.change-card [aria-label="Generated secret"]')?.value).toBe("••••••••••••");
  await press("Copy new password");
  const password = clip;
  expect(password).toHaveLength(20);
  expect(host.querySelector<HTMLInputElement>('[aria-label="New password"]')?.value).toBe("••••••••••••");
  expect(document.activeElement?.textContent).toBe("Save new password");
  expect(mock.cap).not.toHaveBeenCalled();
  await press("Save new password");
  expect(mock.cap.mock.calls).toEqual([["vault", "saveLogin", { site: "pear.example", username: "ava", password }]]);
  expect(text()).toContain("Password changed");
  await press("Done");
  expect(card()).toBeNull();
  expect(text()).toContain("Last changed today");
  expect(document.activeElement?.textContent).toBe("Change password");
});

it("moves to the side panel before it opens a site from the main area, and hands over the login's id alone", async () => {
  mock.slot = "full-page";
  await start(); await open("Pear Mail"); await press("Change password"); await press("Open password page");
  expect(mock.openView.mock.calls).toEqual([[{ view: "main", slot: "sidebar-panel", params: { changePassword: "v1", at: expect.any(Number) } }]]);
  expect(mock.openView.mock.invocationCallOrder[0]).toBeLessThan(must(mock.send.mock.invocationCallOrder[0]));
  expect(card()).toBeNull();
});

it("offers to move to the side before the copy too, since the clipboard is cleared when Vault is hidden", async () => {
  mock.slot = "full-page";
  await start(); await open("Pear Mail"); await press("Change password"); await press("It is already open");
  await press("Move Vault to the side");
  expect(mock.openView.mock.calls).toEqual([[{ view: "main", slot: "sidebar-panel", params: { changePassword: "v1", at: expect.any(Number) } }]]);
  expect(mock.send).not.toHaveBeenCalled();
  expect(card()).toBeNull();
});

it("goes on at the second step in the side panel, and ignores a hand-over from an earlier run", async () => {
  mock.params = { changePassword: "v1", at: Date.now() - 3_600_000 };
  await start();
  expect(card()).toBeNull();
  await act(async () => must(mock.handlers.params)({ changePassword: "v1", at: Date.now() })); await flush();
  expect(host.querySelector('[aria-current="step"]')?.textContent).toContain("Copy a new password");
  expect(host.querySelector(".detail h3")?.textContent).toBe("Pear Mail");
  await act(async () => must(mock.handlers.params)({ changePassword: "v4", at: Date.now() })); await flush();
  expect(host.querySelector(".detail h3")?.textContent).toBe("Pear Mail"); // a note has no password to change
});

it("does not offer a save that could reach another login, and says where to do it", async () => {
  await copied("Garden");
  expect(text()).toContain("“Garden shared” has the same site and username, so saving here could change the wrong one.");
  expect(find("Save new password")).toBeUndefined();
  await press("Open Vault settings");
  expect(mock.openView).toHaveBeenLastCalledWith({ app: "core", view: "settings", params: { section: "vault" } });
  expect(mock.cap).not.toHaveBeenCalled();
});

it("reads the list again at the save, so a login added since is not mistaken for this one", async () => {
  await copied();
  mock.items = [...mock.items, { id: "v9", kind: "login", name: "Pear again", site: "pear.example", username: "ava", hasTotp: false }];
  await press("Save new password");
  expect(mock.cap).not.toHaveBeenCalled();
  expect(host.querySelector('.change-card [role="alert"]')?.textContent).toContain("“Pear again” has the same site and username");
});

it("does not call it saved when Mini names another login, or none", async () => {
  await copied();
  mock.cap.mockResolvedValueOnce({ status: "updated", item: { id: "v2" } });
  await press("Save new password");
  expect(text()).toContain("Mini saved the new password on another login");
  expect(text()).not.toContain("Password changed");
  mock.cap.mockResolvedValueOnce({ ok: true });
  await press("Save new password");
  expect(text()).toContain("Mini did not say whether the new password was saved.");
});

it("keeps the new password for another try when Mini's question is answered no", async () => {
  const password = await copied();
  mock.cap.mockRejectedValueOnce(Object.assign(new Error("denied"), { code: "request_denied" }));
  await press("Save new password");
  expect(host.querySelector('.change-card [role="alert"]')?.textContent).toContain("You didn't allow that in Mini.");
  await press("Save new password");
  expect(mock.cap).toHaveBeenLastCalledWith("vault", "saveLogin", { site: "pear.example", username: "ava", password });
  expect(text()).toContain("Password changed");
});

it("asks before the card closes on a copied password, whichever way it is left, and closing keeps the copy", async () => {
  const password = await copied();
  for (const leave of [() => press("Cancel"), () => press("Close item details"), () => open("Garden"), () => act(async () => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); })]) {
    await leave(); await flush();
    expect(text()).toContain(`Close without saving? Pear Mail keeps the old password. The new one stays in Vault as “${KEPT}”. Delete the copy only if you did not use it at pear.example.`);
    expect(document.activeElement?.textContent).toBe("Keep it open");
    await press("Keep it open");
    expect(find("Save new password")).toBeDefined();
  }
  await press("Cancel"); await press("Close, keep the copy");
  expect(card()).toBeNull();
  expect(mock.cap).not.toHaveBeenCalled();
  expect(notes[KEPT]).toBe(password);
  expect(names()).toContain(KEPT);
  expect(text()).toContain("A new password for this login was made and not saved on it.");
});

it("deletes the copy with the card when the password was never used, and stays when Mini does not allow that", async () => {
  await copied();
  mock.remove.mockRejectedValueOnce(denied());
  await press("Cancel"); await press("Delete the copy and close");
  expect(alert()).toContain("The copy is still in Vault. You didn't allow that in Mini.");
  expect(names()).toContain(KEPT);
  await press("Delete the copy and close");
  expect(card()).toBeNull();
  expect(names()).not.toContain(KEPT);
  expect(text()).not.toContain("was made and not saved");
});

it("does not say the copy stays in Vault when it is gone, or when Vault cannot look", async () => {
  await copied();
  await press("Cancel");
  mock.items = mock.items.filter(i => i.name !== KEPT); // deleted in Settings meanwhile
  await press("Close, keep the copy");
  expect(alert()).toContain("The copy is no longer in Vault.");
  expect(text()).toContain("Vault keeps the old password and drops the new one.");
  await press("Keep a copy in Vault");
  expect(names()).toContain(KEPT);
  await press("Cancel");
  mock.listFails = true;
  await press("Close, keep the copy");
  expect(text()).toContain("Vault could not check that its copy is still there. Close anyway?");
  mock.listFails = false;
  await press("Close anyway");
  expect(card()).toBeNull();
});

it("closes at once while nothing was copied", async () => {
  await start(); await open("Pear Mail"); await press("Change password"); await press("It is already open"); await press("Cancel");
  expect(card()).toBeNull();
  expect(text()).not.toContain("was not saved");
});

it("keeps the new password in the vault before it is on the clipboard, as a note that holds it and nothing else", async () => {
  let made: (v: unknown) => void = () => {};
  await start(); await open("Pear Mail"); await press("Change password"); await press("It is already open");
  mock.create.mockImplementationOnce(() => new Promise(done => { made = done; }));
  await press("Copy new password");
  expect(clip).toBe(""); // still waiting for the vault
  expect(find("Keeping a copy…")).toBeDefined();
  const asked = must(mock.create.mock.calls[0])[0] as { kind: string; name: string; text: string };
  expect(asked).toEqual({ kind: "note", name: KEPT, text: expect.any(String) });
  await act(async () => made({ id: "n9", kind: "note", name: KEPT, hasTotp: false, updatedAt: Date.now() })); await flush();
  expect(clip).toBe(asked.text);
  expect(clip).toHaveLength(20);
  expect(text()).toContain(`Until you save it, a copy is in Vault: “${KEPT}”.`);
});

it("copies nothing when no copy could be kept, says why, and goes on without one only when asked", async () => {
  await start(); await open("Pear Mail"); await press("Change password"); await press("It is already open");
  mock.create.mockRejectedValueOnce(denied());
  await press("Copy new password");
  expect(clip).toBe("");
  expect(alert()).toContain("Vault could not keep a copy, so the new password was not copied. You didn't allow that in Mini.");
  mock.create.mockRejectedValueOnce(expired());
  await press("Copy new password");
  expect(clip).toBe("");
  expect(alert()).toContain("Nobody answered in Mini in time.");
  expect(text()).toContain("If the vault locks or Mini closes before you save, the new password is then gone.");
  await press("Copy it anyway");
  expect(clip).toHaveLength(20);
  expect(text()).toContain("There is no copy in Vault.");
  expect(text()).not.toContain("a copy is in Vault:");
  await press("Cancel");
  expect(text()).toContain("Vault keeps the old password and drops the new one. If pear.example already accepted the new one, save it first.");
  await press("Keep it open"); await press("Keep a copy in Vault");
  expect(notes[KEPT]).toBe(clip);
  await press("Save new password");
  expect(names()).not.toContain(KEPT);
});

it("asks for another press when the browser no longer lets it copy after the vault answered", async () => {
  const write = vi.fn(async (t: string) => { clip = t; }).mockRejectedValueOnce(new Error("not allowed"));
  vi.stubGlobal("navigator", { clipboard: { writeText: write } });
  await start(); await open("Pear Mail"); await press("Change password"); await press("It is already open");
  await press("Copy new password");
  expect(clip).toBe("");
  expect(document.activeElement?.textContent).toBe("Copy new password");
  expect(alert()).toBe("");
  await press("Copy new password");
  expect(clip).toBe(notes[KEPT]);
  expect(mock.create).toHaveBeenCalledTimes(1);
  expect(document.activeElement?.textContent).toBe("Save new password");
});

it("deletes the copy once the login has the password, and only then", async () => {
  const password = await copied();
  mock.cap.mockRejectedValueOnce(expired());
  await press("Save new password");
  expect(alert()).toContain("Nobody answered in Mini in time.");
  expect(mock.remove).not.toHaveBeenCalled();
  expect(text()).toContain(`a copy is in Vault: “${KEPT}”`);
  await press("Save new password");
  expect(mock.cap).toHaveBeenLastCalledWith("vault", "saveLogin", { site: "pear.example", username: "ava", password });
  expect(mock.remove.mock.calls).toEqual([["n1", { forever: true }]]);
  expect(must(mock.cap.mock.invocationCallOrder.at(-1))).toBeLessThan(must(mock.remove.mock.invocationCallOrder[0]));
  expect(text()).toContain("Password changed");
  expect(names()).not.toContain(KEPT);
});

it("does not call the copy still there when the person deleted it somewhere else first", async () => {
  await copied();
  mock.remove.mockImplementation(async (id: string) => { if (!mock.items.some(i => i.id === id)) throw Object.assign(new Error("no such vault item"), { code: "not_found" }); mock.items = mock.items.filter(i => i.id !== id); return { ok: true, id }; });
  mock.items = mock.items.filter(i => i.name !== KEPT); // in Settings, once it was pasted
  await press("Save new password");
  expect(text()).toContain("Vault now holds the new password for Pear Mail.");
  expect([alert(), find("Delete the extra copy")]).toEqual(["", undefined]);
});

it("says plainly that the copy is still there when Mini does not allow its deletion, and where to delete it", async () => {
  await copied();
  mock.remove.mockRejectedValueOnce(denied());
  await press("Save new password");
  expect(text()).toContain("Vault now holds the new password for Pear Mail.");
  expect(alert()).toContain(`The extra copy is still in Vault: “${KEPT}”. You didn't allow that in Mini.`);
  expect(alert()).toContain("in the list here, or in Settings › Privacy and security › Vault, under Notes.");
  await press("Delete the extra copy");
  expect(names()).not.toContain(KEPT);
  expect(alert()).toBe("");
});

it("opens the card again where it was when Vault was hidden, at each step, with nothing of it on the page meanwhile", async () => {
  await start(); await open("Pear Mail"); await press("Change password");
  await visible(false); expect(card()).toBeNull(); await visible(true);
  expect(host.querySelector('[aria-current="step"]')?.textContent).toContain("Go to pear.example");
  await press("It is already open");
  await visible(false); await visible(true);
  expect(host.querySelector('[aria-current="step"]')?.textContent).toContain("Copy a new password");
  await press("Copy new password");
  const password = clip;
  await press("Show new password");
  await visible(false);
  expect(clip).toBe("");
  expect(host.innerHTML + [...host.querySelectorAll("input")].map(i => i.value).join("|")).not.toContain(password);
  expect(text()).not.toContain("Pear Mail");
  await visible(true);
  expect(text()).toContain("Not finished yet: the new password is not saved on Pear Mail.");
  expect([...host.querySelectorAll("input")].map(i => i.value).join("|")).not.toContain(password); // hidden again
  await press("Copy again");
  expect(clip).toBe(password);
  await press("Save new password");
  expect(mock.cap).toHaveBeenLastCalledWith("vault", "saveLogin", { site: "pear.example", username: "ava", password });
  // Finished and seen: the next return starts on the list.
  await visible(false); await visible(true);
  expect(card()).toBeNull();
});

it("goes on after a copy was allowed while Vault was hidden: the password is copied on the next press, not behind the person's back", async () => {
  await start(); await open("Pear Mail"); await press("Change password"); await press("It is already open");
  let allow: () => void = () => {};
  const make = must(mock.create.getMockImplementation());
  mock.create.mockImplementationOnce(async item => { await new Promise<void>(done => { allow = done; }); return make(item); });
  await press("Copy new password");
  await visible(false);
  await act(async () => allow()); await flush();
  expect(clip).toBe("");
  await visible(true);
  await press("Copy new password");
  expect(clip).toBe(notes[KEPT]);
  expect(mock.create).toHaveBeenCalledTimes(1);
});

it("says how a save ended when Vault was hidden while Mini waited for the answer", async () => {
  await copied();
  let allow: (v: unknown) => void = () => {};
  mock.cap.mockImplementationOnce(() => new Promise(done => { allow = done; }));
  await press("Save new password");
  await visible(false);
  await act(async () => allow({ status: "updated", item: { id: "v1" } })); await flush();
  await visible(true);
  expect(text()).toContain("Vault now holds the new password for Pear Mail.");
  expect(names()).not.toContain(KEPT);
});

it("offers the save again when it was refused while Vault was hidden", async () => {
  await copied();
  let refuse: (v: unknown) => void = () => {};
  mock.cap.mockImplementationOnce(() => new Promise((_, no) => { refuse = no; }));
  await press("Save new password");
  await visible(false);
  await act(async () => refuse(expired())); await flush();
  await visible(true);
  expect(alert()).toContain("Nobody answered in Mini in time.");
  expect(find("Save new password")).toBeDefined();
  expect(names()).toContain(KEPT);
});

it("lets the password go soon after the vault locks, seen or hidden, and says the copy is in the vault", async () => {
  for (const hidden of [false, true]) {
    vi.useFakeTimers();
    const password = await copied();
    if (hidden) await visible(false);
    mock.locked = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(5_100); }); await flush();
    mock.status.mockClear();
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); }); await flush();
    expect(mock.status).not.toHaveBeenCalled(); // nothing left to watch over
    if (hidden) await visible(true);
    expect(card()).toBeNull();
    expect(text()).toContain("Your vault is locked");
    expect(text()).toContain("The new password for Pear Mail is not saved on it yet. A copy is in the vault.");
    expect(clip).toBe("");
    expect(host.innerHTML).not.toContain(password);
    mock.locked = false;
    await press("Refresh");
    expect(card()).toBeNull();
    expect(text()).toContain(hidden ? "The new password for Pear Mail is not saved on it yet. Vault kept a copy." : `A new password for this login was made and not saved on it. Vault has it as “${KEPT}”.`);
    expect(notes[KEPT]).toBe(password);
    quit(); vi.useRealTimers();
    mock.items = mock.items.filter(i => i.name !== KEPT);
  }
});

it("says a password without a copy is lost when the vault locks", async () => {
  vi.useFakeTimers();
  await start(); await open("Pear Mail"); await press("Change password"); await press("It is already open");
  mock.create.mockRejectedValueOnce(denied());
  await press("Copy new password"); await press("Copy it anyway");
  mock.locked = true;
  await act(async () => { await vi.advanceTimersByTimeAsync(5_100); }); await flush();
  expect(text()).toContain("The new password for Pear Mail was not saved: the vault was locked, so Vault dropped it. If the site already accepted it, set another one there with “Forgot password”.");
  expect(text()).not.toContain("A copy is in the vault");
});

it("lets the password go from memory half an hour after Vault was hidden, and the copy stays", async () => {
  vi.useFakeTimers();
  const password = await copied();
  await visible(false);
  await act(async () => { await vi.advanceTimersByTimeAsync(29 * 60_000); });
  await visible(true);
  expect(find("Save new password")).toBeDefined();
  await visible(false);
  await act(async () => { await vi.advanceTimersByTimeAsync(31 * 60_000); });
  await visible(true);
  expect(card()).toBeNull();
  expect(text()).toContain("The new password for Pear Mail is not saved on it yet. Vault kept a copy.");
  expect(notes[KEPT]).toBe(password);
});

it("tells of a change left half way after Mini was closed, how to finish it, and when the copy may go", async () => {
  await copied();
  quit();
  await start();
  expect(card()).toBeNull();
  expect(text()).toContain("The new password for Pear Mail is not saved on it yet. Vault kept a copy.");
  await press("Show how");
  expect(host.querySelector(".detail h3")?.textContent).toBe("Pear Mail");
  expect(text()).toContain("in Settings › Privacy and security › Vault, find that note under Notes, press Show and copy it. Then choose Pear Mail, Edit, and paste it as the password.");
  await press("Open Vault settings");
  expect(mock.openView).toHaveBeenLastCalledWith({ app: "core", view: "settings", params: { section: "vault" } });
  await press("Go to the copy");
  expect(host.querySelector(".detail h3")?.textContent).toBe(KEPT);
  expect(text()).toContain("The new password from a password change that was not finished.");
  // Saved on the login in Settings: no more reminder, and the login says the copy can go.
  must(mock.items.find(i => i.id === "v1")).updatedAt = Date.now() + 1000;
  await visible(false); await visible(true);
  expect(text()).not.toContain("Vault kept a copy.");
  await open("Pear Mail");
  expect(text()).toContain("Pear Mail was changed after that. If you can sign in at pear.example with the password it has now, delete the copy.");
});

it("leaves the copy in the list when the login itself was deleted elsewhere meanwhile", async () => {
  const password = await copied();
  await visible(false);
  mock.items = mock.items.filter(i => i.id !== "v1");
  await visible(true);
  expect(card()).toBeNull();
  await open(KEPT);
  expect(text()).toContain("To read it, open Settings › Privacy and security › Vault");
  expect(notes[KEPT]).toBe(password);
});

it("does not remind again of a copy once its line was dismissed", async () => {
  await copied(); quit(); await start();
  await press("Dismiss");
  await visible(false); await visible(true);
  expect(text()).not.toContain("Vault kept a copy.");
});

it("keeps an earlier copy through a second change, gives the new one its own name, and offers the old one's deletion after", async () => {
  const first = await copied();
  quit();
  await start(); await open("Pear Mail"); await press("Change password"); await press("It is already open"); await press("Copy new password");
  const second = clip;
  expect(notes).toEqual({ [KEPT]: first, [KEPT2]: second });
  await press("Save new password");
  expect(mock.remove.mock.calls).toEqual([["n2", { forever: true }]]);
  expect(names()).toContain(KEPT);
  expect(text()).toContain(`Vault also has a new password from an earlier try: “${KEPT}”. If you can sign in at pear.example with the one you just saved, you do not need it.`);
  mock.remove.mockRejectedValueOnce(denied());
  await press("Delete the earlier one");
  expect(alert()).toContain("Not all of them are deleted. You didn't allow that in Mini.");
  await press("Delete the earlier one");
  expect(names()).not.toContain(KEPT);
  expect(text()).not.toContain("from an earlier try");
});

it("keeps the one copied first when another is made in the same card", async () => {
  const first = await copied();
  await press("Make another"); await press("Keep the last one");
  expect(find("Save new password")).toBeDefined();
  await press("Make another"); await press("Copy new password");
  expect(clip).not.toBe(first);
  expect(notes[KEPT]).toBe(first);
  expect(notes[KEPT2]).toBe(clip);
  expect(names()).toContain(KEPT);
});

it("deletes the copy of a login saved in Settings only when that login was changed there", async () => {
  await copied("Garden");
  await press("I saved it there");
  expect(alert()).toContain("Vault sees no change to Garden yet.");
  expect(mock.remove).not.toHaveBeenCalled();
  must(mock.items.find(i => i.id === "v2")).updatedAt = Date.now() + 1000;
  await press("I saved it there");
  expect(text()).toContain("Garden was changed in Settings.");
  expect(mock.remove.mock.calls).toEqual([["n1", { forever: true }]]);
});

it("keeps the new password out of messages, titles, params, storage and the page until Show is pressed", async () => {
  const log = vi.spyOn(console, "log"), warn = vi.spyOn(console, "warn"), error = vi.spyOn(console, "error");
  const password = await copied();
  const inputs = () => [...host.querySelectorAll("input")].map(i => i.value).join("|");
  expect(host.innerHTML + inputs()).not.toContain(password);
  await press("Show new password");
  expect(inputs()).toContain(password);
  await press("Hide new password");
  await press("Save new password");
  expect(host.innerHTML + inputs()).not.toContain(password);
  const elsewhere = JSON.stringify([mock.setTitle.mock.calls, mock.openView.mock.calls, mock.send.mock.calls, log.mock.calls, warn.mock.calls, error.mock.calls, { ...localStorage }, { ...sessionStorage }]);
  expect(elsewhere).not.toContain(password);
  for (const spy of [log, warn, error]) spy.mockRestore();
});

it("has the reused-password marker right after a save", async () => {
  // Two logins made with one password while Vault is open are marked; changing one of them clears both.
  await start();
  const made = async (id: string, site: string) => {
    mock.create.mockImplementationOnce(async (item: { name: string }) => { const m = { id, kind: "login", name: item.name, site, username: "ava", hasTotp: false, updatedAt: Date.now() }; mock.items = [...mock.items, m]; return m; });
    await press("New item");
    for (const [label, value] of [["Name", `Shop ${id}`], ["Site", `https://${site}`], ["Password", "same-secret"]] as const) {
      const input = must([...host.querySelectorAll("label.field")].find(l => l.textContent?.startsWith(label))?.querySelector("input"), label);
      await act(async () => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
    }
    await press("Save item");
  };
  await made("m1", "one.example"); await made("m2", "two.example");
  expect(text().split("Reused password")).toHaveLength(3);
  await open("Shop m1"); await press("Change password"); await press("It is already open"); await press("Copy new password"); await press("Save new password"); await press("Done");
  expect(text()).not.toContain("Reused password");
});

it("sorts from the More menu, and shows the logins not changed in a year when there are some", async () => {
  await start();
  const names = () => [...host.querySelectorAll(".item strong")].map(e => e.textContent);
  expect(names()[0]).toBe("Pear Mail");
  await press("More"); await press("Sort: recently changed");
  expect(names().at(-1)).toBe("Pear Mail");
  await press("More"); await press("Sort: oldest first");
  expect(names()[0]).toBe("Pear Mail");
  await act(async () => must([...host.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.includes("Old passwords"))).click()); await flush();
  expect(names()).toEqual(["Pear Mail"]);
  act(() => render(null, host));
  mock.items = mock.items.slice(1);
  await start();
  expect(text()).not.toContain("Old passwords");
});

it("keeps the order that was chosen for the next time", async () => {
  await start();
  const first = () => host.querySelector(".item strong")?.textContent;
  await press("More"); await press("Sort: recently changed");
  expect(first()).not.toBe("Pear Mail");
  act(() => render(null, host));
  await start();
  expect(first()).not.toBe("Pear Mail");
  await press("More"); await press("Sort: name");
  act(() => render(null, host));
  await start();
  expect(first()).toBe("Pear Mail");
});

it("opens Mini's own Vault page to edit an item", async () => {
  await start(); await open("Door code");
  expect(find("Change password")).toBeUndefined();
  await press("Read in Settings");
  expect(mock.openView).toHaveBeenCalledWith({ app: "core", view: "settings", params: { section: "vault" } });
});

/** As browsers do: a control that is turned off loses the keyboard (happy-dom keeps it there). */
const offLosesFocus = () => {
  const watch = new MutationObserver(() => {
    const at = document.activeElement as HTMLButtonElement;
    if (!at.disabled) return;
    Object.defineProperty(at, "disabled", { value: false, configurable: true });
    at.blur();
    Reflect.deleteProperty(at, "disabled");
  });
  watch.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["disabled"] });
  return () => watch.disconnect();
};

it("keeps the keyboard on Save when Mini says no, and goes on to Done once an earlier copy is deleted", async () => {
  mock.items = [...mock.items, { id: "old", kind: "note", name: KEPT, hasTotp: false, updatedAt: Date.now() - 1000 }];
  await copied();
  const stop = offLosesFocus();
  try {
    let answer = () => {};
    mock.cap.mockImplementationOnce(() => new Promise((_, no) => { answer = () => no(denied()); }));
    await press("Save new password");
    await vi.waitFor(() => expect(document.activeElement).toBe(document.body));
    await act(async () => { answer(); }); await flush();
    expect(document.activeElement).toBe(find("Save new password"));
    await press("Save new password");
    await press("Delete the earlier one");
    await flush();
    expect(find("Delete the earlier one")).toBeUndefined();
    expect(document.activeElement).toBe(find("Done"));
  } finally { stop(); }
});
