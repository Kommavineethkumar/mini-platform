// @vitest-environment happy-dom
// The line over a pane from somewhere else: which workspace or project it is, in words, and only while the window is not there.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../api/client";
import type { ViewItem } from "../state/layout";
import { loadOtherApps, resetOtherWorkspaceForTests } from "../state/otherWorkspace";
import { OTHER_PAGE } from "../state/otherWorkspaceModel";
import { contexts } from "../state/store";
import { OtherWorkspacePane } from "./OtherWorkspacePane";

vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null }));
const TEAM = { account: "acc", org: "org", workspace: "acc/design" };
const PROJECT = { ...TEAM, project: "acc/site" };
const tree = (active: object) => ({ active, local: [{ id: "local:me", name: "Mine" }],
  accounts: [{ id: "acc", orgs: [{ id: "org", name: "Northwind", workspaces: [{ id: "acc/design", name: "Design team", projects: [{ id: "acc/site", name: "Website" }] }] }] }] }) as never;
const board = { id: "board", enabled: true, manifest: { name: "Board", entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }] } } as never;
const root = document.createElement("div");
const show = (context: object) => act(() => render(h(OtherWorkspacePane, { item: { id: "p", appId: "core", viewId: OTHER_PAGE, slot: "pane", params: { context, app: "board", view: "main" } } as ViewItem }), root));

beforeEach(async () => {
  document.body.append(root);
  resetOtherWorkspaceForTests();
  vi.spyOn(api, "shellApps").mockResolvedValue([board]);
  contexts.value = tree({ workspace: "local:me" });
  await loadOtherApps(TEAM); await loadOtherApps(PROJECT);
});
afterEach(() => { act(() => render(null, root)); root.remove(); contexts.value = null; vi.restoreAllMocks(); });

it("names the workspace, or the project of a pane that shows one, with the organisation in the tooltip", async () => {
  await show(TEAM);
  expect(root.querySelector(".ow-name")?.textContent).toBe("Design team");
  expect(root.querySelector(".ow-name")?.getAttribute("title")).toBe("Design team, Northwind");
  expect(root.querySelector(".ow-bar")?.textContent).toContain("Go to workspace");
  await show(PROJECT);
  expect(root.querySelector(".ow-name")?.textContent).toBe("Website");
  expect(root.querySelector(".ow-name")?.getAttribute("title")).toBe("Website in Design team, Northwind");
  expect(root.querySelector(".ow-bar")?.textContent).toContain("Go to project");
  expect(root.querySelector("section")?.getAttribute("aria-label")).toBe("Board in Website");
});

it("tells another project of this very workspace apart, and says nothing once the window is there", async () => {
  contexts.value = tree(TEAM);
  await show(PROJECT);
  expect(root.querySelector(".ow-name")?.textContent).toBe("Website");
  await act(() => { contexts.value = tree(PROJECT); });
  expect(root.querySelector(".ow-bar")).toBeNull();
  expect(root.querySelector(".ow-body")).not.toBeNull();
});
