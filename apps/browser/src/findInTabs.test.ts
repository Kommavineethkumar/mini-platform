import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const evalIn = vi.hoisted(() => vi.fn<(id: string, script: string) => Promise<unknown>>());
vi.mock("./pages", async (orig) => ({ ...(await orig<typeof import("./pages")>()), evalIn }));

import { openTabSearch } from "./findInTabs";
import { TAB_READ_MS } from "./core/findInTabs";
import { mini, ready } from "./mini";
import { mode, owners, pages } from "./pages";
import { tabs } from "./state";
import type { Tab } from "./core/types";

const tab = (id: string, extra: Partial<Tab> = {}): Tab => ({ id, url: `https://${id}.example/`, title: id, pinned: false, private: false, agent: false, lastActive: 1, ...extra });
const open = (...list: Tab[]) => { tabs.value = { ...tabs.peek(), tabs: list, activeId: list[0]?.id ?? null }; };
const load = (...ids: string[]) => { pages.value = Object.fromEntries(ids.map((id) => [id, { wvId: `wv-${id}`, loading: false }])); };
const tick = () => new Promise((r) => setTimeout(r, 0));
const before = { tabs: tabs.peek(), mode: mode.peek() };

beforeEach(async () => { await ready(); mode.value = "native"; owners.value = {}; evalIn.mockReset().mockResolvedValue({ text: "the word is here" }); });
afterEach(() => { vi.useRealTimers(); pages.value = {}; tabs.value = before.tabs; mode.value = before.mode; });

