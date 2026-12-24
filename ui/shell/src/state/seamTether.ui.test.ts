// @vitest-environment happy-dom
// Living seams, the pop-out's tether: "A pop-out keeps a tether to the seam it left, so merging it back restores the
// ledger." A pane that leaves for its own window with crossings in the log is tethered (ids only); when the same view comes
// back into this window as a new pane, its crossings move onto that pane, so the divider beside it draws its ledger again.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { labSeams, resetLabsForTest } from "./labs";
import { politeText } from "./announce";
import { makeSeam, type Seam } from "./seams";
import { clearSeams, recordSeam, seamLog, seamPairsNow } from "./seamsSession";
import { clearTethers, crossingsOf, retether, seamTethers, tetherBackLine, tetherFor, tetherLeaving, tetherReturned, TETHER_CAP } from "./seamTether";
import { apps, layout, openView, tearOff, viewsCameBack } from "./store";
import type { ShellLayout } from "./layout";

const B = "dev.mini.browser", N = "dev.mini.notes", E = "dev.mini.editor";
const app = (id: string, name: string) => ({ id, enabled: true, manifest: { name, views: [{ id: "main", title: name, slots: ["pane"] }], entry: {}, actions: [] } }) as never;
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
const seam = (from: string, to: string, at = 1, extra: Partial<Seam> = {}): Seam => ({ ...must(makeSeam({ from: { app: B, item: from }, to: { app: N, item: to }, kind: "paste", content: "text" }, at)), ...extra });
const tick = () => new Promise<void>((r) => queueMicrotask(r));

