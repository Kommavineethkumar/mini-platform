// @vitest-environment happy-dom
// Polls, in the shell against a small stand-in for the Portal: what Home and the dialog say, what asking, picking, closing and taking
// out write, and what somebody who may only look sees. state/polls.e2e.test.ts does the same with several people on the real Portal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { connection } from "../state/connection";
import { madeKey, madeValue, parsePoll, pollKey, pollPickId, pollPickValue, pollValue, type PollWords } from "@mini/types/teamPolls";
import { onAskedEvent, resetAskedForTests, wireAsked } from "../state/askedRoom";
import { closePolls, homesUp, openPolls, pollsSheet, resetPollsForTests, wirePolls } from "../state/pollsStore";
import { TEAMBOARD_APP } from "../state/inboxLogic";
import { readAnew } from "../state/sameRead";
import { apps, contexts, layout, status, toasts } from "../state/store";
import { HomePolls } from "./HomePolls";
import { PollsDialog } from "./PollsDialog";
import { STARTER_PALETTE_COMMANDS } from "./starterCommands";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
type Entry = { value: unknown; seq: number; by: string; at: number };
const portal = vi.hoisted(() => ({ room: {} as Record<string, Entry>, seq: 0, down: false, lost: false, denied: false, slow: 0, tasks: [] as Record<string, unknown>[] }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string, body?: { ops: { op: string; id: string; value?: unknown; ifSeq?: number }[] }) => {
    if (portal.slow && method !== "GET") await new Promise((r) => setTimeout(r, portal.slow)); else await Promise.resolve();
    if (portal.down) throw new m.HostError(502, { code: "upstream_error", message: "down" } as never);
    if (method === "POST" && path.endsWith("/tasks")) { const task = { id: `t${portal.tasks.length + 1}`, column: "todo", ...body }; portal.tasks.push(task); return { task }; }
    if (path.includes("/board")) return { board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: portal.tasks, people: [{ id: "u_me", name: "Ben" }, { id: "u_leo", name: "Leo" }] };
    if (!path.includes("asked")) return { head: 0, entries: {} };
    if (method === "GET") return { head: portal.seq, entries: structuredClone(portal.room) };
    if (portal.denied) throw new m.HostError(403, { code: "forbidden", message: "no" } as never);
    const applied: object[] = [], rejected: object[] = [];
    (body?.ops ?? []).forEach((op, i) => {
      if (op.ifSeq !== undefined && op.ifSeq !== (portal.room[op.id]?.seq ?? 0)) { rejected.push({ i, code: "conflict" }); return; }
      portal.seq++;
      if (op.op === "set") portal.room[op.id] = { value: op.value, seq: portal.seq, by: "u_me", at: Date.now() }; else delete portal.room[op.id];
      applied.push({ i, seq: portal.seq });
    });
    if (portal.lost) throw new m.HostError(502, { code: "upstream_error", message: "lost" } as never);
    return { applied, rejected };
  };
  const members = { members: [{ userId: "u_me", name: "Ben" }, { userId: "u_asha", name: "Asha" }, { userId: "u_leo", name: "Leo" }] };
  return { ...m, req, api: { ...m.api, portal: async (_a: string, method: string, path: string, body?: never) => { await Promise.resolve(); return path.endsWith("/members") ? members : /\/(?:tasks|board)\b/.test(path) ? req(method, path, body) : {}; } } };
});

