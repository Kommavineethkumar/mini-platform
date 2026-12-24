// @vitest-environment happy-dom
// A new person's vault: Mini's own items apart from theirs, the two first steps, and the import opened from elsewhere
// (a password file brought into Mini, or a link that asks for the import).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { isMinis, minisWords, splitMinis } from "../src/minis";

type Meta = { id: string; kind: string; name: string; site?: string; username?: string; hasTotp: boolean };
const LOGIN: Meta = { id: "p1", kind: "login", name: "Mini personal portal", site: "http://127.0.0.1:7421", username: "owner@personal.mini", hasTotp: false };
const TOKEN: Meta = { id: "p2", kind: "portal_token", name: "Mini personal portal", site: "http://127.0.0.1:7421", hasTotp: false };
const mock = vi.hoisted(() => ({
  items: [] as unknown[], locked: false, params: undefined as unknown,
  create: vi.fn(async (_: unknown) => ({ id: "new" })), on: {} as Record<string, (v?: unknown) => void>, handle: {} as Record<string, (v?: unknown) => unknown>,
}));
vi.mock("@mini/sdk", () => ({ mini: {
  ready: () => Promise.resolve(),
  get view() { return { params: mock.params }; },
  on: (name: string, cb: (v?: unknown) => void) => { mock.on[name] = cb; return () => {}; },
  handle: (name: string, cb: (v?: unknown) => unknown) => { mock.handle[name] = cb; return () => {}; },
  ui: { setTitle: () => {} },
  vault: { listStatus: async () => ({ locked: mock.locked, items: mock.items }), create: (i: unknown) => mock.create(i) },
} }));
import { App } from "../src/main";

const host = document.createElement("div");
document.body.append(host);
const flush = async () => { for (let k = 0; k < 3; k++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const text = () => host.textContent ?? "";
const button = (name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
const bring = async (body: string, id = "1") => { let out: unknown; await act(async () => { out = mock.handle["file.bring"]?.({ id, file: new File([body], "Chrome Passwords.csv") }); }); await flush(); return out; };
const CSV = "name,url,username,password\nMail,https://mail.example,rosa,INVENTED-1\n";
const start = async () => { await act(async () => render(<App />, host)); await flush(); };

beforeEach(() => { localStorage.clear(); mock.items = [LOGIN, TOKEN]; mock.locked = false; mock.params = undefined; mock.create.mockClear(); });
afterEach(() => { act(() => render(null, host)); });

it("tells Mini's own items from the person's, and says what each is for", () => {
  const mine: Meta = { id: "a", kind: "login", name: "Router", site: "http://127.0.0.1", username: "rosa", hasTotp: false };
  expect(splitMinis([LOGIN, mine, TOKEN])).toEqual({ own: [mine], minis: [LOGIN, TOKEN] });
  expect(isMinis({ kind: "note", username: undefined })).toBe(false);
  expect(minisWords(LOGIN).title).not.toBe(minisWords(TOKEN).title);
  expect(minisWords({ ...TOKEN, name: "Harbour Studio" })).toEqual({ title: "Harbour Studio", sub: "Keeps you signed in to your organisation" });
});

it("a vault with only Mini's items offers the first steps, and keeps Mini's folded and out of the list", async () => {
  await start();
  expect(button("Bring in passwords from a browser")).toBeDefined();
  expect(button("New item")).toBeDefined();
  expect(host.querySelector(".item-list")).toBeNull();
  expect(host.querySelector('input[type="search"]')).toBeNull();
  const fold = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Kept by Mini for itself"));
  expect(fold?.getAttribute("aria-expanded")).toBe("false");
  expect(text()).toContain("2 sign-ins Mini uses on this computer");
});

it("reads a file brought in, once, and saves nothing before Import is pressed", async () => {
  await start();
  expect(await bring(CSV)).toEqual({ taken: true });
  expect(await bring(CSV)).toEqual({ taken: true });
  expect(text()).toContain("1 login to add, from Chrome");
  expect(text()).not.toContain("INVENTED");
  expect(mock.create).not.toHaveBeenCalled();
  await act(async () => button("Import 1 login")?.click());
  await flush();
  expect(mock.create).toHaveBeenCalledOnce();
});

it("holds a file while the vault is locked, and reads it once it opens", async () => {
  mock.locked = true;
  await start();
  await bring(CSV);
  expect(text()).toContain("Vault reads Chrome Passwords.csv as soon as it can open your vault.");
  mock.locked = false;
  await act(async () => button("Refresh")?.click());
  await flush();
  expect(text()).toContain("1 login to add");
});

it("does not drop a half-written item for a file or a link", async () => {
  await start();
  await act(async () => button("New item")?.click());
  const name = host.querySelector<HTMLInputElement>(".create-card form input");
  if (!name) throw new Error("no form");
  await act(async () => { name.value = "Work"; name.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(await bring(CSV)).toEqual({ taken: false, why: "Save or close the new item you are writing in Vault first." });
  await act(async () => mock.on.params?.({ startWith: "import" }));
  expect(host.querySelector(".transfer-card")).toBeNull();
  expect(host.querySelector<HTMLInputElement>(".create-card form input")?.value).toBe("Work");
});

it("opens the import when it is started with it, on opening and later, and once", async () => {
  mock.params = { startWith: "import" };
  await start();
  expect(host.querySelectorAll(".transfer-card")).toHaveLength(1);
  await bring(CSV);
  await act(async () => mock.on.params?.({ startWith: "import" }));
  await flush();
  expect(text()).toContain("1 login to add"); // the review stays
});
