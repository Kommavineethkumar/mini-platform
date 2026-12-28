// A Mini link that names a workspace (openUrl.ts): it opens in that workspace when the reader is in it, and nowhere
// when they are not, with one refusal that does not say whether the workspace exists.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context, ContextsTree } from "@mini/types";
import { LINK_NOT_YOURS } from "./openLink";

const CANVAS = "dev.mini.canvas";
const TREE: ContextsTree = {
  local: [{ id: "local:ws_home", name: "Personal" }],
  accounts: [{
    id: "acct_1", portalUrl: "https://portal.example", user: { id: "u_1", email: "a@example.com", name: "A" },
    orgs: [{ id: "org_b", name: "B", role: "member", workspaces: [{ id: "acct_1/ws_b", name: "Team B", role: "member", projects: [{ id: "prj_1", name: "Launch", role: "member" }] }] }],
  }],
  active: { workspace: "local:ws_home" },
};

const store = vi.hoisted(() => ({
  contexts: { value: null as unknown },
  active: { value: null as unknown },
  openView: vi.fn(),
  toast: vi.fn(),
  setup: { open: false },
  openCore: vi.fn(),
  refreshContexts: vi.fn(async () => {}),
  switchContext: vi.fn(async () => {}),
  openForms: vi.fn(() => true),
}));
const APPS = vi.hoisted(() => new Map([["dev.mini.canvas", { id: "dev.mini.canvas", enabled: true, manifest: { name: "Canvas", views: [{ id: "main", outsideLinks: true }, { id: "history" }], entry: { ui: "ui/index.html" } } }]]));
vi.mock("./store", () => ({
  appById: { value: APPS, peek: () => APPS },
  contexts: store.contexts,
  activeContext: { peek: () => store.active.value },
  launchable: { value: [] },
  firstRun: { peek: () => store.setup.open },
  openCore: store.openCore,
  openView: store.openView,
  refreshContexts: store.refreshContexts,
  toast: store.toast,
  switchContext: store.switchContext,
}));
vi.mock("./madeFormsOpen", () => ({ openForms: store.openForms }));
vi.mock("./layoutModeModel", () => ({ surfaceAppFor: () => undefined }));

import { takeInvite } from "./joinLink";
import { openLink } from "./openUrl";

const settle = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };
const link = (q: string) => `mini://open?app=${CANVAS}&view=main&go=s1:2${q}`;
const HOME: Context = { workspace: "local:ws_home" };

beforeEach(() => {
  store.contexts.value = TREE;
  store.active.value = HOME;
  store.openView.mockReset();
  store.toast.mockReset();
  store.switchContext.mockClear();
  store.openForms.mockClear();
  store.refreshContexts.mockReset();
  store.refreshContexts.mockImplementation(async () => {});
});

describe("a link that names no workspace", () => {
  it("opens where the reader is, with no context and no look at their workspaces", async () => {
    expect(openLink(link(""))).toBe(true);
    await settle();
    expect(store.openView).toHaveBeenCalledWith({ appId: CANVAS, viewId: "main", params: { go: "s1:2" } });
    expect(store.refreshContexts).not.toHaveBeenCalled();
    expect(store.toast).not.toHaveBeenCalled();
  });
});

describe("a link the operating system handed over", () => {
  it("opens a view that opted in", async () => {
    expect(openLink(link(""), "outside")).toBe(true);
    await settle();
    expect(store.openView).toHaveBeenCalledWith({ appId: CANVAS, viewId: "main", params: { go: "s1:2" } });
  });

  it("opens nothing for a view that did not, says why, and does not switch workspace", async () => {
    expect(openLink(`mini://open?app=${CANVAS}&view=history`, "outside")).toBe(false);
    await settle();
    expect(store.openView).not.toHaveBeenCalled();
    expect(store.refreshContexts).not.toHaveBeenCalled();
    expect(store.toast).toHaveBeenCalledTimes(1);
    expect(openLink(`mini://open?app=${CANVAS}&view=history`)).toBe(true);
  });
});

