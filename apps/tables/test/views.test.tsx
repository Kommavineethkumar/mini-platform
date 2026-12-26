// @vitest-environment happy-dom
// Another way to see a table: what is kept of it, how its choices follow the columns, and the switcher in the bar.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { colOf, packLook, PLAIN, readLook, refOf, renamed } from "../src/views/look";
import type { ViewKind } from "../src/views/registry";
import { VIEWS } from "../src/views/registry";
import { ViewSwitch } from "../src/views/Switch";

const sheet = (...names: string[]) => ({ columns: names.map((name) => ({ name, kind: "text" as const, adds: false, look: { prefix: "", suffix: "", decimals: 0, percent: false } })) });

describe("what is kept of a view", () => {
  it("finds a column by its name, also where two share one", () => {
    const s = sheet("Name", "Note", "Note");
    expect([refOf(s, 1), refOf(s, 2)]).toEqual([{ col: "Note" }, { col: "Note", nth: 2 }]);
    expect([colOf(s, refOf(s, 2)), colOf(s, { col: "Gone" }), colOf(s, 3), colOf(s, null)]).toEqual([2, -1, -1, -1]);
  });

  it("follows a column that gets another name or another place, and back", () => {
    const a = sheet("State", "Owner"), b = sheet("Owner", "Stage"), look = { kind: "board", sets: { board: { by: { col: "State" }, show: [{ col: "Owner" }], shut: ["Done"] } } };
    const there = renamed(look, a, b, (c) => [1, 0][c] ?? -1);
    expect(there.sets.board).toEqual({ by: { col: "Stage" }, show: [{ col: "Owner" }], shut: ["Done"] });
    expect(renamed(there, b, a, (c) => [1, 0][c] ?? -1)).toEqual(look);
  });

  it("keeps nothing for a plain table and drops what is no view", () => {
    expect(packLook(PLAIN)).toBeUndefined();
    expect(readLook({ kind: "board", sets: { board: { by: 1 }, "Not one": {}, calendar: 3 } })).toEqual({ kind: "board", sets: { board: { by: 1 } } });
    for (const bad of [null, "board", {}, { kind: 4 }, { kind: "../x" }, { kind: "board", sets: { board: { x: "y".repeat(30_000) } } }]) expect(readLook(bad)).toBeUndefined();
  });
});

describe("the switcher", () => {
  const one: ViewKind = { id: "board", name: "Board", says: "Cards in columns", icon: "kanban", place: 1, sketch: () => <svg />, View: () => null };
  let root: HTMLDivElement;
  afterEach(() => { act(() => render(null, root)); root.remove(); document.getElementById("mini-overlay-root")?.replaceChildren(); });
  const mount = (views: readonly ViewKind[], kind: string, onKind = (_: string) => {}) => { root = document.createElement("div"); document.body.append(root); act(() => render(<ViewSwitch kind={kind} onKind={onKind} views={views} />, root)); };

  it("is not there while the table is the only way", () => { mount([], "table"); expect(root.innerHTML).toBe(""); });

  it("says the view in front and hands over the one that was pressed", () => {
    const picked: string[] = [];
    mount([one], "table", (k) => picked.push(k));
    const button = root.querySelector("button") as HTMLButtonElement;
    expect(button.getAttribute("aria-label")).toBe("View: Table");
    act(() => button.click());
    const rows = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
    expect(rows.map((r) => [r.querySelector(".view-tile-name")?.textContent, r.getAttribute("aria-checked")])).toEqual([["Table", "true"], ["Board", "false"]]);
    act(() => rows[1].click());
    expect(picked).toEqual(["board"]);
    expect(document.querySelector('[role="menuitemradio"]')).toBeNull();
  });

  it("has views with ids that can be kept, each once, and each its own place", () => {
    expect(VIEWS.every((v) => readLook({ kind: v.id }) && v.id !== "table" && v.name && v.says)).toBe(true);
    expect(new Set(VIEWS.map((v) => v.id)).size).toBe(VIEWS.length);
    expect(new Set(VIEWS.map((v) => v.place)).size).toBe(VIEWS.length);
  });
});
