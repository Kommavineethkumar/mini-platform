// @vitest-environment happy-dom
// Who can see this, in the shell against a small stand-in for the Portal: the list, why somebody can only look, and asking for more.
// state/whoCanSee.e2e.test.ts does the same with an admin, a viewer and a guest on the real Portal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { confirmDlg, contexts, layout, paletteOpen, status, toasts } from "../state/store";
import { closeWhoSees, openWhoSees, seeSheet } from "../state/whoCanSeeStore";
import { paletteCommands, runCommand } from "./commands";
import { WhoCanSeeDialog } from "./WhoCanSeeDialog";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
const portal = vi.hoisted(() => ({ answers: {} as Record<string, unknown>, sent: [] as { path: string; body: unknown }[], down: false, org: null as ((method: string, path: string, body?: { role?: string; userId?: string }) => void) | null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, portal: async (_a: string, method: string, path: string, body?: unknown) => {
    await Promise.resolve();
    const v = portal.answers[path];
    if (portal.down || typeof v === "number") throw new m.HostError(portal.down ? 502 : (v as number), { code: "no", message: "Portal is away." } as never);
    if (portal.org && method !== "GET") { portal.sent.push({ path: `${method} ${path}`, body }); portal.org(method, path, body as { role?: string; userId?: string }); return {}; }
    if (method === "POST") { portal.sent.push({ path, body }); return path.endsWith("/messages") ? {} : { conversation: { id: "dm1" } }; }
    return structuredClone(v ?? { members: [] });
  } } };
});

let root: HTMLElement;
const flush = (ms = 8) => act(async () => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 30; i++) await Promise.resolve(); });
const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
const button = (name: string) => [...must(dialog()).querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);
const click = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).click(); }); await flush(); };
const group = (name: string) => [...(dialog()?.querySelectorAll(`section[aria-label="${name}"] li .who-sees-text`) ?? [])].map((e) => e.textContent);
const P = (userId: string, name: string, role: string) => ({ userId, name, role });
const tree = (role: string, project = false) => ({
  active: { account: "acc", org: "org", workspace: "acc/ws", ...(project ? { project: "acc/atlas" } : {}) }, local: [{ id: "local:me", name: "Mine" }],
  accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Ben" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role, projects: project ? [{ id: "acc/atlas", name: "Atlas", role }] : [] }] }] }],
}) as never;
const show = async () => { await act(async () => { render(h(WhoCanSeeDialog, {}), root); }); await flush(); };
const open = async (item?: string) => { await act(async () => { openWhoSees(undefined, item ? { item } : {}); }); await flush(); };

beforeEach(async () => {
  root = document.createElement("div"); document.body.appendChild(root);
  Object.assign(portal, { sent: [], down: false, org: null, answers: {
    "orgs/org/members?role=owner": { members: [P("u_olga", "Olga", "owner")] },
    "workspaces/ws/members": { members: [P("u_me", "Ben", "viewer"), P("u_asha", "Asha", "admin"), P("u_cal", "Cal", "member")] },
  } });
  status.value = "online" as never; toasts.value = []; layout.value = { mode: 1, items: [] } as never; paletteOpen.value = false;
  contexts.value = tree("viewer");
  await show();
});
afterEach(async () => { await act(async () => { closeWhoSees(); render(null, root); }); root.remove(); });

