// Gravity, with Pins as places (core/placePane.ts, ui/sidebar.ts; Labs `labs.gravity`; sidebar.html#places, "A pin opens in the
// focused pane, or in the pane that already shows its page"): while the shell says Gravity is on, each Agent pane tells it which
// pinned chat it shows, by the chat's row id only, so going back to that chat opens it in this pane. Nothing while the lab is off;
// null once when it goes off or the pane stops publishing; never for an unpinned or archived chat.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GravityWord } from "../src/core/placeMarks";
import { placeTeller, shownPlace } from "../src/core/placePane";
import { publishSidebar } from "../src/ui/sidebar";

function lab(on = false): GravityWord & { flip(v: boolean): void } {
  let v = on;
  const subs = new Set<(on: boolean) => void>();
  return {
    get on() { return v; },
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
    flip(next) { v = next; for (const f of [...subs]) f(v); },
  };
}

type Said = { type: string; row: string | null };

describe("the pinned chat a pane shows", () => {
  it("is the open chat when it is pinned and has a row, else none", () => {
    const rows = [{ id: "a", pinned: true }, { id: "b" }];
    expect(shownPlace("a", rows)).toBe("a");
    expect(shownPlace("b", rows)).toBeNull();
    expect(shownPlace("z", rows)).toBeNull();
    expect(shownPlace(undefined, rows)).toBeNull();
  });
});

describe("telling the shell", () => {
  it("says nothing while the lab is off, then the chat shown, then only changes, then null when the lab goes off", () => {
    const g = lab(false);
    const said: Said[] = [];
    const t = placeTeller(g, (m) => { said.push(m); });
    t.set("a");
    expect(said).toEqual([]);
    g.flip(true);
    expect(said).toEqual([{ type: "gravity.place", row: "a" }]);
    t.set("a");
    expect(said).toHaveLength(1);
    t.set("b");
    t.set(null);
    expect(said.slice(1)).toEqual([{ type: "gravity.place", row: "b" }, { type: "gravity.place", row: null }]);
    t.set("c");
    g.flip(false);
    expect(said.at(-1)).toEqual({ type: "gravity.place", row: null });
    const n = said.length;
    t.set("d");
    expect(said).toHaveLength(n);
    t.stop();
    expect(said).toHaveLength(n);
  });

  it("says null once when the pane stops publishing, and nothing after", () => {
    const g = lab(true);
    const said: Said[] = [];
    const t = placeTeller(g, (m) => { said.push(m); });
    t.set("a");
    t.stop();
    expect(said).toEqual([{ type: "gravity.place", row: "a" }, { type: "gravity.place", row: null }]);
    g.flip(false);
    g.flip(true);
    expect(said).toHaveLength(2);
  });
});

describe("the sidebar publisher says which pinned chat this pane shows", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("follows the open chat, only with the lab on, and never for an unpinned or archived one", () => {
    vi.useFakeTimers();
    const g = lab(false);
    const said: Said[] = [];
    const convs = [
      { id: "a", title: "Ring buffers", updatedAt: 3, pinned: true },
      { id: "b", title: "Queues", updatedAt: 2 },
      { id: "z", title: "Old", updatedAt: 1, pinned: true, archived: true },
    ];
    let changed = () => {};
    const state = { convs, conv: { id: "a", items: [] as { id: string; kind: string }[] } as { id: string; items: { id: string; kind: string }[] } | undefined };
    const c = { state, runningConversations: () => new Set(), subscribe: (fn: () => void) => { changed = fn; return () => {}; } };
    const mini = { sidebar: { set: async () => {}, on: () => () => {} } };
    const stop = publishSidebar(mini as never, c as never, { lab: g, post: () => {}, postPlace: (m) => { said.push(m); } });
    expect(said).toEqual([]);
    g.flip(true);
    expect(said).toEqual([{ type: "gravity.place", row: "a" }]);
    const open = (id: string | undefined) => {
      state.conv = id ? { id, items: [] } : undefined;
      changed();
      vi.advanceTimersByTime(300);
    };
    open("b");
    expect(said.at(-1)).toEqual({ type: "gravity.place", row: null });
    open("z");
    expect(said).toHaveLength(2);
    open("a");
    expect(said.at(-1)).toEqual({ type: "gravity.place", row: "a" });
    stop();
    expect(said.at(-1)).toEqual({ type: "gravity.place", row: null });
    expect(said).toHaveLength(4);
  });
});
