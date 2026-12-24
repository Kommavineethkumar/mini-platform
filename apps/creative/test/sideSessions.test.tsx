// @vitest-environment happy-dom
// The sessions of a workspace as rows in Mini's sidebar (sideSessions.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { SidebarEntry } from "@mini/sdk";
import type { Listed, SessionList } from "../src/model";

const bar = vi.hoisted(() => ({ rows: null as SidebarEntry[] | null, on: new Map<string, (a: { id: string }) => unknown>() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { instance: "v1" },
  sidebar: { set: async (r: SidebarEntry[]) => { bar.rows = r; return r.length; }, on: (c: string, fn: (a: { id: string }) => unknown) => { bar.on.set(c, fn); return () => { bar.on.delete(c); }; } },
} }));
import { MAX_ROWS, sessionRows, useSideSessions } from "../src/sideSessions";

const s = (session: string, at: number, extra: Partial<Listed> = {}): Listed => ({ session, title: session.toUpperCase(), kind: "brainstorm", by: { id: "me", name: "Me" } as Listed["by"], at, ...extra });
const list: SessionList = { now: [s("a", 1, { kind: "meeting", starts: 1, ends: 9 })], next: [s("b", 2)], earlier: [s("c", 3)] };

describe("the sessions' rows", () => {
  it("say what is on, what is coming and what each is, with the open one marked as this view's", () => {
    expect(sessionRows(list, "c", "v1").map((r) => [r.title, r.subtitle, !!r.state?.active, r.ownerInstance])).toEqual([
      ["A", "On now · Meeting", false, undefined], ["B", "Coming up · Brainstorm", false, undefined], ["C", "Brainstorm", true, "v1"],
    ]);
  });
  it("keep the open session however old it is", () => {
    const many: SessionList = { now: [], next: [], earlier: Array.from({ length: MAX_ROWS + 5 }, (_, i) => s(`s${i}`, 100 - i)) };
    const rows = sessionRows(many, `s${MAX_ROWS + 4}`, "v1");
    expect(rows).toHaveLength(MAX_ROWS + 1);
    expect(rows.at(-1)?.id).toBe(`s${MAX_ROWS + 4}`);
  });
});

describe("in Mini", () => {
  let root: HTMLElement;
  beforeEach(() => { vi.useFakeTimers(); bar.rows = null; root = document.body.appendChild(document.createElement("div")); });
  afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });
  const onOpen = vi.fn(), onHome = vi.fn();
  function Rows(p: { list: SessionList | null; open: string | null }) { useSideSessions({ ...p, onOpen, onHome }); return null; }
  const show = async (l: SessionList | null, open: string | null) => {
    await act(async () => { render(<Rows list={l} open={open} />, root); });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  };

  it("says nothing before the list is read, then lists it, opens a session on a press and starts one from the plus", async () => {
    await show(null, null);
    expect(bar.rows).toBeNull();
    await show(list, null);
    expect(bar.rows?.map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(bar.on.get("activate")?.({ id: "a" })).toEqual({ opened: true });
    expect(onOpen).toHaveBeenCalledWith({ session: "a", title: "A", kind: "meeting", starts: 1, ends: 9 });
    expect(bar.on.get("activate")?.({ id: "gone" })).toEqual({ opened: false });
    bar.on.get("create")?.({ id: "" });
    expect(onHome).toHaveBeenCalled();
    onOpen.mockClear();
    await show(list, "a");
    bar.on.get("activate")?.({ id: "a" });
    expect(onOpen).not.toHaveBeenCalled(); // it is there already
  });
});
