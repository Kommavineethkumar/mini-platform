// @vitest-environment happy-dom
// An event is there to open, move and delete as soon as it is saved, over the SDK's real rooms: the page is told when a write
// is confirmed, not only when it is first shown.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MiniCollab } from "@mini/sdk";
import { fakeCollab, relay, teamScope } from "../../canvas/test/teamNet";

const fx = vi.hoisted(() => ({ collab: undefined as MiniCollab | undefined, toast: vi.fn(), command: undefined as ((c: unknown) => void) | undefined }));
vi.mock("@mini/sdk", async (load) => ({
  ...await load<typeof import("@mini/sdk")>(),
  mini: {
    get collab() { return fx.collab; },
    context: { account: "acc_1", org: "org_1", workspace: "ws_1" }, settings: {},
    on: (name: string, cb: (c: unknown) => void) => { if (name === "command") fx.command = cb; return () => {}; },
    onActive: () => () => {}, onViewParams: () => () => {}, request: async () => [], call: async () => ({}), cap: async () => ({}),
    ui: { setTitle() {}, openView() {}, toast: fx.toast }, activeInterval: () => () => {},
  },
}));
import { App } from "../src/App";
import { SCHEDULE_ROOM } from "../src/model";

const root = document.createElement("div");
const must = <T,>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`Missing ${what}`); return v; };
const card = () => root.querySelector<HTMLElement>("button[data-event]");
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const press = async (text: string, last = false) => {
  const all = [...document.querySelectorAll("button")].filter((b) => b.textContent?.trim() === text);
  await act(async () => { must(last ? all.pop() : all[0], text).click(); });
  await settle();
};
const nudge = async () => { await act(async () => { must(card(), "the event").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true, cancelable: true })); }); await settle(); };
const make = async () => {
  await press("New event");
  const title = must(document.querySelector<HTMLInputElement>('input[name="schedule-title"]'), "title");
  await act(async () => { title.value = "Dentist"; title.dispatchEvent(new Event("input", { bubbles: true })); });
  await press("Create event");
  await vi.waitFor(() => expect(card()).toBeTruthy());
};
const warned = () => root.querySelector(".notice")?.textContent;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2024, 1, 5, 9).getTime());
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1200 });
  fx.toast.mockReset();
  document.body.append(root);
  fx.collab = fakeCollab(teamScope("member"), relay(SCHEDULE_ROOM)).collab;
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector(".new-ev")).toBeTruthy());
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

it("opens an event that was just made", async () => {
  await make();
  await act(async () => { must(card(), "the event").dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })); });
  expect(warned()).toBeUndefined();
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Edit event");
});

it("moves it twice, deletes it and undoes all of that", async () => {
  await make();
  const at = () => card()?.getAttribute("aria-label");
  const first = at();
  await nudge(); await nudge();
  expect(warned()).toBeUndefined();
  expect(at()).not.toBe(first);
  const moved = at();
  await act(async () => { must(card(), "the event").dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })); });
  await press("Delete"); await press("Delete", true);
  await vi.waitFor(() => expect(card()).toBeNull());
  const undo = async () => { await act(async () => { must(fx.command, "listener")({ name: "toast.action", args: { action: "Undo" } }); }); await settle(); };
  await undo();
  expect(at()).toBe(moved);
  await undo();
  expect(at()).toBe(first);
  expect(warned()).toBeUndefined();
});
