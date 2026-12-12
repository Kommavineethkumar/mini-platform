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

it("Cmd+W closes the tab with a toast whose Undo brings that tab back in front, with its id and opener", async () => {
  await init(); await boot({ wipePrivate: false });
  const root = document.createElement("div"); document.body.appendChild(root);
  try {
    await act(async () => { render(h(Main, {}), root); await wait(); });
    await act(async () => {
      await dispatch({ type: "open", id: "t_cu_parent", url: "https://parent.example/", now: Date.now() });
      await dispatch({ type: "open", id: "t_cu_doc", url: "https://doc.example/", title: "Design doc", parentId: "t_cu_parent", now: Date.now() });
      await wait();
    });
    await key({ key: "w", ctrlKey: true });
    await act(async () => { await wait(150); });
    expect(tabs.value.tabs.some((t) => t.id === "t_cu_doc")).toBe(false);
    expect(root.querySelector(".quiet-toast")?.textContent).toContain("Closed “Design doc”.");
    const undo = toastButton(root, "Undo");
    expect(undo).toBeTruthy();

    await act(async () => { undo?.click(); await wait(150); });
    expect(tabs.value.activeId).toBe("t_cu_doc");
    expect(tabs.value.tabs.filter((t) => t.id === "t_cu_doc")).toHaveLength(1);
    expect(tabs.value.tabs.find((t) => t.id === "t_cu_doc")).toMatchObject({ url: "https://doc.example/", parentId: "t_cu_parent" });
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
