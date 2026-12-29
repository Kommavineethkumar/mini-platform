// @vitest-environment happy-dom
// "Add to the Board" on a shared record of a made app: what the Board is opened with, read by the Board's own code, and when its task,
// or a plain sentence, comes instead.
import type { Context } from "@mini/types";
import { beforeEach, expect, it, vi } from "vitest";
import { linkOf, readAddWork, stored } from "../../../../apps/teamboard/src/linkedWork";

const h = vi.hoisted(() => ({ opened: [] as { appId: string; params?: Record<string, unknown>; context?: Context }[], links: {} as Record<string, unknown>, leads: {} as Record<string, unknown>, away: false, declared: true }));
vi.mock("./store", async (orig) => ({ ...(await orig<object>()), openView: (o: (typeof h.opened)[number]) => { h.opened.push(o); return o.context ? null : "v1"; } }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const list = { id: "local.leads.leads.list.v1", appId: "local.leads", appName: "Leads", sideEffect: "none", input: {},
    output: { type: "object", "x-record": { one: "Lead", many: "Leads", title: "name", team: "k3y9k3y9", fields: { name: "text" } }, properties: { items: { type: "array", items: { type: "object", properties: { createdAt: { type: "integer" }, updatedAt: { type: "integer" } } } } } } };
  const req = async (_m: string, path: string) => {
    if (h.away) throw new m.HostError(503, { code: "offline", message: "away" } as never);
    return { head: 1, entries: path.includes("k3y9k3y9.t-leads") ? h.leads : path.includes("k3y9k3y9.links") && path.includes("workspace/acc%2Fws/") ? Object.fromEntries(Object.entries(h.links).map(([id, value]) => [id, { value, seq: 1, by: "u_ben", at: 1 }])) : {} };
  };
  return { ...m, req, api: { ...m.api, actions: async () => (h.declared ? [list] : []) } };
});

import { activeTeamScope } from "./itemDiscussions";
import { recordToBoard } from "./recordBoard";
import type { SharedView } from "./sharedItems";
import { apps, contexts, eventTaps, status, toasts } from "./store";

const APP = "local.leads", KEY = "record:leads:r1", BOARD = "dev.mini.teamboard";
const tree = (role = "member", project?: string) => ({
  active: { account: "acc", org: "org", workspace: "acc/ws", ...(project ? { project } : {}) }, local: [],
  accounts: [{ id: "acc", status: "online", user: { id: "u_ben", name: "Ben" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Sales", role, projects: [{ id: "acc/pr", name: "Launch", role }] }] }] }],
}) as never;
const app = (id: string, enabled = true) => ({ id, enabled, manifest: { name: id, views: [{ id: "main" }], entry: { ui: "ui/index.html" } } });
const press = async (key = KEY, appId = APP) => {
  const scope = activeTeamScope.peek();
  if (!scope) throw new Error("no team");
  await recordToBoard({ scope, appId, key, title: "Acme", viewId: "main" } as unknown as SharedView);
};
const task = (o: object = {}) => { h.links["task:leads:r1"] = { v: 1, task: "t1", title: "Call Acme", column: "Doing", done: false, ...o }; };
const said = () => toasts.value.map((t) => t.text);

beforeEach(() => {
  Object.assign(h, { opened: [], links: {}, leads: {}, away: false, declared: true });
  status.value = "online" as never; toasts.value = []; contexts.value = tree(); apps.value = [app(BOARD), app(APP)] as never;
  for (const tap of eventTaps) tap({ type: "apps.changed" } as never);
});

it("opens the Board with the record, in the shape the Board reads and keeps", async () => {
  await press();
  expect(h.opened).toMatchObject([{ appId: BOARD, context: { account: "acc", org: "org", workspace: "acc/ws" } }]);
  const read = readAddWork(h.opened[0]?.params, Date.now());
  expect(read).toMatchObject({ ok: true, work: { from: "made", title: "Acme", back: { app: APP, key: KEY } } });
  const link = read?.ok ? linkOf("t1", read.work, 5) : null;
  // What recordLinks.ts looks for in the Board's room.
  expect(link && stored(link)).toEqual({ t: "work", v: 1, task: "t1", from: "made", title: "Acme", back: { app: APP, key: KEY }, at: 5 });
});

it("opens on the board of the project the app is open in", async () => {
  contexts.value = tree("member", "acc/pr");
  await press();
  expect(h.opened).toMatchObject([{ appId: BOARD, params: { addWork: { from: "made" } }, context: { project: "pr" } }]);
});

it("opens the task a record has, once, on the board it is on", async () => {
  task(); contexts.value = tree("member", "acc/pr"); await press();
  expect(h.opened).toEqual([{ appId: BOARD, params: { sharedItem: "task:t1" }, context: { account: "acc", org: "org", workspace: "acc/ws" } }]);
  h.opened = []; contexts.value = tree(); task({ project: "pr" }); await press();
  expect(h.opened).toEqual([{ appId: BOARD, params: { sharedItem: "task:t1" }, context: { account: "acc", org: "org", workspace: "acc/ws", project: "pr" } }]);
});

it("says so when the task is in a project the person is not in, and opens nothing", async () => {
  task({ project: "secret" }); await press();
  expect(h.opened).toEqual([]);
  expect(said()).toEqual(["Its task is on the board of a project you are not in."]);
});

it("opens nothing in a workspace without the Board, or with the Board turned off, and says why", async () => {
  apps.value = [app(APP)] as never; await press();
  apps.value = [app(BOARD, false), app(APP)] as never; await press();
  expect(h.opened).toEqual([]);
  expect(new Set(said())).toEqual(new Set(["The Board is not in this workspace. Add it from the Library first."]));
});

it("lets someone who may only look open the task, and never offers them to add one", async () => {
  contexts.value = tree("viewer"); await press();
  expect(h.opened).toEqual([]);
  expect(said()).toEqual(["This is not on the Board yet."]);
  task(); await press();
  expect(h.opened).toMatchObject([{ params: { sharedItem: "task:t1" } }]);
});

it("says that it could not read a record its app does not declare, and still opens the Board while the links can not be read", async () => {
  h.declared = false; await press();
  expect(h.opened).toEqual([]);
  expect(said()).toEqual(["Mini could not read this just now. Try again."]);
  h.declared = true; h.away = true; for (const tap of eventTaps) tap({ type: "apps.changed" } as never);
  await press();
  expect(h.opened).toMatchObject([{ params: { addWork: { title: "Acme" } } }]);
});

it("opens the task that was made for a record which was joined into this one", async () => {
  task();
  h.leads = { r2: { value: { name: "Acme Ltd", "~:joined": ["r1"] }, seq: 1, by: "u_ben", at: 1 } };
  await press("record:leads:r2");
  expect(h.opened.filter((o) => (o as { params?: { addWork?: unknown } }).params?.addWork)).toEqual([]);
  expect(h.opened.length).toBeGreaterThan(0);
});
