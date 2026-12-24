// @vitest-environment happy-dom
// Inviting people to a workspace with nobody else in it, in the shell against a small stand-in for the Portal: when Home says it,
// what the button opens, and who finds it in the command bar.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { lookInvites, resetInviteForTests } from "../state/inviteStore";
import { apps, connection, contexts, layout, status } from "../state/store";
import * as store from "../state/store";
import { lookAlone, resetAloneForTests } from "../state/teamSize";
import { PALETTE_COMMANDS, runCommand } from "./commands";
import { InviteCard } from "./InviteCard";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
const portal = vi.hoisted(() => ({ answers: {} as Record<string, unknown>, calls: [] as string[], down: false }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const api = async (_a: string, method: string, path: string) => {
    await Promise.resolve();
    portal.calls.push(`${method} ${path}`);
    if (portal.down && path.endsWith("/invites")) throw new m.HostError(502, { code: "upstream_error", message: "down" } as never);
    return structuredClone(portal.answers[path] ?? {});
  };
  return { ...m, req: async () => ({ head: 0, entries: {} }), api: { ...m.api, portal: api } };
});

let root: HTMLElement;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); for (let i = 0; i < 30; i++) await Promise.resolve(); });
const tree = (orgRole = "owner", project = false) => ({
  active: { account: "acc", org: "org", workspace: "acc/ws", ...(project ? { project: "acc/p1" } : {}) }, local: [{ id: "local:me", name: "Mine" }],
  accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Asha" }, orgs: [{ id: "org", name: "Acme", role: orgRole, workspaces: [{ id: "acc/ws", name: "Design", role: "admin", projects: [{ id: "acc/p1", name: "Launch", role: "manager" }] }] }] }],
}) as never;
const people = (...ids: string[]) => { portal.answers["workspaces/ws/members"] = { members: ids.map((userId) => ({ userId, name: userId, role: "member" })) }; };
const pending = { id: "i1", email: "priya@a.test", status: "pending", createdBy: { id: "u_me" }, createdAt: 1, expiresAt: Date.now() + 864e5, workspaceIds: ["ws"], projectIds: [] };
const show = async (quiet = false) => { await act(async () => { await lookAlone(); }); await act(async () => { render(h(InviteCard, { quiet }), root); }); await flush(); };
const card = () => root.querySelector<HTMLElement>(".invite-offer");
const click = async (name: string) => { await act(async () => { must([...must(card()).querySelectorAll("button")].find((b) => b.textContent === name)).click(); }); await flush(); };
const row = () => must(PALETTE_COMMANDS.find((c) => c.name === "invitePeople"));

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  localStorage.clear(); resetAloneForTests(); resetInviteForTests();
  Object.assign(portal, { calls: [], down: false, answers: { "orgs/org/invites": { invites: [] } } });
  people("u_me");
  status.value = { ...(status.value ?? {}), health: "ok" } as never; layout.value = { mode: 1, items: [] } as never;
  apps.value = [{ id: "dev.mini.portal", enabled: true, scope: { kind: "local" }, manifest: { id: "dev.mini.portal", name: "Portal", views: [{ id: "main", title: "Main", slots: ["pane"] }] } }] as never;
  contexts.value = tree();
});
afterEach(async () => { vi.restoreAllMocks(); await act(async () => { render(null, root); }); root.remove(); contexts.value = null; });

describe("on Home", () => {
  it("offers to invite people while I am the only one, and opens the Portal's own dialog for this workspace", async () => {
    const opened = vi.spyOn(store, "openView").mockReturnValue(null as never);
    await show();
    expect(connection.value).toBe("online");
    expect(card()?.querySelector("h2")?.textContent).toBe("You are the only one in Design");
    await click("Invite people…");
    expect(opened).toHaveBeenCalledWith({ appId: "dev.mini.portal", viewId: "main", params: { section: "members", workspace: "ws", invite: expect.stringMatching(/^\d{13}$/) } });
    expect(portal.calls.every((c) => c.startsWith("GET"))).toBe(true);
  });

  it("stays away for good after Not now, in this workspace", async () => {
    await show();
    await click("Not now");
    expect(card()).toBeNull();
    await act(async () => { render(null, root); }); resetInviteForTests();
    await show();
    expect(card()).toBeNull();
  });

  it("goes once somebody was invited", async () => {
    await show();
    portal.answers["orgs/org/invites"] = { invites: [pending] };
    await act(async () => { for (const tap of store.eventTaps) tap({ type: "portal.event", account: "acc", action: "invite.create" } as never); }); await flush();
    expect(card()).toBeNull();
  });

  it("is not there with a teammate, in a project, for who may not invite, while quiet, without the Portal app or when the Portal does not answer", async () => {
    const gone = async (set: () => void, quiet = false) => {
      await act(async () => { render(null, root); }); resetAloneForTests(); resetInviteForTests();
      people("u_me"); portal.down = false; contexts.value = tree(); apps.value = apps.value.map((a) => ({ ...a, enabled: true })); set();
      await show(quiet);
      expect(card()).toBeNull();
    };
    await gone(() => people("u_me", "u_ben"));
    await gone(() => { contexts.value = tree("owner", true); });
    await gone(() => { contexts.value = tree("member"); });
    await gone(() => {}, true);
    await gone(() => { apps.value = apps.value.map((a) => ({ ...a, enabled: false })); });
    await gone(() => { portal.down = true; });
    await gone(() => { contexts.value = { active: { workspace: "local:me" }, local: [{ id: "local:me", name: "Mine" }], accounts: [] } as never; });
  });
});

describe("in the command bar", () => {
  it("is there for whoever may invite, also with a team, and nowhere else", async () => {
    people("u_me", "u_ben");
    await act(async () => { await lookAlone(); await lookInvites(); });
    expect(row().available()).toBe(true);
    const opened = vi.spyOn(store, "openView").mockReturnValue(null as never);
    await act(async () => { runCommand("invitePeople"); });
    expect(opened).toHaveBeenCalledTimes(1);
    contexts.value = tree("member");
    expect(row().available()).toBe(false);
    contexts.value = tree("owner", true);
    expect(row().available()).toBe(false);
    contexts.value = null;
    expect(row().available()).toBe(false);
  });
});
