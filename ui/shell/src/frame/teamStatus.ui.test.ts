// @vitest-environment happy-dom
// What people say of themselves, in the shell, against a small stand-in for the Portal that stamps who wrote an entry: saying it,
// clearing it, its end, who else sees it, the person's other workspaces, a teammate who writes about somebody else, and the hints.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, contexts, eventTaps, paletteOpen, toasts } from "../state/store";
import { __resetPeopleHereForTests, showOpen, wirePeopleHere } from "../state/peopleHere";
import { awayWithStatus, clearStatus, myStatus, resetStatusForTests, sayStatus, statusForm, statusHint, statusOf, wireStatus } from "../state/teamStatus";
import { dayAfter, statusEntryId, tomorrow } from "../state/teamStatusLogic";
import { must } from "../testSupport";
import { paletteCommands, runCommand } from "./commands";
import { PresenceStack, loadPeopleList } from "./PresenceStack";
import { StatusHint } from "./StatusHint";

type Op = { op: string; id: string; value?: Record<string, unknown>; ifSeq?: number };
interface Row { value: Record<string, unknown>; seq: number; by: string; at: number }
const portal = vi.hoisted(() => ({ rooms: new Map<string, Map<string, unknown>>(), head: 0, writes: [] as string[], reads: 0, members: 0, down: new Set<string>() }));
const roomOf = (ws: string) => must(portal.rooms.get(ws) ?? portal.rooms.set(ws, new Map()).get(ws)) as Map<string, Row>;
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const json = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
  const req = async (method: string, path: string, body?: { ops: Op[] }) => {
    const ws = /\/collab\/workspace\/([^/]+)\/status/.exec(path)?.[1];
    if (!ws) return {};
    const id = decodeURIComponent(ws).slice(4);
    await Promise.resolve();
    if (portal.down.has(id)) throw new m.HostError(502, { code: "upstream_error", message: "tcp connect error" } as never);
    const room = (portal.rooms.get(id) ?? portal.rooms.set(id, new Map()).get(id)) as Map<string, unknown>;
    if (method === "GET") { portal.reads++; return json({ head: portal.head, entries: Object.fromEntries(room) }); }
    portal.writes.push(id);
    return { applied: (body?.ops ?? []).map((op, i) => { const seq = ++portal.head; if (op.op === "del") room.delete(op.id); else room.set(op.id, { value: json(op.value), seq, by: "u_me", at: 1 }); return { i, seq }; }), rejected: [] };
  };
  const names: Record<string, string> = { u_me: "Sara", u_leo: "Leo", u_priya: "Priya" };
  const ask = async (_a: string, _m: string, path: string) => {
    if (path.endsWith("/members")) { portal.members++; return { members: Object.entries(names).map(([userId, name]) => ({ userId, name, role: "member" })) }; }
    return path.includes("role=owner") ? { members: [{ userId: "u_boss", name: "Bo", role: "owner" }] } : {};
  };
  return { ...m, req, api: { ...m.api, portal: ask, coreSettings: async () => ({}), saveCoreSettings: async () => ({}) } };
});

/** The real one, also while a test holds the clock. */
const later = setTimeout;
const flush = () => act(async () => { await new Promise((r) => later(r, 0)); for (let i = 0; i < 30; i++) await Promise.resolve(); });
/** Someone's Mini writes an entry; the Portal stamps `by`. */
function writes(by: string, about: string, value: Record<string, unknown>, ws = "ws") {
  const seq = ++portal.head;
  roomOf(ws).set(statusEntryId(about), { value: { v: 1, at: 5, ...value }, seq, by, at: 1 });
  return { head: seq, ops: [{ op: "set", id: statusEntryId(about), value: { v: 1, at: 5, ...value }, seq, by, at: 1 }] };
}
const emit = (type: string, more: object) => act(() => { for (const t of [...eventTaps]) t({ type, at: 1, account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "ws" }, ...more } as never); });
const heard = (data: object) => emit("portal.collab.ops", { target: { kind: "room", id: "core/status" }, data });
const beat = (id: string, name: string) => emit("portal.collab.presence", { target: { kind: "room", id: "core/people" }, data: { session: `s_${id}`, peer: { id, name, live: { v: 1, since: 1 } } } });

type Ws = [id: string, name: string, role: string | null];
const tree = (o: { role?: string; status?: string; ws?: Ws[]; active?: object } = {}) => ({
  active: o.active ?? { account: "acc", org: "org", workspace: "acc/ws" }, local: [{ id: "local:me", name: "Mine" }],
  accounts: [{ id: "acc", status: o.status ?? "online", user: { id: "u_me", name: "Sara" }, orgs: [{ id: "org", name: "Acme", role: o.role ?? "member", workspaces: (o.ws ?? [["ws", "Design", o.role ?? "member"]]).map(([id, name, role]) => ({ id: `acc/${id}`, name, role, projects: [{ id: "prj", name: "Launch", role: "" }] })) }] }],
}) as never;

