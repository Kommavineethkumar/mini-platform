// `work.glance` v1 (docs/design/live-windows.md): the parsers, the limits, the session link a note reads, the provider helper
// and the consumer source. The link is faked here.
import { describe, expect, it } from "vitest";
import type { LinkConsumer, LinkStatus, MiniLink, ProvideOptions } from "../src/link";
import { satisfies } from "../src/semver";
import {
  fitWorkGlance, glanceState, parseGlanceAsk, parseGlanceState, parseWatchAsk, parseWorkGlance, readGlanceLink, serveWorkGlance,
  WORK_GLANCE_CALL, WORK_GLANCE_LIMITS, WORK_GLANCE_LINK, WORK_GLANCE_RANGE, WORK_GLANCE_VERSION, WORK_GLANCE_WATCH, workGlanceSource,
  type GlanceIn,
} from "../src/workGlance";

/** The value, or a thrown error when it is missing (tests only). */
function must<T>(v: T | null | undefined): T {
  if (v == null) throw new Error("missing");
  return v;
}

const IN: GlanceIn = {
  session: "spring-1", title: "Spring launch", kind: "brainstorm",
  lanes: [{ title: "Ideas", count: 3 }, { title: "Questions", count: 1 }],
  latest: [{ id: "c1", text: "Bigger buttons", lane: 0, at: 10 }, { id: "c2", text: "Who owns it?", lane: 1, at: 20 }],
  here: { count: 2, hues: [1, 5] },
  at: 30,
};

describe("fitWorkGlance and parseWorkGlance", () => {
  it("keeps the title, kind, lane counts and the newest words; counts the cards; nothing else", () => {
    const g = fitWorkGlance({ ...IN, ...({ by: "Asha", votes: 4 } as object) });
    expect(g).toEqual({
      session: "spring-1", title: "Spring launch", kind: "brainstorm", cards: 4,
      lanes: [{ title: "Ideas", count: 3 }, { title: "Questions", count: 1 }],
      latest: [{ id: "c1", text: "Bigger buttons", lane: 0 }, { id: "c2", text: "Who owns it?", lane: 1 }],
      last: 20, here: { count: 2, hues: [1, 5] }, at: 30,
    });
    expect(JSON.stringify(g)).not.toMatch(/Asha|votes/);
    expect(parseWorkGlance(g)).toEqual(g);
  });
  it("keeps the newest five, cuts words, and leaves out a card in no lane, a repeat or a bad id", () => {
    const latest = Array.from({ length: 9 }, (_, i) => ({ id: `k${i}`, text: `${i} ${"y".repeat(300)}`, lane: 0, at: i }));
    const g = fitWorkGlance({ ...IN, latest: [...latest, { id: "k8", text: "again", lane: 0 }, { id: "bad id", text: "x", lane: 0 }, { id: "z", text: "x", lane: 7 }] });
    expect(g?.latest.map((c) => c.id)).toEqual(["k4", "k5", "k6", "k7", "k8"]);
    expect(g?.latest.every((c) => c.text.length <= WORK_GLANCE_LIMITS.text)).toBe(true);
  });
  it("names an untitled session, falls back to a meeting, and is null for a bad session id", () => {
    expect(fitWorkGlance({ ...IN, title: "  ", kind: "party" })).toMatchObject({ title: "Untitled session", kind: "meeting" });
    expect(fitWorkGlance({ ...IN, session: "Bad Id" })).toBeNull();
  });
  it("refuses what it cannot trust, and never throws", () => {
    const g = fitWorkGlance(IN);
    const bad: unknown[] = [
      null, 3, "x", [], {}, { ...g, session: "../x" }, { ...g, lanes: "x" }, { ...g, at: -1 },
      { ...g, lanes: Array.from({ length: WORK_GLANCE_LIMITS.lanes + 1 }, (_, i) => ({ title: `L${i}`, count: 0 })) },
      { ...g, latest: [{ id: "c1", text: "x", lane: 9 }] },
      { ...g, here: { count: 1, hues: [99] } },
      { get session() { throw new Error("boom"); } },
    ];
    for (const b of bad) expect(() => parseWorkGlance(b)).not.toThrow();
    for (const b of bad) expect(parseWorkGlance(b)).toBeNull();
  });
});

