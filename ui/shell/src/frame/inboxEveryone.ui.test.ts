// @vitest-environment happy-dom
// Polls and look backs in the inbox: what a teammate asked everybody shows once, is answered where it is, and goes when it is done. The
// Portal here is a small stand-in with a room for each place; state/polls.e2e.test.ts does polls with several people on the real one.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { lookKey, lookValue, noteKey, noteValue } from "@mini/types/lookBacks";
import { pollKey, pollValue, type PollWords } from "@mini/types/teamPolls";
import { onAskedEvent, resetAskedForTests, wireAsked } from "../state/askedRoom";
import { presenting } from "../state/audience";
import { inboxItems, inboxOpen } from "../state/inbox";
import { everyoneAsks, resetEveryoneForTests, wireEveryone } from "../state/inboxEveryone";
import { looksSheet, resetLooksForTests } from "../state/lookBackStore";
import { pollsSheet, resetPollsForTests } from "../state/pollsStore";
import { readAnew } from "../state/sameRead";
import { contexts, eventTaps, status, toasts } from "../state/store";
import { must } from "../testSupport";
import { InboxButton } from "./Inbox";

type Entry = { value: unknown; seq: number; by: string; at: number };
const portal = vi.hoisted(() => ({ rooms: {} as Record<string, Record<string, Entry>>, seq: 0, denied: false }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string, body?: { ops: { op: string; id: string; value?: unknown }[] }) => {
    await Promise.resolve();
    const at = /\/collab\/(?:workspace|project)\/([^/]+)\/asked/.exec(path);
    if (!at) return { head: 0, entries: {} };
    const name = decodeURIComponent(at[1]).replace(/^acc\//, "");
    portal.rooms[name] ??= {};
    const room = portal.rooms[name];
    if (method === "GET") return { head: portal.seq, entries: structuredClone(room) };
    if (portal.denied) throw new m.HostError(403, { code: "forbidden", message: "no" } as never);
    const applied = (body?.ops ?? []).map((op, i) => { portal.seq++; if (op.op === "set") room[op.id] = { value: op.value, seq: portal.seq, by: "u_me", at: Date.now() }; else delete room[op.id]; return { i, seq: portal.seq }; });
    return { applied, rejected: [] };
  };
  const members = { members: [{ userId: "u_me", name: "Ben" }, { userId: "u_asha", name: "Asha" }] };
  return { ...m, req, api: { ...m.api, coreSettings: async () => ({}), portal: async (_a: string, _m: string, path: string) => (path.endsWith("/members") ? members : { notifications: [] }) } };
});

let root: HTMLElement;
const flush = () => act(async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 1)); });
const panel = () => must(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Inbox"]'));
const rows = () => [...panel().querySelectorAll<HTMLElement>('section[aria-label="Asked of everyone"] [data-inbox-row]')];
const words = (r: HTMLElement) => ["line", "title", "meta"].map((c) => r.querySelector(`.inbox-${c}`)?.textContent);
const button = (name: string, from: HTMLElement) => must([...from.querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name));
const click = async (el: HTMLElement) => { await act(async () => { el.focus(); el.click(); }); await flush(); };
const bell = () => must(root.querySelector("button")).getAttribute("aria-label");
const tree = (role: string) => ({ active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [], accounts: [{ id: "acc", status: "online", portalUrl: "", user: { id: "u_me", name: "Ben", email: "" }, orgs: [{ id: "org", name: "Acme", role: "member",
  workspaces: [{ id: "acc/ws", name: "Design", role, projects: [] }, { id: "acc/two", name: "Sales", role, projects: [{ id: "p1", name: "Fair", role }] }] }] }] }) as never;
const put = (room: string, id: string, value: unknown, by: string, at: number) => { portal.rooms[room] ??= {}; portal.rooms[room][id] = { value, seq: ++portal.seq, by, at }; };
const poll = (room: string, id: string, text: string, more: Partial<PollWords> = {}, by = "u_asha", at = Date.now() - 60_000) => put(room, pollKey(id, by), pollValue({ question: { text, answers: ["Tuesday", "Thursday"], several: false }, byName: "Asha", asked: at, ...more }), by, at);
const look = (room: string, id: string, about: string, at = Date.now() - 120_000) => put(room, lookKey(id, "u_asha"), lookValue({ about, byName: "Asha", asked: at }), "u_asha", at);
const start = async (role = "member") => { await act(async () => { contexts.value = tree(role); }); act(() => render(h(InboxButton, {}), root)); act(() => { inboxOpen.value = true; }); await flush(); };

wireAsked(); wireEveryone();
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  Object.assign(portal, { rooms: {}, seq: 0, denied: false });
  localStorage.clear(); contexts.value = null; readAnew(); resetAskedForTests(); resetPollsForTests(); resetLooksForTests(); resetEveryoneForTests();
  status.value = "online" as never; toasts.value = []; inboxItems.value = []; presenting.value = false;
});
afterEach(() => { act(() => { inboxOpen.value = false; render(null, root); }); root.remove(); contexts.value = null; });

it("lists what waits in every place of the team, the newest first, and the bell counts it", async () => {
  poll("ws", "a", "Which day?"); look("p1", "b", "The fair");
  poll("ws", "mine", "Asked by me", {}, "u_me"); poll("two", "over", "Closed", { closed: { people: 1 } });
  await start();
  expect(rows().map((r) => words(r).slice(0, 2))).toEqual([["Asha asks everyone", "Which day?"], ["Asha asks how it went", "The fair"]]);
  expect(words(rows()[1])[2]).toContain("Fair in Sales");
  expect(bell()).toBe("Inbox, 2 unread");
  expect(panel().textContent).not.toContain("No notifications yet");
});

