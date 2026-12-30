// @vitest-environment happy-dom
// A chat stays at its end while what is in it grows and shrinks, and lets go only of a person who went up.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useStickToBottom } from "../src/ui/Chat";
import { WENT_THERE } from "../src/ui/chatPlace";

const root = document.createElement("div");
document.body.append(root);
const watched = new Map<Element, () => void>();
vi.stubGlobal("ResizeObserver", class { constructor(private readonly fn: () => void) {} observe(el: Element) { watched.set(el, this.fn); } unobserve(el: Element) { watched.delete(el); } disconnect() { watched.clear(); } });
let frames: (() => void)[] = [];
vi.stubGlobal("requestAnimationFrame", (fn: () => void) => frames.push(fn));
const frame = () => { const now = frames; frames = []; for (const fn of now) fn(); };
afterEach(() => { act(() => { render(null, root); }); watched.clear(); frames = []; });

function Thread({ dep = 0 }: { dep?: number }) {
  const { attach } = useStickToBottom(dep, "c1", 0);
  return <div class="scroll" ref={attach}><div class="region" style={{ display: "contents" }}><div class="thread" /></div></div>;
}
function open() {
  let high = 1000;
  act(() => { render(<Thread />, root); });
  const node = root.querySelector<HTMLElement>(".scroll"), thread = root.querySelector(".thread");
  if (!node || !thread) throw new Error("no thread");
  let top = 600, box = 400;
  Object.defineProperties(node, { scrollHeight: { get: () => high }, clientHeight: { get: () => box }, scrollTop: { get: () => top, set: (v: number) => { top = Math.min(v, high - box); } } });
  const told = () => { node.dispatchEvent(new Event("scroll")); };
  told();
  // A browser moves a thread that got shorter than where it stands, and tells the scroll later.
  const size = (to: number) => { high = to; top = Math.min(top, high - box); watched.get(thread)?.(); };
  const boxed = (to: number) => { box = to; top = Math.min(top, high - box); watched.get(node)?.(); };
  return { node, size, told, thread, boxed };
}

describe("a chat's end", () => {
  it("follows growth inside a region that has no box of its own", () => {
    const { node, size, thread } = open();
    expect(watched.has(thread)).toBe(true);
    size(1300); frame(); expect(node.scrollTop).toBe(900);
  });

  it("stays when the thread got shorter and grew again before the scroll was told", () => {
    const { node, size, told } = open();
    size(800); size(950); told(); frame(); frame();
    expect(node.scrollTop).toBe(550);
    size(1200); frame(); expect(node.scrollTop).toBe(800);
  });

  it("stays when more came before its own move to the end was told", () => {
    const { node, size, told } = open();
    size(1100); frame(); expect(node.scrollTop).toBe(700);
    size(1300); told(); frame(); frame();
    expect(node.scrollTop).toBe(900);
    node.scrollTop = 700; told(); size(1500); frame();
    expect(node.scrollTop).toBe(700);
  });

  it("stays when its own box gets shorter, as when a line comes over the message box", () => {
    const { node, boxed, told } = open();
    boxed(300); frame(); expect(node.scrollTop).toBe(700);
    node.scrollTop = 300; told(); boxed(200); frame(); expect(node.scrollTop).toBe(300);
  });

  it("lets go of a person who went up, also while an answer is written", () => {
    const { node, size, told } = open();
    size(1100); node.dispatchEvent(new Event("wheel", { bubbles: true })); node.scrollTop = 400; told(); frame(); size(1300); frame();
    expect(node.scrollTop).toBe(400);
  });

  it("stays when the browser moves it up twice within a second, each time as something new is drawn", () => {
    const { node, size, told } = open();
    // A run goes on after a yes and ends at once: its card goes, then its live answer gives way to the finished one.
    node.scrollTop = 420; size(1200); told(); frame();
    expect(node.scrollTop).toBe(800);
    node.scrollTop = 705; size(1450); act(() => { render(<Thread dep={1} />, root); }); told(); frame();
    expect(node.scrollTop).toBe(1050);
    // The person's own way up stands, whatever is drawn next.
    node.dispatchEvent(new Event("wheel", { bubbles: true })); node.scrollTop = 500; size(1500); act(() => { render(<Thread dep={2} />, root); }); told(); frame();
    expect(node.scrollTop).toBe(500);
  });

  it("stays when nothing told that it was shorter, but not twice in a row, and not when it was taken to a spot", () => {
    const { node, size, told } = open();
    // A card went and the answer came in one go: the browser went up to where the end had been.
    node.scrollTop = 420; size(1200); told(); frame();
    expect(node.scrollTop).toBe(800);
    // Someone who scrolls with no key, wheel or press of theirs being told, as a screen reader does, gets their way the second time.
    node.scrollTop = 500; size(1250); told(); frame();
    expect(node.scrollTop).toBe(500);
    node.scrollTop = 850; told();
    node.scrollTop = 300; size(1300); node.dispatchEvent(new CustomEvent("scroll", { detail: WENT_THERE })); frame();
    expect(node.scrollTop).toBe(300);
  });
});
