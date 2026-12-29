// @vitest-environment happy-dom
// The ways to a project's own page while the window is in one: Home, the workspace menu and "Here now" under More. And an app that
// leads to a poll of a team.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

vi.mock("../state/store", async (orig) => ({ ...(await orig<typeof import("../state/store")>()), openView: vi.fn(() => "v1"), switchContext: vi.fn(async (to: unknown) => { contexts.value = { ...contexts.peek(), active: to } as never; }) }));
import { apps, contexts, openView, switchContext } from "../state/store";
import { openPollsFor, pollsSheet } from "../state/pollsStore";
import { projectHere } from "../state/projectPage";
import { ProjectPageLine } from "./HomeProject";
import { WorkspaceMenu } from "./sidebar/WorkspaceMenu";

const PORTAL = "dev.mini.portal";
const tree = (project: string | null, role = "member") => ({
  active: { account: "acc", org: "org", workspace: "acc/ws", ...(project ? { project } : {}) }, local: [{ id: "local:me", name: "Mine" }],
  accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Asha", email: "" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role, projects: [{ id: "acc/p1", name: "Atlas", role }] }] }] }],
}) as never;
const portal = (enabled = true) => [{ id: PORTAL, enabled, scope: { kind: "local" }, manifest: { id: PORTAL, name: "Portal", views: [{ id: "main", title: "Portal", slots: ["pane"] }] } }] as never;
let root: HTMLElement;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const button = (name: string) => [...document.querySelectorAll<HTMLElement>('button, [role="menuitem"]')].find((b) => (b.textContent ?? "").startsWith(name));
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); contexts.value = tree("acc/p1"); apps.value = portal(); pollsSheet.value = null; vi.clearAllMocks(); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("Home names the project and leads to its page, for people who may only look too", () => {
  for (const role of ["member", "viewer"]) {
    contexts.value = tree("acc/p1", role);
    act(() => render(h(ProjectPageLine, {}), root));
    expect(root.textContent).toBe("AtlasOpen the project page");
    act(() => { button("Open the project page")?.click(); });
    expect(openView).toHaveBeenLastCalledWith({ appId: PORTAL, params: { section: "projects", project: "p1" } });
  }
});
it("nothing is said outside a project, or where the app with the page is off", () => {
  act(() => render(h(ProjectPageLine, {}), root));
  act(() => { contexts.value = tree(null); });
  expect([root.textContent, projectHere.value]).toEqual(["", null]);
  act(() => { contexts.value = tree("acc/p1"); apps.value = portal(false); });
  expect(root.textContent).toBe("");
  act(() => { apps.value = portal(); });
  expect(root.textContent).toContain("Atlas");
});
it("the workspace menu has it while a project is in front", async () => {
  const onClose = vi.fn();
  act(() => render(h(WorkspaceMenu, { x: 0, y: 0, onClose }), root)); await flush();
  act(() => { button("Project page")?.click(); });
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(openView).toHaveBeenLastCalledWith({ appId: PORTAL, params: { section: "projects", project: "p1" } });
  act(() => { contexts.value = tree(null); }); await flush();
  expect(button("Project page")).toBeUndefined();
});

it("an app leads to a poll in the place it names, which comes to the front first; every other page stays Settings", async () => {
  expect([openPollsFor({ section: "general" }), openPollsFor(null), pollsSheet.value]).toEqual([false, false, null]);
  expect(openPollsFor({ section: "polls", at: "poll:a:u_ben" })).toBe(true);
  expect(pollsSheet.value).toMatchObject({ at: "poll:a:u_ben", scope: { projectId: "acc/p1" } });
  pollsSheet.value = null; contexts.value = tree(null);
  const there = { account: "acc", org: "org", workspace: "acc/ws", project: "acc/p1" };
  expect(openPollsFor({ section: "polls", at: "poll:a:u_ben" }, there as never)).toBe(true);
  expect(pollsSheet.value).toBeNull();
  await flush();
  expect(switchContext).toHaveBeenCalledTimes(1);
  expect(pollsSheet.value).toMatchObject({ at: "poll:a:u_ben", scope: { projectId: "acc/p1" } });
  pollsSheet.value = null;
  // Not one of the person's places, and a workspace of their own.
  expect(openPollsFor({ section: "polls" }, { workspace: "nowhere" } as never)).toBe(false);
  contexts.value = { active: { workspace: "local:me" }, local: [{ id: "local:me", name: "Mine" }], accounts: [] } as never;
  expect([openPollsFor({ section: "polls" }), pollsSheet.value]).toEqual([false, null]);
});
