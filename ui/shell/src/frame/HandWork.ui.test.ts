// @vitest-environment happy-dom
// Handing work over, in the shell against a small stand-in for the Portal: what the dialog lists and says, what a press moves, what it
// says when some of it stayed, and the card the teammate finds. state/handWork.e2e.test.ts does the same with people on the real Portal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { resetAppRecordsForTests } from "../state/appRecords";
import { made } from "../state/appRecordsFixture";
import { closeWhoCanDo, openWhoCanDo } from "../state/appRolesStore";
import { activeTeamScope } from "../state/itemDiscussions";
import { overId, overValue } from "../state/handWork";
import { handSheet, handedCame, openHand, resetHandForTests } from "../state/handWorkStore";
import { apps, contexts, layout, paletteOpen, status, toasts } from "../state/store";
import { resetStatusForTests, wireStatus } from "../state/teamStatus";
import { ASK_ID, askValue } from "../state/whoToAsk";
import { askSheet, resetAskForTests } from "../state/whoToAskStore";
import { paletteCommands, runCommand } from "./commands";
import { AppRolesDialog } from "./AppRolesDialog";
import { HandWorkDialog } from "./HandWorkDialog";
import { HandedWorkCard } from "./HandedWorkCard";
import { WorkLeftCard } from "./WorkLeftCard";