it("asks whoever set a team rule off as well, in the name of the rule", async () => {
  poll("ws", "a", "How did this week go?", { via: "Team rule" }, "u_me");
  put("ws", lookKey("b", "u_me"), lookValue({ about: "The launch", byName: "Ben", asked: Date.now() - 120_000, via: "Team rule" }), "u_me", Date.now() - 120_000);
  await start();
  expect(rows().map((r) => words(r).slice(0, 2))).toEqual([["A team rule asks everyone", "How did this week go?"], ["A team rule asks how it went", "The launch"]]);
  expect(bell()).toBe("Inbox, 2 unread");
  await click(button("Tuesday", rows()[0]));
  expect(rows()).toHaveLength(1);
});

it("answers a poll in the row, which goes and can be undone", async () => {
  poll("ws", "a", "Which day?");
  await start();
  await click(button("Thursday", rows()[0]));
  expect(rows()).toHaveLength(0);
  expect(bell()).toBe("Inbox");
  expect(Object.entries(portal.rooms.ws).filter(([id]) => id.startsWith("pick:")).map(([, e]) => (e.value as { picks: number[] }).picks)).toEqual([[1]]);
  const said = must(toasts.value.at(-1));
  expect(said.text).toBe("You picked Thursday.");
  await act(async () => { said.onAction?.(); }); await flush();
  expect(rows()).toHaveLength(1);
});

it("answers a poll of a place that is not in front, and sends several answers together", async () => {
  poll("p1", "a", "Which days?", { question: { text: "Which days?", answers: ["Mon", "Tue", "Wed"], several: true } });
  await start();
  expect(button("Send", rows()[0]).disabled).toBe(true);
  await click(button("Wed", rows()[0])); await click(button("Mon", rows()[0])); await click(button("Send", rows()[0]));
  expect(rows()).toHaveLength(0);
  expect(toasts.value.at(-1)?.text).toBe("You picked Mon and Wed.");
  await act(async () => { toasts.value.at(-1)?.onAction?.(); }); await flush();
  expect(rows()).toHaveLength(1);
});

it("says why an answer was not taken, and keeps the row", async () => {
  poll("ws", "a", "Which day?");
  await start();
  portal.denied = true;
  await click(button("Tuesday", rows()[0]));
  expect(rows()[0].textContent).toContain("Not sent.");
  expect(everyoneAsks.value).toHaveLength(1);
});

it("does not count an answer to a poll that closed meanwhile", async () => {
  poll("two", "a", "Which day?");
  await start();
  poll("two", "a", "Which day?", { closed: { people: 0 } });
  await click(button("Tuesday", rows()[0]));
  expect(rows()).toHaveLength(0);
  expect(toasts.value.at(-1)?.text).toBe("This poll is closed, so it takes no more answers.");
});

it("opens a look back to write in, and leaves it out once this person wrote", async () => {
  look("ws", "b", "The launch");
  await start();
  await click(button("Write how it went: The launch", rows()[0]));
  expect(looksSheet.value).toMatchObject({ at: "b", write: true });
  expect(inboxOpen.value).toBe(false);
  const key = noteKey("b", "u_me", "n1"), entry = { value: noteValue({ part: "well", text: "Fast", byName: "Ben", asked: Date.now() }), by: "u_me", at: Date.now(), seq: ++portal.seq };
  await act(async () => { onAskedEvent({ type: "portal.collab.ops", at: 0, account: "acc", orgId: "org", target: { id: "core/asked" }, scope: { kind: "workspace", workspaceId: "ws" }, data: { head: portal.seq, ops: [{ op: "set", id: key, ...entry }] } }); });
  await flush();
  expect(everyoneAsks.value).toEqual([]);
});

it("takes one out with Skip or M, and not for a poll that is asked anew", async () => {
  poll("ws", "a", "First?"); poll("ws", "b", "Second?", {}, "u_asha", Date.now() - 120_000);
  await start();
  await click(button("Skip: First?", rows()[0]));
  expect(rows().map((r) => words(r)[1])).toEqual(["Second?"]);
  await act(async () => { rows()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "m", bubbles: true })); }); await flush();
  expect(rows()).toHaveLength(0);
  poll("two", "b", "Second?");
  await act(async () => { for (const tell of eventTaps) tell({ type: "portal.collab.ops", at: 0, account: "acc", orgId: "org", target: { id: "core/asked" }, scope: { kind: "workspace", workspaceId: "two" }, data: {} }); }); await flush();
  expect(rows()).toHaveLength(1);
});

it("opens the poll with Enter", async () => {
  poll("ws", "a", "Which day?");
  await start();
  await act(async () => { rows()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }); await flush();
  expect(pollsSheet.value?.at).toBe(pollKey("a", "u_asha"));
});

it("asks nothing of somebody who may only look, or while the screen is shared", async () => {
  poll("ws", "a", "Which day?");
  await start("viewer");
  expect(rows()).toHaveLength(0);
  expect(bell()).toBe("Inbox");
  await act(async () => { contexts.value = tree("member"); }); await flush();
  expect(everyoneAsks.value).toHaveLength(1);
  act(() => { presenting.value = true; });
  expect(everyoneAsks.value).toEqual([]);
});
