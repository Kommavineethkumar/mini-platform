// `work.together` v1 (docs/design/creative-build-together.md): the parsers, the limits, the provider helper and the consumer
// source, over a faked link.
import { describe, expect, it, vi } from "vitest";
import type { LinkConsumer, LinkStatus, MiniLink, ProvideOptions } from "../src/link";
import { LINK_LIMITS } from "../src/link";
import {
  fitTogetherState, isTogetherTurn, madeTogetherText, parseTogetherAnswer, parseTogetherBuild, parseTogetherCredit, parseTogetherState, parseTogetherStop,
  serveWorkTogether, togetherAskWords, togetherBusy, togetherNamesText, togetherTurn, WORK_TOGETHER_LIMITS, WORK_TOGETHER_LINK, WORK_TOGETHER_VERSION,
  workTogetherSource,
} from "../src/workTogether";

const TURN = "abcDEF234ghjkmnp";
const BUILD = { turn: TURN, ask: "A packing list\nwith a checkbox per item", session: "Offsite", by: "Ana", fresh: true };

describe("turns and words", () => {
  it("makes turn words that read back as turns", () => {
    for (let i = 0; i < 20; i++) expect(isTogetherTurn(togetherTurn())).toBe(true);
    for (const bad of ["short", "has space here!!", 3, null, "x".repeat(30)]) expect(isTogetherTurn(bad)).toBe(false);
  });
  it("keeps line breaks in an ask, folds the rest and cuts it", () => {
    expect(togetherAskWords("  one\u0007 two\r\n\n\n\nthree  ")).toBe("one two\n\nthree");
    expect(togetherAskWords("x".repeat(2000))).toHaveLength(WORK_TOGETHER_LIMITS.ask);
  });
  it("busy only while writing or checking", () => {
    expect(["idle", "writing", "checking", "done", "stopped", "failed"].map((p) => togetherBusy(p as never))).toEqual([false, true, true, false, false, false]);
  });
});

describe("parseTogetherBuild: what Builder reads", () => {
  it("takes exactly the five keys", () => {
    expect(parseTogetherBuild(BUILD)).toEqual(BUILD);
    expect(parseTogetherBuild({ ...BUILD, session: " Off\nsite ", by: " Ana " })).toMatchObject({ session: "Off site", by: "Ana" });
  });
  it("refuses anything else, never throws", () => {
    for (const bad of [null, 1, "x", {}, { ...BUILD, extra: 1 }, { ...BUILD, turn: "no" }, { ...BUILD, ask: "  " }, { ...BUILD, ask: "x".repeat(1201) },
      { ...BUILD, fresh: "yes" }, { ...BUILD, by: "b".repeat(61) }, { ...BUILD, session: "s".repeat(121) }, { ...BUILD, ask: 4 }]) {
      expect(parseTogetherBuild(bad)).toBeNull();
    }
  });
  it("reads stop and answers", () => {
    expect(parseTogetherStop({ turn: TURN })).toBe(TURN);
    expect(parseTogetherStop({ turn: TURN, x: 1 })).toBeNull();
    expect(parseTogetherAnswer({ ok: true, extra: 1 })).toEqual({ ok: true });
    expect(parseTogetherAnswer({ ok: false, reason: "busy" })).toEqual({ ok: false, reason: "busy" });
    expect(parseTogetherAnswer("nope")).toEqual({ ok: false, reason: "refused" });
  });
});

