// @vitest-environment happy-dom
// Notes' rows in Mini's sidebar, the view's side (src/ui/useSideRows.ts), against a small stand-in for the host's rows.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { SidebarEntry } from "@mini/types";

type Handler = (a: Record<string, unknown>) => unknown;
const NOTES = [
  { id: "n_1", text: "# Queue notes\nIntro.", title: "Queue notes", pinned: true, createdAt: 1, updatedAt: 3_000 },
  { id: "n_2", text: "Other\nbody", title: "Other", pinned: false, createdAt: 1, updatedAt: 2_000 },
  { id: "n_old", text: "Old plan\nprivate words", title: "Old plan", pinned: false, createdAt: 1, updatedAt: 5 },
];
const apiMocks = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn(async (): Promise<unknown> => undefined), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => []), revisions: vi.fn(async () => []), restoreRevision: vi.fn() }));
const sdk = vi.hoisted(() => ({
  commands: new Map<string, Handler>(), events: new Map<string, (a: unknown) => void>(), rows: [] as SidebarEntry[], openView: vi.fn(),
  view: { id: "main", instance: "v1", params: {} as Record<string, unknown>, slot: "pane" },
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: sdk.view,
    on: (name: string, fn: (a: unknown) => void) => { sdk.events.set(name, fn); return () => {}; }, handle: () => () => {},
    sidebar: {
      on: (c: string, fn: Handler) => { sdk.commands.set(c, fn); return () => {}; },
      list: async () => structuredClone(sdk.rows),
      // As the host does: a stored owner stays unless another, or "", is given.
      upsert: async (list: SidebarEntry[]) => {
        for (const e of list) {
          const at = sdk.rows.findIndex((r) => r.id === e.id);
          const { ownerInstance = at < 0 ? undefined : sdk.rows[at]?.ownerInstance, ...rest } = e;
          const next = ownerInstance ? { ...rest, ownerInstance } : rest;
          if (at < 0) sdk.rows.push(next); else sdk.rows[at] = next;
        }
        return sdk.rows.length;
      },
      remove: async (ids: string[]) => { sdk.rows = sdk.rows.filter((r) => !ids.includes(r.id)); return 0; },
    },
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: sdk.openView },
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
beforeEach(() => {
  vi.clearAllMocks(); sdk.commands.clear(); sdk.events.clear(); sdk.view.params = {};
  apiMocks.list.mockResolvedValue(NOTES);
  sdk.rows = [{ id: "n_1", kind: "item", title: "Queue notes" }, { id: "n_2", kind: "item", title: "Other" }, { id: "all-notes", kind: "item", title: "All notes" }];
});
afterEach(() => render(null, host));
const tick = async (n = 10) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => { await act(async () => { render(<App />, host); }); await tick(); };
const command = async (c: string, args: Record<string, unknown> = {}) => {
  const fn = sdk.commands.get(c);
  if (!fn) throw new Error(`no ${c} handler`);
  const p = Promise.resolve(fn(args));
  await tick(20);
  return p;
};
const ta = () => host.querySelector<HTMLTextAreaElement>("textarea.body");
const marked = () => sdk.rows.filter((r) => r.state?.active).map((r) => [r.id, r.ownerInstance]);
/** Type words that will not save. */
const typeUnsaved = async () => {
  apiMocks.update.mockRejectedValue(new Error("disk full"));
  const box = ta();
  if (!box) throw new Error("no note is open");
  await act(async () => { box.value = "Words not saved"; box.dispatchEvent(new Event("input", { bubbles: true })); });
};

it("marks the open note, moves the mark with it, and gives an old note a row only while it is open", async () => {
  await mount();
  expect(marked()).toEqual([]);
  expect(await command("activate", { id: "n_1" })).toEqual({ opened: true });
  expect(marked()).toEqual([["n_1", "v1"]]);
  expect(await command("activate", { id: "n_old" })).toEqual({ opened: true });
  expect(marked()).toEqual([["n_old", "v1"]]);
  expect(sdk.rows.map((r) => r.id)).toEqual(["n_1", "n_2", "n_old", "all-notes"]);
  expect(JSON.stringify(sdk.rows)).not.toContain("private words");
  expect(await command("activate", { id: "n_2" })).toEqual({ opened: true });
  expect(marked()).toEqual([["n_2", "v1"]]);
  expect(sdk.rows.some((r) => r.id === "n_old")).toBe(false);
});

it("a row, the plus and All notes open another view while words here would not save", async () => {
  await mount();
  await command("activate", { id: "n_1" });
  await typeUnsaved();
  expect(await command("activate", { id: "n_2" })).toEqual({ another: { noteId: "n_2" } });
  expect(await command("activate", { id: "all-notes" })).toEqual({ another: {} });
  expect(await command("create")).toEqual({ another: { fresh: true } });
  expect(await command("activate", { id: "n_1" })).toEqual({ opened: true });
  expect(ta()?.value).toBe("Words not saved");
  await act(async () => { sdk.events.get("command")?.({ name: "view.params", args: { noteId: "n_2", rename: true } }); });
  await tick();
  expect(sdk.openView).toHaveBeenCalledWith({ app: "dev.mini.notes", view: "main", newInstance: true, params: { noteId: "n_2", rename: true } });
  expect(ta()?.value).toBe("Words not saved");
});

it("closes an open-only row with its note, and keeps both while words would not save", async () => {
  await mount();
  await command("activate", { id: "n_old" });
  await typeUnsaved();
  expect(await command("close", { id: "n_old" })).toEqual({ closed: false });
  expect(marked()).toEqual([["n_old", "v1"]]);
  expect(ta()?.value).toBe("Words not saved");
  apiMocks.update.mockImplementation(async (id: string, p: { text: string }) => ({ id, text: p.text, title: p.text, pinned: false, createdAt: 1, updatedAt: 9 }));
  expect(await command("close", { id: "n_old" })).toEqual({ closed: true });
  expect(sdk.rows.map((r) => r.id)).toEqual(["n_1", "n_2", "all-notes"]);
  expect(ta()).toBeNull();
});

it("All notes closes the note and lists every note; the plus starts one", async () => {
  await mount();
  await command("activate", { id: "n_1" });
  expect(await command("activate", { id: "all-notes" })).toEqual({ opened: true });
  expect(ta()).toBeNull();
  expect(marked()).toEqual([]);
  expect(await command("create")).toEqual({ ok: true });
  expect(ta()?.value).toBe("");
});

it("Rename… asks for the note in front, and there its title is selected", async () => {
  await mount();
  expect(await command("action", { id: "n_1", action: "rename" })).toEqual({ done: true });
  expect(sdk.openView).toHaveBeenCalledWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n_1", rename: true } });
  await act(async () => { sdk.events.get("command")?.({ name: "view.params", args: { noteId: "n_1", rename: true } }); });
  await new Promise((r) => setTimeout(r, 60)); await tick();
  const box = ta();
  expect(box?.value.slice(box.selectionStart, box.selectionEnd)).toBe("Queue notes");
});

it("a view let go to save memory leaves its row unmarked; back in front it marks its note again", async () => {
  await mount();
  await command("activate", { id: "n_old" });
  sdk.events.get("lifecycle")?.({ state: "discarding" });
  await tick();
  expect(marked()).toEqual([]);
  expect(sdk.rows.some((r) => r.id === "n_old")).toBe(true);
  sdk.events.get("lifecycle")?.({ state: "active" });
  await tick();
  expect(marked()).toEqual([["n_old", "v1"]]);
});

it("a note made elsewhere joins the list on screen, and the open note's own saves do not read it again", async () => {
  await mount();
  await command("activate", { id: "n_1" });
  apiMocks.list.mockClear();
  const say = (key: string, workspace = "local:ws_1") => act(async () => { sdk.events.get("storage.changed")?.({ workspace, key }); await new Promise((r) => setTimeout(r, 350)); });
  await say("note:n_1");
  await say("prefs");
  await say("note:n_new", "local:ws_2");
  expect(apiMocks.list).not.toHaveBeenCalled();
  apiMocks.list.mockResolvedValue([...NOTES, { id: "n_new", text: "From the Agent", title: "From the Agent", pinned: false, createdAt: 9, updatedAt: 9_000 }]);
  await say("note:n_new");
  expect(apiMocks.list).toHaveBeenCalledTimes(1);
  expect(host.textContent).toContain("From the Agent");
});

it("the open note shows a line added elsewhere, and never over what the person has typed and not saved yet", async () => {
  await mount();
  await command("activate", { id: "n_1" });
  const words = () => host.querySelector("textarea")?.value;
  const added = (text: string) => { apiMocks.list.mockResolvedValue(NOTES.map((n) => (n.id === "n_1" ? { ...n, text, updatedAt: n.updatedAt + 1 } : n))); };
  added("# Queue notes\nIntro.\n- Launch post");
  await act(async () => { sdk.events.get("visibility")?.(true); });
  await tick();
  expect(words()).toBe("# Queue notes\nIntro.\n- Launch post");
  expect(apiMocks.update).not.toHaveBeenCalled();
  // On screen beside the app that added it: that one note is read, not the list.
  apiMocks.list.mockClear();
  apiMocks.get.mockResolvedValue({ ...NOTES[0], text: "# Queue notes\nIntro.\n- Launch post\n- Budget", updatedAt: 4_000 });
  await act(async () => { sdk.events.get("storage.changed")?.({ workspace: "local:ws_1", key: "note:n_1" }); await new Promise((r) => setTimeout(r, 350)); });
  expect(words()).toContain("- Budget");
  expect(apiMocks.list).not.toHaveBeenCalled();
  apiMocks.update.mockReturnValue(new Promise(() => {}));
  const box = host.querySelector("textarea");
  if (!box) throw new Error("no editor");
  await act(async () => { box.value = "Mine"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  added("# Queue notes\nTheirs");
  await act(async () => { sdk.events.get("visibility")?.(true); sdk.events.get("storage.changed")?.({ workspace: "local:ws_1", key: "note:n_1" }); await new Promise((r) => setTimeout(r, 350)); });
  await tick();
  expect(words()).toBe("Mine");
});
