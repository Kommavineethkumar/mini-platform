// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { applyMotion, clearGhosts } from "@mini/kit";
import type { PresentedActivity } from "@mini/sdk/island";
import { Dock, type DockProps } from "../src/ui/Dock";

const sdk = vi.hoisted(() => ({ dock: vi.fn(), act: vi.fn(), hold: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: { island: sdk, activeInterval: () => () => {} } }));

let root: HTMLDivElement;
let other: HTMLButtonElement;
beforeEach(() => {
  sdk.dock.mockClear();
  sdk.act.mockClear();
  sdk.hold.mockClear();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  root = document.createElement("div");
  other = document.createElement("button");
  document.body.append(root, other);
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  other.remove();
  vi.unstubAllGlobals();
});

const need = <T,>(value: T | null): T => {
  if (!value) throw new Error("Missing activity button");
  return value;
};
const rows = () => [...root.querySelectorAll<HTMLButtonElement>("button.row-main")];
const entries = (): PresentedActivity[] => Array.from({ length: 8 }, (_, i) => ({
  key: `fixture/run-${i + 1}`, appId: "fixture", appName: "Fixture", id: `run-${i + 1}`, kind: "progress",
  title: `Run ${i + 1}`, priority: "normal", stale: false, seq: 1,
}));

it.each(["keyboard", "pointer", "removed row"] as const)("reveals Activity rows without accidental activation for %s", async (method) => {
  const items = entries();
  const props: DockProps = { items, max: 3, voiceUp: false, voiceButton: false, collapse: { current: null }, onStartVoice: vi.fn() };
  await act(() => render(<Dock {...props} />, root));
  await act(() => need(root.querySelector<HTMLButtonElement>("button.pill")).click());
  expect(rows().map(row => row.getAttribute("aria-label"))).toEqual(items.slice(0, 6).map(item => `Fixture, ${item.title}`));
  const more = need(root.querySelector<HTMLButtonElement>("button.row-rest"));
  expect(more.textContent).toBe("Show 2 more");
  const focused = method === "pointer" ? other : more;
  focused.focus();
  expect(document.activeElement).toBe(focused);
  expect(document.hasFocus()).toBe(true);
  await act(() => {
    more.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: method === "pointer" ? 1 : 0 }));
    if (method === "removed row") render(<Dock {...props} items={items.filter(item => item.id !== "run-7")} />, root);
  });
  expect(more.isConnected).toBe(false);
  expect(rows()).toHaveLength(method === "removed row" ? 7 : 8);
  if (method === "keyboard") expect(document.activeElement).toBe(rows()[6]);
  else if (method === "pointer") expect(document.activeElement).toBe(other);
  else expect(rows()).not.toContain(document.activeElement);
  expect(sdk.act).not.toHaveBeenCalled();
  expect(sdk.hold).not.toHaveBeenCalled();
  expect(props.onStartVoice).not.toHaveBeenCalled();
});

it("closes the card up when the person dismisses an entry, and not when one ends by itself", async () => {
  const proto = HTMLElement.prototype as unknown as { animate?: unknown };
  const moved: string[] = [];
  proto.animate = function (this: HTMLElement) { moved.push(this.hasAttribute("data-exit") ? "left" : this.dataset.flipKey ?? this.className); return { cancel() {} }; };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const y = [...document.querySelectorAll("[data-flip-key]")].indexOf(this) * 40;
    return { left: 0, top: y, right: 400, bottom: y + 40, width: 400, height: 40, x: 0, y, toJSON: () => ({}) } as DOMRect;
  });
  try {
    applyMotion("full");
    let items = entries().slice(0, 3);
    const props: DockProps = { items, max: 3, voiceUp: false, voiceButton: false, collapse: { current: null }, onStartVoice: vi.fn() };
    const show = () => act(() => render(<Dock {...props} items={items} />, root));
    await show();
    await act(() => need(root.querySelector<HTMLButtonElement>("button.pill")).click());
    moved.length = 0;
    await act(() => need(root.querySelector<HTMLButtonElement>('button[aria-label="Dismiss Run 1"]')).click());
    items = items.slice(1);
    await show();
    // The row fades, the two under it move up, and the next entry settles into the pill.
    expect(moved).toEqual(["left", "fixture/run-2", "fixture/run-3", "pill"]);
    moved.length = 0;
    const box = document.createElement("input");
    root.append(box);
    box.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true })); // long after any press
    box.remove();
    items = items.slice(1);
    await show();
    expect(moved).toEqual([]);
  } finally { clearGhosts(); delete proto.animate; vi.restoreAllMocks(); }
});

