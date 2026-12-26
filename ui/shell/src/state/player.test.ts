import { describe, expect, it } from "vitest";
import { ASK_FRONT_MS, ASK_MS, ASK_OPEN_MS, ASK_PIP_MS, askIn, cameBack, orderPlaying, placeSaid, plainName, readPlaying, said, unnamed, type Playing } from "./player";

const raw = { id: "t1", kind: "page", playing: true, since: 10, reach: true, title: "The harbour", by: "Tide tables", at: 250, length: 1920, seek: true, speed: true, rate: 1 };
const one = (o: object = {}): Playing => { const p = readPlaying({ players: [{ ...raw, ...o }] }, "v1")?.[0]; if (!p) throw new Error("dropped"); return p; };

describe("the Browser's answer is checked again", () => {
  it("is null when the switch is off there or it is no answer", () => {
    for (const v of [null, undefined, {}, { players: null }, { players: "x" }]) expect(readPlaying(v, "v1")).toBeNull();
  });
  it("drops what it can't use, and never names a private, an Agent's or an unnamed tab", () => {
    expect(readPlaying({ players: [null, 3, { ...raw, id: "" }, { ...raw, kind: "bank" }, { ...raw, playing: "yes" }] }, "v1")).toEqual([]);
    for (const kind of ["private", "agent", "plain"]) expect(JSON.stringify(one({ kind }))).not.toMatch(/harbour|Tide|1920/);
    expect(one({ length: -5, title: "\u202e", rate: "2", continueAt: 9 })).not.toMatchObject({ length: expect.anything() });
    expect(one({ seek: false, continueAt: 9 })).not.toHaveProperty("continueAt");
  });
  it("takes eight at most", () => { expect(readPlaying({ players: Array.from({ length: 40 }, (_, i) => ({ ...raw, id: `t${i}` })) }, "v1")).toHaveLength(8); });
});

it("the latest to start is in front, and a pause moves nothing", () => {
  const list = [one({ id: "a", since: 1 }), one({ id: "b", since: 9, playing: false, pausedAt: 20 }), one({ id: "c", since: 5 })];
  expect(orderPlaying(list).map((p) => p.id)).toEqual(["b", "c", "a"]);
});
it("unnamed keeps only that it plays", () => {
  expect(JSON.stringify(unnamed(one()))).not.toMatch(/harbour|Tide|1920|250/);
  expect(plainName(unnamed(one()))).toBe("A tab is playing");
  expect(plainName(one({ kind: "private", playing: false }))).toBe("A private tab is paused");
});

describe("how often it asks", () => {
  const base = { heard: true, open: false, inFront: () => false };
  it.each<[string, Parameters<typeof askIn>[0], number | null]>([
    ["nothing plays", { ...base, items: [], heard: false }, null],
    ["a sound just began", { ...base, items: [] }, ASK_MS],
    ["the control shows", { ...base, items: [one()] }, ASK_MS],
    ["the panel shows a moving place", { ...base, items: [one()], open: true }, ASK_OPEN_MS],
    ["the panel shows a paused one", { ...base, items: [one({ playing: false })], open: true }, ASK_MS],
    ["a picture in picture window is open", { ...base, items: [one({ pip: "on" })] }, ASK_PIP_MS],
    ["it is all in front of the person", { ...base, items: [one()], inFront: () => true }, ASK_FRONT_MS],
  ])("%s", (_, o, ms) => { expect(askIn(o)).toBe(ms); });
});

describe("back from picture in picture", () => {
  const was = one({ pip: "on", at: 100 });
  it("only when the same thing plays on from where it was", () => {
    expect(cameBack(was, one({ pip: "can", at: 102 }), 2000)).toBe(true);
    expect(cameBack(was, one({ pip: "can", at: 102, playing: false }), 2000)).toBe(false); // the window was closed
    expect(cameBack(was, one({ pip: "can", at: 1 }), 2000)).toBe(false);
    expect(cameBack(was, one({ pip: "can", at: 102, title: "Next" }), 2000)).toBe(false);
    expect(cameBack(was, was, 2000)).toBe(false);
    expect(cameBack(undefined, one(), 2000)).toBe(false);
  });
});

it("says times in words", () => {
  expect(placeSaid(250, 1920)).toBe("4 minutes 10 seconds of 32 minutes");
  expect([said(0), said(1), said(3661)]).toEqual(["the start", "1 second", "1 hour 1 minute 1 second"]);
});
