// Closing a tab in the desktop window: the next tab's page is a native view over the Browser's own corner, so what was closed, and the
// way back, are said on the shell's toast. With no native page in front the quiet toast stays where it was.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { closeTabWithUndo, closeUnpinnedWithUndo } from "./closeUndo";
import { toasts } from "./live";
import { mini, ready as init } from "./mini";
import { mode, nativePageInFront, pages } from "./pages";
import { listenForOffers } from "./shellToast";
import { boot, dispatch, tabs } from "./state";
import { loadClosed } from "./tabActions";
import { KV } from "./core/types";

const wait = (ms = 120) => new Promise((r) => setTimeout(r, ms));
const originalUi = mini.ui, originalMode = mode.peek();
let toast: ReturnType<typeof vi.fn>, stop: () => void;
let hear: ((c: { name: string; args?: unknown }) => void) | undefined;
const press = async (action: string) => { hear?.({ name: "toast.action", args: { action } }); await wait(); };
const isOpen = (id: string) => tabs.peek().tabs.some((t) => t.id === id);

beforeEach(async () => {
  await init(); await boot({ wipePrivate: false });
  await dispatch(...tabs.peek().tabs.map((t) => ({ type: "close", id: t.id }) as const));
  await mini.kv.set(KV.closed, []); await loadClosed();
  toast = vi.fn();
  Object.defineProperty(mini, "ui", { value: new Proxy(originalUi, { get: (t, f) => (f === "toast" ? toast : Reflect.get(t, f)) }) });
  const on = vi.spyOn(mini, "on").mockImplementation(((_: string, fn: typeof hear) => { hear = fn; return () => { hear = undefined; }; }) as never);
  stop = listenForOffers();
  on.mockRestore();
  let now = Date.now();
  for (const id of ["one", "two", "three"]) await dispatch({ type: "open", id, url: `https://${id}.example/`, title: `Page ${id}`, now: ++now });
  mode.value = "native";
});
afterEach(() => { stop(); mode.value = originalMode; pages.value = {}; toasts.value = []; Object.defineProperty(mini, "ui", { value: originalUi }); });

it("says a closed tab on the shell's toast over a native page, and its button brings that tab back", async () => {
  expect(nativePageInFront()).toBe(true);
  expect(await closeTabWithUndo("three")).toBe(true);
  expect(toast).toHaveBeenLastCalledWith("Closed “Page three”.", "Reopen tab");
  expect(toasts.value).toEqual([]);
  // A second one names its page, so a press always means the toast pressed.
  expect(await closeTabWithUndo("two")).toBe(true);
  expect(toast).toHaveBeenLastCalledWith("Closed “Page two”.", "Reopen “Page two”");
  await press("Reopen tab");
  expect([isOpen("three"), isOpen("two")]).toEqual([true, false]);
  await press("Reopen “Page two”");
  expect(isOpen("two")).toBe(true);
});

it("says a batch there too", async () => {
  await dispatch({ type: "pin", id: "three", pinned: true } as Parameters<typeof dispatch>[0]);
  expect(await closeUnpinnedWithUndo()).toBe(true);
  expect(toast).toHaveBeenLastCalledWith("Closed 2 tabs.", "Reopen tabs");
  await press("Reopen tabs");
  expect([isOpen("one"), isOpen("two")]).toEqual([true, true]);
});

it("keeps the quiet toast where it can be seen: a page of the Browser's own, one it paints itself, and outside the desktop window", async () => {
  await dispatch({ type: "open", id: "home", url: "mini://history", now: Date.now() + 10 });
  expect(nativePageInFront()).toBe(false);
  await dispatch({ type: "activate", id: "two", now: Date.now() + 11 });
  pages.value = { two: { adapter: "offscreen" } as never };
  expect(nativePageInFront()).toBe(false);
  mode.value = "iframe"; pages.value = {};
  expect(await closeTabWithUndo("three")).toBe(true);
  expect(toast).not.toHaveBeenCalled();
  expect(toasts.value.at(-1)).toMatchObject({ text: "Closed “Page three”.", action: { label: "Undo" } });
});