it("offers to keep an entry's app off the island, except on an urgent one", async () => {
  const onKeepOff = vi.fn();
  const items = entries().slice(0, 2).map((e, i) => (i ? { ...e, appName: "Phone", priority: "urgent" as const } : e));
  await act(() => render(<Dock items={items} max={3} voiceUp={false} voiceButton={false} collapse={{ current: null }} onStartVoice={vi.fn()} onKeepOff={onKeepOff} />, root));
  await act(() => need(root.querySelector<HTMLButtonElement>("button.pill")).click());
  const off = [...root.querySelectorAll<HTMLButtonElement>('button[aria-label$="off the island"]')];
  expect(off.map((b) => b.getAttribute("aria-label"))).toEqual(["Keep Fixture off the island"]);
  await act(() => off[0]?.click());
  expect(onKeepOff).toHaveBeenCalledWith(items[0]);
});

it("offers a timer from the resting pill, only where the shell can start one", async () => {
  const props: DockProps = { items: [], max: 3, voiceUp: false, voiceButton: false, collapse: { current: null }, onStartVoice: vi.fn() };
  await act(() => render(<Dock {...props} />, root));
  expect(root.querySelector("button.pill")).toBeNull();
  await act(() => render(<Dock {...props} timers />, root));
  const pill = need(root.querySelector<HTMLButtonElement>("button.pill"));
  expect(pill.getAttribute("aria-label")).toBe("Mini is idle. Start a timer");
  await act(() => pill.click());
  const card = need(root.querySelector('[role="dialog"]'));
  expect([...card.querySelectorAll("button")].map((b) => b.textContent || b.getAttribute("aria-label"))).toEqual(["5 min", "10 min", "25 min", "Stopwatch", "Reminders"]);
  await act(() => need(card.querySelector<HTMLButtonElement>("button:nth-of-type(2)")).click());
  expect(sdk.act).toHaveBeenCalledWith("action", "core.timer/@new", "10");
  expect(root.querySelector('[role="dialog"]')).toBeNull();
  await act(() => pill.click());
  await act(() => need(root.querySelector<HTMLButtonElement>('[role="dialog"] button:nth-of-type(4)')).click());
  expect(sdk.act).toHaveBeenLastCalledWith("action", "core.timer/@new", "stopwatch");
});

it("offers to add to an app from the resting pill, beside the timers or alone, and from the card of what runs", async () => {
  const props: DockProps = { items: [], max: 3, voiceUp: false, voiceButton: false, collapse: { current: null }, onStartVoice: vi.fn(), add: true };
  const pill = () => need(root.querySelector<HTMLButtonElement>("button.pill")), row = () => [...root.querySelectorAll<HTMLButtonElement>("button.row-rest")].find((b) => b.textContent === "Add to an app");
  await act(() => render(<Dock {...props} />, root));
  expect(pill().getAttribute("aria-label")).toBe("Mini is idle. Add to an app");
  await act(() => pill().click());
  expect(root.querySelector('[role="dialog"]')?.querySelectorAll("button")).toHaveLength(1);
  await act(() => need(row() ?? null).click());
  expect(sdk.act.mock.calls).toEqual([["open", "core.add/@new"]]);
  expect(root.querySelector('[role="dialog"]')).toBeNull();
  await act(() => render(<Dock {...props} timers />, root));
  expect(pill().getAttribute("aria-label")).toBe("Mini is idle. Start a timer. Add to an app");
  await act(() => render(<Dock {...props} items={entries()} />, root));
  await act(() => pill().click());
  await act(() => need(row() ?? null).click());
  expect(sdk.act).toHaveBeenCalledTimes(2);
  await act(() => render(<Dock {...props} items={entries()} add={false} />, root));
  await act(() => pill().click());
  expect(row()).toBeUndefined();
});