describe("asks", () => {
  it("glance takes exactly { session }; watch takes one to four distinct sessions", () => {
    expect(parseGlanceAsk({ session: "s1" })).toBe("s1");
    for (const bad of [null, {}, { session: "S 1" }, { session: "s1", more: 1 }]) expect(parseGlanceAsk(bad)).toBeNull();
    expect(parseWatchAsk({ sessions: ["a", "b"] })).toEqual(["a", "b"]);
    for (const bad of [{ sessions: [] }, { sessions: ["a", "a"] }, { sessions: ["a", "b", "c", "d", "e"] }, { sessions: ["A!"] }, { sessions: ["a"], x: 1 }]) {
      expect(parseWatchAsk(bad)).toBeNull();
    }
  });
});

describe("glanceState", () => {
  it("fits the link's size by trimming the newest words first, then leaving sessions out from the end", () => {
    const big = (i: number) => must(fitWorkGlance({
      ...IN, session: `s${i}`, title: "t".repeat(120),
      lanes: Array.from({ length: 8 }, (_, l) => ({ title: `${l}${"l".repeat(59)}`, count: 1 })),
      latest: Array.from({ length: 5 }, (_, c) => ({ id: `c${c}`, text: "w".repeat(140), lane: c, at: c })),
    }));
    const s = glanceState([0, 1, 2, 3].map(big));
    expect(JSON.stringify(s).length).toBeLessThanOrEqual(WORK_GLANCE_LIMITS.stateChars);
    expect(s.glances.length).toBeGreaterThan(0);
    expect(parseGlanceState(s)).toEqual(s.glances);
    expect(parseGlanceState({ v: 2, glances: [] })).toBeNull();
    // One glance it cannot trust is left out; the others still arrive.
    expect(parseGlanceState({ v: 1, glances: [{}, s.glances[0]] })).toEqual([s.glances[0]]);
  });
});

describe("readGlanceLink: which lines in a note are a live window", () => {
  it("reads Creative's own session links, with or without a place", () => {
    expect(readGlanceLink("mini://open?app=dev.mini.creative&view=main&session=spring-1")).toEqual({ session: "spring-1" });
    expect(readGlanceLink("  mini://open?app=dev.mini.creative&session=spring-1&ws=w1&prj=p2 ")).toEqual({ session: "spring-1", ws: "w1", prj: "p2" });
  });
  it("is null for anything else", () => {
    for (const bad of [
      "", "hello", "https://example.com", "mini://open?app=dev.mini.canvas&session=s1", "mini://open?app=dev.mini.creative",
      "mini://open?app=dev.mini.creative&session=Bad!", "mini://open?app=dev.mini.creative&session=s1&prj=p1",
      "mini://open?app=dev.mini.creative&view=other&session=s1", "mini://open?app=dev.mini.creative&session=s1&x=1",
      "mini://open?app=dev.mini.creative&session=s1 and more", `mini://open?app=dev.mini.creative&session=s1&ws=${"w".repeat(600)}`, 42,
    ]) expect(readGlanceLink(bad)).toBeNull();
  });
});

function fakeProvide() {
  let opts: ProvideOptions | undefined, id = "";
  const published: unknown[] = [];
  const link: Pick<MiniLink, "provide"> = { provide: (i, o) => { id = i; opts = o; return { publish: (d) => { published.push(d); }, signal() {}, close() {} }; } };
  return { link, published, get id() { return id; }, get opts() { return opts; }, call: (name: string, args: unknown) => opts?.onCall?.(name, args, { appId: "dev.mini.notes" }) };
}

