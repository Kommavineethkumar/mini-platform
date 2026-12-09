// @vitest-environment happy-dom
// "Copy as call" on controls outside the palette (labs.copycall, callView.tsx): with the lab on and ⌥ held, a top-bar action
// button shows its `mini call` line in a chip with Copy, the "More actions" menu writes the line under each item, ⌥C copies the
// focused control's line, and ⌥ with a click copies instead of running. A control with no real action shows nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, winW } from "../state/store";
import { labCopyCall } from "../state/labSignals";
import { storedSettings } from "../state/topbarActions";
import { api } from "../api/client";
import { TopbarActions } from "./TopbarActions";
import { callHeld, topbarCallLine } from "./callView";
import { controlCallLine } from "./palette/call";
import { schemaToFields } from "../state/schema";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, invoke: vi.fn(async () => ({ status: "ok" })), saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), iconUrl: () => "" } };
});

const TAG_SCHEMA = { type: "object", properties: { tag: { type: "string" }, note: { type: "string" }, count: { type: "integer" }, pinned: { type: "boolean" } }, required: ["tag", "note"] };
const ACTIONS = [
  { id: "app.new.v1", title: "New", sideEffect: "local", handler: "worker" },
  { id: "app.tag.v1", title: "Tag", sideEffect: "local", handler: "worker", input: TAG_SCHEMA },
];
const TOPBAR = [
  { id: "new", title: "New", icon: "plus", action: "app.new.v1" },
  { id: "tag", title: "Tag it red", icon: "tag", action: "app.tag.v1", input: { tag: "red" } },
  { id: "gone", title: "Gone", icon: "x", action: "app.missing.v1" },
];

