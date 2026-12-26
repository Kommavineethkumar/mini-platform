// @vitest-environment happy-dom
// Another file or sheet settles, and the table goes aside for an answer: only when the person pressed for it.
import { applyMotion, markActed } from "@mini/kit";
import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useAnswerRoom, useSwapped } from "../src/motion";

interface Played { id: string; from: Keyframe | undefined }
let played: Played[] = [], root: HTMLDivElement, beside = { left: 340, top: 0 };
const proto = Element.prototype as unknown as { animate?: unknown };
beforeEach(() => {
  played = [];
  beside = { left: 340, top: 0 };
  proto.animate = function (this: Element, frames: Keyframe[]) { played.push({ id: this.id, from: frames[0] }); return { cancel() {} }; };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { const at = this.id !== "table" ? { left: 0, top: 0 } : document.getElementById("answer") ? beside : { left: 0, top: 50 }; return { ...at, right: 0, bottom: 0, width: 0, height: 0, x: at.left, y: at.top, toJSON: () => ({}) } as DOMRect; });
  root = document.createElement("div"); document.body.append(root);
  applyMotion("full");
});
afterEach(() => { act(() => render(null, root)); root.remove(); delete proto.animate; applyMotion("system"); vi.restoreAllMocks(); });
const quiet = () => { const box = document.createElement("input"); root.append(box); box.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true })); box.remove(); };

function Page({ page, open }: { page: string; open: boolean }) {
  const work = useRef<HTMLElement>(null), side = useRef<HTMLDivElement>(null), answer = useRef<HTMLElement>(null);
  useSwapped(work, page); useAnswerRoom(side, answer, open, page);
  return <main ref={work} id="work">{open && <section ref={answer} id="answer" />}<div ref={side} id="table" /></main>;
}
const show = (page: string, open = false) => act(() => render(<Page page={page} open={open} />, root));

it("another file settles once it is there, and the wait for it moves nothing", () => {
  show("start"); markActed(); show("");
  expect(played).toEqual([]);
  show("a.csv/0");
  expect(played.map((p) => p.id)).toEqual(["work"]);
});

it("what opens by itself, or what was on screen from the start, is simply there", () => {
  markActed(); show("a.csv/0"); quiet(); show("b.csv/0");
  expect(played).toEqual([]);
});

it("beside an answer the table comes the last of the way; under one it goes the whole way", () => {
  show("a"); markActed(); show("a", true);
  expect(played).toEqual([{ id: "answer", from: expect.objectContaining({ opacity: 0 }) }, { id: "table", from: { transform: "translate(-40px, 0px)" } }]);
  played = []; markActed(); show("a", false);
  expect(played).toEqual([{ id: "table", from: { transform: "translate(40px, 0px)" } }]);
  played = []; beside = { left: 0, top: 260 }; markActed(); show("a", true);
  expect(played[1]).toEqual({ id: "table", from: { transform: "translate(0px, -210px)" } });
});

it("another table with an answer of its own is no answer opening, and motion off does nothing", () => {
  show("a"); markActed(); show("b", true);
  expect(played.map((p) => p.id)).toEqual(["work"]);
  played = []; applyMotion("off"); markActed(); show("b", false);
  expect(played).toEqual([]);
});