const BOARD = "dev.mini.teamboard", SCHEDULE = "dev.mini.schedule";
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
type Entry = { value: unknown; seq: number; by: string; at: number };
const portal = vi.hoisted(() => ({ calls: [] as { method: string; path: string; body?: unknown }[], answers: {} as Record<string, unknown>, rooms: {} as Record<string, Record<string, unknown>>, seq: 0, refuse: "", apps: [] as unknown[], can: {} as Record<string, string> }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  // A room of the app's, by its name, that takes ops as the Portal does.
  const req = async (method: string, path: string, body?: { ops: { op: string; id: string; value?: unknown; ifSeq?: number }[] }) => {
    await Promise.resolve();
    if (path.startsWith("/api/v1/apps?")) return portal.apps;
    const name = /\/([a-z0-9.-]+)(?:\/ops)?(?:\?|$)/.exec(path)?.[1] ?? "", can = portal.can[name];
    if (portal.rooms[name] === null) throw new m.HostError(502, { code: "upstream_error", message: "down" } as never);
    portal.rooms[name] ??= {};
    const room = portal.rooms[name] as Record<string, Entry>;
    if (method === "GET") return { head: portal.seq, entries: structuredClone(room), ...(can ? { made: { can } } : {}) };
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
  const api = async (_a: string, method: string, path: string, body?: { assignee?: string | null; base?: { assignee?: string | null } }) => {
    await Promise.resolve();
    if (method === "PATCH") {
      portal.calls.push({ method, path, body });
      const t = (portal.answers["workspaces/ws/board"] as { tasks: { id: string; assignee: string | null; updatedAt: number }[] }).tasks.find((x) => path === `tasks/${x.id}`);
      if (!t || t.assignee !== body?.base?.assignee) throw new m.HostError(409, { code: "conflict", message: "A teammate changed assignee." } as never);
      t.assignee = body?.assignee ?? null; t.updatedAt++;
      return { task: { ...t } };
    }
    const v = portal.answers[path.split("?")[0]];
    if (v === 404) throw new m.HostError(404, { code: "not_found", message: "no" } as never);
    if (portal.refuse === "all") throw new m.HostError(502, { code: "upstream_error", message: "down" } as never);
    return structuredClone(v ?? {});
  };
  return { ...m, req, api: { ...m.api, portal: api } };
});

let root: HTMLElement;
const flush = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 40; i++) await Promise.resolve(); });
const card = () => root.querySelector<HTMLElement>(".handed");
const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
const named = (name: string, from: ParentNode | null = dialog()) => [...must(from).querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);
const click = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).click(); }); await flush(); };
const box = (label: string) => must([...must(dialog()).querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))).querySelector("input");
const boxes = () => [...must(dialog()).querySelectorAll<HTMLInputElement>("fieldset input[type=checkbox]")];
const select = (label: string) => must([...must(dialog()).querySelectorAll("select")].find((s) => s.closest("label")?.textContent?.startsWith(label) || s.getAttribute("aria-label") === label || document.querySelector(`label[for="${s.id}"]`)?.textContent === label));
const choose = async (label: string, v: string) => { await act(async () => { const el = select(label); el.value = v; el.dispatchEvent(new Event("change", { bubbles: true })); }); await flush(); };
const primary = () => must(dialog()?.querySelector<HTMLButtonElement>(".btn.primary, .btn-primary, [data-kind=primary]") ?? [...must(dialog()).querySelectorAll("button")].at(-1));
const tree = (role = "member") => ({
  active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [{ id: "local:me", name: "Mine" }],
  accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Asha" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role, projects: [] }] }] }],
}) as never;
const show = async (quiet = false) => { await act(async () => { render(h("div", {}, h(HandedWorkCard, { quiet }), h(WorkLeftCard, { quiet }), h(HandWorkDialog, {})), root); }); await flush(); };
const open = async () => { await show(); await act(async () => { openHand(); }); await flush(20); };
const task = (id: string, title: string, assignee: string | null = null, due: string | null = null) => ({ id, title, column: "todo", due, assignee, updatedAt: 1 });
const members = (...l: [string, string, string?][]) => { portal.answers["workspaces/ws/members"] = { members: l.map(([userId, name, role = "member"]) => ({ userId, name, role })) }; };
const patched = () => portal.calls.filter((c) => c.method === "PATCH").map((c) => [c.path, (c.body as { assignee: string }).assignee]);
const leave = (o: Parameters<typeof overValue>[0], by = "u_ben", name = "Ben") => { portal.rooms.starters ??= {}; portal.rooms.starters[overId("u_me", by)] = { value: overValue(o, name, null), seq: ++portal.seq, by, at: Date.now() }; };

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  localStorage.clear(); resetHandForTests(); resetAskForTests();
  Object.assign(portal, { calls: [], rooms: {}, seq: 0, refuse: "", apps: [], can: {} }); resetAppRecordsForTests(); closeWhoCanDo();
  portal.answers = { "workspaces/ws/board": { board: { id: "b", columns: [{ id: "todo" }, { id: "done" }] }, tasks: [task("t1", "Write the plan", "user:u_me"), task("t2", "Ask the venue", "user:u_me", "2027-01-04"), task("t3", "Free"), task("t4", "Send the bill", "user:u_me")] } };
  members(["u_me", "Asha"], ["u_ben", "Ben"], ["u_cara", "Cara"], ["u_vi", "Vi", "viewer"]);
  portal.rooms.starters = { [ASK_ID]: { value: askValue([{ id: "a", topic: "Billing", who: { id: "u_me", name: "Asha" } }], "Asha"), seq: ++portal.seq, by: "u_me", at: 1 } };
  status.value = "online" as never; toasts.value = []; layout.value = { mode: 1, items: [] } as never; paletteOpen.value = false;
  apps.value = [BOARD, SCHEDULE].map((id) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name: id, views: [{ id: "main", title: "Main", slots: ["pane"] }] } })) as never;
  contexts.value = tree();
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); });