describe("who can see this", () => {
  it("says it in a sentence, then names everybody in two groups", async () => {
    contexts.value = tree("member");
    portal.answers["workspaces/ws/members"] = { members: [P("u_me", "Ben", "member"), P("u_asha", "Asha", "admin"), P("u_vic", "Vic", "viewer")] };
    await open("Launch plan");
    expect(dialog()?.querySelector("h2,h1")?.textContent).toBe("Who can see “Launch plan”");
    expect(dialog()?.textContent).toContain("4 people can see this. 3 can change it, and 1 can only look.");
    expect(group("Can change it")).toEqual(["AshaAdmin of Design", "Ben (you)Member", "OlgaOwner of Acme"]);
    expect(group("Can look, not change it")).toEqual(["VicViewer in Design"]);
    expect(button("Ask for access…")).toBeUndefined();
  });
  it("tells someone who can only look why, and sends their question to a person who can change that", async () => {
    await open();
    expect(dialog()?.textContent).toContain("You are a viewer in Design");
    await click(button("Ask for access…"));
    const words = must(dialog()?.querySelector("textarea"));
    expect(words.value).toContain("I can look at Design but not change it.");
    expect([...must(dialog()?.querySelector("select")).options].map((o) => o.textContent)).toEqual(["Asha", "Olga"]);
    expect(portal.sent).toEqual([]);
    await click(button("Send to Asha"));
    expect(portal.sent[0]).toEqual({ path: "orgs/org/conversations", body: { kind: "dm", members: ["user:u_asha"] } });
    expect(portal.sent[1]).toMatchObject({ path: "orgs/org/conversations/dm1/messages", body: { body: words.value } });
    expect(dialog()).toBeNull();
    expect(toasts.value.at(-1)?.text).toBe("Your question is with Asha");
  });
  it("keeps the words when they did not arrive, and sends them again as the same message", async () => {
    await open(); await click(button("Ask for access…"));
    portal.answers["orgs/org/conversations/dm1/messages"] = 502;
    await click(button("Send to Asha"));
    expect(dialog()?.querySelector("[role=alert]")?.textContent).toBeTruthy();
    delete portal.answers["orgs/org/conversations/dm1/messages"];
    await click(button("Send to Asha"));
    expect(portal.sent.filter((s) => s.path.endsWith("/messages"))).toHaveLength(1);
    expect(dialog()).toBeNull();
  });
  it("gives a guest of one project the words to take with them, and never calls the list whole", async () => {
    contexts.value = tree("viewer", true);
    portal.answers = { "orgs/org/members?role=owner": { members: [P("u_olga", "Olga", "owner")] }, "orgs/org/members?role=guest": { members: [P("u_me", "Ben", "guest")] }, "workspaces/ws/members": 403, "projects/atlas/members": { members: [P("u_me", "Ben", "viewer"), P("u_pia", "Pia", "manager")] } };
    await open();
    expect(dialog()?.textContent).toContain("You are a guest of Acme.");
    expect(dialog()?.textContent).toContain("Everyone in Design can see this too.");
    await click(button("Ask for access…"));
    // The manager of the project cannot make a guest a member, so only Olga is named.
    expect(dialog()?.textContent).toContain("send them to Olga your own way");
    expect(dialog()?.textContent).not.toContain("Pia");
    expect(button("Copy")).toBeTruthy();
    expect(portal.sent).toEqual([]);
  });
  it("lets an admin change what somebody can do, reads the list again, and takes it back", async () => {
    contexts.value = tree("admin");
    const people = [P("u_me", "Ben", "admin"), P("u_vic", "Vic", "viewer"), P("u_cal", "Cal", "member")];
    portal.answers["workspaces/ws/members"] = { members: people };
    portal.org = (method, path, body) => { const id = body?.userId ?? path.split(/[/?]/).at(method === "DELETE" ? 3 : -1), at = people.findIndex((p) => p.userId === id); if (method === "DELETE") people.splice(at, 1); else if (at < 0) people.push(P("u_cal", "Cal", body?.role ?? "")); else people[at].role = body?.role ?? ""; };
    const pick = async (who: string, row: string) => { await click(button(`Change what ${who} can do`)); await click([...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent === row)); await flush(60); };
    await open();
    expect(button("Change what Ben can do")).toBeUndefined();
    expect(button("Change what Olga can do")).toBeUndefined();
    await pick("Vic", "Let Vic change things here");
    expect(portal.sent).toEqual([{ path: "POST workspaces/ws/members", body: { userId: "u_vic", role: "member", from: "viewer" } }]);
    await vi.waitFor(() => expect(group("Can look, not change it")).toEqual([]));
    expect(toasts.value.at(-1)).toMatchObject({ text: "Vic can change things in Design now", action: "Undo" });
    await act(async () => { toasts.value.at(-1)?.onAction?.(); }); await flush(60);
    await vi.waitFor(() => expect(group("Can look, not change it")).toEqual(["VicViewer in Design"]));
    expect(portal.sent.at(-1)?.body).toEqual({ userId: "u_vic", role: "viewer", from: "member" });
    // Taking somebody out asks first.
    await pick("Cal", "Take Cal out of Design…");
    expect(portal.sent).toHaveLength(2);
    expect(confirmDlg.value).toMatchObject({ title: "Take Cal out of Design?", danger: true });
    await act(async () => { await confirmDlg.value?.run(); }); await flush(60);
    expect(portal.sent.at(-1)).toEqual({ path: "DELETE workspaces/ws/members/u_cal?from=member", body: undefined });
    await vi.waitFor(() => expect(dialog()?.textContent).not.toContain("Cal"));
    confirmDlg.value = null;
  });
  it("offers no change to somebody who does not manage the place, and says why when the Portal refuses one", async () => {
    contexts.value = tree("member");
    portal.answers["workspaces/ws/members"] = { members: [P("u_me", "Ben", "member"), P("u_vic", "Vic", "viewer")] };
    await open();
    expect(dialog()?.querySelectorAll("[aria-haspopup=menu]")).toHaveLength(0);
    await act(async () => { closeWhoSees(); }); contexts.value = tree("admin");
    portal.answers["workspaces/ws/members"] = { members: [P("u_me", "Ben", "admin"), P("u_vic", "Vic", "viewer")] };
    await open();
    portal.down = true;
    await click(button("Change what Vic can do")); await click(document.querySelector<HTMLElement>("[role=menuitem]"));
    expect(toasts.value.at(-1)).toMatchObject({ icon: "warn" });
    expect(toasts.value.at(-1)?.text).not.toContain("now");
  });
  it("says so when it cannot be read, and reads it again", async () => {
    portal.down = true; await open();
    expect(dialog()?.textContent).toContain("Mini could not read who can see this");
    expect(dialog()?.textContent).not.toContain("can see this.");
    portal.down = false; await click(button("Try again"));
    expect(group("Can change it")).toHaveLength(3);
  });
  it("is in the command bar for a place that is shared, and not in one's own", async () => {
    const row = () => paletteCommands().find((c) => c.name === "whoCanSee");
    expect(row()?.available()).toBe(true);
    await act(async () => { runCommand("whoCanSee"); }); await flush();
    expect(seeSheet.value?.scope.workspaceId).toBe("acc/ws");
    closeWhoSees();
    contexts.value = { ...(tree("admin") as object), active: { account: null, org: null, workspace: "local:me" } } as never;
    expect(row()?.available()).toBe(false);
    openWhoSees();
    expect(seeSheet.value).toBeNull();
  });
});
