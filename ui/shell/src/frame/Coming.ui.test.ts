// @vitest-environment happy-dom
// Someone is coming, in the shell against a small stand-in for the Portal: when Home says it, what the dialog keeps and takes back, and
// what the person finds once they are here. state/coming.e2e.test.ts does the same against the real Portal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { comingId, comingValue, mailKey } from "../state/coming";
import { comingSheet, inviteCame, openComing, resetComingForTests } from "../state/comingStore";
import { helpSheet, resetFirstDayForTests } from "../state/firstDayStore";
import { resetNewHereForTests } from "../state/newHereStore";
import * as store from "../state/store";
import { apps, contexts, layout, status, toasts } from "../state/store";
import { resetShelfForTests } from "../state/teamShelf";
import { ComingCard } from "./ComingCard";
import { ComingDialog } from "./ComingDialog";
import { FirstDayCard } from "./FirstDayCard";
import { NewHereCard } from "./NewHereCard";

const BOARD = "dev.mini.teamboard", SCHEDULE = "dev.mini.schedule";
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
type Entry = { value: unknown; seq: number; by: string; at: number };
const portal = vi.hoisted(() => ({ calls: [] as { method: string; path: string; body?: unknown }[], answers: {} as Record<string, unknown>, rooms: {} as Record<string, Record<string, unknown>>, seq: 0, refuse: "" }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  // A room of the app's, by its name, that takes ops as the Portal does.
  const req = async (method: string, path: string, body?: { ops: { op: string; id: string; value?: unknown; ifSeq?: number }[] }) => {
    await Promise.resolve();
    const name = /\/([a-z-]+)(?:\/ops)?(?:\?|$)/.exec(path)?.[1] ?? "";
    portal.rooms[name] ??= {};
    const room = portal.rooms[name] as Record<string, Entry>;
    if (method === "GET") return { head: portal.seq, entries: room };
    portal.calls.push({ method, path: name, body });
    if (portal.refuse === name) throw new m.HostError(502, { code: "upstream_error", message: "down" } as never);
    const applied: object[] = [], rejected: object[] = [];
    (body?.ops ?? []).forEach((op, i) => {
      if (op.ifSeq !== undefined && op.ifSeq !== (room[op.id]?.seq ?? 0)) { rejected.push({ i, code: "conflict", seq: room[op.id]?.seq ?? 0 }); return; }
      portal.seq++;
      if (op.op === "set") room[op.id] = { value: op.value, seq: portal.seq, by: "u_me", at: Date.now() }; else delete room[op.id];
      applied.push({ i, seq: portal.seq });
    });
    return { applied, rejected };
  };
  const api = async (_a: string, method: string, path: string, body?: { assignee?: string | null }) => {
    await Promise.resolve();
    if (method === "PATCH") {
      portal.calls.push({ method, path, body });
      const t = (portal.answers["workspaces/ws/board"] as { tasks: { id: string; assignee: string | null; updatedAt: number }[] }).tasks.find((x) => path === `tasks/${x.id}`);
      if (!t || (body?.assignee && t.assignee)) throw new m.HostError(409, { code: "conflict", message: "A teammate changed assignee." } as never);
      t.assignee = body?.assignee ?? null; t.updatedAt++;
      return { task: { ...t } };
    }
    const tasks = (portal.answers["workspaces/ws/board"] as { tasks: { id: string; updatedAt: number }[] } | undefined)?.tasks ?? [];
    if (method === "POST" && path.endsWith("/tasks")) {
      const made = { id: "t_new", column: "todo", due: null, updatedAt: 1, ...body };
      portal.calls.push({ method, path, body }); tasks.push(made);
      return { task: { ...made } };
    }
    if (method === "DELETE") { portal.calls.push({ method, path }); tasks.splice(tasks.findIndex((t) => path === `tasks/${t.id}`), 1); return {}; }
    return structuredClone(portal.answers[path.split("?")[0]] ?? {});
  };
  return { ...m, req, api: { ...m.api, portal: api } };
});

