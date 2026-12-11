// @vitest-environment happy-dom
// Pins as places in the Agent, more places in one chat (design hub sidebar.html#places, "Two pins on one page are two
// different places"; queue row 12, Gravity): once a pinned chat keeps its first spot, "Keep another place in this chat" keeps
// up to three more, each with its own way back named only by where it is ("the reply to message 1"), never by the chat's
// words. Forgetting one, and unpinning from Mini's sidebar, can be undone for a minute. Everything waits for a press and only
// moves the view: nothing is sent, run or changed in a chat.
import { render } from "preact";
import { act } from "preact/test-utils";
import { useRef } from "preact/hooks";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  addMorePlace, CHAT_PLACES_KEY, clearGiven, forgetMorePlace, giveUp, keepPinned, MAX_MORE_PLACES, moreOf, morePlaceRows, PLACE_UNDO_MS,
  placeActions, readChatPlaces, restoreMorePlace, spotOf, undoGiveUp, whereInChat, withoutFirstSpot, withSpot, type ChatPlaces, type ChatSpot,
} from "../src/core/place";
import { forgetMore, keepMore, pinChat, placesFor, undoUnpin, useThreadPlace } from "../src/ui/chatPlace";
import { publishSidebar } from "../src/ui/sidebar";

function must<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`Expected ${what}`);
  return v;
}

const spot = (item: string, frac = 0, px = 0, at = 1): ChatSpot => ({ v: 1, item, frac, px, at });
const items = [{ id: "u1", kind: "user" }, { id: "r1", kind: "run" }, { id: "n1", kind: "note" }, { id: "u2", kind: "user" }, { id: "r2", kind: "run" }];
const base = (): ChatPlaces => withSpot({ v: 1, spots: [] }, "c1", spot("u1"));
const added = (r: ReturnType<typeof addMorePlace>): ChatPlaces => { if ("why" in r) throw new Error(r.why); return r.places; };

