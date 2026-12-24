// @vitest-environment happy-dom
// The agent's pill on the Canvas (BoardDock.tsx): small until the person reaches for it, and out of the way again after.
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardDock, PILL_CLOSE_MS, PILL_HELLO_MS, PILL_OPEN_MS, pillStays, type DockProps } from "../src/BoardDock";

const TEXT = "Eight readers share the work.";
const film = (o: Partial<NonNullable<DockProps["film"]>> = {}): NonNullable<DockProps["film"]> => ({
  scenes: [{ id: "a", name: "A", ms: 3000, first: false }, { id: "b", name: "B", ms: 3000, first: true }], at: 1, playing: false, moving: false, ended: false, reading: false,
  toggle: vi.fn(), go: vi.fn(), read: vi.fn(), ...o,
});
let stage: HTMLElement;
const props = (o: Partial<DockProps> = {}): DockProps => ({ saying: { key: "1", text: TEXT, kind: "say" }, about: null, placeholder: "Ask", offer: null, send: vi.fn(), onTyping: vi.fn(), hide: vi.fn(), onSize: vi.fn(), ...o });
const show = (p: DockProps) => act(() => { render(<BoardDock {...p} />, stage); });
const pill = () => stage.querySelector<HTMLElement>(".board-dock")!;
const state = () => pill().dataset.state;
const box = () => stage.querySelector<HTMLInputElement>(".dock-more input")!;
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const pointer = (type: string, on: Element = pill(), pointerType = "mouse") => act(() => { const e = new MouseEvent(type, { bubbles: !/enter|leave/.test(type) }); Object.defineProperty(e, "pointerType", { value: pointerType }); on.dispatchEvent(e); });
const key = (k: string, on: Element = box()) => act(() => { on.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const type = (text: string) => act(() => { box().value = text; box().dispatchEvent(new Event("input", { bubbles: true })); });

beforeEach(() => { vi.useFakeTimers(); stage = document.createElement("div"); document.body.append(stage); });
afterEach(() => { act(() => { render(null, stage); }); stage.remove(); vi.useRealTimers(); });

describe("the agent's pill", () => {
  it("says its words, and then is only a face", () => {
    show(props());
    expect(state()).toBe("say");
    wait(pillStays(TEXT) - 50); expect(state()).toBe("say");
    wait(100); expect(state()).toBe("still");
    expect(pill().style.width).toBe("44px");
  });
  it("keeps a film's words while their scene lasts, and rests while it waits or is read", () => {
    show(props({ film: film({ playing: true }) }));
    wait(60_000); expect(state()).toBe("say");
    show(props({ film: film() })); expect(state()).toBe("still");
    show(props({ film: film({ reading: true, playing: true }) })); expect(state()).toBe("still");
  });
  it("opens when the pointer rests on it, not when it passes over, and closes a moment after it has left", () => {
    show(props());
    pointer("pointerenter"); wait(PILL_OPEN_MS / 2); pointer("pointerleave"); wait(PILL_CLOSE_MS * 2); expect(state()).toBe("say");
    pointer("pointerenter"); wait(PILL_OPEN_MS + 10); expect(state()).toBe("open");
    pointer("pointerleave"); wait(PILL_CLOSE_MS - 50); expect(state()).toBe("open");
    pointer("pointerenter"); wait(PILL_CLOSE_MS); expect(state()).toBe("open");
    pointer("pointerleave"); wait(PILL_CLOSE_MS + 10); expect(state()).toBe("say");
  });
  it("opens for the caret and stays with a draft, and Escape puts it away", () => {
    const p = props(); show(p); wait(20_000); expect(state()).toBe("still");
    act(() => { box().focus(); }); expect(state()).toBe("open");
    type("use fewer"); wait(60_000); expect(state()).toBe("open");
    key("Escape"); expect(state()).toBe("still"); expect(box().value).toBe("");
    key("a"); expect(state()).toBe("open");
  });
  it("folds when something was sent, so that the board can be seen, though the pointer is still on it", () => {
    const send = vi.fn(); show(props({ send }));
    pointer("pointerenter"); wait(PILL_OPEN_MS + 10); act(() => { box().focus(); }); type("use 4");
    act(() => { box().form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(send).toHaveBeenCalledWith("use 4"); expect(state()).toBe("say");
    pointer("pointerleave"); wait(PILL_CLOSE_MS + 10); expect(state()).toBe("say");
    type("n"); expect(state()).toBe("open");
  });
  it("a press on the board folds it and keeps the draft", () => {
    show(props()); act(() => { box().focus(); }); type("half a");
    pointer("pointerdown", document.body); expect(state()).not.toBe("open"); expect(box().value).toBe("half a");
  });
  it("a picked card opens it only where that is asked for", () => {
    const about = { title: "Readers", clear: vi.fn() };
    show(props({ about })); expect(state()).toBe("say");
    show(props({ about: null, opensOnPick: true })); show(props({ about, opensOnPick: true })); expect(state()).toBe("open");
    show(props({ about: null, opensOnPick: true })); expect(state()).toBe("say");
  });
  it("a tap opens it without raising the keyboard", () => {
    show(props()); pointer("pointerdown", pill(), "touch"); expect(state()).toBe("open");
    act(() => { stage.querySelector<HTMLButtonElement>(".dock-face")!.click(); }); expect(document.activeElement).not.toBe(box());
  });
  it("shows once what it holds to someone who has not met it", () => {
    const met = vi.fn(); show(props({ met }));
    wait(PILL_HELLO_MS + 10); expect(state()).toBe("open"); expect(met).not.toHaveBeenCalled();
    wait(PILL_HELLO_MS + 10); expect(met).toHaveBeenCalledOnce(); expect(state()).not.toBe("open");
  });
  it("tells the view how much its words take, not how much it takes open", () => {
    const onSize = vi.fn(); show(props({ onSize }));
    const before = onSize.mock.calls.length; act(() => { box().focus(); });
    expect(state()).toBe("open"); expect(onSize.mock.calls.length).toBe(before); expect(onSize).toHaveBeenLastCalledWith(66);
  });
});
