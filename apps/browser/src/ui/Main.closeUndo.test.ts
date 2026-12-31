// Close a tab with Undo in the Browser's own view (flow TAB-03): Cmd+W (and the tab strip's ×) closes the tab at once and a
// quiet toast says "Closed “…”." with Undo; Undo brings that very tab back in front with its id and opener. A private tab is
// never kept, so it gets no toast. A second Undo after the tab is back says so on the failure toast.
import { afterEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Main } from "./Main";
import { ready as init } from "../mini";
import { boot, dispatch, tabs } from "../state";
import { type quietToast, toasts } from "../live";
import { closedWords, closeTabWithUndo, CLOSE_UNDO_MS } from "../closeUndo";

const wait = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const key = (init: KeyboardEventInit) => act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", init)); await wait(); });
const toastButton = (root: Element, label: string) => [...root.querySelectorAll<HTMLButtonElement>(".quiet-toast button")].find((b) => b.textContent === label);

afterEach(() => { document.body.innerHTML = ""; toasts.value = []; });

it("says what it closed in a few words", () => {
  expect(closedWords({ title: "Ring buffers", url: "https://ring.example/" })).toBe("Closed “Ring buffers”.");
  expect(closedWords({ title: "x".repeat(80), url: "https://x.example/" })).toBe(`Closed “${"x".repeat(50)}”.`);
  expect(CLOSE_UNDO_MS).toBe(10_000);
});

it("Cmd+W closes the tab with a toast whose Undo brings that tab back in front, with its id, opener, and custom name", async () => {
  await init(); await boot({ wipePrivate: false });
  const root = document.createElement("div"); document.body.appendChild(root);
  try {
    await act(async () => { render(h(Main, {}), root); await wait(); });
    await act(async () => {
      await dispatch({ type: "open", id: "t_cu_parent", url: "https://parent.example/", now: Date.now() });
      await dispatch({ type: "open", id: "t_cu_doc", url: "https://doc.example/", title: "Design doc", parentId: "t_cu_parent", now: Date.now() });
      await dispatch({ type: "rename", id: "t_cu_doc", name: "Design notes to review" });
      await wait();
    });
    await key({ key: "w", ctrlKey: true });
    await act(async () => { await wait(150); });
    expect(tabs.value.tabs.some((t) => t.id === "t_cu_doc")).toBe(false);
    expect(root.querySelector(".quiet-toast")?.textContent).toContain("Closed “Design notes to review”.");
    const undo = toastButton(root, "Undo");
    expect(undo).toBeTruthy();

    await act(async () => { undo?.click(); await wait(150); });
    expect(tabs.value.activeId).toBe("t_cu_doc");
    expect(tabs.value.tabs.filter((t) => t.id === "t_cu_doc")).toHaveLength(1);
    expect(tabs.value.tabs.find((t) => t.id === "t_cu_doc")).toMatchObject({ url: "https://doc.example/", parentId: "t_cu_parent", title: "Design doc", name: "Design notes to review" });
    expect(toastButton(root, "Undo")).toBeUndefined(); // the toast went with the press
  } finally { render(null, root); root.remove(); }
});

it("a private tab closed with Cmd+W gets no Undo toast", async () => {
  await init(); await boot({ wipePrivate: false });
  const root = document.createElement("div"); document.body.appendChild(root);
  try {
    await act(async () => { render(h(Main, {}), root); await wait(); });
    await act(async () => { await dispatch({ type: "open", id: "t_cu_priv", url: "https://priv.example/", title: "Secret", private: true, now: Date.now() }); await wait(); });
    await key({ key: "w", ctrlKey: true });
    await act(async () => { await wait(150); });
    expect(tabs.value.tabs.some((t) => t.id === "t_cu_priv")).toBe(false);
    expect(root.textContent).not.toContain("Closed “Secret”");
  } finally { render(null, root); root.remove(); }
});

