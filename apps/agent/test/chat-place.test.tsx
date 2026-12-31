// @vitest-environment happy-dom
// Pins as places in the Agent (design hub sidebar.html#gravity, #places; queue row 12): a pinned chat keeps which message the
// person was reading and how far down it, and going back opens the chat there, or at its end with a plain note when the
// message is gone. Only the view moves: nothing is sent, run or changed in a chat, and nothing of the spot is in the entry.
import { render } from "preact";
import { act } from "preact/test-utils";
import { useRef } from "preact/hooks";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CHAT_PLACES_KEY, MAX_SPOTS, keepPinned, placeActions, placeStateOf, readChatPlaces, resolveChatSpot, scrollTopFor, spotFromView,
  SPOT_GONE_NOTE, withSpot, withoutSpot, type ChatSpot,
} from "../src/core/place";
import { ChatPlacesStore, goBack, keepSpot, pinChat, placesFor, useThreadPlace } from "../src/ui/chatPlace";
import { chatEntries, publishSidebar } from "../src/ui/sidebar";

/** The value, or a clear failure when the test setup did not produce it. */
function must<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`Expected ${what}`);
  return v;
}

const spot = (item: string, frac = 0.5, px = 100, at = 1): ChatSpot => ({ v: 1, item, frac, px, at });

describe("the spot (pure)", () => {
  it("is the message at the top of the view and how far down it", () => {
    const rows = [{ id: "u1", top: 0, height: 100 }, { id: "r1", top: 100, height: 400 }, { id: "u2", top: 500, height: 50 }];
    expect(spotFromView(0, rows, 7)).toEqual({ v: 1, item: "u1", frac: 0, px: 0, at: 7 });
    expect(spotFromView(200, rows, 7)).toEqual({ v: 1, item: "r1", frac: 0.25, px: 100, at: 7 });
    // Past every message (an empty space at the end): the last one.
    expect(spotFromView(900, rows, 7)?.item).toBe("u2");
    expect(spotFromView(0, [])).toBeNull();
  });

  it("comes back at the same share of the message, even when the message grew or shrank", () => {
    expect(scrollTopFor(spot("r1", 0.25, 100), { top: 100, height: 400 })).toBe(200);
    expect(scrollTopFor(spot("r1", 0.25, 100), { top: 300, height: 800 })).toBe(500);
    // No height to measure yet: the pixels kept.
    expect(scrollTopFor(spot("r1", 0.25, 100), { top: 300, height: 0 })).toBe(400);
  });

  it("is read back defensively and kept per chat, newest last", () => {
    expect(readChatPlaces(null).spots).toEqual([]);
    expect(readChatPlaces({ v: 2, spots: [] }).spots).toEqual([]);
    const raw = { v: 1, spots: [{ conv: "a", spot: spot("x") }, { conv: "a", spot: spot("y") }, { conv: "b", spot: { ...spot("x"), frac: 3 } }, { conv: "c", spot: spot("z") }, null] };
    expect(readChatPlaces(raw).spots.map((e) => [e.conv, e.spot?.item])).toEqual([["a", "x"], ["c", "z"]]);
    let p = readChatPlaces(raw);
    p = withSpot(p, "a", spot("new"));
    expect(p.spots.map((e) => e.conv)).toEqual(["c", "a"]);
    expect(withoutSpot(p, "a").spots.map((e) => e.conv)).toEqual(["c"]);
    expect(keepPinned(p, new Set(["a"])).spots.map((e) => e.conv)).toEqual(["a"]);
    for (let i = 0; i < MAX_SPOTS + 5; i++) p = withSpot(p, `k${i}`, spot("m"));
    expect(p.spots).toHaveLength(MAX_SPOTS);
  });

  it("says whether the message is still in the chat, and offers the place actions", () => {
    expect(resolveChatSpot(["a", "b"], spot("b"))).toBe("kept");
    expect(resolveChatSpot(["a"], spot("b"))).toBe("gone");
    expect(placeStateOf(["a"], spot("a"))).toBe("kept");
    expect(placeStateOf(["a"], spot("b"))).toBe("moved");
    expect(placeStateOf(null, spot("b"))).toBe("kept");
    expect(placeStateOf(["a"], undefined)).toBeNull();
    expect(placeActions("kept").map((a) => a.id)).toEqual(["place", "unpin", "spot", "addPlace"]);
    expect(placeActions("moved").map((a) => a.id)).toEqual(["unpin", "spot", "forgetSpot"]);
    expect(placeActions(null).map((a) => a.id)).toEqual(["unpin", "spot"]);
  });
});