beforeEach(() => { vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {}))); labSeams.value = true; });
afterEach(() => { clearSeams(); clearTethers(); resetLabsForTest(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("moving a pane's crossings", () => {
  it("renames the pane at both ends and keeps everything else", () => {
    const log = [seam("b1", "n1", 1, { landing: "l1" }), seam("b2", "e1", 2), { ...seam("n1", "b1", 3) }];
    const out = retether(log, "n1", "n2");
    expect(out.map((s) => [s.from.item, s.to.item])).toEqual([["b1", "n2"], ["b2", "e1"], ["n2", "b1"]]);
    expect(out[0]?.landing).toBe("l1");
    expect(log[0]?.to.item).toBe("n1"); // never changes the log it was given
  });

  it("drops a crossing that would join a pane to itself", () => {
    expect(retether([seam("b1", "n1")], "n1", "b1")).toEqual([]);
  });

  it("matches the view that comes back by its params first, then by app and view", () => {
    const ts = [{ app: N, view: "main", params: JSON.stringify({ noteId: "a" }), item: "n1", at: 1 }, { app: N, view: "main", params: "null", item: "n2", at: 2 }];
    expect(tetherFor(ts, { id: "x", appId: N, viewId: "main", params: { noteId: "a" } })).toBe(0);
    expect(tetherFor(ts, { id: "x", appId: N, viewId: "main", params: { noteId: "b" } })).toBe(1);
    expect(tetherFor(ts, { id: "x", appId: B, viewId: "main" })).toBe(-1);
  });

  it("says it in counts and the app's name only", () => {
    expect(tetherBackLine("Notes", 1)).toBe("Notes is back, with its crossing in the list between the panes.");
    expect(tetherBackLine("Notes", 3)).toBe("Notes is back, with its 3 crossings in the list between the panes.");
  });
});

describe("the tether", () => {
  it("is made only for a pane that leaves with crossings, and only with the lab on", () => {
    recordSeam({ from: { app: B, item: "b1" }, to: { app: N, item: "n1" }, kind: "paste", content: "text" });
    expect(tetherLeaving([{ id: "e1", appId: E, viewId: "main" }])).toBe(0);
    expect(tetherLeaving([{ id: "n1", appId: N, viewId: "main" }], 5)).toBe(1);
    expect(seamTethers()).toEqual([{ app: N, view: "main", params: "null", item: "n1", at: 5 }]);
    labSeams.value = false;
    expect(seamTethers()).toEqual([]);
    expect(tetherLeaving([{ id: "n1", appId: N, viewId: "main" }])).toBe(0);
  });

  it("brings the crossings back onto the new pane, once, and says so", async () => {
    recordSeam({ from: { app: B, item: "b1" }, to: { app: N, item: "n1" }, kind: "paste", content: "text" });
    recordSeam({ from: { app: N, item: "n1" }, to: { app: B, item: "b1" }, kind: "drop", content: "link" });
    tetherLeaving([{ id: "n1", appId: N, viewId: "main" }]);
    expect(tetherReturned([{ id: "n9", appId: N, viewId: "main" }], () => "Notes")).toBe(2);
    expect(crossingsOf(seamLog.value, "n1")).toBe(0);
    expect(crossingsOf(seamLog.value, "n9")).toBe(2);
    expect(seamPairsNow.value.map((p) => p.key)).toEqual([`${B}#b1|${N}#n9`]);
    await tick();
    expect(politeText.value).toBe("Notes is back, with its 2 crossings in the list between the panes.");
    // Spent: the same view coming back again takes nothing.
    expect(tetherReturned([{ id: "n10", appId: N, viewId: "main" }])).toBe(0);
    expect(crossingsOf(seamLog.value, "n9")).toBe(2);
  });

  it("does not take a different app's or view's pane, and is forgotten with Clear seams", () => {
    recordSeam({ from: { app: B, item: "b1" }, to: { app: N, item: "n1" }, kind: "paste", content: "text" });
    tetherLeaving([{ id: "n1", appId: N, viewId: "main" }]);
    expect(tetherReturned([{ id: "e2", appId: E, viewId: "main" }])).toBe(0);
    expect(seamTethers()).toHaveLength(1);
    clearSeams();
    expect(seamTethers()).toEqual([]);
  });

  it("keeps at most TETHER_CAP", () => {
    for (let k = 0; k < TETHER_CAP + 3; k++) {
      recordSeam({ from: { app: B, item: "b1" }, to: { app: N, item: `n${k}` }, kind: "paste", content: "text" });
      tetherLeaving([{ id: `n${k}`, appId: N, viewId: "main" }]);
    }
    expect(seamTethers()).toHaveLength(TETHER_CAP);
    expect(seamTethers()[0]?.item).toBe("n3");
  });
});

describe("through the store: pop out, then move back", () => {
  it("tethers the pane that tears off and restores its ledger when the pop-out moves back", () => {
    apps.value = [app(B, "Browser"), app(N, "Notes")];
    layout.value = { mode: 2, items: [{ id: "b1", appId: B, viewId: "main", slot: "pane" }, { id: "n1", appId: N, viewId: "main", slot: "pane" }] } as ShellLayout;
    recordSeam({ from: { app: B, item: "b1" }, to: { app: N, item: "n1" }, kind: "paste", content: "text", landing: "land_1" });
    vi.spyOn(window, "open").mockImplementation(() => ({ closed: false, focus: () => {} }) as never);

    expect(tearOff(["n1"])).toBe(true);
    expect(layout.value.items.map((i) => i.id)).toEqual(["b1"]);
    expect(seamTethers().map((t) => t.item)).toEqual(["n1"]);

    // The pop-out's Move back (main.tsx `popBack`): the view opens here again as a new pane.
    const id = openView({ appId: N, viewId: "main" });
    expect(id).toBeTruthy();
    expect(id).not.toBe("n1");
    viewsCameBack([must(id)]);
    expect(seamLog.value).toEqual([expect.objectContaining({ from: { app: B, item: "b1" }, to: { app: N, item: id }, landing: "land_1" })]);
    expect(seamTethers()).toEqual([]);
  });

  it("opening the same view afresh, not as a return, starts its own ledger", () => {
    apps.value = [app(B, "Browser"), app(N, "Notes")];
    layout.value = { mode: 2, items: [{ id: "b1", appId: B, viewId: "main", slot: "pane" }, { id: "n1", appId: N, viewId: "main", slot: "pane" }] } as ShellLayout;
    recordSeam({ from: { app: B, item: "b1" }, to: { app: N, item: "n1" }, kind: "paste", content: "text" });
    vi.spyOn(window, "open").mockImplementation(() => ({ closed: false, focus: () => {} }) as never);
    tearOff(["n1"]);
    const id = openView({ appId: N, viewId: "main" });
    expect(crossingsOf(seamLog.value, must(id))).toBe(0);
    expect(crossingsOf(seamLog.value, "n1")).toBe(1);
  });
});