it.each([
  { label: "Ctrl+W", ctrlKey: true },
  { label: "Cmd+W", metaKey: true },
])("closes only one private tab per deliberate $label in the Browser document", async ({ ctrlKey, metaKey }) => {
  await init(); await boot({ wipePrivate: false });
  const before = tabs.peek();
  const sentinel = "t_close_sentinel", next = "t_close_next", first = "t_close_first";
  const now = Date.now(), url = "mini://newtab";
  await dispatch(
    { type: "replace", state: { tabs: [], groups: [], activeId: null, rev: before.rev } },
    { type: "open", id: sentinel, url, now },
    { type: "open", id: next, url, private: true, now },
    { type: "open", id: first, url, private: true, now },
  );
  const close = vi.spyOn(await import("../closeUndo"), "closeTabWithUndo");
  const root = document.body.appendChild(document.createElement("div"));
  const press = async (repeat = false) => {
    const e = new KeyboardEvent("keydown", { key: "w", ctrlKey, metaKey, repeat, cancelable: true });
    await act(() => { window.dispatchEvent(e); });
    expect(e.defaultPrevented).toBe(true);
  };
  const tabIds = () => tabs.peek().tabs.map(t => t.id);
  const replacedWith = (id: string) => act(async () => {
    await vi.waitFor(() => expect(tabs.peek().activeId).toBe(id));
  });
  try {
    await act(() => render(h(Main, {}), root));
    expect(tabs.peek().activeId).toBe(first);
    await press();
    await replacedWith(next);
    // The next tab is shown first; the close itself finishes right after.
    await act(async () => { await vi.waitFor(() => expect(tabIds()).not.toContain(first)); });

    await press(true); await press(true);
    expect(close).toHaveBeenCalledExactlyOnceWith(first);
    expect(tabIds()).toContain(next);
    expect(tabs.peek().activeId).toBe(next);

    await press();
    await replacedWith(sentinel);
    await act(async () => { await vi.waitFor(() => expect(tabIds()).not.toContain(next)); });
    expect(close.mock.calls).toEqual([[first], [next]]);
    expect(toastButton(root, "Undo")).toBeUndefined();
  } finally {
    act(() => render(null, root));
    root.remove();
    close.mockRestore();
    await dispatch({ type: "replace", state: before });
  }
});

it("Undo pressed after the tab came back another way says so on the failure toast", async () => {
  await init(); await boot({ wipePrivate: false });
  await dispatch({ type: "open", id: "t_cu_twice", url: "https://twice.example/", title: "Twice", now: Date.now() });
  const say = vi.fn();
  const fail = vi.fn();
  expect(await closeTabWithUndo("t_cu_twice", { toast: say, toastError: fail })).toBe(true);
  expect(say).toHaveBeenCalledWith("Closed “Twice”.", expect.objectContaining({ label: "Undo" }), CLOSE_UNDO_MS);
  const [, opts] = say.mock.calls[0] ?? [];
  const run = (opts as { run: () => void }).run;
  run(); await wait(150);
  expect(tabs.value.tabs.filter((t) => t.id === "t_cu_twice")).toHaveLength(1);
  run(); await wait(150);
  expect(tabs.value.tabs.filter((t) => t.id === "t_cu_twice")).toHaveLength(1);
  expect(fail).toHaveBeenCalledWith(expect.stringContaining("can’t be brought back"));
  expect(say).toHaveBeenCalledTimes(1);
});

