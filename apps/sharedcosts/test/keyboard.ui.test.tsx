// @vitest-environment happy-dom
// The keyboard alone: one Tab stop for each list, Enter saves from every box, and focus goes somewhere sensible when its control goes.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const shell = vi.hoisted(() => ({
  call: null as null | ((action: string, input: unknown) => Promise<unknown>),
  heard: new Map<string, Set<(v: unknown) => void>>(), params: {} as Record<string, unknown>, title: [] as unknown[], ticks: new Set<() => void>(), apps: [] as { id: string; enabled?: boolean }[],
}));
vi.mock("@mini/sdk", async (orig) => {
  const call = (action: string, input: unknown): Promise<unknown> => shell.call?.(action, input) ?? Promise.reject(new Error("No host"));
  const on = (name: string, f: (v: unknown) => void) => { const set = shell.heard.get(name) ?? new Set(); shell.heard.set(name, set.add(f)); return () => set.delete(f); };
  return {
    ...await orig<typeof import("@mini/sdk")>(),
    mini: {
      call, typed: () => ({ call }), request: () => Promise.resolve(shell.apps), ui: { setTitle: (...t: unknown[]) => { shell.title = t; } }, app: { id: "dev.mini.sharedcosts" }, get view() { return { params: shell.params }; },
      on, onResync: (f: () => void) => on("resync", f), onActive: (f: (v: unknown) => void) => on("active", f), activeInterval: (f: () => void) => { shell.ticks.add(f); return () => shell.ticks.delete(f); },
    },
  };
});
import { App } from "../src/App";
import { spendingBeside } from "./neighbour";

let host: TestHost, spending: ReturnType<typeof spendingBeside>, restore: () => void, root: HTMLElement;
const settle = async (ms = 0): Promise<void> => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const run = (action: string, input: object): Promise<unknown> => host.run(worker, `sharedcosts.${action}.v1` as keyof typeof worker, input as never);
async function open(params: Record<string, unknown> = {}): Promise<void> { shell.params = params; await act(async () => { render(<App />, root); }); await settle(); }
const all = <T extends HTMLElement>(q: string): T[] => [...document.querySelectorAll<T>(q)];
const nameOf = (e: HTMLElement): string => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").replace(/\s+/g, " ").trim();
function control(name: string | RegExp, q = "button,input,textarea,select"): HTMLElement {
  const [first] = all(q).filter((e) => !e.hidden && (typeof name === "string" ? nameOf(e) === name : name.test(nameOf(e))));
  if (!first) throw new Error(`No control “${name}”. There are: ${all(q).map(nameOf).join(" | ")}`);
  return first;
}
const press = async (name: string | RegExp, q?: string): Promise<void> => { const b = control(name, q); b.focus(); await act(async () => { b.click(); }); await settle(); };
/** A press on a chip or button inside one part of the form. */
const pressIn = async (part: string, name: string): Promise<void> => { const b = all(`[data-at="${part}"] button`).find((x) => nameOf(x) === name); if (!b) throw new Error(`No “${name}” in ${part}`); await act(async () => { b.click(); }); await settle(); };
const boxes = () => vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
beforeEach(() => {
  spending = spendingBeside(); shell.apps = [];
  host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10), actions: spending.actions });
  restore = host.clock.install();
  shell.call = async (action, input) => { const out = await host.run(worker, action as keyof typeof worker, input as never); host.clock.advance(10); return out; };
  shell.heard.clear();
  shell.ticks.clear();
  boxes();
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); document.body.replaceChildren(); restore(); vi.restoreAllMocks(); });

const goa = async (people = ["Ana", "Ben", "Carla"], name = "Goa"): Promise<string> => ((await run("group.add", { name, people, currency: "INR" })) as { group: { id: string } }).group.id;

it("hands the keyboard on when Everyone and Share the rest equally go", async () => {
  const id = await goa();
  await run("cost.add", { group: id, what: "Taxi", amount: 90, paidBy: "Ana" });
  await open({ group: id });
  if (!all("h1[tabindex]").length) await press(/^Goa/);
  await press("Add cost");
  await pressIn("for", "Ben");
  const everyone = all('[data-at="for"] button').find((b) => nameOf(b) === "Everyone");
  everyone?.focus();
  await act(async () => { everyone?.click(); });
  await settle();
  expect(everyone?.isConnected).toBe(false);
  expect(document.activeElement?.closest('[data-at="for"]')).not.toBeNull();
});

it("goes on to the next payment also in a group that was new when it was opened", async () => {
  const id = await goa();
  await open({ group: id });
  if (!all("h1[tabindex]").length) await press(/^Goa/);
  await run("cost.add", { group: id, what: "Taxi", amount: 90, paidBy: "Ana" });
  for (const f of shell.heard.get("storage.changed") ?? []) f({ appId: "dev.mini.sharedcosts" });
  await settle(200);
  const paid = all(".pay button");
  expect(paid.length).toBeGreaterThan(1);
  await press(nameOf(paid[0] as HTMLElement));
  await settle(20);
  expect(nameOf(document.activeElement as HTMLElement)).toMatch(/^Paid:/);
});

it("shows the Delete key beside Delete in an entry's menu", async () => {
  const id = await goa();
  await run("cost.add", { group: id, what: "Taxi", amount: 90, paidBy: "Ana" });
  await open({ group: id });
  if (!all("h1[tabindex]").length) await press(/^Goa/);
  await press("More for Taxi");
  expect(all('[role=menuitem][aria-keyshortcuts="Delete"]')).toHaveLength(1);
});

it("the groups are one stop for Tab, with the arrows, Home and End between them", async () => {
  for (const name of ["Goa", "Flat", "Picnic"]) await goa(["Ana", "Ben"], name);
  await open();
  const rows = () => all("[data-group] button"), key = async (k: string) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
  expect(rows()).toHaveLength(3);
  expect(rows().filter((b) => b.tabIndex === 0)).toEqual([rows()[0]]);
  rows()[0]?.focus();
  await key("ArrowDown");
  expect(document.activeElement).toBe(rows()[1]);
  await key("End");
  expect(document.activeElement).toBe(rows()[2]);
  expect(rows().filter((b) => b.tabIndex === 0)).toEqual([rows()[2]]);
  await key("Home");
  expect(document.activeElement).toBe(rows()[0]);
});

it("goes on to the first cost when the only group is deleted", async () => {
  const id = await goa();
  await open({ group: id });
  if (!all("h1[tabindex]").length) await press(/^Goa/);
  // The list is read again a moment after the group is put away: until then the group is still counted.
  const call = shell.call;
  shell.call = async (action, input) => { const out = await call?.(action, input); if (action === "sharedcosts.groups.list.v1") await new Promise((r) => setTimeout(r, 40)); return out; };
  await press("More");
  await press(/^Delete group/, "button,[role=menuitem]");
  await settle(120);
  expect(nameOf(document.activeElement as HTMLElement)).toBe("Shared with");
  expect(document.activeElement?.isConnected).toBe(true);
});