describe("reading the tabs", () => {
  it("reads each loaded tab once, and only after there is something to look for", async () => {
    open(tab("a"), tab("b")); load("a", "b");
    const s = openTabSearch();
    expect(evalIn).not.toHaveBeenCalled();
    s.start(); s.start(); await tick();
    expect(evalIn.mock.calls.map((c) => c[0]).sort()).toEqual(["a", "b"]);
    expect(s.answers.value.get("a")).toMatchObject({ text: "the word is here" });
    s.stop();
    expect(s.answers.value.size).toBe(0);
  });

  it("never runs a script in a private tab, an agent's tab, or a tab that is asleep, snoozed or not loaded", async () => {
    open(tab("a"), tab("p", { private: true }), tab("g", { agent: true }), tab("s", { sleeping: true }), tab("z", { snoozedUntil: Date.now() + 1e6 }), tab("cold"));
    load("a", "p", "g", "s", "z");
    const s = openTabSearch();
    s.start(); await tick();
    expect(evalIn.mock.calls.map((c) => c[0])).toEqual(["a"]);
    expect(s.plan).toMatchObject({ snoozed: 1, hasPrivate: true, hasAgent: true });
    s.stop();
  });

  it("asks the rule again at the moment of reading: a tab closed or handed to an agent meanwhile is left alone", async () => {
    open(tab("a"), tab("b"), tab("c")); load("a", "b", "c");
    const s = openTabSearch();
    open(tab("a"), tab("b", { agent: true }));
    s.start(); await tick();
    expect(evalIn.mock.calls.map((c) => c[0])).toEqual(["a"]);
    expect(s.answers.value.get("b")).toBe("none");
    s.stop();
  });

  it("does not read a planned page after the URL, view, sleeping or snoozed state changed", async () => {
    open(tab("a"), tab("b"), tab("c"), tab("d"), tab("e"));
    load("a", "b", "c", "d", "e");
    const s = openTabSearch();
    open(tab("a"), tab("b", { url: "https://replacement.example/" }), tab("c", { sleeping: true }), tab("d", { snoozedUntil: Date.now() + 1e6 }), tab("e"));
    owners.value = { e: { instance: "some-other-view", at: Date.now() } };
    s.start(); await tick();
    expect(evalIn.mock.calls.map(([id]) => id)).toEqual(["a"]);
    expect(s.answers.value.get("a")).toMatchObject({ text: "the word is here" });
    for (const id of ["b", "c", "d", "e"]) expect(s.answers.value.get(id)).toBe("none");
    s.stop();
  });

  it("retires old loaded replies and already-found rows without reading a replacement document", async () => {
    open(tab("a"), tab("b"), tab("nap", { sleeping: true }));
    load("a", "b");
    let late!: (v: unknown) => void;
    evalIn.mockImplementation((id) => id === "a" ? new Promise((resolve) => { late = resolve; }) : Promise.resolve({ text: "ready" }));
    const s = openTabSearch(); s.start(); await tick();
    expect(s.answers.value.get("b")).toMatchObject({ text: "ready" });
    pages.value = { ...pages.peek(), a: { wvId: "wv-a", loading: true, loadStart: 2 } };
    open(tab("a"), tab("b", { agent: true }), tab("nap", { sleeping: true, private: true }));
    pages.value = { ...pages.peek(), a: { wvId: "wv-a", loading: false, loadStart: 2, loadCompletion: 2 } };
    late({ text: "old content" }); await tick();
    expect(s.answers.value.get("a")).toBe("none");
    expect(s.answers.value.get("b")).toBe("none");
    expect(evalIn.mock.calls.map(([id]) => id).sort()).toEqual(["a", "b"]);
    s.stop();
  });

  it("an observed transfer away and back does not revive a pending old answer", async () => {
    open(tab("a")); load("a");
    let late!: (v: unknown) => void;
    evalIn.mockImplementation(() => new Promise((resolve) => { late = resolve; }));
    const s = openTabSearch(); s.start(); await tick();
    open(tab("a", { agent: true }));
    open(tab("a"));
    late({ text: "old content" }); await tick();
    expect(s.answers.value.get("a")).toBe("none");
    expect(evalIn.mock.calls.map(([id]) => id)).toEqual(["a"]);
    s.stop();
    evalIn.mockResolvedValue({ text: "fresh content" });
    const fresh = openTabSearch(); fresh.start(); await tick();
    expect(fresh.answers.value.get("a")).toMatchObject({ text: "fresh content" });
    fresh.stop();
  });

  it("keeps a current loaded result and sleeping title eligible without a second read", async () => {
    open(tab("a"), tab("nap", { sleeping: true })); load("a");
    const s = openTabSearch(); s.start(); await tick();
    expect(s.plan.asleep.map((t) => t.id)).toEqual(["nap"]);
    expect(s.answers.value.get("a")).toMatchObject({ text: "the word is here" });
    expect(evalIn.mock.calls.map(([id]) => id)).toEqual(["a"]);
    s.stop();
    expect(s.answers.value.size).toBe(0);
  });

  it("shows answers as they come, goes on without a tab that is slow or fails, and keeps nothing that arrives after it closed", async () => {
    vi.useFakeTimers();
    open(tab("slow"), tab("bad"), tab("good")); load("slow", "bad", "good");
    let late!: (v: unknown) => void;
    evalIn.mockImplementation((id) => (id === "slow" ? new Promise((r) => { late = r; }) : id === "bad" ? Promise.reject(new Error("page gone")) : Promise.resolve({ text: "fine" })));
    const s = openTabSearch();
    s.start(); await vi.advanceTimersByTimeAsync(10);
    expect([...s.answers.value.keys()].sort()).toEqual(["bad", "good"]);
    expect(s.answers.value.get("bad")).toBe("none");
    await vi.advanceTimersByTimeAsync(TAB_READ_MS);
    expect(s.answers.value.get("slow")).toBe("none");
    late({ text: "too late" });
    s.stop(); await vi.advanceTimersByTimeAsync(10);
    expect(s.answers.value.size).toBe(0);
  });

  it("takes nothing but text from a page", async () => {
    open(tab("a"), tab("b"), tab("c")); load("a", "b", "c");
    evalIn.mockImplementation((id) => Promise.resolve(id === "a" ? { text: { toString: () => "x" } } : id === "b" ? null : "text"));
    const s = openTabSearch();
    s.start(); await tick();
    expect([...s.answers.value.values()]).toEqual(["none", "none", "none"]);
    s.stop();
  });

  it("counts a page another Browser view holds, and never asks for it", async () => {
    open(tab("a"), tab("b")); load("a");
    owners.value = { b: { instance: `${mini.isReady ? "other" : "x"}-view`, at: Date.now() } };
    const s = openTabSearch();
    s.start(); await tick();
    expect(evalIn.mock.calls.map((c) => c[0])).toEqual(["a"]);
    expect(s.plan).toMatchObject({ elsewhere: 1, asleep: [] });
    s.stop();
  });

  it("in the web preview, a page that cannot be read is told apart from one with nothing in it", async () => {
    mode.value = "iframe"; pages.value = {};
    open(tab("other"), tab("own"));
    evalIn.mockImplementation((id) => (id === "own" ? Promise.resolve({ text: "ours" }) : Promise.reject(Object.assign(new Error("another site"), { code: "unsupported_role" }))));
    const s = openTabSearch();
    s.start(); await tick();
    expect(s.answers.value.get("other")).toBe("preview");
    expect(s.answers.value.get("own")).toMatchObject({ text: "ours" });
    s.stop();
  });
});