it("keeps the new workspace’s pinned places when an older read resolves later", async () => {
  const kv = fakeKv();
  let release: (value: unknown) => void = () => {};
  kv.get.mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
  const current = { v: 1, spots: [{ conv: "current", spot: spot("now") }] };
  kv.get.mockResolvedValueOnce(current);
  const places = new ChatPlacesStore(kv);
  const notice = vi.fn();
  places.subscribe(notice);
  const first = places.load();
  await places.load(true);
  release({ v: 1, spots: [{ conv: "old", spot: spot("before") }] });
  await first;
  expect(places.places.spots).toEqual(current.spots);
  expect(notice).toHaveBeenCalledTimes(1);
});

describe("a pinned chat's sidebar row", () => {
  const convs = [
    { id: "p", title: "Pinned", updatedAt: 1, pinned: true },
    { id: "q", title: "Plain", updatedAt: 2 },
  ] as never;
  it("is a place (same action ids as a pinned note or file) and carries nothing of the spot", () => {
    const e = chatEntries(convs, "q", undefined, (c) => (c.id === "p" ? "moved" : null));
    expect(must(must(e.find((x) => x.id === "p"), "entry p").actions, "actions of p").map((a) => a.id)).toEqual(["unpin", "spot", "forgetSpot", "archive"]);
    expect(must(must(e.find((x) => x.id === "q"), "entry q").actions, "actions of q").map((a) => a.id)).toEqual(["pin", "archive"]);
    expect(JSON.stringify(e)).not.toContain("frac");
  });
});

// ---------------------------------------------------------------- the press flows, with a fake controller and thread

function fakeKv() {
  const data = new Map<string, unknown>();
  return { data, get: vi.fn(async (k: string) => data.get(k)), set: vi.fn(async (k: string, v: unknown) => { data.set(k, JSON.parse(JSON.stringify(v))); }) };
}

function fakeController(items: string[]) {
  const kv = fakeKv();
  const toasts: string[] = [];
  const state = {
    convs: [{ id: "c1", title: "Ring buffers", updatedAt: 1, pinned: false }, { id: "c2", title: "Other", updatedAt: 2 }] as { id: string; title: string; updatedAt: number; pinned?: boolean; archived?: boolean }[],
    conv: { id: "c1", items: items.map((id) => ({ id })) } as { id: string; items: { id: string }[] } | undefined,
    runs: {},
  };
  const c = {
    mini: { kv, ui: { toast: (t: string) => toasts.push(t) } },
    state,
    pin: vi.fn(async (id: string, on: boolean) => { state.convs = state.convs.map((x) => (x.id === id ? { ...x, pinned: on } : x)); }),
    open: vi.fn(async (id: string) => { state.conv = { id, items: items.map((x) => ({ id: x })) }; return true; }),
    runningConversations: () => new Set<string>(),
    subscribe: () => () => {},
    send: vi.fn(), stop: vi.fn(), archive: vi.fn(),
  };
  return { c, kv, toasts };
}

