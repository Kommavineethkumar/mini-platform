// @vitest-environment happy-dom
// The sessions of a workspace as rows in Mini's sidebar (sideSessions.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { SidebarEntry } from "@mini/sdk";
import type { Listed, SessionList } from "../src/model";

const bar = vi.hoisted(() => ({ rows: null as SidebarEntry[] | null, on: new Map<string, (a: { id: string }) => unknown>(), scope: "w1", onScope: new Set<(s: { key: string }) => void>() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { instance: "v1" },
  collab: { scope: () => ({ key: bar.scope }), onScope: (fn: (s: { key: string }) => void) => { bar.onScope.add(fn); return () => { bar.onScope.delete(fn); }; } },
  sidebar: { set: async (r: SidebarEntry[]) => { bar.rows = r; return r.length; }, on: (c: string, fn: (a: { id: string }) => unknown) => { bar.on.set(c, fn); return () => { bar.on.delete(c); }; } },
} }));
import { MAX_ROWS, sessionRows, useSideSessions } from "../src/sideSessions";

const s = (session: string, at: number, extra: Partial<Listed> = {}): Listed => ({ session, title: session.toUpperCase(), kind: "brainstorm", by: { id: "me", name: "Me" } as Listed["by"], at, ...extra });
const list: SessionList = { now: [s("a", 1, { kind: "meeting", starts: 1, ends: 9 })], next: [s("b", 2, { kind: "build", starts: 20, ends: 30 })], earlier: [s("c", 3)] };

describe("the sessions' rows", () => {
  it("say what each is and when it takes place, with the open one marked as this view's", () => {
    expect(sessionRows(list, "c", "v1").map((r) => [r.title, r.subtitle, r.time, !!r.state?.active, r.ownerInstance])).toEqual([
      ["A", "Meeting", { start: 1, end: 9 }, false, undefined], ["B", "Build session", { start: 20, end: 30 }, false, undefined], ["C", "Brainstorm", undefined, true, "v1"],
    ]);
  });
  it("are the same whatever the time is, so a session that starts or ends is not published again", () => {
    const later: SessionList = { now: list.next, next: [], earlier: [...list.now, ...list.earlier] };
    const byId = (l: SessionList) => sessionRows(l, null, "v1").sort((a, b) => a.id.localeCompare(b.id));
    expect(byId(later)).toEqual(byId(list));
  });
  it("carry what each came to, when that is known", () => {
    const rows = sessionRows(list, null, "v1", (id) => (id === "c" ? { line: "1 decided", points: ["Blue"] } : null));
    expect(rows.map((r) => r.about)).toEqual([undefined, undefined, { line: "1 decided", points: ["Blue"] }]);
    expect(rows[2]?.subtitle).toBe("Brainstorm");
  });
  it("keep a pinned one in sight, and leave an archived one to Mini's search", () => {
    const shelf = { groups: [], groupOf: new Map(), archived: new Map([["c", { by: { id: "me", name: "Me" }, at: 1 }], ["b", { by: { id: "me", name: "Me" }, at: 1 }]]) };
    const rows = (canShare: boolean) => sessionRows({ ...list, earlier: [s("c", 3), s("d", 2), s("e", 1)] }, null, "v1", undefined, { shelf, pins: new Map([["e", 5]]), canShare, place: "Studio" });
    expect(rows(true).map((r) => [r.id, !!r.archived, r.actions?.map((a) => a.id)])).toEqual([
      ["a", false, ["pin"]], ["e", false, ["unpin", "archive"]], ["b", false, ["pin"]], ["d", false, ["pin", "archive"]], ["c", true, ["unarchive"]],
    ]);
    expect(rows(false).map((r) => r.actions?.map((a) => a.id))).toEqual([["pin"], ["unpin"], ["pin"], ["pin"], undefined]);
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
  beforeEach(() => { vi.useFakeTimers(); bar.rows = null; bar.scope = "w1"; onOpen.mockClear(); onHome.mockClear(); root = document.body.appendChild(document.createElement("div")); });
  afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });
  const onOpen = vi.fn(), onHome = vi.fn();
  function Rows(p: { list: SessionList | null; open: string | null; elsewhere?: object | null; scope?: string | null }) { useSideSessions({ ...p, scope: p.scope === null ? undefined : p.scope ?? "w1", onOpen, onHome }); return null; }
  const show = async (l: SessionList | null, open: string | null, elsewhere: object | null = null) => {
    await act(async () => { render(<Rows list={l} open={open} elsewhere={elsewhere} />, root); });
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

  it("sends nothing before what is kept on this device is here", async () => {
    await act(async () => { render(<Rows list={list} open={null} scope={null} />, root); });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(bar.rows).toBeNull();
    await show(list, null);
    expect(bar.rows).toHaveLength(3);
  });

  describe("a press before the list is read", () => {
    const press = (id: string) => bar.on.get("activate")?.({ id });

    it("waits for the list and then opens the session, once", async () => {
      await show(null, null);
      expect(press("a")).toEqual({ ok: true });
      expect(onOpen).not.toHaveBeenCalled();
      await show(list, null);
      expect(onOpen).toHaveBeenCalledTimes(1);
      expect(onOpen).toHaveBeenCalledWith({ session: "a", title: "A", kind: "meeting", starts: 1, ends: 9 });
      await show({ ...list }, null);
      expect(onOpen).toHaveBeenCalledTimes(1);
    });
    it("gives way to a later press", async () => {
      await show(null, null);
      press("a"); press("c");
      await show(list, null);
      expect(onOpen.mock.calls.map(([o]) => o.session)).toEqual(["c"]);
    });
    it("does nothing for a session the list does not have, then or later", async () => {
      await show(null, null);
      press("gone");
      await show(list, null);
      await show({ ...list, earlier: [...list.earlier, s("gone", 9)] }, null);
      expect(onOpen).not.toHaveBeenCalled();
    });
    it("is let go when the person opens another session, starts one, or is brought somewhere else", async () => {
      await show(null, null);
      press("a");
      await show(null, "c");
      await show(list, "c");
      await show(null, null);
      press("a"); bar.on.get("create")?.({ id: "" });
      await show(list, null);
      await show(null, null);
      press("a");
      await show(null, null, {});
      await show(list, null);
      expect(onOpen).not.toHaveBeenCalled();
    });
    it("comes after a hand-off that was there before it", async () => {
      const offer = {};
      await show(null, null, offer);
      press("a");
      await show(list, null, offer);
      expect(onOpen).toHaveBeenCalledTimes(1);
    });
    it("is let go in another workspace, also after coming back", async () => {
      await show(null, null);
      press("a");
      bar.scope = "w2"; for (const fn of bar.onScope) fn({ key: "w2" });
      bar.scope = "w1"; for (const fn of bar.onScope) fn({ key: "w1" });
      await show(list, null);
      expect(onOpen).not.toHaveBeenCalled();
    });
    it("asks for nothing when that session is open already", async () => {
      await show(null, "a");
      expect(press("a")).toEqual({ ok: true });
      await show(list, "a");
      expect(onOpen).not.toHaveBeenCalled();
    });
  });
});
