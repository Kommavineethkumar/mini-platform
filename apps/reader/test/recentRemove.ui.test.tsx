// @vitest-environment happy-dom
// A PDF taken off Continue reading, and put back with Undo on the message (RecentList.tsx).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { DocRecord } from "../src/core";

const fx = vi.hoisted(() => ({
  listeners: new Map<string, Set<(data: unknown) => void>>(),
  context: { workspace: "ws-a" }, docs: [] as DocRecord[], calls: [] as { name: string; input: unknown; workspace?: string }[],
  toasts: [] as unknown[][], refuse: "",
}));
vi.mock("@mini/sdk", () => ({ mini: {
  context: fx.context, theme: "light", view: { params: {}, slot: "full-page" },
  on: (name: string, fn: (data: unknown) => void) => { const set = fx.listeners.get(name) ?? new Set(); fx.listeners.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  handle: () => () => {}, ui: { setTitle: () => {}, toast: (...t: unknown[]) => { fx.toasts.push(t); } }, intents: { initial: () => null }, fs: {},
  typed: () => ({ call: async (name: string, input: { path: string }, opts?: { context?: { workspace: string } }) => {
    if (name === "reader.library.list.v1") return { documents: structuredClone(fx.docs) };
    if (name === "reader.prefs.get.v1") return { prefs: {} };
    fx.calls.push({ name, input, workspace: opts?.context?.workspace });
    if (fx.refuse === name) throw new Error("Storage is busy.");
    if (name === "reader.forget.v1") fx.docs = fx.docs.filter((d) => d.path !== input.path);
    if (name === "reader.progress.save.v1") { const { back, ...doc } = input as unknown as DocRecord & { back: { index: number } }; fx.docs.splice(back.index, 0, { ...doc, progress: 0.5 } as DocRecord); }
    return {};
  } }),
} }));

const host = document.createElement("div");
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const titles = () => [...host.querySelectorAll(".recent .rt")].map((e) => e.textContent);
const button = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const remove = async (title: string) => { const b = button(`Remove ${title} from this list`); expect(b).toBeTruthy(); b?.focus(); await act(async () => { b?.click(); }); await settle(); };
const undo = async () => { await act(async () => { for (const fn of fx.listeners.get("command") ?? []) fn({ name: "toast.action", args: { action: "Undo" } }); }); await settle(); };

beforeEach(async () => {
  fx.docs = ["Lease", "Map", "Visa"].map((title, i) => ({ path: `${title.toLowerCase()}.pdf`, title, page: 2, pages: 4, progress: 0.3, updatedAt: 90 - i, rotation: 0 }));
  fx.calls = []; fx.toasts = []; fx.refuse = ""; fx.context.workspace = "ws-a";
  document.body.append(host);
  await act(async () => { render(<App />, host); }); await settle();
});
afterEach(async () => { await act(async () => { render(null, host); }); host.remove(); fx.listeners.clear(); });

it("takes one PDF off the list, keeps the keyboard in it, and Undo puts it back in its place", async () => {
  await remove("Map");
  expect(titles()).toEqual(["Lease", "Visa"]);
  expect(fx.toasts).toEqual([["Removed Map from the list", "Undo"]]);
  expect(document.activeElement?.textContent).toContain("Visa");
  await undo();
  expect(titles()).toEqual(["Lease", "Map", "Visa"]);
  expect(fx.calls.at(-1)).toMatchObject({ name: "reader.progress.save.v1", workspace: "ws-a", input: { path: "map.pdf", title: "Map", page: 2, pages: 4, back: { index: 1, updatedAt: 89 } } });
  await undo(); // the same button pressed twice
  expect(fx.calls).toHaveLength(2);
});

it("leaves the keyboard on Open a PDF after the last one", async () => {
  for (const t of ["Lease", "Map", "Visa"]) await remove(t);
  expect(host.querySelector(".recent")).toBeNull();
  expect(document.activeElement?.textContent).toContain("Open a PDF");
});

it("says so and shows the row again when it could not be removed, or not put back", async () => {
  fx.refuse = "reader.forget.v1";
  await remove("Map");
  expect(titles()).toEqual(["Lease", "Map", "Visa"]);
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("Could not remove Map. Storage is busy.");
  expect(fx.toasts).toEqual([]);
  fx.refuse = "reader.progress.save.v1";
  await remove("Map");
  await undo();
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("Could not put Map back. Storage is busy.");
});

it("puts it back in the workspace it came from, without showing it in another", async () => {
  await remove("Map");
  fx.context.workspace = "ws-b";
  await undo();
  expect(fx.calls.at(-1)?.workspace).toBe("ws-a");
  expect(titles()).toEqual(["Lease", "Visa"]);
});
