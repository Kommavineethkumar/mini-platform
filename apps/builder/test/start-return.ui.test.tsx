// @vitest-environment happy-dom
// Leaving Start and coming back: what the person set up there is still there. In Mini, Builder's page has no localStorage to
// lean on (a sealed frame), so these run with one that refuses, as it does there.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import { Store } from "../src/core/persist";
import { NO_PREFS, readStartPrefs, withPin } from "../src/core/startPrefs";
import { App, type Host } from "../src/ui/App";

const html = (name: string) => `<!doctype html><html lang="en"><head><title>${name}</title></head><body><h1>${name}</h1></body></html>`;
const header = (name: string): AppHeader => ({ name, description: "", icon: "check", permissions: [] });

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  const refuse = () => { throw new DOMException("The document is sandboxed", "SecurityError"); };
  vi.stubGlobal("localStorage", { getItem: refuse, setItem: refuse, removeItem: refuse });
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.unstubAllGlobals(); });

const wait = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`No ${what}`);
  return v;
}
const button = (name: string) => need([...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name), name);
const click = async (name: string) => { await act(async () => { button(name).click(); }); await wait(); };
const names = () => [...root.querySelectorAll(".bd-app-name")].map((n) => n.textContent);
const openCard = async (name: string) => {
  await act(async () => { need([...root.querySelectorAll<HTMLElement>(".bd-app-open")].find((b) => b.querySelector(".bd-app-name")?.textContent === name), name).click(); });
  await wait();
};

/** Builder in Mini with four apps, on Start. `mem` is Builder's storage, which a second window shares. */
async function builder(mem = new Map<string, unknown>(), more: Partial<Host> = {}) {
  const kv = { get: async (k: string) => mem.get(k), set: async (k: string, v: unknown) => { mem.set(k, structuredClone(v)); } };
  const store = new Store(kv);
  if (mem.size === 0) {
    for (const n of ["Alpha", "Beta", "Gamma", "Delta"]) {
      const d = await store.create(n);
      await store.save({ ...withApp(d, await commit(undefined, { html: html(n), header: header(n), ask: `make ${n}`, status: "done", reply: "", at: 1 })), name: n });
    }
  }
  const host: Host = {
    store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    model: { complete: async function* () { yield { type: "done" as const }; }, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) },
    settings: () => ({}),
    startPrefs: { get: () => kv.get("prefs"), set: (v) => kv.set("prefs", v) },
    ...more,
  };
  await act(async () => { render(h(App, { initial: await store.open(), host }), root); });
  await wait();
  if (!root.querySelector(".bd-start")) await click("Apps");
  return { mem, host };
}
const restart = () => act(async () => { render(null, root); });

describe("Your apps keeps its order and pins", () => {
  it("tells Mini which app is open, by its id and name, and none on Start", async () => {
    const besideItem = vi.fn(() => () => {}), { mem } = await builder(new Map(), { besideItem });
    expect(besideItem).toHaveBeenLastCalledWith(null);
    await openCard("Delta");
    await wait(350);
    const delta = need((mem.get("builder:projects:v2") as { id: string; name: string }[]).find((p) => p.name === "Delta"), "Delta");
    expect(besideItem).toHaveBeenLastCalledWith({ kind: "app", id: delta.id, title: "Delta" });
  });

  it("after an app was opened, and after Builder was closed", async () => {
    const { mem } = await builder();
    await click("A–Z");
    await click("More for Gamma");
    await click("Pin to top");
    await openCard("Delta");
    await click("Apps");
    // The open app is always first; then the pin, then A to Z.
    expect(names()).toEqual(["Delta", "Gamma", "Alpha", "Beta"]);
    await restart();
    await builder(mem);
    expect(names()).toEqual(["Delta", "Gamma", "Alpha", "Beta"]);
    await click("More for Gamma");
    await click("Unpin");
    expect(names()).toEqual(["Delta", "Alpha", "Beta", "Gamma"]);
  });

  it("a pin made in another window meanwhile is not lost", async () => {
    const { mem } = await builder();
    const other = [...(mem.get("builder:projects:v2") as { id: string; name: string }[])].find((p) => p.name === "Alpha");
    mem.set("prefs", withPin(NO_PREFS, need(other, "Alpha").id, true));
    await click("More for Gamma");
    await click("Pin to top");
    expect(readStartPrefs(mem.get("prefs")).pins).toHaveLength(2);
    expect(root.querySelectorAll(".bd-app-pin")).toHaveLength(2);
  });

  it("storage holding anything else reads as no choice", () => {
    for (const raw of [null, undefined, "name", [], { order: 3, pins: "a" }]) expect(readStartPrefs(raw)).toEqual(NO_PREFS);
    expect(readStartPrefs({ order: "name", pins: ["a", 2] })).toEqual({ order: "name", pins: ["a"] });
  });
});

