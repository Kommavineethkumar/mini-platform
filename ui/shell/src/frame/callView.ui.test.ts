// @vitest-environment happy-dom
// "Copy as call" on controls outside the palette (labs.copycall, callView.tsx): with the lab on and ⌥ held, a top-bar action
// button shows its `mini call` line in a chip with Copy, the "More actions" menu writes the line under each item, ⌥C copies the
// focused control's line, and ⌥ with a click copies instead of running. A control with no real action shows nothing.
// Holding Option counts on a Mac only; everywhere, the show-calls chord (Ctrl+Shift+. off a Mac) turns on a toggle shared with
// the palette until the chord again or Escape, and on Windows and Linux a lone Alt is never listened for.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, winW } from "../state/store";
import { labCopyCall } from "../state/labSignals";
import { storedSettings } from "../state/topbarActions";
import { topbarSettingKey } from "@mini/types/topbar";
import { api } from "../api/client";
import { TopbarActions } from "./TopbarActions";
import { callHeld, callsToggled, isControlCopyKey, topbarCallLine } from "./callView";
import { controlCallLine } from "./palette/call";
import { schemaToFields } from "../state/schema";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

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
// The strip shows two actions in a wide window; this puts the one with no real action second, in the strip, for its checks.
const goneInStrip = async () => { act(() => { storedSettings.value = { [topbarSettingKey("app")]: { order: ["new", "gone", "tag"] } }; }); await flush(); };
const chip = () => document.querySelector<HTMLElement>("[data-testid='call-chip']");
const chipLine = () => chip()?.querySelector(".call-chip-line")?.textContent ?? null;
/** Make the page report a platform (call view reads it through the kit's platformKind on each key). */
const setPlatform = (platform: string) => { Object.defineProperty(navigator, "platform", { configurable: true, get: () => platform }); };
const showCalls = async (mac = false) => { act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: ">", code: "Period", shiftKey: true, metaKey: mac, ctrlKey: !mac, bubbles: true, cancelable: true })); }); await flush(); };
const key = (el: Element, init: KeyboardEventInit) => { const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }); act(() => { el.dispatchEvent(e); }); return e; };
const hint = () => document.querySelector("[data-testid='call-chip-hint']");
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
  setPlatform("MacIntel"); // the held-Option tests; the off-a-Mac ones set their own
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(async () => {
  await alt(false);
  act(() => render(null, root)); root.remove();
  labCopyCall.value = false;
  apps.value = []; layout.value = { mode: 1, items: [] } as never; focusedId.value = null; storedSettings.value = {};
  callsToggled.value = false; callHeld.value = false;
  delete (navigator as unknown as Record<string, unknown>).platform;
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
    await goneInStrip();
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
    await goneInStrip();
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

describe("top-bar strip while an action runs", () => {
  it("keeps the running button focused and in the tab stop, says it is busy, and refuses a second press", async () => {
    let finish!: () => void;
    vi.mocked(api.invoke).mockImplementationOnce(() => new Promise((r) => { finish = () => r({ status: "ok" } as never); }));
    act(() => render(h(TopbarActions, {}), root)); await flush();
    btn("new").focus();
    act(() => { btn("new").click(); }); await flush();
    expect(btn("new").disabled).toBe(false);
    expect(btn("new").getAttribute("aria-disabled")).toBe("true");
    expect(btn("new").getAttribute("aria-busy")).toBe("true");
    expect(btn("new").tabIndex).toBe(0);
    expect(document.activeElement).toBe(btn("new"));
    act(() => { btn("new").click(); }); await flush();
    expect(api.invoke).toHaveBeenCalledTimes(1);
    await act(async () => { finish(); });
    await flush();
    expect(btn("new").hasAttribute("aria-disabled")).toBe(false);
    expect(btn("new").hasAttribute("aria-busy")).toBe(false);
  });

  it("names More plainly and describes the count beside it in words", async () => {
    winW.value = 700; // a narrow window keeps every action under More
    act(() => render(h(TopbarActions, {}), root)); await flush();
    const more = btn("more");
    expect(more.getAttribute("aria-label")).toBe("More actions");
    // The count sits beside More (not inside it), hidden from assistive tech, which hears the description instead.
    const badge = must(more.parentElement?.querySelector(".quiet-n"), "the count beside More");
    expect(badge.getAttribute("aria-hidden")).toBe("true");
    const note = must(document.getElementById(must(more.getAttribute("aria-describedby"), "aria-describedby")), "the description");
    expect(note.textContent).toBe(`${badge.textContent!.replace(/ more$/, "")} actions in this menu`);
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

describe("off a Mac: no lone Alt, the show-calls chord instead", () => {
  beforeEach(() => { labCopyCall.value = true; });

  for (const platform of ["Win32", "Linux x86_64"]) {
    it(`${platform}: a held Alt shows nothing and Alt with a click runs the action`, async () => {
      setPlatform(platform);
      act(() => render(h(TopbarActions, {}), root)); await flush();
      await enter("tag");
      await alt(true);
      expect(callHeld.value).toBe(false);
      expect(chip()).toBeNull();
      act(() => { btn("new").dispatchEvent(new MouseEvent("click", { altKey: true, bubbles: true })); }); await flush();
      expect(api.invoke).toHaveBeenCalledWith({ action: "app.new.v1", input: {} });
      expect(writeText).not.toHaveBeenCalled();
      // Alt+C can pick a native menu by its letter there, so it copies nothing.
      act(() => { btn("new").focus(); }); await flush();
      expect(copyKey(btn("new")).defaultPrevented).toBe(false);
    });
  }

  it("Ctrl+Shift+. shows the chip under the hovered button until pressed again, and says how to stop", async () => {
    setPlatform("Win32");
    act(() => render(h(TopbarActions, {}), root)); await flush();
    await enter("tag");
    expect(chip()).toBeNull();
    await showCalls();
    expect(callsToggled.value).toBe(true);
    expect(chipLine()).toBe(`mini call app.tag.v1 '{"tag":"red","note":"<note>"}'`);
    expect(hint()?.textContent).toBe("A press copies this line. Esc stops showing calls.");
    // The pointer can travel to the chip's Copy.
    await leave("tag");
    expect(chipLine()).toContain("app.tag.v1");
    await showCalls();
    expect(callsToggled.value).toBe(false);
    expect(chip()).toBeNull();
  });

  it("while shown, a press copies instead of running, and Ctrl+C copies the focused button's line", async () => {
    setPlatform("Linux x86_64");
    act(() => render(h(TopbarActions, {}), root)); await flush();
    await showCalls();
    act(() => { btn("tag").click(); }); await flush();
    expect(writeText).toHaveBeenLastCalledWith(`mini call app.tag.v1 '{"tag":"red","note":"<note>"}'`);
    expect(api.invoke).not.toHaveBeenCalled();
    act(() => { btn("new").focus(); }); await flush();
    expect(chipLine()).toBe("mini call app.new.v1");
    expect(key(btn("new"), { key: "c", code: "KeyC", ctrlKey: true }).defaultPrevented).toBe(true);
    expect(writeText).toHaveBeenLastCalledWith("mini call app.new.v1");
    // A button with no line is pressed as usual, and Ctrl+C there is left alone.
    writeText.mockClear();
    await goneInStrip();
    act(() => { btn("gone").focus(); }); await flush();
    expect(key(btn("gone"), { key: "c", code: "KeyC", ctrlKey: true }).defaultPrevented).toBe(false);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("Escape turns it off, and a plain Ctrl+C is left alone once it is off", async () => {
    setPlatform("Linux x86_64");
    act(() => render(h(TopbarActions, {}), root)); await flush();
    act(() => { btn("new").focus(); }); await flush();
    await showCalls();
    expect(chipLine()).toBe("mini call app.new.v1");
    key(btn("new"), { key: "Escape" }); await flush();
    expect(callsToggled.value).toBe(false);
    expect(chip()).toBeNull();
    expect(key(btn("new"), { key: "c", code: "KeyC", ctrlKey: true }).defaultPrevented).toBe(false);
    act(() => { btn("new").click(); }); await flush();
    expect(api.invoke).toHaveBeenCalledWith({ action: "app.new.v1", input: {} });
    expect(writeText).not.toHaveBeenCalled();
  });

  it("the More actions menu writes the lines while shown, and a click copies", async () => {
    setPlatform("Win32");
    winW.value = 700;
    act(() => render(h(TopbarActions, {}), root)); await flush();
    await showCalls();
    act(() => { btn("more").click(); }); await flush();
    const subs = [...document.querySelectorAll('[role="menu"] .call-sub')].map((x) => x.textContent);
    expect(subs).toEqual(["mini call app.new.v1", `mini call app.tag.v1 '{"tag":"red","note":"<note>"}'`]);
    act(() => { must(document.querySelector<HTMLButtonElement>('[role="menu"] [role="menuitem"]'), "menu item").click(); }); await flush();
    expect(writeText).toHaveBeenLastCalledWith("mini call app.new.v1");
    expect(api.invoke).not.toHaveBeenCalled();
  });

  it("does nothing with the lab off, and the lab going off turns the toggle off", async () => {
    setPlatform("Linux x86_64");
    act(() => render(h(TopbarActions, {}), root)); await flush();
    await showCalls();
    expect(callsToggled.value).toBe(true);
    act(() => { labCopyCall.value = false; }); await flush();
    expect(callsToggled.value).toBe(false);
    await showCalls();
    expect(callsToggled.value).toBe(false);
    await enter("new");
    expect(chip()).toBeNull();
  });
});

describe("on a Mac the toggle and Option work together", () => {
  beforeEach(() => { labCopyCall.value = true; });

  it("⇧⌘. keeps the chip after Option is let go, without the hint while Option is held", async () => {
    act(() => render(h(TopbarActions, {}), root)); await flush();
    await enter("new");
    await alt(true);
    expect(chipLine()).toBe("mini call app.new.v1");
    expect(hint()).toBeNull();
    await showCalls(true);
    await alt(false);
    expect(chipLine()).toBe("mini call app.new.v1");
    expect(hint()).not.toBeNull();
  });

  it("the copy key: ⌥C always, ⌘C only while shown and nothing is selected", () => {
    const c = (o: KeyboardEventInit) => new KeyboardEvent("keydown", { key: "c", code: "KeyC", ...o });
    expect(isControlCopyKey(c({ altKey: true, key: "ç" }))).toBe(true);
    expect(isControlCopyKey(c({ metaKey: true }))).toBe(false);
    callsToggled.value = true;
    expect(isControlCopyKey(c({ metaKey: true }))).toBe(true);
    labCopyCall.value = false;
    expect(isControlCopyKey(c({ altKey: true, key: "ç" }))).toBe(false);
  });
});