let root: HTMLElement;
// Addresses are hashed on another thread, which takes as long as it takes: a flush waits until none is under way.
const hashing = new Set<Promise<unknown>>();
const digest = crypto.subtle.digest.bind(crypto.subtle);
vi.spyOn(crypto.subtle, "digest").mockImplementation((...a) => { const p = digest(...a); hashing.add(p); void p.finally(() => hashing.delete(p)); return p; });
const flush = (ms = 5) => act(async () => {
  do { await Promise.all(hashing); await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 30; i++) await Promise.resolve(); } while (hashing.size);
});
const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
const button = (name: string, from: ParentNode | null = dialog()) => [...must(from).querySelectorAll("button")].find((b) => b.textContent === name);
const click = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).click(); }); await flush(); };
const radio = (label: string) => must([...must(dialog()).querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))).querySelector("input");
const people = (...l: [string, string, string, string?][]) => { portal.answers["workspaces/ws/members"] = { members: l.map(([userId, name, email, role = "member"]) => ({ userId, name, email, role })) }; };
const tree = (role = "member", orgRole = "admin", me = { id: "u_me", name: "Asha", email: "asha@a.test" }) => ({
  active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [{ id: "local:me", name: "Mine" }],
  accounts: [{ id: "acc", status: "online", user: me, orgs: [{ id: "org", name: "Acme", role: orgRole, workspaces: [{ id: "acc/ws", name: "Design", role, projects: [] }] }] }],
}) as never;
const PRIYA = { id: "u_pri", name: "Priya", email: "Priya@A.test" };
const invite = (id: string, email: string, over: object = {}) => ({ id, email, status: "pending", createdBy: { id: "u_me" }, createdAt: 1, expiresAt: Date.now() + 864e5, workspaceIds: ["ws"], projectIds: [], ...over });
const show = async (quiet = false) => { await act(async () => { render(h("div", {}, h(FirstDayCard, { quiet }), h(ComingCard, { quiet }), h(ComingDialog, {})), root); }); await flush(); };
const again = async () => { await act(async () => { render(null, root); }); resetComingForTests(); await show(); };
const field = (label: string) => must([...must(dialog()).querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))?.parentElement?.querySelector<HTMLInputElement>("input, textarea, select"));
const fill = async (el: HTMLInputElement, v: string) => { await act(async () => { el.value = v; el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true })); }); await flush(); };
const task = (id: string, title: string, assignee: string | null = null) => ({ id, title, column: "todo", due: null, assignee, updatedAt: 1 });
const said = () => must(dialog()).textContent ?? "";

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  localStorage.clear(); resetComingForTests(); resetFirstDayForTests(); resetNewHereForTests(); resetShelfForTests();
  Object.assign(portal, { calls: [], rooms: {}, seq: 0, refuse: "" });
  portal.answers = {
    "workspaces/ws": { workspace: { id: "ws", createdBy: "u_x", description: "", leadUserId: null } },
    "workspaces/ws/board": { board: { id: "b", columns: [{ id: "todo" }, { id: "done" }] }, tasks: [task("t1", "Write the plan"), task("t2", "Ask the venue"), task("t3", "Hers", "user:u_me")] },
    "orgs/org/invites": { invites: [invite("i1", "priya@a.test")] },
  };
  people(["u_me", "Asha", "asha@a.test"]);
  status.value = "online" as never; toasts.value = []; layout.value = { mode: 1, items: [] } as never;
  apps.value = [BOARD, SCHEDULE].map((id) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name: id, views: [{ id: "main", title: "Main", slots: ["pane"] }] } })) as never;
  contexts.value = tree();
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); });

const card = () => root.querySelector<HTMLElement>(".coming");
const open = async (mail?: string) => { await show(); await act(async () => { openComing(mail); }); await flush(20); };

