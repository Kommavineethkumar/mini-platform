// @vitest-environment happy-dom
// An app's press for "who can see this" (`collab.who`): Mini opens its own view, for the place this frame works in, and tells the app nothing.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import * as client from "../api/client";
import { api, type ShellApp } from "../api/client";
import { resetCollab, setAppCollabMode } from "../state/collabScope";
import { apps, connection, contexts, layout, winW } from "../state/store";
import { awaySheet, closeAway } from "../state/coverStore";
import { dayAfter } from "../state/teamStatusLogic";
import { closeWhoSees, openWhoSees, seeSheet } from "../state/whoCanSeeStore";
import { parseAppMessage } from "../state/bridgeMsg";
import { AppFrame } from "./AppFrame";
import { frameById } from "./bridge";

const appId = "dev.mini.canvas", item = { id: "p", appId, viewId: "main", slot: "pane" as const };
const app = (firstParty: boolean) => ({ id: appId, version: "1.0.0", enabled: true, firstParty, scope: { kind: "local" }, manifest: { id: appId, name: "Canvas", entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], capabilities: [], actions: [] } }) as unknown as ShellApp;
const tree = (workspace: string) => ({ active: { account: "acc", org: "org", workspace }, local: [], accounts: [{ id: "acc", user: { id: "me", name: "Ana" }, orgs: [{ id: "org", name: "Org", role: "member", workspaces: ["acc/ws", "acc/two"].map((id) => ({ id, name: id, role: "member", projects: [] })) }] }] }) as never;
const win = { postMessage: vi.fn() };
let root: HTMLElement;
const says = async (data: object) => { const msg = parseAppMessage({ data: { mini: 1, ...data }, source: win, origin: "null" } as never, win); if (!msg) throw new Error("the shell does not take this message"); await act(async () => { frameById("p")?.handler(msg); }); };
const open = async (hidden = false) => { const a = app(true); apps.value = [a]; await act(async () => { render(h(AppFrame, { item, app: a, hidden }), root); }); win.postMessage.mockClear(); };

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue(win as unknown as Window);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(client, "hostUrl").mockReturnValue("http://localhost");
  vi.spyOn(api, "appToken").mockResolvedValue({ token: "token_0123456789" } as never);
  vi.spyOn(api, "settings").mockResolvedValue({});
  vi.spyOn(api, "started").mockResolvedValue({} as never);
  vi.spyOn(api, "coreSettings").mockResolvedValue({} as never);
  contexts.value = tree("acc/ws"); connection.value = "online"; layout.value = { mode: 1, items: [item] }; winW.value = 1600;
  win.postMessage.mockClear();
});
afterEach(() => {
  act(() => { render(null, root); }); root.remove(); closeWhoSees(); closeAway(); resetCollab(); localStorage.clear();
  contexts.value = null; apps.value = []; layout.value = { mode: 1, items: [] }; vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it("opens for the place in front, with the name of what is open, and answers the app nothing", async () => {
  await open();
  await says({ type: "collab.who", item: "Launch board", ask: true });
  expect(seeSheet.value).toMatchObject({ scope: { kind: "workspace", workspaceId: "acc/ws" }, item: "Launch board", ask: true });
  expect(win.postMessage).not.toHaveBeenCalled();
});
it("leaves a view that is up where it is", async () => {
  await open();
  act(() => openWhoSees(undefined, { item: "First" }));
  const up = seeSheet.value;
  await says({ type: "collab.who", item: "Second" });
  expect(seeSheet.value).toBe(up);
});
it("opens nothing for a personal copy, which only the person can see", async () => {
  act(() => { setAppCollabMode(appId, "personal"); });
  await open();
  await says({ type: "collab.who" });
  expect(seeSheet.value).toBeNull();
});
it("opens nothing for a view that is not on show", async () => {
  await open(true);
  await says({ type: "collab.who" });
  expect(seeSheet.value).toBeNull();
});
it("opens Going away with the days an app was told, answers nothing, and not from a view that is not on show", async () => {
  const days = { from: dayAfter(Date.now(), 0), to: dayAfter(Date.now(), 2), words: "Trip", cover: { id: "ben", name: "Ben" } };
  await open();
  await says({ type: "collab.away", ...days });
  expect(awaySheet.value).toMatchObject({ scope: { workspaceId: "acc/ws" }, days: { back: dayAfter(Date.now(), 3), words: "Trip", cover: { id: "ben" } } });
  expect(win.postMessage).not.toHaveBeenCalled();
  act(() => { closeAway(); render(null, root); });
  await open(true);
  await says({ type: "collab.away", ...days });
  expect(awaySheet.value).toBeNull();
});