it.each(["read", "write"] as const)("notices an ordinary close with an unconfirmed history %s without offering Undo", async failure => {
  const { mini } = await import("../mini");
  const { KV } = await import("../core/types");
  await init(); await boot({ wipePrivate: false });
  const id = "t_closed_without_undo";
  const prior = [{ tabId: "t_earlier", title: "Kept", url: "https://earlier.example/", closedAt: Date.now() }];
  await mini.kv.set(KV.closed, prior);
  await dispatch({ type: "open", id, url: "https://outline.example/", title: "Outline", now: Date.now() });
  const get = mini.kv.get.bind(mini.kv), set = mini.kv.set.bind(mini.kv);
  const reader = vi.spyOn(mini.kv, "get").mockImplementation(async (key, ...args) => {
    if (key === KV.closed && failure === "read") throw new Error("Read refused");
    return get(key, ...args);
  });
  const writer = vi.spyOn(mini.kv, "set").mockImplementation(async (key, ...args) => {
    if (key === KV.closed && failure === "write") throw new Error("Write refused");
    return set(key, ...args);
  });
  const say = vi.fn<typeof quietToast>(), fail = vi.fn();
  try {
    const close = closeTabWithUndo(id, { toast: say, toastError: fail });
    const duplicate = closeTabWithUndo(id, { toast: say, toastError: fail });
    expect(await Promise.all([close, duplicate])).toEqual([false, false]);
    expect(tabs.peek().tabs.some(t => t.id === id)).toBe(false);
    expect(await get(KV.closed)).toEqual(prior);
    expect(say).not.toHaveBeenCalled(); // No invented Undo.
    expect(fail).toHaveBeenCalledExactlyOnceWith("Closed “Outline”. Browser couldn’t confirm it was saved for reopening.");
  } finally { reader.mockRestore(); writer.mockRestore(); }
});

it("reports an unconfirmed Undo and lets the user reopen a retained entry", async () => {
  const { mini } = await import("../mini");
  const { KV } = await import("../core/types");
  const { reopenClosed } = await import("../tabActions");
  await init(); await boot({ wipePrivate: false });
  const id = "t_cu_unconfirmed";
  await dispatch({ type: "open", id, url: "https://outline.example/", title: "Outline", now: Date.now() });
  const say = vi.fn<typeof quietToast>(), fail = vi.fn();
  expect(await closeTabWithUndo(id, { toast: say, toastError: fail })).toBe(true);
  const run = say.mock.calls[0]?.[1]?.run;
  if (!run) throw new Error("Missing Undo action");
  const save = mini.kv.set.bind(mini.kv);
  const blockedWrite = vi.spyOn(mini.kv, "set").mockImplementation(async (key, value, workspace) => {
    if (key === KV.closed) throw new Error("Test storage unavailable");
    await save(key, value, workspace);
  });
  try {
    run();
    await vi.waitFor(() => expect(fail).toHaveBeenCalledWith("Browser couldn’t confirm Undo. Check whether the tab reopened before trying again."));
    expect(tabs.value.tabs.some(t => t.id === id)).toBe(false);
  } finally { blockedWrite.mockRestore(); }
  expect((await reopenClosed()).map(row => row.id)).toEqual([id]);
});

it("a view whose tab was closed in another window goes on to an ordinary tab, not to a private one", async () => {
  await init(); await boot({ wipePrivate: false });
  const now = Date.now(), url = "mini://newtab";
  await dispatch(
    { type: "replace", state: { tabs: [], groups: [], activeId: null, rev: tabs.peek().rev } },
    { type: "open", id: "t_gone_plain", url, now: now - 2000 },
    { type: "open", id: "t_gone_secret", url, private: true, now: now - 1000 },
    { type: "open", id: "t_gone_front", url, now },
  );
  const root = document.body.appendChild(document.createElement("div"));
  try {
    await act(async () => { render(h(Main, {}), root); await wait(); });
    expect(tabs.peek().activeId).toBe("t_gone_front");
    // What a refresh gives once another window has closed it (state.ts `combineTabs`).
    await act(async () => { const s = tabs.peek(); tabs.value = { ...s, tabs: s.tabs.filter((t) => t.id !== "t_gone_front"), activeId: null }; await wait(); });
    expect(tabs.peek().activeId).toBe("t_gone_plain");
  } finally { render(null, root); root.remove(); }
});
