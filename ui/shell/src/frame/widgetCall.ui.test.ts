// @vitest-environment happy-dom
// "Copy as call" on widget buttons (labs.copycall, WidgetView.tsx and CallScope in callView.tsx): with the lab on and ⌥ held, a
// widget's action button under the pointer or focus shows its action's `mini call` line from the catalog, with placeholders and
// never the values the widget put in the button. ⌥C or ⌥ with a click copies it and runs nothing. A button whose action the app
// does not declare shows nothing, and with the lab off ⌥ changes nothing. Option counts on a Mac only; on Windows and Linux the
// show-calls chord's toggle (Ctrl+Shift+.) does the same until pressed again or Escape.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps } from "../state/store";
import { labCopyCall } from "../state/labSignals";
import { WidgetView, widgetCallLine } from "./WidgetView";
import { CallChip, callHeld, callsToggled } from "./callView";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

const TAG_SCHEMA = { type: "object", properties: { id: { type: "string" }, tag: { type: "string" }, count: { type: "integer" } }, required: ["id"] };
const ACTIONS = [
  { id: "app.done.v1", title: "Mark done", sideEffect: "local", handler: "worker", input: TAG_SCHEMA },
  { id: "app.snooze.v1", title: "Snooze", sideEffect: "local", handler: "worker" },
];
// The widget's own values ("task-4471", "Call the dentist") must never reach a line.
const DATA = {
  kind: "list",
  items: [
    { title: "Call the dentist", action: { id: "app.done.v1", label: "Done", input: { id: "task-4471", tag: "health" } } },
    { title: "Water plants", action: { id: "app.snooze.v1", label: "Snooze" } },
    { title: "Old row", action: { id: "app.gone.v1", label: "Gone", input: { id: "x" } } },
  ],
};
const DONE_LINE = `mini call app.done.v1 '{"id":"<id>"}'`;

let root: HTMLElement;
let writeText: ReturnType<typeof vi.fn>;
let run: ReturnType<typeof vi.fn>;
const flush = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const alt = async (down: boolean) => { act(() => { window.dispatchEvent(new KeyboardEvent(down ? "keydown" : "keyup", { key: "Alt", altKey: down, bubbles: true })); }); await flush(); };
const btn = (action: string) => root.querySelector<HTMLButtonElement>(`button[data-wact="${action}"]`)!;
const over = async (el: Element) => { act(() => { el.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); }); await flush(); };
const chip = () => document.querySelector<HTMLElement>("[data-testid='call-chip']");
const chipLine = () => chip()?.querySelector(".call-chip-line")?.textContent ?? null;
const click = (el: Element, altKey: boolean) => { act(() => { el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, altKey })); }); };
const setPlatform = (platform: string) => { Object.defineProperty(navigator, "platform", { configurable: true, get: () => platform }); };
const showCalls = async () => { act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: ">", code: "Period", shiftKey: true, ctrlKey: true, bubbles: true, cancelable: true })); }); await flush(); };
const mount = ({ app = "app" as string | null, interactive = true } = {}) => act(() => { render(h(WidgetView, { data: DATA as never, rows: 5, interactive, app: app ?? undefined, onAction: run as never }), root); });

beforeEach(() => {
  writeText = vi.fn(async () => {});
  run = vi.fn();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText, readText: async () => "" } });
  apps.value = [{ id: "app", enabled: true, scope: { kind: "personal" }, manifest: { name: "App", views: [{ id: "main", title: "App" }], actions: ACTIONS } } as never];
  labCopyCall.value = true;
  setPlatform("MacIntel"); // the Option tests; the toggle tests set their own
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(async () => {
  await alt(false);
  act(() => render(null, root)); root.remove();
  labCopyCall.value = false;
  apps.value = [];
  callsToggled.value = false; callHeld.value = false;
  delete (navigator as unknown as Record<string, unknown>).platform;
  vi.clearAllMocks();
});

describe("the line a widget button shows", () => {
  it("comes from the catalog with placeholders, or is null for an action the app does not declare", () => {
    expect(widgetCallLine("app", "app.done.v1")).toEqual({ line: DONE_LINE, title: "Mark done" });
    expect(widgetCallLine("app", "app.snooze.v1")).toEqual({ line: "mini call app.snooze.v1", title: "Snooze" });
    expect(widgetCallLine("app", "app.gone.v1")).toBeNull();
    expect(widgetCallLine("other", "app.done.v1")).toBeNull();
  });
});

