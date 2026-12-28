// @vitest-environment happy-dom
// "Meet your team" in the shell against a small stand-in for the Portal: reading who is here, writing one's own words, and the ways in
// from the command bar and the welcome. state/about.e2e.test.ts does the same with two people on the real Portal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { aboutId, aboutValue, clockOf, myZone, type Said } from "../state/aboutPeople";
import { notSaidYet, openTeam, resetAboutForTests, wireAbout } from "../state/aboutStore";
import { resetNewHereForTests } from "../state/newHereStore";
import { resetShelfForTests } from "../state/teamShelf";
import { apps, connection, contexts, eventTaps, layout, paletteOpen, status, toasts } from "../state/store";
import { ASK_ID, askValue } from "../state/whoToAsk";
import { resetAskForTests } from "../state/whoToAskStore";
import { PORTAL_APP } from "../state/inboxLogic";
import { resetOnNowForTests } from "../state/onNowStore";
import { resetActivityForTests } from "../state/teamActivity";
import { activityId } from "../state/teamActivityLogic";
import { must } from "../testSupport";
import { paletteCommands, runCommand } from "./commands";
import { MeetTeamDialog } from "./MeetTeamDialog";
import { NewHereCard } from "./NewHereCard";

type Entry = { value: unknown; seq: number; by: string; at: number };
const portal = vi.hoisted(() => ({ rooms: {} as Record<string, Record<string, Entry>>, seq: 0, down: false, answers: {} as Record<string, unknown> }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const no = () => new m.HostError(502, { code: "upstream_error", message: "no" } as never);
  const req = async (method: string, path: string, body?: { ops: { op: string; id: string; value?: unknown; ifSeq?: number }[] }) => {
    await Promise.resolve();
    if (portal.down) throw no();
    const at = /\/collab\/workspace\/[^/]+\/(\w+)(\/ops)?\?/.exec(path)?.[1];
    if (!at) return { head: 0, entries: {} };
    if (!portal.rooms[at]) portal.rooms[at] = {};
    const room = portal.rooms[at];
    if (method === "GET") return { head: portal.seq, entries: structuredClone(room) };
    const applied: object[] = [], rejected: object[] = [];
    (body?.ops ?? []).forEach((op, i) => {
      if (op.ifSeq !== undefined && op.ifSeq !== (room[op.id]?.seq ?? 0)) { rejected.push({ i, code: "conflict" }); return; }
      portal.seq++;
      if (op.op === "set") room[op.id] = { value: structuredClone(op.value), seq: portal.seq, by: "u_me", at: Date.now() }; else delete room[op.id];
      applied.push({ i, seq: portal.seq });
    });
    return { applied, rejected };
  };
  return { ...m, req, api: { ...m.api, portal: async (_a: string, _m: string, path: string) => { await Promise.resolve(); if (portal.down) throw no(); return structuredClone(portal.answers[path.split("?")[0]] ?? {}); } } };
});