let root: HTMLElement;
const show = async (o?: Parameters<typeof tree>[0]) => {
  contexts.value = tree(o);
  await act(async () => { wirePeopleHere(); wireStatus(); render(h(PresenceStack, {}), root); });
  await flush();
};
const open = async () => { await act(async () => { runCommand("openPeopleHere"); }); await flush(); };
const dialog = () => must(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Here now"]'));
const words = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim();
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => words(b) === name);
const click = async (name: string) => { const b = must(button(name), name); await act(async () => { b.focus(); b.click(); }); await flush(); };
const field = (type = "text") => must(dialog().querySelector<HTMLInputElement>(`.people-me input[type="${type}"]`));
const type = (el: HTMLInputElement, text: string) => act(() => { el.value = text; el.dispatchEvent(new InputEvent("input", { bubbles: true })); });
const pick = (value: string) => act(() => { const s = must(dialog().querySelector("select")); s.value = value; s.dispatchEvent(new Event("change", { bubbles: true })); });
const press = (el: Element, key: string) => { const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }); act(() => { el.dispatchEvent(e); }); return e; };
const mine = (ws = "ws") => roomOf(ws).get(statusEntryId("u_me"))?.value;
const away = () => [...document.querySelectorAll(".people-away")].map((r) => r.getAttribute("aria-label"));

beforeAll(async () => { await loadPeopleList(); }); // loaded with its first opening
beforeEach(() => {
  Object.assign(portal, { rooms: new Map(), head: 0, writes: [], reads: 0, members: 0, down: new Set() });
  localStorage.clear();
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = []; toasts.value = []; showOpen.value = true;
});
afterEach(async () => {
  vi.useRealTimers();
  await act(async () => { render(null, root); });
  root.remove();
  await act(async () => { resetStatusForTests(); __resetPeopleHereForTests(); contexts.value = null; });
  await flush();
});

