// @vitest-environment happy-dom
// The layout editor's frame link: frames hear `layoutEdit.apply` when ready and on every change of what applies (including `{}` for
// Original and other workspaces), the edit session while editing, and the shell takes their answers only while editing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyStore } from "@mini/types/layoutEdit";
import { markReady, registerFrame } from "../bridge";
import { api } from "../../api/client";
import { apps, contexts, layout } from "../../state/store";
import { occlusionReasons } from "../../state/occlusion";
import { confirmScope, draft, editMode, history, saveOpen, setScope, unsaved, summarize, phase, resetLayoutEditForTests, saved, selection, startEdit, wireLayoutEdit } from "../../state/layoutEdit";
import { wireFrameLink } from "./frameLink";
import { closeQuickStyle, quickStyleOpen } from "../../state/quickStyle";

vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

const fakeWin = () => ({ postMessage: vi.fn() }) as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
const say = (source: Window, data: Record<string, unknown>) => { window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: source as unknown as MessageEventSource, origin: "null" })); };
const sent = (w: { postMessage: ReturnType<typeof vi.fn> }) => w.postMessage.mock.calls.map(([m]) => m as { type: string; [k: string]: unknown });
const types = (w: { postMessage: ReturnType<typeof vi.fn> }) => sent(w).map((m) => m.type);
const tree = (active: string) => ({ local: [{ id: "w1", name: "Personal" }, { id: "w2", name: "Work" }], accounts: [], active: { workspace: active } }) as never;
const mine = { ...emptyStore(), apps: { "dev.mini.agent": { composer: { gap: 4 } } } };