let root: HTMLElement;
const flush = (ms = 8) => act(async () => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 40; i++) await Promise.resolve(); });
const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
const button = (name: string, from: ParentNode | null = dialog()) => [...must(from).querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);
const click = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).focus(); must(el).click(); }); await flush(); };
const type = async (el: HTMLInputElement | null | undefined, v: string) => { await act(async () => { must(el).value = v; must(el).dispatchEvent(new Event("input", { bubbles: true })); }); };
const home = () => root.querySelector<HTMLElement>("[data-home=polls]");
const answers = (from: ParentNode | null) => [...must(from).querySelectorAll<HTMLElement>(".idisc-ans")].map((b) => b.getAttribute("aria-label") ?? b.textContent);
const tree = (role = "member", at = "acc/ws") => ({
  active: { account: "acc", org: "org", workspace: at }, local: [{ id: "local:me", name: "Mine" }],
  accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Ben" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role, projects: [] }, { id: "acc/two", name: "Sales", role, projects: [] }] }] }],
}) as never;
const show = async (quiet = false) => { await act(async () => { render(h("div", {}, h(HomePolls, { quiet }), h(PollsDialog, {})), root); }); await flush(); };
const open = async (how = {}) => { await act(async () => { openPolls(undefined, how); }); await flush(); };
const put = (id: string, value: unknown, by: string, at = Date.now()) => { portal.room[id] = { value, seq: ++portal.seq, by, at }; return { op: "set", id, value, by, at, seq: portal.seq }; };
const DAY = { text: "Which day for the review?", answers: ["Tuesday", "Thursday"], several: false };
const asks = (id: string, by = "u_asha", more: Partial<PollWords> = {}, at = Date.now()) => put(pollKey(id, by), pollValue({ question: DAY, byName: by === "u_asha" ? "Asha" : "Ben", asked: at, ...more }), by, at);
const picks = (id: string, who: string, n: number[], by = "u_asha") => { const e = portal.room[pollKey(id, by)], p = must(parsePoll({ id: pollKey(id, by), ...e })); return put(pollPickId(p, who), pollPickValue(p, n), who); };
const heard = async (...ops: object[]) => { await act(async () => { onAskedEvent({ type: "portal.collab.ops", account: "acc", orgId: "org", target: { id: "core/asked" }, scope: { kind: "workspace", workspaceId: "ws" }, data: { head: portal.seq, ops } } as never); }); await flush(); };

wireAsked(); wirePolls();
beforeEach(async () => {
  root = document.createElement("div"); document.body.appendChild(root);
  Object.assign(portal, { room: {}, seq: 0, down: false, lost: false, denied: false, slow: 0, tasks: [] });
  localStorage.clear(); contexts.value = { active: {}, local: [], accounts: [] } as never; readAnew(); resetAskedForTests(); resetPollsForTests();
  status.value = "online" as never; toasts.value = []; layout.value = { mode: 1, items: [] } as never; apps.value = [{ id: TEAMBOARD_APP, enabled: true, manifest: { id: TEAMBOARD_APP, name: "Board" } }] as never;
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); });
const enter = async (role = "member") => { await act(async () => { contexts.value = tree(role); }); await show(); };

