// @vitest-environment happy-dom
// "Change password" from start to finish, and what must not happen on the way: a save that could reach another login, a new
// password that outlives the card, or one that shows up in a message, a title, another view's params or storage.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/main";

type Meta = { id: string; kind: string; name: string; site?: string; username?: string; hasTotp: boolean; updatedAt?: number };
const mock = vi.hoisted(() => ({
  items: [] as Meta[], locked: false, slot: "sidebar-panel", params: undefined as unknown,
  cap: vi.fn(), send: vi.fn(), openView: vi.fn(), setTitle: vi.fn(), create: vi.fn(), status: vi.fn(),
  handlers: {} as Record<string, (value?: unknown) => void>,
}));
vi.mock("@mini/sdk", () => ({ mini: {
  ready: () => Promise.resolve(),
  on: (name: string, cb: (value?: unknown) => void) => { mock.handlers[name] = cb; return () => {}; },
  get view() { return { id: "main", slot: mock.slot, params: mock.params }; },
  ui: { setTitle: (...a: unknown[]) => mock.setTitle(...a), openView: (...a: unknown[]) => mock.openView(...a) },
  intents: { send: (...a: unknown[]) => mock.send(...a) },
  cap: (...a: unknown[]) => mock.cap(...a),
  vault: {
    listStatus: async () => ({ locked: mock.locked, items: mock.locked ? [] : mock.items }),
    status: () => mock.status(),
    create: (...a: unknown[]) => mock.create(...a),
    delete: async () => ({}), totpCode: async () => ({}),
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

beforeEach(() => {
  localStorage.clear();
  clip = "";
  vi.stubGlobal("navigator", { clipboard: { writeText: async (t: string) => { clip = t; } } });
  Object.assign(mock, { locked: false, slot: "sidebar-panel", params: undefined, handlers: {} });
  mock.items = [
    { id: "v1", kind: "login", name: "Pear Mail", site: "https://pear.example/login", username: "ava", hasTotp: false, updatedAt: Date.now() - 430 * 86_400_000 },
    { id: "v2", kind: "login", name: "Garden", site: "garden.example", username: "ava", hasTotp: false, updatedAt: Date.now() },
    { id: "v3", kind: "login", name: "Garden shared", site: "https://garden.example/login", username: "ava", hasTotp: false, updatedAt: Date.now() },
    { id: "v4", kind: "note", name: "Door code", hasTotp: false, updatedAt: Date.now() },
  ];
  for (const f of [mock.cap, mock.send, mock.openView, mock.setTitle, mock.create, mock.status]) f.mockReset();
  mock.send.mockResolvedValue({ ok: true });
  mock.status.mockImplementation(async () => ({ locked: mock.locked, count: 0 }));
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
  await press("Open Settings, Vault");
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

it("asks before a copied password is dropped, whichever way the card is left", async () => {
  await copied();
  for (const leave of [() => press("Cancel"), () => press("Close item details"), () => open("Garden"), () => act(async () => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); })]) {
    await leave(); await flush();
    expect(text()).toContain("Close without saving? Vault keeps the old password and drops the new one. If pear.example already accepted the new one, save it first.");
    expect(document.activeElement?.textContent).toBe("Keep it open");
    await press("Keep it open");
    expect(find("Save new password")).toBeDefined();
  }
  await press("Cancel"); await press("Close without saving");
  expect(card()).toBeNull();
  expect(mock.cap).not.toHaveBeenCalled();
});

it("closes at once while nothing was copied", async () => {
  await start(); await open("Pear Mail"); await press("Change password"); await press("It is already open"); await press("Cancel");
  expect(card()).toBeNull();
  expect(text()).not.toContain("was not saved");
});

it("drops the new password when Vault is hidden, clears it from the clipboard, and says so on return", async () => {
  const password = await copied();
  await visible(false);
  expect(clip).toBe("");
  expect(host.innerHTML).not.toContain(password);
  await visible(true);
  expect(card()).toBeNull();
  expect(text()).toContain("The new password for Pear Mail was not saved: Vault was hidden or locked, so it dropped it. If the site already accepted it, set another one there with “Forgot password”.");
  expect(mock.cap).not.toHaveBeenCalled();
});

it("says how a save ended when Vault was hidden while Mini waited for the answer", async () => {
  await copied();
  let allow: (v: unknown) => void = () => {};
  mock.cap.mockImplementationOnce(() => new Promise(done => { allow = done; }));
  await press("Save new password");
  await visible(false);
  await act(async () => allow({ status: "updated", item: { id: "v1" } })); await flush();
  await visible(true);
  expect(text()).toContain("The new password for Pear Mail is saved.");
  expect(text()).not.toContain("was not saved");
});

it("drops the new password soon after the vault locks", async () => {
  const password = await copied();
  await press("Make another"); await press("Keep the last one"); // the copied one stays while another is considered
  act(() => render(null, host));
  vi.useFakeTimers();
  await copied();
  mock.locked = true;
  await act(async () => { await vi.advanceTimersByTimeAsync(5_100); }); await flush();
  expect(card()).toBeNull();
  expect(text()).toContain("Vault locked");
  expect(clip).toBe("");
  expect(host.innerHTML).not.toContain(password);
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
  await act(async () => must([...host.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.includes("Not changed in a year"))).click()); await flush();
  expect(names()).toEqual(["Pear Mail"]);
  act(() => render(null, host));
  mock.items = mock.items.slice(1);
  await start();
  expect(text()).not.toContain("Not changed in a year");
});

it("opens Mini's own Vault page to edit an item", async () => {
  await start(); await open("Door code");
  expect(find("Change password")).toBeUndefined();
  await press("Edit in Settings");
  expect(mock.openView).toHaveBeenCalledWith({ app: "core", view: "settings", params: { section: "vault" } });
});
