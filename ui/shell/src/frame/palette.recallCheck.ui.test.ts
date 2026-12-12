// @vitest-environment happy-dom
// Half-remembered, is it still there? (labs.recall; state/recallCheck.ts): "Open again" and "Bring back this layout" look up
// each kept note and file through its own app first. A deleted note or a moved file says so instead of opening an empty pane;
// a layout leaves that pane out and names it, with Undo as before. Nothing is restored from Trash for the person.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { apps, contexts, layout, toasts, winW } from "../state/store";
import { columns, type ShellLayout } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";
import { labRecall } from "../state/labs";
import { RECALL_KEY, captureRecall, emptyRecall, noteRecall } from "../state/layoutRecall";
import { __resetRecallForTests } from "../state/layoutRecallStore";
import { runCommand } from "./commands";

const fake = vi.hoisted(() => ({
  live: ["n1"] as string[],
  trash: [] as string[],
  files: ["src/a.ts"] as string[],
  calls: [] as { action: string; context?: { workspace?: string } }[],
}));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const a = (appId: string, id: string) => ({ appId, appName: appId, id, title: id, sideEffect: "none" });
  return {
    ...m,
    api: {
      ...m.api,
      actions: async () => [a("dev.mini.notes", "notes.list.v1"), a("dev.mini.notes", "notes.trash.list.v1"), a("dev.mini.editor", "editor.files.recent.v1")],
      coreSettings: async () => ({}),
      invoke: async (r: { action: string; input?: { path?: string }; context?: { workspace?: string } }) => {
        fake.calls.push({ action: r.action, ...(r.context ? { context: r.context } : {}) });
        const ok = (output: unknown) => ({ status: "ok", invocation: "i", output });
        if (r.action === "notes.list.v1") return ok({ notes: fake.live.map((id) => ({ id })) });
        if (r.action === "notes.trash.list.v1") return ok({ notes: fake.trash.map((id) => ({ id })) });
        if (r.action === "editor.files.recent.v1") return ok({ workspace: "", files: [{ path: r.input?.path, exists: fake.files.includes(r.input?.path ?? "") }] });
        throw new Error(`unexpected ${r.action}`);
      },
      usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "",
    },
  };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<typeof import("../state/desktopBridge")>()), dispatchPalettePayload: vi.fn(), closeFloatingPalette: vi.fn() }));

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const NAMES: Record<string, string> = { "dev.mini.editor": "Editor", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal" };
const pane = (id: string, appId: string, params?: Record<string, unknown>) => ({ id, appId, viewId: "main", slot: "pane" as const, ...(params ? { params } : {}) });
/** Recorded two hours ago: the Editor on src/a.ts, then a note (n1 unless told). */
const seed = (noteId = "n1", path = "src/a.ts") => {
  const at = Date.now() - 2 * 3_600_000;
  const l: ShellLayout = { mode: 2, items: [pane("e", "dev.mini.editor", { path }), pane("n", "dev.mini.notes", { noteId })] };
  const e = captureRecall(l, { maxCols: 3, now: at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: "rc1" });
  if (!e) throw new Error("no recall entry");
  localStorage.setItem(RECALL_KEY, JSON.stringify(noteRecall(emptyRecall, e, at)));
};
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const apps3 = () => columns(layout.value).map((c) => c.appId);
const toast = (re: RegExp) => toasts.value.find((t) => re.test(t.text));

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  __resetRecallForTests();
  fake.live = ["n1"]; fake.trash = []; fake.files = ["src/a.ts"]; fake.calls = [];
  winW.value = 1400;
  apps.value = [app("dev.mini.editor", "Editor"), app("dev.mini.notes", "Notes"), app("dev.mini.term", "Terminal")];
  layout.value = { mode: 1, items: [pane("t", "dev.mini.term")] };
  layoutMode.value = "shell"; toasts.value = [];
  labRecall.value = true;
});
afterEach(() => {
  labRecall.value = false; apps.value = []; layout.value = { mode: 1, items: [] }; contexts.value = null;
  __resetRecallForTests(); vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("Open again, still there?", () => {
  it("opens a note that is still there, after asking Notes", async () => {
    seed();
    await act(async () => { expect(runCommand("recallThing:rc1/1")).toBe(true); });
    await flush();
    expect(apps3()).toEqual(["dev.mini.term", "dev.mini.notes"]);
    expect(fake.calls.map((c) => c.action).sort()).toEqual(["notes.list.v1", "notes.trash.list.v1"]);
    expect(toast(/^Opened Notes/)?.action).toBe("Undo");
  });

  it("says a deleted note is gone and opens nothing", async () => {
    seed("n3");
    await act(async () => { runCommand("recallThing:rc1/1"); });
    await flush();
    expect(apps3()).toEqual(["dev.mini.term"]);
    expect(toast(/no longer there/)?.text).toBe("That note is no longer there. It was deleted, so Mini didn't open it.");
  });

  it("says where a note in Trash can be restored, and restores nothing itself", async () => {
    seed("n2"); fake.trash = ["n2"];
    await act(async () => { runCommand("recallThing:rc1/1"); });
    await flush();
    expect(apps3()).toEqual(["dev.mini.term"]);
    expect(toast(/Trash/)?.text).toBe("That note is in Trash in Notes. Restore it there to open it again.");
    expect(fake.calls.every((c) => c.action.endsWith(".list.v1") || c.action === "editor.files.recent.v1")).toBe(true);
  });

  it("says a moved file is gone", async () => {
    seed("n1", "src/old.ts");
    await act(async () => { runCommand("recallThing:rc1/0"); });
    await flush();
    expect(apps3()).toEqual(["dev.mini.term"]);
    expect(toast(/old\.ts/)?.text).toBe("old.ts is no longer there. It was moved or deleted, so Mini didn't open it.");
  });

  it("opens nothing when the workspace changed while the apps answered", async () => {
    seed("n3");
    await act(async () => { runCommand("recallThing:rc1/1"); contexts.value = { active: { workspace: "other" } } as never; });
    await flush();
    expect(apps3()).toEqual(["dev.mini.term"]);
    expect(toast(/workspace changed/)).toBeTruthy();
  });
});

describe("Bring back this layout, still there?", () => {
  it("leaves out a pane whose note was deleted and names it, with Undo", async () => {
    seed("n3");
    await act(async () => { runCommand("recall:rc1"); });
    await flush();
    expect(apps3()).toEqual(["dev.mini.editor"]);
    const t = toast(/^Brought back/);
    expect(t?.text).toContain("Left out: that note (deleted).");
    expect(t?.action).toBe("Undo");
  });

  it("restores everything when all of it is still there", async () => {
    seed();
    await act(async () => { runCommand("recall:rc1"); });
    await flush();
    expect(apps3()).toEqual(["dev.mini.editor", "dev.mini.notes"]);
    expect(toast(/^Brought back/)?.text).not.toContain("Left out");
  });

  it("brings back nothing when every picked pane is gone", async () => {
    seed("n2"); fake.trash = ["n2"];
    await act(async () => { runCommand("recall:rc1@1"); });
    await flush();
    expect(apps3()).toEqual(["dev.mini.term"]);
    expect(toast(/^Nothing/)?.text).toBe("Nothing you picked can be opened again: that note (in Trash).");
  });

  it("checks nothing and runs at once when no pane holds a note or a file", async () => {
    const at = Date.now() - 3_600_000;
    const e = captureRecall({ mode: 1, items: [pane("x", "dev.mini.notes")] }, { maxCols: 3, now: at, where: { workspace: "" }, name: () => "Notes", id: "rc2" });
    if (!e) throw new Error("no entry");
    localStorage.setItem(RECALL_KEY, JSON.stringify(noteRecall(emptyRecall, e, at)));
    act(() => { runCommand("recall:rc2"); });
    expect(apps3()).toEqual(["dev.mini.notes"]);
    expect(fake.calls).toEqual([]);
  });
});
