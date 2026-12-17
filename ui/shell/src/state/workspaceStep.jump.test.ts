// @vitest-environment happy-dom
// Jump to workspace N (Ctrl+N on a Mac, Alt+N elsewhere): the Nth workspace of the switcher's order, local first.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import type { Context } from "@mini/types";
import { apps, contexts, layout, toasts } from "./store";
import { goToWorkspace } from "./workspaceStep";
import { jumpedWords, noWorkspaceWords, workspaceGoNumber } from "./workspaceStepModel";

const tree = (ws: string) => ({
  local: [{ id: "ws-a", name: "Personal" }, { id: "ws-b", name: "Atlas" }],
  accounts: [{ id: "acct", user: { id: "u", email: "ana@fieldwork.test", name: "Ana" }, orgs: [{ id: "org", name: "Fieldwork Studio", role: "member", workspaces: [{ id: "ws-c", name: "Brand site", projects: [] }] }] }],
  active: ws === "ws-c" ? { account: "acct", org: "org", workspace: ws } : { workspace: ws },
});
let active = "ws-a";
let failSwitch = false;
const api = vi.hoisted(() => ({}) as Record<string, ReturnType<typeof vi.fn>>);
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  Object.assign(api, {
    setActive: vi.fn(async (c: Context) => { if (failSwitch) throw new Error("The host refused the switch."); active = c.workspace; return c; }),
  });
  return {
    ...m,
    api: {
      ...m.api, ...api,
      coreSettings: async () => ({}), saveCoreSettings: async () => ({}), iconUrl: () => "",
      contexts: async () => tree(active), apps: async () => [], layout: async () => null, requests: async () => [], sessions: async () => [],
      saveLayout: async () => ({}),
    },
  };
});

const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const texts = () => toasts.value.map((t) => t.text);

beforeEach(() => {
  localStorage.setItem("mini.firstRunSeen", "true");
  vi.stubGlobal("fetch", vi.fn((input: string) => {
    const url = new URL(input, location.origin);
    if (url.pathname !== "/api/v1/apps") return new Promise<Response>(() => {});
    return Promise.resolve(url.searchParams.get("workspace") === active ? Response.json([]) : Response.json({ error: { code: "invalid_input", message: "Expected the active workspace." } }, { status: 400 }));
  }));
  active = "ws-a"; failSwitch = false;
  apps.value = [];
  contexts.value = tree("ws-a") as never;
  layout.value = { mode: 1, items: [] };
  toasts.value = [];
});
afterEach(() => { contexts.value = null; toasts.value = []; vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("goToWorkspace", () => {
  it("switches to the Nth workspace, local first and then an organisation's, and names it", async () => {
    await act(async () => { await goToWorkspace(2); });
    await flush(10);
    expect(api.setActive).toHaveBeenCalledWith({ workspace: "ws-b" });
    expect(texts()).toEqual(["Atlas · Workspace 2."]);
    await act(async () => { await goToWorkspace(3); });
    await flush(10);
    expect(api.setActive).toHaveBeenLastCalledWith({ account: "acct", org: "org", workspace: "ws-c" });
    expect(contexts.value?.active?.workspace).toBe("ws-c");
  });

  it("a number past the end says so and switches nothing", async () => {
    await act(async () => { await goToWorkspace(7); });
    expect(api.setActive).not.toHaveBeenCalled();
    expect(texts()).toEqual(["There is no workspace 7 yet. You have 3."]);
    expect(contexts.value?.active?.workspace).toBe("ws-a");
  });

  it("the workspace already open stays put, with no notice", async () => {
    await act(async () => { await goToWorkspace(1); });
    expect(api.setActive).not.toHaveBeenCalled();
    expect(texts()).toEqual([]);
  });

  it("a refused switch adds no notice that it landed", async () => {
    failSwitch = true;
    await act(async () => { await goToWorkspace(2); });
    await flush(10);
    expect(contexts.value?.active?.workspace).toBe("ws-a");
    expect(texts().filter((t) => t.includes("Workspace 2"))).toEqual([]);
  });

  it("a second jump replaces the first notice", async () => {
    await act(async () => { await goToWorkspace(2); });
    await act(async () => { await goToWorkspace(3); });
    expect(texts()).toEqual(["Brand site · Workspace 3."]);
  });
});

describe("the words", () => {
  it("name the workspace and its place, and read Workspace for a blank name", () => {
    expect(jumpedWords("Atlas", 2)).toBe("Atlas · Workspace 2.");
    expect(jumpedWords("  ", 4)).toBe("Workspace · Workspace 4.");
    expect(noWorkspaceWords(5, 2)).toBe("There is no workspace 5 yet. You have 2.");
  });
  it("read the number from workspaceGo.1 to workspaceGo.9 only", () => {
    expect(workspaceGoNumber("workspaceGo.9")).toBe(9);
    expect(workspaceGoNumber("workspaceGo.10")).toBeNull();
    expect(workspaceGoNumber("workspaceGo.0")).toBeNull();
    expect(workspaceGoNumber("workspaceNext")).toBeNull();
  });
});
