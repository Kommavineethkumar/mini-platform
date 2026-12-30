// @vitest-environment happy-dom
// The other ways to begin (Labs: Set up by talking, From a sentence, Rapid, Fan out) are on Start, where a new app begins, while
// their switches are on. Each works on a new project of its own: the app that was open is left as it was, and nothing is kept of a
// way that is closed before it made something.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import { Store } from "../src/core/persist";
import { App, type Host } from "../src/ui/App";

const html = (name: string) => `<!doctype html><html lang="en"><head><title>${name}</title></head><body><h1>${name}</h1></body></html>`;
const header = (name: string): AppHeader => ({ name, description: "", icon: "check", permissions: [] });
let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

const wait = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const find = (name: string) => [...root.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const click = async (name: string) => {
  const b = find(name);
  if (!b) throw new Error(`No ${name}`);
  await act(async () => { b.click(); });
  await wait();
};
const WAYS = ["Set up by talking", "From a sentence", "Rapid", "Fan out"];

/** Builder with one app, Alpha, on Start. */
async function builder(settings: Record<string, unknown>) {
  const mem = new Map<string, unknown>(), kv = { get: async (k: string) => mem.get(k), set: async (k: string, v: unknown) => { mem.set(k, structuredClone(v)); } };
  const store = new Store(kv), d = await store.create("Alpha");
  await store.save({ ...withApp(d, await commit(undefined, { html: html("Alpha"), header: header("Alpha"), ask: "make Alpha", status: "done", reply: "", at: 1 })), name: "Alpha" });
  let tell: (s: Record<string, unknown>) => void = () => {};
  const host: Host = {
    store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    model: { complete: async function* () { yield { type: "done" as const }; }, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) },
    settings: () => settings, onSettings: (f) => { tell = f; },
  };
  await act(async () => { render(h(App, { initial: await store.open(), host }), root); });
  await wait();
  if (!root.querySelector(".bd-start")) await click("Apps");
  const projects = () => mem.get("builder:projects:v2") as { id: string; name: string }[];
  return { projects, kept: () => mem.get(`builder:project:${projects()[0]?.id}`), tell: (s: Record<string, unknown>) => tell(s) };
}

it("offers each way on Start while its switch is on, and none with them off", async () => {
  const { tell } = await builder({});
  expect(WAYS.filter(find)).toEqual([]);
  await act(async () => { tell({ labsRapid: true, labsSetupTalk: true }); });
  expect(WAYS.filter(find)).toEqual(["Set up by talking", "Rapid"]);
  await act(async () => { tell({}); });
  expect(WAYS.filter(find)).toEqual([]);
});

it.each(WAYS)("%s opens from Start, and closed again it leaves Start and the apps as they were", async (way) => {
  const { projects, kept } = await builder({ labsSetupTalk: true, labsSentenceApp: true, labsRapid: true, labsFanOut: true });
  const before = structuredClone(projects()), app = structuredClone(kept());
  const page = () => root.querySelector<HTMLElement>(`section[aria-label="${way === "From a sentence" ? "From sentence to app" : way}"]`);
  for (let times = 0; times < 2; times++) {
    await click(way);
    await vi.waitFor(() => expect(page()).toBeTruthy());
    expect(root.querySelector(".bd-start")).toBeNull();
    await act(async () => { page()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await wait(600); // longer than a save waits
    expect(root.querySelector(".bd-start")).toBeTruthy();
    expect(projects()).toEqual(before);
    expect(kept()).toEqual(app);
  }
});

it.each(WAYS)("%s turned off in Labs while it is open leads back to Start, with the apps as they were", async (way) => {
  const { projects, kept, tell } = await builder({ labsSetupTalk: true, labsSentenceApp: true, labsRapid: true, labsFanOut: true });
  const before = structuredClone(projects()), app = structuredClone(kept());
  await click(way);
  await vi.waitFor(() => expect(root.querySelector(`section[aria-label="${way === "From a sentence" ? "From sentence to app" : way}"]`)).toBeTruthy());
  await act(async () => { tell({}); });
  await wait(600);
  expect(root.querySelector(".bd-start")).toBeTruthy();
  expect(projects()).toEqual(before);
  expect(kept()).toEqual(app);
});
