// @vitest-environment happy-dom
// The pane in front is in front again after a start, a reload or a first look at a workspace: in a narrow window it is the only one that shows.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { focusedId, focusView, layout, loadContext } from "./store";

const app = { id: "editor", enabled: true, manifest: { name: "Editor", views: [{ id: "main", slots: ["pane"] }] } };
const pane = (id: string) => ({ id, appId: "editor", viewId: "main", slot: "pane" });

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(api, "contexts").mockResolvedValue({ active: { workspace: "local:a" }, local: [], accounts: [] } as never);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify([app]), { headers: { "Content-Type": "application/json" } })));
  vi.spyOn(api, "requests").mockResolvedValue([]);
  vi.spyOn(api, "sessions").mockResolvedValue([]);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const start = async (...ids: string[]) => {
  layout.value = { mode: 1, items: [] }; focusedId.value = null;
  vi.spyOn(api, "layout").mockResolvedValue({ mode: String(ids.length), panes: ids.map(pane) } as never);
  await loadContext();
};

it("brings back the pane that was in front, and the first when that one is gone", async () => {
  await start("one", "two", "three");
  expect(focusedId.value).toBe("one");
  focusView("three");
  await start("one", "two", "three");
  expect(focusedId.value).toBe("three");
  await start("one", "two");
  expect(focusedId.value).toBe("one");
});
