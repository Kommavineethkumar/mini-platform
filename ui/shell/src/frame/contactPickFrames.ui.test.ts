// @vitest-environment happy-dom
// "Choose from People" (docs/design/people.md, "Picked from another app"): Mini's own list, for two apps, and the app gets one name.
import { h as el, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { presenting } from "../state/audience";
import type { AppMessage } from "../state/bridgeMsg";
import { parseAppMessage } from "../state/bridgeMsg";
import { apps } from "../state/store";
import type { FrameCtx } from "./bridge";

const h = vi.hoisted(() => ({ frames: [] as unknown[], sent: [] as { to: string; name: string; args: unknown }[], tap: undefined as undefined | ((ctx: unknown, msg: unknown) => void), pressed: true, invoke: vi.fn() }));
vi.mock("./bridge", async (o) => ({
  ...(await o<object>()), allFrames: () => h.frames, onFrameReady: vi.fn(),
  post: (ctx: { appId: string }, m: { name: string; args: unknown }) => { h.sent.push({ to: ctx.appId, name: m.name, args: m.args }); },
  tapFrameMessages: (fn: (ctx: unknown, msg: unknown) => void) => { h.tap = fn; return () => {}; },
}));
vi.mock("./IntentChooser", () => ({ pressedIn: () => h.pressed }));
vi.mock("../api/client", async (o) => { const real = await o<{ api: object }>(); return { ...real, api: { ...real.api, invoke: h.invoke } }; });
const { contactPick, wireContactPickFrames } = await import("./contactPickFrames");
const { ContactPickMount } = await import("./ContactPick");

const frame = (appId: string) => ({ appId, itemId: appId, ready: true }) as unknown as FrameCtx;
const SCHEDULE = frame("dev.mini.schedule"), COSTS = frame("dev.mini.sharedcosts"), NOTES = frame("dev.mini.notes");
const app = (id: string, name: string, enabled = true) => ({ id, enabled, scope: { kind: "local" }, manifest: { id, name, capabilities: [], views: [] } });
const withPeople = (enabled: boolean) => { apps.value = [app("dev.mini.schedule", "Schedule"), app("dev.mini.sharedcosts", "Shared costs"), app("dev.mini.people", "People", enabled)] as never; };
const ALL = [{ id: "a", name: "Asha Rao", under: "Designer" }, { id: "b", name: "Ben Okoye", under: "ben@example.com" }];
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); }); };
const ask = async (from: FrameCtx, id = "c1") => { act(() => { h.tap?.(from, { type: "contact.pick", id } as AppMessage); }); await settle(); };
const box = () => document.querySelector<HTMLInputElement>('[role="combobox"]');
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
const key = (k: string) => act(() => { box()?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const type = async (v: string) => { act(() => { const b = box(); if (b) { b.value = v; b.dispatchEvent(new Event("input", { bubbles: true })); } }); await settle(); };
let root: HTMLElement;

beforeEach(() => {
  h.frames = [SCHEDULE, COSTS, NOTES]; h.pressed = true; h.sent = [];
  h.invoke.mockReset().mockImplementation(async ({ input }: { input: { query: string } }) => ({ status: "ok", output: { any: true, people: ALL.filter((p) => p.name.toLowerCase().includes(input.query.toLowerCase())) } }));
  root = document.body.appendChild(document.createElement("div"));
  wireContactPickFrames(); withPeople(true);
  act(() => render(el(ContactPickMount, {}), root));
});
afterEach(() => { act(() => { contactPick.value = null; }); act(() => render(null, root)); root.remove(); presenting.value = false; withPeople(false); });

it("offers it to the two apps, only with People on and nobody else looking", () => {
  const said = () => h.sent.map((s) => [s.to, s.args]);
  expect(said()).toEqual([["dev.mini.schedule", { on: true }], ["dev.mini.sharedcosts", { on: true }]]);
  h.sent = []; presenting.value = true;
  expect(said()).toEqual([["dev.mini.schedule", { on: false }], ["dev.mini.sharedcosts", { on: false }]]);
  presenting.value = false; h.sent = []; withPeople(false);
  expect(said()).toEqual([["dev.mini.schedule", { on: false }], ["dev.mini.sharedcosts", { on: false }]]);
});

it("opens for a press in one of them and for nothing else", async () => {
  await ask(NOTES);
  h.pressed = false; await ask(SCHEDULE); h.pressed = true;
  presenting.value = true; await ask(SCHEDULE); presenting.value = false;
  expect(contactPick.value).toBeNull();
  expect(h.invoke).not.toHaveBeenCalled();
  await ask(COSTS);
  expect(document.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe("Choose someone for Shared costs");
  presenting.value = true;
  expect(contactPick.value).toBeNull();
});

it("hands over the name that is pressed, and nothing else", async () => {
  await ask(SCHEDULE); h.sent = [];
  expect(rows().map((r) => r.textContent)).toEqual([expect.stringContaining("Asha Rao"), expect.stringContaining("Ben Okoye")]);
  expect(document.body.textContent).toContain("Schedule gets only the name you pick.");
  await type("ben");
  expect(rows()).toHaveLength(1);
  act(() => rows()[0]?.click());
  expect(h.sent).toEqual([{ to: "dev.mini.schedule", name: "contact.picked", args: { id: "c1", name: "Ben Okoye" } }]);
  expect(contactPick.value).toBeNull();
});

it("is worked with the keyboard, and never takes a row that was found for other words", async () => {
  await ask(SCHEDULE); h.sent = [];
  key("ArrowDown");
  expect(rows()[1]?.getAttribute("aria-selected")).toBe("true");
  expect(box()?.getAttribute("aria-activedescendant")).toBe(rows()[1]?.id);
  let answer = (_: unknown): void => {};
  h.invoke.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
  await type("ash"); key("Enter");
  expect(h.sent).toEqual([]);
  answer({ status: "ok", output: { any: true, people: [ALL[0]] } }); await settle(); key("Enter");
  expect(h.sent.map((s) => s.args)).toEqual([{ id: "c1", name: "Asha Rao" }]);
});

it("tells the app nothing when it is closed, and hands nothing to a frame that is gone", async () => {
  await ask(SCHEDULE); h.sent = [];
  act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  act(() => { contactPick.value = null; });
  expect(h.sent).toEqual([]);
  await ask(SCHEDULE); h.frames = [COSTS]; act(() => rows()[0]?.click());
  expect(h.sent).toEqual([]);
});

it("says when no one is there, when no one is found, and when contacts cannot be read", async () => {
  h.invoke.mockResolvedValueOnce({ status: "ok", output: { any: false, people: [] } }); await ask(SCHEDULE, "c2");
  expect(document.body.textContent).toContain("There is no one in People yet.");
  await ask(SCHEDULE, "c3"); await type("zz");
  expect(document.body.textContent).toContain("No one found.");
  h.invoke.mockRejectedValueOnce(new Error("Your data is locked.")); await ask(SCHEDULE, "c4");
  expect(document.querySelector('[role="alert"]')?.textContent).toBe("Your data is locked.");
});

it("reads the message strictly", () => {
  const win = {} as Window;
  const read = (d: object) => parseAppMessage({ data: { mini: 1, type: "contact.pick", ...d }, source: win, origin: "null" }, win, "http://x");
  expect(read({ id: "c1", at: { x: 1, y: 2 }, name: "x", appId: "dev.mini.notes" })).toEqual({ type: "contact.pick", id: "c1", at: { x: 1, y: 2 } });
  for (const bad of [{}, { id: "" }, { id: "a b" }, { id: "c1", at: { x: "1", y: 2 } }, { id: "c1", at: null }]) expect(read(bad)).toBeNull();
});
