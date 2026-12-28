// @vitest-environment happy-dom
// Who can do what in an app made in Builder, in the shell against a small stand-in for the Portal. The Portal's own checks are
// tested where they are made (crates/mini-portal/tests/integration/collab.rs).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { CollabScope } from "@mini/types";
import { closeWhoCanDo, openWhoCanDo, rolesSheet } from "../state/appRolesStore";
import { connection, contexts, status, toasts } from "../state/store";
import { statusScope } from "../state/teamStatus";
import { type GoneItem, goneTaps } from "../state/sharedItems";
import { AppRolesDialog } from "./AppRolesDialog";

type Entry = { value: unknown; seq: number; tomb?: true };
type Op = { op: string; id: string; value?: unknown; ifSeq?: number };
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
const portal = vi.hoisted(() => ({ members: [] as unknown[], project: [] as unknown[], can: "manage" as string | null, entries: {} as Record<string, unknown>, seq: 1, sent: [] as unknown[][], path: "", down: false, say: null as string | null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, portal: async (_a: string, method: string, path: string, body?: { ops: Op[] }) => {
    await Promise.resolve();
    if (portal.down) throw new m.HostError(502, { code: "no", message: "Portal is away." } as never);
    if (path.includes("/collab/")) {
      portal.path = path;
      const entries = portal.entries as Record<string, Entry>;
      if (method === "GET") return structuredClone({ entries, seq: portal.seq, capabilities: { canWrite: true }, ...(portal.can ? { made: { can: portal.can } } : {}) });
      portal.sent.push(must(body).ops);
      if (portal.say) return { rejected: [{ code: portal.say }] };
      // As the Portal compares: one that is not there, or was removed, counts as 0.
      const at = (id: string) => (entries[id] && !entries[id].tomb ? entries[id].seq : 0);
      if (must(body).ops.some((o) => o.ifSeq !== undefined && o.ifSeq !== at(o.id))) return { rejected: [{ code: "conflict" }] };
      for (const o of must(body).ops) entries[o.id] = o.op === "del" ? { value: null, seq: ++portal.seq, tomb: true } : { value: o.value, seq: ++portal.seq };
      return { rejected: [] };
    }
    if (path === "projects/p1/members") return { members: structuredClone(portal.project) };
    return path.startsWith("workspaces/ws/members") ? { members: structuredClone(portal.members) } : { members: path.includes("role=owner") ? [{ userId: "u_olga", name: "Olga", role: "owner" }] : [] };
  } } };
});

let root: HTMLElement;
const flush = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 30; i++) await Promise.resolve(); });
const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
const text = () => dialog()?.textContent ?? "";
const P = (userId: string, name: string, role: string) => ({ userId, name, role });
const choice = (label: string) => [...must(dialog()).querySelectorAll<HTMLElement>("button")].find((b) => b.getAttribute("aria-label")?.startsWith(label));
const rows = () => [...must(dialog()).querySelectorAll("ul.who-sees > li")].map((li) => `${li.querySelector(".who-sees-text > span")?.textContent}: ${li.querySelector(".who-do-says")?.textContent ?? li.querySelector("button")?.textContent}`);
const pick = async (label: string, option: string) => {
  await act(async () => { must(choice(label)).click(); }); await flush();
  await act(async () => { must([...document.querySelectorAll<HTMLElement>("[role=option]")].find((o) => o.textContent?.startsWith(option))).click(); }); await flush(60);
};
const press = async (label: string) => { await act(async () => { must([...must(dialog()).querySelectorAll("button")].find((b) => b.textContent === label)).click(); }); await flush(60); };
const scopeIn = (project: boolean): CollabScope => { const s = must(statusScope.peek()) as CollabScope; return project ? { ...s, kind: "project", projectId: "acc/p1", label: { ...s.label, project: "Hiring" } } as CollabScope : s; };
const ALL = "What everyone in Design can do";
const open = async (key = "k1", project = false) => { let was = false; await act(async () => { was = openWhoCanDo({ scope: scopeIn(project), appId: "local.crm", name: "CRM", key }); }); await flush(); return was; };

