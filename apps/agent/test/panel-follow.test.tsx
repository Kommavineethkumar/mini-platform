// @vitest-environment happy-dom
// The panel's thread stays at its end while a long message grows the box under it, and a sent message is brought into view.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type FollowLatest, useFollowLatest } from "../src/ui/panel/follow";

let resized: (() => void)[], root: HTMLElement, node: HTMLElement, size: { thread: number; view: number }, now: FollowLatest;
const told = async () => { await act(async () => { node.dispatchEvent(new Event("scroll")); }); };
const resize = async (view: number) => { size.view = view; await act(async () => { for (const r of resized) r(); }); };
const gap = () => size.thread - node.scrollTop - size.view;

function Thread(p: { chat: string; tick: string; live: boolean; sent: number }) {
  now = useFollowLatest(p);
  return <div ref={now.attach} class="thread"><p>{p.tick}</p></div>;
}
const draw = async (o: Partial<Parameters<typeof Thread>[0]> = {}) => {
  await act(async () => render(<Thread chat="a" tick="1" live={false} sent={1} {...o} />, root));
  node = root.querySelector<HTMLElement>(".thread")!;
};

beforeEach(async () => {
  resized = [];
  size = { thread: 1000, view: 600 };
  vi.stubGlobal("ResizeObserver", class { constructor(f: () => void) { resized.push(f); } observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(() => size.thread);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => size.view);
  let top = 0;
  Object.defineProperty(HTMLElement.prototype, "scrollTop", { configurable: true, get: () => top, set: (v: number) => { top = Math.max(0, Math.min(v, size.thread - size.view)); } });
  root = document.createElement("div");
  document.body.append(root);
  await draw();
});
afterEach(async () => {
  await act(async () => render(null, root));
  root.remove();
  delete (HTMLElement.prototype as { scrollTop?: number }).scrollTop;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("stays at its end when the message box grows and the thread's view gets shorter", async () => {
  expect(gap()).toBe(0);
  await resize(480);
  expect([gap(), now.away]).toEqual([0, false]);
});

it("does not take the shorter view for a person who scrolled up, when a scroll is told first", async () => {
  size.view = 480; // drawn, and the browser tells the scroll before the size
  await told();
  await resize(480);
  expect([gap(), now.away]).toEqual([0, false]);
});

it("leaves a person who scrolled up where they are when the box grows", async () => {
  node.scrollTop = 100;
  await told();
  await resize(480);
  expect([node.scrollTop, now.away]).toEqual([100, true]);
});

it("brings what the person just sent into view, wherever they were reading", async () => {
  node.scrollTop = 100;
  await told();
  expect(now.away).toBe(true);
  size.thread = 1200;
  await draw({ tick: "2", sent: 2 });
  expect([gap(), now.away]).toEqual([0, false]);
  // Something else that came in leaves a reader alone.
  node.scrollTop = 100;
  await told();
  size.thread = 1400;
  await draw({ tick: "3", sent: 2 });
  expect(node.scrollTop).toBe(100);
});

it("still believes a person who goes far up just as the box grows", async () => {
  size.view = 580;
  node.scrollTop = 100;
  await told();
  expect([node.scrollTop, now.away]).toEqual([100, true]);
});