describe("a link that names a workspace", () => {
  it("opens in the workspace the reader is already in", async () => {
    expect(openLink(link("&ws=local:ws_home"))).toBe(true);
    await settle();
    expect(store.openView).toHaveBeenCalledWith({ appId: CANVAS, viewId: "main", params: { go: "s1:2", ws: "local:ws_home" }, context: HOME });
    expect(store.toast).not.toHaveBeenCalled();
  });

  it("opens in another workspace of theirs, handing the store that context to switch to", async () => {
    openLink(link("&ws=acct_1/ws_b&prj=prj_1"));
    await settle();
    expect(store.openView).toHaveBeenCalledTimes(1);
    expect(store.openView.mock.calls[0]?.[0]).toMatchObject({
      appId: CANVAS, params: { go: "s1:2", ws: "acct_1/ws_b", prj: "prj_1" },
      context: { account: "acct_1", org: "org_b", workspace: "acct_1/ws_b", project: "prj_1" },
    });
    expect(store.refreshContexts).not.toHaveBeenCalled();
  });

  it("opens nothing, and says the same thing, for a workspace that is not theirs and one that does not exist", async () => {
    const said: unknown[] = [];
    for (const q of ["&ws=acct_1/ws_other", "&ws=acct_404/ws_none", "&ws=local:ws_gone", "&ws=acct_1/ws_b&prj=prj_secret"]) {
      store.toast.mockReset();
      openLink(link(q));
      await settle();
      said.push(store.toast.mock.calls);
    }
    expect(store.openView).not.toHaveBeenCalled();
    for (const calls of said) expect(calls).toEqual([[LINK_NOT_YOURS, { icon: "warn" }]]);
  });

  it("looks once at a fresh list before refusing, and opens when the workspace is in it", async () => {
    store.contexts.value = { ...TREE, accounts: [] };
    store.refreshContexts.mockImplementation(async () => { store.contexts.value = TREE; });
    openLink(link("&ws=acct_1/ws_b"));
    await settle();
    expect(store.refreshContexts).toHaveBeenCalledTimes(1);
    expect(store.openView.mock.calls[0]?.[0]).toMatchObject({ context: { workspace: "acct_1/ws_b" } });
    expect(store.toast).not.toHaveBeenCalled();
  });

  it("refuses when the fresh list cannot be had", async () => {
    store.refreshContexts.mockImplementation(async () => { throw new Error("offline"); });
    openLink(link("&ws=acct_1/ws_other"));
    await settle();
    expect(store.openView).not.toHaveBeenCalled();
    expect(store.toast).toHaveBeenCalledWith(LINK_NOT_YOURS, { icon: "warn" });
  });

  it("answers only the newest of two links still waiting on the list", async () => {
    let release = () => {};
    store.contexts.value = { ...TREE, accounts: [] };
    store.refreshContexts.mockImplementation(() => new Promise<void>((r) => { release = () => { store.contexts.value = TREE; r(); }; }));
    openLink(link("&ws=acct_1/ws_b"));
    openLink(link("&ws=acct_1/ws_b&prj=prj_1"));
    release();
    await settle();
    expect(store.openView).toHaveBeenCalledTimes(1);
    expect(store.openView.mock.calls[0]?.[0]).toMatchObject({ context: { project: "prj_1" } });
  });
});

