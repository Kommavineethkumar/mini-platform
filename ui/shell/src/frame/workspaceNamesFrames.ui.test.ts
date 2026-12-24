// @vitest-environment happy-dom
// What the Browser is told of the person's workspaces (Labs: History by workspace): only the Browser, only with the switch on, only
// workspaces they can open now, and no names while someone else may be looking.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { presenting } from "../state/audience";
import { contexts, eventTaps } from "../state/store";

const h = vi.hoisted(() => ({ frames: [] as { appId: string; ready: boolean }[], sent: [] as { to: string; name: string; args: unknown }[], ready: [] as ((c: unknown) => void)[] }));
vi.mock("./bridge", async (o) => ({
  ...(await o<object>()), allFrames: () => h.frames,
  onFrameReady: (fn: (c: unknown) => void) => { h.ready.push(fn); return () => {}; },
  post: (to: { appId: string }, m: { name: string; args: unknown }) => { h.sent.push({ to: to.appId, name: m.name, args: m.args }); },
}));
const { WORKSPACE_NAMES_COMMAND, resetWorkspaceNamesForTest, wireWorkspaceNamesFrames, workspaceNamesWord } = await import("./workspaceNamesFrames");

const org = (name: string, ...ws: [string, string][]) => ({ id: name, name, role: "member", workspaces: ws.map(([id, n]) => ({ id, name: n, role: "member", projects: [{ id: "p", name: "Secret project", role: "member" }] })) });
const account = (id: string, status: string, ...orgs: unknown[]) => ({ id, status, portalUrl: "https://portal.example", user: { id: "u", name: "Asha", email: "asha@example.com" }, orgs });
const tree = (...accounts: unknown[]) => ({ active: { workspace: "local:me" }, local: [{ id: "local:me", name: "Personal", folder: "/home/asha" }], accounts }) as never;
const settings = vi.spyOn(api, "settings");
const settle = () => new Promise((r) => setTimeout(r, 20));
const open = async (appId: string) => { const f = { appId, ready: true }; h.frames.push(f); for (const fn of h.ready) fn(f); await settle(); };
const flip = (on: boolean) => { for (const tap of eventTaps) tap({ type: "app.settings", at: 1, appId: "dev.mini.browser", settings: { labsWorkspaceHistory: on } } as never); };

beforeEach(() => { h.frames.length = 0; h.sent.length = 0; h.ready.length = 0; settings.mockReset().mockResolvedValue({ labsWorkspaceHistory: true }); contexts.value = tree(account("a", "online", org("Acme", ["a/w", "Work"]))); });
afterEach(() => { resetWorkspaceNamesForTest(); presenting.value = false; contexts.value = null; });

it("is ids and names of what can be opened now, and nothing else", () => {
  const word = workspaceNamesWord(true, tree(account("a", "offline", org("Acme", ["a/w", "Work"])), account("b", "online", org("Birch", ["b/w", "Work"], ["b/x", "Lab"])), account("c", "signed_out", org("Cedar", ["c/w", "Gone"]))), true);
  expect(word).toEqual({ workspaces: [{ id: "local:me", name: "Personal" }, { id: "a/w", name: "Work (Acme)" }, { id: "b/w", name: "Work (Birch)" }, { id: "b/x", name: "Lab" }] });
  expect(workspaceNamesWord(false, tree(), true)).toEqual({});
  expect(workspaceNamesWord(true, null, true)).toEqual({});
});

it("asks for the switch once a Browser is open, and tells the Browser alone", async () => {
  wireWorkspaceNamesFrames();
  await open("dev.mini.notes");
  expect(settings).not.toHaveBeenCalled();
  await open("dev.mini.browser");
  await open("dev.mini.agent");
  expect(settings).toHaveBeenCalledTimes(1);
  expect(h.sent).toEqual([{ to: "dev.mini.browser", name: WORKSPACE_NAMES_COMMAND, args: { workspaces: [{ id: "local:me", name: "Personal" }, { id: "a/w", name: "Work" }] } }]);
});

it("takes the names back while presenting, drops a workspace that was left, and says nothing with the switch off", async () => {
  wireWorkspaceNamesFrames();
  await open("dev.mini.browser");
  presenting.value = true;
  expect(h.sent.at(-1)?.args).toEqual({ workspaces: [{ id: "local:me" }, { id: "a/w" }] });
  presenting.value = false;
  contexts.value = tree();
  expect(h.sent.at(-1)?.args).toEqual({ workspaces: [{ id: "local:me", name: "Personal" }] });
  flip(false);
  expect(h.sent.at(-1)?.args).toEqual({});
  const n = h.sent.length;
  contexts.value = tree(account("a", "online", org("Acme", ["a/w", "Work"])));
  expect(h.sent).toHaveLength(n);
});

it("says nothing at all to a person who never turned it on", async () => {
  settings.mockResolvedValue({});
  wireWorkspaceNamesFrames();
  await open("dev.mini.browser");
  expect(h.sent).toEqual([]);
});
