// @vitest-environment happy-dom
// moves.tsx: a decided row is followed by its key, a table's rows are found in its body, and a panel settles for another view
// only as the answer to a press: never on first paint, on its first content, or when it changes by itself.
import { render, type VNode } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Table } from "@mini/kit";
import { Arrive, Panel, Reveal, Rows, TableRows } from "./moves";
import { Below, Told } from "./sections/answerParts";

interface Played { el: HTMLElement; frames: Keyframe[]; onfinish: (() => void) | null; oncancel: (() => void) | null; cancel: () => void }
let played: Played[] = [];
let root: HTMLElement;
const proto = HTMLElement.prototype as unknown as { animate?: unknown };
const press = () => { root.dispatchEvent(new MouseEvent("click", { bubbles: true })); };
const show = (node: VNode) => act(() => { render(node, root); });
const slid = () => played.filter((p) => String(p.frames[0]?.transform).startsWith("translate")).map((p) => [p.el.textContent, p.frames[0]?.transform]);
const settled = () => played.filter((p) => String(p.frames[0]?.transform).startsWith("scale(0.985)")).map((p) => p.el.id);

beforeEach(() => {
  played = [];
  proto.animate = function (this: HTMLElement, frames: Keyframe[]) {
    const a: Played = { el: this, frames, onfinish: null, oncancel: null, cancel: () => a.oncancel?.() };
    played.push(a);
    return a;
  };
  // Layout stand-in: every row is 40 px tall, at its place among its siblings.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const top = [...(this.parentElement?.children ?? [])].filter((n) => !n.hasAttribute("data-exit")).indexOf(this) * 40;
    return { left: 0, top, right: 100, bottom: top + 40, width: 100, height: 40, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
  });
  root = document.createElement("div");
  document.body.append(root);
  // Nothing pressed lately: a key typed in a text box clears the mark the test before this one left.
  const box = document.createElement("input");
  root.append(box);
  box.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }));
  box.remove();
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  delete proto.animate;
  vi.restoreAllMocks();
});

const list = (ids: string[], view = "waiting") => <Rows keys={ids} view={view} class="portal-list" aria-label="Requests" id="list">{ids.map((k) => <li key={k}>{k}</li>)}</Rows>;

it("a decided request fades where it stood and the ones under it close the gap", () => {
  show(list(["a", "b", "c"])); press(); show(list(["a", "c"]));
  expect(root.querySelector("ul.portal-list")?.getAttribute("aria-label")).toBe("Requests");
  expect(slid()).toEqual([["c", "translate(0px, 40px)"]]);
  expect([...root.querySelectorAll("[data-exit]")].map((n) => n.textContent)).toEqual(["b"]);
});

it("rows that change by themselves do not move, and another view of the list settles as a whole", () => {
  show(list(["a", "b", "c"])); show(list(["a", "c"]));
  expect(played).toEqual([]);
  press(); show(list(["x", "y"], "decided"));
  expect(slid()).toEqual([]);
  expect(settled()).toEqual(["list"]);
});

it("follows a kit table's rows by the keys given, though the table itself numbers them", () => {
  const table = (ids: string[]) => <TableRows keys={ids}><Table rows={ids} columns={[{ key: "n", title: "Name", render: (r) => r }]} /></TableRows>;
  show(table(["Ann", "Ben", "Cy"])); press(); show(table(["Ann", "Cy"]));
  expect(slid()).toEqual([["Cy", "translate(0px, 40px)"]]);
  expect([...root.querySelectorAll("[data-exit]")].map((n) => n.textContent)).toEqual(["Ben"]);
});

it("a panel settles for another view after a press, not for its first content or by itself", () => {
  show(<Panel shows="" id="p" />); press(); show(<Panel shows="r1" id="p" />);
  expect(settled()).toEqual([]);
  show(<Panel shows="r2" id="p" />);
  expect(settled()).toEqual(["p"]);
  show(<Panel shows="r2" id="p">more of the same</Panel>);
  expect(settled()).toEqual(["p"]);
});

it("a panel that changes with nobody pressing anything stays still", () => {
  show(<Panel shows="r1" id="p" />); show(<Panel shows="r2" id="p" />); show(<><Panel shows="r2" id="p" /><Arrive id="a" /></>);
  expect(played).toEqual([]);
  press(); show(<><Panel shows="r2" id="p" /><Arrive key="b" id="b" /></>);
  expect(settled()).toEqual(["b"]);
});

it("what stands under a list, or under a part a press shows, follows it; nothing moves for a change nobody pressed for", () => {
  // Every element stands where the rows and fields before it in the document end.
  vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement) {
    const top = [...root.querySelectorAll("li, .field")].filter((n) => !n.closest("[data-exit]") && n !== this && !!(n.compareDocumentPosition(this) & Node.DOCUMENT_POSITION_FOLLOWING)).length * 40;
    return { left: 0, top, right: 100, bottom: top + 40, width: 100, height: 40, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
  });
  const moved = () => slid().filter(([text, by]) => text !== "" && by?.toString().startsWith("translate(")); // an empty Reveal draws no box in the real page
  const page = (ids: string[], field = "") => <main>
    <div>{list(ids)}</div>
    <Reveal shows={field}>{field && <p class="field">{field}</p>}</Reveal>
    <footer>end</footer>
  </main>;
  show(page(["a", "b"])); show(page(["a"])); show(page(["a"], "one")); show(page(["a", "b"]));
  expect(played).toEqual([]);
  press(); show(page(["a"]));
  expect(moved()).toEqual([["end", "translate(0px, 40px)"]]);
  played = []; show(page(["a"], "domains"));
  expect(moved()).toEqual([["end", "translate(0px, -40px)"]]);
  expect(played.filter((p) => p.frames[0]?.opacity === 0).map((p) => p.el.textContent)).toEqual(["domains"]);
  played = []; show(page(["a"]));
  expect(moved()).toEqual([["end", "translate(0px, 40px)"]]);
});

it("the box of an answer pushes the rows under its row, and lines a read brings are simply there until the answer is given", () => {
  vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement) {
    const top = [...root.querySelectorAll("li, .field")].filter((n) => !n.closest("[data-exit]") && n !== this && !!(n.compareDocumentPosition(this) & Node.DOCUMENT_POSITION_FOLLOWING)).length * 40;
    return { left: 0, top, right: 100, bottom: top + 40, width: 100, height: 40, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
  });
  const row = (o: { box?: boolean; line?: boolean; over?: boolean }) => <ul>
    <li>first<Told lines={o.line && <span class="field">what this does</span>} over={o.over} /><Below panel={o.box && <section class="field">box</section>} /></li>
    <li>next</li>
  </ul>;
  const next = () => slid().filter(([text]) => text === "next").map(([, by]) => by);
  press(); show(row({})); show(row({ line: true }));
  expect(next()).toEqual([]);
  show(row({ line: true, box: true }));
  expect(next()).toEqual(["translate(0px, -40px)"]);
  played = []; show(row({ line: true }));
  expect(next()).toEqual(["translate(0px, 40px)"]);
  played = []; show(row({ over: true }));
  expect(next()).toEqual(["translate(0px, 40px)"]);
});