/** A thread with three messages, each 200 px tall, in a 300 px tall scroller. */
function Harness({ c, convId, ids }: { c: { state: { conv?: { items: { id: string }[] } } }; convId: string; ids: string[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const note = useThreadPlace({
    convId, itemIds: ids, start: 0, active: true, tick: ids.length, scroller: () => ref.current, mountFrom: () => {}, showThread: () => {},
  });
  void c;
  return (
    <div class="ag-scroll" ref={ref}>
      <div class="ag-thread">
        {ids.map((id) => <div key={id} data-item={id}>{id}</div>)}
        {note && <div class="note-line" role="status" data-place-note=""><span>{note}</span></div>}
      </div>
    </div>
  );
}

function layOut(host: HTMLElement) {
  const scroller = host.querySelector(".ag-scroll") as HTMLElement;
  let top = 0;
  Object.defineProperty(scroller, "scrollTop", { get: () => top, set: (v: number) => { top = v; }, configurable: true });
  Object.defineProperty(scroller, "scrollHeight", { get: () => 600, configurable: true });
  scroller.getBoundingClientRect = () => ({ top: 0, height: 300 } as DOMRect);
  for (const row of host.querySelectorAll<HTMLElement>("[data-item]")) {
    const i = [...host.querySelectorAll("[data-item]")].indexOf(row);
    row.getBoundingClientRect = () => ({ top: i * 200 - top, height: 200 } as DOMRect);
  }
  return scroller;
}

describe("keeping and going back to a spot", () => {
  let host: HTMLElement | undefined;
  afterEach(() => { if (host) { render(null, host); host.remove(); host = undefined; } });

  it("pinning the open chat keeps the message being read; going back puts the view there and changes nothing", async () => {
    const ids = ["u1", "r1", "u2"];
    const { c, kv } = fakeController(ids);
    host = document.body.appendChild(document.createElement("div"));
    await act(async () => { render(<Harness c={c} convId="c1" ids={ids} />, must(host, "the host")); });
    const scroller = layOut(host);
    scroller.scrollTop = 300; // halfway down r1
    await pinChat(c as never, "c1", true);
    expect(c.pin).toHaveBeenCalledWith("c1", true);
    const kept = (kv.data.get(CHAT_PLACES_KEY) as { spots: { conv: string; spot: ChatSpot }[] }).spots;
    expect(kept.map((e) => [e.conv, e.spot.item, e.spot.frac])).toEqual([["c1", "r1", 0.5]]);

    scroller.scrollTop = 600;
    const going = goBack(c as never, "c1");
    await act(async () => { await new Promise((ok) => setTimeout(ok, 0)); });
    const r = await going;
    expect(r).toEqual({ done: true, found: "kept" });
    expect(scroller.scrollTop).toBe(300);
    expect(host.querySelector("[data-place-note]")).toBeNull();
    // Only the view moved.
    expect(c.send).not.toHaveBeenCalled();
    expect(c.stop).not.toHaveBeenCalled();
    expect(c.open).not.toHaveBeenCalled();
  });

  it("says plainly when the message is gone and shows the end of the chat", async () => {
    const ids = ["u1", "r1", "u2"];
    const { c, kv } = fakeController(ids);
    must(c.state.convs[0], "the first chat").pinned = true;
    kv.data.set(CHAT_PLACES_KEY, { v: 1, spots: [{ conv: "c1", spot: spot("rewound", 0.5, 10) }] });
    placesFor(c as never).loaded = false;
    await placesFor(c as never).load(true);
    host = document.body.appendChild(document.createElement("div"));
    await act(async () => { render(<Harness c={c} convId="c1" ids={ids} />, must(host, "the host")); });
    const scroller = layOut(host);
    const going = goBack(c as never, "c1");
    await act(async () => { await new Promise((ok) => setTimeout(ok, 0)); });
    const r = await going;
    expect(r).toEqual({ done: true, found: "gone" });
    expect(scroller.scrollTop).toBe(600);
    expect(host.querySelector("[data-place-note]")?.textContent).toBe(SPOT_GONE_NOTE);
  });

  it("Remember this spot needs the chat pinned and open here; unpinning ends the place", async () => {
    const ids = ["u1", "r1", "u2"];
    const { c, kv } = fakeController(ids);
    await expect(keepSpot(c as never, "c1")).rejects.toThrow("Pin this chat first");
    must(c.state.convs[0], "the first chat").pinned = true;
    await expect(keepSpot(c as never, "c1")).rejects.toThrow("Open this chat first");
    host = document.body.appendChild(document.createElement("div"));
    await act(async () => { render(<Harness c={c} convId="c1" ids={ids} />, must(host, "the host")); });
    const scroller = layOut(host);
    scroller.scrollTop = 450; // a quarter down u2 (400 to 600)
    const s = await keepSpot(c as never, "c1");
    expect([s.item, s.frac]).toEqual(["u2", 0.25]);
    await pinChat(c as never, "c1", false);
    expect((kv.data.get(CHAT_PLACES_KEY) as { spots: unknown[] }).spots).toEqual([]);
  });

  it("keeps the spot another window remembered meanwhile", async () => {
    const data = new Map<string, unknown>();
    const kv = { get: async (k: string) => structuredClone(data.get(k)), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)) };
    const here = new ChatPlacesStore(kv), there = new ChatPlacesStore(kv);
    await Promise.all([here.load(), there.load()]);
    await here.change((p) => withSpot(p, "a", spot("m1")));
    await there.change((p) => withSpot(p, "b", spot("m2")));
    expect(readChatPlaces(data.get(CHAT_PLACES_KEY)).spots.map((e) => e.conv)).toEqual(["a", "b"]);
    expect(there.places.spots.map((e) => e.conv)).toEqual(["a", "b"]);
  });

  it("does not replace saved places when Remember this spot encounters an unreadable store", async () => {
    const ids = ["u1", "r1", "u2"];
    const { c, kv, toasts } = fakeController(ids);
    for (const chat of c.state.convs) chat.pinned = true;
    const original = { v: 1, spots: [{ conv: "c1", spot: spot("u1") }, { conv: "c2", spot: spot("other-reply") }] };
    kv.data.set(CHAT_PLACES_KEY, original);
    let refuse!: () => void;
    kv.get.mockReturnValueOnce(new Promise((_, reject) => { refuse = () => reject(new Error("Temporary read failure")); }));

    host = document.body.appendChild(document.createElement("div"));
    await act(async () => { render(<Harness c={c} convId="c1" ids={ids} />, must(host, "the host")); });
    layOut(host).scrollTop = 450;
    const handlers: Record<string, (e: { id: string; action?: string }) => Promise<unknown>> = {};
    const mini = { sidebar: { set: async () => {}, on: (n: string, h: never) => { handlers[n] = h; return () => {}; } } };
    const stop = publishSidebar(mini as never, c as never);
    const remember = () => must(handlers.action, "the action handler")({ id: "c1", action: "spot" });

    try {
      const first = remember().catch((error: Error) => error.message);
      refuse();
      const receipt = await first;
      expect(readChatPlaces(kv.data.get(CHAT_PLACES_KEY))).toEqual(original);
      expect(kv.set).not.toHaveBeenCalled();
      expect(toasts).toEqual([]);
      expect(receipt).toContain("couldn’t read the saved chat places");

      expect(await remember()).toEqual({ done: true });
      expect(kv.get).toHaveBeenCalledTimes(2);
      expect(kv.set).toHaveBeenCalledTimes(1);
      expect(readChatPlaces(kv.data.get(CHAT_PLACES_KEY)).spots).toEqual(expect.arrayContaining([
        { conv: "c1", spot: expect.objectContaining({ item: "u2", frac: 0.25 }) },
        { conv: "c2", spot: spot("other-reply") },
      ]));
      expect(toasts).toEqual(["Mini will bring you back to this message in Ring buffers"]);
      expect(c.open).not.toHaveBeenCalled();
      expect(c.send).not.toHaveBeenCalled();
    } finally { stop(); }
  });

  it("pinning a chat that is not open keeps no spot (and drops an old one)", async () => {
    const { c, kv } = fakeController(["u1"]);
    kv.data.set(CHAT_PLACES_KEY, { v: 1, spots: [{ conv: "c2", spot: spot("old") }] });
    await pinChat(c as never, "c2", true);
    expect((kv.data.get(CHAT_PLACES_KEY) as { spots: unknown[] }).spots).toEqual([]);
  });
});