it("closes the timer card once something runs", async () => {
  const props: DockProps = { items: [], max: 3, voiceUp: false, voiceButton: false, collapse: { current: null }, onStartVoice: vi.fn(), timers: true };
  await act(() => render(<Dock {...props} />, root));
  await act(() => need(root.querySelector<HTMLButtonElement>("button.pill")).click());
  await act(() => render(<Dock {...props} items={entries().slice(0, 1)} />, root));
  expect(root.querySelector('[role="dialog"]')).toBeNull();
});

it("stays open for a timer's own buttons, and closes for any other", async () => {
  const [run] = entries();
  const watch: PresentedActivity = { ...run, key: "core.stopwatch/stopwatch", appId: "core.stopwatch", kind: "timer", title: "Stopwatch", startedAt: Date.now(), actions: [{ id: "lap", label: "Lap" }] };
  const props: DockProps = { items: [watch], max: 3, voiceUp: false, voiceButton: false, collapse: { current: null }, onStartVoice: vi.fn(), timers: true };
  const press = (label: string) => act(() => need([...root.querySelectorAll<HTMLButtonElement>("button.act")].find((b) => b.textContent === label) ?? null).click());
  await act(() => render(<Dock {...props} />, root));
  await act(() => need(root.querySelector<HTMLButtonElement>("button.pill")).click());
  await press("Lap"); await press("Lap");
  expect(sdk.act.mock.calls).toEqual([["action", watch.key, "lap"], ["action", watch.key, "lap"]]);
  await act(() => render(<Dock {...props} items={[{ ...run, actions: [{ id: "stop", label: "Stop" }] }]} />, root));
  if (!root.querySelector('[role="dialog"]')) await act(() => need(root.querySelector<HTMLButtonElement>("button.pill")).click());
  await press("Stop");
  expect(root.querySelector('[role="dialog"]')).toBeNull();
});

it("keeps the keyboard on the island: Escape goes back to the pill, a dismissed entry leads to the next one and the last to the pill", async () => {
  let items = entries().slice(0, 3);
  const props: DockProps = { items, max: 3, voiceUp: false, voiceButton: false, collapse: { current: null }, onStartVoice: vi.fn(), onKeepOff: vi.fn() };
  const show = () => act(() => render(<Dock {...props} items={items} />, root));
  const pill = () => root.querySelector("button.pill"), press = (label: string) => act(() => { const b = need(root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)); b.focus(); b.click(); });
  await show();
  await act(() => need(pill() as HTMLButtonElement | null).click());
  need(rows()[1] ?? null).focus();
  await act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(root.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(pill());
  await act(() => need(pill() as HTMLButtonElement | null).click());
  await press("Dismiss Run 2");
  items = [items[0], items[2]].filter((x) => x !== undefined);
  await show();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Dismiss Run 3");
  await press("Dismiss Run 3");
  items = items.slice(0, 1);
  await show();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Dismiss Run 1");
  // One that ends by itself takes no keyboard from anywhere.
  other.focus();
  items = entries().slice(3, 5);
  await show();
  expect(document.activeElement).toBe(other);
  await press("Dismiss Run 4");
  items = [];
  await act(() => render(<Dock {...props} items={items} timers />, root));
  expect(document.activeElement).toBe(pill());
});
