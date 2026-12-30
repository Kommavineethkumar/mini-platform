// @vitest-environment happy-dom
// Knowledge (PTL-10): Refresh says how many entries of the folder on screen changed, a failed refresh says nothing about
// changes, and the page says where read access comes from.
import { Fragment, h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({ trees: [] as unknown[], fail: false, account: "acme", treeReads: 0, readEntry: vi.fn(), useEntryCache: false, useSearchCache: false, request: vi.fn(), search: vi.fn(), role: "member", disconnect: vi.fn(), sync: vi.fn() }));
vi.mock("./session", () => ({
  useSession: () => ({ account: fx.account, org: { id: "org-1", name: "Halcyon Works" }, role: fx.role, isOperator: false }),
}));
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()),
  mini: { portal: { request: fx.request }, on: () => () => {}, activeInterval: () => () => {}, onActive: () => () => {} },
}));
vi.mock("./portal", async (orig) => {
  const actual = await orig<typeof import("./portal")>();
  return {
  ...actual,
  knowledgeRepo: async () => normStatus({ available: true, connected: true, repo: { url: "https://example.invalid/fixture" } }),
  syncKnowledge: (...args: unknown[]) => fx.sync(...args),
  disconnectKnowledge: (...args: unknown[]) => fx.disconnect(...args),
  knowledgeSearch: (org: string, term: string) => fx.useSearchCache ? actual.knowledgeSearch(org, term) : fx.search(org, term),
  checkKnowledgeSearch: (account: string, org: string, term: string) => fx.useSearchCache ? actual.checkKnowledgeSearch(account, org, term) : fx.search(org, term),
  knowledgeEntry: (org: string, path: string) => fx.useEntryCache ? actual.knowledgeEntry(org, path) : fx.readEntry(org, path),
  knowledgeTree: async () => {
    fx.treeReads++;
    if (fx.fail) throw { code: "unreachable", message: "Mini cannot reach the portal right now." };
    return fx.trees.length > 1 ? fx.trees.shift() : fx.trees[0];
  },
}; });
import { Knowledge } from "./sections/Knowledge";
import { ConfirmHost, ToastHost } from "./kitx";
import { normEntry, normHits, normStatus, normTree } from "./knowledge";
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

const entry = (path: string, updatedAt: number) => ({ path, title: path, kind: "note", share: "portal", state: "reviewed", author: "", updatedAt });
const tree = (entries: unknown[]) => normTree({ connected: true, path: "", folders: [], entries, stamp: { commit: "abc", syncedAt: Date.now() - 60_000 } });