let root: HTMLElement;
const flush = (ms = 8) => act(async () => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 30; i++) await Promise.resolve(); });
const dialog = () => must(document.querySelector<HTMLElement>("[role=dialog]"), "dialog");
const button = (name: string, from: ParentNode = dialog()) => [...from.querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);
const click = async (name: string, from?: ParentNode) => { await act(async () => { must(button(name, from), name).click(); }); await flush(); };
const field = (label: string) => must(dialog().querySelector<HTMLInputElement>(`[aria-label="${label}"]`) ?? [...dialog().querySelectorAll("label")].find((l) => l.textContent === label)?.parentElement?.querySelector<HTMLInputElement>("input, textarea"), label);
const type = async (label: string, v: string) => { const el = field(label); await act(async () => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
const names = () => [...dialog().querySelectorAll(".meet-team-list > li")].map((li) => li.querySelector("strong")?.textContent);
const row = (id: string) => must(dialog().querySelector<HTMLElement>(`[data-mate="${id}"]`), id);
const said = (who: string, name: string, s: Said, by = who) => { if (!portal.rooms.about) portal.rooms.about = {}; portal.rooms.about[aboutId(who)] = { value: aboutValue(s, name), seq: ++portal.seq, by, at: Date.now() }; };
const mine = () => portal.rooms.about?.[aboutId("u_me")]?.value;
const tree = (role = "member", ws = "acc/ws", name = "Design") => ({
  active: { account: "acc", org: "org", workspace: ws }, local: [{ id: "local:me", name: "Mine" }],
  accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Ben" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: ws, name, role, projects: [] }] }] }],
}) as never;
const show = async (card = false) => { await act(async () => { wireAbout(); render(h("div", {}, card && h(NewHereCard, { quiet: false }), h(MeetTeamDialog, {})), root); }); await flush(); };
const open = async (at = {}) => { await act(async () => { openTeam(at); }); await flush(); };
const member = (userId: string, name: string) => ({ userId, name, role: "member" });

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  localStorage.clear(); resetAboutForTests(); resetAskForTests(); resetNewHereForTests(); resetShelfForTests(); resetOnNowForTests(); resetActivityForTests();
  Object.assign(portal, { rooms: {}, seq: 0, down: false });
  const members = { members: [member("u_me", "Ben"), member("u_asha", "Asha"), member("u_cal", "Cal")] };
  portal.answers = {
    "workspaces/ws": { workspace: { id: "ws", createdBy: "u_asha", description: "" } }, "workspaces/ws/members": members, "workspaces/w2/members": members,
    "orgs/org/members": { members: [{ userId: "u_me", name: "Ben", joinedAt: Date.now() - 864e5 }] },
  };
  status.value = "online" as never; connection.value = "online"; toasts.value = []; layout.value = { mode: 1, items: [] } as never; paletteOpen.value = false;
  apps.value = [{ id: PORTAL_APP, enabled: true, scope: { kind: "local" }, manifest: { id: PORTAL_APP, name: "Portal", views: [{ id: "main", title: "Main", slots: ["pane"] }] } }] as never;
  contexts.value = tree();
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); resetAboutForTests(); });

