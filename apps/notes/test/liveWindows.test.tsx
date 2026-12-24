// @vitest-environment happy-dom
// Live windows (Labs): which lines of a note are live windows, the feed that follows them (ask once, watch while visible,
// take each publish, keep the last look on this device), and the preview drawing a window in place of the link's line.
import { describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { fitWorkGlance, glanceState, WORK_GLANCE_CALL, WORK_GLANCE_LINK, WORK_GLANCE_WATCH, type LinkConsumer, type LinkStatus, type MiniLink, type WorkGlance } from "@mini/sdk";
import { LiveWindowsFeed, liveWindowLab, liveWindowLinks, readSnapshot, SNAPSHOT_KEY, type LiveWindowState } from "../src/liveWindows";
import { Markdown } from "../src/markdown";
import { liveWindowBlock, LiveWindowsContext, NEVER_SEEN, OFFLINE_WORDS } from "../src/ui/LiveWindowBlock";

/** The value, or a thrown error when it is missing (tests only). */
function must<T>(v: T | null | undefined): T {
  if (v == null) throw new Error("missing");
  return v;
}

const LINK = (s: string) => `mini://open?app=dev.mini.creative&view=main&session=${s}&ws=local:ws_1`;
const glance = (session: string, n = 1): WorkGlance => must(fitWorkGlance({
  session, title: "Spring launch", kind: "brainstorm",
  lanes: [{ title: "Ideas", count: n }, { title: "Shortlist", count: 0 }, { title: "Decided", count: 0 }],
  latest: Array.from({ length: n }, (_, i) => ({ id: `c${i}`, text: `Idea ${i}`, lane: 0, at: i })), at: 5,
}));

describe("liveWindowLinks", () => {
  it("finds session links on lines of their own, in order, once each, never inside code", () => {
    const text = [
      "# Plan", LINK("s1"), `Read this: ${LINK("s2")}`, "```", LINK("s3"), "```", `  ${LINK("s4")}  `, LINK("s1"),
      "mini://open?app=dev.mini.canvas&session=s5",
    ].join("\n");
    expect(liveWindowLinks(text).map((t) => t.session)).toEqual(["s1", "s4"]);
    expect(liveWindowLinks(text)[0]).toEqual({ session: "s1", ws: "local:ws_1" });
  });
  it("follows four at most", () => {
    expect(liveWindowLinks(["a", "b", "c", "d", "e"].map(LINK).join("\n"))).toHaveLength(4);
  });
  it("the lab is on only when the setting is exactly true", () => {
    expect(liveWindowLab({ labsLiveWindow: true })).toBe(true);
    expect(liveWindowLab({ labsLiveWindow: "true" })).toBe(false);
    expect(liveWindowLab(undefined)).toBe(false);
  });
});

describe("readSnapshot", () => {
  it("reads back a kept look of the same session only", () => {
    const g = glance("s1");
    expect(readSnapshot("s1", { glance: g, seenAt: 9 })).toEqual({ glance: g, seenAt: 9 });
    for (const bad of [null, {}, { glance: g }, { glance: g, seenAt: -1 }, { glance: { ...g, session: "s2" }, seenAt: 9 }, { glance: { nope: 1 }, seenAt: 1 }]) {
      expect(readSnapshot("s1", bad)).toBeNull();
    }
  });
});

function fakeLink(up: boolean) {
  const calls: [string, unknown][] = [];
  const subs = new Map<string, Set<(v: unknown) => void>>();
  let status: LinkStatus = { link: WORK_GLANCE_LINK, state: up ? "up" : "down" };
  const emit = (ev: string, v: unknown) => { for (const f of subs.get(ev) ?? []) f(v); };
  const link: Pick<MiniLink, "consume"> = {
    consume: () => ({
      get status() { return status; },
      on: ((ev: string, fn: (v: unknown) => void) => { if (!subs.has(ev)) subs.set(ev, new Set()); subs.get(ev)?.add(fn); return () => { subs.get(ev)?.delete(fn); }; }) as unknown as LinkConsumer["on"],
      call: async (name: string, args: unknown) => {
        calls.push([name, args]);
        if (name === WORK_GLANCE_CALL) return glance((args as { session: string }).session);
        if (name === WORK_GLANCE_WATCH) return { ok: true };
        return null;
      },
      close() {},
    }) as LinkConsumer,
  };
  return { link, calls, emit, setUp: (u: boolean) => { status = { link: WORK_GLANCE_LINK, state: u ? "up" : "down" }; emit("status", status); } };
}

function memKv(seed: Record<string, unknown> = {}) {
  const store = new Map(Object.entries(seed));
  return { store, get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, v); } };
}

