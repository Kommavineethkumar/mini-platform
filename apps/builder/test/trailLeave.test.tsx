// @vitest-environment happy-dom
// Leave as one motion (Trail, Labs): Send to… gives the kit's send-off on the row pressed, in the receiving app's tint; a way back
// that opens an app and says where it came from (`from`) arrives at the app's screen with "From Creative · Spring launch", once;
// an older way back with no `from`, or a `from` that is not read, opens the app as before with no moment; and with the lab off,
// nothing plays.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import type { HostModel } from "../src/core/app/model";
import type { SmokeResult } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";
import { appPlace, backArrived } from "../src/ui/trailArrive";

const PROJECT = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
const header: AppHeader = { name: "Tally", description: "Count things.", icon: "check", permissions: [] };
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tally</title></head><body><main><h1>Tally</h1><button>Add one</button></main></body></html>`;
async function appDraft(): Promise<Draft> {
  const app = await commit(undefined, { html: page, header, ask: "Count the cups of tea I drink", status: "done", reply: "@@SAY done", at: 1 });
  return { ...withApp(draftOf("focus"), app), name: "Tally", surfaces: ["main"], projectId: PROJECT };
}
const complete = vi.fn(async function* () { yield { type: "done" as const }; });
const model: HostModel = { complete, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) };
const smoke = async (): Promise<SmokeResult> => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} });

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => {
  render(null, root); root.remove();
  for (const m of document.querySelectorAll('[role="menu"], .mini-trail-leave')) m.remove();
});
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const button = (name: string, within: ParentNode = root) =>
  [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const moment = () => document.querySelector<HTMLElement>(".mini-trail-arrive");
const line = () => document.querySelector(".mini-trail-arrive .mini-trail-arrive-line");

function fakeHost(settings: Record<string, unknown> = { labsTrail: true }) {
  let listener: ((p: unknown) => void | Promise<void>) | null = null;
  const opened: { app: string; params: unknown }[] = [];
  const host: Host = {
    store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    model, smoke, settings: () => settings,
    onViewParams: (f) => { listener = f; return () => { listener = null; }; },
    handoffsSeen: { get: async () => [], set: async () => {} },
    trails: { get: async () => undefined, set: async () => {} },
    openView: (o) => { opened.push(o as { app: string; params: unknown }); },
    request: async () => [{ id: "dev.mini.canvas", enabled: true }, { id: "dev.mini.creative", enabled: true }],
  };
  const params = async (p: unknown) => { await act(async () => { await listener?.(p); }); await settle(); };
  return { host, params, opened };
}
const mount = async (f: ReturnType<typeof fakeHost>) => {
  await act(async () => { render(h(App, { initial: await appDraft(), host: f.host }), root); });
  await settle();
};
/** Send to… › the row named `name`, pressed as a person presses it (the kit sees the click). */
const sendTo = async (name: string) => {
  await act(async () => { button("More", root.querySelector(".bd-work-head") ?? root)?.click(); });
  const row = [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')].find((b) => b.textContent?.trim() === "Send to…");
  await act(async () => { row?.click(); });
  const to = [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')].find((b) => b.textContent?.includes(name));
  await act(async () => { to?.click(); });
};

describe("Leave as one motion, in Builder (Labs, Trail)", () => {
  it("Put on a board gives the send-off on the row pressed, in Canvas's tint, as the board opens", async () => {
    const f = fakeHost();
    await mount(f);
    // happy-dom lays nothing out: the row pressed is given a box, as a browser would.
    const box = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ left: 600, top: 40, width: 180, height: 28, right: 780, bottom: 68, x: 600, y: 40, toJSON: () => ({}) } as DOMRect);
    await sendTo("Put on a board");
    box.mockRestore();
    const off = document.querySelector<HTMLElement>(".mini-trail-leave");
    expect(off?.dataset.to).toBe("canvas");
    expect(off?.querySelector<HTMLElement>(".mini-trail-leave-at")?.style.transform).toBe("translate(600px, 40px)");
    await settle();
    expect(f.opened.at(-1)?.app).toBe("dev.mini.canvas");
  });

  it("gives no send-off with the lab off", async () => {
    const f = fakeHost({});
    await mount(f);
    const box = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ left: 600, top: 40, width: 180, height: 28, right: 780, bottom: 68, x: 600, y: 40, toJSON: () => ({}) } as DOMRect);
    await sendTo("Put on a board");
    box.mockRestore();
    await settle();
    expect(f.opened.at(-1)?.app).toBe("dev.mini.canvas");
    expect(document.querySelector(".mini-trail-leave")).toBeNull();
  });

  it("a way back that says where it came from arrives at the app's screen, once", async () => {
    const f = fakeHost();
    await mount(f);
    await f.params({ project: PROJECT, from: { app: "creative", place: "Spring launch" } });
    expect(moment()?.dataset.from).toBe("creative");
    expect(moment()?.hasAttribute("data-edge")).toBe(true);
    expect(line()?.getAttribute("title")).toBe("From Creative · Spring launch");
    expect(root.querySelector(".mini-trail-arrive-said")?.textContent).toBe("From Creative: Spring launch");
    expect(root.querySelector(".bd-working")).toBeTruthy();
  });

  it("an older way back with no from, or a from that is not read, opens the app as before with no moment", async () => {
    const f = fakeHost();
    await mount(f);
    await f.params({ project: PROJECT });
    expect(root.querySelector(".bd-working")).toBeTruthy();
    expect(moment()).toBeNull();
    await f.params({ project: PROJECT, from: { app: "creative", place: "Spring launch", by: "Asha Verma" } });
    expect(moment()).toBeNull();
    await f.params({ project: PROJECT, from: "suggestion" });
    expect(moment()).toBeNull();
    expect(root.querySelector(".bd-working")).toBeTruthy();
  });

  it("plays nothing for a way back with the lab off, and names no place on Start", async () => {
    const f = fakeHost({});
    await mount(f);
    await f.params({ project: PROJECT, from: { app: "canvas", place: "Launch board" } });
    expect(root.querySelector(".bd-working")).toBeTruthy();
    expect(moment()).toBeNull();
    expect(backArrived({ project: PROJECT, from: { app: "builder", place: "Tally" } }, true)).toBeNull();
    expect(appPlace({ name: " ", app: { header: { name: "Tally" } } }, false)).toBe("Tally");
    expect(appPlace({ name: "Tally", app: { header: { name: "Tally" } } }, true)).toBe("");
    expect(appPlace({ name: "Tally" }, false)).toBe("");
  });
});
