// @vitest-environment happy-dom
// Copy as call the other way round (labs.copycall, frontier.html#copy-as-call): a `mini call` line pasted into ⌘K becomes one
// row that opens its action's form with the line's values, and runs only from the confirm step's own press, even for an
// action that never asks. A line Mini cannot use says why and runs nothing. With the lab off, the line is only a search.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, layout, paletteOpen } from "../state/store";
import { emptyLayout } from "../state/layout";
import { labBar, labCopyCall } from "../state/labs";
import { api } from "../api/client";
import { Palette } from "./Palette";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const NOTES = "dev.mini.notes";
const SCHEMA = { type: "object", properties: { title: { type: "string" }, size: { type: "integer" } }, required: ["title"] };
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
const invoke = () => api.invoke as unknown as ReturnType<typeof vi.fn>;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const input = () => must(root.querySelector<HTMLInputElement>(".pal-head input"), ".pal-head input");
const type = async (text: string) => { act(() => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
const key = async (k: string) => { act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); }); await flush(); };
const selectedTitle = () => root.querySelector(".pal-item[aria-selected='true']")?.textContent ?? "";
const field = (k: string) => must(root.querySelector<HTMLInputElement>(`#pf_${k}`), `#pf_${k}`);
const confirmRun = () => root.querySelector<HTMLButtonElement>(".pal-confirm button");

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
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

describe("pasting a call line: switch off", () => {
  it("is only a search: no pasted row, and Return never runs the line", async () => {
    act(() => render(h(Palette, {}), root)); await flush();
    await type(`mini call notes.create.v2 '{"title":"Plan"}'`);
    expect(root.textContent).not.toContain("From a pasted line");
    expect(root.querySelector(".pal-pasted")).toBeNull();
  });
});

describe("pasting a call line: switch on", () => {
  beforeEach(() => { labCopyCall.value = true; });

  it("leads with one row that fills the action's form from the line", async () => {
    act(() => render(h(Palette, {}), root)); await flush();
    await type(`mini call notes.create.v2 '{"title":"Plan","size":3,"colour":"red"}' --as-agent Scout --no-wait`);
    expect(selectedTitle()).toContain("Run the pasted line: Create note");
    expect(root.textContent).toContain("From a pasted line");
    expect(field("title").value).toBe("Plan");
    expect(field("size").value).toBe("3");
    const note = must(root.querySelector(".pal-pasted"), ".pal-pasted").textContent ?? "";
    expect(note).toContain("Mini asks before it runs");
    expect(note).toContain("The line asks to run as Scout. From here it runs as you.");
    expect(note).toContain("Left out, since this action does not take them: colour.");
    expect(note).toContain("Not used here: --no-wait.");
  });

  it("Return shows the confirm step; only its own press runs, with the form's values", async () => {
    act(() => render(h(Palette, {}), root)); await flush();
    await type(`mini call notes.create.v2 '{"title":"Plan"}'`);
    await key("Enter");
    expect(invoke()).not.toHaveBeenCalled();
    const why = must(root.querySelector(".pal-confirm-why"), ".pal-confirm-why").textContent ?? "";
    expect(why).toContain("This line came from outside Mini, so Mini asks before it runs.");
    // A second Return in the field does not run it either: the confirm step's button is the press.
    expect(document.activeElement).toBe(confirmRun());
    act(() => { must(confirmRun(), "Run").click(); }); await flush();
    expect(invoke()).toHaveBeenCalledTimes(1);
    expect(invoke()).toHaveBeenCalledWith({ action: "notes.create.v2", input: { title: "Plan" } });
  });

  it("asks even for an action that never asks, and Escape steps back without running", async () => {
    act(() => render(h(Palette, {}), root)); await flush();
    await type("mini call notes.list.v1");
    await key("Enter");
    expect(root.querySelector(".pal-confirm")).not.toBeNull();
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); await flush();
    expect(invoke()).not.toHaveBeenCalled();
  });

  it("a line Mini copied (placeholders) opens with those fields empty and runs nothing until filled", async () => {
    act(() => render(h(Palette, {}), root)); await flush();
    await type(`mini call notes.create.v2 '{"title":"<title>"}'`);
    expect(field("title").value).toBe("");
    expect(must(root.querySelector(".pal-pasted"), ".pal-pasted").textContent).toContain("Fill in: Title.");
    await key("Enter");
    expect(root.querySelector(".pal-confirm")).toBeNull();
    expect(invoke()).not.toHaveBeenCalled();
  });

  it("a line it cannot use says why and runs nothing", async () => {
    act(() => render(h(Palette, {}), root)); await flush();
    await type("mini call notes.create.v2 '{}' | sh");
    expect(selectedTitle()).toContain("Mini performs only a single mini call line");
    await key("Enter");
    expect(invoke()).not.toHaveBeenCalled();
    await type("mini call nobody.offers.v1");
    expect(selectedTitle()).toContain("No app in Mini offers nobody.offers.v1");
    expect(root.textContent).toContain("Nothing runs. Check the action's name");
    await key("Enter");
    expect(invoke()).not.toHaveBeenCalled();
    expect(paletteOpen.value).toBe(true);
  });
});