beforeEach(async () => {
  root = document.createElement("div"); document.body.appendChild(root);
  Object.assign(portal, { can: "manage", seq: 1, sent: [], path: "", down: false, say: null,
    entries: { sharing: { value: { on: true, by: { id: "u_me", name: "Ben" }, at: 5 }, seq: 1 } },
    members: [P("u_me", "Ben", "member"), P("u_asha", "Asha", "admin"), P("u_cal", "Cal", "member"), P("u_vic", "Vic", "viewer")] });
  status.value = "online" as never; connection.value = "online"; toasts.value = [];
  contexts.value = {
    active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [{ id: "local:me", name: "Mine" }],
    accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Ben" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role: "member", projects: [] }] }] }],
  } as never;
  await act(async () => { render(h(AppRolesDialog, {}), root); }); await flush();
});
afterEach(async () => { await act(async () => { closeWhoCanDo(); render(null, root); }); root.remove(); });

describe("who can do what in an app somebody made", () => {
  it("lists everybody, with a choice only where one can be made", async () => {
    expect(await open()).toBe(true);
    expect(portal.path).toBe("orgs/org/collab/workspace/ws/local.crm/k1.sharing");
    expect(must(choice(ALL)).textContent).toContain("Can change everything");
    expect(rows()).toEqual(["Asha: Can manage", "Ben (you): Can manage", "Olga: Can manage", "Cal: Same as everyone", "Vic: Can look"]);
  });
  it("says it for one person, then takes it back with Undo", async () => {
    await open();
    await pick("What Cal can do", "Can add");
    // What holds for everybody is written first: what is said of one person counts only beside it.
    expect(portal.sent[0]).toMatchObject([{ op: "set", id: "roles", ifSeq: 0, value: { all: "edit", owner: { id: "u_me", name: "Ben" } } }, { op: "set", id: "role-u_cal", ifSeq: 0, value: { can: "add", name: "Cal" } }]);
    expect(rows()).toContain("Cal: Can add");
    expect(toasts.value.at(-1)).toMatchObject({ text: "Cal can add records in CRM now", action: "Undo" });
    await act(async () => { toasts.value.at(-1)?.onAction?.(); }); await flush(60);
    expect(rows()).toContain("Cal: Same as everyone");
    // Said again over what was taken back.
    await pick("What Cal can do", "Can manage");
    expect(rows()).toContain("Cal: Can manage");
  });
  it("lets go of the names of its records once not everybody sees them, and only then", async () => {
    const gone: GoneItem[] = [], tap = (g: GoneItem) => { gone.push(g); };
    goneTaps.add(tap);
    try {
      await open();
      await pick("What Cal can do", "Can add");
      expect(gone).toEqual([]);
      await pick("What Cal can do", "Cannot see it");
      expect(gone.map((g) => [g.appId, g.key, g.under, g.scope.key])).toEqual([["local.crm", "record:", true, scopeIn(false).key]]);
      await pick(ALL, "Can look");
      expect(gone).toHaveLength(1);
    } finally { goneTaps.delete(tap); }
  });
  it("says it for everybody, and keeps a viewer to a look", async () => {
    await open();
    await pick(ALL, "Cannot see it");
    expect(rows()).toEqual(["Asha: Can manage", "Ben (you): Can manage", "Olga: Can manage", "Cal: Same as everyone", "Vic: Cannot see it"]);
    await pick("What Vic can do", "Can look");
    expect(portal.sent.at(-1)).toMatchObject([{ op: "set", id: "role-u_vic", value: { can: "view" } }]);
    expect(rows()).toContain("Vic: Can look");
  });
  it("shows what somebody else said first, and says so", async () => {
    await open();
    portal.entries = { ...portal.entries, roles: { value: { all: "view", owner: { id: "u_me", name: "Ben" } }, seq: 9 } };
    await pick(ALL, "Can add");
    expect(must(dialog()?.querySelector("[role=alert]")).textContent).toContain("Someone else changed this first.");
    expect(must(choice(ALL)).textContent).toContain("Can look");
  });
  it("only tells it to somebody who does not manage the app", async () => {
    portal.can = "add"; portal.entries = { sharing: { value: { on: true, by: { id: "u_cal", name: "Cal" }, at: 5 }, seq: 1 }, roles: { value: { all: "add", owner: { id: "u_cal", name: "Cal" } }, seq: 2 } };
    await open();
    expect(text()).toContain("You can add records, and change the ones you added.");
    expect(text()).toContain("Cal looks after this app.");
    expect(choice(ALL)).toBeUndefined();
    expect(rows()).toContain("Ben (you): Can add");
  });
  it("says when the Portal is too old to hold anybody to it, and when it is away", async () => {
    portal.can = null; await open();
    expect(text()).toContain("your team's Portal has to be updated");
    await act(async () => closeWhoCanDo()); portal.can = "manage"; portal.down = true; await open();
    expect(text()).toContain("Mini could not read who can do what");
    portal.down = false; await act(async () => { must([...must(dialog()).querySelectorAll("button")].find((b) => b.textContent === "Try again")).click(); }); await flush();
    expect(choice(ALL)).toBeTruthy();
  });
  it("keeps the records to the people of the project the app is open in, and takes that back", async () => {
    portal.members = [...portal.members, P("u_dee", "Dee", "member"), P("u_eli", "Eli", "member")];
    portal.project = [P("u_me", "Ben", "manager"), P("u_cal", "Cal", "member"), P("u_vic", "Vic", "viewer")];
    await open("k1", true);
    expect(portal.path).toBe("orgs/org/collab/workspace/ws/local.crm/k1.sharing");
    expect(text()).toContain("Ben, Cal and Vic. Whoever joins Hiring later is let in here");
    await pick("What Eli can do", "Can add");
    await press("Only Hiring");
    expect(portal.sent.at(-1)).toMatchObject([{ op: "set", id: "roles", value: { all: "none" } }, { op: "set", id: "role-u_cal", value: { can: "edit" } }, { op: "del", id: "role-u_eli" }, { op: "set", id: "role-u_vic", value: { can: "view" } }]);
    expect(rows()).toEqual(["Asha: Can manage", "Ben (you): Can manage", "Olga: Can manage", "Cal: Can change everything", "Dee: Same as everyone", "Eli: Same as everyone", "Vic: Can look"]);
    expect(must(choice(ALL)).textContent).toContain("Cannot see it");
    expect(text()).not.toContain("Only Hiring");
    await act(async () => { toasts.value.at(-1)?.onAction?.(); }); await flush(60);
    expect(rows()).toContain("Eli: Can add"); expect(rows()).toContain("Cal: Same as everyone");
    expect(must(choice(ALL)).textContent).toContain("Can change everything");
  });
  it("offers to let in who joined the project since, and leaves out who was left out", async () => {
    portal.members = [...portal.members, P("u_dee", "Dee", "member"), P("u_eli", "Eli", "member"), P("u_fay", "Fay", "member")];
    portal.project = [P("u_me", "Ben", "manager"), P("u_cal", "Cal", "member"), P("u_dee", "Dee", "member"), P("u_eli", "Eli", "member")];
    const at = (can: string) => ({ value: { can, name: "x" }, seq: 3 });
    portal.entries = { ...portal.entries, roles: { value: { all: "none", owner: { id: "u_me", name: "Ben" } }, seq: 2 }, "role-u_cal": at("add"), "role-u_eli": at("none") };
    await open("k1", true);
    expect(text()).toContain("Dee is in Hiring and cannot see it");
    await press("Let them see it");
    expect(portal.sent.at(-1)).toMatchObject([{ op: "set", id: "roles", value: { all: "none" } }, { op: "set", id: "role-u_dee", value: { can: "edit" } }]);
    expect(toasts.value.at(-1)?.text).toBe("Dee can see the records in CRM now");
    expect(text()).not.toContain("is in Hiring");
  });
  it("names the workspace the records are in, and who in a project two workspaces share does not see them", async () => {
    portal.project = [P("u_me", "Ben", "member"), P("u_cal", "Cal", "member"), P("u_zed", "Zed", "manager"), P("u_ana", "Ana", "member")];
    const s = scopeIn(true);
    await act(async () => { openWhoCanDo({ scope: { ...s, sharedFrom: "Studio" }, appId: "local.crm", name: "CRM", key: "k1" }); }); await flush();
    expect(must(choice(ALL)).textContent).toContain("Can change everything");
    expect(text()).not.toContain("Studio");
    expect(rows().map((r) => r.split(":")[0])).toEqual(["Asha", "Ben (you)", "Olga", "Cal", "Vic"]);
    expect(text()).toContain("Ana and Zed are in Hiring but not in Design, so these records are not shown to them.");
  });
  it("offers nothing for a project where it changes nothing", async () => {
    portal.project = [P("u_me", "Ben", "manager")];
    await open("k1", true);
    expect(text()).not.toContain("Hiring");
  });
  it("opens for nobody's own workspace, and for no key that is not one", async () => {
    expect(await open("../x")).toBe(false);
    expect(rolesSheet.value).toBeNull();
  });
});