let root: HTMLElement;
let writeText: ReturnType<typeof vi.fn>;
const flush = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const alt = async (down: boolean) => { act(() => { window.dispatchEvent(new KeyboardEvent(down ? "keydown" : "keyup", { key: "Alt", altKey: down, bubbles: true })); }); await flush(); };
const btn = (id: string) => root.querySelector<HTMLButtonElement>(`button[data-tbact="${id}"]`)!;
const enter = async (id: string) => { act(() => { btn(id).dispatchEvent(new MouseEvent("mouseenter")); }); await flush(); };
const leave = async (id: string) => { act(() => { btn(id).dispatchEvent(new MouseEvent("mouseleave")); }); await flush(); };
const chip = () => document.querySelector<HTMLElement>("[data-testid='call-chip']");
const chipLine = () => chip()?.querySelector(".call-chip-line")?.textContent ?? null;
const copyKey = (el: Element) => { const e = new KeyboardEvent("keydown", { key: "ç", code: "KeyC", altKey: true, bubbles: true, cancelable: true }); act(() => { el.dispatchEvent(e); }); return e; };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText, readText: async () => "" } });
  winW.value = 1400;
  apps.value = [{ id: "app", enabled: true, scope: { kind: "personal" }, manifest: { name: "App", views: [{ id: "main", title: "App" }], actions: ACTIONS, topbar: { actions: TOPBAR } } } as never];
  layout.value = { mode: 1, items: [{ id: "view", appId: "app", viewId: "main", slot: "pane" }] } as never;
  focusedId.value = "view";
  labCopyCall.value = false;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(async () => {
  await alt(false);
  act(() => render(null, root)); root.remove();
  labCopyCall.value = false;
  apps.value = []; layout.value = { mode: 1, items: [] } as never; focusedId.value = null; storedSettings.value = {};
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("the line a control runs", () => {
  it("is what the control sends, with placeholders only for required fields it leaves out", () => {
    const fields = schemaToFields(TAG_SCHEMA);
    expect(controlCallLine("app.tag.v1", fields, { tag: "red" })).toBe(`mini call app.tag.v1 '{"tag":"red","note":"<note>"}'`);
    expect(controlCallLine("app.tag.v1", fields, { tag: "red", note: "it's" })).toBe(`mini call app.tag.v1 '{"tag":"red","note":"it'\\''s"}'`);
    expect(controlCallLine("app.new.v1", [], undefined)).toBe("mini call app.new.v1");
    // Optional fields the control does not send stay out (the palette's form shows them; a button does not send them).
    expect(controlCallLine("app.tag.v1", fields.filter((f) => !f.required), {})).toBe("mini call app.tag.v1");
  });

  it("is null for a top-bar action whose action the app does not declare", () => {
    expect(topbarCallLine({ actions: ACTIONS } as never, TOPBAR[2] as never)).toBeNull();
    expect(topbarCallLine(undefined, TOPBAR[0] as never)).toBeNull();
    expect(topbarCallLine({ actions: ACTIONS } as never, TOPBAR[0] as never)).toBe("mini call app.new.v1");
  });
});

describe("top-bar strip, lab off", () => {
  it("holding ⌥ over a button shows nothing, and ⌥ with a click still runs it", async () => {
    act(() => render(h(TopbarActions, {}), root)); await flush();
    await enter("new");
    await alt(true);
    expect(callHeld.value).toBe(false);
    expect(chip()).toBeNull();
    act(() => { btn("new").dispatchEvent(new MouseEvent("click", { altKey: true, bubbles: true })); }); await flush();
    expect(api.invoke).toHaveBeenCalledWith({ action: "app.new.v1", input: {} });
    expect(writeText).not.toHaveBeenCalled();
    btn("new").focus();
    expect(copyKey(btn("new")).defaultPrevented).toBe(false);
    expect(writeText).not.toHaveBeenCalled();
  });
});

describe("top-bar strip, lab on", () => {
  beforeEach(() => { labCopyCall.value = true; });

  it("⌥ over a button shows its line in a chip with Copy; releasing ⌥ hides it", async () => {
    act(() => render(h(TopbarActions, {}), root)); await flush();
    await enter("tag");
    expect(chip()).toBeNull();
    await alt(true);
    expect(chipLine()).toBe(`mini call app.tag.v1 '{"tag":"red","note":"<note>"}'`);
    expect(document.getElementById(btn("tag").getAttribute("aria-describedby")!)?.textContent).toBe(chipLine());
    // The pointer can travel to the chip: the line stays while ⌥ is down.
    await leave("tag");
    expect(chipLine()).toContain("app.tag.v1");
    act(() => { chip()!.querySelector<HTMLButtonElement>("button")!.click(); }); await flush();
    expect(writeText).toHaveBeenLastCalledWith(`mini call app.tag.v1 '{"tag":"red","note":"<note>"}'`);
    expect(api.invoke).not.toHaveBeenCalled();
    await alt(false);
    expect(chip()).toBeNull();
    expect(btn("tag").hasAttribute("aria-describedby")).toBe(false);
  });

  it("a button with no real action, and More, show nothing", async () => {
    act(() => render(h(TopbarActions, {}), root)); await flush();
    await alt(true);
    await enter("gone");
    expect(chip()).toBeNull();
    await enter("more");
    expect(chip()).toBeNull();
    await enter("new");
    expect(chipLine()).toBe("mini call app.new.v1");
  });

  it("⌥C copies the focused button's line, and ⌥ with a click copies instead of running", async () => {
    act(() => render(h(TopbarActions, {}), root)); await flush();
    act(() => { btn("new").focus(); }); await flush();
    await alt(true);
    expect(chipLine()).toBe("mini call app.new.v1");
    expect(copyKey(btn("new")).defaultPrevented).toBe(true);
    expect(writeText).toHaveBeenLastCalledWith("mini call app.new.v1");
    act(() => { btn("tag").dispatchEvent(new MouseEvent("click", { altKey: true, bubbles: true })); }); await flush();
    expect(writeText).toHaveBeenLastCalledWith(`mini call app.tag.v1 '{"tag":"red","note":"<note>"}'`);
    expect(api.invoke).not.toHaveBeenCalled();
    // A button with no line runs as usual and ⌥C there copies nothing.
    writeText.mockClear();
    act(() => { btn("gone").focus(); }); await flush();
    expect(copyKey(btn("gone")).defaultPrevented).toBe(false);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("a plain click still runs the action", async () => {
    act(() => render(h(TopbarActions, {}), root)); await flush();
    act(() => { btn("new").click(); }); await flush();
    expect(api.invoke).toHaveBeenCalledWith({ action: "app.new.v1", input: {} });
    expect(writeText).not.toHaveBeenCalled();
  });
});

describe("More actions menu, lab on", () => {
  beforeEach(() => { labCopyCall.value = true; winW.value = 700; }); // a narrow window keeps every action under More

  const items = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')];
  const subs = () => [...document.querySelectorAll('[role="menu"] .call-sub')].map((s) => s.textContent);
  const open = async () => { act(() => { btn("more").click(); }); await flush(); };

  it("writes each real action's line under its item while ⌥ is held, and none under Customize or a missing action", async () => {
    act(() => render(h(TopbarActions, {}), root)); await flush();
    await open();
    expect(subs()).toEqual([]);
    await alt(true);
    expect(subs()).toEqual(["mini call app.new.v1", `mini call app.tag.v1 '{"tag":"red","note":"<note>"}'`]);
    expect(items()[2]!.querySelector(".call-sub")).toBeNull();
    await alt(false);
    expect(subs()).toEqual([]);
  });

  it("⌥C copies the focused item's line; ⌥ with a click copies instead of running", async () => {
    act(() => render(h(TopbarActions, {}), root)); await flush();
    await open();
    await alt(true);
    act(() => { items()[1]!.focus(); });
    expect(copyKey(items()[1]!).defaultPrevented).toBe(true);
    expect(writeText).toHaveBeenLastCalledWith(`mini call app.tag.v1 '{"tag":"red","note":"<note>"}'`);
    act(() => { items()[0]!.click(); }); await flush();
    expect(writeText).toHaveBeenLastCalledWith("mini call app.new.v1");
    expect(api.invoke).not.toHaveBeenCalled();
  });

  it("without ⌥ an item runs its action", async () => {
    act(() => render(h(TopbarActions, {}), root)); await flush();
    await open();
    act(() => { items()[0]!.click(); }); await flush();
    expect(api.invoke).toHaveBeenCalledWith({ action: "app.new.v1", input: {} });
    expect(writeText).not.toHaveBeenCalled();
  });
});