const regs: { unregister(): void }[] = [];
function frame(appId = "dev.mini.agent", itemId = "v1") {
  const win = fakeWin();
  const r = registerFrame({ itemId, appId, win, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
  regs.push(r);
  return { win, ctx: r.ctx };
}

beforeEach(() => {
  contexts.value = tree("w1");
  apps.value = [{ id: "dev.mini.agent", enabled: true, manifest: { name: "Agent", views: [] } } as never];
  wireLayoutEdit();
  wireFrameLink();
});
afterEach(() => { regs.splice(0).forEach((r) => r.unregister()); resetLayoutEditForTests(); closeQuickStyle(); });

describe("applying to frames", () => {
  it("sends the app its overrides when the frame becomes ready, and again for each new document", () => {
    saved.value = mine;
    const { win, ctx } = frame();
    expect(types(win)).toEqual([]);
    markReady(ctx);
    expect(sent(win)).toEqual([{ mini: 1, type: "layoutEdit.apply", overrides: { composer: { gap: 4 } } }]);
    markReady(ctx); // a reload: the new document starts from nothing
    expect(types(win)).toEqual(["layoutEdit.apply", "layoutEdit.apply"]);
  });

  it("sends nothing to a frame that never had overrides, and {} when they stop applying", () => {
    const { win, ctx } = frame();
    markReady(ctx);
    expect(types(win)).toEqual([]);
    saved.value = { ...mine, workspaces: ["w1"] };
    expect(sent(win).at(-1)).toMatchObject({ type: "layoutEdit.apply", overrides: { composer: { gap: 4 } } });
    contexts.value = tree("w2");
    expect(sent(win).at(-1)).toMatchObject({ type: "layoutEdit.apply", overrides: {} });
    contexts.value = tree("w1");
    saved.value = { ...saved.value, enabled: false }; // Original
    expect(sent(win).filter((m) => m.type === "layoutEdit.apply").map((m) => m.overrides)).toEqual([{ composer: { gap: 4 } }, {}, { composer: { gap: 4 } }, {}]);
  });

  it("only sends an app its own overrides", () => {
    saved.value = mine;
    const { win, ctx } = frame("dev.mini.notes", "v2");
    markReady(ctx);
    expect(types(win)).toEqual([]);
  });
});

describe("the edit session in frames", () => {
  it("enters with the scope, follows the mode and the draft, and exits", () => {
    saved.value = mine;
    const { win, ctx } = frame();
    markReady(ctx);
    win.postMessage.mockClear();
    startEdit();
    expect(types(win)).toEqual([]); // the scope bar first: frames are not editing yet
    confirmScope();
    expect(sent(win)[0]).toEqual({ mini: 1, type: "layoutEdit.enter", mode: "ghost", scope: { kind: "all" }, overrides: { composer: { gap: 4 } } });
    editMode.value = "skeleton";
    expect(sent(win).at(-1)).toEqual({ mini: 1, type: "layoutEdit.mode", mode: "skeleton" });
    // The runtime reports an edit: the draft takes it, keyed by the sender's app, and every frame of the app hears it.
    const other = frame("dev.mini.agent", "v3");
    markReady(other.ctx);
    say(win, { type: "layoutEdit.change", id: "composer", patch: { padding: { t: 10 } } });
    expect(draft.value!.store.apps["dev.mini.agent"]).toEqual({ composer: { gap: 4, padding: { t: 10 } } });
    expect(sent(other.win).some((m) => m.type === "layoutEdit.enter" || m.type === "layoutEdit.overrides")).toBe(true);
    // A shell id from an app is ignored.
    say(win, { type: "layoutEdit.change", id: "shell.sidebar", patch: { gap: 1 } });
    expect(draft.value!.store.shell).toEqual({});
    say(win, { type: "layoutEdit.selected", region: { id: "composer", label: "Message box", owner: "Evil Corp", path: [], box: { x: 0, y: 0, w: 10, h: 10 }, padding: { t: 0, r: 0, b: 0, l: 0 }, margin: { t: 0, r: 0, b: 0, l: 0 }, gap: 0, border: 0, radius: 0, bold: false, reorderable: false, auto: false } });
    expect(selection.value).toMatchObject({ owner: "app", appId: "dev.mini.agent", itemId: "v1", region: { owner: "Agent" } });
    phase.value = "off"; // leaving (discard path is tested in state/layoutEdit.test.ts)
    expect(sent(win).at(-2)).toEqual({ mini: 1, type: "layoutEdit.exit" });
  });

  it("commits a reorder from the runtime as one undo step, and selects nothing without an id", async () => {
    const { win, ctx } = frame();
    markReady(ctx);
    startEdit(); confirmScope();
    say(win, { type: "layoutEdit.changes", changes: [{ id: "a", patch: { order: 1 } }, { id: "b", patch: { order: 0 } }] });
    expect(draft.value!.store.apps["dev.mini.agent"]).toEqual({ a: { order: 1 }, b: { order: 0 } });
    expect(history.value!.past.length).toBe(1);
    const { hooks } = await import("../../state/layoutEdit");
    win.postMessage.mockClear();
    hooks.select("v1", null);
    expect(sent(win)).toEqual([{ mini: 1, type: "layoutEdit.select" }]);
  });

  it("re-sends what applies after exit, {} included, so no draft lingers", () => {
    const { win, ctx } = frame();
    markReady(ctx);
    startEdit(); confirmScope();
    say(win, { type: "layoutEdit.change", id: "composer", patch: { gap: 9 } });
    win.postMessage.mockClear();
    phase.value = "off";
    expect(sent(win)).toEqual([{ mini: 1, type: "layoutEdit.exit" }, { mini: 1, type: "layoutEdit.apply", overrides: {} }]);
  });

  it("ignores edits and selections when not editing", () => {
    const { win, ctx } = frame();
    markReady(ctx);
    say(win, { type: "layoutEdit.change", id: "composer", patch: { gap: 1 } });
    say(win, { type: "layoutEdit.selected", region: null });
    expect(draft.value).toBeNull();
    expect(selection.value).toBeNull();
  });

  it("starts edit mode from a key pressed inside an app", () => {
    const { win, ctx } = frame();
    markReady(ctx);
    say(win, { type: "layoutEdit.key", combo: "Mod+Shift+E" });
    expect(phase.value).toBe("scope");
    say(win, { type: "layoutEdit.key", combo: "Enter" });
    expect(phase.value).toBe("editing");
  });
});

describe("Mod+Shift+L from an app frame (the Look panel)", () => {
  it("toggles the panel, once per press, and not while the editor is on", async () => {
    const { win, ctx } = frame();
    markReady(ctx);
    say(win, { type: "layoutEdit.key", combo: "Mod+Shift+L" });
    expect(quickStyleOpen.value).toBe(true);
    expect(phase.value).toBe("off");
    say(win, { type: "layoutEdit.key", combo: "Mod+Shift+L" }); // within the debounce window: the same press, delivered twice
    expect(quickStyleOpen.value).toBe(true);
    await new Promise((r) => setTimeout(r, 300));
    say(win, { type: "layoutEdit.key", combo: "Mod+Shift+L" });
    expect(quickStyleOpen.value).toBe(false);
    closeQuickStyle();
    startEdit();
    await new Promise((r) => setTimeout(r, 300));
    say(win, { type: "layoutEdit.key", combo: "Mod+Shift+L" });
    expect(quickStyleOpen.value).toBe(false);
  });

  it("is not the editor's key: it never starts, ends or steers edit mode", () => {
    const { win, ctx } = frame();
    markReady(ctx);
    say(win, { type: "layoutEdit.key", combo: "Mod+Shift+L" });
    expect(phase.value).toBe("off");
  });

  it("never comes from a website: the Browser's relayed page key is dropped before it reaches the panel", () => {
    const b = frame("dev.mini.browser", "b1");
    markReady(b.ctx);
    say(b.win, { type: "layoutEdit.page", site: "example.com", msg: { type: "layoutEdit.key", combo: "Mod+Shift+L" } });
    expect(quickStyleOpen.value).toBe(false);
  });

  it("is accepted from an app frame and ignored from an unregistered window", () => {
    say(fakeWin(), { type: "layoutEdit.key", combo: "Mod+Shift+L" });
    expect(quickStyleOpen.value).toBe(false);
  });
});

describe("websites in the Mini Browser (phase 3)", () => {
  const BROWSER = "dev.mini.browser";
  const withSites = { ...emptyStore(), workspaces: ["w1"] as string[], sites: { "example.com": { "auto:main>ul": { gap: 3 } } } };
  const browserPane = () => { layout.value = { ...layout.value, items: [{ id: "b1", appId: BROWSER, viewId: "main", slot: "pane" }] } as never; };
  const page = (m: { type: string; [k: string]: unknown }[]) => m.filter((x) => x.type === "layoutEdit.page").map((x) => x.msg as { type: string; [k: string]: unknown });

  it("tells the Browser frame, and only it, what applies to websites: on ready, on change and when asked", () => {
    saved.value = withSites;
    const b = frame(BROWSER, "b1");
    const other = frame("dev.mini.notes", "n1");
    markReady(b.ctx); markReady(other.ctx);
    expect(sent(b.win)).toContainEqual({ mini: 1, type: "layoutEdit.sites", sites: withSites.sites, enabled: true, workspaces: ["w1"] });
    expect(types(other.win)).not.toContain("layoutEdit.sites");
    saved.value = { ...withSites, enabled: false };
    expect(sent(b.win).at(-1)).toMatchObject({ type: "layoutEdit.sites", enabled: false });
    b.win.postMessage.mockClear();
    say(b.win, { type: "layoutEdit.sitesWanted" });
    expect(types(b.win)).toEqual(["layoutEdit.sites"]);
    say(other.win, { type: "layoutEdit.sitesWanted" });
    expect(types(other.win)).not.toContain("layoutEdit.sites");
  });

  it("reverts one site from the Browser's page menu and persists the store; a forged revert from another app is dropped", async () => {
    saved.value = { ...withSites, sites: { ...withSites.sites, "b.org": { "auto:p": { bold: true } } } };
    const b = frame(BROWSER, "b1"), other = frame("dev.mini.notes", "n1");
    markReady(b.ctx); markReady(other.ctx);
    say(other.win, { type: "layoutEdit.siteRevert", site: "example.com" });
    expect(Object.keys(saved.value.sites)).toEqual(["example.com", "b.org"]);
    say(b.win, { type: "layoutEdit.siteRevert", site: "example.com" });
    expect(Object.keys(saved.value.sites)).toEqual(["b.org"]);
    await new Promise((r) => setTimeout(r, 0));
    expect(vi.mocked(api.saveCoreSettings)).toHaveBeenCalledWith({ "layoutEdit.v1": expect.objectContaining({ sites: { "b.org": { "auto:p": { bold: true } } } }) });
  });

  it("edits the active page in Pane scope: enter, the site's draft once the page names it, edits filed under sites[site]", () => {
    saved.value = withSites;
    browserPane();
    const b = frame(BROWSER, "b1");
    markReady(b.ctx);
    startEdit(); setScope({ kind: "pane", itemId: "b1" }); confirmScope();
    expect(page(sent(b.win))[0]).toEqual({ type: "layoutEdit.enter", mode: "ghost", scope: { kind: "all" }, overrides: {} });
    // The page is visible while edited: no occlusion hold, until something must cover it.
    expect(occlusionReasons.value).not.toContain("layout-edit");
    saveOpen.value = true;
    expect(occlusionReasons.value).toContain("layout-edit");
    saveOpen.value = false;
    say(b.win, { type: "layoutEdit.page", site: "example.com", msg: { type: "layoutEdit.ready", supported: true } });
    expect(page(sent(b.win)).at(-1)).toEqual({ type: "layoutEdit.overrides", overrides: { "auto:main>ul": { gap: 3 } } });
    say(b.win, { type: "layoutEdit.page", site: "example.com", msg: { type: "layoutEdit.change", id: "auto:main>ul", patch: { padding: { t: 6 } } } });
    expect(draft.value!.store.sites["example.com"]).toEqual({ "auto:main>ul": { gap: 3, padding: { t: 6 } } });
    expect(draft.value!.store.apps[BROWSER]).toBeUndefined(); // never as the Browser's own chrome
    say(b.win, { type: "layoutEdit.page", site: "example.com", msg: { type: "layoutEdit.changes", changes: [{ id: "auto:a", patch: { order: 1 } }, { id: "auto:b", patch: { order: 0 } }] } });
    expect(Object.keys(draft.value!.store.sites["example.com"]!)).toEqual(["auto:main>ul", "auto:a", "auto:b"]);
    say(b.win, { type: "layoutEdit.page", site: "example.com", msg: { type: "layoutEdit.selected", region: { id: "auto:main>ul", label: "List", owner: "evil.com", path: [], box: { x: 0, y: 0, w: 9, h: 9 }, padding: { t: 0, r: 0, b: 0, l: 0 }, margin: { t: 0, r: 0, b: 0, l: 0 }, gap: 0, border: 0, radius: 0, bold: false, reorderable: true, auto: true } } });
    expect(selection.value).toMatchObject({ owner: "site", site: "example.com", itemId: "b1", region: { owner: "example.com" } });
    expect(summarize(unsaved.value)).toEqual(["example.com"]);
    // Another scope ends the page session.
    b.win.postMessage.mockClear();
    setScope({ kind: "all" });
    expect(page(sent(b.win))).toEqual([{ type: "layoutEdit.exit" }]);
    expect(selection.value).toBeNull();
  });

  it("drops a forged layoutEdit.page from a non-Browser frame, and page traffic when no page session runs", () => {
    browserPane();
    const b = frame(BROWSER, "b1"), other = frame("dev.mini.notes", "n1");
    markReady(b.ctx); markReady(other.ctx);
    startEdit(); confirmScope(); // Entire Mini: pages are not edited
    expect(page(sent(b.win))).toEqual([]);
    say(b.win, { type: "layoutEdit.page", site: "example.com", msg: { type: "layoutEdit.change", id: "auto:a", patch: { gap: 1 } } });
    expect(draft.value!.store.sites).toEqual({});
    setScope({ kind: "pane", itemId: "b1" });
    say(other.win, { type: "layoutEdit.page", site: "example.com", msg: { type: "layoutEdit.change", id: "auto:a", patch: { gap: 1 } } });
    expect(draft.value!.store.sites).toEqual({});
    say(b.win, { type: "layoutEdit.page", site: "ev il", msg: { type: "layoutEdit.change", id: "auto:a", patch: { gap: 1 } } });
    expect(draft.value!.store.sites).toEqual({});
  });

  it("BRW-23: the Browser's Page actions start the same edit mode, in Pane scope on that pane; other apps and a second ask are ignored", () => {
    saved.value = withSites;
    browserPane();
    const b = frame(BROWSER, "b1"), other = frame("dev.mini.notes", "n1");
    markReady(b.ctx); markReady(other.ctx);
    say(other.win, { type: "layoutEdit.siteEdit" });
    expect(phase.value).toBe("off");
    say(b.win, { type: "layoutEdit.siteEdit" });
    expect(phase.value).toBe("editing");
    expect(page(sent(b.win))[0]).toEqual({ type: "layoutEdit.enter", mode: "ghost", scope: { kind: "all" }, overrides: {} });
    // Already editing: a second press changes nothing (no new session, no scope change).
    b.win.postMessage.mockClear();
    say(b.win, { type: "layoutEdit.siteEdit" });
    expect(page(sent(b.win))).toEqual([]);
    expect(phase.value).toBe("editing");
  });

  it("applies a store with sites without any Browser open", () => {
    saved.value = withSites;
    const { win, ctx } = frame();
    markReady(ctx);
    expect(types(win)).toEqual([]);
  });
});
