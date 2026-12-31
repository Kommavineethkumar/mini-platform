// @vitest-environment happy-dom
// The workspace menu renames or removes the open personal workspace, with the dialogs Settings › Workspaces has. A team's
// workspace is managed by its organisation, and the only personal one cannot be removed, so neither offers what it cannot do.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { contexts, layout, toasts } from "../../state/store";
import { fromLayout } from "../../state/layout";
import { keptWorkspaces, reloadKeptForTests } from "../../state/keptWorkspacesStore";
import { workspaceEdit } from "../../state/workspaceEdit";
import { WorkspaceEditDialog } from "../../pages/settings/Workspaces";
import { WorkspaceMenu } from "./WorkspaceMenu";

type Ws = { id: string; name: string; folder?: string };
const host = vi.hoisted(() => ({ local: [] as Ws[], active: "", calls: [] as string[] }));
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return {
    ...m,
    api: {
      ...m.api,
      coreSettings: async () => ({}), saveCoreSettings: async () => ({}), iconUrl: () => "", apps: async () => [], requests: async () => [], sessions: async () => [],
      shellApps: async () => [], layout: async () => null, saveLayout: async () => ({}),
      contexts: async () => ({ local: host.local.map((w) => ({ ...w })), accounts: [], active: { workspace: host.active } }),
      setActive: async (c: { workspace: string }) => { host.active = c.workspace; return c; },
      updateLocalWorkspace: async (id: string, b: { name: string; folder?: string | null }) => {
        host.calls.push(`update ${id} ${JSON.stringify(b)}`);
        host.local = host.local.map((w) => (w.id === id ? { ...w, name: b.name } : w));
        return {};
      },
      deleteLocalWorkspace: async (id: string) => {
        host.calls.push(`delete ${id}`);
        host.local = host.local.filter((w) => w.id !== id);
        if (host.active === id) host.active = host.local[0]?.id ?? "";
        return {};
      },
    },
  };
});

const TEAM = { id: "acct", user: { id: "u", email: "ana@fieldwork.test", name: "Ana" }, orgs: [{ id: "org", name: "Fieldwork Studio", role: "member", workspaces: [{ id: "ws-c", name: "Brand site", projects: [] }] }] };
let root: HTMLElement, over: HTMLElement;
const flush = async (n = 8) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 1)); }); };
function must<T>(v: T | null | undefined, what: string): T { if (v == null) throw new Error(`missing: ${what}`); return v; }
const item = (text: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent === text);
const button = (text: string) => must([...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === text), `button ${text}`);
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"],[role="alertdialog"]');
const close = vi.fn(() => { render(null, root); });
const menu = () => act(() => { render(h(WorkspaceMenu, { x: 0, y: 0, onClose: close }), root); });
/** Press a row of the menu, then show what the frame's overlay host shows for it. */
const press = async (text: string) => {
  await act(async () => { must(item(text), text).click(); });
  await act(async () => { render(workspaceEdit.value ? h(WorkspaceEditDialog, {}) : null, over); });
  await flush();
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("mini.firstRunSeen", "true");
  reloadKeptForTests();
  host.local = [{ id: "ws-a", name: "Personal" }, { id: "ws-b", name: "Recipes", folder: "/home/ana/recipes" }];
  host.active = "ws-b"; host.calls = [];
  contexts.value = { local: host.local, accounts: [], active: { workspace: "ws-b" } } as never;
  layout.value = fromLayout(null as never);
  toasts.value = []; workspaceEdit.value = null; close.mockClear();
  root = document.body.appendChild(document.createElement("div"));
  over = document.body.appendChild(document.createElement("div"));
});
afterEach(() => { act(() => { render(null, root); render(null, over); }); root.remove(); over.remove(); contexts.value = null; toasts.value = []; workspaceEdit.value = null; });

describe("renaming and removing from the workspace menu", () => {
  it("renames the open workspace and keeps its folder", async () => {
    menu();
    await press("Rename this workspace…");
    expect(close).toHaveBeenCalledTimes(1);
    const name = must(dialog()?.querySelector("input"), "the name field");
    expect(name.value).toBe("Recipes");
    await act(async () => { name.value = "Cooking"; name.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { button("Save").click(); });
    await flush();
    expect(host.calls).toEqual(['update ws-b {"name":"Cooking","folder":"/home/ana/recipes"}']);
    expect(workspaceEdit.value).toBeNull();
    expect(contexts.value?.local.map((w) => w.name)).toEqual(["Personal", "Cooking"]);
    expect(toasts.value.map((t) => t.text)).toContain("Workspace updated");
  });

  it("removes the open workspace after asking, keeps its data, and offers Undo", async () => {
    menu();
    await press("Remove this workspace…");
    expect(dialog()?.textContent).toContain("Remove “Recipes”?");
    expect(host.calls).toEqual([]);
    await act(async () => { button("Remove workspace").click(); });
    await flush();
    expect(host.calls).toEqual(["delete ws-b"]);
    expect(workspaceEdit.value).toBeNull();
    expect(contexts.value?.active.workspace).toBe("ws-a");
    expect(keptWorkspaces.value.map((k) => k.name)).toEqual(["Recipes"]);
    expect(toasts.value.some((t) => t.action === "Undo")).toBe(true);
  });

  it("goes back to the workspace used before the one removed, not to the first in the list", async () => {
    host.local = [{ id: "ws-a", name: "Personal" }, { id: "ws-b", name: "Recipes" }, { id: "ws-d", name: "Garden" }];
    const at = (workspace: string) => { host.active = workspace; contexts.value = { local: host.local, accounts: [], active: { workspace } } as never; };
    at("ws-d"); at("ws-b");
    menu();
    await press("Remove this workspace…");
    await act(async () => { button("Remove workspace").click(); });
    await flush();
    expect(contexts.value?.active.workspace).toBe("ws-d");
    expect(host.active).toBe("ws-d");
  });

  it("removes nothing when the dialog is cancelled", async () => {
    menu();
    await press("Remove this workspace…");
    await act(async () => { button("Cancel").click(); });
    expect(host.calls).toEqual([]);
    expect(workspaceEdit.value).toBeNull();
  });

  it("does not offer Remove for the only personal workspace", () => {
    contexts.value = { local: [{ id: "ws-a", name: "Personal" }], accounts: [TEAM], active: { workspace: "ws-a" } } as never;
    menu();
    expect(item("Rename this workspace…")).toBeTruthy();
    expect(item("Remove this workspace…")).toBeUndefined();
  });

  it("offers neither in a team's workspace", () => {
    contexts.value = { local: host.local, accounts: [TEAM], active: { account: "acct", org: "org", workspace: "ws-c" } } as never;
    menu();
    expect(item("Rename this workspace…")).toBeUndefined();
    expect(item("Remove this workspace…")).toBeUndefined();
  });
});

describe("a team's account in the workspace menu", () => {
  const heads = (status?: string) => {
    contexts.value = { local: host.local, accounts: [{ ...TEAM, ...(status ? { status } : {}) }], active: { workspace: "ws-b" } } as never;
    menu();
    return document.body.textContent ?? "";
  };
  it("says how it is only when something is wrong with it", () => {
    for (const fine of [undefined, "online", "connected"]) expect(heads(fine)).not.toMatch(/online|connected/i);
    expect(heads("offline")).toContain("Offline");
    expect(heads("signed_out")).toContain("Signed out");
  });
});
