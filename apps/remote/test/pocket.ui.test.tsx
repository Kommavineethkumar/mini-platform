// @vitest-environment happy-dom
// Pocket Mini on the phone remote (Labs: labsPocket): the button, the fan on its arc, keys, back, docking, the search
// sheet, and that every press goes through the bar's own launcher.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { RemoteCommand, RemoteSnapshot } from "../src/protocol";
import type { RemoteSource, SourceListener } from "../src/client";
import { POCKET_PREFS_KEY } from "../src/pocket";
import { RemoteApp } from "../src/ui/App";
// The phone view is loaded on demand in the app; loading it here first keeps that wait short and steady.
import "../src/ui/Mobile";
import type { PrefStore } from "../src/ui/state";
import { REMOTE, snapshot as fixtureSnapshot } from "./fixtures";

const host = document.createElement("div");
document.body.append(host);
const flush = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const click = async (el: Element) => { await act(async () => { (el as HTMLElement).click(); }); await flush(); };
const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await flush(); };
const $ = <T extends Element = HTMLElement>(sel: string) => host.querySelector<T & Element>(sel) as unknown as T | null;
/** The element, or a failed test that says which one was missing. */
function must<T>(v: T | null | undefined, what = "element"): T {
  if (v === null || v === undefined) throw new Error(`no ${what}`);
  return v;
}
const stops = () => [...host.querySelectorAll<HTMLButtonElement>(".pocket-stop")];
const kk = () => must($<HTMLButtonElement>(".pocket-k"), "Pocket button");
const stop = (i: number) => must(stops()[i], `stop ${i}`);

function snap(on: boolean, shell: Partial<RemoteSnapshot["shell"]> = {}): RemoteSnapshot {
  const base = fixtureSnapshot({}, shell);
  const remote = { ...REMOTE, settingsValues: { ...REMOTE.settingsValues, labsPocket: on } };
  return { ...base, contextBoundActions: true, apps: base.apps.map((a) => (a.id === REMOTE.id ? remote : a)) } as RemoteSnapshot;
}

let listener: SourceListener | null = null;
let sent: RemoteCommand[] = [];
const source: RemoteSource = {
  via: "relay",
  start(l) { listener = l; l.state("live"); return () => { listener = null; }; },
  send: vi.fn(async (cmd: RemoteCommand) => { sent.push(cmd); return { ok: true, status: "ok" as const }; }),
  refresh: async () => {},
};
const store: PrefStore = { load: async () => ({}), savePref: async () => {}, savePins: async () => {} };