describe("saying it", () => {
  it("starts as one button, and a ready one takes one press", async () => {
    await show(); await open();
    expect(dialog().querySelectorAll(".people-me button")).toHaveLength(1);
    await click("Say how you are");
    expect(document.activeElement).toBe(field());
    expect(dialog().textContent).toContain("Everyone in Design sees this, also while you are away.");
    await click("Out today, until tomorrow");
    expect(mine()).toMatchObject({ v: 1, text: "Out today", ...tomorrow(Date.now()) });
    expect(Object.keys(must(mine())).sort()).toEqual(["at", "day", "text", "until", "v"]);
    expect(must(dialog().querySelector(".people-me")).textContent).toContain("YouOut today");
    expect(document.activeElement).toBe(button("Change your status"));
    await click("Clear your status");
    expect(mine()).toBeUndefined();
    expect(document.activeElement).toBe(button("Say how you are"));
  });

  it("takes words of one's own and an end, and nothing longer than a line", async () => {
    await show(); await open(); await click("Say how you are");
    expect(must(button("Save status")).disabled).toBe(true);
    type(field(), "x".repeat(90));
    expect(field().value).toHaveLength(60);
    type(field(), "Moving house");
    expect(button("Out today, until tomorrow")).toBeUndefined();
    pick("day");
    type(field("date"), dayAfter(Date.now(), 0));
    await click("Save status");
    expect(dialog().textContent).toContain("Pick a day after today, within a year.");
    expect(portal.writes).toEqual([]);
    type(field("date"), dayAfter(Date.now(), 9));
    await click("Save status");
    expect(mine()).toMatchObject({ text: "Moving house", day: dayAfter(Date.now(), 9) });
    await click("Change your status");
    expect([field().value, must(dialog().querySelector("select")).value, field("date").value]).toEqual(["Moving house", "day", dayAfter(Date.now(), 9)]);
    pick("clear");
    await click("Save status");
    expect(mine()).not.toHaveProperty("until");
  });

  it("leaves letters and arrows to the field, and Escape closes the form before the list", async () => {
    writes("u_leo", "u_leo", { text: "Out" });
    await show(); await open(); await click("Say how you are");
    for (const key of ["j", "k", "Home", "ArrowDown"]) expect(press(field(), key).defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(field());
    press(field(), "Escape");
    expect(statusForm.value).toBe(false);
    expect(dialog()).toBeTruthy();
    expect(document.activeElement).toBe(button("Say how you are"));
  });

  it("says so when it does not go through, keeps the words, and changes nothing", async () => {
    await show(); await open(); await click("Say how you are");
    portal.down.add("ws");
    type(field(), "At a customer");
    await click("Save status");
    expect(must(dialog().querySelector('[role="alert"]')).textContent).toContain("Not saved. Mini cannot reach your team right now.");
    expect(field().value).toBe("At a customer");
    expect(myStatus.value).toBeUndefined();
    portal.down.clear();
    await click("Save status");
    expect(myStatus.value?.text).toBe("At a customer");
  });

  it("is not on offer to someone who may only look, nor in a personal workspace", async () => {
    writes("u_leo", "u_leo", { text: "Out" });
    await show({ role: "guest" }); await open();
    expect(dialog().querySelector(".people-me")).toBeNull();
    expect(away()).toEqual(["Leo. Away. Out."]);
    expect(await sayStatus("Here", {})).toBe("You can look at this workspace but not write in it.");
    expect(must(paletteCommands().find((c) => c.name === "setStatus")).available()).toBe(false);
    await act(async () => { contexts.value = tree({ active: { workspace: "local:me" } }); });
    expect(awayWithStatus.value).toEqual([]);
    expect(portal.writes).toEqual([]);
  });

  it("says that it shows although what is open does not", async () => {
    showOpen.value = false;
    await show(); await act(async () => { showOpen.value = false; }); await open(); await click("Say how you are");
    expect(dialog().textContent).toContain("They see it although you do not show what you have open.");
  });

  it("is set and cleared from the command bar", async () => {
    await show();
    const row = (name: string) => must(paletteCommands().find((c) => c.name === name));
    expect([row("setStatus").title, row("setStatus").available(), row("clearStatus").title, row("clearStatus").available()]).toEqual(["Set your status", true, "Clear your status", false]);
    paletteOpen.value = true;
    await act(async () => { runCommand("setStatus"); }); await flush();
    expect(paletteOpen.value).toBe(false);
    expect(document.activeElement).toBe(field());
    await click("In a meeting, for an hour");
    expect(row("clearStatus").available()).toBe(true);
    await act(async () => { runCommand("clearStatus"); }); await flush();
    expect(mine()).toBeUndefined();
    expect(toasts.value.map((t) => t.text)).toEqual(["Your status is cleared"]);
  });
});

describe("seeing it", () => {
  it("stands with a teammate who is here, and below for one who is not", async () => {
    writes("u_leo", "u_leo", { text: "Heads down" }); writes("u_priya", "u_priya", { text: "On holiday" });
    await show(); beat("u_leo", "Leo"); await open();
    expect(must(dialog().querySelector('[data-people-row="u_leo"]')).getAttribute("aria-label")).toBe("Leo. Heads down. Online.");
    expect(must(dialog().querySelector('[data-people-row="u_leo"]')).textContent).not.toContain("Online");
    expect(must(dialog().querySelector("h3")).textContent).toBe("Away");
    expect(away()).toEqual(["Priya. Away. On holiday."]);
    beat("u_priya", "Priya"); await flush();
    expect(away()).toEqual([]);
    expect(portal.members).toBe(1);
  });

  it("keeps the way in when nobody is online but someone said something", async () => {
    await show();
    expect(root.querySelector("button.tb-presence")).toBeNull();
    heard(writes("u_leo", "u_leo", { text: "Back on Monday" })); await flush();
    expect(must(root.querySelector("button.tb-presence")).getAttribute("aria-label")).toBe("Nobody else is online. 1 away: Leo, Back on Monday");
  });

  it("goes by itself at its end", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    writes("u_leo", "u_leo", { text: "In a meeting", until: Date.now() + 45_000 });
    await show();
    expect(statusOf("u_leo")?.text).toBe("In a meeting");
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(statusOf("u_leo")).toBeUndefined();
    // It is Leo's to take away, not ours.
    expect(portal.writes).toEqual([]);
  });

  it("takes the person's own out of the room once it is over, once", async () => {
    writes("u_me", "u_me", { text: "In a meeting", until: 1000 });
    await show();
    expect(mine()).toBeUndefined();
    expect(portal.writes).toEqual(["ws"]);
  });

  it("does not show what one person writes about another", async () => {
    await show();
    heard(writes("u_priya", "u_leo", { text: "I quit", who: "u_leo", by: "u_leo" })); await flush();
    expect([statusOf("u_leo"), awayWithStatus.value]).toEqual([undefined, []]);
    // Written over, his own is gone rather than changed; he can say it again.
    heard(writes("u_leo", "u_leo", { text: "Out today" })); await flush();
    expect(awayWithStatus.value.map((a) => a.name)).toEqual(["Leo"]);
    heard(writes("u_priya", "u_leo", { text: "I quit" })); await flush();
    expect(awayWithStatus.value).toEqual([]);
  });

  it("names whoever runs the organisation, and leaves out someone who has left the workspace", async () => {
    writes("u_boss", "u_boss", { text: "Travelling" }); writes("u_gone", "u_gone", { text: "Out" });
    await show();
    expect(awayWithStatus.value.map((a) => a.name)).toEqual(["Bo"]);
  });

  it("shows a project the statuses of its workspace, from one room", async () => {
    writes("u_leo", "u_leo", { text: "Out today" });
    await show({ active: { account: "acc", org: "org", workspace: "acc/ws", project: "prj" } });
    expect(awayWithStatus.value.map((a) => a.name)).toEqual(["Leo"]);
    await act(async () => { await sayStatus("Here till four", {}); }); await flush();
    expect(portal.writes).toEqual(["ws"]);
  });

  it("says when it cannot be read, and reads it when the Portal is back", async () => {
    portal.down.add("ws");
    writes("u_leo", "u_leo", { text: "Out today" });
    await show(); await open();
    expect(dialog().textContent).toContain("Mini cannot read what your team says of themselves right now.");
    portal.down.clear();
    emit("portal.resync", {}); await flush();
    expect(away()).toEqual(["Leo. Away. Out today."]);
  });
});

