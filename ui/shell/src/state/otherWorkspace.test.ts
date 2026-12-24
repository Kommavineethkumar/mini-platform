// @vitest-environment happy-dom
// A pane from another workspace (D103): it opens beside, runs its app bound to that workspace, and never moves the window.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { CORE, columns, type ViewItem } from "./layout";
import { mountedFrames, parked, startFrameLifecycle } from "./frames";
import { canSplitWorkspaces, loadOtherApps, openBesideIn, openOtherWorkspace, otherFrames, otherWorkspaces, resetOtherWorkspaceForTests, showInOther } from "./otherWorkspace";
import { innerIdOf, otherPaneOf, paneIdOf, parseOther } from "./otherWorkspaceModel";
import { activeContext, apps, closeView, contexts, focusView, focusedId, itemTitle, layout, openView, titles, winW } from "./store";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };

const TEAM = { account: "acc", org: "org", workspace: "acc/design" };
const app = (id: string, name: string, extra: object = {}) => ({ id, enabled: true, scope: { kind: "user" }, manifest: { name, capabilities: [], entry: { ui: "ui/index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] }, ...extra }) as never;
const tree = (workspaces = [{ id: "acc/design", name: "Design team", projects: [] }]) => ({
  active: { workspace: "local:me" }, local: [{ id: "local:me", name: "Mine" }],
  accounts: [{ id: "acc", portalUrl: "https://portal.example", user: { id: "u", name: "Asha", email: "a@example.com" }, orgs: [{ id: "org", name: "Org", workspaces }] }],
}) as never;
const v = (id: string, appId: string): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const shown = () => columns(layout.value).slice(0, layout.value.mode);
const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
let asked: string[] = [];

beforeEach(async () => {
  startFrameLifecycle();
  winW.value = 1600;
  contexts.value = tree();
  apps.value = [app("notes", "Notes"), app("browser", "Browser")];
  layout.value = { mode: 1, items: [v("n", "notes")] };
  focusedId.value = "n";
  asked = [];
  vi.spyOn(api, "shellApps").mockImplementation(async (q?: URLSearchParams) => { asked.push(String(q)); return [app("notes", "Notes"), app("board", "Board"), app("off", "Off", { enabled: false })]; });
  resetOtherWorkspaceForTests();
  await loadOtherApps(TEAM);
});
afterEach(() => { for (const i of [...layout.value.items]) closeView(i.id); layout.value = { mode: 1, items: [] }; parked.value = []; contexts.value = null; apps.value = []; titles.value = {}; vi.restoreAllMocks(); });

describe("what the pane keeps", () => {
  it("reads the address, app and view, and nothing that is not one", () => {
    expect(parseOther({ context: TEAM, app: "notes", view: "main", params: { id: 1 } })).toEqual({ context: TEAM, app: "notes", view: "main", params: { id: 1 } });
    expect(parseOther({ context: TEAM })).toEqual({ context: TEAM });
    for (const bad of [null, {}, [], { context: { account: "a" } }, { context: { workspace: " " } }]) expect(parseOther(bad)).toBeNull();
    // A pane cannot host the shell's own pages.
    expect(parseOther({ context: TEAM, app: CORE, view: "settings" })).toEqual({ context: TEAM });
    expect(paneIdOf(innerIdOf("v1"))).toBe("v1");
  });
});

describe("opening one", () => {
  it("goes beside what is in front, and the window stays in its workspace", () => {
    expect(canSplitWorkspaces.value).toBe(true);
    expect(otherWorkspaces.value.map((w) => w.label)).toEqual(["Design team"]);
    const id = must(openOtherWorkspace({ context: TEAM, app: "notes", view: "main", params: { note: "plan" } }));
    expect(shown().map((i) => i.appId)).toEqual(["notes", CORE]);
    expect(activeContext.value).toEqual({ workspace: "local:me" });
    const m = must(mountedFrames.value.get(innerIdOf(id)));
    expect(m.item).toMatchObject({ appId: "notes", viewId: "main", params: { note: "plan" } });
    expect(m.context).toEqual(TEAM);
    expect(asked[0]).toContain("workspace=acc%2Fdesign");
    expect(itemTitle(must(layout.value.items.find((i) => i.id === id))).app).toBe("Notes in Design team");
  });

  it("adds a pane for an app that must keep what it shows, and never takes one that is open", () => {
    const first = must(openBesideIn(TEAM, { app: "board", view: "main", params: { task: "a" } }));
    expect(shown().map((i) => i.appId)).toEqual(["notes", CORE]);
    expect(activeContext.value).toEqual({ workspace: "local:me" });
    expect(must(mountedFrames.value.get(innerIdOf(first))).item).toMatchObject({ appId: "board", params: { task: "a" } });
    focusView("n");
    expect(openBesideIn(TEAM, { app: "board", view: "main", params: { task: "a" } })).toBe(first);
    expect(focusedId.value).toBe(first);
    // The second task gets a pane too, since the first pane may hold unsaved words of its own.
    const second = must(openBesideIn(TEAM, { app: "board", view: "main", params: { task: "b" } }));
    expect(second).not.toBe(first);
    expect(shown().map((i) => i.id)).toEqual(["n", first, second]);
    expect(openBesideIn(TEAM, { app: "board", view: "main", params: { task: "c" } })).toBeNull();
    expect(shown().map((i) => i.id)).toEqual(["n", first, second]);
    expect(openBesideIn({ workspace: "acc/nowhere" }, { app: "board", view: "main", params: {} })).toBeNull();
    expect(openBesideIn({ ...TEAM, project: "gone" }, { app: "board", view: "main", params: {} })).toBeNull();
  });

  it("uses the pane that already shows that workspace, and opens this workspace's own things as usual", () => {
    const id = openOtherWorkspace({ context: TEAM, app: "notes", view: "main" });
    expect(openOtherWorkspace({ context: TEAM, app: "board", view: "main" })).toBe(id);
    expect(shown()).toHaveLength(2);
    expect([...otherFrames.value.values()].map((f) => f.app.id)).toEqual(["board"]);
    openOtherWorkspace({ context: { workspace: "local:me" }, app: "browser" });
    expect(layout.value.items.some((i) => i.appId === "browser")).toBe(true);
  });

  it("refuses a workspace that is not the person's", () => {
    expect(openOtherWorkspace({ context: { workspace: "local:someone" }, app: "notes" })).toBeNull();
    expect(shown()).toHaveLength(1);
  });

  it("is never found as this workspace's pane of the same app", () => {
    layout.value = { mode: 1, items: [v("b", "browser")] };
    openOtherWorkspace({ context: TEAM, app: "notes", view: "main" });
    const own = must(openView({ appId: "notes" }));
    const item = must(layout.value.items.find((i) => i.id === own));
    expect(item.appId).toBe("notes");
    expect(mountedFrames.value.get(own)?.context).toBeUndefined();
  });
});

describe("while it is open", () => {
  it("gives its pane the focus its app asks for", () => {
    const id = must(openOtherWorkspace({ context: TEAM, app: "notes", view: "main" }));
    focusView("n");
    focusView(innerIdOf(id));
    expect(focusedId.value).toBe(id);
  });

  it("opens what its app asks for in that workspace, in place or beside, never by switching the window", () => {
    const id = must(openOtherWorkspace({ context: TEAM, app: "notes", view: "main" }));
    const frame = innerIdOf(id);
    expect(openView({ appId: "notes", viewId: "main", params: { note: "b" }, context: TEAM, instance: frame })).toBe(id);
    expect(otherPaneOf(layout.value, frame)?.other.params).toEqual({ note: "b" });
    const board = must(openView({ appId: "board", context: TEAM, instance: frame }));
    expect(board).not.toBe(id);
    expect(otherPaneOf(layout.value, innerIdOf(board))?.other).toMatchObject({ app: "board", view: "main" });
    expect(activeContext.value).toEqual({ workspace: "local:me" });
  });

  it("shows no app that is off or not there, and stops when the workspace is taken away", () => {
    const id = must(openOtherWorkspace({ context: TEAM, app: "off", view: "main" }));
    expect(otherFrames.value.size).toBe(0);
    showInOther(id, { app: "notes", view: "main" });
    expect(otherFrames.value.size).toBe(1);
    contexts.value = tree([]);
    expect(otherFrames.value.size).toBe(0);
    expect(mountedFrames.value.has(innerIdOf(id))).toBe(false);
  });

  it("keeps the frame's object through a resize, and closing the pane closes the app", async () => {
    const id = must(openOtherWorkspace({ context: TEAM, app: "notes", view: "main" }));
    const before = otherFrames.value;
    layout.value = { ...layout.value, items: layout.value.items.map((i) => ({ ...i, size: 1.4 })) };
    expect(otherFrames.value).toBe(before);
    closeView(id);
    await settle();
    expect(parked.value.some((p) => p.item.id === innerIdOf(id))).toBe(false);
    expect(mountedFrames.value.has(innerIdOf(id))).toBe(false);
  });

  it("keeps the app warm, still bound to its workspace, when an arrangement drops the pane", () => {
    const id = must(openOtherWorkspace({ context: TEAM, app: "notes", view: "main" }));
    layout.value = { mode: 1, items: [v("n", "notes")] };
    const p = parked.value.find((x) => x.item.id === innerIdOf(id));
    expect(p?.context).toEqual(TEAM);
  });
});
