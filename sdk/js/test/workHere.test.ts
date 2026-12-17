// `work.here` v1 (docs/design/trail.md "Who is there now"): the parsers, the answer a provider builds from presence, the provider
// helper and the consumer source. The link itself is faked here; ui/shell/src/state/workHereMixed.test.ts runs the real broker.
import { describe, expect, it, vi } from "vitest";
import type { LinkConsumer, LinkStatus, MiniLink, ProvideOptions } from "../src/link";
import {
  parseWorkHere, parseWorkHereAsk, serveWorkHere, WORK_HERE_CALL, WORK_HERE_LINKS, WORK_HERE_RANGE, WORK_HERE_VERSION, workHereOf, workHereSource,
} from "../src/workHere";

const BACK = { session: "s1", title: "Spring launch", kind: "brainstorm" };

describe("parseWorkHere: what a consumer trusts", () => {
  it("keeps a count, at most three hues 0-7 and never more hues than people", () => {
    expect(parseWorkHere({ count: 5, hues: [1, 2, 3, 4], at: 10 })).toEqual({ count: 5, hues: [1, 2, 3], at: 10 });
    expect(parseWorkHere({ count: 1, hues: [1, 2] })).toEqual({ count: 1, hues: [1], at: 0 });
    expect(parseWorkHere({ count: 2, hues: [9, -1, 1.5, "3", 4] })).toEqual({ count: 2, hues: [4], at: 0 });
    expect(parseWorkHere({ count: 0, hues: [1] })).toEqual({ count: 0, hues: [], at: 0 });
  });
  it("drops anything else, names and ids included", () => {
    for (const bad of [null, 3, [], {}, { count: -1 }, { count: 1.5 }, { count: "2" }]) expect(parseWorkHere(bad)).toBeNull();
    expect(parseWorkHere({ count: 1, hues: [0], names: ["Asha"], ids: ["u1"] })).toEqual({ count: 1, hues: [0], at: 0 });
    expect(parseWorkHere({ count: 1e9, hues: [] })?.count).toBe(999);
  });
});

describe("parseWorkHereAsk: what a provider reads", () => {
  it("takes a plain `back` within the link's size", () => {
    expect(parseWorkHereAsk({ back: BACK })).toEqual(BACK);
    for (const bad of [null, {}, { back: [] }, { back: "s1" }, { back: { x: "y".repeat(5000) } }]) expect(parseWorkHereAsk(bad)).toBeNull();
  });
});

describe("workHereOf: people from presence", () => {
  const p = (id: string, hue: number, session = `${id}-a`) => ({ id, hue, session });
  it("counts people, not windows, and never the person asking", () => {
    expect(workHereOf([p("u1", 1), p("u1", 1, "u1-b"), p("me", 2), p("u2", 3)], "me", 7)).toEqual({ count: 2, hues: [1, 3], at: 7 });
  });
  it("gives the hues of the first three and the count of all", () => {
    expect(workHereOf([p("a", 0), p("b", 1), p("c", 2), p("d", 3), p("e", 4)], null, 1)).toEqual({ count: 5, hues: [0, 1, 2], at: 1 });
  });
  it("keeps an unnamed peer by its connection and brings hues into 0-7", () => {
    expect(workHereOf([{ hue: 9, session: "x" }, { hue: -1, session: "y" }, { hue: 1 }], "me", 0)).toEqual({ count: 2, hues: [1, 7], at: 0 });
  });
  it("nobody else is a count of 0", () => {
    expect(workHereOf([p("me", 1)], "me", 0)).toEqual({ count: 0, hues: [], at: 0 });
  });
});

function fakeProvide() {
  const served: { link: string; opts: ProvideOptions }[] = [];
  const close = vi.fn();
  const link: Pick<MiniLink, "provide"> = { provide: (id, opts) => { served.push({ link: id, opts }); return { publish() {}, signal() {}, close }; } };
  return { link, served, close };
}