describe("beside a choice", () => {
  it("is a line for whoever has a status, only for their own workspace", async () => {
    writes("u_leo", "u_leo", { text: "Back on Monday" });
    await show();
    const scope = { account: "acc", orgId: "org", workspaceId: "acc/ws" } as never, leo = { id: "u_leo", name: "Leo" };
    expect(statusHint(scope, leo)).toBe("Leo says: Back on Monday");
    expect(statusHint({ account: "acc", orgId: "org", workspaceId: "acc/other" } as never, leo)).toBe("");
    await act(async () => { render(h(StatusHint, { scope, people: [{ id: "u_priya", name: "Priya" }, leo] }), root); });
    expect(must(root.querySelector('[role="status"]')).textContent).toBe("Leo says: Back on Monday");
  });
});

describe("the person's other workspaces", () => {
  const ws: Ws[] = [["ws", "Design", "member"], ["b", "Research", "member"], ["c", "Sales", "viewer"], ["d", "Board", null]];
  it("hear it where the person is a member and may write, and lose it with one press", async () => {
    await show({ ws }); await open(); await click("Say how you are");
    expect(dialog().textContent).toContain("Everyone in Design and Research sees this");
    await click("Out today, until tomorrow");
    expect(portal.writes).toEqual(["ws", "b"]);
    expect(mine("b")).toEqual(mine("ws"));
    await click("Clear your status");
    expect([mine("ws"), mine("b")]).toEqual([undefined, undefined]);
    expect(localStorage.getItem("mini.status.todo.v1")).toBeNull();
  });
  it("keep who covers there while the end stays the same, and say when that is over", async () => {
    const until = Date.now() + 3 * 86_400_000, cover = { id: "u_leo", name: "Leo" };
    await show({ ws });
    writes("u_me", "u_me", { text: "Away", at: 1, until, cover }, "b");
    await act(async () => { expect(await sayStatus("Skiing", { until })).toBeNull(); }); await flush();
    expect([mine("ws"), mine("b")]).toEqual([expect.not.objectContaining({ cover: expect.anything() }), expect.objectContaining({ text: "Skiing", cover })]);
    expect(toasts.value).toEqual([]);
    await act(async () => { await clearStatus(); }); await flush();
    expect(mine("b")).toBeUndefined();
    expect(toasts.value.map((t) => t.text)).toEqual(["Leo no longer covers for you in Research"]);
  });
  it("hear it later when they could not be reached, unless something newer was said there", async () => {
    await show({ ws });
    portal.down.add("b");
    await act(async () => { expect(await sayStatus("Out today", {})).toBeNull(); }); await flush();
    expect([mine("ws")?.text, mine("b")]).toEqual(["Out today", undefined]);
    // The next start of Mini, with the Portal back.
    portal.down.clear();
    await act(async () => { resetStatusForTests(); wireStatus(); }); await flush();
    expect(mine("b")?.text).toBe("Out today");
    portal.down.add("b");
    await act(async () => { await clearStatus(); }); await flush();
    portal.down.clear();
    writes("u_me", "u_me", { text: "From my phone", at: Date.now() + 1000 }, "b");
    await act(async () => { resetStatusForTests(); wireStatus(); }); await flush();
    expect(mine("b")?.text).toBe("From my phone");
    expect(localStorage.getItem("mini.status.todo.v1")).toBeNull();
  });
});