describe("on Home", () => {
  it("names who I invited here until something is ready or I put it away", async () => {
    await show();
    expect(card()?.querySelector("h2")?.textContent).toBe("You invited priya@a.test to Design");
    await click(button("Not now", card()));
    await again();
    expect(card()).toBeNull();
    portal.answers["orgs/org/invites"] = { invites: [invite("i1", "priya@a.test"), invite("i2", "sam@a.test")] };
    await act(async () => { inviteCame({ type: "portal.event", account: "acc", action: "invite.create" } as never); }); await flush();
    expect(card()?.querySelector("h2")?.textContent).toBe("You invited sam@a.test to Design");
    portal.rooms.starters = { [comingId(await mailKey("org", "sam@a.test"), "u_x")]: { value: comingValue({ key: await mailKey("org", "sam@a.test"), name: "Sam", byName: "Cara", words: "Hi", task: null }), seq: 1, by: "u_x", at: Date.now() } };
    await again();
    expect(card()).toBeNull();
  });
  it("is not for a viewer, for who may not invite, nor while addresses are held back", async () => {
    await show(true);
    expect(card()).toBeNull();
    for (const t of [tree("viewer", "member"), tree("admin", "member")]) { contexts.value = t; await again(); expect(card()).toBeNull(); }
  });
});

