// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { AccountNode, Context, ContextsTree } from "@mini/types";
import { api, type ShellApp } from "../../api/client";
import { activeContext, appInventoryRefresh, apps, clearWorkspaceCache, contexts, handleEvent, loadContext, refreshApps, sessions, switchContext } from "../../state/store";
import { Accounts } from "./Accounts";

vi.mock("../../api/client", async (original) => {
  const m = await original<typeof import("../../api/client")>();
  return { ...m, api: {
    ...m.api,
    rules: vi.fn(async () => []),
    policyIn: vi.fn(async () => ({ org: null, role: null, policy: {} })), // what the organisation lets the agent do: nothing said here
    portal: vi.fn(async () => ({})), // "Members share their own apps" asks each account's Portal; this one does not have it
    requests: vi.fn(async () => []),
    sessions: vi.fn(async () => []),
    shellApps: vi.fn(),
    setActive: vi.fn(),
    saveLayout: vi.fn(),
  } };
});

const makeAccount = (tail: string): AccountNode => ({
  id: `acct_${tail}`, status: "connected", portalUrl: `https://${tail}.fixture.invalid`,
  user: { id: `person_${tail}`, name: "Sam", email: `sam@${tail}.fixture.invalid` },
  orgs: [{
    id: `acct_${tail}/org_${tail}`, name: "Studio", role: "member",
    workspaces: [{ id: `acct_${tail}/ws_${tail}`, name: "Planning", role: "member", projects: [] }],
  }],
});
const a: Context = { account: "acct_a", org: "acct_a/org_a", workspace: "acct_a/ws_a" };
const b: Context = { account: "acct_b", org: "acct_b/org_b", workspace: "acct_b/ws_b" };
const rows = (tail: string, name: string): ShellApp[] => [{
  id: `fixture.${tail}`, version: "1.0.0", enabled: true, required: true,
  scope: { kind: "org", id: `acct_${tail}/org_${tail}` },
  source: "fixture", sha256: "0".repeat(64), dir: "/fixture/app", installedAt: 1,
  manifest: {
    id: `fixture.${tail}`, name, version: "1.0.0", publisher: { id: "fixture", name: "Fixture" },
    entry: {}, views: [], actions: [], capabilities: [],
  },
}];

const tree = (active: Context): ContextsTree => ({
  active, local: [], accounts: [makeAccount("a"), makeAccount("b")],
});
const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

let host: HTMLDivElement | undefined;
afterEach(() => {
  if (host) act(() => render(null, host as HTMLDivElement));
  host?.remove();
  clearWorkspaceCache(a);
  clearWorkspaceCache(b);
  contexts.value = null;
  apps.value = [];
  appInventoryRefresh.value = undefined;
  vi.unstubAllGlobals();
});

const LINE = "Agent rules and required apps, which vary by workspace. Activity in team workspaces goes to its audit log.";

it("does not present a workspace inventory as either account’s requirements", async () => {
  const fetch = vi.fn(async () => { throw new Error("Unexpected direct request"); });
  vi.stubGlobal("fetch", fetch);
  let rejectInventory: (error: Error) => void = () => {};
  let acceptActivation: (next: Context) => void = () => {};
  vi.mocked(api.shellApps)
    .mockResolvedValueOnce(rows("a", "Required A"))
    .mockResolvedValueOnce(rows("b", "Required B"))
    .mockReturnValueOnce(new Promise((_, reject) => { rejectInventory = reject; }))
    .mockResolvedValueOnce([]);
  vi.mocked(api.setActive).mockReturnValueOnce(new Promise((resolve) => { acceptActivation = resolve; }));
  host = document.createElement("div");
  document.body.append(host);
  const captions = () => [
    host?.querySelector('[data-setting="org-decides"] .su')?.textContent,
    host?.querySelector('[data-setting="org-decides-acct_b"] .su')?.textContent,
  ];
  const shown: (string | null | undefined)[][] = [];
  const expectedReads = () => vi.mocked(api.shellApps).mock.calls.map(([q]) => [q?.get("account"), q?.get("org"), q?.get("workspace")]);

  await act(async () => { await loadContext(false, false, tree(a)); });
  await act(async () => render(h(Accounts, { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), host as HTMLDivElement));
  await flush();
  expect(activeContext.value).toEqual(a);
  expect(appInventoryRefresh.value).toBeUndefined();
  shown.push(captions());

  await act(async () => { await loadContext(false, false, tree(b)); });
  expect(activeContext.value).toEqual(b);
  expect(appInventoryRefresh.value).toBeUndefined();
  shown.push(captions());

  const refresh = refreshApps().then(() => true, () => false);
  await flush();
  expect(appInventoryRefresh.value).toEqual({ context: b, kind: "checking" });
  shown.push(captions());
  await act(async () => {
    rejectInventory(new Error("Synthetic inventory failure"));
    expect(await refresh).toBe(false);
  });
  expect(appInventoryRefresh.value).toEqual({ context: b, kind: "unavailable" });
  shown.push(captions());

  const switchBack = switchContext(a);
  await flush();
  expect(api.setActive).toHaveBeenCalledExactlyOnceWith(a);
  expect(activeContext.value).toEqual(a);
  expect(appInventoryRefresh.value).toBeUndefined();
  shown.push(captions());
  await act(async () => { acceptActivation(a); await switchBack; });
  expect(appInventoryRefresh.value).toBeUndefined();
  shown.push(captions());
  // Even a successful empty installed-app read is not an account policy statement.
  await act(async () => { await refreshApps(); });
  shown.push(captions());
  expect(expectedReads()).toEqual([
    ["acct_a", "acct_a/org_a", "acct_a/ws_a"],
    ["acct_b", "acct_b/org_b", "acct_b/ws_b"],
    ["acct_b", "acct_b/org_b", "acct_b/ws_b"],
    ["acct_a", "acct_a/org_a", "acct_a/ws_a"],
  ]);
  expect(fetch).not.toHaveBeenCalled();
  expect(api.saveLayout).not.toHaveBeenCalled();
  expect(api.rules).toHaveBeenCalledOnce();
  expect(shown).toEqual(Array.from({ length: 7 }, () => [LINE, LINE]));
});

it("shows an app changed since, and only its own sessions, in a workspace this window had open before", async () => {
  vi.mocked(api.shellApps).mockImplementation(async (q) => (q?.get("account") === "acct_a" ? rows("a", "Before") : rows("b", "B")));
  vi.mocked(api.setActive).mockImplementation(async (c) => c);
  await loadContext(false, false, tree(a));
  await switchContext(b);
  sessions.value = [{ appId: "fixture.b", id: "s_b", title: "In B", status: "running", startedAt: 1 }];
  await switchContext(a);
  await vi.waitFor(() => expect(sessions.value).toEqual([]));
  await switchContext(b);
  handleEvent({ type: "apps.changed", at: 1, appId: "fixture.a", change: "updated" });
  vi.mocked(api.shellApps).mockImplementation(async (q) => (q?.get("account") === "acct_a" ? rows("a", "After") : rows("b", "B")));
  await switchContext(a);
  expect(apps.value.map((x) => x.manifest.name)).toEqual(["After"]);
});
