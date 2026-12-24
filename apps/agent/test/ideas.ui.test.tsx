// @vitest-environment happy-dom
// "What the Agent can do" through the real controller: looking asks the apps and never a model, what was put away stays away, an idea
// of an app that is not here is handed to Mini, and nothing from the person's apps is named while others may be looking.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Controller } from "../src/ui/controller";
import { IdeasSheet, PanelIdeas } from "../src/ui/Ideas";

const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const action = (id: string, appId: string) => ({ id, appId, title: id, sideEffect: "none", input: {} });
const TRIPS = [action("trips.next.v1", "dev.mini.trips")];

let c: Controller | undefined, root: HTMLElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(() => { act(() => render(null, root)); root.remove(); c?.dispose(); c = undefined; });

function open({ actions = TRIPS, data = new Map<string, unknown>(), audience = {}, settings = {}, answer }: { actions?: unknown[]; data?: Map<string, unknown>; audience?: object; settings?: Record<string, unknown>; answer?: unknown } = {}) {
  const invoke = vi.fn(async () => answer ?? ({ status: "ok", output: { count: 1, trip: { id: "t1", name: "Goa", from: day(6), to: day(9) } } }));
  const chat = vi.fn(), openView = vi.fn();
  const mini = {
    context: { workspace: "fixture" }, settings, audience, on: () => () => {}, invoke,
    updateSettings: async (p: object) => { Object.assign(settings, p); },
    kv: { get: async (k: string) => structuredClone(data.get(k)), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [], chat }, cap: async (cap: string) => { if (cap === "actions.invoke") return actions; if (cap === "storage.kv") throw Object.assign(new Error("not here"), { code: "not_found" }); return {}; }, actions: { list: async () => actions }, ui: { setTitle() {}, island() {}, openView },
  };
  c = new Controller(mini as never, { settings: {}, token: "fixture", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: mini.context, theme: "light" } as never);
  c.set({ actions: actions as never });
  return { c, invoke, chat, openView, data };
}
const now = (x: Controller) => (x.state.ideas?.now ?? []).map((i) => i.title);

it("looks once in ten minutes, asks no model, and keeps what was put away", async () => {
  const { c, invoke, chat, data } = open();
  await c.ideas.look();
  await c.ideas.look();
  expect(now(c)).toEqual(["Get ready for Goa"]);
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(chat).not.toHaveBeenCalled();
  c.ideas.hide(c.state.ideas!.now[0]!.key);
  expect(now(c)).toEqual([]);
  await vi.waitFor(() => expect(JSON.stringify([...data.values()])).toContain("t1"));
  // Another day, another window: it is still away.
  const again = open({ data });
  await again.c.ideas.look();
  expect(now(again.c)).toEqual([]);
});

it("names nothing while Mini is locked or shown to others, or with suggestions off", async () => {
  for (const o of [{ audience: { locked: true } }, { audience: { presenting: true } }, { settings: { suggestIdeas: false } }]) {
    const { c, invoke } = open(o);
    await c.ideas.look();
    expect(now(c)).toEqual([]);
    expect(invoke).not.toHaveBeenCalled();
    c.dispose();
  }
});

it("takes the rows away the moment the screen is shared", async () => {
  const audience: { presenting?: boolean } = {};
  const { c } = open({ audience });
  await c.ideas.look();
  expect(now(c)).toHaveLength(1);
  audience.presenting = true;
  await c.ideas.look();
  expect(now(c)).toEqual([]);
});

it("stops looking when an app would have to ask the person first", async () => {
  const { c, invoke } = open({ answer: { status: "pending" } });
  await c.ideas.look();
  await c.ideas.look(Date.now() + 3_600_000);
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(now(c)).toEqual([]);
});

it("hands an idea of an app that is not here to Mini, and puts one that came from elsewhere in the box unsent", async () => {
  const { c, chat, openView } = open();
  await c.ideas.start({ id: "plan-dinners", title: "", sub: "", prompt: "x", icon: "book", group: "home", apps: ["dev.mini.cookbook"] } as never);
  expect(openView).toHaveBeenCalledWith({ app: "core", view: "library", params: { idea: "plan-dinners" } });
  expect(c.ideas.fromParams({ idea: "set-up-trip" })).toBe(true);
  await vi.waitFor(() => expect(c.state.prefill?.text).toBe("Set up a trip to "));
  expect(c.ideas.fromParams({ idea: "anything else" })).toBe(false);
  expect(chat).not.toHaveBeenCalled();
});

it("lists what works here first, says what an idea adds, and has the switch", async () => {
  const { c } = open();
  c.ideas.openSheet();
  act(() => render(h(IdeasSheet, { c }), root));
  const names = [...document.querySelectorAll("[data-idea]")].map((b) => (b as HTMLElement).dataset.idea);
  expect(names).toContain("set-up-trip");
  expect(document.querySelector("[data-idea=set-up-trip]")?.textContent).not.toContain("Adds");
  await act(async () => { document.querySelector<HTMLButtonElement>(".disclosure > button, summary, [aria-expanded=false]")?.click(); });
  expect(document.querySelector("[data-idea=plan-dinners]")?.textContent).toContain("Adds Cookbook first.");
  await act(async () => { document.querySelector<HTMLInputElement>("input[type=checkbox]")!.click(); });
  expect(c.ideas.on).toBe(false);
});

it("gives the empty side panel the same few ideas, and none when they are off", async () => {
  const { c } = open();
  await act(async () => { render(h(PanelIdeas, { c, s: c.state }), root); });
  expect([...root.querySelectorAll(".hero-chip")].map((b) => b.textContent)).toContain("Set up a trip");
  expect(root.textContent).toContain("More ideas");
  await c.ideas.turn(false);
  await act(async () => { render(h(PanelIdeas, { c, s: c.state }), root); });
  expect(root.querySelectorAll("button")).toHaveLength(0);
  expect(root.textContent).toContain("What should Mini do?");
});
