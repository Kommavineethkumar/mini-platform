// @vitest-environment happy-dom
// "Add what's beside this to Chat" and "Add a note beside" in the command bar (frame/besideCommands.ts). The first is listed only when
// an Agent view is on screen with a page or a note open beside it, and asks that view to add them; the second opens a new, empty
// note in the next pane. Neither is a toolbar button or a menu row: they are reached by search, and so by the bar's own shortcut.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import type { ToolbarState } from "@mini/types/toolbar";
import { apps, focusedId, layout, toasts } from "../state/store";
import { emptyLayout, type ViewItem } from "../state/layout";
import { visibleFrames } from "../state/frames";
import { besideNotes } from "../state/besideViews";
import { toolbarStates } from "../state/toolbar";
import { registerFrame, markReady } from "./bridge";
import { BESIDE_ADD, BESIDE_NEW_NOTE, BESIDE_PALETTE_COMMANDS, BESIDE_COMMANDS } from "./besideCommands";
import { COMMANDS, PALETTE_COMMANDS } from "./commands";

const AGENT = "dev.mini.agent", BROWSER = "dev.mini.browser", NOTES = "dev.mini.notes";
const item = (id: string, appId: string): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const entry = (name: string) => must(BESIDE_PALETTE_COMMANDS.find((c) => c.name === name), name);
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const tb = { v: 1, tabId: "t1", url: "https://example.com/pricing", title: "Pricing", text: "example.com", web: true, private: false } as unknown as ToolbarState;
const fakeWin = () => ({ postMessage: vi.fn() }) as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
const posted = (w: { postMessage: ReturnType<typeof vi.fn> }) => w.postMessage.mock.calls.map(([m]) => m as { type: string; name?: string });

let agentWin: ReturnType<typeof fakeWin>;
let unregister: () => void;

beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  agentWin = fakeWin();
  const r = registerFrame({ itemId: "a", appId: AGENT, win: agentWin, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
  markReady(r.ctx);
  unregister = r.unregister;
  layout.value = { ...emptyLayout(2), items: [item("a", AGENT), item("b", BROWSER)] };
  focusedId.value = "b";
  visibleFrames.value = new Set(["a", "b"]);
  toolbarStates.value = { b: tb };
  besideNotes.value = new Map();
});
afterEach(() => { vi.unstubAllGlobals(); unregister(); toasts.value = []; });

describe("Add what's beside this to Chat", () => {
  it("is in the bar, in plain words, and not a toolbar or menu entry", () => {
    expect(entry(BESIDE_ADD).title).toBe("Add what's beside this to Chat");
    expect(PALETTE_COMMANDS.map((c) => c.name)).toContain(BESIDE_ADD);
    expect(typeof COMMANDS[BESIDE_ADD]).toBe("function");
  });
  it("is listed only when an Agent view is on screen with something beside it", () => {
    expect(entry(BESIDE_ADD).available()).toBe(true);
    toolbarStates.value = {};
    expect(entry(BESIDE_ADD).available()).toBe(false);
    toolbarStates.value = { b: tb };
    visibleFrames.value = new Set(["b"]);
    expect(entry(BESIDE_ADD).available()).toBe(false);
    visibleFrames.value = new Set(["a", "b"]);
    layout.value = { ...emptyLayout(1), items: [item("b", BROWSER)] };
    expect(entry(BESIDE_ADD).available()).toBe(false);
  });
  it("asks the Agent view to add them, and moves focus there", () => {
    BESIDE_COMMANDS[BESIDE_ADD]!();
    expect(posted(agentWin).filter((m) => m.type === "command")).toEqual([expect.objectContaining({ name: "beside.add" })]);
    expect(focusedId.value).toBe("a");
  });
  it("says so, and asks nothing, when nothing is beside it any more", () => {
    toolbarStates.value = {};
    BESIDE_COMMANDS[BESIDE_ADD]!();
    expect(posted(agentWin).filter((m) => m.type === "command")).toEqual([]);
    expect(toasts.value.at(-1)?.text).toBe("Nothing is open beside Chat to add.");
  });
});

describe("Add a note beside", () => {
  it("is in the bar when Notes is installed, and not otherwise", () => {
    expect(entry(BESIDE_NEW_NOTE).title).toBe("Add a note beside");
    expect(entry(BESIDE_NEW_NOTE).available()).toBe(false);
    apps.value = [{ id: NOTES, enabled: true, manifest: { id: NOTES, views: [{ id: "main" }] } } as never];
    expect(entry(BESIDE_NEW_NOTE).available()).toBe(true);
  });
  it("opens a new Notes view beside, asking it for an empty note", () => {
    apps.value = [{ id: NOTES, enabled: true, manifest: { id: NOTES, views: [{ id: "main", slots: ["pane"], default: "pane" }] } } as never];
    layout.value = { ...emptyLayout(2), items: [item("a", AGENT)] };
    BESIDE_COMMANDS[BESIDE_NEW_NOTE]!();
    const added = layout.value.items.find((i) => i.appId === NOTES);
    expect(added).toMatchObject({ slot: "pane", params: { fresh: true } });
  });
  it("says so, and opens nothing, when Notes is not available", () => {
    apps.value = [];
    BESIDE_COMMANDS[BESIDE_NEW_NOTE]!();
    expect(layout.value.items.some((i) => i.appId === NOTES)).toBe(false);
    expect(toasts.value.at(-1)?.text).toBe("Notes is not available in this workspace.");
  });
});
