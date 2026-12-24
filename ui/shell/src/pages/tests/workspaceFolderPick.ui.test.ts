// @vitest-environment happy-dom
// Settings › Workspaces opened by an app's "Choose folder" (Files with no folder, APP-FILES-07): params
// {edit: <workspace id>, focus: "folder"} open that workspace's dialog on its folder field, once per press.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { refreshContexts } from "../../state";
import { Workspaces } from "../settings/Workspaces";
import { folderPickFrom } from "../settings/workspacesLogic";

let root: HTMLDivElement;
let local: { id: string; name: string; folder?: string }[];
let accounts: unknown[];
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  local = [{ id: "local:ws_1", name: "Personal" }, { id: "local:ws_2", name: "Ferry notes" }];
  accounts = [];
  vi.stubGlobal("fetch", vi.fn((url: string) => (String(url).includes("/api/v1/apps")
    ? Promise.resolve(new Response("[]", { status: 200, headers: { "content-type": "application/json" } }))
    : Promise.reject(new TypeError("Failed to fetch")))));
  vi.stubGlobal("WebSocket", class { close() {} });
  vi.spyOn(api, "contexts").mockImplementation(async () => ({ local, accounts, active: { workspace: "local:ws_2" } }) as never);
  vi.spyOn(api, "apps").mockResolvedValue([]);
  vi.spyOn(api, "requests").mockResolvedValue([] as never);
  vi.spyOn(api, "sessions").mockResolvedValue([] as never);
  vi.spyOn(api, "updateLocalWorkspace").mockImplementation(async (id, patch) => {
    local = local.map((w) => (w.id === id ? { ...w, ...patch, folder: patch.folder ?? undefined } : w));
    return {} as never;
  });
});
afterEach(() => {
  render(null, root); root.remove(); document.body.innerHTML = "";
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 15)); }); };
const dialog = () => document.querySelector('[role="dialog"]');
const folderInput = () => {
  const label = [...document.querySelectorAll("label")].find((l) => l.textContent?.includes("Folder"));
  const input = label ? document.getElementById(label.htmlFor) : null;
  if (!(input instanceof HTMLInputElement)) throw new Error("Missing field: Folder");
  return input;
};
const button = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const press = async (text: string) => {
  const b = button(text);
  expect(b).toBeTruthy();
  await act(async () => { b?.click(); });
};
async function open(params: Record<string, unknown> | undefined, toast = vi.fn()) {
  await refreshContexts();
  await act(() => { render(h(Workspaces, { toast, navigate: () => {}, openApp: () => {}, params } as never), root); });
  await settle();
  return toast;
}

describe("folderPickFrom", () => {
  it("reads an app's folder pick and ignores everything else", () => {
    expect(folderPickFrom({ section: "workspaces", edit: "local:ws_1", focus: "folder", n: 3 })).toEqual({ workspace: "local:ws_1", folder: true, key: "local:ws_1|folder|3" });
    expect(folderPickFrom({ edit: "local:ws_1" })).toMatchObject({ workspace: "local:ws_1", folder: false });
    expect(folderPickFrom({ section: "workspaces" })).toBeNull();
    expect(folderPickFrom({ edit: 4 })).toBeNull();
    expect(folderPickFrom({ edit: "" })).toBeNull();
    expect(folderPickFrom({ edit: "x".repeat(201) })).toBeNull();
    expect(folderPickFrom(undefined)).toBeNull();
  });
});

