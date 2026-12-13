// Kin (round ninety-six): the kept links stay in step across Terminal views (src/kinStarted.ts). A write changes only the
// sessions it names and is swapped in only when nobody wrote in between; a host event about the key says to read again; and
// a link goes with its session only once a list asked after the link was learned leaves the session out.
import { describe, expect, it } from "vitest";
import {
  KIN_STARTED_KEY, KIN_STARTED_TRIES, dropStarted, isStartedChange, keepStartedListed, readStarted, sameStarted, updateStarted,
  withStarted, type StartedBy, type StartedStore,
} from "../src/kinStarted";

const AGENT = "dev.mini.agent";
const by = (id: string): StartedBy => ({ appId: AGENT, id });

/** Storage as the host keeps it: a value per key, swapped only when it still holds what was expected. */
function store(initial?: unknown, opts: { swap?: boolean; before?: (n: number) => void } = {}) {
  const kv = new Map<string, unknown>();
  if (initial !== undefined) kv.set(KIN_STARTED_KEY, structuredClone(initial));
  let swaps = 0, sets = 0;
  const s: StartedStore & { kv: Map<string, unknown>; swaps: () => number; sets: () => number } = {
    kv, swaps: () => swaps, sets: () => sets,
    get: async (k) => structuredClone(kv.get(k)),
    set: async (k, v) => { sets++; kv.set(k, structuredClone(v)); },
    ...(opts.swap === false ? {} : {
      compareExchange: async (k: string, expected: unknown, replacement: unknown) => {
        opts.before?.(swaps++);
        if (JSON.stringify(kv.get(k)) !== JSON.stringify(expected)) return false;
        kv.set(k, structuredClone(replacement));
        return true;
      },
    }),
  };
  return s;
}

describe("sameStarted and dropStarted", () => {
  it("compare entries in order", () => {
    expect(sameStarted({ p1: by("c1") }, { p1: by("c1") })).toBe(true);
    expect(sameStarted({ p1: by("c1") }, { p1: by("c2") })).toBe(false);
    expect(sameStarted({ p1: by("c1"), p2: by("c2") }, { p2: by("c2"), p1: by("c1") })).toBe(false);
    expect(sameStarted({}, { p1: by("c1") })).toBe(false);
  });
  it("drop only the sessions named, and keep the same object when none is there", () => {
    const kept = { p1: by("c1"), p2: by("c2") };
    expect(dropStarted(kept, ["p9"])).toBe(kept);
    expect(dropStarted(kept, ["p1"])).toEqual({ p2: by("c2") });
  });
});

describe("keepStartedListed", () => {
  const kept = { p1: by("c1"), p2: by("c2"), p3: by("c3") };
  it("lets a link go only when the list that leaves its session out was asked after the link was learned", () => {
    const learned = new Map([["p1", 0], ["p2", 3], ["p3", 1]]);
    // List 3 was asked when p2 was learned, so it may have been asked before p2's session began: p2 stays.
    expect(keepStartedListed(kept, ["p1"], learned, 3)).toEqual({ p1: by("c1"), p2: by("c2") });
    // List 4 was asked after: p2 goes too.
    expect(keepStartedListed(kept, ["p1"], learned, 4)).toEqual({ p1: by("c1") });
  });
  it("treats a link with no record as known before every list, and keeps the same object when nothing goes", () => {
    expect(keepStartedListed(kept, ["p1", "p3"], new Map(), 1)).toEqual({ p1: by("c1"), p3: by("c3") });
    expect(keepStartedListed(kept, ["p1", "p2", "p3"], new Map(), 9)).toBe(kept);
    expect(keepStartedListed(kept, [], new Map(), 0)).toBe(kept);
  });
});

