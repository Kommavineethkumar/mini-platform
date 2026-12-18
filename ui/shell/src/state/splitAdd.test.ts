// @vitest-environment happy-dom
// "Add to the split": one way to put a web page, a note or a chat in the next pane. The room check says why a pane cannot be
// added; adding never replaces a pane a person has open.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const opened: unknown[] = [];
const toasts: unknown[][] = [];
const said: string[] = [];

vi.mock("./announce", () => ({ announce: (t: string) => { said.push(t); } }));
vi.mock("./stageMode", () => ({ openOnStage: (f: () => void) => f() }));

import { apps, layout, winW } from "./store";
import * as store from "./store";
import { BROWSER_APP_ID } from "./startPage";
import { addToSplit, splitAddChoices, splitRoom } from "./splitAdd";

const NOTES = "dev.mini.notes";
const AGENT = "dev.mini.agent";
const app = (id: string, name: string, extra: object = {}) => ({ id, enabled: true, manifest: { id, name, entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }], ...extra } }) as never;
const pane = (id: string, appId: string) => ({ id, appId, viewId: "main", slot: "pane" });

let savedApps: typeof apps.value, savedLayout: typeof layout.value, savedW: number;

beforeEach(() => {
  opened.length = 0; toasts.length = 0; said.length = 0;
  savedApps = apps.peek(); savedLayout = layout.peek(); savedW = winW.peek();
  apps.value = [app(BROWSER_APP_ID, "Browser"), app(NOTES, "Notes"), app(AGENT, "Agent", { category: "agent" })];
  winW.value = 1600;
  layout.value = { mode: 1, items: [pane("v1", BROWSER_APP_ID)] } as never;
  vi.spyOn(store, "openView").mockImplementation((r) => { opened.push(r); return "new"; });
  vi.spyOn(store, "toast").mockImplementation(((...a: unknown[]) => { toasts.push(a); return 1; }) as never);
});
afterEach(() => {
  vi.restoreAllMocks();
  apps.value = savedApps; layout.value = savedLayout; winW.value = savedW;
});

describe("splitRoom", () => {
  it("says yes with room for another pane", () => {
    expect(splitRoom()).toEqual({ ok: true });
  });
  it("says the window is too narrow at one pane wide", () => {
    winW.value = 500;
    expect(splitRoom()).toEqual({ ok: false, reason: "This window is too narrow for two panes." });
  });
  it("says the split is full at three panes", () => {
    layout.value = { mode: 3, items: [pane("a", NOTES), pane("b", NOTES), pane("c", NOTES)] } as never;
    expect(splitRoom()).toEqual({ ok: false, reason: "The split is full. Close a pane to add another." });
  });
});

describe("splitAddChoices", () => {
  it("lists web page, note and chat in that order", () => {
    expect(splitAddChoices().map((c) => [c.kind, c.label])).toEqual([["page", "Add a web page"], ["note", "Add a note"], ["chat", "Add a chat"]]);
  });
  it("leaves out an app that is not there, never disables it", () => {
    apps.value = [app(BROWSER_APP_ID, "Browser")];
    expect(splitAddChoices().map((c) => c.kind)).toEqual(["page"]);
  });
  it("leaves out an app that is turned off", () => {
    apps.value = [{ ...(app(BROWSER_APP_ID, "Browser") as object), enabled: false } as never, app(NOTES, "Notes")];
    expect(splitAddChoices().map((c) => c.kind)).toEqual(["note"]);
  });
});

describe("addToSplit", () => {
  it("opens a fresh Browser pane beside", () => {
    expect(addToSplit("page")).toBe(true);
    expect(opened).toEqual([{ appId: BROWSER_APP_ID, viewId: "main", slot: "pane", placement: "beside", newInstance: true }]);
    expect(said).toEqual(["Added a web page."]);
  });
  it("opens a fresh note beside, ready to type", () => {
    expect(addToSplit("note")).toBe(true);
    expect(opened).toEqual([{ appId: NOTES, placement: "beside", newInstance: true, params: { fresh: true } }]);
  });
  it("opens the chat beside without a second copy", () => {
    expect(addToSplit("chat")).toBe(true);
    expect(opened).toEqual([{ appId: AGENT, slot: "pane", placement: "beside" }]);
  });
  it("says a chat is already open and focuses it", () => {
    layout.value = { mode: 2, items: [pane("v1", BROWSER_APP_ID), pane("v2", AGENT)] } as never;
    expect(addToSplit("chat")).toBe(true);
    expect(said).toEqual(["Chat is already open."]);
  });
  it("opens nothing and says why when the split is full", () => {
    layout.value = { mode: 3, items: [pane("a", NOTES), pane("b", NOTES), pane("c", NOTES)] } as never;
    expect(addToSplit("page")).toBe(false);
    expect(opened).toEqual([]);
    expect(toasts[0]?.[0]).toBe("The split is full. Close a pane to add another.");
    expect(toasts[0]?.[1]).toMatchObject({ icon: "warn" });
  });
  it("opens nothing when the app has gone", () => {
    apps.value = [app(NOTES, "Notes")];
    expect(addToSplit("page")).toBe(false);
    expect(opened).toEqual([]);
    expect(toasts[0]?.[0]).toBe("That app is not available in this workspace.");
  });
});

describe("when the store refuses to open it", () => {
  it("does not say it was added, and reports that nothing opened", () => {
    vi.spyOn(store, "openView").mockImplementation(() => null);
    expect(addToSplit("page")).toBe(false);
    expect(said).toEqual([]);
  });
});
