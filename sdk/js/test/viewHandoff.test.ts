// `mini.onViewParams`: explicit completion of hand-offs (CONTRACT § 5, "view.params in a pop-out window").
import { describe, expect, it } from "vitest";
import type { ViewHandoff } from "../src/index";
import { createMini } from "../src/mini";
import { fakeRoot, makeFetch, makeShell, readyMini as readyDefault, tick } from "./harness";

/** A ready mini whose shell answers `hello` with `init` overridden by `init`. */
async function readyMini(o: { init?: Record<string, unknown> } = {}) {
  if (!o.init) return readyDefault();
  const shell = makeShell({ init: o.init });
  const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root: fakeRoot() });
  await mini.ready();
  return { mini, shell };
}

const deferred = () => { let resolve!: () => void, reject!: (e: unknown) => void; const p = new Promise<void>((a, b) => { resolve = a; reject = b; }); return { p, resolve, reject }; };
const results = (fromApp: any[]) => fromApp.filter((m) => m.type === "commandResult").map((m) => [m.re, m.output]);

describe("mini.onViewParams", () => {
  it("answers a hand-off only after the listener's promise settles, with its id and redelivery flag", async () => {
    const { mini, shell } = await readyMini({ init: { view: { id: "main", instance: "pop_win_2", slot: "window" } } });
    const seen: [unknown, ViewHandoff][] = [];
    const gate = deferred();
    mini.onViewParams((p, h) => { seen.push([p, h]); return gate.p; });
    shell.send({ type: "command", name: "view.params", id: "c1", args: { tabId: "a", params: { tabId: "a", moveTab: true }, handoffId: "h2", redelivered: true } });
    await tick(10);
    expect(seen).toEqual([[{ tabId: "a", moveTab: true }, { id: "h2", initial: false, resume: false, redelivered: true }]]);
    expect(results(shell.fromApp)).toEqual([]); // received, not applied: the shell must not hear yet
    gate.resolve();
    await tick(10);
    expect(results(shell.fromApp)).toEqual([["c1", { received: true, applied: true }]]);
  });

  it("reports a failed apply as not applied (the shell does not count it completed)", async () => {
    const { mini, shell } = await readyMini({ init: { view: { id: "main", instance: "i1", slot: "window" } } });
    mini.onViewParams(async () => { throw new Error("tab is gone"); });
    shell.send({ type: "command", name: "view.params", id: "c1", args: { params: { tabId: "x" }, handoffId: "h9" } });
    await tick(10);
    expect(results(shell.fromApp)).toEqual([["c1", { received: true, applied: false, error: "tab is gone" }]]);
  });

  it("hands the init params to the listener and sends handoff.done once they are applied", async () => {
    const init = { view: { id: "main", instance: "pop_win_2", slot: "window", params: { tabId: "cold", moveTab: true }, handoff: "h1" } };
    const { mini, shell } = await readyMini({ init });
    expect(mini.view.handoff).toBe("h1");
    const gate = deferred();
    const seen: ViewHandoff[] = [];
    mini.onViewParams((_p, h) => { seen.push(h); return gate.p; });
    await tick(10);
    expect(seen).toEqual([{ id: "h1", initial: true, resume: false, redelivered: false }]);
    expect(shell.fromApp.filter((m) => m.type === "handoff.done")).toEqual([]);
    gate.resolve();
    await tick(10);
    expect(shell.fromApp.filter((m) => m.type === "handoff.done")).toEqual([{ mini: 1, type: "handoff.done", handoff: "h1", ok: true }]);
    // A second listener gets the init params too, but the hand-off is reported once.
    mini.onViewParams(() => {});
    await tick(10);
    expect(shell.fromApp.filter((m) => m.type === "handoff.done")).toHaveLength(1);
  });

  it("reports the init hand-off done only after every registered listener applied it", async () => {
    const init = { view: { id: "main", instance: "pop_win_2", slot: "window", params: { tabId: "cold", moveTab: true }, handoff: "h1" } };
    const { mini, shell } = await readyMini({ init });
    const fast = deferred();
    const slow = deferred();
    const seen: string[] = [];
    mini.onViewParams(() => { seen.push("fast"); return fast.p; });
    mini.onViewParams(() => { seen.push("slow"); return slow.p; });
    await tick(10);
    expect(seen.sort()).toEqual(["fast", "slow"]);
    fast.resolve();
    await tick(10);
    expect(shell.fromApp.filter((m) => m.type === "handoff.done")).toEqual([]); // the slow consumer is still applying
    slow.resolve();
    await tick(10);
    expect(shell.fromApp.filter((m) => m.type === "handoff.done")).toEqual([{ mini: 1, type: "handoff.done", handoff: "h1", ok: true }]);
  });

  it("waits for a listener that subscribes while the init is still applying, and reports any failure", async () => {
    const init = { view: { id: "main", instance: "pop_win_2", slot: "window", params: { tabId: "cold" }, handoff: "h1" } };
    const { mini, shell } = await readyMini({ init });
    const first = deferred();
    mini.onViewParams(() => first.p);
    await tick(10);
    mini.onViewParams(async () => { throw new Error("second consumer failed"); });
    first.resolve();
    await tick(10);
    expect(shell.fromApp.filter((m) => m.type === "handoff.done")).toEqual([{ mini: 1, type: "handoff.done", handoff: "h1", ok: false }]);
  });

  it("holds hand-offs that arrive before the listener, then applies init first and the rest in order", async () => {
    const init = { view: { id: "main", instance: "pop_win_2", slot: "window", params: { tabId: "a" }, handoff: "h1" } };
    const { mini, shell } = await readyMini({ init });
    shell.send({ type: "command", name: "view.params", id: "c2", args: { params: { tabId: "b" }, handoffId: "h2" } });
    await tick(10);
    expect(results(shell.fromApp)).toEqual([]);
    const order: string[] = [];
    mini.onViewParams(async (p) => { order.push(String(p.tabId)); await tick(2); });
    await tick(30);
    expect(order).toEqual(["a", "b"]);
    expect(results(shell.fromApp)).toEqual([["c2", { received: true, applied: true }]]);
  });

  it("reports a failed init apply with handoff.done ok:false", async () => {
    const init = { view: { id: "main", instance: "pop_win_2", slot: "window", params: { tabId: "cold", moveTab: true }, handoff: "h1" } };
    const { mini, shell } = await readyMini({ init });
    mini.onViewParams(async () => { throw new Error("could not open the page"); });
    await tick(10);
    expect(shell.fromApp.filter((m) => m.type === "handoff.done")).toEqual([{ mini: 1, type: "handoff.done", handoff: "h1", ok: false }]);
  });

  it("applies hand-offs one at a time: a later one waits until the listener finished the earlier one", async () => {
    const init = { view: { id: "main", instance: "pop_win_2", slot: "window", params: { tabId: "a" }, handoff: "h1" } };
    const { mini, shell } = await readyMini({ init });
    const log: string[] = [];
    const gates = new Map([["a", deferred()], ["b", deferred()]]);
    mini.onViewParams(async (p) => { log.push(`start ${p.tabId}`); await gates.get(String(p.tabId))?.p; log.push(`end ${p.tabId}`); });
    shell.send({ type: "command", name: "view.params", id: "c2", args: { params: { tabId: "b" }, handoffId: "h2" } });
    shell.send({ type: "command", name: "view.params", id: "c3", args: { params: { tabId: "c" }, handoffId: "h3" } });
    await tick(10);
    expect(log).toEqual(["start a"]);
    gates.get("a")!.resolve();
    await tick(10);
    expect(log).toEqual(["start a", "end a", "start b"]);
    gates.get("b")!.resolve();
    await tick(10);
    expect(log).toEqual(["start a", "end a", "start b", "end b", "start c", "end c"]);
    expect(results(shell.fromApp)).toEqual([["c2", { received: true, applied: true }], ["c3", { received: true, applied: true }]]);
  });

  it("keeps mini.view.params current while a hand-off is held, and still hands the listener the init params first", async () => {
    const init = { view: { id: "main", instance: "pop_win_2", slot: "window", params: { tabId: "a" }, handoff: "h1" } };
    const { mini, shell } = await readyMini({ init });
    shell.send({ type: "command", name: "view.params", id: "c2", args: { params: { tabId: "b" }, handoffId: "h2" } });
    await tick(10);
    expect(mini.view.params).toEqual({ tabId: "b" }); // property compatibility: apps that read it see the latest
    expect(results(shell.fromApp)).toEqual([]); // but nothing is answered before a consumer exists
    const seen: [unknown, boolean][] = [];
    mini.onViewParams((p, h) => { seen.push([p, h.initial]); });
    await tick(20);
    expect(seen).toEqual([[{ tabId: "a" }, true], [{ tabId: "b" }, false]]);
  });

  it("mini.view.params never moves back to older params while held hand-offs are flushed in order", async () => {
    const init = { view: { id: "main", instance: "pop_win_2", slot: "window", params: { tabId: "a" } } };
    const { mini, shell } = await readyMini({ init });
    shell.send({ type: "command", name: "view.params", id: "c2", args: { params: { tabId: "b" }, handoffId: "h2" } });
    shell.send({ type: "command", name: "view.params", id: "c3", args: { params: { tabId: "c" }, handoffId: "h3" } });
    await tick(10);
    expect(mini.view.params).toEqual({ tabId: "c" });
    const during: unknown[] = [];
    mini.on("params", (p) => { during.push([p, mini.view.params]); });
    await tick(20);
    expect(during).toEqual([[{ tabId: "b" }, { tabId: "c" }], [{ tabId: "c" }, { tabId: "c" }]]); // events in order; property stays latest
    expect(mini.view.params).toEqual({ tabId: "c" });
    shell.send({ type: "command", name: "view.params", id: "c4", args: { params: { tabId: "d" }, handoffId: "h4" } });
    await tick(10);
    expect(mini.view.params).toEqual({ tabId: "d" }); // a later, unheld one still moves it on
  });

  it("without an onViewParams listener a hand-off is only a receipt (best effort)", async () => {
    const { mini, shell } = await readyMini();
    mini.on("params", () => {});
    shell.send({ type: "command", name: "view.params", id: "c1", args: { params: { tabId: "a" }, handoffId: "h2" } });
    await tick(10);
    expect(results(shell.fromApp)).toEqual([["c1", { received: true }]]);
  });

  it("advertises completion in hello only when the app has a consumer, and announces a consumer that comes or goes later", async () => {
    // Registered before `ready`: the hello says so, and the init's handoff is completed explicitly.
    const early = makeShell({ init: { view: { id: "main", instance: "pop_win_2", slot: "window", params: { tabId: "a" }, handoff: "h1" } } });
    const m1 = createMini({ bridge: early.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root: fakeRoot() });
    m1.onViewParams(async () => {});
    await m1.ready();
    await tick(); await tick();
    expect(early.fromApp.find((m) => m.type === "hello")).toMatchObject({ handoff: 1 });
    expect(early.fromApp.filter((m) => m.type === "handoff.mode")).toEqual([]);
    expect(early.fromApp.filter((m) => m.type === "handoff.done")).toEqual([{ mini: 1, type: "handoff.done", handoff: "h1", ok: true }]);

    // No consumer at hello: no capability, so the shell treats the document as receipt-only until it hears otherwise.
    const { mini, shell } = await readyMini({ init: { view: { id: "main", instance: "pop_win_3", slot: "window" } } });
    expect(shell.fromApp.find((m) => m.type === "hello")).not.toHaveProperty("handoff");
    const off = mini.onViewParams(async () => {});
    const off2 = mini.onViewParams(async () => {});
    off();
    await tick();
    expect(shell.fromApp.filter((m) => m.type === "handoff.mode")).toEqual([{ mini: 1, type: "handoff.mode", complete: true }]);
    off2();
    await tick();
    expect(shell.fromApp.filter((m) => m.type === "handoff.mode").map((m) => m.complete)).toEqual([true, false]);
  });

  it("an app without a completion consumer answers a receipt, never a completion, and sends no handoff.done", async () => {
    const { mini, shell } = await readyMini({ init: { view: { id: "main", instance: "pop_win_2", slot: "window", params: { tabId: "a" } } } });
    const seen: unknown[] = [];
    mini.on("params", (p) => { seen.push(p); });
    shell.send({ type: "command", name: "view.params", id: "c1", args: { params: { tabId: "b", moveTab: true }, handoffId: "h2" } });
    await tick(); await tick();
    expect(seen).toEqual([{ tabId: "b", moveTab: true }]);
    expect(results(shell.fromApp)).toEqual([["c1", { received: true }]]);
    expect(shell.fromApp.filter((m) => m.type === "handoff.done" || m.type === "handoff.mode")).toEqual([]);
  });
});
