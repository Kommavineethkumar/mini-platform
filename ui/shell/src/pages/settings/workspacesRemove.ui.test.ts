// @vitest-environment happy-dom
// Flow ACC-08 (start.html#flow=ACC-08): Settings › Workspaces › Remove… asks what happens to the workspace's data. "Keep"
// (the default) copies its name, folder and layout to this device before the host removes it, offers Undo, and lists it under
// "Removed, kept on this computer" with Add back; "Delete" needs its name typed, and keeps nothing. Both go through the host's own
// DELETE, which never touches files in the folder. A fake host stands in for the API.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Context, Layout } from "@mini/types";
import { contexts, layout, toasts } from "../../state/store";
import { fromLayout } from "../../state/layout";
import { KEPT_KEY, keptWorkspaces, reloadKeptForTests } from "../../state/keptWorkspacesStore";
import { readReceipt } from "../../state/receiptSources";
import { Workspaces } from "./Workspaces";

type Ws = { id: string; name: string; folder?: string; created: number };
const host = vi.hoisted(() => ({
  local: [] as Ws[], active: "", layouts: new Map<string, unknown>(), folders: new Set<string>(), seq: 0,
  failDelete: false, calls: [] as string[],
}));
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  const tree = () => ({ local: host.local.map(({ id, name, folder }) => ({ id, name, ...(folder ? { folder } : {}) })), accounts: [], active: { workspace: host.active } });
  return {
    ...m,
    api: {
      ...m.api,
      coreSettings: async () => ({}), saveCoreSettings: async () => ({}), iconUrl: () => "", apps: async () => [], requests: async () => [], sessions: async () => [],
      contexts: async () => tree(), shellApps: async () => [],
      setActive: async (c: Context) => { host.calls.push(`active ${c.workspace}`); host.active = c.workspace; return c; },
      layout: async (ws: string) => (host.layouts.get(ws) ?? null),
      saveLayout: async (ws: string, l: unknown) => { host.calls.push(`layout ${ws}`); host.layouts.set(ws, l); return {}; },
      deleteLocalWorkspace: async (id: string) => {
        host.calls.push(`delete ${id}`);
        if (host.failDelete) throw new m.HostError(409, { code: "conflict", message: "You need at least one workspace." } as never);
        host.local = host.local.filter((w) => w.id !== id);
        host.layouts.delete(id);
        if (host.active === id) host.active = host.local[0]?.id ?? "";
        return {};
      },
      createLocalWorkspace: async (name: string, folder?: string) => {
        host.calls.push(`create ${name}${folder ? ` ${folder}` : ""}`);
        if (folder && !host.folders.has(folder)) throw new m.HostError(400, { code: "invalid_input", message: "Folder does not exist." } as never);
        const w = { id: `local:ws_${++host.seq}`, name, ...(folder ? { folder } : {}), created: host.seq };
        host.local.push(w);
        return w;
      },
    },
  };
});

let root: HTMLElement;
const toast = vi.fn();
const flush = async (n = 8) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 1)); }); };
const mount = async () => { await act(async () => { render(h(Workspaces, { navigate: vi.fn(), openApp: vi.fn(), toast } as never), root); }); await flush(); };
function must<T>(v: T | null | undefined, what: string): T { if (v == null) throw new Error(`missing: ${what}`); return v; }
const q = <T extends Element = HTMLElement>(sel: string, what: string) => must(document.querySelector<T & Element>(sel), what) as unknown as T;
const button = (text: string, scope: ParentNode = document) => must([...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text), `button ${text}`);
const click = async (el: HTMLElement) => { await act(async () => { el.click(); }); await flush(); };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const openRemove = async (name: string) => {
  await click(q(`[aria-label="Workspace ${name}"]`, `the menu of ${name}`));
  await click(button("Remove…"));
};
const type = async (el: HTMLInputElement, v: string) => { await act(async () => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(2); };
const lastToast = () => toast.mock.calls.at(-1) as [string, { label: string; run: () => void } | undefined, string | undefined];
const RECIPES_LAYOUT: Layout = { mode: "1", panes: [{ id: "v1", appId: "dev.mini.notes", viewId: "main", slot: "pane" }], dock: null, sidebarPanel: null } as never;
const OPEN_LAYOUT: Layout = { mode: "1", panes: [{ id: "v9", appId: "dev.mini.browser", viewId: "main", slot: "pane" }], dock: null, sidebarPanel: null } as never;

beforeEach(async () => {
  localStorage.clear();
  reloadKeptForTests();
  host.local = [{ id: "local:ws_a", name: "Personal", folder: "/Users/ana/Mini/Personal", created: 1 }, { id: "local:ws_b", name: "Recipes", folder: "/Users/ana/Mini/Recipes", created: 2 }];
  host.active = "local:ws_a"; host.seq = 10; host.failDelete = false; host.calls = [];
  host.folders = new Set(["/Users/ana/Mini/Personal", "/Users/ana/Mini/Recipes"]);
  host.layouts = new Map<string, unknown>([["local:ws_b", RECIPES_LAYOUT]]);
  contexts.value = { local: host.local.map(({ id, name, folder }) => ({ id, name, folder })), accounts: [], active: { workspace: host.active } } as never;
  layout.value = { mode: 1, items: [] };
  toasts.value = [];
  toast.mockClear();
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); contexts.value = null; toasts.value = []; });

