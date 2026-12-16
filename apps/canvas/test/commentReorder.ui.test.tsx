// @vitest-environment happy-dom
// Resolving or reopening a thread moves it between the open and resolved groups of the Comments list. The rows slide to
// their new places with the kit's useFlip (transform only); with less motion they are simply there. Switching to another
// frame's comments is a new list, not a move.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { FeedbackPanel, type FeedbackProps, type FeedbackRoom } from "../src/FeedbackPanel";
import { newThread, resolution, type Note, type Thread, type ThreadId, type ThreadView } from "../src/feedback";

const A = "t:aaaaaaaaaaaa" as ThreadId;
const B = "t:bbbbbbbbbbbb" as ThreadId;
const FRAME = "f1:1" as const;
const ME = { id: "usr_me", name: "Me" };
const ROW = 100;

// happy-dom has no layout: a thread row's top is its place in the list, so a reorder reads as a move.
const realRect = HTMLElement.prototype.getBoundingClientRect;
let frames: FrameRequestCallback[] = [];
beforeEach(() => {
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const i = this.classList.contains("fb-thread") && this.parentElement ? [...this.parentElement.children].indexOf(this) : 0;
    return { x: 0, y: i * ROW, left: 0, top: i * ROW, right: 300, bottom: i * ROW + ROW, width: 300, height: ROW, toJSON() {} } as DOMRect;
  };
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => { frames.push(f); return frames.length; });
  vi.stubGlobal("cancelAnimationFrame", () => {});
});

let host: HTMLElement | null = null;
afterEach(() => {
  if (host) { render(null, host); host.remove(); host = null; }
  HTMLElement.prototype.getBoundingClientRect = realRect;
  vi.unstubAllGlobals();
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

it("slides the rows to their new places when a thread is resolved, then leaves no transform behind", () => {
  const { paint, rows } = mount();
  paint([view(A, first), view(B, second)]);
  expect(rows().map((r) => r.textContent?.includes("First pass"))).toEqual([true, false]);
  paint([view(A, { ...first, ...resolution(ME, 3) }), view(B, second)]);
  const [moved, resolved] = rows();
  expect(resolved?.textContent).toContain("First pass");
  // Each row starts where it was: the open one a row lower, the resolved one a row higher.
  expect(moved?.style.transform).toBe(`translate(0px, ${ROW}px)`);
  expect(resolved?.style.transform).toBe(`translate(0px, ${-ROW}px)`);
  // Then travels home on the kit's layout timing, by transform only.
  act(() => { for (const f of frames.splice(0)) f(0); });
  expect(moved?.style.transform).toBe("");
  expect(moved?.style.transition).toMatch(/^transform var\(--dur-layout/);
  act(() => { moved?.dispatchEvent(new Event("transitionend")); resolved?.dispatchEvent(new Event("transitionend")); });
  expect(moved?.style.transition).toBe("");
  expect(resolved?.style.transition).toBe("");
});

it("slides them back when the thread is reopened", () => {
  const { paint, rows } = mount();
  paint([view(A, { ...first, ...resolution(ME, 3) }), view(B, second)]);
  expect(rows()[0]?.textContent).toContain("Second pass");
  paint([view(A, first), view(B, second)]);
  expect(rows()[0]?.textContent).toContain("First pass");
  expect(rows()[0]?.style.transform).toBe(`translate(0px, ${ROW}px)`);
  expect(rows()[1]?.style.transform).toBe(`translate(0px, ${-ROW}px)`);
});

it("puts the rows in place at once with less motion", () => {
  document.documentElement.setAttribute("data-motion", "reduced");
  const { paint, rows } = mount();
  paint([view(A, first), view(B, second)]);
  paint([view(A, { ...first, ...resolution(ME, 3) }), view(B, second)]);
  expect(rows().map((r) => r.style.transform)).toEqual(["", ""]);
  expect(frames).toHaveLength(0);
});

it("does not take switching to all comments for a move", () => {
  const { paint, rows } = mount();
  paint([view(A, first), view(B, second)], FRAME);
  paint([view(B, second), view(A, first)], null);
  expect(rows().map((r) => r.style.transform)).toEqual(["", ""]);
});