const box = () => need(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Describe your app"]'), "describe box");
const type = (value: string) => act(async () => { box().value = value; box().dispatchEvent(new Event("input", { bubbles: true })); });

describe("Start's box keeps what was typed", () => {
  it("while the person looks at another app", async () => {
    await builder();
    await type("A log of who has the van keys");
    await openCard("Beta");
    expect(root.querySelector(".bd-start")).toBeNull();
    await click("Apps");
    expect(box().value).toBe("A log of who has the van keys");
  });

  it("but not once an app is made from it, nor words that were cleared", async () => {
    await builder();
    await type("A log of who has the van keys");
    await click("Make it");
    await click("Apps");
    expect(box().value).toBe("");
    await type("Something else");
    await type("");
    await openCard("Beta");
    await click("Apps");
    expect(box().value).toBe("");
  });
});

/** Builder's own storage for words that are not sent, as Mini gives it. */
const typedIn = (mem: Map<string, unknown>): Partial<Host> => ({ typedWords: { get: async () => mem.get("typed"), set: async (b) => { mem.set("typed", structuredClone(b)); } } });
const field = (label: string) => need([...root.querySelectorAll<HTMLInputElement>("input")].find((i) => (i.getAttribute("aria-label") ?? i.labels?.[0]?.textContent) === label), label);
const fill = (label: string, value: string) => act(async () => { field(label).value = value; field(label).dispatchEvent(new Event("input", { bubbles: true })); });

describe("After Mini was closed", () => {
  it("a sentence that was sent is there again when Mini closed before its app was kept", async () => {
    const mem = new Map<string, unknown>();
    const { host } = await builder(mem, typedIn(mem));
    // Storage that takes its time, as over a slow line.
    host.store.create = () => new Promise(() => {});
    await type("A log of who has the van keys");
    await click("Make it");
    await restart();
    await wait();
    await builder(mem, typedIn(mem));
    expect(box().value).toBe("A log of who has the van keys");
  });

  it("Start's description is there again, until it is sent", async () => {
    const mem = new Map<string, unknown>();
    await builder(mem, typedIn(mem));
    await type("A log of who has the van keys"); await wait(700); await restart();
    await builder(mem, typedIn(mem));
    expect(box().value).toBe("A log of who has the van keys");
    await click("Make it"); await wait();
    expect(mem.get("typed")).toEqual({});
  });

  it("each app has the change that was being written for it", async () => {
    const mem = new Map<string, unknown>(), chat = () => need([...root.querySelectorAll<HTMLTextAreaElement>("textarea")][0], "chat box");
    await builder(mem, typedIn(mem));
    await openCard("Beta");
    await act(async () => { chat().value = "Add a search"; chat().dispatchEvent(new Event("input", { bubbles: true })); }); await wait(700); await restart();
    await builder(mem, typedIn(mem));
    expect(box().value).toBe("");
    await openCard("Beta"); expect(chat().value).toBe("Add a search");
    await click("Apps"); await openCard("Gamma"); expect(chat().value).toBe("");
  });

  it("the form of your own list is filled in as it was, and empty once the app is made", async () => {
    const mem = new Map<string, unknown>();
    await builder(mem, typedIn(mem));
    await click("Or start with your own list"); await fill("What is it a list of?", "Plants"); await wait(700); await restart();
    await builder(mem, typedIn(mem));
    await click("Or start with your own list"); expect(field("What is it a list of?").value).toBe("Plants");
    await click("Make the app"); await wait(100); await click("Apps");
    await click("Or start with your own list"); expect(field("What is it a list of?").value).toBe("");
  });

  it("works as before when nothing can be kept", async () => {
    const no = async () => { throw new Error("Mini could not save because the disk is full."); };
    await builder(new Map(), { typedWords: { get: no, set: no } });
    await type("A log"); await wait(700); await openCard("Beta"); await click("Apps");
    expect(box().value).toBe("A log");
  });
});
