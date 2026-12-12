// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { firstRunChoice, layout, loadContext } from "./store";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each([false, true])("loads the saved main pane only with reopen=%s enabled", async (reopen) => {
  vi.spyOn(api, "contexts").mockResolvedValue({ active: { workspace: "local:a" }, local: [], accounts: [] } as never);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify([{ id: "editor", enabled: true, manifest: { name: "Editor", views: [{ id: "main", slots: ["pane"] }] } }]), { headers: { "Content-Type": "application/json" } })));

  vi.spyOn(api, "layout").mockResolvedValue({ mode: 1, panes: [{ id: "remembered", appId: "editor", viewId: "main" }] } as never);
  vi.spyOn(api, "requests").mockResolvedValue([]);
  vi.spyOn(api, "sessions").mockResolvedValue([]);
  await loadContext(false, reopen);
  expect(layout.value.items.map(item => item.id)).toEqual(reopen ? ["remembered"] : []);
  expect(firstRunChoice.value).toBe(false);
});