describe("getting it ready", () => {
  it("keeps a task and words for someone who was invited, without their address, and the notice takes it back", async () => {
    await show();
    await click(button("Get ready for them…", card())); await flush(20);
    expect(field("Who is coming").value).toBe("priya@a.test");
    expect((button("Keep it ready") as HTMLButtonElement).disabled).toBe(true);
    await click(radio("Write the plan"));
    await click(button("Keep it ready"));
    expect([said().includes("Say what they are called."), portal.calls]).toEqual([true, []]);
    await fill(field("Their name"), "Priya");
    await fill(field("A few words"), "Start with the plan");
    await click(button("Keep it ready")); await flush(20);
    expect(dialog()).toBeNull();
    const id = comingId(await mailKey("org", "priya@a.test"), "u_me");
    expect(portal.rooms.starters[id]).toMatchObject({ value: { name: "Priya", byName: "Asha", words: "Start with the plan", task: { id: "t1", title: "Write the plan" } } });
    expect(JSON.stringify(portal.calls)).not.toContain("@");
    expect(portal.calls.map((c) => c.path)).toEqual(["starters"]);
    expect(card()).toBeNull();
    await act(async () => { must(toasts.value.find((t) => t.text === "Ready for Priya. They find it on Home here")).onAction?.(); }); await flush(20);
    expect([portal.rooms.starters, toasts.value.some((t) => t.text === "It is as it was"), !!card()]).toEqual([{}, true, true]);
  });
  it("offers the invite for somebody who has none yet, with their address, to whoever may invite", async () => {
    const opened = vi.spyOn(store, "openView").mockReturnValue(null as never);
    const ready = async (name: string, mail: string) => {
      await act(async () => { openComing(); }); await flush(20);
      const who = must(dialog()).querySelector("select");
      if (who) await fill(field("Who is coming"), "-");
      await fill(field("Their name"), name); await fill(field("The email address"), mail); await fill(field("A few words"), "Hi");
      await click(button("Keep it ready")); await flush(20);
      return must(toasts.value.find((t) => t.text.startsWith(`Ready for ${name}.`)));
    };
    apps.value = [...apps.value, { id: "dev.mini.portal", enabled: true, scope: { kind: "local" }, manifest: { id: "dev.mini.portal", name: "Portal", views: [{ id: "main", title: "Main", slots: ["pane"] }] } }] as never;
    await show();
    const drew = await ready("Drew", " Drew@A.test ");
    expect([drew.text, drew.action, drew.second?.label]).toEqual(["Ready for Drew. They find it on Home once they join", "Undo", "Invite them…"]);
    must(drew.second).run();
    expect(opened).toHaveBeenCalledWith(expect.objectContaining({ appId: "dev.mini.portal", params: { section: "members", workspace: "ws", invite: expect.stringMatching(/^\d{13}$/), mail: "drew@a.test" } }));
    // Invited already, and for somebody who may not invite: only Undo.
    expect((await ready("Priya", "priya@a.test")).second).toBeUndefined();
    contexts.value = tree("admin", "member"); await flush();
    expect((await ready("Sam", "sam@a.test")).second).toBeUndefined();
    opened.mockRestore();
  });
  it("takes any address, says which one is wrong, and turns to somebody who is here already", async () => {
    contexts.value = tree("admin", "member");
    people(["u_me", "Asha", "asha@a.test"], ["u_ben", "Ben", "Ben@a.test"]);
    await open();
    expect(must(dialog()).querySelector("select")).toBeNull();
    await fill(field("Their name"), "Ben"); await fill(field("A few words"), "Hi"); await fill(field("The email address"), "ben");
    await click(button("Keep it ready"));
    expect(said()).toContain("Enter the address they will join with.");
    await fill(field("The email address"), " BEN@a.test ");
    await click(button("Keep it ready")); await flush(20);
    expect([said().includes("Ben is in Design already."), portal.calls]).toEqual([true, []]);
    await click(button("Get Ben started…"));
    expect([comingSheet.value, helpSheet.value?.to]).toEqual([null, "u_ben"]);
  });
  it("lists what is ready, lets me change and take out my own, and marks a kept task", async () => {
    const put = async (mail: string, by: string, name: string) => { const key = await mailKey("org", mail); portal.seq++; portal.rooms.starters ??= {}; portal.rooms.starters[comingId(key, by)] = { value: comingValue({ key, name, byName: by === "u_me" ? "Asha" : "Cara", words: "Hi", task: name === "Priya" ? { id: "t1", title: "Write the plan" } : null }), seq: portal.seq, by, at: Date.now() }; };
    await put("priya@a.test", "u_me", "Priya"); await put("sam@a.test", "u_x", "Sam");
    await open();
    expect(said()).toContain("kept for Priya");
    const rows = () => [...must(dialog()).querySelectorAll(".coming-list li")];
    expect(rows().map((r) => r.querySelectorAll("button").length).sort()).toEqual([0, 2]);
    await click(must(dialog()).querySelector<HTMLElement>("[aria-label='Change what is ready for Priya']"));
    expect([said().includes("Change what is ready for Priya"), field("Their name").value, field("A few words").value, radio("Write the plan")?.checked, said().includes("email address")]).toEqual([true, "Priya", "Hi", true, false]);
    await click(radio("No task"));
    await click(button("Save the change")); await flush(20);
    expect(portal.rooms.starters[comingId(await mailKey("org", "priya@a.test"), "u_me")]).toMatchObject({ value: { words: "Hi" } });
    expect(JSON.stringify(portal.rooms.starters)).not.toContain("t1");
    await act(async () => { openComing(); }); await flush(20);
    await click(must(dialog()).querySelector<HTMLElement>("[aria-label='Take out what is ready for Priya']")); await flush(20);
    expect([rows().length, toasts.value.some((t) => t.text === "Nothing is kept for Priya any more")]).toEqual([1, true]);
  });
  it("lets a task be written for them, which goes off the board again when it is not kept or is taken back", async () => {
    portal.answers["workspaces/ws/board"] = { board: { id: "b", columns: [{ id: "todo" }, { id: "done" }] }, tasks: [task("t3", "Hers", "user:u_me")] };
    const board = () => (portal.answers["workspaces/ws/board"] as { tasks: { id: string }[] }).tasks.map((t) => t.id);
    await open("priya@a.test");
    expect(said()).toContain("The board has no free task. This one goes on it, and stays free until they take it.");
    await fill(field("Their name"), "Priya");
    const box = () => must(must(dialog()).querySelector<HTMLInputElement>("[aria-label='What is the task']"));
    await fill(box(), " Read  the brief");
    portal.refuse = "starters";
    await click(button("Keep it ready")); await flush(20);
    expect([!!must(dialog()).querySelector("[role=alert]"), box().value, board()]).toEqual([true, " Read  the brief", ["t3"]]);
    portal.refuse = ""; portal.calls = [];
    await click(button("Keep it ready")); await flush(20);
    expect(portal.calls[0]).toEqual({ method: "POST", path: "workspaces/ws/tasks", body: { title: "Read the brief" } });
    expect(Object.values(portal.rooms.starters)).toMatchObject([{ value: { name: "Priya", task: { id: "t_new", title: "Read the brief" } } }]);
    await act(async () => { must(toasts.value.at(-1)).onAction?.(); }); await flush(20);
    expect([portal.rooms.starters, board(), toasts.value.at(-1)?.text]).toEqual([{}, ["t3"], "It is as it was"]);
  });
  it("says when it did not go through and keeps what was typed", async () => {
    await open("priya@a.test");
    await fill(field("Their name"), "Priya"); await fill(field("A few words"), "Hi");
    portal.refuse = "starters";
    await click(button("Keep it ready")); await flush(20);
    expect([!!must(dialog()).querySelector("[role=alert]"), field("Their name").value, field("A few words").value]).toEqual([true, "Priya", "Hi"]);
  });
});

