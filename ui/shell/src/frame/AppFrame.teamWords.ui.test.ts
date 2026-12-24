// @vitest-environment happy-dom
// What an app is told of the team's own words (`words`, CONTRACT § 5 "The team's words"): when it asked, for an app that came with Mini, and in
// the workspace in front.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import * as client from "../api/client";
import { api, type ShellApp } from "../api/client";
import { resetCollab, setAppCollabMode } from "../state/collabScope";
import { readCoreRoom } from "../state/coreRooms";
import { apps, connection, contexts, layout, winW } from "../state/store";
import { lookWords, resetWordsForTests, setMarksWords, wordsSheet } from "../state/teamWordsStore";
import { parseAppMessage } from "../state/bridgeMsg";
import { AppFrame } from "./AppFrame";
import { frameById } from "./bridge";

vi.mock("../state/coreRooms", async (orig) => ({ ...(await orig<typeof import("../state/coreRooms")>()), beatCoreRoom: vi.fn(async () => {}), readCoreRoom: vi.fn() }));

const appId = "dev.mini.canvas", item = { id: "p", appId, viewId: "main", slot: "pane" as const };
const app = (firstParty: boolean | undefined) => ({ id: appId, version: "1.0.0", enabled: true, firstParty, scope: { kind: "local" }, manifest: { id: appId, name: "Canvas", entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], capabilities: [], actions: [] } }) as unknown as ShellApp;
const tree = (workspace: string) => ({ active: { account: "acc", org: "org", workspace }, local: [], accounts: [{ id: "acc", user: { id: "me", name: "Ana" }, orgs: [{ id: "org", name: "Org", role: "member", workspaces: ["acc/ws", "acc/two"].map((id) => ({ id, name: id, role: "member", projects: [] })) }] }] }) as never;
const entry = (id: string, value: object) => ({ id, seq: 3, by: "ben", at: 5, value: { v: 1, byName: "Ben", ...value } });
const win = { postMessage: vi.fn() };
let root: HTMLElement;
const told = () => win.postMessage.mock.calls.map((c) => c[0]).filter((m) => m?.type === "words").map((m) => m.words);
const says = async (data: object) => { const msg = parseAppMessage({ data: { mini: 1, ...data }, source: win, origin: "null" } as never, win); if (!msg) throw new Error("the shell does not take this message"); await act(async () => { frameById("p")?.handler(msg); }); };
const open = async (firstParty: boolean | undefined) => { const a = app(firstParty); apps.value = [a]; await act(async () => { render(h(AppFrame, { item, app: a }), root); }); await act(async () => { await lookWords(true); }); };

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue(win as unknown as Window);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(client, "hostUrl").mockReturnValue("http://localhost");
  vi.spyOn(api, "appToken").mockResolvedValue({ token: "token_0123456789" } as never);
  vi.spyOn(api, "settings").mockResolvedValue({});
  vi.spyOn(api, "started").mockResolvedValue({} as never);
  vi.spyOn(api, "coreSettings").mockResolvedValue({} as never);
  vi.mocked(readCoreRoom).mockResolvedValue({ entries: [entry("word:1", { word: "NPI", means: "New product introduction" }), entry("word:2", { word: "QBR", asked: { id: "zed", name: "Zed" } })] } as never);
  contexts.value = tree("acc/ws"); connection.value = "online"; layout.value = { mode: 1, items: [item] }; winW.value = 1600;
  win.postMessage.mockClear();
});
afterEach(() => {
  act(() => { render(null, root); }); root.remove(); resetWordsForTests(); resetCollab(); localStorage.clear();
  contexts.value = null; apps.value = []; layout.value = { mode: 1, items: [] }; vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it("sends the explained words once the app asks, and takes them away when they no longer hold", async () => {
  await open(true);
  expect(told()).toEqual([]);
  await says({ type: "words.want" });
  expect(told()).toEqual([[{ id: "word:1", word: "NPI", means: "New product introduction", by: { name: "Ben" } }]]);
  expect(JSON.stringify(told())).not.toMatch(/QBR|Zed|zed/);
  act(() => setMarksWords(false));
  expect(told().at(-1)).toEqual([]);
  act(() => setMarksWords(true));
  expect(told().at(-1)).toHaveLength(1);
  act(() => { contexts.value = tree("acc/two"); });
  expect(told().at(-1)).toEqual([]);
  expect(told()).toHaveLength(4);
});
it("opens the list at a word that was pressed", async () => {
  await open(true);
  await says({ type: "words.open", word: "NPI" });
  expect(wordsSheet.value).toBeNull();
  await says({ type: "words.want" });
  await says({ type: "words.open", word: "NPI" });
  expect(wordsSheet.value?.find).toBe("NPI");
});
it("tells an app that did not come with Mini nothing, and an app in its personal copy nothing", async () => {
  for (const firstParty of [false, undefined]) {
    await open(firstParty);
    await says({ type: "words.want" });
    await says({ type: "words.open", word: "NPI" });
    expect([told(), wordsSheet.value]).toEqual([[], null]);
    act(() => { render(null, root); });
  }
  act(() => { setAppCollabMode(appId, "personal"); });
  await open(true);
  await says({ type: "words.want" });
  expect(told()).toEqual([]);
});
