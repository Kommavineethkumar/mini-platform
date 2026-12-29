// @vitest-environment happy-dom
// "Are you coming?" in the inbox: an event somebody was put on in Schedule reaches them without opening Schedule, and is answered there.
// The Portal here is a small stand-in with Schedule's two rooms for each place.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { presenting } from "../state/audience";
import { inboxItems, inboxOpen } from "../state/inbox";
import { everyoneAsks, resetEveryoneForTests, wireEveryone } from "../state/inboxEveryone";
import { readAnew } from "../state/sameRead";
import { apps, contexts, eventTaps, status, toasts } from "../state/store";
import { must } from "../testSupport";
import { InboxButton } from "./Inbox";

type Entry = { value: unknown; seq: number; by: string; at: number };
const portal = vi.hoisted(() => ({ rooms: {} as Record<string, Record<string, Entry>>, seq: 0, denied: false, asked: [] as string[] }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string, body?: { ops: { op: string; id: string; value?: unknown; ifSeq?: number }[] }) => {
    await Promise.resolve();
    const at = /\/collab\/(?:workspace|project)\/([^/]+)\/(schedule(?:-replies|-which-time)?)(?:\/ops)?\?.*app_id=dev\.mini\.schedule/.exec(path);
    if (!at) return { head: 0, entries: {} };
    const name = `${decodeURIComponent(at[1]).replace(/^acc\//, "")}/${at[2]}`;
    portal.asked.push(`${method} ${name}`);
    portal.rooms[name] ??= {};
    const room = portal.rooms[name];
    if (method === "GET") return { head: portal.seq, entries: structuredClone(room) };
    if (portal.denied) throw new m.HostError(403, { code: "forbidden", message: "no" } as never);
    const applied = (body?.ops ?? []).map((op, i) => { portal.seq++; if (op.op === "set") room[op.id] = { value: op.value, seq: portal.seq, by: "u_me", at: Date.now() }; else delete room[op.id]; return { i, seq: portal.seq }; });
    return { applied, rejected: [] };
  };
  const members = { members: [{ userId: "u_me", name: "Ben" }, { userId: "u_asha", name: "Asha K" }] };
  return { ...m, req, api: { ...m.api, coreSettings: async () => ({}), portal: async (_a: string, _m: string, path: string) => (path.endsWith("/members") ? members : { notifications: [] }) } };
});

let root: HTMLElement;
const flush = () => act(async () => { for (let i = 0; i < 15; i++) await new Promise((r) => setTimeout(r, 1)); });
const panel = () => must(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Inbox"]'));
const rows = () => [...panel().querySelectorAll<HTMLElement>('section[aria-label="Are you coming?"] [data-inbox-row]')];
const words = (r: HTMLElement) => ["line", "title", "meta"].map((c) => r.querySelector(`.inbox-${c}`)?.textContent);
const button = (name: string, from: HTMLElement) => must([...from.querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name));
const click = async (el: HTMLElement) => { await act(async () => { el.focus(); el.click(); }); await flush(); };
const bell = () => must(root.querySelector("button")).getAttribute("aria-label");
const tree = (role: string) => ({ active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [], accounts: [{ id: "acc", status: "online", portalUrl: "", user: { id: "u_me", name: "Ben", email: "" }, orgs: [{ id: "org", name: "Acme", role: "member",
  workspaces: [{ id: "acc/ws", name: "School", role, projects: [] }, { id: "acc/two", name: "Club", role, projects: [{ id: "p1", name: "Fair", role }] }] }] }] }) as never;
const HOUR = 3_600_000, soon = Math.floor(Date.now() / HOUR) * HOUR + 26 * HOUR;
const event = (place: string, id: string, title: string, more: Record<string, unknown> = {}) => { const name = `${place}/schedule`; portal.rooms[name] ??= {}; portal.rooms[name][id] = { value: { title, kind: "meeting", start: soon, end: soon + HOUR, host: { id: "u_asha", name: "Asha" }, attendees: [{ id: "u_me", name: "Ben" }], ...more }, seq: ++portal.seq, by: "u_asha", at: Date.now() }; };
const replies = (place: string) => Object.values(portal.rooms[`${place}/schedule-replies`] ?? {}).map((e) => (e.value as { answer: string }).answer);
const start = async (role = "member", open = true) => { await act(async () => { contexts.value = tree(role); }); act(() => render(h(InboxButton, {}), root)); await flush(); if (open) { act(() => { inboxOpen.value = true; }); await flush(); } };

wireEveryone();
// Read when a place first has events, which takes a moment here.
beforeAll(() => import("../state/inboxInvitesLogic"));
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  Object.assign(portal, { rooms: {}, seq: 0, denied: false, asked: [] });
  localStorage.clear(); contexts.value = null; readAnew(); resetEveryoneForTests();
  apps.value = [{ id: "dev.mini.schedule", name: "Schedule", enabled: true } as never];
  status.value = "online" as never; toasts.value = []; inboxItems.value = []; presenting.value = false;
});
afterEach(() => { act(() => { inboxOpen.value = false; render(null, root); }); root.remove(); contexts.value = null; });