describe("the sidebar's place actions", () => {
  it("answers place, spot, forgetSpot and unpin on the person's press, and the row reads the spot's state", async () => {
    vi.useFakeTimers();
    try {
      const { c, kv, toasts } = fakeController(["u1", "r1"]);
      must(c.state.convs[0], "the first chat").pinned = true;
      c.state.conv = undefined;
      kv.data.set(CHAT_PLACES_KEY, { v: 1, spots: [{ conv: "c1", spot: spot("gone-item") }] });
      const store = { getConversation: vi.fn(async (id: string) => ({ id, items: [{ id: "u1" }, { id: "r1" }] })) };
      const sets: { id: string; actions?: { id: string }[] }[][] = [];
      const handlers: Record<string, (e: { id: string; action?: string }) => Promise<unknown>> = {};
      const mini = { sidebar: { set: async (e: never) => { sets.push(e); }, on: (n: string, h: never) => { handlers[n] = h; return () => {}; } } };
      const stop = publishSidebar(mini as never, { ...c, store } as never);
      await vi.advanceTimersByTimeAsync(600);
      const row = () => must(must(sets[sets.length - 1], "a sidebar set").find((e) => e.id === "c1"), "row c1");
      // The kept message is not in the chat any more: the row says so.
      expect(store.getConversation).toHaveBeenCalledWith("c1");
      expect(must(row().actions, "row actions").map((a) => a.id)).toEqual(["unpin", "spot", "forgetSpot", "archive"]);
      expect(await must(handlers.action, "the action handler")({ id: "c1", action: "forgetSpot" })).toEqual({ done: true });
      await vi.advanceTimersByTimeAsync(600);
      expect(must(row().actions, "row actions").map((a) => a.id)).toEqual(["unpin", "spot", "archive"]);
      // No spot: going back opens the chat and says there was none.
      expect(await must(handlers.action, "the action handler")({ id: "c1", action: "place" })).toEqual({ done: true, found: "none" });
      expect(c.open).toHaveBeenCalledWith("c1");
      // Remember this spot with no thread on screen says what to do.
      await expect(must(handlers.action, "the action handler")({ id: "c1", action: "spot" })).rejects.toThrow("Open this chat first");
      expect(toasts).toEqual([]);
      expect(await must(handlers.action, "the action handler")({ id: "c1", action: "unpin" })).toEqual({ done: true, undo: "undoPlace" });
      expect(c.pin).toHaveBeenCalledWith("c1", false);
      expect(c.send).not.toHaveBeenCalled();
      stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
