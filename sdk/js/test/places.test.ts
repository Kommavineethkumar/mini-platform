// @vitest-environment happy-dom
// This app's own room in the person's other places: `mini.places` asks the shell and reads its answers strictly (CONTRACT § 5).
// It never throws: no shell, an older one or a slow one reads as no other places, or as failed.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMini } from "../src/index";
import { makePlaces, readLookAnswer, readPlacesAnswer, readTakeAnswer, type TakeAsk } from "../src/places";
import { fakeRoot, makeFetch, makeShell, tick } from "./harness";

const HOME = { context: { workspace: "local:home" }, kind: "personal", label: { workspace: "Home" }, state: "ready", entries: [{ id: "a", value: { title: "A" } }] };
const TEAM = { context: { account: "acc", org: "o", workspace: "acc/w", project: "p" }, kind: "project", label: { workspace: "Design", project: "Site", org: "Acme" }, state: "failed", entries: [] };

afterEach(() => { vi.useRealTimers(); });

describe("mini.places", () => {
  async function start() {
    const shell = makeShell({});
    const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root: fakeRoot(), document });
    await mini.ready();
    const asked = async (type: string) => {
      for (let i = 0; i < 5 && !shell.fromApp.some((m) => m.type === type); i++) await tick();
      return shell.fromApp.find((m) => m.type === type);
    };
    return { shell, mini, asked };
  }
  it("asks how many there are with nothing but an id", async () => {
    const { shell, mini, asked } = await start();
    const p = mini.places.count();
    const msg = await asked("places.count");
    expect(msg).toEqual({ mini: 1, type: "places.count", id: expect.any(String) });
    shell.send({ type: "places.count.result", re: msg.id, count: 3 });
    await expect(p).resolves.toBe(3);
  });
  it("asks for a room by its name, and gives what the shell read", async () => {
    const { shell, mini, asked } = await start();
    const p = mini.places.read("sessions");
    const msg = await asked("places.read");
    expect(msg).toEqual({ mini: 1, type: "places.read", id: expect.any(String), room: "sessions" });
    shell.send({ type: "places.read.result", re: msg.id, answer: { ok: true, places: [HOME, TEAM], more: 2 } });
    await expect(p).resolves.toEqual({ ok: true, places: [HOME, TEAM], more: 2 });
  });
  it("asks to take something with what it is given and nothing else, and gives the answer", async () => {
    const { shell, mini, asked } = await start();
    const ask: TakeAsk = { view: "main", params: { carry: 1 }, carries: "shape", what: { title: "Names" } };
    const p = mini.places.take({ ...ask, extra: 1 } as TakeAsk);
    const msg = await asked("places.take");
    expect(msg).toEqual({ mini: 1, type: "places.take", id: expect.any(String), ...ask });
    shell.send({ type: "places.take.result", re: msg.id, answer: { ok: true, place: "x" } });
    await expect(p).resolves.toEqual({ ok: true });
  });
  it("asks for one room of one place, and gives what the shell read", async () => {
    const { shell, mini, asked } = await start();
    const p = mini.places.look(TEAM.context, "s.abc");
    const msg = await asked("places.look");
    expect(msg).toEqual({ mini: 1, type: "places.look", id: expect.any(String), context: TEAM.context, room: "s.abc" });
    shell.send({ type: "places.look.result", re: msg.id, answer: { ok: true, entries: HOME.entries, more: 1, large: ["big"], by: "x" } });
    await expect(p).resolves.toEqual({ ok: true, entries: HOME.entries, more: 1, large: ["big"] });
  });
  it("does not throw before the shell is there", async () => {
    const mini = createMini({ bridge: makeShell({}).bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root: fakeRoot(), document });
    await expect(mini.places.count()).resolves.toBe(0);
    await expect(mini.places.read("sessions")).resolves.toEqual({ ok: false, reason: "failed" });
  });
});

describe("makePlaces", () => {
  it("reads anything but a whole, positive count as none", async () => {
    for (const count of [undefined, null, "3", -1, 1.5, Number.NaN, 0]) expect(await makePlaces(async () => ({ count })).count()).toBe(0);
  });
  it("waits 3 s for the count and 25 s for a reading, and takes a refusal of the bridge as no answer", async () => {
    const ask = vi.fn(async () => { throw new Error("timeout"); });
    const places = makePlaces(ask);
    expect(await places.count()).toBe(0);
    expect(await places.read("sessions")).toEqual({ ok: false, reason: "failed" });
    expect(ask.mock.calls).toEqual([["places.count", {}, 3000], ["places.read", { room: "sessions" }, 25_000]]);
  });
});

