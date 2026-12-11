// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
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