describe("reading who is in the team", () => {
  it("shows what each wrote, their hours in the reader's time, and what the team asks them about", async () => {
    const far = myZone() === "Asia/Kolkata" ? "Europe/Berlin" : "Asia/Kolkata";
    said("u_cal", "Cal", { does: "Design", reach: "A message", note: "Mornings are quiet", hours: { from: 540, to: 1020, zone: far } });
    portal.rooms.starters = { [ASK_ID]: { value: askValue([{ id: "bill", topic: "Billing", who: { id: "u_asha", name: "Asha" } }], "Asha"), seq: 1, by: "u_asha", at: 1 } };
    await show(); await open();
    expect(names()).toEqual(["Cal", "Asha"]);
    expect(row("u_asha").textContent).toContain("Ask about Billing");
    expect(row("u_cal").textContent).toMatch(/Design.*It is .* for them/);
    expect(row("u_cal").querySelector("dl")).toBeNull();
    expect(must(button("More about Cal")).getAttribute("aria-expanded")).toBe("false");
    await click("More about Cal");
    expect([...row("u_cal").querySelectorAll("dt")].map((d) => d.textContent)).toEqual(["Best way to reach them", "Usual hours", "Good to know"]);
    expect(row("u_cal").querySelector("dd small")?.textContent).toBe(`Your time. That is ${clockOf(540)} to ${clockOf(1020)} in ${far.split("/")[1]}.`);
    await click("Write to Cal");
    expect([document.querySelector("[role=dialog]"), layout.value.items.map((i) => i.params)]).toEqual([null, [expect.objectContaining({ section: "messages", to: "Cal" })]]);
  });
  it("leaves out who left and what somebody wrote in another's name, and says when it cannot be read", async () => {
    said("u_gone", "Dee", { does: "Gone" }); said("u_asha", "Asha", { does: "Not hers" }, "u_cal");
    await show(); await open();
    expect([names(), dialog().textContent?.includes("Not hers")]).toEqual([["Asha", "Cal"], false]);
    await act(async () => { render(null, root); }); resetAboutForTests(); portal.down = true;
    await show(); await open();
    expect(dialog().textContent).toContain("Mini could not read your team");
    portal.down = false; await click("Try again");
    expect(names()).toEqual(["Asha", "Cal"]);
  });
  it("finds somebody by what they do once the list is long, and in the command bar", async () => {
    (portal.answers["workspaces/ws/members"] as { members: object[] }).members.push(...Array.from({ length: 60 }, (_, i) => member(`u_${i}`, `Person ${String(i).padStart(2, "0")}`)));
    said("u_59", "Person 59", { does: "Lights and sound" });
    await show(); await open();
    expect([names().length, names()[0], dialog().textContent?.includes("And 22 more. Type a name to find them.")]).toEqual([40, "Person 59", true]);
    await type("Find a teammate", "sound"); expect(names()).toEqual(["Person 59"]);
    await vi.waitFor(() => expect(dialog().querySelector('[role="status"]')?.textContent).toBe("1 found"), { timeout: 2000 });
    await type("Find a teammate", "zzz"); expect(dialog().textContent).toContain("Nobody here goes by “zzz”.");
    await click("Close");
    const r = must(paletteCommands().find((c) => c.name === "starter.mate:u_59"));
    expect([r.title, r.sub]).toEqual(["About Person 59", "Lights and sound"]);
    await act(async () => { runCommand(r.name); }); await flush();
    expect(row("u_59").querySelector("strong")?.textContent).toBe("Person 59");
  });
});

describe("saying something about oneself", () => {
  it("keeps it, can be taken back, and is what the next workspace starts from", async () => {
    await show(); await open();
    expect(dialog().textContent).toContain("Your teammates see only your name.");
    await click("Introduce yourself");
    expect(button("Save")?.disabled).toBe(true);
    await type("What you do here", "Invoices"); await type("Your hours begin", "09:00");
    await click("Save");
    expect(dialog().querySelector("[role=alert]")?.textContent).toContain("Choose when your hours begin and when they end");
    await type("Your hours end", "17:30"); await click("Save");
    expect(mine()).toEqual({ v: 1, name: "Ben", does: "Invoices", hours: { from: 540, to: 1050, zone: myZone() } });
    expect([dialog().querySelector(".meet-team-me")?.textContent, toasts.value.at(-1)?.text]).toEqual([expect.stringContaining("Invoices"), "Everyone in Design can read this about you"]);
    await click("Close");
    contexts.value = tree("member", "acc/w2", "Sales"); portal.rooms = {}; await flush();
    await open({ write: true });
    expect([dialog().textContent?.includes("This is what you wrote in Design."), field("What you do here").value, field("Your hours end").value, button("Save")?.disabled]).toEqual([true, "Invoices", "17:30", false]);
  });
  it("takes it away and back", async () => {
    said("u_me", "Ben", { does: "Invoices" });
    await show(); await open();
    await click("Change what you say about yourself");
    expect(button("Save")?.disabled).toBe(true);
    await click("Take it away");
    expect([mine(), notSaidYet.value]).toEqual([undefined, true]);
    await act(async () => { toasts.value.at(-1)?.onAction?.(); }); await flush();
    expect([mine(), notSaidYet.value]).toEqual([expect.objectContaining({ does: "Invoices" }), false]);
  });
  it("keeps what was typed when it did not go through, and says why", async () => {
    await show(); await open({ write: true });
    await type("What you do here", "Invoices");
    portal.down = true; await click("Save");
    expect([dialog().querySelector("[role=alert]")?.textContent, field("What you do here").value]).toEqual([expect.stringContaining("cannot reach your team"), "Invoices"]);
  });
  it("is not offered to somebody who may only look", async () => {
    contexts.value = tree("viewer"); await show(); await open();
    expect([button("Introduce yourself"), notSaidYet.value, paletteCommands().find((c) => c.name === "introduceMe")?.available?.()]).toEqual([undefined, false, false]);
  });
  it("shows a change by a teammate while the list is open", async () => {
    await show(); await open();
    said("u_asha", "Asha", { does: "Payroll" });
    await act(async () => { for (const tap of eventTaps) tap({ type: "portal.collab.ops", account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "ws" }, target: { id: "core/about" } } as never); }); await flush();
    expect(row("u_asha").textContent).toContain("Payroll");
  });
});