describe("the remove step (ACC-08)", () => {
  it("offers keep (chosen) and delete, each with a plain sentence, and says what neither does", async () => {
    await mount();
    await openRemove("Recipes");
    const d = must(dialog(), "the dialog");
    expect(d.textContent).toContain("Remove “Recipes”?");
    expect(d.textContent).toContain("Choose what happens to its data.");
    const group = must(d.querySelector('[role="radiogroup"]'), "the choices");
    expect(group.getAttribute("aria-label")).toBe("What happens to its data");
    const radios = [...group.querySelectorAll('[role="radio"]')];
    expect(radios.map((r) => r.textContent)).toEqual([
      "Remove it, keep its dataMini keeps its name, folder and layout on this computer, so you can add it back in Settings › Accounts › Workspaces.",
      "Remove it and delete its dataIts layout is deleted and it cannot be added back.",
    ]);
    expect(radios.map((r) => r.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    expect(d.textContent).toContain("Either way, files in its folder are not touched, and apps installed only for this workspace are uninstalled (their own data stays).");
    expect(button("Remove workspace", d).disabled).toBe(false);
  });

  it("keep: copies its name, folder and layout here first, removes it on the host, and lists it with Add back", async () => {
    await mount();
    await openRemove("Recipes");
    await click(button("Remove workspace", must(dialog(), "dialog")));
    expect(host.calls).toEqual(["delete local:ws_b"]);
    expect(dialog()).toBeNull();
    expect(keptWorkspaces.value).toHaveLength(1);
    const kept = keptWorkspaces.value[0];
    expect(kept).toMatchObject({ was: "local:ws_b", name: "Recipes", folder: "/Users/ana/Mini/Recipes", layout: RECIPES_LAYOUT });
    expect(JSON.parse(must(localStorage.getItem(KEPT_KEY), "the stored list"))[0].name).toBe("Recipes");
    const [text, action] = lastToast();
    expect(text).toBe("Removed “Recipes”. Its data is kept on this computer.");
    expect(action?.label).toBe("Undo");
    const group = q('[data-setting="kept-workspaces"]', "the kept group");
    expect(group.textContent).toContain("Removed, kept on this computer");
    expect(group.textContent).toContain("Recipes");
    expect(group.textContent).toContain("Removed today · /Users/ana/Mini/Recipes");
    expect(document.querySelector('[data-setting="workspace-local:ws_b"]')).toBeNull();
  });

  it("Undo adds it back at once with its folder and layout", async () => {
    await mount();
    await openRemove("Recipes");
    await click(button("Remove workspace", must(dialog(), "dialog")));
    await act(async () => { lastToast()[1]?.run(); });
    await flush();
    const back = must(host.local.find((w) => w.name === "Recipes"), "Recipes back on the host");
    expect(back.id).not.toBe("local:ws_b");
    expect(back.folder).toBe("/Users/ana/Mini/Recipes");
    expect(host.layouts.get(back.id)).toEqual(RECIPES_LAYOUT);
    expect(keptWorkspaces.value).toEqual([]);
    expect(lastToast()[0]).toBe("Added back “Recipes”.");
    expect(document.querySelector('[data-setting="kept-workspaces"]')).toBeNull();
    expect(host.active).toBe("local:ws_a");
  });

  it("removing the open workspace keeps the layout on screen, opens the next one, and Undo opens it again", async () => {
    host.active = "local:ws_b";
    contexts.value = { ...contexts.value, active: { workspace: "local:ws_b" } } as never;
    layout.value = fromLayout(OPEN_LAYOUT);
    await mount();
    await openRemove("Recipes");
    await click(button("Remove workspace", must(dialog(), "dialog")));
    expect(keptWorkspaces.value[0].layout).toMatchObject({ panes: [{ appId: "dev.mini.browser" }] });
    expect(host.active).toBe("local:ws_a");
    await act(async () => { lastToast()[1]?.run(); });
    await flush();
    const back = must(host.local.find((w) => w.name === "Recipes"), "Recipes back");
    expect(host.active).toBe(back.id);
    expect(lastToast()[0]).toBe("Added back “Recipes”.");
  });

  it("delete: needs the name typed, then removes it and keeps nothing", async () => {
    await mount();
    await openRemove("Recipes");
    const d = must(dialog(), "dialog");
    await click(must(d.querySelector<HTMLElement>('[data-name="remove-delete"]'), "the delete choice"));
    const confirm = button("Remove and delete data", d);
    expect(confirm.disabled).toBe(true);
    const field = must(d.querySelector<HTMLInputElement>("input"), "the name field");
    expect(d.textContent).toContain("Type “Recipes” to delete its data");
    expect(d.textContent).toContain("This cannot be undone.");
    await type(field, "recipes");
    expect(confirm.disabled).toBe(true);
    await click(confirm);
    expect(host.calls).toEqual([]);
    await type(field, "Recipes");
    expect(confirm.disabled).toBe(false);
    await click(confirm);
    expect(host.calls).toEqual(["delete local:ws_b"]);
    expect(keptWorkspaces.value).toEqual([]);
    expect(localStorage.getItem(KEPT_KEY)).toBeNull();
    expect(lastToast()).toEqual(["Removed “Recipes” and deleted its data."]);
    expect(document.querySelector('[data-setting="kept-workspaces"]')).toBeNull();
  });

  it("a removal the host refuses keeps no copy and says why in the dialog", async () => {
    host.failDelete = true;
    await mount();
    await openRemove("Recipes");
    await click(button("Remove workspace", must(dialog(), "dialog")));
    expect(must(dialog(), "the dialog, still open").textContent).toContain("You need at least one workspace.");
    expect(keptWorkspaces.value).toEqual([]);
    expect(localStorage.getItem(KEPT_KEY)).toBeNull();
    expect(toast).not.toHaveBeenCalled();
  });

  it("the only personal workspace cannot be removed", async () => {
    host.local = [host.local[0]];
    contexts.value = { local: [{ id: "local:ws_a", name: "Personal" }], accounts: [], active: { workspace: "local:ws_a" } } as never;
    await mount();
    await openRemove("Personal");
    const d = must(dialog(), "dialog");
    expect(d.textContent).toContain("It is your only personal workspace, so it cannot be removed. Create another first.");
    expect(d.querySelector('[role="radiogroup"]')).toBeNull();
    expect(button("Remove workspace", d).disabled).toBe(true);
  });
});

describe("Removed, kept on this computer", () => {
  const seedKept = (extra: Record<string, unknown> = {}) => {
    localStorage.setItem(KEPT_KEY, JSON.stringify([{ key: "local:ws_old@5", was: "local:ws_old", name: "Garden", folder: "/Users/ana/Mini/Garden", layout: RECIPES_LAYOUT, removedAt: Date.now() - 2 * 86_400_000, ...extra }]));
    reloadKeptForTests();
  };

  it("Add back makes it a workspace again and offers to open it", async () => {
    host.folders.add("/Users/ana/Mini/Garden");
    seedKept();
    await mount();
    await click(button("Add back", q('[data-setting="kept-workspaces"]', "the kept group")));
    const back = must(host.local.find((w) => w.name === "Garden"), "Garden on the host");
    expect(back.folder).toBe("/Users/ana/Mini/Garden");
    expect(host.layouts.get(back.id)).toEqual(RECIPES_LAYOUT);
    const [text, action] = lastToast();
    expect(text).toBe("Added back “Garden”.");
    expect(action?.label).toBe("Open");
    await act(async () => { action?.run(); });
    await flush();
    expect(host.active).toBe(back.id);
  });

  it("a taken name is numbered and a folder that is gone is left out, both said", async () => {
    host.local.push({ id: "local:ws_c", name: "garden", created: 3 });
    contexts.value = { ...contexts.value, local: host.local.map(({ id, name }) => ({ id, name })) } as never;
    seedKept();
    await mount();
    await click(button("Add back", q('[data-setting="kept-workspaces"]', "the kept group")));
    expect(host.calls).toEqual(["create Garden 2 /Users/ana/Mini/Garden", "create Garden 2", "layout local:ws_11"]);
    expect(lastToast()[0]).toBe("Added back “Garden” as “Garden 2”, since that name is taken. Its folder /Users/ana/Mini/Garden is not there any more, so it has no folder.");
  });

  it("Forget it drops the copy, with Undo", async () => {
    seedKept();
    await mount();
    await click(q('[aria-label="Removed workspace Garden"]', "the kept row's menu"));
    await click(button("Forget it"));
    expect(keptWorkspaces.value).toEqual([]);
    expect(document.querySelector('[data-setting="kept-workspaces"]')).toBeNull();
    const [text, action] = lastToast();
    expect(text).toBe("Forgot “Garden”. It cannot be added back now.");
    await act(async () => { action?.run(); });
    await flush();
    expect(keptWorkspaces.value.map((e) => e.name)).toEqual(["Garden"]);
    expect(host.calls).toEqual([]);
  });

  it("is on the data receipt while anything is kept, and its Forget empties it", async () => {
    seedKept();
    const r = await readReceipt();
    const line = must(r.lines.find((l) => l.id === "removed-workspaces"), "the receipt line");
    expect(line).toMatchObject({ label: "Removed workspaces kept to add back", count: 1, keepsFor: "until you add them back or delete them" });
    await line.forget?.();
    expect(keptWorkspaces.value).toEqual([]);
    expect((await readReceipt()).lines.find((l) => l.id === "removed-workspaces")).toBeUndefined();
  });
});