async function mountWith(s: RemoteSnapshot) {
  await act(async () => { render(<RemoteApp source={source} store={store} />, host); });
  await act(async () => { listener?.snapshot(s); });
  // The phone view is loaded on demand: wait until it is on screen.
  for (let i = 0; i < 100 && !host.querySelector(".m-strip"); i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  expect(host.querySelector(".m-strip")).not.toBeNull();
}
const push = async (s: RemoteSnapshot) => { await act(async () => { listener?.snapshot(s); }); await flush(); };

beforeEach(() => { sent = []; try { localStorage.clear(); } catch { /* ignore */ } });
afterEach(async () => { await act(async () => { render(null, host); }); vi.clearAllMocks(); });

describe("Pocket Mini on the phone remote", () => {
  it("is not there while the switch is off", async () => {
    await mountWith(snap(false));
    expect($(".remote")?.getAttribute("data-layout")).toBe("mobile");
    expect($(".pocket-k")).toBeNull();
  });

  it("fans out the bar's likeliest commands for the followed app, search last, with names and keys round the arc", async () => {
    await mountWith(snap(true));
    const b = kk();
    expect(b.getAttribute("aria-label")).toBe("Commands for Notes");
    expect(b.getAttribute("aria-expanded")).toBe("false");
    await click(b);
    expect(b.getAttribute("aria-expanded")).toBe("true");
    // A fieldset: a group, named for the app.
    expect($(".pocket-arc")?.tagName).toBe("FIELDSET");
    expect($(".pocket-arc")?.getAttribute("aria-label")).toBe("Commands for Notes");
    expect(stops().map((s) => s.querySelector(".pocket-label")?.textContent)).toEqual(["New note", "Sync notes", "Empty trash", "Search Notes"]);
    // Each stop is a button with a name and a description; the keyboard lands on the first.
    expect(stops().every((s) => s.tagName === "BUTTON" && s.getAttribute("aria-describedby"))).toBe(true);
    expect(document.getElementById(must(stop(2).getAttribute("aria-describedby")))?.textContent).toBe("Asks once before it runs");
    expect(document.activeElement).toBe(stops()[0]);
    // A right thumb: the arc climbs up and to the right, so Up moves on and Down wraps back.
    await key(stop(0), "ArrowUp");
    expect(document.activeElement).toBe(stops()[1]);
    await key(stop(1), "End");
    expect(document.activeElement).toBe(stops()[3]);
    await key(stop(3), "ArrowUp");
    expect(document.activeElement).toBe(stops()[0]);
    expect(stops().filter((s) => s.tabIndex === 0)).toHaveLength(1);
    // Escape closes and gives the keyboard back to the button.
    await key(stop(0), "Escape");
    expect($(".pocket-arc")).toBeNull();
    expect(document.activeElement).toBe(kk());
  });

  it("runs a stop through the bar's own launcher, and a risky one asks first", async () => {
    await mountWith(snap(true));
    await click(kk());
    await click(stop(1));
    expect($(".pocket-arc")).toBeNull();
    expect(sent.filter((c) => c.op === "invoke_action")).toEqual([expect.objectContaining({ op: "invoke_action", action: "notes.sync.v1", input: {} })]);
    // Empty trash is destructive: the bar's sheet asks before anything is sent.
    await click(kk());
    await click(stop(2));
    expect(sent.filter((c) => c.op === "invoke_action")).toHaveLength(1);
    expect(document.querySelector('[role="dialog"][aria-label="Empty trash"]')).not.toBeNull();
  });

  it("follows the pane: another app changes the fan, and an open fan closes rather than change under the thumb", async () => {
    await mountWith(snap(true));
    await click(kk());
    await push(snap(true, { activeAppId: "dev.mini.terminal" }));
    expect($(".pocket-arc")).toBeNull();
    expect($(".pocket .sr-only[aria-live]")?.textContent).toContain("Now on Terminal");
    expect(kk().getAttribute("aria-label")).toBe("Commands for Terminal");
    await click(kk());
    expect(stops().map((s) => s.querySelector(".pocket-label")?.textContent)).toEqual(["New tab", "Clear", "Search Terminal"]);
  });

  it("back closes the fan first, and closing it another way takes its history entry off", async () => {
    await mountWith(snap(true));
    const back = vi.spyOn(history, "back");
    const pushState = vi.spyOn(history, "pushState");
    await click(kk());
    expect(pushState).toHaveBeenCalledTimes(1);
    await act(async () => { globalThis.dispatchEvent(new PopStateEvent("popstate", { state: null })); });
    await flush();
    expect($(".pocket-arc")).toBeNull();
    expect($(".pocket .sr-only[aria-live]")?.textContent).toBe("Back closed the fan.");
    expect(back).not.toHaveBeenCalled();
    // Opened again and closed with the button: the entry it pushed is taken back off.
    await click(kk());
    await click(kk());
    expect(back).toHaveBeenCalledTimes(1);
    back.mockRestore(); pushState.mockRestore();
  });

  it("the last stop opens a search sheet of every bar command, keyboard in its field", async () => {
    await mountWith(snap(true));
    await click(kk());
    await click(stop(3));
    expect($(".pocket-arc")).toBeNull();
    const dialog = must(document.querySelector('[role="dialog"][aria-label="Search Notes"]'), "search sheet");
    const field = must(dialog.querySelector<HTMLInputElement>("input[type=search]"), "search field");
    expect(document.activeElement).toBe(field);
    expect([...dialog.querySelectorAll(".pocket-row-t")].map((x) => x.textContent)).toEqual(["New note", "Sync notes", "Empty trash", "Create a note…, needs details", "Search notes…, needs details"]);
    await act(async () => { field.value = "sync"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
    expect([...dialog.querySelectorAll(".pocket-row-t")].map((x) => x.textContent)).toEqual(["Sync notes"]);
    await key(field, "Enter");
    expect(document.querySelector('[aria-label="Search Notes"]')).toBeNull();
    expect(sent.filter((c) => c.op === "invoke_action").map((c) => (c as { action: string }).action)).toEqual(["notes.sync.v1"]);
    // An input action from the sheet opens the bar's form, and nothing is sent yet.
    await click(kk());
    await click(stop(3));
    const rows = [...document.querySelectorAll<HTMLButtonElement>(".pocket-row")];
    await click(must(rows.find((r) => r.textContent?.includes("Create a note")), "Create a note row"));
    expect(document.querySelector('[role="dialog"][aria-label="Create a note"]')).not.toBeNull();
    expect(sent.filter((c) => c.op === "invoke_action")).toHaveLength(1);
  });

  it("Escape closes the search sheet", async () => {
    await mountWith(snap(true));
    await click(kk());
    await click(stop(3));
    await key(must(document.querySelector('[aria-label="Search Notes"] input'), "search field"), "Escape");
    expect(document.querySelector('[aria-label="Search Notes"]')).toBeNull();
    expect(document.activeElement).toBe(kk());
  });

  it("mirrors for a left hand and docks into the bar, and remembers both on this device", async () => {
    await mountWith(snap(true));
    expect($(".pocket")?.classList.contains("floating")).toBe(true);
    await click(kk());
    const rightFirst = stop(0).style.getPropertyValue("--dx");
    expect(rightFirst.startsWith("-")).toBe(true);
    const opt = (t: string) => must([...host.querySelectorAll<HTMLButtonElement>(".pocket-opts button")].find((b) => b.textContent?.includes(t)), t);
    const left = opt("Left hand");
    expect(left.getAttribute("aria-pressed")).toBe("false");
    await click(left);
    expect($(".pocket")?.classList.contains("hand-left")).toBe(true);
    expect(stop(0).style.getPropertyValue("--dx")).toBe(rightFirst.slice(1));
    // Left thumb: Left moves on round the arc.
    stop(0).focus();
    await key(stop(0), "ArrowLeft");
    expect(document.activeElement).toBe(stops()[1]);
    const dock = opt("Dock to bar");
    await click(dock);
    expect($(".m-strip")?.classList.contains("pocket-docked")).toBe(true);
    expect($(".m-strip .pocket")?.classList.contains("docked")).toBe(true);
    expect(JSON.parse(must(localStorage.getItem(POCKET_PREFS_KEY), "saved choices"))).toEqual({ hand: "left", docked: true });
  });

  it("starts from this device's saved choices", async () => {
    localStorage.setItem(POCKET_PREFS_KEY, JSON.stringify({ hand: "left", docked: true }));
    await mountWith(snap(true));
    expect($(".m-strip")?.className).toContain("pocket-docked hand-left");
    expect($(".pocket")?.className).toContain("hand-left");
  });
});