describe("handing it over", () => {
  it("lists what is with me, all of it chosen, and names only those who can take it", async () => {
    await open();
    expect(must(dialog()).textContent).toContain("Hand over your work in Design");
    expect(boxes().map((b) => [b.closest("label")?.textContent, b.checked])).toEqual([[expect.stringMatching(/^Ask the venueDue /), true], ["Send the billNo due date", true], ["Write the planNo due date", true], ["BillingIn the list of who to ask", true]]);
    expect([...select("Who takes it on").options].map((o) => o.textContent)).toEqual(["Choose a teammate", "Ben", "Cara"]);
    expect(primary().textContent).toBe("Hand over 3 tasks and 1 topic");
    expect(primary().disabled).toBe(true);
    expect(must(dialog()).textContent).toContain("Meetings you host stay with you.");
  });
  it("says beside the teammate chosen what they say of themselves", async () => {
    portal.rooms.status = { "status:u_ben": { value: { v: 1, text: "Back on Monday", at: 1 }, seq: ++portal.seq, by: "u_ben", at: 1 } };
    await open(); await act(async () => { wireStatus(); }); await flush(20);
    const hint = () => must(must(dialog()).querySelector(".idisc-says")).textContent;
    await choose("Who takes it on", "u_cara");
    expect(hint()).toBe("");
    await choose("Who takes it on", "u_ben");
    expect(hint()).toBe("Ben says: Back on Monday");
    expect(primary().disabled).toBe(false);
    await act(async () => { resetStatusForTests(); });
  });
  it("moves what is chosen with the note, and Undo puts it back", async () => {
    await open();
    await choose("Who takes it on", "u_ben");
    await click(box("Send the bill"));
    expect(primary().textContent).toBe("Hand over 2 tasks and 1 topic");
    await act(async () => { const t = must(dialog()?.querySelector("textarea")); t.value = "All yours"; t.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(primary()); await flush(20);
    expect(handSheet.value).toBeNull();
    expect(patched()).toEqual([["tasks/t2", "user:u_ben"], ["tasks/t1", "user:u_ben"]]);
    expect(toasts.value.at(-1)?.text).toBe("2 tasks and 1 topic are with Ben now.");
    expect(portal.rooms.starters[overId("u_ben", "u_me")]).toMatchObject({ value: { words: "All yours", tasks: [{ id: "t2" }, { id: "t1" }], topics: [{ title: "Billing" }] } });
    await act(async () => { toasts.value.at(-1)?.onAction?.(); }); await flush(20);
    expect(patched().slice(2).map((p) => p[1])).toEqual(["user:u_me", "user:u_me"]);
    expect(Object.keys(portal.rooms.starters)).toEqual([ASK_ID]);
    expect(portal.rooms.starters[ASK_ID]).toMatchObject({ value: { topics: [{ who: { id: "u_me" } }] } });
    expect(toasts.value.at(-1)?.text).toBe("It is all yours again");
  });
  it("stays open with what did not move and why, and offers the rest again", async () => {
    await open();
    await choose("Who takes it on", "u_ben");
    must((portal.answers["workspaces/ws/board"] as { tasks: { assignee: string }[] }).tasks[0]).assignee = "user:u_cara";
    await click(primary()); await flush(20);
    expect(must(dialog()?.querySelector("[role=alert]")).textContent).toContain("3 of 4 are with Ben now. “Write the plan” was changed by somebody else a moment ago.");
    expect(must(dialog()).textContent).toContain("Nothing here is with you");
  });
  it("says why when nothing moved at all, and keeps what was chosen", async () => {
    await open();
    await choose("Who takes it on", "u_ben");
    portal.refuse = "starters";
    for (const t of (portal.answers["workspaces/ws/board"] as { tasks: { assignee: string }[] }).tasks) t.assignee = "user:u_cara";
    await click(primary()); await flush(20);
    expect(must(dialog()?.querySelector("[role=alert]")).textContent).toContain("Mini cannot reach your team right now.");
    expect(handSheet.value).not.toBeNull();
  });
  it("names the tasks when somebody else took all of them first", async () => {
    await open();
    await choose("Who takes it on", "u_ben");
    await click(box("Billing"));
    for (const t of (portal.answers["workspaces/ws/board"] as { tasks: { assignee: string }[] }).tasks) t.assignee = "user:u_cara";
    await click(primary()); await flush(20);
    expect(must(dialog()?.querySelector("[role=alert]")).textContent).toContain("and 1 more were changed by somebody else a moment ago.");
    expect(patched().length).toBe(3);
    expect(Object.keys(portal.rooms.starters)).toEqual([ASK_ID]);
  });
  it("chooses all or none of a long part", async () => {
    await open();
    await click(named("Choose none: Open tasks"));
    expect(primary().textContent).toBe("Hand over 1 topic");
    await click(named("Choose all: Open tasks"));
    expect(primary().textContent).toBe("Hand over 3 tasks and 1 topic");
  });
  it("offers what somebody who left still has, also to me, and not what an owner of the organisation has", async () => {
    const b = portal.answers["workspaces/ws/board"] as { tasks: unknown[] };
    b.tasks.push(task("g1", "Old thing", "user:u_gone"), task("g2", "Boss thing", "user:u_boss"));
    portal.answers["orgs/org/members/u_gone"] = 404;
    portal.answers["orgs/org/members/u_boss"] = { member: { name: "Boss", role: "owner" } };
    await open();
    expect([...select("Whose work").options].map((o) => o.textContent)).toEqual(["Yours", "Someone who left (1)"]);
    await choose("Whose work", "u_gone");
    await choose("Who takes it on", "u_me");
    expect(primary().textContent).toBe("Take on 1 task");
    await click(primary()); await flush(20);
    expect(patched()).toEqual([["tasks/g1", "user:u_me"]]);
    expect(toasts.value.at(-1)).toMatchObject({ text: "1 task is with you now." });
    expect(toasts.value.at(-1)?.onAction).toBeUndefined();
    expect(Object.keys(portal.rooms.starters)).toEqual([ASK_ID]);
  });
  it("says so when there is nothing to hand over, or nobody to take it, or no connection", async () => {
    members(["u_me", "Asha"], ["u_vi", "Vi", "viewer"]);
    await open();
    expect(must(dialog()).textContent).toContain("Nobody here can take it on");
    await act(async () => { handSheet.value = null; }); portal.refuse = "all";
    await open();
    expect(must(dialog()).textContent).toContain("Mini could not read this workspace");
  });
  it("is in the command bar for whoever may change the place, and not for a viewer", async () => {
    await show();
    const row = () => paletteCommands().find((c) => c.name === "handWork");
    expect(row()?.title).toBe("Hand over your work…");
    await act(async () => { runCommand("handWork"); }); await flush(20);
    expect(dialog()).not.toBeNull();
    contexts.value = tree("viewer");
    expect(row()?.available?.()).not.toBe(true);
  });
});

describe("what was handed to me", () => {
  const T = [1, 2, 3].map((n) => ({ id: `x${n}`, title: `Task ${n}` }));
  it("is on Home with the note and the first three things, and all of them on a press", async () => {
    leave({ words: "Half done.\nAsk Cara.", tasks: T, talks: [], topics: [{ id: "a", title: "Billing" }] });
    await show();
    expect(must(card()).querySelector("h2")?.textContent).toBe("Ben handed work over to you");
    expect(must(card()).querySelector(".handed-words")?.textContent).toBe("Half done.\nAsk Cara.");
    expect(must(card()).querySelector(".handed-head p")?.textContent).toMatch(/^3 tasks and 1 topic, /);
    expect(must(card()).querySelectorAll("li").length).toBe(3);
    await click(named("Show all 4", card()));
    expect(must(card()).querySelectorAll("li").length).toBe(4);
    await click(must(card()).querySelectorAll<HTMLElement>("li button")[3]);
    expect(askSheet.value?.find).toBe("Billing");
  });
  it("goes with Got it, for good, and comes while Home is up", async () => {
    await show();
    expect(card()).toBeNull();
    leave({ words: "", of: "Cal", tasks: T.slice(0, 1), talks: [], topics: [] });
    await act(async () => { handedCame({ type: "portal.collab.ops", target: { id: "core/starters" }, account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "ws" } } as never); }); await flush();
    expect(must(card()).querySelector("h2")?.textContent).toBe("Ben gave you what Cal was doing");
    await click(must([...must(card()).querySelectorAll("button")].find((b) => b.textContent === "Got it")));
    expect(card()).toBeNull();
    expect(Object.keys(portal.rooms.starters)).toEqual([ASK_ID]);
  });
  it("is held back while titles are, and shows more that came before it was seen", async () => {
    leave({ words: "One", tasks: T.slice(0, 1), talks: [], topics: [] });
    await show(true);
    expect(card()).toBeNull();
    await show();
    leave({ words: "Two", tasks: T, talks: [], topics: [] });
    await click(must([...must(card()).querySelectorAll("button")].find((b) => b.textContent === "Got it")));
    expect(must(card()).querySelector(".handed-words")?.textContent).toBe("Two");
  });
});

describe("what somebody who left still has", () => {
  const left = () => root.querySelector<HTMLElement>(".work-left"), act1 = (name: string) => click(must([...must(left()).querySelectorAll("button")].find((b) => b.textContent === name)));
  const board = () => (portal.answers["workspaces/ws/board"] as { tasks: unknown[] }).tasks;
  const again = async () => { await act(async () => { render(null, root); }); const kept = localStorage.getItem("mini.workleft.v1"); resetHandForTests(); if (kept) localStorage.setItem("mini.workleft.v1", kept); await show(); await flush(20); };
  beforeEach(() => { board().push(task("g1", "Old thing", "user:u_gone"), task("g2", "Older thing", "user:u_gone")); portal.answers["orgs/org/members/u_gone"] = { member: { name: "Cal", role: "member" } }; });
  it("is said on Home, opens on that person's work, and goes once it is given away", async () => {
    await show(); await flush(20);
    expect(must(left()).querySelector("h2")?.textContent).toBe("Cal left, and 2 things in Design are still theirs");
    await act1("Give it to a teammate…"); await flush(20);
    expect(select("Whose work").value).toBe("u_gone");
    await choose("Who takes it on", "u_ben");
    await click(primary()); await flush(30);
    expect(patched()).toEqual([["tasks/g1", "user:u_ben"], ["tasks/g2", "user:u_ben"]]);
    expect(left()).toBeNull();
  });
  it("stays away after Not now, until somebody else leaves", async () => {
    await show(); await flush(20);
    await act1("Not now");
    await again();
    expect(left()).toBeNull();
    board().push(task("h1", "Hers", "user:u_other")); portal.answers["orgs/org/members/u_other"] = 404;
    await again();
    expect(must(left()).querySelector("h2")?.textContent).toBe("Someone left, and 1 thing in Design is still theirs");
  });
  it("is not said to a viewer, nor in a large place to somebody who does not look after it", async () => {
    contexts.value = tree("viewer");
    await show(); await flush(20);
    expect(left()).toBeNull();
    contexts.value = tree();
    members(["u_me", "Asha"], ...Array.from({ length: 30 }, (_, i): [string, string] => [`u_${i}`, `P${i}`]));
    portal.answers["workspaces/ws"] = { workspace: { leadUserId: "u_1", createdBy: "u_2" } };
    await again();
    expect(left()).toBeNull();
    portal.answers["workspaces/ws"] = { workspace: { leadUserId: "u_me", createdBy: "u_2" } };
    await again();
    expect(left()).not.toBeNull();
  });
});

describe("records of the apps the team made", () => {
  const DESK = "local.repairs", ROOM = "k3y1.t-repairs", APP = { id: DESK, enabled: true, manifest: { id: DESK, name: "Repair desk", version: "1.0.0", actions: made(), views: [{ id: "main", title: "Main", slots: ["pane"] }] } };
  const put = (room: string, id: string, value: unknown) => { portal.rooms[room] ??= {}; portal.rooms[room][id] = { value, seq: ++portal.seq, by: "u_ben", at: 1 }; };
  const repair = (id: string, takenBy: string, o: object = {}) => put(ROOM, id, { name: `Fix ${id}`, takenBy, status: "New", note: "kept", ...o });
  const says = (id: string) => (portal.rooms[ROOM][id] as Entry).value as Record<string, unknown>;
  const left = () => root.querySelector<HTMLElement>(".work-left");
  const group = (name: string) => must([...must(dialog()).querySelectorAll("fieldset")].find((f) => f.querySelector("legend")?.textContent === name));
  const ofCal = async () => { await show(); await act(async () => { openHand(undefined, "u_cal"); }); await flush(20); };
  beforeEach(() => {
    portal.apps = [APP];
    put("k3y1.sharing", "sharing", { on: true }); put("k3y1.sharing", "p-u_cal", { name: "Cal Diaz" }); put("k3y1.sharing", "p-u_ben", { name: "Ben" });
    repair("lamp", "Cal Diaz"); repair("door", "Ben, Cal"); repair("old", "Cal Diaz", { status: "Done" }); repair("bens", "Ben");
    portal.answers["orgs/org/members/u_cal"] = 404;
  });
  it("are found when their person left, given to a teammate, and put back with Undo", async () => {
    await show(); await flush(30);
    expect(must(left()).querySelector("h2")?.textContent).toBe("Cal Diaz left, and 2 things in Design are still theirs");
    await click(must([...must(left()).querySelectorAll("button")].find((b) => b.textContent === "Give it to a teammate…"))); await flush(20);
    expect([...group("Repair desk").querySelectorAll("label")].map((l) => l.textContent)).toEqual(["Fix doorRepair", "Fix lampRepair"]);
    await choose("Who takes it on", "u_cara");
    expect(primary().textContent).toBe("Hand over 2 records");
    await click(primary()); await flush(30);
    expect([says("lamp"), says("door").takenBy, says("old").takenBy, says("bens").takenBy]).toEqual([{ name: "Fix lamp", takenBy: "Cara", status: "New", note: "kept" }, "Ben, Cara", "Cal Diaz", "Ben"]);
    // Everyone here can read what was handed, so it holds how many, not what they are called.
    expect(portal.rooms.starters[overId("u_cara", "u_me")]).toMatchObject({ value: { of: "Cal Diaz", records: [{ app: DESK, n: 2 }] } });
    expect(JSON.stringify(portal.rooms.starters)).not.toMatch(/Fix|Repair/);
    expect([dialog(), left()]).toEqual([null, null]);
    expect(toasts.value.at(-1)).toMatchObject({ text: "2 records are with Cara now.", action: "Undo" });
    // Somebody gave one of them to another teammate since: that one stays.
    repair("door", "Ben");
    await act(async () => { toasts.value.at(-1)?.onAction?.(); }); await flush(30);
    expect([says("lamp").takenBy, says("door").takenBy]).toEqual(["Cal Diaz", "Ben"]);
    expect(toasts.value.at(-1)?.text).toBe("Back as it was, except “Fix door”: someone has changed it since.");
  });
  it("go with Undo alone when tasks were given too, and what stays with the teammate stays told", async () => {
    (portal.answers["workspaces/ws/board"] as { tasks: unknown[] }).tasks.push(task("g1", "Old thing", "user:u_cal"));
    await ofCal();
    await choose("Who takes it on", "u_cara");
    expect(primary().textContent).toBe("Hand over 1 task and 2 records");
    await click(primary()); await flush(30);
    expect(toasts.value.at(-1)).toMatchObject({ text: "1 task and 2 records are with Cara now.", action: "Undo the records" });
    await act(async () => { toasts.value.at(-1)?.onAction?.(); }); await flush(30);
    expect(says("lamp").takenBy).toBe("Cal Diaz");
    expect(toasts.value.at(-1)?.text).toBe("The 2 records name Cal Diaz again");
    expect(patched()).toEqual([["tasks/g1", "user:u_cara"]]);
    const kept = must(portal.rooms.starters[overId("u_cara", "u_me")] as Entry).value;
    expect(kept).toMatchObject({ tasks: [{ id: "g1" }] });
    expect(kept).not.toHaveProperty("records");
  });
  it("stay when the teammate may not change records there, and that is said", async () => {
    put("k3y1.sharing", "roles", { all: "edit", owner: { id: "u_me", name: "Asha" } }); put("k3y1.sharing", "role-u_cara", { can: "view", name: "Cara" });
    await ofCal();
    await choose("Who takes it on", "u_cara");
    expect(group("Repair desk").textContent).toContain("Cara cannot change records in Repair desk, so these stay.");
    expect(primary().disabled).toBe(true);
    await choose("Who takes it on", "u_ben");
    expect([primary().disabled, primary().textContent]).toEqual([false, "Hand over 2 records"]);
  });
  it("are not offered to somebody who may only look, and are said to who manages the app", async () => {
    members(["u_me", "Asha"], ...Array.from({ length: 30 }, (_, i): [string, string] => [`u_${i}`, `P${i}`]));
    portal.answers["workspaces/ws"] = { workspace: { leadUserId: "u_1", createdBy: "u_2" } };
    for (const [can, n] of [["view", 0], ["edit", 0], ["manage", 1]] as const) {
      portal.can[ROOM] = can; resetHandForTests();
      await act(async () => { render(null, root); }); await show(); await flush(30);
      expect([can, root.querySelectorAll(".work-left").length]).toEqual([can, n]);
    }
    portal.can[ROOM] = "view";
    await ofCal();
    expect(must(dialog()).textContent).not.toContain("Repair desk");
  });
  it("show the first of a long list, and go along whole", async () => {
    for (let i = 0; i < 20; i++) repair(`x${i}`, "Cal Diaz");
    await ofCal();
    expect(boxes().length).toBe(8);
    await click(named("Show all 22: Repair desk"));
    expect(boxes().length).toBe(22);
    await choose("Who takes it on", "u_ben");
    expect(primary().textContent).toBe("Hand over 22 records");
  });
  it("say that an app could not be read", async () => {
    portal.rooms[ROOM] = null as never;
    await open();
    expect(must(dialog()).textContent).toContain("Mini could not read the records of Repair desk, so none of those are listed.");
  });
  it("are one row on the teammate's Home, which opens the app", async () => {
    apps.value = [...apps.value, APP as never];
    leave({ of: "Cal", words: "", tasks: [], talks: [], topics: [], records: [{ app: DESK, n: 4 }, { app: "local.other", n: 1 }] });
    await show();
    expect(must(card()).querySelector(".handed-head p")?.textContent).toMatch(/^5 records, /);
    expect([...must(card()).querySelectorAll("li")].map((l) => l.textContent)).toEqual(["4 records in Repair deskThey name you now", "1 record in an app your team madeIt names you now"]);
    await click(must(card()).querySelectorAll<HTMLElement>("li button")[1]);
    expect(toasts.value.at(-1)?.text).toContain("This app is not in your Mini yet.");
  });
  it("are said in Who can do what of the app, which leads to who gets them", async () => {
    await act(async () => { render(h("div", {}, h(AppRolesDialog, {}), h(HandWorkDialog, {})), root); });
    for (const can of ["edit", "manage"]) {
      portal.can[ROOM] = can;
      portal.answers["orgs/org/collab/workspace/ws/local.repairs/k3y1.sharing"] = { entries: portal.rooms["k3y1.sharing"], seq: 1, capabilities: { canWrite: true }, made: { can } };
      await act(async () => { openWhoCanDo({ scope: must(activeTeamScope.peek()), appId: DESK, name: "Repair desk", key: "k3y1" }); }); await flush(30); await flush(60);
      expect([can, must(dialog()).textContent?.includes("Cal Diaz left, and 2 records here are still theirs")]).toEqual([can, can === "manage"]);
      if (can === "edit") await act(async () => { closeWhoCanDo(); });
    }
    await click(named("Give to a teammate…")); await flush(20);
    expect(must(dialog()).querySelector("h2")?.textContent).toContain("Cal Diaz");
    expect(group("Repair desk").querySelectorAll("label").length).toBe(2);
  });
});