describe("on Home", () => {
  it("shows nothing without a poll, or while words are held back", async () => {
    await enter();
    expect(home()).toBeNull();
    await heard(asks("a"));
    expect(home()?.querySelector("h4")?.textContent).toBe(DAY.text);
    await show(true);
    expect(home()).toBeNull();
  });
  it("answers with one press, keeps what was pressed when two presses are quick, and takes it back", async () => {
    asks("a"); picks("a", "u_leo", [1]);
    await enter();
    expect(home()?.textContent).toContain("Asha asked");
    expect(home()?.textContent).toContain("Pick one. Everyone in Design sees who picked what.");
    expect(answers(home())).toEqual(["Tuesday, no one yet", "Thursday, 1: Leo"]);
    portal.slow = 15;
    const [first, second] = home()?.querySelectorAll<HTMLElement>("button.idisc-ans") ?? [];
    await act(async () => { first.click(); }); await act(async () => { second.click(); });
    expect(second.getAttribute("aria-pressed")).toBe("true");
    await flush(60);
    expect((portal.room["pick:a:u_me"].value as { picks: number[] }).picks).toEqual([1]);
    expect(answers(home())).toEqual(["Tuesday, no one yet", "Thursday, 2: you and Leo"]);
    expect(home()?.textContent).toContain("2 people answered.");
    await click(home()?.querySelectorAll<HTMLElement>("button.idisc-ans")[1]);
    await flush(40);
    expect(answers(home())).toEqual(["Tuesday, no one yet", "Thursday, 1: Leo"]);
  });
  it("puts the answer back and says why when it did not get in", async () => {
    asks("a");
    await enter();
    portal.denied = true;
    await click(home()?.querySelector<HTMLElement>("button.idisc-ans"));
    expect(home()?.textContent).toContain("Not changed. You can look at this workspace but not change it.");
    expect(home()?.querySelector("button.idisc-ans")?.getAttribute("aria-pressed")).toBe("false");
  });
  it("puts the next one that waits in front, and the others under it", async () => {
    asks("a", "u_asha", {}, Date.now() - 5000); asks("b", "u_asha", { question: { text: "Lunch together?", answers: ["Yes", "No"], several: false } });
    await enter();
    expect(home()?.querySelector("h4")?.textContent).toBe("Lunch together?");
    await click(home()?.querySelector<HTMLElement>("button.idisc-ans"));
    expect(home()?.querySelector("h4")?.textContent).toBe("Lunch together?");
    expect([...(home()?.querySelectorAll(".home-row-sub") ?? [])].map((r) => r.textContent)).toEqual(["Asha asks you"]);
  });
  it("says what came of one that closed, until it was seen", async () => {
    asks("a"); picks("a", "u_leo", [1]);
    asks("a", "u_asha", { closed: { people: 1 } });
    await enter();
    expect(home()?.querySelector(".home-row-sub")?.textContent).toBe("Closed. Thursday has the most: 1 of 1 person.");
    await click(button(`Got it: ${DAY.text}`, home()));
    expect(home()).toBeNull();
    // Opened and closed again, it is news again.
    asks("a", "u_asha", { closed: { people: 1 } });
    await act(async () => { onAskedEvent({ type: "events.lagged" } as never); }); await flush();
    expect(home()).not.toBeNull();
  });
  it("says who asks by the name the team has for them, not by one they wrote", async () => {
    await enter();
    homesUp.n = 0;
    await heard(asks("a", "u_leo", { byName: "Asha" }));
    expect(toasts.value.map((t) => t.text)).toEqual([`Leo asks: ${DAY.text}`]);
    expect(home()?.textContent).toContain("Leo asked");
    // Whoever has left is known only by what they wrote.
    await heard(asks("b", "u_gone", { byName: "Mia" }));
    expect(home()?.textContent).toContain("Mia asked");
  });
  it("reads again after a break in the connection", async () => {
    asks("a"); await enter();
    expect(answers(home())[0]).toBe("Tuesday, no one yet");
    await act(async () => { connection.value = "reconnecting"; }); await flush();
    portal.room[pollKey("a", "u_asha")].value = pollValue({ question: DAY, byName: "Asha", asked: Date.now(), closed: { people: 0 } }); portal.room[pollKey("a", "u_asha")].seq = ++portal.seq;
    expect(home()).not.toBeNull();
    await act(async () => { connection.value = "online"; }); await flush();
    expect(home()).toBeNull();
  });
  it("goes from Home when it was seen in another window", async () => {
    asks("a"); picks("a", "u_leo", [0]); asks("a", "u_asha", { closed: { people: 1 } });
    await enter();
    await click(button("Got it: Which day for the review?", home()));
    const kept = must(localStorage.getItem("mini.polls.v1"));
    expect(home()).toBeNull();
    localStorage.clear(); resetPollsForTests(); await show();
    expect(home()).not.toBeNull();
    localStorage.setItem("mini.polls.v1", kept);
    await act(async () => { window.dispatchEvent(Object.assign(new Event("storage"), { key: "mini.polls.v1" })); }); await flush();
    expect(home()).toBeNull();
  });
  it("tells of a teammate's new poll once, and never of one's own or an old one", async () => {
    await enter();
    // Home is in front, and shows it already.
    await heard(asks("first"));
    expect(toasts.value).toEqual([]);
    homesUp.n = 0;
    await heard(asks("a"));
    expect(toasts.value.map((t) => [t.text, t.action, t.private])).toEqual([[`Asha asks: ${DAY.text}`, "Answer", true]]);
    await act(async () => { must(toasts.value[0].onAction)(); }); await flush();
    expect(document.activeElement?.textContent).toBe(DAY.text);
    toasts.value = []; await act(async () => { pollsSheet.value = null; });
    await heard(asks("mine", "u_me")); await heard(asks("old", "u_asha", {}, Date.now() - 600_000)); await heard(asks("done", "u_asha", { closed: { people: 0 } }));
    expect(toasts.value).toEqual([]);
  });
});

