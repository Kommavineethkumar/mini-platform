// @vitest-environment happy-dom
// The local recap playback belongs to the viewer's latest choice, not the automatic opening timer.
import type { ComponentChildren } from "preact";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { boardOf, type Entry, type Item } from "../src/model";
import { WrapUp } from "../src/WrapUpDialog";

const fx = vi.hoisted(() => ({ motion: "full" as "full" | "reduced" }));
// Keep the actual Wrapped-up board, range, buttons and playback; isolate only the outer dialog's own
// focus/animation scheduler, so the only queued frames below are for the playback being tested.
vi.mock("@mini/kit", async (original) => ({
  ...(await original<typeof import("@mini/kit")>()),
  motionLevel: () => fx.motion,
  Dialog: ({ children }: { children?: ComponentChildren }) => <div>{children}</div>,
}));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<typeof import("@mini/sdk")>()), mini: { settings: {}, on: () => () => {} } }));

const T0 = 1_700_000_000_000;
const by = { id: "fixture", name: "Fixture" };
const entries: Entry<Item>[] = [
  { id: "a", value: { t: "card", text: "First fictional card", lane: "ideas", by, at: T0 + 1000 } },
  { id: "b", value: { t: "card", text: "Second fictional card", lane: "ideas", by, at: T0 + 5000 } },
];
const board = boardOf(entries, "brainstorm", by.id);
const action = vi.fn();
let root: HTMLDivElement, nextFrame = 0;
const frames = new Map<number, FrameRequestCallback>();
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  fx.motion = "full";
  nextFrame = 0;
  frames.clear();
  action.mockClear();
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback): number => { const id = ++nextFrame; frames.set(id, cb); return id; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  expect(action).not.toHaveBeenCalled();
});
function open() {
  act(() => render(<WrapUp title="Fictional session" kind="brainstorm" board={board} entries={entries} open={() => false}
    veiled={true} hues={new Map()} host={null} start={T0} end={T0 + 10_000} canRun={false} canSend={false}
    onShowVotes={action} onApp={action} onBoard={action} onCopy={async () => { action(); return null; }} onClose={action} />, root));
}
const find = <T extends Element>(q: string) => {
  const el = root.querySelector<T>(q);
  if (!el) throw new Error(`Missing ${q}`);
  return el;
};
const range = () => find<HTMLInputElement>(".wu-range");
const play = () => find<HTMLButtonElement>('.wu-scrub button');
const label = () => play().getAttribute("aria-label");
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const press = (button: HTMLButtonElement) => act(() => { button.click(); });
const scrub = (at: number) => act(() => { const el = range(); el.value = String(at); el.dispatchEvent(new Event("input", { bubbles: true })); });

it("a deliberate scrub before autoplay stays where the viewer left it", () => {
  open();
  expect(range().value).toBe("1000");
  scrub(350);
  expect(range().value).toBe("350");
  advance(1700);
  expect(range().value).toBe("350");
  expect(label()).toBe("Play how it filled up");
  expect(frames.size).toBe(0);
});

it("a moment picked before autoplay stays a still moment", () => {
  open();
  press(find<HTMLButtonElement>(".wu-moment"));
  expect(range().value).toBe("100");
  advance(1700);
  expect(range().value).toBe("100");
  expect(label()).toBe("Play how it filled up");
  expect(frames.size).toBe(0);
});

it("manual Play and Pause before autoplay do not restart themselves", () => {
  open();
  press(play());
  expect(label()).toBe("Pause");
  expect(frames.size).toBe(1);
  press(play());
  expect(label()).toBe("Play how it filled up");
  expect(frames.size).toBe(0);
  advance(1700);
  expect(label()).toBe("Play how it filled up");
  expect(frames.size).toBe(0);
});

it("reduced motion never autoplays, and explicit playback is retired on close", () => {
  fx.motion = "reduced";
  open();
  advance(1700);
  expect(label()).toBe("Play how it filled up");
  expect(frames.size).toBe(0);
  press(play());
  expect(label()).toBe("Pause");
  expect(frames.size).toBe(1);
  act(() => render(null, root));
  expect(frames.size).toBe(0);
});

it("untouched full motion still plays once after the opening pause", () => {
  open();
  expect(label()).toBe("Play how it filled up");
  advance(1600);
  expect(label()).toBe("Pause");
  expect(range().value).toBe("0");
  expect(frames.size).toBe(1);
  press(play());
  expect(label()).toBe("Play how it filled up");
  expect(frames.size).toBe(0);
  advance(1700);
  expect(label()).toBe("Play how it filled up");
});
