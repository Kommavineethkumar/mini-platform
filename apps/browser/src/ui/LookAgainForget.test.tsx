// Look again (Labs): "Forget what Mini saw" on the History page. Hidden with the switch off; on, it says how many pages are kept
// and forgets them all after a confirmation that it can't be undone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings, type TabsState } from "../core/types";
import type { SnapshotKv } from "../core/lookAgain";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const tabs = signal<TabsState>({ tabs: [], groups: [], activeId: null, rev: 0 });
const ready = signal(true);
vi.mock("../state", () => ({ settings, tabs, ready }));
const workspace = vi.hoisted(() => ({ workspace:"first-workspace" }));
vi.mock("../mini", () => ({ mini: { kv: {}, context:workspace } }));

const { LookAgainForget } = await import("./LookAgainForget");
const L = await import("../lookAgain");

function memKv() {
  const m = new Map<string, unknown>();
  const kv: SnapshotKv & { m: Map<string, unknown> } = {
    m,
    async get<T>(k: string) { return m.get(k) as T | undefined; },
    async set(k, v) { m.set(k, v); },
    async delete(k) { m.delete(k); },
    async list(prefix = "") { return [...m.keys()].filter((k) => k.startsWith(prefix)); },
  };
  return kv;
}

let root: HTMLElement;
let kv: ReturnType<typeof memKv>;
const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const show = async () => { await act(async () => { render(h(LookAgainForget, {}), root); }); await settle(); };
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
const press = async (name: string) => { await act(async () => { button(name)!.click(); }); await settle(); };

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  workspace.workspace = "first-workspace";
  kv = memKv();
  L.resetSnapshotsForTests(kv);
  settings.value = { ...DEFAULT_SETTINGS };
});
afterEach(() => { render(null, root); root.remove(); });

it("shows nothing with the switch off", async () => {
  await show();
  expect(root.innerHTML).toBe("");
});