describe("a link to a shared item", () => {
  const item = (q = "") => `mini://open?app=${CANVAS}&item=launch${q}`;

  it("hands the app the item's key and nothing else, where the reader is", async () => {
    expect(openLink(item("&view=history"))).toBe(true);
    await settle();
    expect(store.openView.mock.calls).toEqual([[{ appId: CANVAS, viewId: "history", params: { sharedItem: "launch" } }]]);
    expect(store.refreshContexts).not.toHaveBeenCalled();
  });

  it("goes to the reader's own copy of the workspace or project it names first", async () => {
    openLink(item("&ws=ws_b&prj=prj_1"));
    await settle();
    expect(store.openView.mock.calls).toEqual([[{ appId: CANVAS, viewId: "main", params: { sharedItem: "launch" }, context: { account: "acct_1", org: "org_b", workspace: "acct_1/ws_b", project: "prj_1" } }]]);
    expect(store.toast).not.toHaveBeenCalled();
  });

  it("opens nothing and says one thing for a workspace that is not theirs, a project they do not see and one that does not exist", async () => {
    for (const q of ["&ws=ws_other", "&ws=ws_b&prj=prj_secret", "&ws=ws_home"]) {
      store.toast.mockReset();
      openLink(item(q));
      await settle();
      expect(store.toast.mock.calls, q).toEqual([[LINK_NOT_YOURS, { icon: "warn" }]]);
    }
    expect(store.openView).not.toHaveBeenCalled();
  });

  it("opens from the desktop too, in a view that takes links from outside, and not in one that does not", async () => {
    expect(openLink(item("&ws=ws_b"), "outside")).toBe(true);
    await settle();
    expect(store.openView.mock.calls[0]?.[0]).toMatchObject({ params: { sharedItem: "launch" }, context: { workspace: "acct_1/ws_b" } });
    store.openView.mockReset();
    expect(openLink(item("&view=history"), "outside")).toBe(false);
    expect(openLink(item("&go=s1:2"), "outside")).toBe(false);
    await settle();
    expect(store.openView).not.toHaveBeenCalled();
  });
});

describe("a link Mini cannot read", () => {
  it("opens nothing and says why", () => {
    expect(openLink(link("&prj=prj_1"))).toBe(false);
    expect(store.openView).not.toHaveBeenCalled();
    expect(store.toast).toHaveBeenCalledTimes(1);
  });
});

describe("an invite", () => {
  const T = "abcdefghijklmnop1234", INVITE = `mini://join?portal=https%3A%2F%2Fteam.example.test&token=${T}`;
  it("waits for setup while that is open, and else for the form in Settings, with its code in neither's params", () => {
    store.setup.open = true;
    expect(openLink(INVITE, "outside")).toBe(true);
    expect(store.openCore).not.toHaveBeenCalled();
    expect(takeInvite()).toBe(`https://team.example.test/invite/${T}`);
    store.setup.open = false;
    expect(openLink(INVITE, "outside")).toBe(true);
    expect(store.openCore).toHaveBeenCalledWith("settings", "accounts", { section: "accounts", join: "invite", n: expect.any(Number) });
    expect(JSON.stringify(store.openCore.mock.calls)).not.toContain(T);
    expect(takeInvite()).toBe(`https://team.example.test/invite/${T}`);
  });
  it("says so when it is not whole, and goes nowhere", () => {
    store.openCore.mockReset();
    expect(openLink("mini://join?token=abc", "outside")).toBe(false);
    expect(store.toast).toHaveBeenCalledWith(expect.stringContaining("not complete"), { icon: "warn" });
    expect(store.openCore).not.toHaveBeenCalled();
    expect(takeInvite()).toBeUndefined();
  });
});

describe("a link to a request form of an app made in Builder", () => {
  const form = (ws: string) => `mini://open?app=local.desk&item=form.abc123&ws=${ws}`;
  it("opens the form, without the app, and moves to its workspace first when the reader is elsewhere", async () => {
    store.active.value = { account: "acct_1", org: "org_b", workspace: "acct_1/ws_b" };
    expect(openLink(form("ws_b"))).toBe(true);
    expect(store.openForms).toHaveBeenCalledWith({ app: "local.desk", form: "form.abc123" });
    expect(store.switchContext).not.toHaveBeenCalled();
    store.openForms.mockClear(); store.active.value = HOME;
    expect(openLink(form("ws_b"))).toBe(true);
    await settle();
    expect(store.switchContext).toHaveBeenCalledWith({ account: "acct_1", org: "org_b", workspace: "acct_1/ws_b" });
    expect(store.openForms).toHaveBeenCalledTimes(1);
  });
  it("opens nothing for somebody who is not in that workspace, or from outside Mini", async () => {
    openLink(form("ws_other"));
    await settle();
    expect(store.toast).toHaveBeenCalledWith(LINK_NOT_YOURS, expect.anything());
    openLink(form("ws_b"), "outside");
    await settle();
    expect(store.openForms).not.toHaveBeenCalled();
    expect(store.switchContext).not.toHaveBeenCalled();
  });
});
