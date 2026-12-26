// @vitest-environment happy-dom
// Someone joined, in the shell against a small stand-in for the Portal: when Home says it, what the dialog offers, what a press
// writes, and what happens when somebody was faster. state/firstDay.e2e.test.ts does the same against the real Portal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { helloId, helloValue } from "../state/firstDay";
import { helpSheet, helpedElsewhere, openHelp, resetFirstDayForTests } from "../state/firstDayStore";
import { LIST_ID, doneId, doneValue, listValue } from "../state/firstSteps";
import { lookSteps, resetStepsForTests, stepsSheet } from "../state/firstStepsStore";
import { newHere, resetNewHereForTests } from "../state/newHereStore";
import { apps, contexts, handleEvent, layout, status, toasts } from "../state/store";
import { resetShelfForTests } from "../state/teamShelf";
import { FirstDayCard } from "./FirstDayCard";
import { FirstDayDialog } from "./FirstDayDialog";
import { NewHereCard } from "./NewHereCard";
import { WeekInCard } from "./WeekInCard";
import { resetWeekForTests, weekCame } from "../state/weekInStore";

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
      portal.calls.push({ method, path, body });
      if (portal.refuse === "tasks") throw new m.HostError(502, { code: "upstream_error", message: "down" } as never);
      const made = { id: "t_new", column: "todo", due: null, updatedAt: 1, ...body };
      tasks.push(made);
      return { task: { ...made } };
    }
    if (method === "DELETE") { portal.calls.push({ method, path }); tasks.splice(tasks.findIndex((t) => path === `tasks/${t.id}`), 1); return {}; }
    return structuredClone(portal.answers[path.split("?")[0]] ?? {});
  };
  return { ...m, req, api: { ...m.api, portal: api } };
});

let root: HTMLElement;
const flush = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 30; i++) await Promise.resolve(); });
const card = () => root.querySelector<HTMLElement>(".first-day");
const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
const button = (name: string, from: ParentNode | null = dialog()) => [...must(from).querySelectorAll("button")].find((b) => b.textContent === name);
const click = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).click(); }); await flush(); };
const radio = (label: string) => must([...must(dialog()).querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))).querySelector("input");
const people = (...l: [string, string, string?][]) => { portal.answers["workspaces/ws/members"] = { members: l.map(([userId, name, role = "member"]) => ({ userId, name, role })) }; };
const tree = (role = "member") => ({
  active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [{ id: "local:me", name: "Mine" }],
  accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Asha" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role, projects: [] }] }] }],
}) as never;
const show = async (quiet = false) => { await act(async () => { render(h("div", {}, h(FirstDayCard, { quiet }), h(FirstDayDialog, {})), root); }); await flush(); };
/** Home the next time: what this computer remembers stays, what the window held goes. */
const again = async () => { await act(async () => { render(null, root); }); resetFirstDayForTests(); await show(); };
const joinedNow = async () => { people(["u_me", "Asha"]); await show(); people(["u_me", "Asha"], ["u_ben", "Ben"]); await again(); };
const task = (id: string, title: string, assignee: string | null = null, due: string | null = null) => ({ id, title, column: "todo", due, assignee, updatedAt: 1 });
const writes = () => portal.calls.map((c) => `${c.method} ${c.path}`);

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  localStorage.clear(); resetFirstDayForTests(); resetNewHereForTests(); resetStepsForTests(); resetShelfForTests(); resetWeekForTests();
  Object.assign(portal, { calls: [], rooms: {}, seq: 0, refuse: "" });
  portal.answers = {
    "workspaces/ws": { workspace: { id: "ws", createdBy: "u_x", description: "", leadUserId: null } },
    "workspaces/ws/board": { board: { id: "b", columns: [{ id: "todo" }, { id: "done" }] }, tasks: [task("t1", "Write the plan"), task("t2", "Ask the venue", null, "2027-01-04"), task("t3", "Hers", "user:u_me")] },
  };
  status.value = "online" as never; toasts.value = []; layout.value = { mode: 1, items: [] } as never;
  apps.value = [BOARD, SCHEDULE].map((id) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name: id, views: [{ id: "main", title: "Main", slots: ["pane"] }] } })) as never;
  contexts.value = tree();
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); });