describe("the dialog", () => {
  it("asks everybody, with an end, and takes it back", async () => {
    await enter(); await open();
    expect(dialog()?.textContent).toContain("No polls yet");
    await click(button("Ask a poll"));
    expect(document.activeElement).toBe(dialog()?.querySelector(".poll-words input"));
    expect(button("Ask")?.disabled).toBe(true);
    await type(dialog()?.querySelector<HTMLInputElement>(".poll-words input"), "Do we ship on Friday?");
    await click(button("Use Yes and No"));
    expect(dialog()?.querySelector("select")?.value).not.toBe("");
    await click(button("Ask"));
    const [key] = Object.keys(portal.room);
    expect(portal.room[key].value).toMatchObject({ text: "Do we ship on Friday?", answers: ["Yes", "No"], name: "Ben", until: expect.any(Number) });
    expect(answers(dialog())).toEqual(["Yes, no one yet", "No, no one yet"]);
    expect(document.activeElement?.textContent).toBe("Do we ship on Friday?");
    await act(async () => { must(toasts.value.at(-1)?.onAction)(); }); await flush();
    expect(portal.room).toEqual({});
    expect(dialog()?.textContent).toContain("No polls yet");
  });
  it("keeps the words when it did not get in, and after the dialog was closed", async () => {
    await enter(); await open({ ask: true });
    await type(dialog()?.querySelector<HTMLInputElement>(".poll-words input"), "Lunch?"); await click(button("Use Yes and No"));
    portal.down = true;
    await click(button("Ask"));
    expect(dialog()?.textContent).toContain("Mini cannot reach your team right now.");
    portal.down = false;
    await act(async () => { pollsSheet.value = null; }); await flush(); await open({ ask: true });
    expect(dialog()?.querySelector<HTMLInputElement>(".poll-words input")?.value).toBe("Lunch?");
  });
  it("asks it once when the answer to the first press was lost", async () => {
    await enter(); await open({ ask: true });
    await type(dialog()?.querySelector<HTMLInputElement>(".poll-words input"), "Lunch?"); await click(button("Use Yes and No"));
    portal.lost = true;
    await click(button("Ask"));
    expect(dialog()?.textContent).toContain("Mini cannot reach your team right now.");
    portal.lost = false;
    await act(async () => { pollsSheet.value = null; }); await flush(); await open({ ask: true });
    await click(button("Ask"));
    expect(Object.keys(portal.room)).toHaveLength(1);
    expect(dialog()?.querySelectorAll(".poll-list > li")).toHaveLength(1);
  });
  it("shows all of a long question", async () => {
    const text = `${"Which of these would you like us to do first ".repeat(4)}now?`;
    put(pollKey("a", "u_asha"), pollValue({ question: { ...DAY, text }, byName: "Asha", asked: Date.now() }), "u_asha");
    await enter(); await open();
    expect(dialog()?.querySelector(".poll-q")?.textContent).toContain(text);
  });
  it("offers to open again only what can be", async () => {
    const day = 86_400_000;
    put(pollKey("old", "u_me"), pollValue({ question: DAY, byName: "Ben", asked: Date.now() - 31 * day, closed: { people: 0 } }), "u_me", Date.now() - 5 * day);
    await enter(); await open();
    expect(dialog()?.querySelectorAll(".poll-over li[class], .poll-over .poll-list > li").length).toBeGreaterThan(0);
    expect(button("Open again: Which day for the review?")).toBeUndefined();
    expect(button("Take out: Which day for the review?")).toBeDefined();
  });
  it("takes a poll back after a switch to another workspace, closes with the place, and names the other one", async () => {
    await enter(); await open({ ask: true });
    await type(dialog()?.querySelector<HTMLInputElement>(".poll-words input"), "Lunch?"); await click(button("Use Yes and No")); await click(button("Ask"));
    const undo = must(toasts.value.at(-1)?.onAction), scope = must(pollsSheet.value).scope;
    expect(Object.keys(portal.room)).toHaveLength(1);
    await act(async () => { contexts.value = tree("member", "acc/two"); }); await flush();
    expect(dialog()).toBeNull();
    await act(async () => { undo(); }); await flush();
    expect(Object.keys(portal.room)).toEqual([]);
    await act(async () => { openPolls(scope); }); await flush();
    expect(dialog()).toBeNull();
    expect(toasts.value.at(-1)?.text).toBe("This is in Design. Switch to it first.");
  });
  it("closes a poll of one's own, opens it again and takes it out with what people picked", async () => {
    asks("a", "u_me"); picks("a", "u_leo", [0], "u_me");
    await enter(); await open();
    await click(button("Close the poll"));
    expect((portal.room["poll:a:u_me"].value as { closed: number }).closed).toBe(1);
    expect(dialog()?.querySelector(".poll-over")?.textContent).toContain("Tuesday has the most: 1 of 1 person.");
    expect(answers(dialog()?.querySelector(".poll-over") ?? null)[0]).toBe("Tuesday1Leo");
    await click(button("Open again"));
    expect(dialog()?.querySelector(".poll-over")).toBeNull();
    await click(button("Take out"));
    expect(Object.keys(portal.room)).toEqual(["pick:a:u_leo"]);
    await act(async () => { must(toasts.value.at(-1)?.onAction)(); }); await flush();
    expect(answers(dialog())[0]).toBe("Tuesday, 1: Leo");
  });
  it("tells whoever asked who has not answered yet, and nobody else", async () => {
    asks("a", "u_me"); asks("b");
    await enter(); await open();
    const waits = () => [...must(dialog()).querySelectorAll("[data-poll-waits]")].map((el) => `${el.closest("[data-poll]")?.getAttribute("data-poll")}: ${el.textContent}`);
    expect(waits()).toEqual(["poll:a:u_me: Asha and Leo have not answered yet."]);
    await heard(picks("a", "u_leo", [0], "u_me"));
    expect(waits()).toEqual(["poll:a:u_me: Asha has not answered yet."]);
    await heard(picks("a", "u_asha", [1], "u_me"));
    expect(waits()).toEqual(["poll:a:u_me: Everyone else has answered."]);
    await heard(picks("a", "u_me", [1], "u_me"));
    expect(waits()).toEqual(["poll:a:u_me: Everyone has answered."]);
    await click(button("Close the poll"));
    expect(waits()).toEqual([]);
  });
  it("leaves a teammate's poll to them", async () => {
    asks("a");
    await enter(); await open();
    expect(button("Close the poll")).toBeUndefined();
    expect(button("Take out")).toBeUndefined();
  });
  it("makes a task of what came out, for a teammate, once, and says how it stands", async () => {
    asks("a", "u_asha", { closed: { people: 1 } }); picks("a", "u_leo", [0]);
    // The Portal took the pick before the poll closed.
    portal.room["poll:a:u_asha"].seq = ++portal.seq;
    await enter(); await open();
    await click(button("Make a task: Which day for the review?"));
    expect([dialog()?.querySelector("h2")?.textContent, document.activeElement?.tagName, dialog()?.querySelector("input")?.value]).toEqual(["Make a task", "INPUT", "Which day for the review? Tuesday"]);
    await click(button("Back"));
    expect(document.activeElement?.id).toBe("poll-a");
    await click(button("Make a task: Which day for the review?"));
    await type(dialog()?.querySelector("input"), "Book the room for Tuesday");
    const who = must(dialog()?.querySelector("select"));
    await act(async () => { who.value = "u_leo"; who.dispatchEvent(new Event("change", { bubbles: true })); });
    await click(button("Make task")); await flush(40);
    expect(portal.tasks).toMatchObject([{ title: "Book the room for Tuesday", assignee: "user:u_leo", notes: "From the poll “Which day for the review?”. Tuesday has the most: 1 of 1 person." }]);
    expect(dialog()?.querySelector(".poll-made")?.textContent).toBe("Book the room for TuesdayStill open");
    expect(button("Make a task: Which day for the review?")).toBeUndefined();
    expect(document.activeElement?.id).toBe("poll-a");
  });
  it("keeps the title of a task that is being written when a teammate opens the poll again", async () => {
    asks("a", "u_asha", { closed: { people: 1 } }); picks("a", "u_leo", [0]);
    portal.room["poll:a:u_asha"].seq = ++portal.seq;
    await enter(); await open();
    await click(button("Make a task: Which day for the review?"));
    await type(dialog()?.querySelector("input"), "Book the room for Tuesday");
    await heard(asks("a"));
    expect(dialog()?.querySelector("input")?.value).toBe("Book the room for Tuesday");
    await click(button("Make task")); await flush(40);
    expect([portal.tasks, dialog()?.querySelector("[role=alert]")?.textContent]).toEqual([[], "Not made. This poll is open again, so nothing has come out of it yet."]);
  });
  it("offers no task where nobody answered, or to somebody who may only look", async () => {
    asks("a", "u_asha", { closed: { people: 0 } });
    await enter(); await open();
    expect(button("Make a task: Which day for the review?")).toBeUndefined();
  });
  it("has room for five at one time", async () => {
    for (const x of ["a", "b", "c", "d", "e"]) asks(x);
    await enter(); await open();
    expect(button("Ask a poll")?.disabled).toBe(true);
    expect(dialog()?.textContent).toContain("5 polls are the most at one time.");
  });
  it("lets somebody who may only look read it, and offers them nothing to press", async () => {
    asks("a"); picks("a", "u_leo", [1]);
    await enter("viewer");
    expect(home()?.querySelector("button.idisc-ans")).toBeNull();
    await open();
    expect(answers(dialog())).toEqual(["Tuesday0", "Thursday1Leo"]);
    expect(dialog()?.textContent).toContain("Only people who can make changes here can answer.");
    expect(button("Ask a poll")).toBeUndefined();
    portal.room = {}; portal.seq = 0; asks("b", "u_asha", { until: Date.now() - 1000 }, Date.now() - 3_600_000); picks("b", "u_leo", [1]);
    portal.room["pick:b:u_leo"].at = Date.now() - 60_000; put(madeKey("b", "u_leo", "1"), madeValue({ task: "t1", title: "Book it" }), "u_leo");
    await act(async () => { closePolls(); resetAskedForTests(); }); await enter("viewer"); await open();
    expect(dialog()?.querySelector(".poll-made")?.textContent).toContain("Book it");
    expect(button("Make a task: Which day for the review?")).toBeUndefined();
  });
  it("says when it could not be read, and reads it again", async () => {
    asks("a"); portal.down = true;
    await enter(); await open();
    expect(dialog()?.textContent).toContain("Mini could not read this workspace");
    portal.down = false;
    await click(button("Try again"));
    expect(answers(dialog())).toHaveLength(2);
  });
});

it("is in the command bar once there is a team, or a poll", async () => {
  await enter();
  const row = must(STARTER_PALETTE_COMMANDS.find((r) => r.name === "polls"));
  expect(row.available()).toBe(true);
});
