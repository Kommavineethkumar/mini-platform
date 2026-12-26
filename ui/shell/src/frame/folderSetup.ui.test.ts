// @vitest-environment happy-dom
// A workspace with no folder: an app asks, the sheet says where the folder goes before the press, and one press makes it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, HostError } from "../api/client";
import { contexts } from "../state/store";
import { workspaceEdit } from "../state/workspaceEdit";
import { askForFolder, canMakeFolder, folderPlace, folderSetup, openFolderSetup } from "../state/workspaceFolder";
import { FolderSetup } from "./FolderSetup";

type Ws = { id: string; name: string; folder?: string };
let local: Ws[];
let root: HTMLElement;
const MADE = "/home/pat/.mini/workspaces/personal";
const tree = (active: string) => ({ local, accounts: [], active: { workspace: active } }) as never;
const flush = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
const press = async (name: string) => { const b = [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].find((x) => x.textContent?.trim() === name); if (!b) throw new Error(`no "${name}"`); act(() => b.click()); await flush(); };
const ask = (edit: unknown, more = {}) => openFolderSetup({ section: "workspaces", edit, focus: "folder", ...more });

beforeEach(() => {
  local = [{ id: "local:ws_1", name: "Personal" }];
  contexts.value = tree("local:ws_1");
  vi.spyOn(api, "seedPlace").mockImplementation(async (id) => ({ folder: id === "local:ws_1" ? MADE : "/home/pat/.mini/workspaces/garden" }));
  vi.spyOn(api, "contexts").mockImplementation(async () => tree("local:ws_1"));
  vi.stubGlobal("fetch", vi.fn(async () => new Response("[]", { status: 200, headers: { "content-type": "application/json" } })));
  root = document.body.appendChild(document.createElement("div"));
  act(() => render(h(FolderSetup, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); folderSetup.value = null; workspaceEdit.value = null; contexts.value = null; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("asking for a folder", () => {
  it("is over the app for a personal workspace, and Settings for everything else", () => {
    expect(ask("local:ws_1")).toBe(true);
    expect(folderSetup.value).toEqual({ id: "local:ws_1", name: "Personal" });
    folderSetup.value = null;
    for (const p of [undefined, {}, { section: "workspaces" }, { section: "workspaces", edit: "local:ws_1" }, { section: "models", edit: "local:ws_1", focus: "folder" }]) expect(openFolderSetup(p)).toBe(false);
    for (const id of ["acct_1/ws_1", "local:gone", 4]) expect(ask(id)).toBe(false);
    expect(folderSetup.value).toBeNull();
  });

  it("offers each workspace a folder of its own, and asks which one it is where a folder went missing", async () => {
    local = [{ id: "local:ws_1", name: "Personal", folder: MADE }, { id: "local:ws_2", name: "Garden" }];
    contexts.value = tree("local:ws_2");
    expect([canMakeFolder(), canMakeFolder("local:ws_1")]).toEqual([true, false]);
    expect(ask("local:ws_1")).toBe(true);
    expect([folderSetup.value, workspaceEdit.value]).toEqual([null, { id: "local:ws_1", kind: "folder" }]);
    workspaceEdit.value = null;
    act(() => { ask("local:ws_2"); });
    await flush();
    expect(dialog()?.textContent).toContain("A folder for Garden");
    expect(dialog()?.textContent).toContain("~/.mini/workspaces/garden");
  });

  it("names the place as a person reads it, on each system", async () => {
    expect(await folderPlace("local:ws_1")).toBe("~/.mini/workspaces/personal");
    vi.mocked(api.seedPlace).mockResolvedValue({ folder: "C:\\Users\\pat\\AppData\\Mini\\workspaces\\personal" });
    expect(await folderPlace("local:ws_1")).toBe("~\\AppData\\Mini\\workspaces\\personal");
    vi.mocked(api.seedPlace).mockRejectedValue(new Error("offline"));
    expect(await folderPlace("local:ws_1")).toBeNull();
  });
});

describe("the sheet", () => {
  it("makes nothing until its button is pressed, then goes on with what was asked for", async () => {
    const seed = vi.spyOn(api, "seedWorkspace").mockImplementation(async (id) => { local = [{ id, name: "Personal", folder: MADE }]; return local[0] as Ws; });
    const then = vi.fn(() => { expect(contexts.value?.local[0]?.folder).toBe(MADE); });
    act(() => { askForFolder("local:ws_1", then); });
    await flush();
    expect(dialog()?.textContent).toContain("~/.mini/workspaces/personal");
    expect(dialog()?.textContent).toContain("puts two short notes in it");
    expect(document.activeElement?.textContent).toBe("Make a folder for me");
    expect(seed).not.toHaveBeenCalled();
    await press("Make a folder for me");
    expect(seed).toHaveBeenCalledExactlyOnceWith("local:ws_1");
    expect([dialog(), then.mock.calls.length]).toEqual([null, 1]);
  });

  it("stays, and says why, when the folder could not be made", async () => {
    vi.spyOn(api, "seedWorkspace").mockRejectedValue(new HostError(500, { code: "internal", message: "Could not seed workspace: the disk is full" } as never));
    const then = vi.fn();
    act(() => { askForFolder("local:ws_1", then); });
    await flush();
    await press("Make a folder for me");
    expect(dialog()?.querySelector("[role=alert]")).not.toBeNull();
    expect(then).not.toHaveBeenCalled();
  });

  it("hands over to the folder field for a folder the person has", async () => {
    const then = vi.fn();
    act(() => { askForFolder("local:ws_1", then); });
    await flush();
    await press("Use a folder I have");
    expect([folderSetup.value, workspaceEdit.value]).toEqual([null, { id: "local:ws_1", kind: "folder", then }]);
  });
});
