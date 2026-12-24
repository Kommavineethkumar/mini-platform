// @vitest-environment happy-dom
// Resolving or reopening a thread moves it between the open and resolved groups of the Comments list. The rows slide to
// their new places with the kit's list motion, as the answer to a press; with less motion, or when a teammate did it, they
// are simply there. Switching to another frame's comments is a new list, not a move.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { markActed } from "@mini/kit";
import { FeedbackPanel, type FeedbackProps, type FeedbackRoom } from "../src/FeedbackPanel";
import { newThread, resolution, type Note, type Thread, type ThreadId, type ThreadView } from "../src/feedback";

const A = "t:aaaaaaaaaaaa" as ThreadId;
const B = "t:bbbbbbbbbbbb" as ThreadId;
const FRAME = "f1:1" as const;
const ME = { id: "usr_me", name: "Me" };
const ROW = 100;

// happy-dom has no layout: a thread row's top is its place in the list, so a reorder reads as a move.
const realRect = HTMLElement.prototype.getBoundingClientRect;
const realAnimate = HTMLElement.prototype.animate;
/** What was animated since the last paint: the element, and the transform it set off from. */
let flights: { el: HTMLElement; from: string }[] = [];
beforeEach(() => {
  flights = [];
  HTMLElement.prototype.animate = function (this: HTMLElement, frames: Keyframe[]) {
    flights.push({ el: this, from: String(frames[0]?.transform ?? "") });
    return { onfinish: null, oncancel: null, cancel() {}, finish() {} } as unknown as Animation;
  } as unknown as typeof realAnimate;
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const i = this.classList.contains("fb-thread") && this.parentElement ? [...this.parentElement.children].indexOf(this) : 0;
    return { x: 0, y: i * ROW, left: 0, top: i * ROW, right: 300, bottom: i * ROW + ROW, width: 300, height: ROW, toJSON() {} } as DOMRect;
  };
});

let host: HTMLElement | null = null;
afterEach(() => {
  if (host) { render(null, host); host.remove(); host = null; }
  HTMLElement.prototype.getBoundingClientRect = realRect;
  HTMLElement.prototype.animate = realAnimate;
  document.documentElement.removeAttribute("data-motion");
});

const view = (id: ThreadId, head: Thread): ThreadView => ({ id, value: head, replies: [], orphan: false });
const first = newThread(FRAME, ME, "First pass", 1);
const second = newThread(FRAME, ME, "Second pass", 2);

function mount() {
  const entries: { id: string; value: Note; seq: number }[] = [{ id: A, value: first, seq: 1 }, { id: B, value: second, seq: 1 }];
  const room = {
    scope: { kind: "workspace", key: "ws", self: ME }, status: "live", readOnly: false,
    entries: () => [...entries], get: (id: string) => entries.find((e) => e.id === id),
    update: vi.fn(async () => ({ pending: false })), subscribe: () => () => {},
  } as unknown as FeedbackRoom;
  const el = document.createElement("div");
  host = el;
  document.body.append(el);
  const paint = (views: ThreadView[], focus: typeof FRAME | null = FRAME) => act(() => {
    render(<FeedbackPanel room={room} state={{ entries, arrangement: {}, peers: [], readOnly: false, status: "live" } as unknown as FeedbackProps["state"]} error={null} views={views}
      focus={focus} frameName={() => "Frame 1"} frameExists={() => true} framesReady me={ME} composeRequest={0}
      onShow={() => {}} onClose={() => {}} />, el);
  });
  const rows = () => [...el.querySelectorAll<HTMLElement>(".fb-thread")];
  return { el, paint, rows };
}

const rowFlights = (rows: HTMLElement[]) => rows.map((row) => flights.filter((f) => f.el === row).map((f) => f.from));

it("slides the rows to their new places when a thread is resolved", () => {
  const { paint, rows } = mount();
  paint([view(A, first), view(B, second)]);
  expect(rows().map((r) => r.textContent?.includes("First pass"))).toEqual([true, false]);
  flights = [];
  markActed();
  paint([view(A, { ...first, ...resolution(ME, 3) }), view(B, second)]);
  expect(rows()[1]?.textContent).toContain("First pass");
  // Each row starts where it was: the open one a row lower, the resolved one a row higher.
  expect(rowFlights(rows())).toEqual([[`translate(0px, ${ROW}px)`], [`translate(0px, ${-ROW}px)`]]);
});

it("slides them back when the thread is reopened", () => {
  const { paint, rows } = mount();
  paint([view(A, { ...first, ...resolution(ME, 3) }), view(B, second)]);
  expect(rows()[0]?.textContent).toContain("Second pass");
  flights = [];
  markActed();
  paint([view(A, first), view(B, second)]);
  expect(rows()[0]?.textContent).toContain("First pass");
  expect(rowFlights(rows())).toEqual([[`translate(0px, ${ROW}px)`], [`translate(0px, ${-ROW}px)`]]);
});

it("puts the rows in place at once with less motion", () => {
  document.documentElement.setAttribute("data-motion", "reduced");
  const { paint, rows } = mount();
  paint([view(A, first), view(B, second)]);
  flights = [];
  markActed();
  paint([view(A, { ...first, ...resolution(ME, 3) }), view(B, second)]);
  expect(rowFlights(rows())).toEqual([[], []]);
});

it("puts them in place at once when a teammate resolved the thread", () => {
  const clock = vi.spyOn(performance, "now");
  try {
    const { paint, rows } = mount();
    paint([view(A, first), view(B, second)]);
    flights = [];
    clock.mockReturnValue(performance.now() + 60_000);
    paint([view(A, { ...first, ...resolution(ME, 3) }), view(B, second)]);
    expect(rowFlights(rows())).toEqual([[], []]);
  } finally { clock.mockRestore(); }
});

it("does not take switching to all comments for a move", () => {
  const { paint, rows } = mount();
  paint([view(A, first), view(B, second)], FRAME);
  flights = [];
  markActed();
  paint([view(B, second), view(A, first)], null);
  expect(rowFlights(rows())).toEqual([[], []]);
});