describe("finding a time with a teammate", () => {
  const withSchedule = () => { apps.value = [...apps.value, { id: "dev.mini.schedule", enabled: true, scope: { kind: "local" }, manifest: { id: "dev.mini.schedule", name: "Schedule", views: [] } }] as never; };
  const kept = () => Object.values(portal.rooms.schedule ?? {}).map((e) => e.value as { title: string; start: number; end: number; attendees: { id: string }[] });
  const pick = async (n: number) => { const r = must(dialog().querySelectorAll<HTMLInputElement>("input[type=radio][name=find-time]")[n]); await act(async () => { r.click(); }); await flush(); return r.closest("label")?.textContent ?? ""; };
  it("puts an event in Schedule at an open time, and Undo takes it out", async () => {
    withSchedule(); const zone = myZone();
    said("u_cal", "Cal", { does: "Design", hours: { from: 600, to: 960, zone } }); said("u_me", "Ben", { hours: { from: 540, to: 1020, zone } });
    await show(); await open();
    await click("Find a time with Cal"); await flush(200);
    expect([dialog().textContent?.includes("In your usual hours and Cal’s."), button("Invite Cal")?.disabled]).toEqual([true, true]);
    await type("What it is about", "The new logo"); await pick(0); await click("Invite Cal");
    expect(kept()).toEqual([expect.objectContaining({ title: "The new logo", attendees: [{ id: "u_cal", name: "Cal" }] })]);
    const [e] = kept(), h = (t: number) => new Date(t).getHours();
    expect([h(e.start) >= 10, h(e.end) <= 16, e.end - e.start, document.querySelector("[role=dialog]"), toasts.value.at(-1)?.text]).toEqual([true, true, 30 * 60_000, null, expect.stringMatching(/^Cal is invited in Schedule: /)]);
    await act(async () => { toasts.value.at(-1)?.onAction?.(); }); await flush();
    expect([kept(), toasts.value.at(-1)?.text]).toEqual([[], "Taken back"]);
  });
  it("does not book a time somebody took while it was open, and goes back to the same person", async () => {
    withSchedule(); await show(); await open(); await click("Find a time with Cal"); await flush(200);
    await pick(0); await click("Invite Cal"); const [{ start, end }] = kept();
    portal.rooms = {}; await open(); await click("Find a time with Cal"); await flush(200); await pick(0);
    portal.rooms.schedule = { x: { value: { title: "Off", kind: "meeting", start, end, host: { id: "u_cal", name: "Cal" }, attendees: [] }, seq: 9, by: "u_cal", at: 1 } };
    await click("Invite Cal");
    expect([dialog().querySelector("[role=alert]")?.textContent, kept().length, button("Invite Cal")?.disabled]).toEqual([expect.stringContaining("That time is taken now."), 1, true]);
    await click("Back to the team");
    expect(names()).toContain("Cal");
  });
  it("is not offered without Schedule, or to somebody who may only look", async () => {
    await show(); await open(); expect(button("Find a time with Cal")).toBeUndefined(); await click("Close");
    withSchedule(); contexts.value = tree("viewer"); await flush(); await open(); expect(button("Find a time with Cal")).toBeUndefined();
  });
});

