// @vitest-environment happy-dom
// The style picker over the board: it opens for what is selected, shows what that has now, writes a pick as one step, remembers a
// line's style for the next one, and goes when the selection does or the board cannot be changed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { commands } from "../src/commands";
import { forgetChoices } from "../src/deviceChoices";
import { transact, type BoxShape, type Connector, type Doc, type DocOp, type Shape, type ShapeId } from "../src/model";
import { lastLine } from "../src/styling";
import { openStyle, pickerPlace, StylePicker } from "../src/StylePicker";

const id = (n: number) => `a:${n}` as ShapeId;
const box: BoxShape = { kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 60, rot: 0, fill: "accent", stroke: "accent" };
const line: Connector = { kind: "connector", parent: { id: "root", pos: "k" }, from: { x: 0, y: 0 }, to: { x: 90, y: 90 }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "accent" };
const start: Doc = new Map<ShapeId, Shape>([[id(1), box], [id(2), { ...box, kind: "ellipse", weight: "heavy" }], [id(3), line], [id(4), { ...box, kind: "text", fill: "none", stroke: "none" }]]);

const el = document.createElement("div");
document.body.append(el);
const stage = document.createElement("div");
let doc: Doc, writes: DocOp[][], said: string[];
const show = async (selection: ShapeId[], off = false) => {
  await act(async () => {
    render(<StylePicker doc={doc} bounds={() => ({ x: 0, y: 0, w: 100, h: 60 })} selection={selection} vp={{ x: 0, y: 0, zoom: 1 }} stageRef={{ current: stage }} off={off}
      commit={(ops) => { writes.push(ops); doc = transact(doc, ops).doc; return true; }} say={(t) => said.push(t)} />, el);
  });
};
const open = async () => { await act(async () => { openStyle(); }); await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const groups = () => [...document.querySelectorAll('[role="radiogroup"]')].map((g) => g.getAttribute("aria-label"));
const choice = (group: string, name: string) => [...document.querySelectorAll<HTMLButtonElement>(`[role="radiogroup"][aria-label="${group}"] button`)].find((b) => b.textContent === name);
const press = async (group: string, name: string) => { await act(async () => { const b = choice(group, name); if (!b) throw new Error(`no ${name} in ${group}`); b.click(); }); };

beforeEach(() => { doc = start; writes = []; said = []; });
afterEach(async () => { await act(async () => { render(null, el); }); forgetChoices(); localStorage.clear(); vi.restoreAllMocks(); });

describe("the style picker", () => {
  it("has the rows of what is selected, each showing what that has now", async () => {
    await show([id(3)]);
    await open();
    expect(groups()).toEqual(["Route", "Start", "End", "Line width", "Line style"]);
    expect(choice("Route", "Elbow")?.getAttribute("aria-checked")).toBe("true");
    expect(choice("End", "Arrow")?.getAttribute("aria-checked")).toBe("true");
    await show([id(1)]);
    expect(groups()).toEqual([]); // another selection: what it was open for is gone
    await open();
    expect(groups()).toEqual(["Fill", "Outline", "Outline style", "Corners", "Shadow"]);
  });

  it("says what is mixed, and gives lines and shapes a pick each for their own", async () => {
    await show([id(1), id(2), id(3)]);
    await open();
    expect(groups()).toContain("Outline, mixed");
    await press("Line width", "Extra thick");
    expect(writes).toEqual([[{ op: "update", id: id(3), patch: { line: "thick", weight: "heavy" } }]]);
    await show([id(1), id(2), id(3)]);
    await press("Shadow", "Soft");
    expect(writes[1]?.map((o) => o.id)).toEqual([id(1), id(2)]);
    expect(said).toEqual(["Line is extra thick now.", "Shadow of 2 shapes: on."]);
  });

  it("remembers what was picked for a line, and nothing of a shape", async () => {
    await show([id(1), id(3)]);
    await open();
    await press("Route", "Curved");
    await press("Corners", "Rounded");
    expect(lastLine()).toMatchObject({ route: "curve", weight: "regular" });
  });

  it("does not open for text alone, or on a board that cannot be changed, and closes when it becomes one", async () => {
    await show([id(4)]);
    await open();
    expect(groups()).toEqual([]);
    await show([id(3)], true);
    await open();
    expect(groups()).toEqual([]);
    await show([id(3)]);
    await open();
    expect(groups()).toHaveLength(5);
    await show([id(3)], true);
    expect(groups()).toEqual([]);
  });

  it("is in the command menu for what it can style, with the routes a line does not have", async () => {
    await show([id(3)]);
    const ids = (selection: ShapeId[], readOnly = false) => commands.available({ doc, selection, readOnly, presenting: false }).map((c) => c.id).filter((c) => /^(style|line\.route)/.test(c));
    expect(ids([id(3)])).toEqual(["style.open", "line.route:curve", "line.route:straight"]);
    expect(ids([id(1)])).toEqual(["style.open"]);
    expect(ids([id(4)])).toEqual([]);
    expect(ids([id(3)], true)).toEqual([]);
  });

  it("stands beside what it styles, on the side with room, and inside the window", () => {
    const size = { w: 300, h: 200 }, win = { w: 1000, h: 700 };
    expect(pickerPlace({ x: 100, y: 300, w: 100, h: 60 }, size, win)).toEqual({ x: 216, y: 230 });
    expect(pickerPlace({ x: 800, y: 0, w: 100, h: 60 }, size, win)).toEqual({ x: 484, y: 8 });
    expect(pickerPlace({ x: 10, y: 100, w: 340, h: 60 }, size, { w: 375, h: 700 })).toEqual({ x: 30, y: 176 });
    expect(pickerPlace({ x: 0, y: 0, w: 1000, h: 700 }, size, win)).toEqual({ x: 350, y: 492 });
  });
});