describe("isStartedChange", () => {
  const ev = (o: Record<string, unknown>) => ({ type: "storage.changed", at: 1, ...o });
  it("is the Terminal's key in this workspace", () => {
    expect(isStartedChange(ev({ appId: "dev.mini.terminal", workspace: "w", key: KIN_STARTED_KEY }), "w")).toBe(true);
    expect(isStartedChange(ev({ key: KIN_STARTED_KEY }), "w")).toBe(true);
    expect(isStartedChange(ev({ workspace: "w", key: KIN_STARTED_KEY }), undefined)).toBe(true);
  });
  it("is not another key, another app, another workspace or something else", () => {
    expect(isStartedChange(ev({ appId: "dev.mini.terminal", workspace: "w", key: "layout/v1" }), "w")).toBe(false);
    expect(isStartedChange(ev({ appId: AGENT, workspace: "w", key: KIN_STARTED_KEY }), "w")).toBe(false);
    expect(isStartedChange(ev({ appId: "dev.mini.terminal", workspace: "x", key: KIN_STARTED_KEY }), "w")).toBe(false);
    expect(isStartedChange(undefined, "w")).toBe(false);
    expect(isStartedChange([KIN_STARTED_KEY], "w")).toBe(false);
  });
});

describe("updateStarted", () => {
  it("changes only the session it names and keeps what another view wrote", async () => {
    const s = store({ p1: by("c1") });
    expect(await updateStarted(s, (k) => withStarted(k, "p2", by("c2")))).toEqual({ p1: by("c1"), p2: by("c2") });
    expect(readStarted(s.kv.get(KIN_STARTED_KEY))).toEqual({ p1: by("c1"), p2: by("c2") });
    expect(await updateStarted(s, (k) => dropStarted(k, ["p1"]))).toEqual({ p2: by("c2") });
    expect(s.kv.get(KIN_STARTED_KEY)).toEqual({ p2: by("c2") });
  });
  it("reads again when another view wrote in between, so neither link is lost", async () => {
    const s = store({ p1: by("c1") }, { before: (n) => { if (n === 0) s.kv.set(KIN_STARTED_KEY, { p1: by("c1"), p3: by("c3") }); } });
    expect(await updateStarted(s, (k) => withStarted(k, "p2", by("c2")))).toEqual({ p1: by("c1"), p3: by("c3"), p2: by("c2") });
    expect(s.swaps()).toBe(2);
    expect(s.sets()).toBe(0);
  });
  it("writes nothing when nothing changes", async () => {
    const s = store({ p1: by("c1") });
    expect(await updateStarted(s, (k) => dropStarted(k, ["p9"]))).toEqual({ p1: by("c1") });
    const empty = store();
    expect(await updateStarted(empty, (k) => k)).toEqual({});
    expect(s.swaps() + s.sets() + empty.swaps() + empty.sets()).toBe(0);
    expect(empty.kv.has(KIN_STARTED_KEY)).toBe(false);
  });
  it("writes plainly on a host with no swap", async () => {
    const s = store(undefined, { swap: false });
    expect(await updateStarted(s, (k) => withStarted(k, "p1", by("c1")))).toEqual({ p1: by("c1") });
    expect(s.sets()).toBe(1);
    const old: StartedStore = { get: async () => undefined, set: async () => {}, compareExchange: async () => undefined };
    expect(await updateStarted(old, (k) => withStarted(k, "p1", by("c1")))).toEqual({ p1: by("c1") });
  });
  it("gives up when other views keep writing, or storage refuses", async () => {
    let n = 0;
    const s = store({}, { before: () => { s.kv.set(KIN_STARTED_KEY, { [`q${n++}`]: by("cx") }); } });
    expect(await updateStarted(s, (k) => withStarted(k, "p1", by("c1")))).toBeUndefined();
    expect(s.swaps()).toBe(KIN_STARTED_TRIES);
    const refused: StartedStore = { get: async () => { throw new Error("no"); }, set: async () => {} };
    expect(await updateStarted(refused, (k) => withStarted(k, "p1", by("c1")))).toBeUndefined();
  });
});