describe("more places in one chat (pure)", () => {
  it("needs the first spot, refuses a place already kept, and keeps at most three more", () => {
    expect(addMorePlace({ v: 1, spots: [] }, "c1", "a", spot("r1"))).toEqual({ why: "Remember a spot in this chat first, then keep another place." });
    expect(addMorePlace(base(), "c1", "a", spot("u1", 0.05))).toEqual({ why: "This chat already keeps a place here." });
    let p = added(addMorePlace(base(), "c1", "a", spot("r1", 0.5)));
    expect(addMorePlace(p, "c1", "b", spot("r1", 0.55))).toEqual({ why: "This chat already keeps a place here." });
    p = added(addMorePlace(p, "c1", "b", spot("u2")));
    p = added(addMorePlace(p, "c1", "c", spot("r2")));
    expect(moreOf(p, "c1").map((m) => m.id)).toEqual(["a", "b", "c"]);
    expect(addMorePlace(p, "c1", "d", spot("n1"))).toEqual({ why: `This chat already keeps ${MAX_MORE_PLACES + 1} places. Forget one to keep another.` });
    // A new first spot keeps the others.
    expect(moreOf(withSpot(p, "c1", spot("u2", 0.9)), "c1")).toHaveLength(3);
    // Forgetting the first spot keeps the others too, each still its own way back.
    const f = withoutFirstSpot(p, "c1");
    expect(spotOf(f, "c1")).toBeUndefined();
    expect(moreOf(f, "c1")).toHaveLength(3);
  });

  it("names a place by where it is in the chat, never by its words, and tells two alike apart", () => {
    expect(whereInChat(items, spot("u2"))).toBe("your message 2");
    expect(whereInChat(items, spot("r1"))).toBe("the reply to message 1");
    expect(whereInChat(items, spot("n1"))).toBe("after message 1");
    expect(whereInChat([{ id: "r0", kind: "run" }], spot("r0"))).toBe("the first reply");
    const rows = morePlaceRows("Ring buffers", items, [{ id: "a", spot: spot("r1", 0.2) }, { id: "b", spot: spot("r1", 0.8) }, { id: "c", spot: spot("gone") }]);
    expect(rows).toEqual([
      { id: "a", name: "Ring buffers, the reply to message 1", moved: false },
      { id: "b", name: "Ring buffers, the reply to message 1 2", moved: false },
      { id: "c", name: "Ring buffers, a message now gone", moved: true },
    ]);
    // Not read yet: named by order, and not called moved.
    expect(morePlaceRows("", null, [{ id: "a", spot: spot("x") }])).toEqual([{ id: "a", name: "New chat, place 2", moved: false }]);
    expect(placeActions("kept", rows.slice(0, 2)).map((a) => a.id)).toEqual(["place", "unpin", "spot", "addPlace", "place:a", "place:b"]);
    // Three more kept: no room for another, and a moved one is offered to forget.
    expect(placeActions("kept", rows).map((a) => a.id)).toEqual(["place", "unpin", "spot", "place:a", "place:b", "movedPlace:c"]);
    expect(placeActions("kept", rows).find((a) => a.id === "place:a")?.label).toBe("Back to Ring buffers, the reply to message 1");
  });

  it("forgets one with Undo for a minute, and only that one", () => {
    const p = added(addMorePlace(base(), "c1", "a", spot("r1")));
    const f = must(forgetMorePlace(p, "c1", "a", 1000), "a forgotten place");
    expect(moreOf(f, "c1")).toEqual([]);
    expect(forgetMorePlace(f, "c1", "a", 1000)).toBeNull();
    expect(restoreMorePlace(f, "c1", "zz", 2000)).toBeNull();
    expect(restoreMorePlace(f, "c1", "a", 1000 + PLACE_UNDO_MS + 1)).toBeNull();
    const back = must(restoreMorePlace(f, "c1", "a", 2000), "the place back");
    expect(moreOf(back, "c1").map((m) => m.id)).toEqual(["a"]);
    expect(back.gone).toBeUndefined();
  });

  it("unpinning gives the places up for a minute; pinning by hand ends that Undo", () => {
    const p = added(addMorePlace(base(), "c1", "a", spot("r1")));
    const g = giveUp(p, "c1", 1000);
    expect(spotOf(g, "c1")).toBeUndefined();
    // What was given up outlives the pinned-only filter, so Undo can still find it.
    expect(keepPinned(g, new Set()).given?.conv).toBe("c1");
    expect(undoGiveUp(g, "c1", 1000 + PLACE_UNDO_MS + 1)).toBeNull();
    expect(undoGiveUp(g, "c2", 2000)).toBeNull();
    const back = must(undoGiveUp(g, "c1", 2000), "the places back");
    expect(spotOf(back, "c1")?.item).toBe("u1");
    expect(moreOf(back, "c1").map((m) => m.id)).toEqual(["a"]);
    expect(undoGiveUp(clearGiven(g, "c1"), "c1", 2000)).toBeNull();
  });

  it("reads back defensively, keeping more places, what was forgotten and what was given up", () => {
    const p = giveUp(must(forgetMorePlace(added(addMorePlace(added(addMorePlace(base(), "c1", "a", spot("r1"))), "c1", "b", spot("u2"))), "c1", "a", 5), "forgotten"), "c9", 6);
    expect(readChatPlaces(JSON.parse(JSON.stringify(p)))).toEqual(p);
    const bad = { v: 1, spots: [{ conv: "c1", more: [{ id: "a b", spot: spot("x") }, { id: "ok", spot: spot("y") }, { id: "ok", spot: spot("z") }] }, { conv: "c2", spot: { v: 9 } }], gone: { conv: "c1" }, given: { conv: "c3", at: -1 } };
    expect(readChatPlaces(bad)).toEqual({ v: 1, spots: [{ conv: "c1", more: [{ id: "ok", spot: spot("y") }] }] });
  });
});

