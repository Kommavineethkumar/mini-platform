// @vitest-environment happy-dom
// A teammate takes the session off the list while people are in it: they are told, and can put it back as it was listed.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CollabStatus } from "@mini/sdk";
import { App } from "../src/App";
import { OFF_LIST } from "../src/Session";

const fx = vi.hoisted(() => ({ rooms: new Map<string, unknown>() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async (name: string) => fx.rooms.get(name) ?? fx.rooms.get("*") },
  onViewParams: () => () => {}, activeInterval: () => () => {}, settings: {}, on: () => () => {}, ui: { setTitle: () => {} },
} }));

const by = { id: "me", name: "Rico" }, status: CollabStatus = "live";
function fakeRoom(initial: { id: string; value: unknown }[], readOnly = false) {
  let entries = [...initial];
  const listeners = new Set<() => void>(), say = () => { for (const fn of [...listeners]) fn(); };
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly, capabilities: { canArrange: true, canRead: true, canWrite: !readOnly },
    entries: () => entries, arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {}, close: vi.fn(), patch: vi.fn(async () => {}), batch: vi.fn(async () => {}),
    subscribe: (type: string, fn: () => void) => { if (type === "change") listeners.add(fn); return () => listeners.delete(fn); },
    get: (id: string) => entries.find((e) => e.id === id),
    update: vi.fn(async (id: string, value: unknown) => { entries = [...entries.filter((e) => e.id !== id), { id, value }]; say(); }),
    remove(id: string) { entries = entries.filter((e) => e.id !== id); say(); },
  };
}
const listed = { title: "Offsite ideas", kind: "brainstorm", by, at: 1 };
let root: HTMLElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); fx.rooms.clear(); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });
const line = () => [...root.querySelectorAll<HTMLElement>("main.session .creative-notice")].find((n) => n.textContent?.includes(OFF_LIST));

async function open(readOnly = false) {
  const list = fakeRoom([{ id: "x1", value: listed }], readOnly);
  fx.rooms.set("sessions", list);
  fx.rooms.set("*", fakeRoom([], readOnly));
  await act(async () => { render(<App />, root); });
  await settle();
  await act(async () => { [...root.querySelectorAll<HTMLButtonElement>(".session-open")].find((b) => b.textContent?.includes("Offsite ideas"))?.click(); });
  await settle();
  return list;
}

it("says so to whoever is in it, and puts it back as it was listed", async () => {
  const list = await open();
  expect(line()).toBeUndefined();
  await act(() => { list.remove("x1"); });
  expect(line()).toBeDefined();
  expect(root.querySelector("header.bar .title-button")?.textContent).toBe("Offsite ideas");
  await act(async () => { [...(line()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Put it back")?.click(); });
  await settle();
  expect(list.get("x1")?.value).toEqual(listed);
  expect(line()).toBeUndefined();
});

it("goes when the one who took it off takes that back, and leaves the list alone for whoever can only look", async () => {
  const list = await open(true);
  await act(() => { list.remove("x1"); });
  expect(line()).toBeDefined();
  expect([...(line()?.querySelectorAll("button") ?? [])].some((b) => b.textContent === "Put it back")).toBe(false);
  await act(async () => { await list.update("x1", listed); });
  expect(line()).toBeUndefined();
});
