// @vitest-environment happy-dom
// The line round the pane in use (docs/design/design-system/edges.md): one element over the seams, in the cell of that pane, round
// only where the pane sits in a corner of the page card.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Panes } from "./Panes";
import type { ShellLayout } from "../state/layout";
import { apps, focusedId, layout, winH, winW } from "../state/store";

vi.mock("./CorePage", () => ({ CorePage: () => null }));
vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, syncFrameLayerNow: () => {} }));

const app = (id: string, name: string) => ({ id, enabled: true, manifest: { name, views: [{ id: "main", title: name, slots: ["pane", "dock"] }], entry: {}, actions: [] } }) as never;
let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  root = document.createElement("div"); document.body.append(root);
  winW.value = 1600; winH.value = 858;
  apps.value = [app("a.a", "A"), app("b.b", "B"), app("c.c", "C"), app("d.d", "D")];
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  apps.value = []; layout.value = { mode: 1, items: [] }; focusedId.value = null;
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

const item = (id: string, slot: "pane" | "dock") => ({ id, appId: `${id}.${id}`, viewId: "main", slot }) as const;
const show = (cols: string, focus: string, dock?: "first" | "all") => {
  const items = [...cols].map((id) => item(id, "pane"));
  const l: ShellLayout = { mode: cols.length as 1 | 2 | 3, items: dock ? [...items, item("d", "dock")] : items, ...(dock === "all" ? { dockSpan: "all" as const } : {}) };
  act(() => { layout.value = l; focusedId.value = focus; render(h(Panes, {}), root); });
  return root.querySelector<HTMLElement>(".pane-ring");
};
/** The sides of the card it stands on, and whether it stands in the same cell as the pane. */
const at = (ring: HTMLElement | null, id: string) => {
  const pane = root.querySelector<HTMLElement>(`#pane-${id}`);
  if (!ring || !pane) throw new Error("no ring or no pane");
  expect([ring.style.gridColumn, ring.style.gridRow]).toEqual([pane.style.gridColumn, pane.style.gridRow]);
  return ring.dataset.edges;
};

describe("the line round the pane in use", () => {
  it("is not drawn for one pane alone", () => {
    expect(show("a", "a")).toBeNull();
  });

  it("follows the pane in use and is round only in the card's own corners", () => {
    expect(at(show("abc", "a"), "a")).toBe("left bottom");
    expect(at(show("abc", "b"), "b")).toBe("bottom");
    expect(at(show("abc", "c"), "c")).toBe("right bottom");
    expect(root.querySelectorAll(".pane-ring")).toHaveLength(1);
  });

  it("is square above a dock, and the dock has the corners it covers", () => {
    expect(at(show("ab", "a", "first"), "a")).toBe("left");
    expect(at(show("ab", "b", "first"), "b")).toBe("right bottom");
    expect(at(show("ab", "d", "first"), "d")).toBe("left bottom");
    expect(at(show("ab", "b", "all"), "b")).toBe("right");
    expect(at(show("ab", "d", "all"), "d")).toBe("left right bottom");
    expect(at(show("a", "d", "first"), "d")).toBe("left right bottom");
  });

  it("comes after every divider, so a divider in use can draw over it", () => {
    const ring = show("ab", "a", "first");
    const grips = [...root.querySelectorAll(".grip")];
    expect(grips).toHaveLength(2);
    for (const g of grips) expect(g.compareDocumentPosition(ring as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
