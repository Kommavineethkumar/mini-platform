// @vitest-environment happy-dom
// Move or copy an app to another workspace as Builder offers it: only while it is on and with another workspace, in More and in an app's menu.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { commit, withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import type { CarryParcel } from "../src/core/carry";
import { moveStep } from "../src/core/carryMove";
import { snapshotSha } from "../src/core/app/history";
import { type KvLike, Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; });

const ROW = "Move or copy to another workspace…";
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const row = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === name);
const press = async (el: HTMLElement | undefined | null) => { if (!el) throw new Error(`nothing to press in ${document.body.textContent}`); await act(async () => { el.click(); }); await settle(); };
async function draft(): Promise<Draft> {
  const app = await commit(undefined, { html: "<h1>Tally</h1>", header: { name: "Tally", description: "", icon: "list", permissions: [] }, ask: "Make Tally", status: "done" });
  return { ...withApp(draftOf("focus"), app), projectId: "p1", name: "Tally" };
}
async function open(lab: boolean, other: boolean, params?: Record<string, unknown>) {
  const m = new Map<string, unknown>(), kv: KvLike = { get: async (k) => m.get(k), set: async (k, v) => { m.set(k, v); } };
  const setAll = async (all: Record<string, unknown>) => { for (const [k, v] of Object.entries(all)) m.set(k, v); }, whereIs = vi.fn<(project: string) => void>();
  const carry = vi.fn<(p: CarryParcel) => void>(), store = new Store(kv), d = await draft();
  await store.save(d);
  let tell: (on: boolean, look?: boolean, away?: string) => void = () => {};
  let go: (params: unknown) => unknown = () => {};
  const host: Host = {
    store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    model: { complete: async function* () { yield { type: "done" as const }; }, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) },
    settings: () => ({ labsCarry: lab }), carry, onOtherWorkspace: (f) => { tell = f; f(other); return () => {}; }, whereIs,
    rows: { kv, call: async () => ({}) } as unknown as NonNullable<Host["rows"]>, onViewParams: (f) => { go = f; if (params) void f(params); return () => {}; },
  };
  await act(async () => { render(h(App, { initial: d, host }), root); });
  await settle();
  return { carry, store, kept: m, kv: { ...kv, setAll }, whereIs, tell: (on: boolean, look?: boolean, away?: string) => act(async () => { tell(on, look, away); }), go: (p: unknown) => act(async () => { await go(p); }) };
}

it("offers nothing with the lab off, or with no other workspace, until there is one", async () => {
  await open(false, true);
  await press(button("More"));
  expect(row(ROW)).toBeUndefined();
  await act(async () => { render(null, root); });
  const { tell } = await open(true, false);
  await press(button("More"));
  expect(row(ROW)).toBeUndefined();
  await tell(true);
  expect(row(ROW)).toBeTruthy();
});

it("hands the open app to Mini from More, and any app from its menu on Start", async () => {
  const { carry } = await open(true, true);
  await press(button("More"));
  await press(row(ROW));
  await vi.waitFor(() => expect(carry).toHaveBeenCalledTimes(1));
  expect(carry.mock.calls[0]?.[0]).toMatchObject({ project: "p1", name: "Tally", number: 1, html: "<h1>Tally</h1>" });
  await press(button("Apps"));
  await vi.waitFor(async () => { await settle(); expect(document.querySelector('.bd-app [aria-haspopup="menu"]')).toBeTruthy(); });
  await press(document.querySelector<HTMLElement>('.bd-app [aria-haspopup="menu"]'));
  await press(row(ROW));
  await vi.waitFor(() => expect(carry).toHaveBeenCalledTimes(2));
});

it("shows the version that Mini's window has just put in the open app", async () => {
  const { store, kept, tell, carry } = await open(true, true);
  const d = await store.project("p1");
  kept.set("project:p1", JSON.parse(JSON.stringify(withApp(d, await commit(d.app, { html: "<h1>From there</h1>", ask: "Bring it here", status: "done" })))));
  await tell(true, true);
  await settle();
  expect(document.querySelector("header")?.textContent).toContain("Version 2");
  await press(button("More"));
  await press(row(ROW));
  await vi.waitFor(() => expect(carry).toHaveBeenCalledTimes(1));
  expect(carry.mock.calls[0]?.[0]).toMatchObject({ number: 2, html: "<h1>From there</h1>" });
});

it("closes the app that Mini's window has moved, never saves it here again, and brings it back from Start", async () => {
  const { store, kv, tell, go, whereIs } = await open(true, true);
  expect(document.querySelector("header")?.textContent).toContain("Version 1");
  await moveStep(kv, { step: "leave", app: "p1", token: "t1", version: await snapshotSha("<h1>Tally</h1>") });
  await tell(true, true, "p1");
  await vi.waitFor(async () => { await settle(); expect(document.body.textContent).toContain("1 app was moved to another workspace."); });
  expect((await store.projects()).map((p) => p.id)).not.toContain("p1");
  // An old link to it: Mini is asked where it is, and it does not open here.
  await go({ project: "p1" });
  await settle();
  expect(whereIs).toHaveBeenCalledWith("p1");
  expect(document.body.textContent).toContain("This app was moved to another workspace.");
  await press(button("Show"));
  await press(button("Bring Tally back"));
  expect(document.body.textContent).toContain("Tally is back here. The one in the other workspace stays there.");
  expect((await store.projects()).map((p) => p.id)).toContain("p1");
});