describe("when Home says it", () => {
  it("is when somebody is there who was not there before, not on the first look", async () => {
    await joinedNow();
    expect(must(card()).querySelector("h2")?.textContent).toBe("Ben joined Design");
    expect(must(card()).querySelector("p")?.textContent).toBe("2 tasks on the board have nobody on them. Give them a first one, and a time to say hello.");
    expect([...must(card()).querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Get Ben started…", "Not now"]);
    await again();
    expect(card()).not.toBeNull();
    await click(button("Not now", card()));
    await again();
    expect(card()).toBeNull();
  });
  it("is at once when they come while Home is up, and it goes when they leave again", async () => {
    const changed = async (over: object = {}) => { await act(async () => { handleEvent({ type: "portal.invalidate", account: "acc", orgId: "org", scopes: ["members", "tree"], ...over } as never); }); await flush(); };
    people(["u_me", "Asha"]);
    await show();
    people(["u_me", "Asha"], ["u_ben", "Ben"]);
    await changed({ scopes: ["tasks"] });
    await changed({ account: "other" });
    expect(card()).toBeNull();
    await changed();
    expect(must(card()).querySelector("h2")?.textContent).toBe("Ben joined Design");
    people(["u_me", "Asha"]);
    await changed();
    expect(card()).toBeNull();
  });
  it("is when Home is back, after they came while an app was in front, and nothing more is asked when nothing came", async () => {
    const away = async () => { await act(async () => { render(null, root); }); };
    const came = async (over: object = {}) => { await act(async () => { handleEvent({ type: "portal.invalidate", account: "acc", orgId: "org", scopes: ["members"], ...over } as never); }); await flush(); };
    people(["u_me", "Asha"]);
    await show(); await away();
    people(["u_me", "Asha"], ["u_ben", "Ben"]);
    // Somewhere else, so not here: the last look still holds.
    await came({ orgId: "other" });
    await show();
    expect(card()).toBeNull();
    await away();
    await came(); await came();
    expect(card()).toBeNull();
    await show();
    expect(must(card()).querySelector("h2")?.textContent).toBe("Ben joined Design");
  });
  it("offers to write first steps where there are none yet, and the dialog says how far somebody is where there are", async () => {
    await joinedNow();
    await act(async () => { await lookSteps(true); });
    await click(button("Write first steps…", card()));
    expect(stepsSheet.value?.label.workspace).toBe("Design");
    portal.rooms.starters = {
      [LIST_ID]: { value: listValue([{ id: "a", text: "Read" }, { id: "b", text: "Ask" }], "Asha"), seq: 1, by: "u_me", at: 1 },
      [doneId("u_ben")]: { value: doneValue(["a"], "Ben"), seq: 2, by: "u_ben", at: Date.now() },
    };
    await act(async () => { await lookSteps(true); });
    expect(button("Write first steps…", card())).toBeUndefined();
    await click(button("Get Ben started…", card()));
    expect(must(dialog()).querySelector(".first-day-said")?.textContent).toMatch(/^First steps: 1 of 2 done, the last one /);
  });
  it("is not for a viewer, nor while titles are held back, nor once a teammate has helped", async () => {
    contexts.value = tree("viewer");
    await joinedNow();
    expect(card()).toBeNull();
    contexts.value = tree();
    localStorage.clear();
    await act(async () => { render(null, root); }); resetFirstDayForTests();
    await joinedNow();
    await show(true);
    expect(card()).toBeNull();
    await show();
    expect(card()).not.toBeNull();
    portal.rooms.starters = { [helloId("u_ben", "u_x")]: { value: helloValue({ to: "u_ben", byName: "Cara", at: Date.now(), words: "Hi", task: null, event: null }), seq: 9, by: "u_x", at: Date.now() } };
    await act(async () => { helpedElsewhere({ type: "portal.collab.ops", account: "acc", orgId: "org", target: { id: "core/starters" }, scope: { kind: "workspace", workspaceId: "ws" } } as never); });
    await flush();
    await again();
    expect(card()).toBeNull();
  });
});

describe("getting them started", () => {
  const open = async () => { await joinedNow(); await click(button("Get Ben started…", card())); await flush(20); };
  it("offers tasks nobody has and times, chooses nothing, and says what the press does", async () => {
    await open();
    expect(must(dialog()).textContent).toContain("Get Ben started in Design");
    expect([...must(dialog()).querySelectorAll("input[name=first-day-task]")].map((i) => i.closest("label")?.textContent)).toEqual([expect.stringMatching(/^Ask the venueDue /), "Write the planNo due date", "A new task", "No task"]);
    expect(must(dialog()).querySelectorAll("input[name=first-day-time]").length).toBeGreaterThan(2);
    expect(must(dialog()).querySelectorAll("select").length).toBe(0);
    expect((button("Leave the words") as HTMLButtonElement).disabled).toBe(true);
    await click(radio("Write the plan"));
    expect(button("Give the task")).toBeTruthy();
    await click(must(dialog()).querySelector<HTMLElement>("input[name=first-day-time]"));
    expect(button("Give the task and set the hello")).toBeTruthy();
    expect(portal.calls).toEqual([]);
  });
  it("writes the task, the event and the hello, and the notice takes them back", async () => {
    await open();
    await click(radio("Write the plan"));
    await click(must(dialog()).querySelector<HTMLElement>("input[name=first-day-time]"));
    await click(button("Give the task and set the hello"));
    await flush(20);
    expect(writes()).toEqual(["PATCH tasks/t1", "POST schedule", "POST starters"]);
    expect(portal.calls[0].body).toEqual({ assignee: "user:u_ben", base: { assignee: null, assigneeLabel: null } });
    const [event] = Object.values(portal.rooms.schedule) as Entry[], [hello] = Object.values(portal.rooms.starters) as Entry[];
    expect(event.value).toMatchObject({ title: "Hello: Ben and Asha", host: { id: "u_me" }, attendees: [{ id: "u_ben", name: "Ben" }] });
    expect(hello.value).toMatchObject({ to: "u_ben", byName: "Asha", task: { id: "t1", title: "Write the plan" }, event: Object.keys(portal.rooms.schedule)[0] });
    expect([dialog(), card()]).toEqual([null, null]);
    const notice = must(toasts.value.find((x) => x.text === "Ben has a first task and a hello with you"));
    await act(async () => { notice.onAction?.(); }); await flush(20);
    expect([Object.keys(portal.rooms.schedule), Object.keys(portal.rooms.starters), toasts.value.some((x) => x.text === "Taken back")]).toEqual([[], [], true]);
    // Ben is as new as before, so Home says it again.
    expect(card()?.querySelector("h2")?.textContent).toBe("Ben joined Design");
    expect((portal.answers["workspaces/ws/board"] as { tasks: { assignee: string | null }[] }).tasks[0].assignee).toBeNull();
  });
  it("says that somebody was faster, reads the board again and keeps what was typed", async () => {
    await open();
    await click(radio("Write the plan"));
    const words = must(dialog()).querySelector("textarea");
    await act(async () => { must(words).value = "Hi Ben"; must(words).dispatchEvent(new Event("input", { bubbles: true })); });
    (portal.answers["workspaces/ws/board"] as { tasks: { assignee: string | null }[] }).tasks[0].assignee = "user:u_x";
    await click(button("Give the task"));
    await flush(20);
    expect(must(dialog()).textContent).toContain("Somebody took “Write the plan” a moment ago. Choose another task.");
    expect([writes(), must(dialog()).querySelector("textarea")?.value, must(dialog()).querySelectorAll("input[name=first-day-task]").length]).toEqual([["PATCH tasks/t1"], "Hi Ben", 3]);
    expect(button("Leave the words")).toBeTruthy();
  });
  it("lets a task be written where the board has none free, puts it on the board for them, and the notice takes it off again", async () => {
    portal.answers["workspaces/ws/board"] = { doneColumn: "done", tasks: [task("t1", "Taken", "user:u_me")] };
    await joinedNow();
    await click(button("Get Ben started…", card()));
    const box = () => must(dialog()).querySelector<HTMLInputElement>("input[type=text]");
    expect([must(dialog()).querySelectorAll("input[name=first-day-task]").length, must(must(box()).closest("fieldset")).textContent]).toEqual([0, "A first taskThe board has no free task. This one goes on it with their name."]);
    await act(async () => { const el = must(box()); el.value = "  Read   the brief "; el.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(button("Give the task"));
    expect(portal.calls[0]).toEqual({ method: "POST", path: "workspaces/ws/tasks", body: { title: "Read the brief", assignee: "user:u_ben" } });
    expect(portal.calls[1].body).toMatchObject({ ops: [{ value: { task: { id: "t_new", title: "Read the brief" } } }] });
    await act(async () => { must(toasts.value.at(-1)?.onAction)(); }); await flush();
    expect(portal.calls.map((c) => c.method)).toEqual(["POST", "POST", "DELETE", "POST"]);
  });

  it("offers a new task beside the ones on the board, and keeps it when the team could not be reached", async () => {
    await joinedNow();
    await click(button("Get Ben started…", card()));
    expect(must(dialog()).querySelector("input[type=text]")).toBeNull();
    await click(radio("A new task"));
    const box = () => must(must(dialog()).querySelector<HTMLInputElement>("input[type=text]"));
    await act(async () => { box().value = "Meet the client"; box().dispatchEvent(new Event("input", { bubbles: true })); });
    portal.refuse = "tasks";
    await click(button("Give the task"));
    expect([box().value, radio("A new task")?.checked, must(dialog()).textContent?.includes("the task may be on the board all the same")]).toEqual(["Meet the client", true, true]);
    await click(radio("No task"));
    expect(must(dialog()).querySelector("input[type=text]")).toBeNull();
  });

  it("leaves nothing when a part does not go through", async () => {
    await open();
    await click(radio("Write the plan"));
    await click(must(dialog()).querySelector<HTMLElement>("input[name=first-day-time]"));
    portal.refuse = "starters";
    await click(button("Give the task and set the hello"));
    await flush(20);
    expect(must(dialog()).querySelector("[role=alert]")?.textContent).toContain("Mini lost the connection");
    expect(portal.rooms.schedule).toEqual({});
    expect((portal.answers["workspaces/ws/board"] as { tasks: { assignee: string | null }[] }).tasks[0].assignee).toBeNull();
  });
  it("asks who, from the command bar, and offers a viewer no task", async () => {
    people(["u_me", "Asha"], ["u_ben", "Ben"], ["u_vi", "Vi", "viewer"]);
    await show();
    await act(async () => { openHelp(); }); await flush(20);
    const select = must(must(dialog()).querySelector("select"));
    expect([...select.options].map((o) => o.textContent)).toEqual(["Choose a teammate", "Ben", "Vi"]);
    await act(async () => { select.value = "u_vi"; select.dispatchEvent(new Event("change", { bubbles: true })); }); await flush();
    expect(must(dialog()).textContent).toContain("Vi can look at this workspace but not change it");
    expect(must(dialog()).querySelectorAll("input[name=first-day-task]").length).toBe(0);
    await click(button("Cancel"));
    expect(helpSheet.value).toBeNull();
  });
});

describe("a week later", () => {
  const WEEK = 7 * 864e5, week = () => root.querySelector<HTMLElement>(".week-in");
  const home = async (quiet = false) => { await act(async () => { render(null, root); }); resetWeekForTests(); await act(async () => { render(h("div", {}, h(WeekInCard, { quiet }), h(FirstDayDialog, {})), root); }); await flush(20); };
  const left = (at: number, by = "u_me") => { portal.rooms.starters = { [helloId("u_ben", by)]: { value: helloValue({ to: "u_ben", byName: "Asha", at, words: "", task: { id: "t1", title: "Write the plan" }, event: null }), seq: 1, by, at } }; };
  it("tells whoever got them started, says where their task is, and goes on from there", async () => {
    people(["u_me", "Asha"], ["u_ben", "Ben"]);
    const { tasks } = portal.answers["workspaces/ws/board"] as { tasks: { assignee: string | null; column: string }[] };
    Object.assign(tasks[0], { assignee: "user:u_ben", column: "done" });
    left(Date.now() - WEEK + 60_000); await home(); expect(week()).toBeNull();
    left(Date.now() - WEEK, "u_x"); await home(); expect(week()).toBeNull();
    left(Date.now() - WEEK); await home(true); expect(week()).toBeNull();
    await home();
    expect(week()?.textContent).toBe("You got Ben started in Design a week ago“Write the plan” is finished. No open task is theirs now. A good moment to ask how it is going.Choose what comes next…Got it");
    await click(button("Choose what comes next…", week())); await flush(20);
    expect(must(dialog()).textContent).toContain("What comes next for Ben in Design");
    expect(must(dialog()).textContent).toContain("Another task");
    await click(radio("Ask the venue")); await click(button("Give the task")); await flush(20);
    expect(toasts.value.at(-1)?.text).toBe("Ben has a new task");
    // What was left now starts a week of its own.
    await act(async () => { weekCame({ type: "portal.collab.ops", account: "acc", orgId: "org", target: { id: "core/starters" }, scope: { kind: "workspace", workspaceId: "ws" } } as never); }); await flush(20);
    expect(week()).toBeNull();
  });
  it("goes with Got it, and stays away", async () => {
    people(["u_me", "Asha"], ["u_ben", "Ben"]);
    left(Date.now() - WEEK); await home();
    await click(button("Got it", week())); expect(week()).toBeNull();
    await home(); expect(week()).toBeNull();
  });
});

describe("what the new one sees", () => {
  it("is the words, the task from the teammate first, and when the hello is; also when they have been here for long", async () => {
    contexts.value = { ...(tree() as object), accounts: [{ ...(tree() as { accounts: object[] }).accounts[0], user: { id: "u_ben", name: "Ben" } }] } as never;
    people(["u_me", "Asha"], ["u_ben", "Ben"]);
    portal.answers["orgs/org/members"] = { members: [{ userId: "u_ben", name: "Ben", joinedAt: 1 }] };
    (portal.answers["workspaces/ws/board"] as { tasks: object[] }).tasks.push(task("t0", "Sooner", "user:u_ben", "2026-01-01"), task("t9", "From her", "user:u_ben"));
    const start = Date.now() + 2 * 864e5, hello = { value: helloValue({ to: "u_ben", byName: "Asha", at: Date.now(), words: "Ask me anything", task: { id: "t9", title: "From her" }, event: "e1" }), seq: 4, by: "u_me", at: Date.now() };
    portal.rooms = { schedule: { e1: { value: { title: "Hello: Ben and Asha", kind: "meeting", start, end: start + 18e5, host: { id: "u_me", name: "Asha" }, attendees: [] }, seq: 3, by: "u_me", at: 1 } }, starters: { [helloId("u_ben", "u_me")]: hello } };
    const home = async () => { await act(async () => { render(h(NewHereCard, { quiet: false }), root); }); await flush(20); };
    await home();
    const texts = (sel: string) => [...root.querySelectorAll(sel)].map((e) => e.textContent);
    expect(texts(".new-here-words li")).toEqual(["Ask me anythingAsha"]);
    expect(texts(".home-row-title").slice(0, 1)).toEqual(["From her"]);
    expect(texts(".home-row-title").at(-1)).toBe("Hello: Ben and Asha");
    expect(texts(".home-row-sub")[0]).toBe("From Asha");
    expect(texts(".home-row-sub").at(-1)).toMatch(/ at .*, set by Asha$/);
    await click(button("Got it", root));
    await act(async () => { render(null, root); }); resetNewHereForTests();
    await home();
    expect(newHere.value).toBeNull();
    // Another hello is news again.
    (portal.rooms.starters[helloId("u_ben", "u_me")] as Entry).seq = 12;
    await act(async () => { render(null, root); }); resetNewHereForTests();
    await home();
    expect(texts(".new-here-words li")).toEqual(["Ask me anythingAsha"]);
  });
});
