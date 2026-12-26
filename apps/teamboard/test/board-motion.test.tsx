// @vitest-environment happy-dom
// A card that changes column flies there as a copy above the board; anything the person did not just do is simply there.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { applyMotion, clearGhosts, markActed } from "@mini/kit";
import { changedColumn, useBoardMotion, useLineGlide, type BoardColumnRows } from "../src/boardMotion";

const proto = HTMLElement.prototype as unknown as { animate?: unknown };
let root: HTMLElement;
let settled: Element[] = [];
let land: ReturnType<typeof useBoardMotion>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  settled = [];
  proto.animate = function (this: HTMLElement) { settled.push(this); return { cancel() {} }; };
  // Layout stand-in: columns are 100 px apart, cards 40 px.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const column = this.closest("section"), columns = [...document.querySelectorAll("section")];
    const x = column ? columns.indexOf(column) * 100 : 0;
    const y = this.dataset.flipKey && column ? [...column.querySelectorAll("[data-flip-key]")].indexOf(this) * 40 : 0;
    const h = this.dataset.flipKey ? 40 : 600;
    return { left: x, top: y, right: x + 90, bottom: y + h, width: 90, height: h, x, y, toJSON: () => ({}) } as DOMRect;
  });
  root = document.createElement("div");
  document.body.append(root);
  applyMotion("full");
  // Nothing pressed lately: a key typed in a text box clears the mark a test before this one left.
  const box = document.createElement("input");
  root.append(box);
  box.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }));
  box.remove();
});
afterEach(() => {
  act(() => render(null, root));
  clearGhosts();
  root.remove();
  delete proto.animate;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function Cols({ columns, view }: { columns: BoardColumnRows[]; view: string }) {
  const ref = useRef<HTMLDivElement>(null);
  land = useBoardMotion(ref, columns, view);
  return <div><div ref={ref}>{columns.map((c) => (
    <section key={c.id}><div class="col-body">{c.cards.map((id) => <div key={id} class="task-wrap" data-flip-key={id}><button type="button" id={id} data-task={id}>{id}</button></div>)}</div></section>
  ))}</div></div>;
}
const show = (todo: string[], done: string[], view = "") => act(() => render(<Cols columns={[{ id: "todo", cards: todo }, { id: "done", cards: done }]} view={view} />, root));
const copies = () => [...root.querySelectorAll<HTMLElement>(".task-fly")];
const card = (id: string) => root.querySelector<HTMLElement>(`[data-flip-key="${id}"]`);

it("names the cards that changed column, and none when that is too many to follow", () => {
  const before = new Map([["a", "todo"], ["b", "todo"], ["c", "todo"], ["d", "todo"]]);
  expect(changedColumn(before, new Map([["a", "todo"], ["b", "done"], ["new", "done"]]))).toEqual(["b"]);
  expect(changedColumn(before, new Map([["a", "done"], ["b", "done"], ["c", "done"], ["d", "done"]]))).toEqual([]);
});

it("flies a copy from the old column to the new one, then shows the card itself", () => {
  show(["a", "b"], ["c"]);
  markActed();
  show(["b"], ["c", "a"]);
  const [copy] = copies();
  expect(copies()).toHaveLength(1);
  expect(copy?.style.getPropertyValue("--fly-x")).toBe("-100px");
  expect(copy?.style.getPropertyValue("--fly-y")).toBe("-40px");
  // The copy is a picture only: nothing in it can be found, focused or announced.
  expect(copy?.querySelector("[id], [data-task], [data-flip-key]")).toBeNull();
  expect(copy?.hasAttribute("inert")).toBe(true);
  expect(card("a")?.hasAttribute("data-flying")).toBe(true);
  copy?.dispatchEvent(new Event("animationend"));
  expect(copies()).toHaveLength(0);
  expect(card("a")?.hasAttribute("data-flying")).toBe(false);
});

it("leaves nothing behind when no animation event arrives", () => {
  show(["a"], []);
  markActed();
  show([], ["a"]);
  expect(copies()).toHaveLength(1);
  act(() => { vi.advanceTimersByTime(1000); });
  expect(copies()).toHaveLength(0);
  expect(root.querySelector("[data-flying], [data-moving]")).toBeNull();
});

it("lands a dropped card from the pointer, also when it stays where it was", () => {
  show(["a", "b"], []);
  markActed();
  land("a", { x: 30, y: 25 });
  show(["a", "b"], []);
  expect(copies()[0]?.style.getPropertyValue("--fly-x")).toBe("30px");
  expect(copies()[0]?.style.getPropertyValue("--fly-y")).toBe("25px");
});

it("does not move for a change the person did not make, with motion off, or as a flight under other filters", () => {
  show(["a", "b"], []);
  show(["b"], ["a"]);
  expect(copies()).toHaveLength(0);
  markActed();
  applyMotion("off");
  show(["b", "a"], []);
  expect(copies()).toHaveLength(0);
  applyMotion("full");
  settled = [];
  show(["b"], ["a"], "overdue");
  expect(copies()).toHaveLength(0);
  // The columns stay; what each one holds settles.
  expect(settled.map((el) => el.className)).toEqual(["col-body", "col-body"]);
});

it("fades the card in its new place under reduced motion, with no flight", () => {
  show(["a"], []);
  applyMotion("reduced");
  markActed();
  show([], ["a"]);
  expect(copies()).toHaveLength(0);
  expect(settled).toContain(card("a"));
});

it("slides the line that says where a held card would go to the next gap, and draws it at once where a column is entered", () => {
  const moves: string[] = [];
  proto.animate = function (this: HTMLElement, frames: Keyframe[]) { moves.push(String(frames[0]?.transform)); return { cancel() {} }; };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const y = this.classList.contains("drop-line") ? [...(this.parentElement?.children ?? [])].indexOf(this) * 40 : 0;
    return { left: 0, top: y, right: 90, bottom: y, width: 90, height: 0, x: 0, y, toJSON: () => ({}) } as DOMRect;
  });
  function Column({ at }: { at: number | null }) {
    const body = useRef<HTMLDivElement>(null);
    useLineGlide(body, at);
    return <div ref={body}>{["a", "b", "c"].map((id, i) => <>{at === i && <div class="drop-line" />}<p key={id}>{id}</p></>)}</div>;
  }
  const over = (at: number | null) => act(() => render(<Column at={at} />, root));
  over(null); over(0);
  expect(moves).toEqual([]);
  over(2); over(1); over(1);
  expect(moves).toEqual(["translateY(-80px)", "translateY(40px)"]);
  over(null); over(2);
  expect(moves).toHaveLength(2);
  applyMotion("reduced");
  over(0);
  expect(moves).toHaveLength(2);
});