describe("holding Option over a widget's buttons", () => {
  it("shows the hovered button's line, never the widget's values, and nothing without Option", async () => {
    mount();
    await over(btn("app.done.v1"));
    expect(chip()).toBeNull();
    await alt(true);
    expect(callHeld.value).toBe(true);
    expect(chipLine()).toBe(DONE_LINE);
    expect(chip()!.getAttribute("aria-label")).toBe("Command line for Mark done");
    expect(chip()!.textContent).not.toContain("task-4471");
    expect(chip()!.textContent).not.toContain("health");
    expect(btn("app.done.v1").getAttribute("aria-describedby")).toBe(chip()!.querySelector("code")!.id);
    await over(btn("app.snooze.v1"));
    expect(chipLine()).toBe("mini call app.snooze.v1");
    await alt(false);
    expect(chip()).toBeNull();
    expect(btn("app.snooze.v1").hasAttribute("aria-describedby")).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  it("shows the focused button's line, and nothing for an undeclared action", async () => {
    mount();
    act(() => { btn("app.snooze.v1").focus(); });
    await alt(true);
    expect(chipLine()).toBe("mini call app.snooze.v1");
    await over(btn("app.gone.v1"));
    expect(chip()).toBeNull();
  });

  it("copies with Option and a click instead of running, and runs on a plain click", async () => {
    mount();
    await alt(true);
    click(btn("app.done.v1"), true);
    await flush();
    expect(writeText).toHaveBeenCalledWith(DONE_LINE);
    expect(run).not.toHaveBeenCalled();
    await alt(false);
    click(btn("app.done.v1"), false);
    await flush();
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toMatchObject({ id: "app.done.v1", input: { id: "task-4471" } });
  });

  it("copies the focused button's line with Option+C", async () => {
    mount();
    act(() => { btn("app.done.v1").focus(); });
    const e = new KeyboardEvent("keydown", { key: "ç", code: "KeyC", altKey: true, bubbles: true, cancelable: true });
    act(() => { btn("app.done.v1").dispatchEvent(e); });
    await flush();
    expect(e.defaultPrevented).toBe(true);
    expect(writeText).toHaveBeenCalledWith(DONE_LINE);
    expect(run).not.toHaveBeenCalled();
  });

  it("an undeclared action's button is pressed as usual, even with Option", async () => {
    mount();
    await alt(true);
    click(btn("app.gone.v1"), true);
    await flush();
    expect(writeText).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("does nothing with the lab off, without an app, or on a widget that is not interactive", async () => {
    labCopyCall.value = false;
    mount();
    await alt(true);
    await over(btn("app.done.v1"));
    expect(chip()).toBeNull();
    click(btn("app.done.v1"), true);
    await flush();
    expect(writeText).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalledTimes(1);
    expect(root.querySelector(".call-scope")).toBeNull();

    labCopyCall.value = true;
    mount({ app: null });
    await over(btn("app.done.v1"));
    expect(chip()).toBeNull();
    expect(root.querySelector(".call-scope")).toBeNull();

    mount({ interactive: false });
    expect(root.querySelector("button.wv-act")).toBeNull();
    expect(chip()).toBeNull();
  });
});

describe("the show-calls toggle on a widget's buttons, off a Mac", () => {
  beforeEach(() => { setPlatform("Linux x86_64"); });

  it("a held Alt shows nothing and Alt with a click runs", async () => {
    mount();
    await over(btn("app.done.v1"));
    await alt(true);
    expect(callHeld.value).toBe(false);
    expect(chip()).toBeNull();
    click(btn("app.done.v1"), true);
    await flush();
    expect(writeText).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("Ctrl+Shift+. shows the hovered button's line; a press and Ctrl+C copy; Escape hides it", async () => {
    mount();
    await over(btn("app.done.v1"));
    await showCalls();
    expect(chipLine()).toBe(DONE_LINE);
    expect(must(chip(), "chip").textContent).not.toContain("task-4471");
    click(btn("app.done.v1"), false);
    await flush();
    expect(writeText).toHaveBeenLastCalledWith(DONE_LINE);
    expect(run).not.toHaveBeenCalled();
    act(() => { btn("app.snooze.v1").focus(); });
    const e = new KeyboardEvent("keydown", { key: "c", code: "KeyC", ctrlKey: true, bubbles: true, cancelable: true });
    act(() => { btn("app.snooze.v1").dispatchEvent(e); });
    await flush();
    expect(e.defaultPrevented).toBe(true);
    expect(writeText).toHaveBeenLastCalledWith("mini call app.snooze.v1");
    // An undeclared action is pressed as usual even while shown.
    click(btn("app.gone.v1"), false);
    await flush();
    expect(run).toHaveBeenCalledTimes(1);
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); await flush();
    expect(callsToggled.value).toBe(false);
    expect(chip()).toBeNull();
    click(btn("app.done.v1"), false);
    await flush();
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe("where the chip opens", () => {
  const rect = (left: number, right: number) => ({ left, right, top: 10, bottom: 30, width: right - left, height: 20, x: left, y: 10 }) as DOMRect;
  it("lines up with the control's right edge, or its left edge when that would run off the window", () => {
    act(() => { render(h(CallChip, { line: "mini call a.b", anchor: rect(window.innerWidth - 60, window.innerWidth - 20), id: "c1", title: "A" }), root); });
    expect(chip()!.style.right).toBe("20px");
    expect(chip()!.style.left).toBe("auto");
    act(() => { render(h(CallChip, { line: "mini call a.b", anchor: rect(30, 120), id: "c2", title: "A" }), root); });
    expect(chip()!.style.left).toBe("30px");
    expect(chip()!.style.right).toBe("auto");
  });
});