describe("serveWorkGlance", () => {
  it("serves its link with `watch`, answers glance strictly and watch with ok", async () => {
    const p = fakeProvide();
    const watched: string[][] = [];
    serveWorkGlance(p.link, { glance: (s) => fitWorkGlance({ ...IN, session: s }), watch: (l) => { watched.push(l); } });
    expect(p.id).toBe(WORK_GLANCE_LINK);
    expect(p.opts?.version).toBe(WORK_GLANCE_VERSION);
    expect(p.opts?.features).toEqual(["watch"]);
    expect(satisfies(WORK_GLANCE_VERSION, WORK_GLANCE_RANGE)).toBe(true);
    expect(await p.call(WORK_GLANCE_CALL, { session: "s9" })).toMatchObject({ session: "s9", cards: 4 });
    expect(await p.call(WORK_GLANCE_WATCH, { sessions: ["s1", "s2"] })).toEqual({ ok: true });
    expect(await p.call(WORK_GLANCE_WATCH, { sessions: [] })).toEqual({ ok: false });
    expect(watched).toEqual([["s1", "s2"]]);
    expect(await p.call("other", {})).toBeNull();
    expect(await p.call(WORK_GLANCE_CALL, { session: "s9", x: 1 })).toBeNull();
  });
  it("a slow read answers with the last one kept for that session", async () => {
    const p = fakeProvide();
    let n = 0;
    serveWorkGlance(p.link, { glance: (s) => new Promise((r) => setTimeout(() => r(fitWorkGlance({ ...IN, session: s, at: ++n })), 30)), watch() {} }, { deadlineMs: 5 });
    expect(await p.call(WORK_GLANCE_CALL, { session: "s1" })).toBeNull();
    await new Promise((r) => setTimeout(r, 50));
    expect(await p.call(WORK_GLANCE_CALL, { session: "s1" })).toMatchObject({ session: "s1", at: 1 });
  });
});

function fakeConsume(o: { answer?: (name: string, args: unknown) => unknown; up?: boolean } = {}) {
  const calls: unknown[] = [];
  const subs = new Map<string, Set<(v: unknown) => void>>();
  let status: LinkStatus = { link: WORK_GLANCE_LINK, state: o.up === false ? "down" : "up" };
  const emit = (ev: string, v: unknown) => { for (const f of subs.get(ev) ?? []) f(v); };
  const link: Pick<MiniLink, "consume"> = {
    consume: () => ({
      get status() { return status; },
      on: ((ev: string, fn: (v: unknown) => void) => { if (!subs.has(ev)) subs.set(ev, new Set()); subs.get(ev)?.add(fn); return () => { subs.get(ev)?.delete(fn); }; }) as unknown as LinkConsumer["on"],
      call: async (name: string, args: unknown) => { calls.push([name, args]); return o.answer?.(name, args) ?? null; },
      close() {},
    }) as LinkConsumer,
  };
  return { link, calls, emit, setStatus: (s: LinkStatus["state"]) => { status = { link: WORK_GLANCE_LINK, state: s }; emit("status", status); } };
}

describe("workGlanceSource", () => {
  it("asks one session, asks to watch, and hears each publish strictly", async () => {
    const f = fakeConsume({ answer: (name, args) => (name === WORK_GLANCE_CALL ? fitWorkGlance({ ...IN, session: (args as { session: string }).session }) : { ok: true }) });
    const s = workGlanceSource(f.link, { timeoutMs: 5 });
    expect(s.up).toBe(true);
    expect(await s.ask("s1")).toMatchObject({ session: "s1" });
    expect(await s.watch(["s1", "s1", "s2", "Bad!"])).toBe(true);
    expect(f.calls.at(-1)).toEqual([WORK_GLANCE_WATCH, { sessions: ["s1", "s2"] }]);
    const heard: unknown[] = [];
    s.onGlances((l) => heard.push(l));
    f.emit("state", glanceState([must(fitWorkGlance(IN))]));
    f.emit("state", { nope: 1 });
    expect(heard).toHaveLength(1);
    const ups: boolean[] = [];
    s.onStatus((u) => ups.push(u));
    f.setStatus("down");
    expect(ups).toEqual([false]);
    expect(await s.ask("s1")).toBeNull();
    s.close();
    expect(s.up).toBe(false);
  });
  it("a different session in the answer, a bad id or no link is nothing", async () => {
    const f = fakeConsume({ answer: () => fitWorkGlance(IN) });
    expect(await workGlanceSource(f.link, { timeoutMs: 5 }).ask("other")).toBeNull();
    expect(await workGlanceSource(f.link, { timeoutMs: 5 }).ask("Bad!")).toBeNull();
    expect(await workGlanceSource(null).ask("s1")).toBeNull();
    expect(await workGlanceSource(null).watch(["s1"])).toBe(false);
  });
});