it("the welcome says what each does, and offers to meet the team, which begins with introducing oneself", async () => {
  said("u_asha", "Asha", { does: "Payroll" });
  await show(true); await flush(30);
  const card = must(root.querySelector<HTMLElement>(".new-here"));
  expect(card.querySelector(".new-here-people")?.textContent).toContain("Payroll");
  await click("Meet your team", card);
  expect(names()).toEqual(["Asha", "Cal"]);
  // One way to it is enough: the button on the card is for a team where nobody has said anything yet.
  expect(button("Introduce yourself", card)).toBeUndefined();
  await click("Introduce yourself");
  expect(dialog().textContent).toContain("A few words about yourself");
  await type("What you do here", "New here"); await click("Save");
  expect(document.querySelector(".meet-team-me")?.textContent).toContain("New here");
});

describe("what everybody is on", () => {
  const BOARD = "dev.mini.teamboard", NOTES = "dev.mini.notes";
  const task = (id: string, title: string, who: string, column: string, more = {}) => ({ id, title, assignee: `user:${who}`, column, columnName: column === "doing" ? "Doing" : "To do", done: false, updatedAt: Date.now() - 5000, scope: { workspace: { id: "ws", name: "Design" } }, ...more });
  beforeEach(() => {
    apps.value = [...apps.value, ...[BOARD, NOTES].map((id) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name: id === BOARD ? "Board" : "Notes", views: [{ id: "main", title: "Main", slots: ["pane"] }] } }))] as never;
    portal.answers["orgs/org/tasks"] = { tasks: [task("t1", "Final copy", "u_asha", "doing"), task("t2", "Pick a printer", "u_asha", "todo", { due: "2027-01-04" }), task("t3", "Elsewhere", "u_cal", "doing", { scope: { workspace: { id: "w2" } } })] };
    portal.rooms.activity = { [activityId(NOTES, "n1", "u_cal")]: { value: { v: 1, app: NOTES, view: "main", key: "n1", title: "Budget", by: "u_cal", byName: "Cal", did: ["added the printing costs"] }, seq: ++portal.seq, by: "u_cal", at: Date.now() - 5000 } };
  });
  it("is said beside each name, from their work and only from this workspace, and opens from there", async () => {
    await show(); await open(); await flush(30);
    expect([row("u_asha").querySelector(".meet-team-on")?.textContent, row("u_cal").querySelector(".meet-team-on")?.textContent]).toEqual(["Working on “Final copy”", expect.stringMatching(/^Worked on “Budget” just now$/)]);
    await click("More about Asha");
    expect([...row("u_asha").querySelectorAll(".meet-team-work .home-row-title")].map((e) => e.textContent)).toEqual(["Final copy", "Pick a printer"]);
    expect(row("u_asha").querySelectorAll(".meet-team-work .home-row-sub")[1].textContent).toMatch(/^To do, due /);
    await act(async () => { must(row("u_asha").querySelector<HTMLElement>(".meet-team-work button")).click(); }); await flush();
    expect(document.querySelector("[role=dialog]")).toBeNull();
    expect(layout.value.items.map((i) => i.appId)).toEqual([BOARD]);
  });
  it("finds whoever is on something once the list is long", async () => {
    portal.answers["workspaces/ws/members"] = { members: [member("u_me", "Ben"), member("u_asha", "Asha"), member("u_cal", "Cal"), ...["Dee", "Eli", "Fay", "Gus", "Hal", "Ida"].map((n) => member(`u_${n}`, n))] };
    await show(); await open(); await flush(30);
    await type("Find a teammate", "budget");
    expect(names()).toEqual(["Cal"]);
  });
  it("says nothing when the Portal does not answer", async () => {
    portal.answers["orgs/org/tasks"] = "no"; portal.rooms.activity = {};
    await show(); await open(); await flush(30);
    expect(dialog().querySelectorAll(".meet-team-on")).toHaveLength(0);
  });
});