it("counts on the bell what waits in the place in front, and lists every place once the inbox is open", async () => {
  event("ws", "a", "Summer fair meeting", { where: "The hall" }); event("p1", "b", "Set up the stalls", { start: soon + HOUR, end: soon + 3 * HOUR });
  await start("member", false);
  expect(bell()).toBe("Inbox, 1 unread");
  act(() => { inboxOpen.value = true; }); await flush();
  expect(rows().map((r) => words(r).slice(0, 2))).toEqual([["Asha K invites you", "Summer fair meeting"], ["Asha K invites you", "Set up the stalls"]]);
  expect(words(rows()[0])[2]).toContain("The hall");
  expect(rows()[1].textContent).toContain("Fair in Club");
  expect(bell()).toBe("Inbox, 2 unread");
  expect(panel().querySelector('section[aria-label="Asked of everyone"]')).toBeNull();
});

it("answers in the row, as Schedule would, and can be taken back", async () => {
  event("two", "a", "Summer fair meeting");
  await start();
  await click(button("Coming", rows()[0]));
  expect(everyoneAsks.value).toHaveLength(0);
  expect(replies("two")).toEqual(["yes"]);
  const said = must(toasts.value.at(-1));
  expect(said.text).toBe("You said you are coming.");
  await act(async () => { said.onAction?.(); }); await flush();
  expect(replies("two")).toEqual([]);
  expect(rows()).toHaveLength(1);
});

it("says why an answer was not taken, and says it when the event is gone", async () => {
  event("ws", "a", "Summer fair meeting");
  await start();
  portal.denied = true;
  await click(button("Can’t", rows()[0]));
  expect(rows()[0].textContent).toContain("Not sent.");
  portal.denied = false; delete portal.rooms["ws/schedule"].a;
  await click(button("Can’t", rows()[0]));
  expect(everyoneAsks.value).toHaveLength(0);
  expect(toasts.value.at(-1)?.text).toBe("This event was changed or taken out.");
  expect(replies("ws")).toEqual([]);
});

it("hears of a new one while Mini is open, and takes one out with Skip until its time changes", async () => {
  await start();
  expect(rows()).toHaveLength(0);
  const tell = async (room: string) => { await act(async () => { for (const t of eventTaps) t({ type: "portal.collab.ops", at: 0, account: "acc", orgId: "org", target: { id: `dev.mini.schedule/${room}` }, scope: { kind: "workspace", workspaceId: "ws" }, data: {} } as never); await new Promise((r) => setTimeout(r, 1600)); }); await flush(); };
  event("ws", "a", "Summer fair meeting"); await tell("schedule");
  expect(rows()).toHaveLength(1);
  await click(button("Skip: Summer fair meeting", rows()[0]));
  expect(everyoneAsks.value).toHaveLength(0);
  event("ws", "a", "Summer fair meeting", { start: soon + HOUR, end: soon + 2 * HOUR }); await tell("schedule");
  expect(rows()).toHaveLength(1);
});

it("asks nobody who may only look, and nobody without Schedule or while others may be looking", async () => {
  event("ws", "a", "Summer fair meeting");
  await start("viewer");
  expect([everyoneAsks.value.length, portal.asked]).toEqual([0, []]);
  await act(async () => { apps.value = []; contexts.value = tree("member"); }); await flush();
  expect([everyoneAsks.value.length, portal.asked]).toEqual([0, []]);
  await act(async () => { apps.value = [{ id: "dev.mini.schedule", name: "Schedule", enabled: true } as never]; }); await flush();
  expect(everyoneAsks.value).toHaveLength(1);
  act(() => { presenting.value = true; });
  expect(everyoneAsks.value).toEqual([]);
});

it("shows the times a teammate offers, sends those that work, and takes it back", async () => {
  const asked = [soon, soon + 2 * HOUR, soon + 26 * HOUR];
  portal.rooms["two/schedule-which-time"] = { "q~question-1~u_asha": { value: { title: "Planning evening", kind: "meeting", people: [], length: HOUR, starts: asked, name: "Asha" }, seq: 1, by: "u_asha", at: Date.now() } };
  await start();
  const mine = () => [...panel().querySelectorAll<HTMLElement>('section[aria-label="Which time suits?"] [data-inbox-row]')], said = () => (portal.rooms["two/schedule-which-time"]["a~question-1~u_me"]?.value as { choices: object } | undefined)?.choices;
  expect(words(mine()[0]).slice(0, 2)).toEqual(["Asha K asks which time suits", "Planning evening"]);
  const times = [...mine()[0].querySelectorAll<HTMLButtonElement>("button[aria-pressed]")], send = button("Send", mine()[0]) as HTMLButtonElement;
  expect([times.length, send.disabled]).toEqual([3, true]);
  await click(times[0]); await click(times[2]); await click(button("Send", mine()[0]));
  expect(said()).toEqual({ [asked[0]]: "yes", [asked[1]]: "no", [asked[2]]: "yes" });
  expect(mine()).toHaveLength(0);
  expect(toasts.value.at(-1)?.text).toMatch(/^You said .+ and .+ work\.$/);
  await act(async () => { toasts.value.at(-1)?.onAction?.(); }); await flush();
  expect([said(), mine().length]).toEqual([undefined, 1]);
  await click(button("None works", mine()[0]));
  expect(said()).toEqual({ [asked[0]]: "no", [asked[1]]: "no", [asked[2]]: "no" });
});