// ---------------------------------------------------------------- the presses, from Mini's sidebar

function fakeKv() {
  const data = new Map<string, unknown>();
  return { data, get: vi.fn(async (k: string) => data.get(k)), set: vi.fn(async (k: string, v: unknown) => { data.set(k, JSON.parse(JSON.stringify(v))); }) };
}

function fakeController() {
  const kv = fakeKv();
  const toasts: string[] = [];
  const state = {
    convs: [{ id: "c1", title: "Ring buffers", updatedAt: 1, pinned: false }] as { id: string; title: string; updatedAt: number; pinned?: boolean; archived?: boolean }[],
    conv: { id: "c1", items: items.map((x) => ({ ...x, text: `secret words of ${x.id}` })) } as { id: string; items: { id: string; kind: string }[] } | undefined,
    runs: {},
  };
  const c = {
    mini: { kv, ui: { toast: (t: string) => toasts.push(t) } },
    state,
    pin: vi.fn(async (id: string, on: boolean) => { state.convs = state.convs.map((x) => (x.id === id ? { ...x, pinned: on } : x)); }),
    open: vi.fn(async () => true),
    runningConversations: () => new Set<string>(),
    subscribe: () => () => {},
    send: vi.fn(), requestStop: vi.fn(), archive: vi.fn(),
  };
  return { c, kv, toasts };
}

