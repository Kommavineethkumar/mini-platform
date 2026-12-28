// @vitest-environment happy-dom
// What an app hears of who else has its item open (`shared.info`, CONTRACT § 5 "Shared items"): a number and never a name, said when it
// changes and only while the view is in a pane.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import * as client from "../api/client";
import { api } from "../api/client";
import { frameCollabScopes, resetCollab } from "../state/collabScope";
import { __resetPeopleHereForTests, wirePeopleHere } from "../state/peopleHere";
import { itemHanded, sharedForgot, sharedSaid } from "../state/sharedItems";
import { apps, contexts, eventTaps, layout, winW } from "../state/store";
import { AppFrame } from "./AppFrame";

vi.mock("../state/coreRooms", async (orig) => ({ ...(await orig<typeof import("../state/coreRooms")>()), beatCoreRoom: vi.fn(async () => {}) }));

const appId = "dev.mini.canvas", team = { account: "acc", org: "org", workspace: "acc/ws" };
const item = { id: "p", appId, viewId: "main", slot: "pane" as const };
const app = { id: appId, version: "1.0.0", enabled: true, scope: { kind: "local" }, manifest: { id: appId, name: "Canvas", entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], capabilities: [], actions: [] } } as unknown as InstalledApp;
const win = { postMessage: vi.fn() };
let root: HTMLElement;
const beat = (id: string, name: string, bye = false) => act(() => {
  for (const t of [...eventTaps]) t({ type: "portal.collab.presence", account: "acc", orgId: "org", mine: false, scope: { kind: "workspace", workspaceId: "acc/ws", projectId: null }, target: { kind: "collab", id: "core/people" }, data: { session: id, ...(bye ? { bye } : {}), peer: { id, name, live: { v: 1, app: appId, view: "main", key: "launch", title: "Launch", since: 5 } } } } as never);
});
const infos = () => win.postMessage.mock.calls.map((c) => c[0]).filter((m) => m?.type === "shared.info");

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue(win as unknown as Window);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(client, "hostUrl").mockReturnValue("http://localhost");
  vi.spyOn(api, "appToken").mockResolvedValue({ token: "token_0123456789" } as never);
  vi.spyOn(api, "settings").mockResolvedValue({});
  vi.spyOn(api, "started").mockResolvedValue({} as never);
  vi.spyOn(api, "coreSettings").mockResolvedValue({} as never);
  contexts.value = { active: team, local: [], accounts: [{ id: "acc", user: { id: "me", name: "Ana" }, orgs: [{ id: "org", name: "Org", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role: "member", projects: [] }] }] }] } as never;
  apps.value = [app]; layout.value = { mode: 1, items: [item] }; winW.value = 1600;
  win.postMessage.mockClear();
  wirePeopleHere();
});
afterEach(() => {
  act(() => { render(null, root); }); root.remove(); __resetPeopleHereForTests(); sharedForgot("p"); resetCollab();
  contexts.value = null; apps.value = []; layout.value = { mode: 1, items: [] }; vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it("is how many others are there, once per change, and gone with the last one or the pane", async () => {
  await act(async () => { render(h(AppFrame, { item, app }), root); });
  act(() => sharedSaid("p", { appId, viewId: "main", key: "launch", title: "Launch", bound: team as never }));
  expect(infos().at(-1)).not.toHaveProperty("here");
  beat("priya", "Priya"); beat("priya", "Priya"); beat("leo", "Leo");
  expect(infos().map((m) => m.here)).toEqual([undefined, 1, 2]);
  expect(JSON.stringify(infos())).not.toMatch(/Priya|priya|Leo|leo/);
  act(() => { layout.value = { mode: 1, items: [] }; });
  expect(infos().at(-1)).not.toHaveProperty("here");
  act(() => { layout.value = { mode: 1, items: [item] }; });
  beat("leo", "Leo", true); beat("priya", "Priya", true);
  expect(infos().map((m) => m.here).slice(-3)).toEqual([2, 1, undefined]);
});

it("a record of an app made in Builder hears whom this person handed it to, by id, and no other app or workspace does", async () => {
  const heard = () => win.postMessage.mock.calls.map((c) => c[0]).filter((m) => m?.type === "shared.handed").map(({ key, to }) => [key, to]), key = "record:requests:r1";
  await act(async () => { render(h(AppFrame, { item, app }), root); });
  const scope = { kind: "workspace", key: frameCollabScopes(appId, contexts.value, team as never)?.scope.key } as never;
  itemHanded({ appId, key, scope }, "u_priya"); itemHanded({ appId, key, scope }, null);
  expect(heard()).toEqual([[key, "u_priya"], [key, null]]);
  itemHanded({ appId: "dev.mini.notes", key, scope }, "u_priya"); itemHanded({ appId, key: "launch", scope }, "u_priya"); itemHanded({ appId, key, scope: { kind: "workspace", key: "elsewhere" } as never }, "u_priya");
  expect(heard()).toHaveLength(2);
  act(() => { render(null, root); });
  itemHanded({ appId, key, scope }, "u_priya");
  expect(heard()).toHaveLength(2);
});