describe("LiveWindowsFeed", () => {
  it("asks each session, watches them all, takes each publish, and keeps the last look", async () => {
    const f = fakeLink(true);
    const kv = memKv();
    let state: ReadonlyMap<string, LiveWindowState> = new Map();
    const feed = new LiveWindowsFeed(["s1", "s2"], { link: f.link, kv, now: () => 100 }, (s) => { state = s; });
    await vi.waitFor(() => expect(f.calls.some(([n]) => n === WORK_GLANCE_WATCH)).toBe(true));
    expect(f.calls.filter(([n]) => n === WORK_GLANCE_CALL).map(([, a]) => a)).toEqual([{ session: "s1" }, { session: "s2" }]);
    expect(f.calls.find(([n]) => n === WORK_GLANCE_WATCH)?.[1]).toEqual({ sessions: ["s1", "s2"] });
    expect(state.get("s1")).toMatchObject({ live: true, seenAt: 100, glance: { session: "s1", cards: 1 } });
    // Creative publishes a new card in s1.
    f.emit("state", glanceState([glance("s1", 2)]));
    expect(state.get("s1")?.glance?.cards).toBe(2);
    expect(kv.store.get(SNAPSHOT_KEY("s1"))).toMatchObject({ seenAt: 100 });
    // Creative goes away: the windows keep their looks and stop saying live.
    f.setUp(false);
    expect(state.get("s1")).toMatchObject({ live: false, glance: { cards: 2 } });
    feed.close();
  });

  it("with Creative not running, shows the look kept on this device", async () => {
    const f = fakeLink(false);
    const kv = memKv({ [SNAPSHOT_KEY("s1")]: { glance: glance("s1", 3), seenAt: 42 } });
    let state: ReadonlyMap<string, LiveWindowState> = new Map();
    const feed = new LiveWindowsFeed(["s1"], { link: f.link, kv }, (s) => { state = s; });
    await vi.waitFor(() => expect(state.get("s1")?.glance?.cards).toBe(3));
    expect(state.get("s1")).toMatchObject({ live: false, seenAt: 42 });
    expect(f.calls).toEqual([]);
    feed.close();
  });

  it("a hidden note does not renew the watch", async () => {
    const f = fakeLink(true);
    const feed = new LiveWindowsFeed(["s1"], { link: f.link, kv: null, visible: () => false }, () => {});
    await vi.waitFor(() => expect(f.calls.some(([n]) => n === WORK_GLANCE_CALL)).toBe(true));
    await new Promise((r) => setTimeout(r, 10));
    expect(f.calls.some(([n]) => n === WORK_GLANCE_WATCH)).toBe(false);
    feed.close();
  });
});

describe("in the preview", () => {
  const draw = (text: string, windows: ReadonlyMap<string, LiveWindowState>, on = true) => {
    const root = document.createElement("div");
    document.body.append(root);
    act(() => { render(<LiveWindowsContext.Provider value={windows}><Markdown text={text} block={on ? liveWindowBlock : undefined} /></LiveWindowsContext.Provider>, root); });
    return root;
  };

  it("a session link on its own line is a window; the lines around it read as before", () => {
    const root = draw(`Before\n\n${LINK("s1")}\n\nAfter`, new Map([["s1", { glance: glance("s1", 2), live: true, seenAt: 1 }]]));
    expect(root.querySelector("section.livewin")?.getAttribute("aria-label")).toBe("Brainstorm: Spring launch");
    expect([...root.querySelectorAll("p")].map((p) => p.textContent)).toEqual(["Before", "After"]);
    expect(root.querySelector(".md-block")?.getAttribute("data-block-line")).toBe("2");
  });

  it("before it has been seen, it offers Hop in; when Creative has gone, it says where to watch it live", () => {
    expect(draw(LINK("s1"), new Map()).querySelector(".livewin-unseen")?.textContent).toContain(NEVER_SEEN);
    const off = draw(LINK("s1"), new Map([["s1", { glance: glance("s1"), live: false, seenAt: 1 }]]));
    expect(off.querySelector(".livewin-offline")?.textContent).toBe(OFFLINE_WORDS);
  });

  it("with the lab off, the link reads as the text it is", () => {
    const root = draw(LINK("s1"), new Map(), false);
    expect(root.querySelector(".livewin, .livewin-unseen")).toBeNull();
    expect(root.querySelector("p")?.textContent).toBe(LINK("s1"));
  });
});