describe("taking something to another place", () => {
  it("waits fifteen minutes, and takes a shell that never answers as a refusal", async () => {
    const ask = vi.fn(async () => { throw new Error("timeout"); });
    const it = { view: "main", params: {}, carries: "words", what: { title: "N" } } as const;
    expect(await makePlaces(ask).take(it)).toEqual({ ok: false, reason: "refused" });
    expect(ask).toHaveBeenCalledWith("places.take", it, 900_000);
  });
  it("keeps the reasons it knows, and reads anything else as failed", () => {
    for (const reason of ["cancelled", "hidden", "refused", "nowhere", "failed"]) expect(readTakeAnswer({ ok: false, reason })).toEqual({ ok: false, reason });
    for (const x of [undefined, null, "x", [], {}, { ok: "yes" }, { ok: false, reason: "x" }]) expect(readTakeAnswer(x)).toEqual({ ok: false, reason: "failed" });
  });
});

describe("looking into one room", () => {
  it("waits 12 s, and takes a shell that never answers as failed", async () => {
    const ask = vi.fn(async () => { throw new Error("timeout"); });
    expect(await makePlaces(ask).look(HOME.context, "s.a")).toEqual({ ok: false, reason: "failed" });
    expect(ask).toHaveBeenCalledWith("places.look", { context: HOME.context, room: "s.a" }, 12_000);
  });
  it("keeps the reasons it knows, and reads anything else as failed", () => {
    for (const reason of ["hidden", "refused", "gone", "failed"]) expect(readLookAnswer({ ok: false, reason })).toEqual({ ok: false, reason });
    for (const x of [undefined, null, "x", [], {}, { ok: "yes", entries: [] }, { ok: true }, { ok: true, entries: {} }, { ok: false, reason: "cancelled" }]) expect(readLookAnswer(x)).toEqual({ ok: false, reason: "failed" });
  });
  it("bounds the entries, and drops what is malformed", () => {
    const entries = [...Array.from({ length: 2005 }, (_, i) => ({ id: `e${i}`, value: i, by: "u" }))];
    const r = readLookAnswer({ ok: true, entries, more: -1, large: "x" });
    expect(r.ok && r.entries).toHaveLength(2000);
    expect(r.ok && r.entries[0]).toEqual({ id: "e0", value: 0 });
    expect(readLookAnswer({ ok: true, entries: [null, { id: "", value: 1 }, { id: "i".repeat(257), value: 1 }, { id: "b" }, { id: "i".repeat(256), value: 1 }], large: [5, "", "a"] })).toEqual({ ok: true, entries: [{ id: "i".repeat(256), value: 1 }], large: ["a"] });
  });
});

describe("readPlacesAnswer", () => {
  const places = (list: unknown[], over = {}) => { const r = readPlacesAnswer({ ok: true, places: list, ...over }); return r.ok ? r.places : r; };
  it("keeps the reasons it knows, and reads anything else as failed", () => {
    for (const reason of ["hidden", "refused", "failed"]) expect(readPlacesAnswer({ ok: false, reason })).toEqual({ ok: false, reason });
    for (const x of [undefined, null, "x", [], {}, { ok: false, reason: "x" }, { ok: true }, { ok: true, places: {} }, { ok: "yes", places: [] }]) expect(readPlacesAnswer(x)).toEqual({ ok: false, reason: "failed" });
  });
  it("drops a place that is not whole, or whose kind is not what its context says", () => {
    expect(places([
      HOME, null, "x", { ...HOME, context: {} }, { ...HOME, context: { workspace: 5 } }, { ...HOME, context: { workspace: "w", project: 7 } }, { ...HOME, label: {} }, { ...HOME, kind: "org" },
      { ...HOME, kind: "workspace" }, { ...TEAM, kind: "personal" }, { ...HOME, state: "maybe" }, { ...HOME, entries: "x" },
    ])).toEqual([HOME]);
  });
  it("drops malformed entries and anything extra, and a failed place carries none", () => {
    expect(places([{ ...HOME, folder: "/x", entries: [{ id: "a", value: 1, by: "u" }, { id: "", value: 1 }, { id: "i".repeat(65), value: 1 }, { id: "b" }, null] }])).toEqual([{ ...HOME, entries: [{ id: "a", value: 1 }] }]);
    expect(places([{ ...TEAM, entries: [{ id: "a", value: 1 }] }])).toEqual([TEAM]);
  });
  it("bounds the places and the entries", () => {
    const entries = Array.from({ length: 450 }, (_, i) => ({ id: `e${i}`, value: i }));
    const out = places(Array.from({ length: 50 }, () => ({ ...HOME, entries })));
    expect(out).toHaveLength(40);
    expect(Array.isArray(out) && out[0].entries).toHaveLength(400);
  });
  it("says how many were left out only when some were", () => {
    expect(readPlacesAnswer({ ok: true, places: [], more: 0 })).toEqual({ ok: true, places: [] });
    expect(readPlacesAnswer({ ok: true, places: [], more: "4" })).toEqual({ ok: true, places: [] });
  });
});