describe("the state", () => {
  it("an idle state carries nothing else", () => {
    expect(fitTogetherState({ phase: "idle", turn: TURN, app: "Secret", at: 5.4 })).toEqual({ v: 1, phase: "idle", at: 5 });
    expect(fitTogetherState({ phase: "writing", at: 1 })).toEqual({ v: 1, phase: "idle", at: 1 });
  });
  it("fits words, steps and the screen", () => {
    const s = fitTogetherState({
      phase: "writing", turn: TURN, app: ` ${"a".repeat(90)} `, steps: ["One", "", "Two", "Three", "Four", "Five", "Six"], step: 9, doing: "Changing\nthe heading",
      screen: [{ k: "heading", t: "Packing list" }, { k: "button", t: "Add" }], at: 3,
    });
    expect(s.app).toHaveLength(WORK_TOGETHER_LIMITS.app);
    expect(s.steps).toEqual(["One", "Two", "Three", "Four", "Five"]);
    expect(s.step).toBe(4);
    expect(s.doing).toBe("Changing the heading");
    expect(s.screen).toHaveLength(2);
  });
  it("leaves the screen's last parts out to fit the link", () => {
    const screen = Array.from({ length: 40 }, (_, i) => ({ k: "heading" as const, t: `${i}`.padEnd(60, "x") }));
    const s = fitTogetherState({ phase: "done", turn: TURN, app: "x", doing: "d".repeat(80), steps: ["s".repeat(48)], screen, at: 1 });
    expect(JSON.stringify(s).length).toBeLessThanOrEqual(LINK_LIMITS.stateChars);
  });
  it("parses what it can trust and drops the rest", () => {
    const good = { v: 1, phase: "checking", turn: TURN, app: "Planner", steps: ["Lay out", "Wire it"], step: 1, screen: [{ k: "field", t: "Item" }], at: 9, extra: "dropped" };
    expect(parseTogetherState(good)).toEqual({ v: 1, phase: "checking", turn: TURN, app: "Planner", steps: ["Lay out", "Wire it"], step: 1, screen: [{ k: "field", t: "Item" }], at: 9 });
    for (const bad of [null, {}, { ...good, v: 2 }, { ...good, phase: "dancing" }, { ...good, turn: "x" }, { ...good, steps: [1] }, { ...good, steps: Array(6).fill("s") },
      { ...good, step: 1.5 }, { ...good, at: -1 }, { ...good, app: 4 }, { ...good, screen: "x" }]) {
      expect(parseTogetherState(bad)).toBeNull();
    }
  });
});

function fakeLink() {
  let opts: ProvideOptions | undefined;
  const published: unknown[] = [];
  const subs = { status: new Set<(s: LinkStatus) => void>(), state: new Set<(d: unknown) => void>(), signal: new Set<(v: number[]) => void>() };
  const status: LinkStatus = { link: WORK_TOGETHER_LINK, state: "down", reason: "no_provider" };
  const consumer: LinkConsumer = {
    get status() { return status; },
    on: ((ev: keyof typeof subs, fn: never) => { (subs[ev] as Set<unknown>).add(fn); return () => (subs[ev] as Set<unknown>).delete(fn); }) as LinkConsumer["on"],
    call: (async (name: string, args: unknown) => opts?.onCall?.(name, args, { appId: "creative" })) as LinkConsumer["call"],
    close: vi.fn(),
  };
  const link: MiniLink = {
    consume: () => consumer,
    provide: (_id, o) => { opts = o; return { publish: (d) => { published.push(d); for (const f of subs.state) f(d); }, signal: () => {}, close: vi.fn() }; },
  };
  const goUp = (features?: string[]) => {
    status.state = "up"; status.reason = undefined;
    if (features) status.peer = { appId: "dev.mini.builder", version: "1.1.0", features }; else delete status.peer;
    for (const f of subs.status) f(status);
  };
  const goDown = () => { status.state = "down"; for (const f of subs.status) f(status); };
  return { link, published, goUp, goDown, opts: () => opts };
}

describe("serve and ask", () => {
  it("builds through the link once Builder is up, and passes state on", async () => {
    const f = fakeLink();
    const build = vi.fn(() => ({ ok: true as const }));
    const stop = vi.fn(() => true);
    const served = serveWorkTogether(f.link, { build, stop });
    expect(f.opts()?.features).toEqual(["build", "stop"]);
    const src = workTogetherSource(f.link);
    const states: unknown[] = [];
    src.onState((s) => states.push(s));
    expect(src.up).toBe(false);
    expect(await src.build(BUILD)).toEqual({ ok: false, reason: "unavailable" });
    f.goUp();
    expect(src.up).toBe(true);
    expect(await src.build(BUILD)).toEqual({ ok: true });
    expect(build).toHaveBeenCalledWith(BUILD);
    expect(await src.stop(TURN)).toBe(true);
    served.publish({ phase: "writing", turn: TURN, app: "Planner", at: 2 });
    expect(states.at(-1)).toEqual({ v: 1, phase: "writing", turn: TURN, app: "Planner", at: 2 });
    f.goDown();
    expect(states.at(-1)).toBeNull();
  });
  it("answers busy and refuses bad args without calling Builder", async () => {
    const f = fakeLink();
    const build = vi.fn(async () => ({ ok: false as const, reason: "busy" as const }));
    serveWorkTogether(f.link, { build, stop: () => false });
    const src = workTogetherSource(f.link);
    f.goUp();
    expect(await src.build(BUILD)).toEqual({ ok: false, reason: "busy" });
    expect(await src.build({ ...BUILD, turn: "bad" })).toEqual({ ok: false, reason: "refused" });
    expect(build).toHaveBeenCalledTimes(1);
    expect(await f.opts()?.onCall?.("build", { nope: 1 }, { appId: "x" })).toEqual({ ok: false, reason: "refused" });
    expect(await f.opts()?.onCall?.("other", {}, { appId: "x" })).toBeNull();
  });
  it("a host without links never builds", async () => {
    const src = workTogetherSource(null);
    expect(src.up).toBe(false);
    expect(await src.build(BUILD)).toEqual({ ok: false, reason: "unavailable" });
    src.close();
  });
});

describe("credit (1.1): who made the app", () => {
  const CREDIT = { turn: TURN, names: ["Ana", "Kenji", "Jun"] };
  it("takes exactly the two keys, names as words, refused whole otherwise", () => {
    expect(parseTogetherCredit(CREDIT)).toEqual(CREDIT);
    expect(parseTogetherCredit({ turn: TURN, names: ["  Ana\n Ruiz "] })).toEqual({ turn: TURN, names: ["Ana Ruiz"] });
    const bad: unknown[] = [
      null, [], "x", { names: ["Ana"] }, { turn: TURN }, { ...CREDIT, extra: 1 }, { turn: "bad", names: ["Ana"] },
      { turn: TURN, names: [] }, { turn: TURN, names: "Ana" }, { turn: TURN, names: [1] }, { turn: TURN, names: ["  "] },
      { turn: TURN, names: ["Ana", "Ana"] }, { turn: TURN, names: ["x".repeat(61)] },
      { turn: TURN, names: Array.from({ length: 25 }, (_, i) => `P${i}`) },
    ];
    for (const b of bad) expect(parseTogetherCredit(b)).toBeNull();
    expect(parseTogetherCredit({ turn: TURN, names: Array.from({ length: 24 }, (_, i) => `P${i}`) })?.names).toHaveLength(24);
    expect(parseTogetherCredit({ turn: TURN, names: ["x".repeat(60)] })).not.toBeNull();
  });
  it("says names as a sentence, and the rest as a count", () => {
    expect(togetherNamesText([])).toBe("");
    expect(togetherNamesText(["Ana"])).toBe("Ana");
    expect(togetherNamesText(["Ana", "Kenji"])).toBe("Ana and Kenji");
    expect(madeTogetherText(["Ana", "Kenji", "Jun"])).toBe("Made together by Ana, Kenji and Jun");
    expect(togetherNamesText(["A", "B", "C", "D", "E", "F", "G"])).toBe("A, B, C, D, E and 2 more");
    expect(togetherNamesText(["A", "B", "C", "D", "E", "F", "G"], 7)).toBe("A, B, C, D, E, F and G");
  });
  it("offers credit only when the provider serves it, and a 1.0 Builder simply gets none", async () => {
    const f = fakeLink();
    const credit = vi.fn(() => ({ ok: true as const }));
    serveWorkTogether(f.link, { build: () => ({ ok: true }), stop: () => false, credit });
    expect(f.opts()?.features).toEqual(["build", "stop", "credit"]);
    expect(WORK_TOGETHER_VERSION).toBe("1.1.0");
    const src = workTogetherSource(f.link);
    expect(src.has("credit")).toBe(false);
    expect(await src.credit(CREDIT)).toEqual({ ok: false, reason: "unavailable" });
    f.goUp(["build", "stop"]);
    expect(src.has("credit")).toBe(false);
    expect(await src.credit(CREDIT)).toEqual({ ok: false, reason: "unavailable" });
    expect(credit).not.toHaveBeenCalled();
    f.goUp(["build", "stop", "credit"]);
    expect(src.has("credit")).toBe(true);
    expect(await src.credit(CREDIT)).toEqual({ ok: true });
    expect(credit).toHaveBeenCalledWith(CREDIT);
    expect(await src.credit({ turn: TURN, names: [] })).toEqual({ ok: false, reason: "refused" });
    expect(credit).toHaveBeenCalledTimes(1);
    expect(await f.opts()?.onCall?.("credit", { turn: TURN, names: ["Ana"], by: "x" }, { appId: "x" })).toEqual({ ok: false, reason: "refused" });
    f.goDown();
    expect(src.has("credit")).toBe(false);
  });
  it("a provider without credit does not answer it", async () => {
    const f = fakeLink();
    serveWorkTogether(f.link, { build: () => ({ ok: true }), stop: () => false });
    expect(await f.opts()?.onCall?.("credit", CREDIT, { appId: "x" })).toBeNull();
  });
});
