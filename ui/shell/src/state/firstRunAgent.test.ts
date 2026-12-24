// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { firstRunAgent } from "./resumeModel";
import { firstRunChoice, firstRunFocusAgent, layout, loadContext } from "./store";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("picks the Agent out of the choices, and nothing when it is not installed", () => {
  expect(firstRunAgent([{ appId: "dev.mini.browser", name: "Browser" }, { appId: "dev.mini.agent", name: "Agent" }])?.name).toBe("Agent");
  expect(firstRunAgent([{ appId: "dev.mini.browser", name: "Browser" }])).toBeUndefined();
});

it("a true first run opens the Agent and asks for focus instead of showing the numbered choice", async () => {
  localStorage.clear();
  vi.spyOn(api, "contexts").mockResolvedValue({ active: { workspace: "local:a" }, local: [], accounts: [] } as never);
  const app = (id: string, name: string) => ({ id, enabled: true, manifest: { name, entry: { ui: "index.html" }, views: [{ id: "main", slots: ["pane"] }] } });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify([app("dev.mini.browser", "Browser"), app("dev.mini.editor", "Editor"), app("dev.mini.agent", "Agent")]), { headers: { "Content-Type": "application/json" } })));
  vi.spyOn(api, "layout").mockResolvedValue(null as never);
  vi.spyOn(api, "requests").mockResolvedValue([]);
  vi.spyOn(api, "sessions").mockResolvedValue([]);
  await loadContext(false, true);
  expect(layout.value.items.map((i) => i.appId)).toEqual(["dev.mini.agent"]);
  expect(firstRunFocusAgent.value).toBe(true);
  expect(firstRunChoice.value).toBe(false);
  expect(localStorage.getItem("mini.firstRunSeen")).toContain("true");
});

// `firstRunHandled` lives in the store module, so each case loads a fresh copy; `boot` is one page load of the shell.
async function boot(ids: Array<{ id: string; enabled?: boolean }>, search = "", saved: unknown = null) {
  vi.resetModules();
  window.history.replaceState(null, "", `/${search}`);
  const { api } = await import("../api/client");
  const store = await import("./store");
  vi.spyOn(api, "contexts").mockResolvedValue({ active: { workspace: "local:a" }, local: [], accounts: [] } as never);
  const app = (a: { id: string; enabled?: boolean }) => ({ id: a.id, enabled: a.enabled ?? true, manifest: { name: a.id, entry: { ui: "index.html" }, views: [{ id: "main", slots: ["pane"] }] } });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(ids.map(app)), { headers: { "Content-Type": "application/json" } })));
  vi.spyOn(api, "layout").mockResolvedValue(saved as never);
  vi.spyOn(api, "requests").mockResolvedValue([]);
  vi.spyOn(api, "sessions").mockResolvedValue([]);
  await store.loadContext(false, true);
  return store;
}

describe("first run without the happy path", () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => window.history.replaceState(null, "", "/"));

  it("with no Agent installed, shows the numbered choice and opens nothing", async () => {
    const s = await boot([{ id: "dev.mini.browser" }, { id: "dev.mini.editor" }]);
    expect(s.firstRunChoice.value).toBe(true);
    expect(s.firstRunFocusAgent.value).toBe(false);
    expect(s.layout.value.items).toEqual([]);
  });

  it("with the Agent installed but disabled, does not open it and shows the choice", async () => {
    const s = await boot([{ id: "dev.mini.browser" }, { id: "dev.mini.agent", enabled: false }]);
    expect(s.layout.value.items.some((i) => i.appId === "dev.mini.agent")).toBe(false);
    expect(s.firstRunFocusAgent.value).toBe(false);
    expect(s.firstRunChoice.value).toBe(true);
  });

  it("?firstrun=1 shows the choice again even with the Agent installed and a profile that has seen it", async () => {
    localStorage.setItem("mini.firstRunSeen", "true");
    const s = await boot([{ id: "dev.mini.browser" }, { id: "dev.mini.agent" }], "?firstrun=1");
    expect(s.firstRunChoice.value).toBe(true);
    expect(s.firstRunFocusAgent.value).toBe(false);
    expect(s.layout.value.items).toEqual([]);
  });

  it("without ?firstrun=1 a profile with recents and the seen flag gets no choice", async () => {
    localStorage.setItem("mini.firstRunSeen", "true");
    localStorage.setItem("mini.recents.local:a", JSON.stringify([{ appId: "dev.mini.browser", viewId: "main" }]));
    const s = await boot([{ id: "dev.mini.browser" }, { id: "dev.mini.agent" }]);
    expect(s.firstRunChoice.value).toBe(false);
  });

  it("?firstrun=1 also wins over recents on an empty layout", async () => {
    localStorage.setItem("mini.firstRunSeen", "true");
    localStorage.setItem("mini.recents.local:a", JSON.stringify([{ appId: "dev.mini.browser", viewId: "main" }]));
    const s = await boot([{ id: "dev.mini.browser" }, { id: "dev.mini.agent" }], "?firstrun=1");
    expect(s.firstRunChoice.value).toBe(true);
  });

  it("?firstrun=1 never replaces saved panes", async () => {
    const saved = { mode: 1, panes: [{ id: "kept", appId: "dev.mini.browser", viewId: "main" }] };
    const s = await boot([{ id: "dev.mini.browser" }, { id: "dev.mini.agent" }], "?firstrun=1", saved);
    expect(s.layout.value.items.map((i) => i.appId)).toEqual(["dev.mini.browser"]);
    expect(s.firstRunChoice.value).toBe(false);
  });

  it("a second load of the same profile is not a first run", async () => {
    const first = await boot([{ id: "dev.mini.browser" }, { id: "dev.mini.agent" }]);
    expect(first.firstRunFocusAgent.value).toBe(true);
    const second = await boot([{ id: "dev.mini.browser" }, { id: "dev.mini.agent" }]);
    expect(second.firstRunFocusAgent.value).toBe(false);
    expect(second.firstRunChoice.value).toBe(false);
  });
});

describe("the goals after Skip for now", () => {
  const library = { mode: 1, panes: [{ id: "lib", appId: "core", viewId: "library" }] };
  const notes = { mode: 1, panes: [{ id: "n", appId: "dev.mini.notes", viewId: "main" }] };
  beforeEach(async () => { localStorage.clear(); (await boot([])).skipOnboarding(); });

  it("come back at the next start, also with the Agent added meanwhile", async () => {
    expect((await boot([])).firstRunChoice.value).toBe(true);
    const s = await boot([{ id: "dev.mini.agent" }]);
    expect(s.firstRunChoice.value).toBe(true);
    expect(s.layout.value.items).toEqual([]);
  });

  it("wait behind one of Mini's own pages", async () => {
    const s = await boot([], "", library);
    expect(s.firstRunChoice.value).toBe(true);
    expect(s.firstRunShown.value).toBe(false);
    expect((await boot([])).firstRunChoice.value).toBe(true);
  });

  it("are gone for good once something of the person's own was open", async () => {
    expect((await boot([{ id: "dev.mini.notes" }], "", notes)).firstRunChoice.value).toBe(false);
    expect((await boot([{ id: "dev.mini.notes" }])).firstRunChoice.value).toBe(false);
  });

  it("never show to someone who did not skip", async () => {
    localStorage.clear();
    localStorage.setItem("mini.onboarded", "true");
    expect((await boot([])).firstRunChoice.value).toBe(false);
  });
});
