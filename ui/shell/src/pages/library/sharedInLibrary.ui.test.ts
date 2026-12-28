// @vitest-environment happy-dom
// Getting an app someone shared: it stands on top of the Library with who shares it, `library {add}` (the inbox's row) opens its Add
// window, one press adds it for the person alone, and the end offers Open.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { LibraryPage } from ".";
import { api } from "../../api/client";
import { contexts } from "../../state/store";
import type { RichEntry } from "./logic";

const ID = "com.asha.lunch";
const entry = (o: Partial<RichEntry> = {}): RichEntry => ({ packageId: ID, version: "1.0.2", name: "Team lunch", publisher: "Asha", description: "Who eats what", category: "productivity", scopeKind: "workspace", scopeId: "ws_1", availability: "available", installed: false, updateAvailable: false, source: "portal:acc", capabilities: [], ...o } as RichEntry);
const mini = entry({ packageId: "dev.test.notes", name: "Notes", publisher: "Mini", source: "local", scopeKind: "public" as never });
const tree = (role = "member") => ({ local: [], accounts: [{ id: "acc", portalUrl: "http://127.0.0.1:9", status: "online", user: { id: "me", name: "Ravi", email: "" }, orgs: [{ id: "org_1", name: "Acme", role: "member", workspaces: [{ id: "acc/ws_1", name: "Sales", role, projects: [] }] }] }], active: { account: "acc", org: "org_1", workspace: "acc/ws_1" } }) as never;
let root: HTMLElement;
const toast = vi.fn(), install = vi.fn();
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  root = document.createElement("div"); document.body.appendChild(root);
  contexts.value = tree();
  vi.spyOn(api, "contexts").mockImplementation(async () => contexts.peek() as never);
  install.mockResolvedValue({ status: "installed", app: { id: ID, version: "1.0.2", manifest: { id: ID, name: "Team lunch", views: [], capabilities: [] }, scope: { kind: "user" } } });
  vi.spyOn(api, "install").mockImplementation(install as never);
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; contexts.value = null; vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); });
const show = async (params: Record<string, unknown>) => { await act(async () => render(h(LibraryPage, { params, navigate: vi.fn(), openApp: vi.fn(), toast }), root)); await settle(); };
const sheet = () => document.querySelector<HTMLElement>('[role="dialog"]')?.textContent ?? "";
const press = async (label: string) => { const b = [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent)?.trim() === label); if (!b) throw new Error(`no ${label}`); act(() => b.click()); await settle(); };
const list = (...entries: RichEntry[]) => vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries, uncheckedUpdates: [] } as never);

it("stands on top with who shares it, and no address of a server", async () => {
  list(mini, entry());
  await show({ tab: "apps" });
  const top = root.querySelector(".lib-shared");
  expect(top?.querySelector("h3")?.textContent).toBe("Shared with you");
  expect(top?.textContent).toContain("Shared by Asha");
  expect(top?.textContent).not.toContain("127.0.0.1");
  expect(top?.textContent).not.toContain("Notes");
  expect(root.textContent?.match(/Team lunch/g)).toHaveLength(1);
});

it("from the inbox, one press adds it for the person alone, and the end offers a way on", async () => {
  list(mini, entry());
  await show({ tab: "apps", add: ID });
  await vi.waitFor(() => expect(sheet()).toContain("Install Team lunch?"));
  expect(sheet()).toContain("Shared by Asha");
  expect(install).not.toHaveBeenCalled();
  await press("Install");
  expect(install).toHaveBeenCalledExactlyOnceWith({ kind: "catalog", packageId: ID, from: "acc", version: "1.0.2" }, { kind: "user" }, false);
  expect(sheet()).toContain("Team lunch is ready");
});

it("an app that asks for something goes straight to the review of it", async () => {
  list(entry({ capabilities: [{ id: "net.fetch", reason: "Get the menu", hosts: ["menu.example"] }] as never }));
  install.mockResolvedValue({ status: "review", review: { reviewId: "r1", app: { id: ID, name: "Team lunch", version: "1.0.2", publisher: "Asha" }, scope: { kind: "user" }, capabilities: [{ id: "net.fetch", reason: "Get the menu", hosts: ["menu.example"] }] } });
  await show({ tab: "apps", add: ID });
  await vi.waitFor(() => expect(sheet()).toContain("Get the menu"));
  expect(sheet()).not.toContain("Who is this for?");
});

it("an app shared a moment ago is looked for once more; one that is gone is said to be gone", async () => {
  const read = list(mini);
  read.mockResolvedValueOnce({ entries: [mini], uncheckedUpdates: [] } as never).mockResolvedValue({ entries: [mini, entry()], uncheckedUpdates: [] } as never);
  await show({ tab: "apps", add: ID });
  await vi.waitFor(() => expect(sheet()).toContain("Install Team lunch?"));
  act(() => render(null, root));
  list(mini);
  await show({ tab: "apps", add: ID });
  await vi.waitFor(() => expect(toast).toHaveBeenCalledWith("That app is not shared with you here any more."));
});

it("someone who may add apps for the whole workspace still chooses who it is for", async () => {
  contexts.value = tree("admin");
  list(entry());
  await show({ tab: "apps" });
  await press("Install Team lunch");
  expect(sheet()).toContain("Who is this for?");
});

it("what the reader shares themselves is said to be theirs, and is not offered to them on the computer that has it", async () => {
  list(mini, entry({ publisher: "Ravi", installed: true, installedVersion: "1.0.2" }));
  await show({ tab: "apps" });
  expect(root.querySelector("#lib-mine-h")).toBeNull();
  expect(root.querySelector("#lib-shared-h")).toBeNull();
  expect(root.textContent).toContain("Shared by you");
});

it("on another computer, an app kept for oneself alone stands on top too", async () => {
  list(mini, entry({ publisher: "Ravi", scopeKind: "user" as never, scopeId: "me" }));
  await show({ tab: "apps" });
  const top = root.querySelector(".lib-shared");
  expect(top?.querySelector("h3")?.textContent).toBe("Yours, from another computer");
  expect(top?.textContent).toContain("Team lunch");
  expect(root.textContent?.match(/Team lunch/g)).toHaveLength(1);
});

it("on another computer, what the reader shares stands on top as theirs, before what others share", async () => {
  list(mini, entry({ packageId: "com.asha.trips", name: "Trips" }), entry({ publisher: "Ravi" }));
  await show({ tab: "apps" });
  const [mine, others] = [...root.querySelectorAll(".lib-shared")];
  expect(mine?.querySelector("h3")?.textContent).toBe("Yours, from another computer");
  expect(mine?.textContent).toContain("Team lunch");
  expect(mine?.textContent).toContain("Shared by you");
  expect(others?.querySelector("h3")?.textContent).toBe("Shared with you");
  expect(others?.textContent).not.toContain("Team lunch");
  expect(root.textContent?.match(/Team lunch/g)).toHaveLength(1);
});
