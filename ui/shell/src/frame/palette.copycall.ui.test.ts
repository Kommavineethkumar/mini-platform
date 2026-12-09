// @vitest-environment happy-dom
// "Copy as call" (Labs: labs.copycall, frontier.html#copy-as-call, BUILD.md row 20): with the lab on, holding ⌥ (Alt)
// shows each action row's `mini call` line with Copy; ⌥C copies the selected row's line. Values are placeholders from
// the action's input schema, never what was typed. With the lab off, holding ⌥ changes nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, layout, paletteOpen } from "../state/store";
import { emptyLayout } from "../state/layout";
import { labBar, labCopyCall } from "../state/labs";
import { Palette } from "./Palette";
import { callLine, placeholderInput, shellWord } from "./palette/call";
import { schemaToFields } from "../state/schema";

const NOTES = "dev.mini.notes";
const SCHEMA = { type: "object", properties: { title: { type: "string" }, pinned: { type: "boolean" }, size: { type: "integer" } }, required: ["title", "size"] };
const HOST_ACTIONS = [
  { id: "notes.create.v2", title: "Create note", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: SCHEMA },
  { id: "notes.list.v1", title: "List notes", sideEffect: "none", handler: "worker", appId: NOTES, appName: "Notes" },
];

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "", invoke: vi.fn(async () => ({ status: "ok" })) } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

let root: HTMLElement;
let writeText: ReturnType<typeof vi.fn>;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const input = () => root.querySelector<HTMLInputElement>(".pal-head input")!;
const lines = () => [...root.querySelectorAll(".pal-call")].map((s) => s.textContent);
const alt = async (down: boolean) => { act(() => { window.dispatchEvent(new KeyboardEvent(down ? "keydown" : "keyup", { key: "Alt", altKey: down, bubbles: true })); }); await flush(); };
const type = async (text: string) => { act(() => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText, readText: async () => "" } });
  apps.value = [{ id: NOTES, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: "Notes", views: [{ id: "main", title: "Notes" }], actions: [] } }] as never;
  layout.value = emptyLayout();
  labBar.value = false;
  labCopyCall.value = false;
  paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  labCopyCall.value = false;
  paletteOpen.value = false;
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("copy as call: switch off", () => {
  it("holding ⌥ shows nothing and ⌥C copies nothing", async () => {
    act(() => render(h(Palette, {}), root)); await flush();
    const before = root.querySelector(".pal-list")!.innerHTML;
    await alt(true);
    expect(lines()).toEqual([]);
    expect(root.querySelector(".pal-call-copy")).toBeNull();
    expect(root.querySelector(".pal-list")!.innerHTML).toBe(before);
    expect(root.querySelector(".pal-foot")!.textContent).not.toContain("calls");
    act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "ç", code: "KeyC", altKey: true, bubbles: true })); });
    await flush();
    expect(writeText).not.toHaveBeenCalled();
  });
});

describe("copy as call: switch on", () => {
  beforeEach(() => { labCopyCall.value = true; });

  it("⌥ shows each action row's line in its description; releasing it hides them", async () => {
    act(() => render(h(Palette, {}), root)); await flush();
    expect(lines()).toEqual([]);
    expect(root.querySelector(".pal-foot")!.textContent).toContain("show calls");
    await alt(true);
    expect(lines()).toEqual([`mini call notes.create.v2 '{"title":"<title>","size":<size>}'`, "mini call notes.list.v1"]);
    const row = root.querySelector<HTMLElement>(".pal-item.with-call")!;
    const desc = row.getAttribute("aria-describedby")!;
    expect(document.getElementById(desc)?.textContent).toBe(lines()[0]);
    expect(root.querySelector(".pal-foot")!.textContent).toContain("copy call");
    await alt(false);
    expect(lines()).toEqual([]);
    expect(root.querySelector(".pal-call-copy")).toBeNull();
    expect(root.querySelector(".pal-item[aria-describedby]")).toBeNull();
  });

  it("Copy copies the line, and ⌥C copies the selected row's; typed values never go in", async () => {
    act(() => render(h(Palette, {}), root)); await flush();
    // Something typed in the selected action's form is not part of the line.
    const field = root.querySelector<HTMLInputElement>("#pf_title")!;
    act(() => { field.value = "My secret plans"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await alt(true);
    const copies = [...root.querySelectorAll<HTMLButtonElement>(".pal-call-copy")];
    expect(copies).toHaveLength(2);
    act(() => { copies[1]!.click(); }); await flush();
    expect(writeText).toHaveBeenLastCalledWith("mini call notes.list.v1");
    act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true })); }); await flush();
    act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "ç", code: "KeyC", altKey: true, bubbles: true })); }); await flush();
    expect(writeText).toHaveBeenLastCalledWith(`mini call notes.create.v2 '{"title":"<title>","size":<size>}'`);
    expect(writeText.mock.calls.flat().join(" ")).not.toContain("secret");
  });

  it("losing window focus drops the held ⌥", async () => {
    act(() => render(h(Palette, {}), root)); await flush();
    await alt(true);
    expect(lines().length).toBe(2);
    act(() => { window.dispatchEvent(new Event("blur")); }); await flush();
    expect(lines()).toEqual([]);
  });

  it("shows no line on rows that are not actions", async () => {
    act(() => render(h(Palette, {}), root)); await flush();
    await type("settings");
    await alt(true);
    expect(root.querySelectorAll(".pal-item").length).toBeGreaterThan(0);
    expect(lines()).toEqual([]);
  });
});

describe("callLine", () => {
  it("uses the CLI's syntax with placeholders by type", () => {
    expect(callLine({ id: "water.log.v1" }, schemaToFields({ type: "object", properties: { ml: { type: "number" } }, required: ["ml"] }))).toBe(`mini call water.log.v1 '{"ml":<ml>}'`);
    expect(callLine({ id: "a.b.v1" }, [])).toBe("mini call a.b.v1");
    expect(placeholderInput(schemaToFields({ type: "object", properties: { mode: { type: "string", enum: ["fast", "slow"] }, note: { type: "string" } } }))).toBe(`{"mode":"<fast|slow>","note":"<note>"}`);
  });
  it("quotes for the shell only when needed", () => {
    expect(shellWord("notes.create.v1")).toBe("notes.create.v1");
    expect(shellWord(`{"a":"it's"}`)).toBe(`'{"a":"it'\\''s"}'`);
  });
});
