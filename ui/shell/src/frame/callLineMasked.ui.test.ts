// @vitest-environment happy-dom
// Round two hundred and eighty-four: a top-bar control's `mini call` line carries the input its app declared, where a whole
// card number is already a placeholder but one inside other words, or a labelled routing number, is not. The chip and the
// "More actions" menu draw the line with each one masked (`callLineShown`); Copy, the copy key and a press copy the line as
// written, since it is copied to be run. With the lab off nothing shows, as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, winW } from "../state/store";
import { labCopyCall } from "../state/labSignals";
import { storedSettings } from "../state/topbarActions";
import { api } from "../api/client";
import { TopbarActions } from "./TopbarActions";
import { callHeld, callLineShown, callsToggled, topbarCallLine } from "./callView";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, invoke: vi.fn(async () => ({ status: "ok" })), saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), iconUrl: () => "" } };
});

const SCHEMA = { type: "object", properties: { tag: { type: "string" }, note: { type: "string" } }, required: ["tag"] };
const ACTIONS = [{ id: "app.pay.v1", title: "Pay", sideEffect: "external", handler: "worker", input: SCHEMA }];
const TOPBAR = [
  { id: "card", title: "Pay the ferry", icon: "plus", action: "app.pay.v1", input: { tag: "ferry", note: "Pay card 4242 4242 4242 4242 for the ferry" } },
  { id: "wire", title: "Wire payroll", icon: "tag", action: "app.pay.v1", input: { tag: "routing 021000021" } },
];
const CARD_LINE = `mini call app.pay.v1 '{"tag":"ferry","note":"Pay card 4242 4242 4242 4242 for the ferry"}'`;
const CARD_SHOWN = `mini call app.pay.v1 '{"tag":"ferry","note":"Pay card •••• 4242 for the ferry"}'`;
const WIRE_LINE = `mini call app.pay.v1 '{"tag":"routing 021000021"}'`;
const WIRE_SHOWN = `mini call app.pay.v1 '{"tag":"routing •••••• 021"}'`;
const DIGITS = /4242 4242|021000021/;

let root: HTMLElement;
let writeText: ReturnType<typeof vi.fn>;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
/** Wait for something drawn asynchronously, bounded, rather than for a fixed time. */
const until = async (check: () => void) => {
  const end = Date.now() + 3000;
  for (;;) {
    // Let the view draw between looks (act flushes its renders), then look again until the bound.
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    try { check(); return; } catch (e) { if (Date.now() > end) throw e; }
  }
};
const alt = async (down: boolean) => { act(() => { window.dispatchEvent(new KeyboardEvent(down ? "keydown" : "keyup", { key: "Alt", altKey: down, bubbles: true })); }); await flush(); };
const btn = (id: string) => {
  const b = root.querySelector<HTMLButtonElement>(`button[data-tbact="${id}"]`);
  if (!b) throw new Error(`missing button ${id}`);
  return b;
};
const chip = () => document.querySelector<HTMLElement>("[data-testid='call-chip']");
const chipLine = () => chip()?.querySelector(".call-chip-line")?.textContent ?? null;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText, readText: async () => "" } });
  Object.defineProperty(navigator, "platform", { configurable: true, get: () => "MacIntel" });
  winW.value = 1400;
  apps.value = [{ id: "app", enabled: true, scope: { kind: "personal" }, manifest: { name: "App", views: [{ id: "main", title: "App" }], actions: ACTIONS, topbar: { actions: TOPBAR } } } as never];
  layout.value = { mode: 1, items: [{ id: "view", appId: "app", viewId: "main", slot: "pane" }] } as never;
  focusedId.value = "view";
  labCopyCall.value = true;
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

describe("callLineShown", () => {
  it("masks a card number inside other words and a labelled routing number, and leaves the line it was given", () => {
    const line = topbarCallLine({ actions: ACTIONS } as never, TOPBAR[0] as never);
    expect(line).toBe(CARD_LINE);
    expect(callLineShown(CARD_LINE)).toBe(CARD_SHOWN);
    expect(callLineShown(WIRE_LINE)).toBe(WIRE_SHOWN);
    // Placeholders, dates and versions stay as written.
    expect(callLineShown(`mini call app.tag.v1 '{"tag":"<tag>","on":"2026-12-10","v":"1.2.3.4"}'`)).toBe(`mini call app.tag.v1 '{"tag":"<tag>","on":"2026-12-10","v":"1.2.3.4"}'`);
  });
});

describe("the chip", () => {
  it("draws the line masked, describes the button with it, and Copy copies the line as written", async () => {
    act(() => render(h(TopbarActions, {}), root)); await flush();
    act(() => { btn("card").dispatchEvent(new MouseEvent("mouseenter")); });
    await alt(true);
    await until(() => expect(chipLine()).toBe(CARD_SHOWN));
    const described = btn("card").getAttribute("aria-describedby");
    expect(described ? document.getElementById(described)?.textContent : null).toBe(CARD_SHOWN);
    expect(chip()?.textContent ?? "").not.toMatch(DIGITS);
    const copy = chip()?.querySelector<HTMLButtonElement>("button");
    act(() => { copy?.click(); });
    await until(() => expect(writeText).toHaveBeenLastCalledWith(CARD_LINE));
    expect(api.invoke).not.toHaveBeenCalled();
  });

  it("a press with ⌥ copies the routing line as written while the chip shows it masked", async () => {
    act(() => render(h(TopbarActions, {}), root)); await flush();
    act(() => { btn("wire").dispatchEvent(new MouseEvent("mouseenter")); });
    await alt(true);
    await until(() => expect(chipLine()).toBe(WIRE_SHOWN));
    act(() => { btn("wire").dispatchEvent(new MouseEvent("click", { altKey: true, bubbles: true })); });
    await until(() => expect(writeText).toHaveBeenLastCalledWith(WIRE_LINE));
    expect(api.invoke).not.toHaveBeenCalled();
  });
});

describe("the More actions menu", () => {
  beforeEach(() => { winW.value = 700; }); // a narrow window keeps every action under More

  it("writes each line masked under its item, and a click copies it as written", async () => {
    act(() => render(h(TopbarActions, {}), root)); await flush();
    act(() => { btn("more").click(); });
    await alt(true);
    const subs = () => [...document.querySelectorAll('[role="menu"] .call-sub')].map((s) => s.textContent);
    await until(() => expect(subs()).toEqual([CARD_SHOWN, WIRE_SHOWN]));
    expect(document.querySelector('[role="menu"]')?.textContent ?? "").not.toMatch(DIGITS);
    const item = document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')[0];
    act(() => { item?.click(); });
    await until(() => expect(writeText).toHaveBeenLastCalledWith(CARD_LINE));
    expect(api.invoke).not.toHaveBeenCalled();
  });
});