const root = document.createElement("div");
beforeEach(() => { fx.fail = false; fx.account = "acme"; fx.treeReads = 0; fx.readEntry.mockReset(); fx.search.mockReset(); fx.role = "member"; fx.disconnect.mockReset(); fx.sync.mockReset(); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const refresh = () => {
  const b = [...root.querySelectorAll("button")].find((x) => x.textContent?.includes("Refresh"));
  if (!b) throw new Error("Missing Refresh");
  return b;
};

it("says how many entries changed after Refresh, and where read access comes from", async () => {
  fx.trees = [tree([entry("org/a.md", 1), entry("org/b.md", 1)]), tree([entry("org/a.md", 2), entry("org/c.md", 1)])];
  await act(async () => { render(h(Fragment, null, h(Knowledge, null), h(ToastHost, null)), root); });
  await settle();
  expect(root.textContent).toContain("ACCESS files");
  expect(root.textContent).toContain("Last refresh from the repository");
  expect(root.textContent).not.toContain("Refreshed just now");
  await act(async () => { refresh().click(); });
  await settle();
  expect(root.textContent).toContain("Refreshed just now: 3 entries changed in this folder.");
  // The line is read out as well: the keyboard stays on Refresh, above it.
  expect(root.querySelector('[aria-live="polite"] .sr-only')?.textContent).toContain("3 entries changed");
});

it("lets a disconnected Knowledge member check for a repository a teammate connects", async () => {
  const disconnected = normTree({ connected: false, path: "", folders: [], entries: [] });
  let ready!: (result: ReturnType<typeof tree>) => void;
  const response = new Promise<ReturnType<typeof tree>>(resolve => { ready = resolve; });
  fx.trees = [disconnected, response];
  await act(() => render(h(Knowledge, null), root));
  await settle();
  const search = () => root.querySelector('input[placeholder="Search knowledge"]');
  const check = () => [...root.querySelectorAll("button")].find(b => b.textContent === "Check for Knowledge");
  expect(root.textContent).toContain("has not connected a knowledge repository yet");
  expect(search()).toBeNull();
  expect(check(), "A disconnected member needs an explicit Knowledge check").toBeDefined();
  expect(fx.treeReads).toBe(1);

  const action = must(check(), "Knowledge check");
  await act(() => { action.click(); action.click(); });
  expect(fx.treeReads).toBe(2);
  expect(root.querySelector('[role="status"][aria-label="Loading"]')).not.toBeNull();
  expect(root.textContent).not.toContain("has not connected a knowledge repository yet");
  expect(search()).toBeNull();

  await act(() => ready(tree([entry("org/team-checklist.md", 1)])));
  await settle();
  expect(root.textContent).toContain("org/team-checklist.md");
  expect(root.textContent).not.toContain("Refreshed just now");
  expect(search()).not.toBeNull();
  expect(check()).toBeUndefined();
  expect(refresh()).toBeDefined();
  expect(fx.sync).not.toHaveBeenCalled();
  expect(fx.disconnect).not.toHaveBeenCalled();
  expect(fx.request).not.toHaveBeenCalled();
});

it("says nothing about changes when the refresh fails", async () => {
  fx.trees = [tree([entry("org/a.md", 1)])];
  await act(async () => { render(h(Knowledge, null), root); });
  await settle();
  fx.fail = true;
  await act(async () => { refresh().click(); });
  await settle();
  expect(root.textContent).not.toContain("Refreshed just now");
});

it("retires the old Knowledge entry on switching accounts in the same organisation", async () => {
  const oldPath = "org/old-account-note.md";
  const newPath = "org/current-account-note.md";
  const oldCopy = (text: string) => ({
    entry: normEntry({ entry: { ...entry(oldPath, 1), text } }),
    stamp: { commit: "synthetic", syncedAt: Date.now() },
  });
  let finish!: (v: ReturnType<typeof oldCopy>) => void;
  fx.trees = [tree([entry(oldPath, 1)])];
  fx.readEntry.mockResolvedValueOnce(oldCopy("Old account reviewed body."))
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(() => render(h(Knowledge, null), root));
  await settle();
  const note = [...root.querySelectorAll("button")].find(b => b.textContent?.includes(oldPath));
  if (!note) throw new Error("Missing old account note fixture");
  await act(() => note.click());
  await settle();
  expect(root.textContent).toContain("Old account reviewed body.");
  await act(() => refresh().click());
  await settle();
  expect(fx.readEntry).toHaveBeenCalledTimes(2);
  fx.trees = [tree([entry(newPath, 1)])];
  fx.account = "replacement";
  await act(() => {
    render(h(Knowledge, null), root);
    expect(root.textContent).not.toContain("Old account reviewed body.");
  });
  await act(() => finish(oldCopy("Late old account body.")));
  await settle();
  expect(root.textContent).not.toContain("Late old account body.");
  expect(root.textContent).toContain(newPath);
  expect(fx.readEntry.mock.calls).toEqual([["org-1", oldPath], ["org-1", oldPath]]);
}, 5000);

it("does not display a previously opened Knowledge body when access can no longer be confirmed", async () => {
  const path = "org/access-fixture.md";
  const reply = (text: string) => ({
    entry: normEntry({ entry: { ...entry(path, 1), text } }),
    stamp: { commit: "synthetic", syncedAt: Date.now() },
  });
  fx.trees = [tree([entry(path, 1)])];
  fx.readEntry.mockResolvedValueOnce(reply("Original fixture body."))
    .mockRejectedValueOnce({ code: "forbidden", message: "You can no longer read this Knowledge entry." })
    .mockRejectedValueOnce({ code: "unreachable", message: "This Knowledge read could not connect." })
    .mockResolvedValueOnce(reply("Fresh authorized fixture body."));
  await act(() => render(h(Knowledge, null), root));
  await settle();
  const note = [...root.querySelectorAll("button")].find(b => b.textContent?.includes(path));
  if (!note) throw new Error("Missing Knowledge note fixture");
  await act(() => note.click());
  await settle();
  expect(root.textContent).toContain("Original fixture body.");
  await act(() => refresh().click());
  await settle();
  expect(root.textContent).not.toContain("Original fixture body.");
  await act(() => refresh().click());
  await settle();
  expect(root.textContent).not.toContain("Original fixture body.");
  await act(() => refresh().click());
  await settle();
  expect(root.textContent).toContain("Fresh authorized fixture body.");
  expect(fx.readEntry).toHaveBeenCalledTimes(4);
});

it("does not show cached Knowledge search snippets after a refused read", async () => {
  fx.trees = [tree([])];
  fx.search.mockResolvedValueOnce(normHits({ query: "specific", results: [{ ...entry("org/result.md", 1), snippet: "Old snippet from the fixture." }] }))
    .mockRejectedValueOnce({ code: "forbidden", message: "Knowledge search is not available here." })
    .mockResolvedValueOnce(normHits({ query: "specific", results: [{ ...entry("org/new.md", 1), snippet: "Current snippet from the fixture." }] }));
  await act(() => render(h(Knowledge, null), root));
  const input = root.querySelector<HTMLInputElement>('input[placeholder="Search knowledge"]');
  if (!input) throw new Error("Missing Knowledge search");
  await act(() => { input.value = "specific"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await vi.waitFor(() => expect(root.textContent).toContain("Old snippet from the fixture."));
  await act(() => refresh().click());
  await settle();
  expect(root.textContent).not.toContain("Old snippet from the fixture.");
  expect(root.textContent).not.toContain("No results");
  await act(() => refresh().click());
  await settle();
  expect(root.textContent).toContain("Current snippet from the fixture.");
  expect(fx.search.mock.calls).toEqual(Array.from({ length: 3 }, () => ["org-1", "specific"]));
});

it("focuses the retained Knowledge query on a focused keyboard Back from an exact search result", async () => {
  const query = "setup", path = "research/setup.md", note = { ...entry(path, 1), title: "Setup checklist" };
  fx.trees = [tree([])];
  fx.search.mockResolvedValue(normHits({ query, results: [
    { ...note, path: "design/setup.md", snippet: "Design match" }, { ...note, snippet: "Research match" },
  ] }));
  fx.readEntry.mockResolvedValue({ entry: normEntry({ entry: { ...note, text: "Research body" } }), stamp: {} });
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  try {
    await act(() => render(h(Knowledge, null), root));
    const input = must(root.querySelector<HTMLInputElement>('input[aria-label="Search knowledge"]'));
    await act(() => { input.value = query; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await vi.waitFor(() => expect(root.textContent).toContain("Research match"));
    const result = must([...root.querySelectorAll("button")].find(b => b.textContent?.includes("Research match")));
    await act(() => result.click());
    await vi.waitFor(() => expect(root.textContent).toContain("Research body"));
    const back = must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Back"));
    back.focus();
    await act(() => { back.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })); });
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe(query);
    expect(fx.readEntry.mock.calls).toEqual([["org-1", path]]);
    expect(fx.disconnect).not.toHaveBeenCalled();
    expect(fx.sync).not.toHaveBeenCalled();
  } finally { focus.mockRestore(); }
});

it("keeps unavailable Knowledge folder rows hidden while a retry is pending", async () => {
  const oldPath = "org/old-folder-entry.md";
  const newPath = "org/current-folder-entry.md";
  fx.trees = [tree([entry(oldPath, 1)])];
  await act(() => render(h(Knowledge, null), root));
  await settle();
  expect(root.textContent).toContain(oldPath);
  fx.fail = true;
  await act(() => refresh().click());
  await settle();
  expect(root.textContent).not.toContain(oldPath);
  let finish!: (v: ReturnType<typeof tree>) => void;
  fx.fail = false;
  fx.trees = [new Promise(resolve => { finish = resolve; })];
  await act(() => refresh().click());
  expect(root.textContent).not.toContain(oldPath);
  expect(root.textContent).not.toContain("This folder is empty");
  expect(root.querySelector('[role="status"][aria-label="Loading"]')).not.toBeNull();
  await act(() => finish(tree([entry(newPath, 1)])));
  await settle();
  expect(root.textContent).toContain(newPath);
  expect(root.textContent).not.toContain(oldPath);
});

it("dismisses a Knowledge repository disconnect review when the account changes", async () => {
  fx.role = "owner";
  fx.trees = [tree([])];
  fx.disconnect.mockResolvedValue({});
  const page = () => h("div", null, h(Knowledge, null), h(ConfirmHost, null));
  const disconnectButton = () => {
    const b = [...document.querySelectorAll("button")].find(el => el.textContent?.trim() === "Disconnect");
    if (!b) throw new Error("Missing repository Disconnect");
    return b;
  };
  const dialog = () => document.querySelector('[role="dialog"], [role="alertdialog"]');
  try {
    await act(() => render(page(), root));
    await settle();
    await act(() => disconnectButton().click());
    expect(dialog()?.textContent).toContain("Disconnect the repository?");
    const old = [...(dialog()?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === "Disconnect");
    if (!old) throw new Error("Missing reviewed Disconnect");
    fx.account = "replacement";
    await act(() => render(page(), root));
    await settle();
    expect(dialog()).toBeNull();
    await act(() => old.click());
    expect(fx.disconnect).not.toHaveBeenCalled();
    await act(() => disconnectButton().click());
    const fresh = [...(dialog()?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === "Disconnect");
    if (!fresh) throw new Error("Missing fresh Disconnect");
    await act(() => fresh.click());
    await settle();
    expect(fx.disconnect.mock.calls).toEqual([["org-1"]]);
  } finally {
    await act(() => [...(dialog()?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === "Cancel")?.click());
  }
});

// A row from Notes (`kept.items`, kept.ts) opens the Portal on `{ section: "knowledge", entry }`: the entry opens on arrival,
// and a path that is not a safe entry path is not read.
it("opens the entry the nav names, and reads nothing for an unsafe one", async () => {
  fx.trees = [tree([entry("org/a.md", 1)])];
  fx.readEntry.mockResolvedValue({ entry: normEntry({ entry: { ...entry("org/a.md", 1), text: "The body of a." } }), stamp: { commit: "c", syncedAt: Date.now() } });
  const nav = (e: string) => ({ section: "knowledge", params: { entry: e } });
  const session = await import("./session");
  const use = vi.spyOn(session, "useSession");
  use.mockReturnValue({ account: fx.account, org: { id: "org-1", name: "Halcyon Works" }, role: fx.role, isOperator: false, nav: nav("org/a.md") } as never);
  await act(async () => { render(h(Knowledge, null), root); });
  await settle();
  expect(fx.readEntry).toHaveBeenCalledWith("org-1", "org/a.md");
  expect(root.textContent).toContain("The body of a.");
  render(null, root);
  fx.readEntry.mockClear();
  use.mockReturnValue({ account: fx.account, org: { id: "org-1", name: "Halcyon Works" }, role: fx.role, isOperator: false, nav: nav("../secret.md") } as never);
  await act(async () => { render(h(Knowledge, null), root); });
  await settle();
  expect(fx.readEntry).not.toHaveBeenCalled();
  use.mockRestore();
});

it("does not show the contents of a different Knowledge entry", async () => {
  const path = "org/exact-approved.md";
  fx.trees = [tree([entry(path, 1)])];
  const reply = (file: string, text: string) => ({
    entry: normEntry({ entry: { ...entry(file, 1), text } }),
    stamp: { commit: "synthetic", syncedAt: Date.now() },
  });
  fx.readEntry.mockResolvedValueOnce(reply("org/other.md", "Body of an unrelated note."))
    .mockResolvedValueOnce(reply(path, "Body of the exact note."));
  await act(() => render(h(Knowledge, null), root));
  await settle();
  const row = [...root.querySelectorAll("button")].find(b => b.textContent?.includes(path));
  if (!row) throw new Error("Missing selected Knowledge entry");
  await act(() => row.click());
  await vi.waitFor(() => expect(root.textContent).toContain("Portal did not return the selected Knowledge entry."));
  expect(root.textContent).not.toContain("Body of an unrelated note.");

  const retry = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Try again");
  if (!retry) throw new Error("Missing read-only retry button");
  await act(() => retry.click());
  await vi.waitFor(() => expect(root.textContent).toContain("Body of the exact note."));
  expect(fx.readEntry.mock.calls).toEqual([["org-1", path], ["org-1", path]]);
});

it("reopens the current Knowledge note instead of reusing a recently cached body", async () => {
  const api = await import("./portal");
  api.setAccount("note-refresh-fixture");
  fx.useEntryCache = true;
  const path = "org/refresh-note.md";
  const saved = (text: string, updatedAt: number) => ({ entry: { ...entry(path, updatedAt), text }, stamp: { commit: text, syncedAt: Date.now() } });
  fx.trees = [tree([entry(path, 1)])];
  fx.request.mockResolvedValueOnce(saved("Earlier shared note", 1)).mockResolvedValueOnce(saved("Updated shared note", 2));
  try {
    await act(() => render(h(Knowledge, null), root));
    await settle();
    const note = [...root.querySelectorAll("button")].find(b => b.textContent?.includes(path));
    if (!note) throw new Error("Missing Knowledge note fixture");
    await act(() => note.click());
    await vi.waitFor(() => expect(root.textContent).toContain("Earlier shared note"));
    const back = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Back");
    if (!back) throw new Error("Missing Knowledge back button");
    await act(() => back.click());
    const reopen = [...root.querySelectorAll("button")].find(b => b.textContent?.includes(path));
    if (!reopen) throw new Error("Missing visible Knowledge note");
    await act(() => reopen.click());
    await vi.waitFor(() => expect(root.textContent).toContain("Updated shared note"));
    expect(root.textContent).not.toContain("Earlier shared note");
    expect(fx.request.mock.calls).toEqual([
      ["note-refresh-fixture", "GET", "/orgs/org-1/knowledge/entries/org/refresh-note.md", undefined],
      ["note-refresh-fixture", "GET", "/orgs/org-1/knowledge/entries/org/refresh-note.md", undefined],
    ]);
  } finally {
    fx.useEntryCache = false;
    fx.request.mockReset();
    api.clearPortalGetCache("note-refresh-fixture");
    api.setAccount("");
  }
});

it("refreshes current Knowledge search without joining the earlier pending read", async () => {
  const api = await import("./portal");
  fx.account = "search-refresh-fixture";
  api.setAccount(fx.account);
  fx.useSearchCache = true;
  fx.trees = [tree([entry("org/folder-note.md", 1)])];
  const searchPath = "/orgs/org-1/knowledge/search?q=launch";
  const hits = (snippet: string) => ({ query: "launch", results: [{ ...entry("org/launch.md", 1), snippet }] });
  let finishOld!: (response: ReturnType<typeof hits>) => void;
  let finishNew!: (response: ReturnType<typeof hits>) => void;
  const old = new Promise<ReturnType<typeof hits>>(resolve => { finishOld = resolve; });
  const latest = new Promise<ReturnType<typeof hits>>(resolve => { finishNew = resolve; });
  fx.request.mockReturnValueOnce(old).mockReturnValueOnce(latest);
  try {
    await act(() => render(h(Knowledge, null), root));
    const search = must(root.querySelector<HTMLInputElement>('input[placeholder="Search knowledge"]'), "search box");
    await act(() => { search.value = "launch"; search.dispatchEvent(new Event("input", { bubbles: true })); });
    await vi.waitFor(() => expect(fx.request.mock.calls).toEqual([[fx.account, "GET", searchPath, undefined]]));
    await act(() => refresh().click());
    expect(fx.request.mock.calls).toEqual(Array.from({ length: 2 }, () =>
      [fx.account, "GET", searchPath, undefined]));
    expect(root.textContent).not.toContain("No results");
    await act(async () => { finishNew(hits("New launch note from teammate")); await latest; });
    await vi.waitFor(() => expect(root.textContent).toContain("New launch note from teammate"));
    await act(async () => { finishOld(hits("Earlier launch note")); await old; });
    expect(root.textContent).not.toContain("Earlier launch note");
    expect(root.textContent).toContain("New launch note from teammate");
  } finally {
    finishNew(hits("New launch note from teammate"));
    finishOld(hits("Earlier launch note"));
    await settle();
    fx.useSearchCache = false;
    fx.request.mockReset();
    api.clearPortalGetCache(fx.account);
    api.setAccount("");
  }
});

it("starts one Knowledge sync for a rapid double click and allows a later retry", async () => {
  fx.role = "admin";
  fx.trees = [tree([])];
  let finish!: () => void;
  fx.sync.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; })).mockResolvedValue(undefined);
  await act(() => render(h(Knowledge, null), root));
  const button = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Sync now");
  await vi.waitFor(() => expect(button()?.disabled).toBe(false));
  await act(() => { button()?.click(); button()?.click(); });
  expect(fx.sync.mock.calls).toEqual([["org-1"]]);
  await act(async () => finish());
  await vi.waitFor(() => expect(button()?.disabled).toBe(false));
  await act(() => button()?.click());
  expect(fx.sync.mock.calls).toEqual([["org-1"], ["org-1"]]);
});

it("keeps branch, sign-in and Disconnect reachable inside the repository's More options", async () => {
  fx.role = "admin";
  fx.trees = [tree([])];
  await act(() => render(h(Knowledge, null), root));
  const text = (sel: string) => [...root.querySelectorAll(sel)].map(el => el.textContent?.trim());
  await vi.waitFor(() => expect(text("button")).toContain("Sync now"));
  const fold = root.querySelector("#fold-knowledge-repo-options");
  if (!fold) throw new Error("Missing More options fold");
  expect(fold.textContent).toContain("More options");
  expect(text("label")).toEqual(expect.arrayContaining(["Repository", "Branch", "User name"]));
  expect(fold.contains([...root.querySelectorAll("label")].find(l => l.textContent === "Branch") ?? null)).toBe(true);
  expect(fold.contains([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Disconnect") ?? null)).toBe(true);
  expect(fold.contains([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Sync now") ?? null)).toBe(false);
});

it("hides previous Knowledge hits as soon as the query changes, before the next debounced read", async () => {
  fx.trees = [tree([entry("org/folder-note.md", 1)])];
  let finish!: (reply: ReturnType<typeof normHits>) => void;
  const held = new Promise<ReturnType<typeof normHits>>(resolve => { finish = resolve; });
  const hits = (query: string) => normHits({ query, results: [{ ...entry(`org/${query}.md`, 1), snippet: `${query} fixture snippet` }] });
  fx.search.mockResolvedValueOnce(hits("alpha")).mockReturnValueOnce(held);
  await act(() => render(h(Knowledge, null), root));
  const input = root.querySelector<HTMLInputElement>('input[placeholder="Search knowledge"]');
  if (!input) throw new Error("Missing Knowledge search");
  const type = async (value: string) => act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await type("alpha");
  await vi.waitFor(() => expect(root.textContent).toContain("alpha fixture snippet"));
  // How many were found is read out, in an element that stood there before the words.
  await vi.waitFor(() => expect([...root.querySelectorAll('[role="status"].sr-only')].map((x) => x.textContent)).toContain("1 result found"));
  try {
    await type("beta");
    expect(fx.search.mock.calls).toEqual([["org-1", "alpha"]]);
    expect(root.querySelector('ul[aria-label="Search results"]')).toBeNull();
    expect(root.textContent).not.toContain("alpha fixture snippet");
    expect(root.textContent).not.toContain("No results");
    expect(root.querySelector('[role="status"]')?.textContent).toContain("Preparing your search");
    await vi.waitFor(() => expect(fx.search.mock.calls).toEqual([["org-1", "alpha"], ["org-1", "beta"]]));
    expect(root.textContent).not.toContain("alpha fixture snippet");
    expect(root.textContent).not.toContain("No results");
    await act(async () => { finish(hits("beta")); await held; });
    await vi.waitFor(() => expect(root.textContent).toContain("beta fixture snippet"));
    await type("");
    expect(root.textContent).toContain("org/folder-note.md");
    expect(root.textContent).not.toContain("beta fixture snippet");
    expect(fx.search.mock.calls).toEqual([["org-1", "alpha"], ["org-1", "beta"]]);
    expect(fx.readEntry).not.toHaveBeenCalled();
  } finally { finish(hits("beta")); }
});

it.each(["nested","root"] as const)("opens only the current Knowledge entry's containing folder on request (%s)", async depth => {
  const file = depth === "nested" ? "team/release/acceptance.md" : "acceptance.md";
  const parent = "team/release";
  const stamp = { commit:"fixture", syncedAt:Date.now() };
  const api = await import("./portal");
  const readTree = vi.spyOn(api, "knowledgeTree").mockImplementation(async (_org, path) =>
    normTree({ connected:true, path, folders:[], entries:path === parent ? [entry(`${parent}/pilot-guide.md`,1)] : [], stamp }));
  const session = await import("./session");
  const use = vi.spyOn(session, "useSession").mockReturnValue({
    account:fx.account, org:{ id:"org-1", name:"Halcyon Works" }, role:fx.role, isOperator:false,
    nav:{ section:"knowledge", params:{ entry:file } },
  } as never);
  fx.readEntry.mockResolvedValue({ entry:normEntry({ entry:{ ...entry(file,1), text:"Exact shared acceptance note." } }), stamp });
  const button = (name: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name);
  try {
    await act(() => render(h(Knowledge, null), root));
    await vi.waitFor(() => expect(root.textContent).toContain("Exact shared acceptance note."));
    expect(readTree.mock.calls).toEqual([["org-1",""]]);
    expect(button("Back")).toBeDefined();
    const open = button("Open containing folder");
    if (depth === "root") {
      expect(open).toBeUndefined();
      return;
    }
    if (!open) throw new Error("Missing explicit containing-folder action");
    await act(() => open.click());
    await vi.waitFor(() => expect(root.textContent).toContain("pilot-guide.md"));
    expect(root.textContent).not.toContain("Exact shared acceptance note.");
    expect(readTree.mock.calls).toEqual([["org-1",""], ["org-1",parent]]);
    expect(fx.readEntry.mock.calls).toEqual([["org-1",file]]);
    expect(root.querySelector('[aria-label="Folder"] [aria-current="page"]')?.textContent).toBe("Release");
  } finally {
    await act(() => render(null, root));
    use.mockRestore();
    readTree.mockRestore();
  }
});

it("keeps the open entry on the page while teammates change other things, and checks it when the people change", async () => {
  const path = "org/long-read.md";
  fx.trees = [tree([entry(path, 1)])];
  fx.readEntry.mockResolvedValue({ entry: normEntry({ entry: { ...entry(path, 1), text: "A long read." } }), stamp: { commit: "synthetic", syncedAt: Date.now() } });
  await act(() => render(h(Knowledge, null), root));
  await settle();
  await act(() => must([...root.querySelectorAll("button")].find(b => b.textContent?.includes(path)), "entry").click());
  await settle();
  const changed = (scope: string) => act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: [scope] } })); });
  // The portal is slow to answer from now on.
  fx.readEntry.mockReturnValue(new Promise(() => {}));
  await changed("tasks");
  expect(root.textContent).toContain("A long read.");
  await changed("members");
  expect(root.textContent).not.toContain("A long read.");
});
