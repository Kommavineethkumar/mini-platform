// @vitest-environment happy-dom
// Builder's storage failing is said where the person is, on Start and on the working screen: that the latest changes are only in
// this window, or that the list could not be read, never that there are no apps.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import { type KvLike, Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";

const header: AppHeader = { name: "Tally", description: "", icon: "check", permissions: [] };
const page = '<!doctype html><html lang="en"><head><title>Tally</title></head><body><h1>Tally</h1></body></html>';

let root: HTMLElement;
let mem: Map<string, unknown>;
let broken: { read: boolean; write: boolean };
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); mem = new Map(); broken = { read: false, write: false }; });
afterEach(() => { act(() => render(null, root)); root.remove(); });

const kv: KvLike = {
  get: async (k) => { if (broken.read) throw new Error("storage is busy"); return mem.get(k); },
  set: async (k, v) => { if (broken.write) throw new Error("The value is too large."); mem.set(k, structuredClone(v)); },
};
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const press = async (name: string) => {
  const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent?.trim()) === name);
  if (!b) throw new Error(`No ${name}`);
  await act(async () => { b.click(); });
  await settle();
};
const banners = () => [...root.querySelectorAll(".mini-banner")].map((b) => b.textContent);

async function open(store: Store, initial: Draft) {
  const host: Host = {
    store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    model: { complete: async function* () { yield { type: "done" as const }; }, catalog: async () => ({ access: "none" as const }) },
  };
  await act(async () => { render(h(App, { initial, host }), root); });
  await settle();
}
async function keptApp(store: Store): Promise<Draft> {
  const d = { ...withApp(await store.create("Tally"), await commit(undefined, { html: page, header, ask: "A tally", status: "done", at: 1 })), name: "Tally" };
  await store.save(d);
  return d;
}

describe("when a change can't be saved", () => {
  it("the working screen says so in place of its other notices, and Try again saves it", async () => {
    const store = new Store(kv);
    const d = await keptApp(store);
    await open(store, d);
    // With no model an app still works, so nothing is announced: the box says what asking needs.
    expect(banners()).toHaveLength(0);
    expect(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ask for a change"]')?.placeholder).toContain("Choose a model");
    broken.write = true;
    await act(async () => { await store.save({ ...d, name: "Tally two" }); });
    expect(banners()).toHaveLength(1);
    expect(banners()[0]).toContain("Your latest changes aren't saved.");
    expect(banners()[0]).toContain("The value is too large. Keep Builder open so you don't lose them.");
    await press("Try again");
    expect(banners()[0]).toContain("Your latest changes still aren't saved.");
    broken.write = false;
    await press("Try again");
    expect(banners()).toHaveLength(0);
    expect((await new Store(kv).projects()).map((p) => p.name)).toEqual(["Tally two"]);
  });
});

describe("when the apps can't be read", () => {
  it("Start does not say that there are none, and Try again brings them", async () => {
    await keptApp(new Store(kv));
    broken.read = true;
    const store = new Store(kv);
    await open(store, await store.open());
    expect(banners()).toHaveLength(1);
    expect(banners()[0]).toContain("Builder can't read your apps right now.");
    expect(banners()[0]).toContain("Storage is busy. Nothing was deleted.");
    expect(root.textContent).not.toContain("Apps you make are kept here");
    broken.read = false;
    await press("Try again");
    expect(banners()[0]).toContain("Builder needs a model");
    expect(root.querySelector(".bd-app-name")?.textContent).toBe("Tally");
  });

  it("with storage working and no apps, the usual line shows", async () => {
    const store = new Store(kv);
    await open(store, await store.open());
    expect(root.textContent).toContain("Apps you make are kept here");
    expect(banners().join()).not.toContain("can't read");
  });
});