describe("once they are here", () => {
  const ready = async () => { const key = await mailKey("org", "priya@a.test"); portal.rooms.starters = { [comingId(key, "u_me")]: { value: comingValue({ key, name: "Priya", byName: "Asha", words: "Start with the plan", task: { id: "t1", title: "Write the plan" } }), seq: 1, by: "u_me", at: Date.now() - 40 * 864e5 } }; };
  const theirs = async () => {
    await ready();
    contexts.value = tree("member", "member", PRIYA);
    people(["u_me", "Asha", "asha@a.test"], ["u_pri", "Priya", "Priya@A.test"]);
    portal.answers["orgs/org/members"] = { members: [{ userId: "u_pri", name: "Priya", joinedAt: Date.now() }] };
    await act(async () => { render(h(NewHereCard, { quiet: false }), root); }); await flush(20);
  };
  it("greets them with the words and the task, and a press makes it theirs", async () => {
    await theirs();
    expect([root.querySelector(".new-here-words li")?.textContent, root.querySelector(".home-row-title")?.textContent, root.querySelector(".home-row-sub")?.textContent]).toEqual(["Start with the planAsha", "Write the plan", "Kept for you by Asha"]);
    await click(button("Take the first task", root)); await flush(20);
    expect(portal.calls).toEqual([{ method: "PATCH", path: "tasks/t1", body: { assignee: "user:u_pri", base: { assignee: null, assigneeLabel: null } } }]);
    expect(toasts.value.some((t) => t.text === "“Write the plan” is yours")).toBe(true);
  });
  it("says so when somebody took it a moment before", async () => {
    await theirs();
    (portal.answers["workspaces/ws/board"] as { tasks: { assignee: string | null }[] }).tasks[0].assignee = "user:u_x";
    await click(button("Take the first task", root)); await flush(20);
    expect(toasts.value.some((t) => t.text === "Somebody else took “Write the plan” a moment ago")).toBe(true);
  });
  it("tells whoever had it ready that they came, and what is on their Home", async () => {
    await show();
    await ready();
    people(["u_me", "Asha", "asha@a.test"], ["u_pri", "Priya", "Priya@A.test"]);
    await act(async () => { render(null, root); }); resetFirstDayForTests(); await show();
    const joined = must(root.querySelector(".first-day"));
    expect([joined.querySelector("h2")?.textContent, joined.querySelector("p")?.textContent]).toEqual(["Priya joined Design", "What you had ready is on their Home: “Write the plan” and a few words. A time to say hello is still missing."]);
    expect(button("Say hello to Priya…", joined)).toBeTruthy();
  });
});