/** The open thread: five items, each 200 px tall, in a 300 px tall scroller. */
function Harness({ ids }: { ids: string[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const note = useThreadPlace({ convId: "c1", itemIds: ids, start: 0, active: true, tick: ids.length, scroller: () => ref.current, mountFrom: () => {}, showThread: () => {} });
  return (
    <div class="ag-scroll" ref={ref}>
      <div class="ag-thread">
        {ids.map((id) => <div key={id} data-item={id}>{id}</div>)}
        {note && <div class="note-line" data-place-note="">{note}</div>}
      </div>
    </div>
  );
}

function layOut(host: HTMLElement) {
  const scroller = host.querySelector(".ag-scroll") as HTMLElement;
  let top = 0;
  Object.defineProperty(scroller, "scrollTop", { get: () => top, set: (v: number) => { top = v; }, configurable: true });
  Object.defineProperty(scroller, "scrollHeight", { get: () => 1000, configurable: true });
  scroller.getBoundingClientRect = () => ({ top: 0, height: 300 } as DOMRect);
  const rows = [...host.querySelectorAll<HTMLElement>("[data-item]")];
  rows.forEach((row, i) => { row.getBoundingClientRect = () => ({ top: i * 200 - top, height: 200 } as DOMRect); });
  return scroller;
}

const tick = () => act(async () => { await new Promise((ok) => setTimeout(ok, 0)); });

describe("more places from the chat's sidebar row", () => {
  let host: HTMLElement | undefined;
  afterEach(() => { if (host) { render(null, host); host.remove(); host = undefined; } });

  it("keeps another place on a press, goes back to it, forgets it with Undo, and unpin can be undone with every place", async () => {
    const { c, kv, toasts } = fakeController();
    host = document.body.appendChild(document.createElement("div"));
    await act(async () => { render(<Harness ids={items.map((i) => i.id)} />, must(host, "the host")); });
    const scroller = layOut(host);
    const sets: { id: string; actions?: { id: string; label: string }[] }[][] = [];
    const handlers: Record<string, (e: { id: string; action?: string }) => Promise<unknown>> = {};
    const mini = { sidebar: { set: async (e: never) => { sets.push(e); }, on: (n: string, h: never) => { handlers[n] = h; return () => {}; } } };
    const stop = publishSidebar(mini as never, c as never);
    const action = (a: string) => must(handlers.action, "the action handler")({ id: "c1", action: a });
    const row = async () => { await new Promise((ok) => setTimeout(ok, 300)); return must(must(sets[sets.length - 1], "a set").find((e) => e.id === "c1"), "row c1"); };

    // Another place needs a pin and a first spot.
    await expect(action("addPlace")).rejects.toThrow("Pin this chat first");
    scroller.scrollTop = 0;
    await pinChat(c as never, "c1", true);
    expect((await row()).actions?.map((a) => a.id)).toEqual(["place", "unpin", "spot", "addPlace", "archive"]);

    scroller.scrollTop = 250; // a quarter into the reply r1 (200 to 400)
    const kept = await action("addPlace") as { done: boolean; placeId: string };
    expect(kept.done).toBe(true);
    expect(toasts.pop()).toBe("Mini will bring you back here too, as Ring buffers, the reply to message 1");
    const r = await row();
    const back = must(r.actions?.find((a) => a.id === `place:${kept.placeId}`), "the way back");
    expect(back.label).toBe("Back to Ring buffers, the reply to message 1");
    // Nothing of the chat's words or the spot itself is in the row.
    expect(JSON.stringify(sets)).not.toContain("secret words");
    expect(JSON.stringify(sets)).not.toContain("frac");

    // The same place again is refused, with the reason.
    await expect(action("addPlace")).rejects.toThrow("This chat already keeps a place here.");

    // Going back to it moves only the view.
    scroller.scrollTop = 900;
    const going = action(`place:${kept.placeId}`);
    await tick();
    expect(await going).toEqual({ done: true, found: "kept" });
    expect(scroller.scrollTop).toBe(250);

    // Forget it from Places: gone from the row, and Undo (restorePlace) brings it back.
    expect(await action(`forgetPlace:${kept.placeId}`)).toEqual({ done: true });
    expect((await row()).actions?.some((a) => a.id === `place:${kept.placeId}`)).toBe(false);
    expect(await action(`restorePlace:${kept.placeId}`)).toEqual({ done: true });
    expect((await row()).actions?.some((a) => a.id === `place:${kept.placeId}`)).toBe(true);
    await expect(action(`restorePlace:${kept.placeId}`)).rejects.toThrow("can't be brought back now");

    // Unpin from Mini's sidebar answers Undo; Undo pins it back with the first spot and the other place.
    expect(await action("unpin")).toEqual({ done: true, undo: "undoPlace" });
    expect(c.state.convs[0]?.pinned).toBe(false);
    expect(await action("undoPlace")).toEqual({ done: true });
    expect(toasts.pop()).toBe("Pinned Ring buffers to the sidebar again");
    expect(c.state.convs[0]?.pinned).toBe(true);
    const saved = readChatPlaces(kv.data.get(CHAT_PLACES_KEY));
    expect(spotOf(saved, "c1")?.item).toBe("u1");
    expect(moreOf(saved, "c1").map((m) => m.id)).toEqual([kept.placeId]);
    // Only once.
    await expect(action("undoPlace")).rejects.toThrow("can't be brought back now");

    expect(c.send).not.toHaveBeenCalled();
    expect(c.requestStop).not.toHaveBeenCalled();
    stop();
  });

  it("a chat pinned again by hand is not brought back by a late Undo, and forgetting what is not kept says so", async () => {
    const { c } = fakeController();
    host = document.body.appendChild(document.createElement("div"));
    await act(async () => { render(<Harness ids={items.map((i) => i.id)} />, must(host, "the host")); });
    const scroller = layOut(host);
    await pinChat(c as never, "c1", true);
    scroller.scrollTop = 650;
    const { placeId, name } = await keepMore(c as never, "c1");
    expect(name).toBe("Ring buffers, your message 2");
    await pinChat(c as never, "c1", false);
    await pinChat(c as never, "c1", true);
    await expect(undoUnpin(c as never, "c1")).rejects.toThrow("can't be brought back now");
    // Pinning afresh started afresh: the old other place is not back.
    expect(moreOf(placesFor(c as never).places, "c1")).toEqual([]);
    await expect(forgetMore(c as never, "c1", placeId)).rejects.toThrow("no longer kept in this chat");
  });
});