describe("with the switch on", () => {
  beforeEach(async () => {
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
    await L.snapshots().record({ url: "https://a.example/1", text: "one" });
    await L.snapshots().record({ url: "https://a.example/2", text: "two" });
  });

  it("says how many pages are kept and forgets them after a confirmation", async () => {
    await show();
    expect(root.textContent).toContain("keeps the text of 2 pages on this device for up to 30 days");
    await press("Forget what Mini saw");
    expect(root.textContent).toContain("can’t be undone");
    expect(kv.m.size).toBeGreaterThan(0);
    await press("Forget");
    expect(kv.m.size).toBe(0);
    expect(root.querySelector("[role=status]")?.textContent).toContain("forgot");
    expect(root.textContent).toContain("0 pages");
  });

  it("lists the sites never kept, takes one off on request, and Forget leaves the list alone", async () => {
    await kv.set("browser.lookAgainNever", { v: 1, hosts: ["fern.example", "bank-news.example"] });
    await show();
    const group = root.querySelector("[role=group]");
    expect(group?.getAttribute("aria-label")).toBe("Sites Mini never keeps");
    expect(group?.textContent).toContain("fern.example");
    await press("Forget what Mini saw");
    await press("Forget");
    expect(kv.m.get("browser.lookAgainNever")).toEqual({ v: 1, hosts: ["fern.example", "bank-news.example"] });
    const remove = root.querySelector<HTMLButtonElement>("button[aria-label='Keep pages from fern.example again']")!;
    await act(async () => { remove.click(); });
    await settle();
    expect(kv.m.get("browser.lookAgainNever")).toEqual({ v: 1, hosts: ["bank-news.example"] });
    expect(root.querySelector("[role=group]")?.textContent).not.toContain("fern.example");
  });

  it("lists the sites signed in to through Mini apart from the never-store list, and keeps one again on request", async () => {
    await kv.set("browser.lookAgainNever", { v: 1, hosts: ["fern.example"] });
    await kv.set("browser.lookAgainSignedIn", { v: 1, sites: [{ host: "paper.example", at: Date.now() }] });
    await show();
    expect(root.textContent).toContain("sites you signed in to, or sites you chose not to keep");
    expect(root.textContent).toContain("Signed in, not kept:");
    const groups = [...root.querySelectorAll("[role=group], fieldset")];
    expect(groups.map((g) => g.getAttribute("aria-label"))).toEqual(["Sites Mini never keeps", "Sites you signed in to, not kept"]);
    expect(groups[0]?.textContent).not.toContain("paper.example");
    expect(groups[1]?.textContent).toContain("paper.example");
    expect(groups[1]?.textContent).not.toContain("fern.example");
    await press("Forget what Mini saw");
    await press("Forget");
    expect(kv.m.get("browser.lookAgainSignedIn")).toBeDefined();
    const remove = root.querySelector<HTMLButtonElement>("button[aria-label='Keep pages from paper.example again, although you signed in']");
    await act(async () => { remove?.click(); });
    await settle();
    expect(kv.m.get("browser.lookAgainSignedIn")).toEqual({ v: 1, sites: [] });
    expect(root.querySelectorAll("[role=group], fieldset")).toHaveLength(1);
    expect(kv.m.get("browser.lookAgainNever")).toEqual({ v: 1, hosts: ["fern.example"] });
  });

  it("says which sites were signed in to on their own page and which through Mini", async () => {
    await kv.set("browser.lookAgainSignedIn", { v: 1, sites: [{ host: "paper.example", at: Date.now(), by: "page" }, { host: "fern.example", at: Date.now() - 1 }] });
    await show();
    const chips = [...root.querySelectorAll<HTMLElement>("fieldset [title]")].filter((c) => c.tagName !== "BUTTON");
    expect(chips.map((c) => c.getAttribute("title"))).toEqual([
      "You signed in on paper.example's own sign-in form. Mini keeps only the site's name, never the login.",
      "You signed in to fern.example with a saved login or the sign-in dialog. Mini keeps only the site's name, never the login.",
    ]);
  });

  it("keeps both site choices when two chips are removed before repaint", async () => {
    const key = "browser.lookAgainNever";
    await kv.set(key, { v: 1, hosts: ["one.example", "two.example", "private.example"] });
    await show();
    const one = root.querySelector<HTMLButtonElement>("button[aria-label='Keep pages from one.example again']");
    const two = root.querySelector<HTMLButtonElement>("button[aria-label='Keep pages from two.example again']");
    if (!one || !two) throw new Error("Missing site choices");
    await act(() => { one.click(); two.click(); });
    await settle();
    expect(kv.m.get(key)).toEqual({ v: 1, hosts: ["private.example"] });
    expect(root.querySelector('[role="group"]')?.textContent).not.toMatch(/one\.example|two\.example/);
  });

  it("keeps an exclusion from another view when saving against a changed list", async () => {
    const key = "browser.lookAgainNever";
    await kv.set(key, { v: 1, hosts: ["one.example", "private.example"] });
    const compareExchange = vi.fn(async (k: string, expected: unknown, next: unknown) => {
      if (k !== key) throw new Error("Unexpected preference key");
      if (compareExchange.mock.calls.length === 1) {
        await kv.set(key, { v: 1, hosts: ["one.example", "private.example", "other-view.example"] });
      }
      if (JSON.stringify(kv.m.get(k)) !== JSON.stringify(expected)) return false;
      await kv.set(k, next);
      return true;
    });
    kv.compareExchange = compareExchange;
    await show();
    const remove = root.querySelector<HTMLButtonElement>("button[aria-label='Keep pages from one.example again']");
    if (!remove) throw new Error("Missing site choice");
    await act(() => { remove.click(); });
    await settle();
    expect(kv.m.get(key)).toEqual({ v: 1, hosts: ["private.example", "other-view.example"] });
    expect(compareExchange).toHaveBeenCalledTimes(2);
  });

  it("does not restore an older site list after a confirmed Never keep choice", async () => {
    const key = "browser.lookAgainNever";
    await kv.set(key, { v: 1, hosts: ["original.example"] });
    await show();
    const get = kv.get.bind(kv);
    let release = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    let holdNext = true;
    kv.get = async <T,>(k: string) => {
      const value = await get<T>(k);
      if (k === key && holdNext) {
        holdNext = false;
        await held;
      }
      return value;
    };
    const old = L.loadNeverList();
    await Promise.resolve();
    await act(async () => { await L.neverKeepSite("fixture-tab", "https://private.example/report"); });
    expect(kv.m.get(key)).toEqual({ v: 1, hosts: ["private.example", "original.example"] });
    let delivered: string[] = [];
    await act(async () => { release(); delivered = await old; });
    expect(delivered).toEqual(["private.example", "original.example"]);
    expect(root.querySelector('[role="group"]')?.textContent).toContain("private.example");
    expect(await L.snapshots().record({ url: "https://private.example/report", text: "Synthetic page" })).toBe(false);
  });

  it("explains a failed History site preference change and permits only one deliberate retry", async () => {
    const key = "browser.lookAgainNever";
    await kv.set(key, { v: 1, hosts: ["fern.example", "private.example"] });
    const write = vi.spyOn(kv, "set").mockRejectedValueOnce(new Error("save unavailable"));
    await show();
    const remove = () => root.querySelector<HTMLButtonElement>("button[aria-label='Keep pages from fern.example again']");
    const original = remove();
    if (!original) throw new Error("Missing site choice");
    await act(() => { original.click(); original.click(); });
    await settle();
    expect(root.querySelector('[role="alert"]')?.textContent ?? "").toContain("fern.example");
    expect(write).toHaveBeenCalledTimes(1);
    expect(kv.m.get(key)).toEqual({ v: 1, hosts: ["fern.example", "private.example"] });
    const retry = remove();
    if (!retry) throw new Error("Missing site retry");
    await act(() => { retry.click(); retry.click(); });
    await settle();
    expect(write).toHaveBeenCalledTimes(2);
    expect(kv.m.get(key)).toEqual({ v: 1, hosts: ["private.example"] });
    expect(remove()).toBeNull();
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it("does not forget after Cancel and claims a fresh confirmation only once", async () => {
    const forget = vi.spyOn(L.snapshots(), "forgetAll");
    try {
      await show();
      await press("Forget what Mini saw");
      const cancel = button("Cancel"), stale = button("Forget");
      if (!cancel || !stale) throw new Error("Missing Forget review controls");
      await act(() => { cancel.click(); stale.click(); });
      await settle();
      expect(forget).not.toHaveBeenCalled();
      expect(await L.snapshots().count()).toBe(2);
      await press("Forget what Mini saw");
      const fresh = button("Forget");
      if (!fresh) throw new Error("Missing fresh Forget review");
      await act(() => { fresh.click(); fresh.click(); });
      await settle();
      expect(forget).toHaveBeenCalledTimes(1);
      expect(await L.snapshots().count()).toBe(0);
    } finally {
      forget.mockRestore();
    }
  });

  it("does not delete through a Forget confirmation from the previous workspace", async () => {
    const forget = vi.spyOn(L.snapshots(), "forgetAll");
    try {
      await show();
      await press("Forget what Mini saw");
      const stale = must(button("Forget"));
      workspace.workspace = "another-workspace";
      await act(() => { stale.click(); });
      await settle();
      expect(forget).not.toHaveBeenCalled();
      expect(await L.snapshots().count()).toBe(2);
      await press("Forget what Mini saw");
      await press("Forget");
      expect(forget).toHaveBeenCalledExactlyOnceWith("another-workspace");
      expect(await L.snapshots().count()).toBe(0);
    } finally { forget.mockRestore(); }
  });

  it("does not delete in a new workspace after the old workspace list resolves", async () => {
    await show();
    await press("Forget what Mini saw");
    const list = kv.list.bind(kv);
    const remove = kv.delete.bind(kv);
    let finish!: () => void;
    const held = new Promise<void>(resolve => { finish = resolve; });
    let progress!: () => void;
    const listed = new Promise<void>(resolve => { progress = resolve; });
    kv.list = async (prefix, expected) => {
      expect(expected).toBe("first-workspace");
      const keys = await list(prefix);
      progress();
      await held;
      return keys;
    };
    const deletes = vi.fn(async (key:string, expected?:string) => {
      if (expected && expected !== workspace.workspace) throw new Error("Fixture workspace changed");
      await remove(key);
    });
    kv.delete = deletes;
    const batch = vi.fn(async (keys: string[]) => { for (const key of keys) await remove(key); });
    kv.deleteMany = batch;
    try {
      await act(() => { must(button("Forget")).click(); });
      await listed;
      workspace.workspace = "another-workspace";
    } finally { finish(); kv.list = list; }
    await settle();
    expect(batch).not.toHaveBeenCalled();
    expect(deletes.mock.calls).toHaveLength(1);
    expect(deletes.mock.calls[0]?.[1]).toBe("first-workspace");
    expect(await L.snapshots().count()).toBe(2);
    expect(root.textContent).not.toContain("Mini forgot");
  });

  it("Cancel keeps everything", async () => {
    await show();
    await press("Forget what Mini saw");
    await press("Cancel");
    expect(await L.snapshots().count()).toBe(2);
  });
});

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };
