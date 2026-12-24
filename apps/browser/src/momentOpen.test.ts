// Going to a moment: the player is moved once the page is up, a site that went there by itself is left alone, and a page that has no
// player, or won't move it, stays where it is with one line.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MiniApiError } from "@mini/sdk";
const fx = vi.hoisted(() => ({ hand: vi.fn(async () => {}), openIn: vi.fn(async () => "new"), tabs: [] as unknown[] }));
vi.mock("./pages", () => ({ evalIn: vi.fn(), iframeSrc: { peek: () => ({}) }, pages: { peek: () => ({}) }, visible: { peek: () => true } }));
vi.mock("./live", () => ({ quietToast: vi.fn() }));
vi.mock("./state", () => ({ activeTab: { peek: () => null }, tabs: { peek: () => ({ tabs: fx.tabs }) } }));
vi.mock("./profiles", () => ({ openIn: fx.openIn }));
vi.mock("./viewHandoff", () => ({ handleViewParams: fx.hand }));
const { createMomentOpener, openAtMoment } = await import("./momentOpen");
import type { PassageState } from "./passageOpen";

const URL_ = "https://films.example/watch";
let state: PassageState | null, clock: number, later: { at: number; run: () => void }[];
let player: { found: boolean; at: number; length: number; live?: boolean; on?: boolean; stuck?: boolean } | "closed";
const toasts: string[] = [], moves: number[] = [];
const go = createMomentOpener({
  look: () => state,
  run: async (_id, script) => {
    if (player === "closed") throw new MiniApiError("unsupported_role", "no");
    const to = Number(/var to=(-?\d+)/.exec(script)?.[1]);
    if (to >= 0) { moves.push(to); if (!player.stuck) player.at = to; }
    return { on: false, live: false, ...player };
  },
  leaveReader: () => {}, toast: (t) => { toasts.push(t); },
  wait: async (ms) => { clock += ms; for (const e of later.filter((x) => x.at <= clock)) { later.splice(later.indexOf(e), 1); e.run(); } },
});
beforeEach(() => { state = { url: URL_, at: "ready", front: true }; clock = 0; later = []; toasts.length = moves.length = 0; player = { found: true, at: 20, length: 900 }; vi.clearAllMocks(); fx.tabs = []; });

describe("going to a moment", () => {
  it("moves the player of an open page at once, also when it is close by already", async () => {
    expect(await go("t", 754)).toBe("there"); expect(moves).toEqual([754]); expect(clock).toBeLessThan(500);
    player = { found: true, at: 756, length: 900, on: true };
    expect(await go("t", 754)).toBe("there"); expect(moves).toEqual([754, 754]); expect(toasts).toEqual([]);
  });
  it("waits for the page to load, and leaves a site alone that went there by itself", async () => {
    state = { url: `${URL_}#t=754`, at: "waiting", front: true }; player = { found: true, at: 755, length: 900, on: true };
    later = [{ at: 3000, run: () => { state = { url: URL_, at: "ready", front: true }; } }];
    expect(await go("t", 754)).toBe("there"); expect(moves).toEqual([]); expect(clock).toBeGreaterThan(3000);
  });
  it("waits for a player that is drawn late", async () => {
    state = { url: URL_, at: "waiting", front: true }; player = { found: false, at: 0, length: 0 };
    later = [{ at: 400, run: () => { state = { url: URL_, at: "ready", front: true }; } }, { at: 3500, run: () => { player = { found: true, at: 0, length: 900 }; } }];
    expect(await go("t", 754)).toBe("there"); expect(moves).toEqual([754]); expect(toasts).toEqual([]);
  });
  it("says one line when there is no video, a live one, a shorter one, or one that will not move", async () => {
    const say = async (p: typeof player) => { player = p; toasts.length = 0; const r = await go("t", 754); expect(toasts).toHaveLength(1); return [r, toasts[0]]; };
    expect(await say({ found: false, at: 0, length: 0 })).toEqual(["none", "There is no video on this page to take to 12:34."]);
    expect(await say({ found: true, at: 5, length: 0, live: true })).toEqual(["live", "This is live, so there is no 12:34 to go to."]);
    expect(await say({ found: true, at: 5, length: 60 })).toEqual(["short", "The video on this page is shorter than 12:34."]);
    expect(moves).toEqual([]);
    expect(await say({ found: true, at: 5, length: 900, stuck: true })).toEqual(["refused", "This page didn’t let Mini go to 12:34."]);
    expect(await say("closed")).toEqual(["unread", "Mini can’t move the video on this page. The moment is at 12:34."]);
  });
  it("says nothing about an advert before a YouTube video, or for a tab that is not in front", async () => {
    state = { url: "https://www.youtube.com/watch?v=abcdefghijk&t=754s", at: "waiting", front: true }; player = { found: true, at: 1, length: 15 };
    later = [{ at: 200, run: () => { if (state) state = { ...state, at: "ready" }; } }];
    expect(await go("t", 754)).toBe("short"); expect(toasts).toEqual([]);
    state = { url: URL_, at: "ready", front: false }; player = { found: false, at: 0, length: 0 };
    expect(await go("t", 754)).toBe("none"); expect(toasts).toEqual([]);
  });
  it("ends in silence when the tab closes, moves on, or is asked for another moment", async () => {
    player = { found: false, at: 0, length: 0 };
    later = [{ at: 500, run: () => { state = { url: "https://other.example/", at: "ready", front: true }; } }];
    expect(await go("t", 754)).toBe("left");
    state = null; expect(await go("t", 754)).toBe("left");
    state = { url: URL_, at: "ready", front: true };
    const first = go("t", 754); player = { found: true, at: 0, length: 900 };
    expect([await go("t", 10), await first]).toEqual(["there", "replaced"]); expect(toasts).toEqual([]);
  });
});

describe("a link that names a moment", () => {
  const tab = (id: string, more = {}) => ({ id, url: URL_, private: false, agent: false, lastActive: 1, ...more });
  it("goes to the tab that shows the page, in the profile the link opens in", async () => {
    fx.tabs = [tab("work", { profile: "project:x" }), tab("mine")];
    expect(await openAtMoment(`${URL_}#t=754`, 754, { kind: "personal" })).toBe("mine");
    expect(fx.hand).toHaveBeenCalledExactlyOnceWith({ tabId: "mine", moment: 754 }); expect(fx.openIn).not.toHaveBeenCalled();
  });
  it("opens a tab when only a private or an agent's one shows it", async () => {
    fx.tabs = [tab("p", { private: true }), tab("g", { agent: true })];
    expect(await openAtMoment(`${URL_}#t=754`, 754, { kind: "personal" })).toBe("new");
    expect(fx.openIn).toHaveBeenCalledExactlyOnceWith(`${URL_}#t=754`, { kind: "personal" }); expect(fx.hand).not.toHaveBeenCalled();
  });
});