describe("Settings › Accounts › Workspaces, opened by Choose folder", () => {
  it("opens the named workspace on its folder field", async () => {
    await open({ section: "workspaces", edit: "local:ws_2", focus: "folder", n: 1 });
    expect(dialog()?.textContent).toContain("Choose a folder for Ferry notes");
    expect(document.activeElement).toBe(folderInput());
  });

  it("asks for the folder alone, and says so when there is none yet", async () => {
    await open({ section: "workspaces", edit: "local:ws_2", focus: "folder", n: 1 });
    expect(dialog()?.querySelectorAll("input")).toHaveLength(1);
    await press("Save");
    expect(dialog()?.textContent).toContain("Choose a folder first.");
    expect(api.updateLocalWorkspace).not.toHaveBeenCalled();
    await act(() => { const i = folderInput(); i.value = "~/harbour"; i.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(dialog()?.textContent).not.toContain("Choose a folder first.");
  });

  it("saves the folder with the workspace's own update and says so", async () => {
    const toast = await open({ section: "workspaces", edit: "local:ws_2", focus: "folder", n: 1 });
    await act(() => { const i = folderInput(); i.value = "~/harbour"; i.dispatchEvent(new Event("input", { bubbles: true })); });
    await press("Save");
    await settle();
    expect(api.updateLocalWorkspace).toHaveBeenCalledWith("local:ws_2", { name: "Ferry notes", folder: "~/harbour" });
    expect(toast).toHaveBeenCalledWith("Folder set for Ferry notes");
    expect(dialog()).toBeNull();
  });

  describe("Browse", () => {
    type Win = { __MINI__?: unknown; ipc?: unknown; __MINI_SHELL__?: { folderPicked?: (m: unknown) => boolean } };
    const w = window as unknown as Win;
    const sent: { type: string; id: string }[] = [];
    const desktop = (pickFolder: boolean) => {
      w.__MINI__ = { desktop: true, pickFolder };
      w.ipc = { postMessage: (s: string) => { const m = JSON.parse(s); if (m.type === "folder.pick") sent.push(m); } };
      w.__MINI_SHELL__ = {};
    };
    const answer = async (path: string | null, id = sent.at(-1)?.id) => { await act(async () => { w.__MINI_SHELL__?.folderPicked?.({ id, path }); }); };
    beforeEach(() => { sent.length = 0; });
    afterEach(() => { delete w.__MINI__; delete w.ipc; delete w.__MINI_SHELL__; });

    it("puts the picked folder in the field, and Mini gets it only on Save", async () => {
      desktop(true);
      await open({ section: "workspaces", edit: "local:ws_2", focus: "folder", n: 1 });
      await press("Browse…");
      expect(sent).toHaveLength(1);
      expect(button("Browse…")?.disabled).toBe(true);
      await answer("/home/asha/Harbour papers");
      expect(folderInput().value).toBe("/home/asha/Harbour papers");
      expect(api.updateLocalWorkspace).not.toHaveBeenCalled();
      // Typing still works after a pick.
      await act(() => { const i = folderInput(); i.value = "~/harbour"; i.dispatchEvent(new Event("input", { bubbles: true })); });
      await press("Save");
      await settle();
      expect(api.updateLocalWorkspace).toHaveBeenCalledWith("local:ws_2", { name: "Ferry notes", folder: "~/harbour" });
    });

    it("leaves the field as it was on Cancel, and takes no answer it did not ask for", async () => {
      desktop(true);
      local = [{ id: "local:ws_2", name: "Ferry notes", folder: "/harbour" }];
      await open({ section: "workspaces", edit: "local:ws_2", focus: "folder", n: 1 });
      await press("Browse…");
      await answer("/etc", "folder_someone_else");
      expect(folderInput().value).toBe("/harbour");
      await answer(null);
      expect(folderInput().value).toBe("/harbour");
      expect(button("Browse…")?.disabled).toBe(false);
      await answer("/etc");
      expect(folderInput().value).toBe("/harbour");
    });

    it("is not offered where there is no folder dialog: a web browser, or another computer's Mini", async () => {
      await open({ section: "workspaces", edit: "local:ws_2", focus: "folder", n: 1 });
      expect(button("Browse…")).toBeUndefined();
      render(null, root);
      desktop(false);
      await open({ section: "workspaces", edit: "local:ws_2", focus: "folder", n: 2 });
      expect(button("Browse…")).toBeUndefined();
      expect(folderInput()).toBeTruthy();
    });
  });

  it("keeps a closed dialog closed, and opens nothing for an unknown workspace", async () => {
    await open({ section: "workspaces", edit: "local:ws_2", focus: "folder", n: 1 });
    await press("Cancel");
    await settle();
    expect(dialog()).toBeNull();
    render(null, root);
    await open({ section: "workspaces", edit: "acct/general", focus: "folder", n: 2 });
    expect(dialog()).toBeNull();
  });

  it("opens a team workspace's folder on this computer, and saves and clears it", async () => {
    const team = (folder?: string) => [{ id: "acct1", portalUrl: "https://portal.test", user: { id: "u1", email: "", name: "A" },
      orgs: [{ id: "org1", name: "Acme", role: "member", workspaces: [{ id: "acct1/w1", name: "Eng", role: "member", projects: [], folder }] }] }];
    accounts = team();
    const set = vi.spyOn(api, "setTeamFolder").mockImplementation(async (c, folder) => { accounts = team(folder ?? undefined); return { workspace: c.workspace, folder }; });
    const toast = await open({ section: "workspaces", edit: "acct1/w1", focus: "folder", n: 1 });
    expect(dialog()?.textContent).toContain("Choose a folder for Eng");
    const type = (v: string) => act(() => { const i = folderInput(); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); });
    await type("projects");
    await press("Save");
    expect(set).not.toHaveBeenCalled();
    await type("~/eng");
    await press("Save");
    await settle();
    const context = { account: "acct1", org: "org1", workspace: "acct1/w1" };
    expect(set).toHaveBeenLastCalledWith(context, "~/eng");
    expect(toast).toHaveBeenCalledWith("Folder set for Eng");
    expect(document.querySelector('[data-setting="team-folder-acct1/w1"]')?.textContent).toContain("~/eng");
    await press("Change");
    await type("");
    await press("Save");
    await settle();
    expect(set).toHaveBeenLastCalledWith(context, null);
  });

  it("takes a personal workspace's folder away when the field is emptied", async () => {
    local = [{ id: "local:ws_2", name: "Ferry notes", folder: "/harbour" }];
    await open({ section: "workspaces", edit: "local:ws_2", focus: "folder", n: 1 });
    await act(() => { const i = folderInput(); i.value = ""; i.dispatchEvent(new Event("input", { bubbles: true })); });
    await press("Save");
    await settle();
    expect(api.updateLocalWorkspace).toHaveBeenCalledWith("local:ws_2", { name: "Ferry notes", folder: null });
  });

  it("opens as before without a pick", async () => {
    await open({ section: "workspaces" });
    expect(dialog()).toBeNull();
    expect(document.body.textContent).toContain("Ferry notes");
  });
});