describe("serveWorkHere: the provider side", () => {
  it("serves its app's own link at v1 and answers `here` with what the app says", () => {
    const { link, served } = fakeProvide();
    const answer = vi.fn(() => ({ count: 2, hues: [3, 5], at: 1, names: ["leak"] }));
    serveWorkHere(link, "creative", answer as never);
    expect(served[0]?.link).toBe("work.here.creative");
    expect(served[0]?.opts.version).toBe(WORK_HERE_VERSION);
    expect(served[0]?.opts.onCall?.(WORK_HERE_CALL, { back: BACK }, { appId: "dev.mini.builder" })).toEqual({ count: 2, hues: [3, 5], at: 1 });
    expect(answer).toHaveBeenCalledWith(BACK);
  });
  it("answers nothing to another call, a bad back, a place it does not have open, or a failing app", () => {
    const { link, served } = fakeProvide();
    let out: unknown = null;
    serveWorkHere(link, "canvas", () => { if (out === "throw") throw new Error("x"); return out as never; });
    const call = (name: string, args: unknown) => served[0]?.opts.onCall?.(name, args, { appId: "a" });
    expect(call("other", { back: BACK })).toBeNull();
    expect(call(WORK_HERE_CALL, { back: "s1" })).toBeNull();
    expect(call(WORK_HERE_CALL, { back: BACK })).toBeNull();
    out = "throw";
    expect(call(WORK_HERE_CALL, { back: BACK })).toBeNull();
  });
});

function fakeConsume(o: { status?: LinkStatus["state"]; answer?: (args: unknown) => unknown; silent?: boolean } = {}) {
  const opened: string[] = [], closed: string[] = [], calls: [string, unknown][] = [];
  const link: Pick<MiniLink, "consume"> = {
    consume: (id, opts) => {
      opened.push(`${id} ${opts.range}`);
      let status: LinkStatus = { link: id, state: "down", reason: "no_provider" };
      const subs = new Set<(s: LinkStatus) => void>();
      if (!o.silent) setTimeout(() => { status = { link: id, state: o.status ?? "up" }; for (const f of subs) f(status); }, 0);
      return {
        get status() { return status; },
        on: ((ev: string, fn: (s: LinkStatus) => void) => { if (ev === "status") subs.add(fn); return () => { subs.delete(fn); }; }) as unknown as LinkConsumer["on"],
        call: async (name: string, args: unknown) => { calls.push([`${id} ${name}`, args]); return o.answer ? o.answer(args) : null; },
        close: () => { closed.push(id); },
      } as LinkConsumer;
    },
  };
  return { link, opened, closed, calls };
}

describe("workHereSource: the consumer side", () => {
  it("asks the stop's own app, with its way back, and reads the answer strictly", async () => {
    const f = fakeConsume({ answer: () => ({ count: 4, hues: [0, 1, 2, 3], at: 5 }) });
    const s = workHereSource(f.link);
    expect(await s.ask({ from: "creative", back: BACK })).toEqual({ count: 4, hues: [0, 1, 2], at: 5 });
    expect(f.opened).toEqual([`${WORK_HERE_LINKS.creative} ${WORK_HERE_RANGE}`]);
    expect(f.calls).toEqual([[`${WORK_HERE_LINKS.creative} here`, { back: BACK }]]);
    // One link per app, kept open between asks until it rests.
    await s.ask({ from: "creative", back: BACK });
    expect(f.opened).toHaveLength(1);
    s.rest();
    expect(f.closed).toEqual([WORK_HERE_LINKS.creative]);
  });
  it("no provider, an error, a timeout or a host without links is nobody, quietly", async () => {
    expect(await workHereSource(fakeConsume({ status: "down" }).link).ask({ from: "canvas", back: { go: "a" } })).toBeNull();
    expect(await workHereSource(fakeConsume({ answer: () => { throw new Error("gone"); } }).link).ask({ from: "canvas", back: { go: "a" } })).toBeNull();
    expect(await workHereSource(fakeConsume({ silent: true }).link, { timeoutMs: 5 }).ask({ from: "canvas", back: { go: "a" } })).toBeNull();
    expect(await workHereSource(null).ask({ from: "canvas", back: { go: "a" } })).toBeNull();
  });
  it("asks nothing for Builder (no room to be in), a stop with no way back, or a way back too big for the link", async () => {
    const f = fakeConsume({ answer: () => ({ count: 1, hues: [1] }) });
    const s = workHereSource(f.link);
    expect(await s.ask({ from: "builder", back: { project: "p1" } })).toBeNull();
    expect(await s.ask({ from: "creative" })).toBeNull();
    expect(await s.ask({ from: "creative", back: { session: "x".repeat(5000) } })).toBeNull();
    expect(f.opened).toEqual([]);
  });
});
