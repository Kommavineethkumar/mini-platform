// @vitest-environment happy-dom
// Item discussions end to end in the shell, against a small stand-in for the Portal: the sheet (read, write, mention, resolve, hand
// over, what comes of a comment, a question with answers, the list), the count in a pane's header, live changes from teammates, a viewer, a lost connection, and the inbox.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { discussionEntryId, discussionTitle } from "@mini/types/itemDiscussion";
import { OFF_ID } from "@mini/types/discussionTidy";
import { pollKey, pollPickId, pollPickValue, pollValue } from "@mini/types/teamPolls";
import { outcomeId } from "../../../../apps/schedule/src/cameOfIt";
import { api } from "../api/client";
import { resetAskedForTests } from "../state/askedRoom";
import { resetDecidedForTests } from "../state/decidedStore";
import { pollsSheet } from "../state/pollsStore";
import { politeText } from "../state/announce";
import { parseWaiting, resetWaitingForTests, sendWaiting, waitingComments, wireWaitingComments } from "../state/waitingComments";
import { resetThreadForTests } from "../state/itemThread";
import { handTaps, sharedAsked, sharedForgot, sharedInfoOf, sharedInfos, sharedSaid, sharedViews } from "../state/sharedItems";
import { discussionSheet, openDiscussion, openDiscussionList, resetDiscussionsForTests, wireDiscussions } from "../state/itemDiscussions";
import { inboxItems, openInboxItem } from "../state/inbox";
import { mutes } from "../state/inboxMutes";
import { toItems } from "../state/inboxLogic";
import { apps, contexts, eventTaps, focusedId, layout, toasts } from "../state/store";
import { askId, askValue, pickId, pickValue } from "../state/itemQuestionLogic";
import { resetQuestionsForTests } from "../state/itemQuestions";
import { resetStatusForTests, wireStatus } from "../state/teamStatus";
import { wordValue } from "../state/teamWords";
import { lookWords, resetWordsForTests, setMarksWords, wordsSheet } from "../state/teamWordsStore";
import { DiscussionButton } from "./DiscussionButton";
import { COPY_LINK, DISCUSS, DISCUSSION_PALETTE_COMMANDS, HAND_OVER, LOOK, discussionPaletteCommands, runDiscussionCommand } from "./discussionCommands";
import { ItemDiscussion } from "./ItemDiscussion";

const CANVAS = "dev.mini.canvas";
const team = { account: "acc", org: "org", workspace: "acc/ws" };

interface Conv { id: string; title: string; scope: { kind: string; id: string }; members: string[]; messages: Record<string, unknown>[] }
type Body = Record<string, unknown> & { title: string; scope: Conv["scope"]; body: string; clientId?: string; subject?: string; ops: { id: string; value?: unknown; ifSeq?: number }[] };
const NO_BODY = { title: "", scope: { kind: "", id: "" }, body: "", ops: [] } as Body;
const portal = vi.hoisted(() => ({
  convs: [] as Conv[], room: new Map<string, { value: unknown; seq: number }>(), head: 0, log: [] as string[],
  offline: false, viewer: false, conflict: null as null | (() => void), outsider: "u_out",
  tasks: [] as Record<string, unknown>[], people: [] as unknown[], noTasks: "" as "" | "refused" | "lost", status: {} as Record<string, unknown>, words: {} as Record<string, unknown>,
  onTask: [] as Record<string, unknown>[],
  picks: new Map<string, { value: unknown; seq: number; by: string; at: number }>(), picksHead: 0, noPicks: false, noIndex: false,
  /** The lists of who is in the place, by the end of their path. */ lists: {} as Record<string, { userId: string; name: string; role: string }[]>,
  /** The Portal takes a message, and its answer is lost on the way. */ noAnswer: false,
  /** Schedule's rooms and the polls. */ meetings: {} as Record<string, Record<string, unknown>>, noMeetings: false,
  /** What it holds of who can do what in a made app. */ sharing: {} as unknown,
}));
/** What must be there, or the test stops here. */
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
const NAMES: Record<string, string> = { "user:u_me": "Sara", "user:u_priya": "Priya", "user:u_out": "Omar", "user:u_dev": "Dev" };

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const readOnly = () => new m.HostError(403, { code: "forbidden", message: "no", detail: { code: "read_only" } } as never);
  const json = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
  const doc = (c: Conv, names = true) => ({ id: c.id, org: "org", kind: "channel", title: c.title, scope: c.scope, open: true, members: c.members, createdBy: "u_priya", createdAt: 1, head: c.messages.length, lastAt: 1, unread: 0, mine: [{ address: "user:u_me", readSeq: 0, unread: 0 }], ...(names ? { names: Object.fromEntries(c.members.map((a) => [a, NAMES[a]])) } : {}) });
  const call = async (_a: string, method: string, path: string, body = NO_BODY) => {
    portal.log.push(`${method} ${path}`);
    await Promise.resolve();
    if (portal.offline) throw new TypeError("Failed to fetch");
    const people = /people\?limit=20(?:&q=(.*))?$/.exec(path);
    if (people) return { people: Object.entries(NAMES).map(([a, name]) => ({ userId: a.slice(5), name })).filter((p) => p.name.toLowerCase().includes(decodeURIComponent(people[1] ?? "").toLowerCase())) };
    if (path.includes("/notifications")) return {};
    if (path.endsWith(".sharing")) return json(portal.sharing);
    if (/\/members(\?|$)/.test(path)) return { members: portal.lists[path] ?? [] };
    if (path.startsWith("workspaces/ws/board")) return json({ tasks: [], people: portal.people });
    if (path === "workspaces/ws/tasks" && method === "POST") {
      if (portal.noTasks === "refused") throw new m.HostError(400, { code: "invalid_input", message: "Priya cannot work on this board: Priya is not a member of it." } as never);
      if (portal.noTasks === "lost") throw new m.HostError(502, { code: "upstream_error", message: "no answer" } as never);
      portal.tasks.push(json(body));
      return { task: { id: `tsk_${portal.tasks.length}` } };
    }
    const onTask = /^tasks\/([^/]+)(\/comments)?$/.exec(path);
    if (onTask) {
      if (portal.viewer) throw readOnly();
      if (method === "GET") return json({ task: { id: onTask[1], assignee: "user:u_dev", assigneeLabel: "Dev" }, comments: portal.onTask });
      portal.onTask.push({ id: `c${portal.onTask.length}`, author: { id: "u_me", name: "Sara" }, body: body.body, createdAt: Date.now() });
      return json({ comment: portal.onTask.at(-1) });
    }
    if (path === "orgs/org/conversations" && method === "POST") {
      if (portal.viewer) throw readOnly();
      let c = portal.convs.find((x) => x.title === body.title && x.scope.id === body.scope.id);
      if (!c) { c = { id: `cnv_${portal.convs.length + 1}`, title: body.title, scope: body.scope, members: [], messages: [] }; portal.convs.push(c); }
      if (!c.members.includes("user:u_me")) c.members.push("user:u_me");
      return json({ conversation: doc(c) });
    }
    if (path.startsWith("orgs/org/conversations?")) return json({ conversations: portal.convs.filter((c) => c.members.includes("user:u_me")).map((c) => doc(c, false)) });
    const m2 = /conversations\/([^/?]+)(?:\/(messages|read))?(?:\?(.*))?$/.exec(path);
    const c = portal.convs.find((x) => x.id === m2?.[1]);
    if (!c || !m2) throw new m.HostError(404, { code: "not_found", message: "gone" } as never);
    if (!m2[2]) return json({ conversation: doc(c) });
    if (m2[2] === "read") return {};
    if (method === "POST") {
      if (portal.viewer) throw readOnly();
      const message = say(c, "user:u_me", body.body, body);
      if (portal.noAnswer) throw new m.HostError(504, { code: "timeout", message: "no answer" } as never);
      return json({ message });
    }
    const q = new URLSearchParams(m2[3]), limit = Number(q.get("limit")), since = q.get("since");
    return json({ conversation: c.id, head: c.messages.length, messages: since === null ? c.messages.slice(-limit) : c.messages.filter((x) => (x.seq as number) > Number(since)).slice(0, limit), more: false });
  };
  const req = async (method: string, path: string, body = NO_BODY) => {
    if (portal.offline) throw new TypeError("Failed to fetch");
    if (path.includes("/status")) return json({ head: 1, entries: portal.status });
    const met = /\/(schedule|schedule-talk|asked)\?/.exec(path);
    if (met) {
      if (portal.noMeetings) throw new TypeError("Failed to fetch");
      return json({ head: 1, entries: portal.meetings[met[1]] ?? {} });
    }
    if (path.includes("/words")) return json({ head: 1, entries: portal.words });
    if (path.includes("/picks")) {
      if (portal.noPicks) throw new TypeError("Failed to fetch");
      if (method === "GET") return json({ head: portal.picksHead, entries: Object.fromEntries(portal.picks) });
      if (portal.viewer) throw readOnly();
      const out = { applied: [] as unknown[], rejected: [] as unknown[] };
      for (const [i, op] of (body.ops as { op: string; id: string; value?: unknown; ifSeq?: number }[]).entries()) {
        if (op.ifSeq !== undefined && op.ifSeq !== (portal.picks.get(op.id)?.seq ?? 0)) { out.rejected.push({ i, code: "conflict" }); continue; }
        if (op.op === "del") { portal.picks.delete(op.id); portal.picksHead++; } else portal.picks.set(op.id, { value: json(op.value), seq: ++portal.picksHead, by: "u_me", at: Date.now() });
        out.applied.push({ i, seq: portal.picksHead });
      }
      return out;
    }
    if (!path.includes("/items")) return {};
    if (method === "GET") return json({ head: portal.head, entries: Object.fromEntries([...portal.room].map(([id, e]) => [id, { ...e, by: "u_priya", at: 1 }])) });
    if (portal.noIndex) throw new TypeError("Failed to fetch");
    portal.conflict?.(); portal.conflict = null;
    const op = body.ops[0], now = portal.room.get(op.id);
    if ((now?.seq ?? 0) !== op.ifSeq) return json({ applied: [], rejected: [{ i: 0, code: "conflict", current: { ...now, id: op.id } }] });
    portal.room.set(op.id, { value: json(op.value), seq: ++portal.head });
    return { applied: [{ i: 0, seq: portal.head }], rejected: [] };
  };
  return { ...m, req, api: { ...m.api, portal: call } };
});

/** What the Portal does with a message: a seq, the mentions in it, and whoever may see the place is brought in. */
function say(c: Conv, from: string, body: string, o: { clientId?: string; subject?: string } = {}) {
  const same = o.clientId && c.messages.find((x) => x.clientId === o.clientId);
  if (same) return same;
  const mentions = [...body.matchAll(/@\{(user:[^}]+)\}/g)].map((x) => x[1]);
  const msg = { id: `m${c.id}${c.messages.length + 1}`, conversation: c.id, seq: c.messages.length + 1, from, body, mentions, hops: 0, at: Date.now(), ...(o.clientId ? { clientId: o.clientId } : {}), ...(o.subject ? { subject: o.subject } : {}) };
  c.messages.push(msg);
  for (const a of [from, ...mentions]) if (!c.members.includes(a) && a !== `user:${portal.outsider}`) c.members.push(a);
  return msg;
}
const emit = (type: string, more: object) => { for (const t of [...eventTaps]) t({ type, at: 1, account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "ws" }, ...more } as never); };
const spoke = (c: Conv, m: object) => emit("portal.message.created", { target: { kind: "conversation", id: c.id }, data: { conversation: c.id, seq: (m as { seq: number }).seq, kind: "channel", message: m } });
/** A teammate's Mini writes the index, and the change comes to this one. */
function note(key: string, over: Record<string, unknown> = {}, title = "Launch plan") {
  const id = discussionEntryId(CANVAS, key);
  const value = { v: 1, app: CANVAS, view: "main", key, title, conversation: "cnv_1", count: 1, lastSeq: 1, lastAt: Date.now(), lastBy: "u_priya", lastByName: "Priya", ...over };
  portal.room.set(id, { value, seq: ++portal.head });
  return { head: portal.head, ops: [{ op: "set", id, value, seq: portal.head, by: "u_priya", at: 1 }] };
}
/** A discussion teammates already have, in the index too. */
function talk(key: string, bodies: string[], title?: string): Conv {
  const c: Conv = { id: `cnv_${portal.convs.length + 1}`, title: discussionTitle(CANVAS, key), scope: { kind: "workspace", id: "ws" }, members: ["user:u_priya"], messages: [] };
  portal.convs.push(c);
  for (const b of bodies) say(c, "user:u_priya", b);
  note(key, { conversation: c.id, count: bodies.length, lastSeq: bodies.length }, title);
  return c;
}

let root: HTMLElement;
const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 12; i++) await Promise.resolve(); });
const show = async (role = "member") => {
  contexts.value = { active: team, local: [], accounts: [{ id: "acc", user: { id: "u_me", name: "Sara" }, orgs: [{ id: "org", name: "Org", role, workspaces: [{ id: "acc/ws", name: "Design", role, projects: [] }] }] }] } as never;
  sharedSaid("p", { appId: CANVAS, viewId: "main", key: "launch", title: "Launch plan", bound: team as never });
  await act(async () => { wireDiscussions(); render(h("div", {}, h(DiscussionButton, { itemId: "p" }), h(ItemDiscussion, {})), root); });
  await flush();
};
const view = () => must(sharedViews.value.get("p"));
const open = async (o = {}) => { await act(async () => { openDiscussion(view(), o); }); await flush(); await flush(); };
const sheet = () => must(document.querySelector<HTMLElement>(".idisc"));
const button = (words: string, at: ParentNode = document) => [...at.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === words || b.getAttribute("aria-label") === words);
const box = () => must(sheet().querySelector<HTMLTextAreaElement>('textarea[aria-label="Comment"]'));
const type = async (el: HTMLInputElement | HTMLTextAreaElement, text: string) => { await act(async () => { el.focus(); el.value = text; el.setSelectionRange(text.length, text.length); el.dispatchEvent(new InputEvent("input", { bubbles: true })); }); };
const press = async (el: Element, key: string, o = {}) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...o })); }); await flush(); await flush(); };
const click = async (el: HTMLElement | undefined) => { if (!el) throw new Error("not there"); await act(async () => { el.click(); }); await flush(); await flush(); };
/** One of the two ways to ask, from the menu beside Send. */
const fromAsk = async (words: string) => {
  await click(button("Ask…", sheet()));
  await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent?.startsWith(words)));
};
const askWithAnswers = () => fromAsk("Ask with answers…");
const said = () => [...sheet().querySelectorAll(".idisc-text")].map((x) => x.textContent);
const entry = (key = "launch") => portal.room.get(discussionEntryId(CANVAS, key))?.value as Partial<Record<"with" | "resolved" | "title" | "count" | "conversation" | "view", unknown>> | undefined;
const count = () => document.querySelector<HTMLButtonElement>(".ph-talk");

beforeEach(() => {
  Object.assign(portal, { meetings: {}, noMeetings: false, convs: [], room: new Map(), head: 0, log: [], offline: false, viewer: false, conflict: null, status: {}, words: {}, picks: new Map(), picksHead: 0, noPicks: false, noIndex: false, noAnswer: false, onTask: [], tasks: [], noTasks: "", people: [{ id: "u_me", name: "Sara" }, { id: "u_priya", name: "Priya" }, { id: "../x", name: "Bad" }, null] });
  localStorage.clear();
  root = document.createElement("div"); document.body.appendChild(root);
  layout.value = { mode: 1, items: [{ id: "p", appId: CANVAS, viewId: "main", slot: "pane" }] } as never;
  apps.value = [{ id: CANVAS, enabled: true, scope: { kind: "local" }, manifest: { id: CANVAS, name: "Canvas", entry: { ui: "ui/index.html" }, capabilities: [], views: [{ id: "main", title: "Canvas", slots: ["pane"] }] } }] as never;
  toasts.value = [];
});
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove(); sharedForgot("p"); sharedInfos.value = new Map(); sharedAsked.value = null; inboxItems.value = []; mutes.value = [];
  await act(async () => { resetDiscussionsForTests(); resetThreadForTests(); resetStatusForTests(); resetWordsForTests(); resetQuestionsForTests(); resetDecidedForTests(); resetAskedForTests(); resetWaitingForTests(); waitingComments.value = []; contexts.value = null; });
  // A test's index belongs to its Portal.
  await flush();
});

describe("looking", () => {
  it("offers a discussion, makes nothing, and says how to begin", async () => {
    await show();
    expect(sharedInfoOf(view())).toEqual({ available: true, comments: 0, unread: 0, resolved: false });
    expect(count()).toBeNull();
    await open();
    expect(sheet().getAttribute("role")).toBe("dialog");
    expect(must(document.getElementById(must(sheet().getAttribute("aria-labelledby")))).textContent).toBe("Launch plan");
    expect(sheet().textContent).toContain("No comments yet");
    expect(document.activeElement).toBe(box());
    expect(portal.convs).toHaveLength(0);
    expect(portal.room.size).toBe(0);
    expect(portal.log.filter((l) => l.startsWith("POST"))).toEqual([]);
  });

  it("finds what was said when its settled line has left the index, puts nothing back by looking, and does with a comment", async () => {
    const c = talk("launch", ["First", "Second"]), id = discussionEntryId(CANVAS, "launch");
    portal.room.delete(id); portal.room.set(OFF_ID, { value: { v: 1, items: [[id, 2]] }, seq: ++portal.head });
    await show(); await open();
    expect(said()).toEqual(["First", "Second"]);
    expect(portal.room.has(id)).toBe(false);
    await type(box(), "Again"); await press(box(), "Enter");
    expect(c.messages.map((m) => m.body)).toEqual(["First", "Second", "Again"]);
    expect(portal.room.get(id)?.value).toMatchObject({ title: "Launch plan", conversation: c.id, lastSeq: 3 });
  });

  it("puts the line back by looking when something was said after it left", async () => {
    talk("launch", ["First", "Second", "Third"]); const id = discussionEntryId(CANVAS, "launch");
    portal.room.delete(id); portal.room.set(OFF_ID, { value: { v: 1, items: [[id, 2]] }, seq: ++portal.head });
    await show(); await open();
    expect(portal.room.get(id)?.value).toMatchObject({ lastSeq: 3 });
  });

  it("shows what was said, by whom, marks it read, and clears the unread count", async () => {
    talk("launch", ["First thought", "Look at https://a.example/x and <b>this</b>, @{user:u_me}"]);
    await show();
    expect(must(count()).getAttribute("aria-label")).toBe("Discussion, 2 comments, 2 unread");
    expect(must(count()).hasAttribute("data-unread")).toBe(true);
    await click(must(count()));
    expect(must(count()).getAttribute("aria-expanded")).toBe("true");
    expect(said()).toEqual(["First thought", "Look at https://a.example/x and <b>this</b>, @Sara"]);
    expect(sheet().querySelector(".idisc-text b")).toBeNull();
    expect(must(sheet().querySelector(".idisc-text a")).getAttribute("href")).toBe("https://a.example/x");
    expect(must(sheet().querySelector(".idisc-at")).hasAttribute("data-me")).toBe(true);
    // One person's two comments in a row carry the name once.
    expect(sheet().querySelectorAll(".idisc-meta")).toHaveLength(1);
    expect(must(count()).getAttribute("aria-label")).toBe("Discussion, 2 comments");
    expect(portal.log).toContain("POST orgs/org/conversations/cnv_1/read");
    await click(must(count()));
    expect(document.querySelector(".idisc")).toBeNull();
  });

  it("marks the team's own words in a comment, once each, and a press opens the list at that word", async () => {
    portal.words = { "word:a": { value: wordValue({ word: "NPI", means: "New product introduction" }, "Priya"), seq: 1, by: "u_priya", at: 1 }, "word:b": { value: wordValue({ word: "QBR", asked: { id: "u_dev", name: "Dev" } }, "Dev"), seq: 1, by: "u_dev", at: 1 } };
    talk("launch", ["NPI for @{user:u_dev}: https://example.com/NPI then NPI and QBR", "The NPI again"]);
    await show(); await act(async () => { await lookWords(true); });
    await open();
    const marks = () => [...sheet().querySelectorAll<HTMLElement>(".mini-word")];
    expect(marks().map((m) => m.textContent)).toEqual(["NPI", "NPI"]);
    expect(said()).toEqual(["NPI for @Dev: https://example.com/NPI then NPI and QBR", "The NPI again"]);
    await click(marks()[1]);
    expect(wordsSheet.value?.find).toBe("NPI");
    // Whoever knows them all can do without, on this computer.
    await act(async () => { setMarksWords(false); });
    expect([marks().length, said()[1]]).toEqual([0, "The NPI again"]);
  });

  it("closes on Escape and gives the keyboard back", async () => {
    talk("launch", ["Hi"]);
    await show();
    must(count()).focus();
    await click(must(count()));
    expect(document.activeElement).toBe(box());
    await press(box(), "Escape");
    expect(discussionSheet.value).toBeNull();
    await flush(30);
    expect(document.activeElement).toBe(count());
  });

  it("reaches back past the newest page and keeps the order", async () => {
    talk("launch", Array.from({ length: 70 }, (_, i) => `c${i + 1}`));
    await show(); await open();
    expect(said()).toHaveLength(50);
    const log = must(sheet().querySelector<HTMLElement>('[role="log"]')), older = must(button("Show older comments"));
    older.focus();
    let live: string | null = "";
    const watch = new MutationObserver(() => { live = log.getAttribute("aria-live"); });
    watch.observe(must(log.querySelector("ol")), { childList: true });
    await click(older);
    watch.disconnect();
    expect(said()).toHaveLength(70);
    // Twenty old comments are not read out as if they were news: only how many came.
    expect([live, politeText.value]).toEqual(["off", "20 older comments above. That is all of them."]);
    expect(document.activeElement).toBe(log);
    await flush(320);
    expect(log.hasAttribute("aria-live")).toBe(false);
    expect(said()[0]).toBe("c1");
    expect(button("Show older comments")).toBeUndefined();
  });

  it("asks the Portal by the item's title, never by the conversation a teammate's entry names", async () => {
    talk("launch", ["Real"]);
    note("launch", { conversation: "cnv_private" });
    await show(); await open();
    expect(said()).toEqual(["Real"]);
    expect(portal.log.some((l) => l.includes("cnv_private"))).toBe(false);
  });
});

describe("writing", () => {
  it("makes the channel with the first comment, sends on Enter, and notes it for the team", async () => {
    await show(); await open();
    await type(box(), "Hello team");
    await press(box(), "Enter", { shiftKey: true });
    expect(portal.convs).toHaveLength(0);
    await press(box(), "Enter");
    expect(portal.convs[0]).toMatchObject({ title: `comments:${CANVAS}:launch`, scope: { kind: "workspace", id: "ws" } });
    expect(said()).toEqual(["Hello team"]);
    expect(box().value).toBe("");
    expect(entry()).toMatchObject({ v: 1, app: CANVAS, key: "launch", title: "Launch plan", conversation: "cnv_1", count: 1, lastSeq: 1, lastBy: "u_me", lastByName: "Sara" });
    expect(must(count()).getAttribute("aria-label")).toBe("Discussion, 1 comment");
  });

  it("does not send the Enter that ends a composition", async () => {
    await show(); await open();
    await type(box(), "にほん");
    await press(box(), "Enter", { isComposing: true });
    expect(portal.convs).toHaveLength(0);
  });

  it("suggests people for @, picks with the keyboard, and sends the address", async () => {
    await show(); await open();
    await type(box(), "Over to @pr");
    await flush(200);
    const list = must(sheet().querySelector('[role="listbox"]'));
    expect(box().getAttribute("aria-expanded")).toBe("true");
    expect(box().getAttribute("aria-controls")).toBe(list.id);
    const opt = must(list.querySelector('[role="option"]'));
    expect(opt.getAttribute("aria-selected")).toBe("true");
    expect(box().getAttribute("aria-activedescendant")).toBe(opt.id);
    // Escape puts the list away and leaves the sheet open.
    await press(box(), "Escape");
    expect(sheet().querySelector('[role="listbox"]')).toBeNull();
    expect(discussionSheet.value).not.toBeNull();
    await type(box(), "Over to @pri");
    await flush(200);
    await press(box(), "Tab");
    expect(box().value).toBe("Over to @Priya ");
    await press(box(), "Enter");
    expect(portal.convs[0].messages[0].body).toBe("Over to @{user:u_priya}");
    expect(said()).toEqual(["Over to @Priya"]);
  });

  it("lists the team's items for #, and sends the link of the one picked, drawn as the item", async () => {
    note("launch"); note("budget", {}, "Spring budget"); note("done", { resolved: { by: "u_priya", byName: "Priya", at: 1 } }, "Spring cleaning"); note("map", {}, "Spring map");
    await show(); await open();
    await type(box(), "As in #spr"); await flush();
    const list = must(sheet().querySelector('[role="listbox"]')), rows = [...list.querySelectorAll('[role="option"]')];
    expect(list.getAttribute("aria-label")).toBe("Team items to add");
    // Neither a settled discussion nor the item this one is about.
    expect(rows.map((r) => r.querySelector(".idisc-cut")?.textContent).sort()).toEqual(["Spring budget", "Spring map"]);
    expect(box().getAttribute("aria-activedescendant")).toBe(rows[0].id);
    await type(box(), "As in #launch"); expect(sheet().querySelector('[role="listbox"]')).toBeNull();
    await type(box(), "As in #");
    await press(box(), "Escape"); expect(discussionSheet.value).not.toBeNull(); expect(sheet().querySelector('[role="listbox"]')).toBeNull();
    await type(box(), "As in #budg"); await press(box(), "Enter");
    expect(box().value).toBe("As in #Spring budget ");
    // That Enter took the item and sent nothing.
    expect(portal.convs.flatMap((c) => c.messages)).toEqual([]);
    await press(box(), "Enter");
    expect(portal.convs[0].messages[0].body).toBe(`As in mini://open?app=${CANVAS}&item=budget&ws=ws`);
    expect(said()).toEqual(["As in Spring budget · Canvas"]);
    expect(must(sheet().querySelector(".idisc-item")).getAttribute("aria-label")).toBe("Open Spring budget in Canvas");
  });

  it("keeps the item picked when the comment becomes a question, and takes one in a hand-over's note", async () => {
    note("launch"); note("budget", {}, "Spring budget");
    const link = `mini://open?app=${CANVAS}&item=budget&ws=ws`;
    await show(); await open();
    await type(box(), "Is #bud"); await press(box(), "Tab"); await type(box(), `${box().value}fine?`);
    await askWithAnswers();
    const [a, b] = [...sheet().querySelectorAll<HTMLInputElement>(".idisc-answers input")];
    await type(a, "Yes"); await type(b, "No"); await click(button("Ask"));
    expect(String(portal.convs[0].messages[0].body).split("\n")[0]).toBe(`Is ${link} fine?`);
    await open({ hand: true });
    const field = must(sheet().querySelector<HTMLTextAreaElement>('textarea[aria-label="Note"]'));
    await type(field, "@pr"); await flush(200); expect(field.getAttribute("aria-expanded")).toBe("false");
    await type(field, "See #bud"); await press(field, "Enter"); expect(field.value).toBe("See #Spring budget ");
    await flush(200); await click(must([...sheet().querySelectorAll<HTMLInputElement>('.idisc-pick input[type="radio"]')].find((r) => r.closest("label")?.textContent?.includes("Priya"))));
    await click(button("Hand over"));
    expect(portal.convs[0].messages.at(-1)?.body).toContain(`See ${link}`);
  });

  it("opened to mention somebody, puts them in the comment being written, once for each time it was asked", async () => {
    const priya = { id: "u_priya", name: "Priya" };
    await show(); await open({ mention: priya });
    expect([box().value, document.activeElement, box().selectionStart]).toEqual(["@Priya ", box(), 7]);
    await type(box(), "@Priya see page 2,");
    await open({ mention: priya });
    expect(box().value).toBe("@Priya see page 2,");
    await open({ mention: { id: "u_dev", name: "Dev" } });
    expect([box().value, box().selectionStart]).toEqual(["@Priya see page 2, @Dev ", 24]);
    await press(box(), "Enter");
    expect(portal.convs[0].messages[0].body).toBe("@{user:u_priya} see page 2, @{user:u_dev}");
    expect(box().value).toBe("");
    // From the hand-over it comes back to writing.
    await open({ hand: true }); await open({ mention: priya });
    expect(box().value).toBe("@Priya ");
  });

  it("puts its note on top of a teammate's that came first", async () => {
    const c = talk("launch", ["Hi"]);
    await show(); await open();
    portal.conflict = () => { note("launch", { conversation: c.id, count: 1, lastSeq: 1, resolved: { by: "u_priya", byName: "Priya", at: 5 } }); };
    await type(box(), "Mine");
    await press(box(), "Enter");
    expect(entry()).toMatchObject({ lastSeq: 2, count: 2, lastBy: "u_me", resolved: { by: "u_priya" } });
  });
});

describe("a link to an item in a comment", () => {
  const to = (key: string, more = "&ws=ws") => `mini://open?app=${CANVAS}&item=${key}${more}`;
  const chips = () => [...sheet().querySelectorAll<HTMLButtonElement>(".idisc-text .idisc-item")];
  const openItems = () => layout.value.items.map((i) => i.params).filter(Boolean);

  it("reads as the item, by the name this computer has for it, and opens it with its key alone", async () => {
    talk("budget", ["x"], "Budget 2027");
    talk("launch", [`See ${to("budget")}, then ${to("launch")}.`]);
    await show(); await open();
    expect(said()).toEqual(["See Budget 2027 · Canvas, then Launch plan · Canvas."]);
    expect(chips().map((b) => [b.type, b.getAttribute("aria-label")])).toEqual([["button", "Open Budget 2027 in Canvas"], ["button", "Open Launch plan in Canvas"]]);
    await click(chips()[0]);
    expect(openItems()).toEqual([{ sharedItem: "budget" }]);
    expect(toasts.value).toEqual([]);
  });

  it("says only which app when nobody here knows the name, and never shows the key", async () => {
    talk("launch", [to("brd_9f2")]);
    await show(); await open();
    expect(said()).toEqual(["An item in Canvas"]);
    expect(chips()[0].getAttribute("aria-label")).toBe("Open an item in Canvas");
    expect(must(sheet().querySelector(".idisc-text")).outerHTML).not.toContain("brd_9f2");
  });

  it("refuses a workspace the reader is not in when pressed, and gives no name for it", async () => {
    talk("launch", [to("launch", "&ws=ws_other")]);
    await show(); await open();
    expect(said()).toEqual(["An item in Canvas"]);
    await click(chips()[0]); await flush();
    // What opens a link is loaded on the first press, which takes longer than a flush on a busy computer
    await vi.waitFor(() => expect(toasts.value.map((t) => t.text)).toEqual(["That link is for a workspace you are not in."]), 4000);
    expect(openItems()).toEqual([]);
  });

  it.each([
    ["too long", to("k".repeat(121))],
    ["a control character", to("a%00b")],
    ["a param said twice", `${to("a")}&ws=ws2`],
    ["a param of the app's own", to("a", "&go=s1:2")],
    ["a page of Mini", "mini://open?app=core&item=a"],
    ["markup round it", `<a href=x onclick=y>mini://open?app=${CANVAS}</a>`],
  ])("stays the text it was when it is not a right link: %s", async (_what, text) => {
    talk("launch", [text]);
    await show(); await open();
    expect(chips()).toEqual([]);
    expect(said()).toEqual([text]);
    expect(must(sheet().querySelector(".idisc-text")).querySelector("a, b, img")).toBeNull();
  });

  it("goes in the box as plain text", async () => {
    await show(); await open();
    await type(box(), to("launch"));
    expect(box().value).toBe(to("launch"));
    await press(box(), "Enter");
    expect(portal.convs[0].messages[0].body).toBe(to("launch"));
    expect(said()).toEqual(["Launch plan · Canvas"]);
  });
});

describe("live", () => {
  it("settles what you just sent, and leaves a teammate's comment and the first ones it reads where they are", async () => {
    const played: Element[] = [], proto = HTMLElement.prototype as unknown as { animate?: unknown };
    proto.animate = function (this: HTMLElement) { played.push(this); return { cancel() {}, finish() {} }; };
    try {
      const comments = () => played.filter((el) => el.matches(".idisc-msg")).map((el) => el.querySelector(".idisc-text")?.textContent);
      const c = talk("launch", ["Hi"]);
      await show(); await open();
      const m = say(c, "user:u_dev", "From Dev");
      await act(async () => { spoke(c, m); }); await flush(); await flush();
      expect(comments()).toEqual([]);
      await type(box(), "Thanks");
      await press(box(), "Enter");
      expect(comments()).toEqual(["Thanks"]);
    } finally { delete proto.animate; }
  });

  it("shows a teammate's comment as it comes, once, and names the writer", async () => {
    const c = talk("launch", ["Hi"]);
    await show(); await open();
    const m = say(c, "user:u_dev", "From Dev");
    await act(async () => { spoke(c, m); spoke(c, m); }); await flush(); await flush();
    expect(said()).toEqual(["Hi", "From Dev"]);
    expect(sheet().textContent).toContain("Dev");
    expect(sheet().textContent).not.toContain("u_dev");
  });

  it("reads what it missed when a comment comes after a gap, or without its words", async () => {
    const c = talk("launch", ["Hi"]);
    await show(); await open();
    say(c, "user:u_priya", "two");
    const three = say(c, "user:u_priya", "three");
    await act(async () => { spoke(c, three); }); await flush(); await flush();
    expect(said()).toEqual(["Hi", "two", "three"]);
    const four = say(c, "user:u_priya", "four");
    await act(async () => { emit("portal.message.created", { data: { conversation: c.id, seq: four.seq, kind: "channel" } }); }); await flush(); await flush();
    expect(said().at(-1)).toBe("four");
  });

  it("counts a comment on an item nobody has open here, and shows the first one in an empty sheet", async () => {
    await show(); await open();
    const c = talk("launch", ["First!"]);
    await act(async () => { emit("portal.collab.ops", { target: { kind: "collab", id: "core/items" }, data: note("launch", { conversation: c.id }) }); }); await flush(); await flush(); await flush();
    expect(said()).toEqual(["First!"]);
    await act(async () => { discussionSheet.value = null; });
    await act(async () => { emit("portal.collab.ops", { target: { kind: "collab", id: "core/items" }, data: note("launch", { conversation: c.id, count: 3, lastSeq: 3 }) }); });
    expect(must(count()).getAttribute("aria-label")).toBe("Discussion, 3 comments, 2 unread");
  });

  it("reads the index again after a gap, and does not take another place's changes", async () => {
    await show();
    const c = talk("launch", ["a"]);
    note("other", {}, "Other");
    // The change for "launch" was missed: the next one starts too far on.
    await act(async () => { emit("portal.collab.ops", { target: { kind: "collab", id: "core/items" }, data: note("other", { conversation: c.id }, "Other") }); }); await flush();
    expect(count()).not.toBeNull();
    const before = must(count()).getAttribute("aria-label");
    await act(async () => { emit("portal.collab.ops", { scope: { kind: "workspace", workspaceId: "elsewhere" }, target: { kind: "collab", id: "core/items" }, data: note("launch", { count: 9, lastSeq: 9 }) }); });
    expect(must(count()).getAttribute("aria-label")).toBe(before);
  });
});

describe("resolving and handing over", () => {
  it("resolves for everyone and opens again", async () => {
    talk("launch", ["Hi"]);
    await show(); await open();
    await click(button("Resolve", sheet()));
    expect(entry()).toMatchObject({ resolved: { by: "u_me", byName: "Sara" } });
    expect(sheet().textContent).toContain("You resolved this");
    expect(sharedInfoOf(view()).resolved).toBe(true);
    await click(button("Reopen", sheet()));
    expect(must(entry()).resolved).toBeUndefined();
  });

  it("has the teammate its app names chosen already, by the team's own word for them, and sends nothing by itself", async () => {
    const picked = () => [...sheet().querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((r) => r.checked)?.closest("label")?.textContent;
    await show();
    await act(async () => { sharedAsked.value = { view: view(), act: "handOver", to: { id: "u_priya", name: "Priya" } }; }); await flush(); await flush(200);
    expect(picked()).toBe("Priya");
    expect(document.activeElement).toBe(sheet().querySelector('textarea[aria-label="Note"]'));
    expect(portal.convs).toHaveLength(0);
    const gave = vi.fn(); handTaps.add(gave);
    await click(button("Hand over", sheet()));
    expect(entry()).toMatchObject({ with: { to: "u_priya", toName: "Priya" } });
    handTaps.delete(gave);
    expect(gave.mock.calls.map(([item, to]) => [item.key, to])).toEqual([[view().key, "u_priya"]]);
  });

  it("starts the note with what its app wrote, for the person to change, and sends what stands there", async () => {
    await show();
    await act(async () => { sharedAsked.value = { view: view(), act: "handOver", to: { id: "u_priya", name: "Priya" }, note: "Also yours now: Birch and Cedar." }; }); await flush(); await flush(200);
    const note = must(sheet().querySelector<HTMLTextAreaElement>('textarea[aria-label="Note"]'));
    expect(note.value).toBe("Also yours now: Birch and Cedar.");
    expect(portal.convs).toHaveLength(0);
    await click(button("Hand over", sheet()));
    expect(sheet().textContent).toContain("Also yours now: Birch and Cedar.");
  });

  it("chooses nobody for an id the team does not have under that name", async () => {
    await show();
    for (const to of [{ id: "u_other", name: "Priya" }, { id: "u_priya", name: "The boss" }]) {
      await act(async () => { sharedAsked.value = { view: view(), act: "handOver", to }; }); await flush(); await flush(200);
      expect([...sheet().querySelectorAll<HTMLInputElement>('input[type="radio"]')].map((r) => r.checked)).toContain(false);
      expect([...sheet().querySelectorAll<HTMLInputElement>('input[type="radio"]')].some((r) => r.checked)).toBe(false);
      expect(sheet().textContent).not.toContain("The boss");
      expect(must(button("Hand over", sheet())).disabled).toBe(true);
    }
  });

  it("keeps whom and what is being written while a teammate writes the first comment", async () => {
    await show(); await open({ hand: true });
    expect(sheet().textContent).toContain("No discussion yet");
    await flush(200);
    await click([...sheet().querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((r) => r.closest("label")?.textContent === "Priya"));
    const words = must(sheet().querySelector<HTMLTextAreaElement>('textarea[aria-label="Note"]'));
    await type(words, "the last slide");
    const c = talk("launch", ["First!"]);
    await act(async () => { emit("portal.collab.ops", { target: { kind: "collab", id: "core/items" }, data: note("launch", { conversation: c.id }) }); }); await flush(); await flush(); await flush();
    expect(said()).toEqual(["First!"]);
    expect(sheet().querySelector('textarea[aria-label="Note"]')).toBe(words);
    await click(button("Hand over", sheet()));
    expect(c.messages.map((m) => m.body)).toEqual(["First!", "@{user:u_priya} over to you: the last slide"]);
  });

  it("sends nothing until Hand over is pressed, then tells the person and shows who has it", async () => {
    await show(); await open({ hand: true });
    await flush(200);
    expect(document.activeElement).toBe(sheet().querySelector('input[type="search"]'));
    expect(must(button("Hand over", sheet())).disabled).toBe(true);
    await click([...sheet().querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((r) => r.closest("label")?.textContent === "Priya"));
    await type(must(sheet().querySelector<HTMLTextAreaElement>('textarea[aria-label="Note"]')), "the last slide");
    expect(portal.convs).toHaveLength(0);
    await click(button("Hand over", sheet()));
    expect(portal.convs[0].messages[0]).toMatchObject({ body: "@{user:u_priya} over to you: the last slide", subject: "handover" });
    expect(entry()).toMatchObject({ with: { to: "u_priya", toName: "Priya", by: "u_me", byName: "Sara" } });
    expect(sheet().textContent).toContain("With Priya, from you");
    expect(box()).not.toBeNull();
    expect(toasts.value).toHaveLength(0);
    const gave = vi.fn(); handTaps.add(gave);
    await click(button("Take back from Priya", sheet()));
    expect(must(entry()).with).toBeUndefined();
    handTaps.delete(gave);
    // The app is told, so that its own record says so too.
    expect(gave.mock.calls.map(([item, to]) => [item.key, to])).toEqual([[view().key, null]]);
  });

  it("Escape puts the form away as Cancel does, and leaves the sheet", async () => {
    await show(); await open({ hand: true }); await flush(200);
    const words = must(sheet().querySelector<HTMLTextAreaElement>('textarea[aria-label="Note"]'));
    await type(words, "the last slide");
    await press(words, "Escape"); await flush(30);
    expect(discussionSheet.value).not.toBeNull();
    expect(sheet().querySelector("h3")).toBeNull();
    expect(box()).not.toBeNull();
    expect(document.activeElement).toBe(button("Hand to a teammate…", sheet()));
    await press(must(document.activeElement), "Escape");
    expect(discussionSheet.value).toBeNull();
  });

  it("says under the choice what the person says of themselves, and stops nobody", async () => {
    portal.status = { "status:u_priya": { value: { v: 1, text: "Back on Monday", at: 1 }, seq: 1, by: "u_priya", at: 1 }, "status:u_dev": { value: { v: 1, text: "Gone", at: 1 }, seq: 1, by: "u_priya", at: 1 } };
    const hint = () => must(sheet().querySelector(".idisc-says")).textContent;
    await show(); await act(async () => { wireStatus(); }); await open({ hand: true });
    await flush(200);
    const pick = (name: string) => click([...sheet().querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((r) => r.closest("label")?.textContent === name));
    expect(hint()).toBe("");
    await pick("Priya");
    expect(hint()).toBe("Priya says: Back on Monday");
    // Dev's was written by somebody else.
    await pick("Dev");
    expect(hint()).toBe("");
    await pick("Priya");
    await click(button("Hand over", sheet()));
    expect(entry()).toMatchObject({ with: { to: "u_priya" } });
    // The same beside a mention, while the name is in the words.
    await type(box(), "Over to @pri"); await flush(200); await press(box(), "Tab");
    expect(hint()).toBe("Priya says: Back on Monday");
    await type(box(), "Over to nobody");
    expect(hint()).toBe("");
  });

  it("lets the one who has it say Done, and posts nothing for it", async () => {
    const c = talk("launch", ["Hi"]);
    note("launch", { conversation: c.id, with: { to: "u_me", toName: "Sara", by: "u_priya", byName: "Priya", at: 1 } });
    await show(); await open();
    expect(sheet().textContent).toContain("With you, from Priya");
    await click(button("Done, it is no longer with you", sheet()));
    expect(must(entry()).with).toBeUndefined();
    expect(c.messages).toHaveLength(1);
  });

  it("says so when the person cannot open the place", async () => {
    await show(); await open({ hand: true });
    await flush(200);
    await click([...sheet().querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((r) => r.closest("label")?.textContent === "Omar"));
    await click(button("Hand over", sheet()));
    expect(toasts.value[0].text).toBe("Omar cannot open this workspace, so they were not told.");
    expect(entry()).toMatchObject({ title: "Launch plan", count: 1 });
    expect(entry()?.with).toBeUndefined();
  });

  it("says who a mention did not reach", async () => {
    await show(); await open();
    await type(box(), "Hi @Om"); await flush(200);
    await press(box(), "Enter");
    await press(box(), "Enter");
    expect(portal.convs[0].messages[0].body).toBe("Hi @{user:u_out}");
    expect(toasts.value.map((t) => t.text)).toEqual(["Omar cannot open this workspace, so they were not told."]);
  });

  it("keeps the choice and the note when it fails, and a retry tells them once", async () => {
    await show(); await open({ hand: true });
    await flush(200);
    await click([...sheet().querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((r) => r.closest("label")?.textContent === "Priya"));
    portal.offline = true;
    await click(button("Hand over", sheet()));
    expect(must(sheet().querySelector('[role="alert"]')).textContent).toMatch(/^Not handed over\./);
    portal.offline = false;
    await click(button("Hand over", sheet()));
    expect(portal.convs[0].messages).toHaveLength(1);
  });
});

const messages = () => [...sheet().querySelectorAll<HTMLElement>(".idisc-msg")];
/** Open a comment's menu and press a row in it. */
const choose = async (n: number, words: string) => {
  await click(must(messages()[n].querySelector<HTMLButtonElement>(".idisc-more")));
  await click([...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.querySelector(".t")?.textContent?.startsWith(words)));
  await flush(10);
};
const lines = () => [...sheet().querySelectorAll<HTMLElement>(".idisc-dec")].map((x) => x.textContent?.trim());
const decision = (id: string, seq: number, text: string, at = Date.now(), over = {}) => ({ id, seq, text, by: "u_priya", byName: "Priya", at, ...over });
const today = () => new Date().toLocaleDateString(undefined, { day: "numeric", month: "short" });

describe("what was decided", () => {
  it("names the agent that marked it for somebody, and keeps that through Undo", async () => {
    const c = talk("launch", ["Ship on Friday"]);
    note("launch", { conversation: c.id, decided: [decision("mcnv_11", 1, "Ship on Friday", Date.now(), { via: "Claude" })] });
    await show(); await open();
    expect(lines()).toEqual([`Decided: Ship on Friday Priya via Claude, ${today()}`]);
    await choose(0, "Not decided any more");
    toasts.value.at(-1)?.onAction?.(); await flush(10);
    expect(entry()).toMatchObject({ decided: [{ id: "mcnv_11", by: "u_priya", via: "Claude" }] });
  });
  it("is marked from a comment's menu, stands at the top for everyone, and leads back to the comment", async () => {
    talk("launch", ["When?", "Ship on Friday, @{user:u_me}.\nReally."]);
    await show(); await open();
    expect(sheet().querySelector(".idisc-decs")).toBeNull();
    await choose(1, "Mark as decided");
    expect(entry()).toMatchObject({ count: 2, decided: [{ id: "mcnv_12", seq: 2, text: "Ship on Friday, @Sara. Really.", by: "u_me", byName: "Sara" }] });
    expect(lines()).toEqual([`Decided: Ship on Friday, @Sara. Really. You, ${today()}`]);
    expect(messages()[1].textContent).toContain("Decided");
    await click(must(sheet().querySelector<HTMLButtonElement>("button.idisc-dec")));
    expect(document.activeElement).toBe(messages()[1]);
    expect(messages()[1].hasAttribute("data-lit")).toBe(true);
    await act(async () => { box().focus(); });
    expect(messages()[1].hasAttribute("data-lit")).toBe(false);
    expect(messages()[1].hasAttribute("tabindex")).toBe(false);
  });

  it("is taken off again, with Undo that puts back who marked it and when", async () => {
    const c = talk("launch", ["Ship on Friday"]);
    note("launch", { conversation: c.id, decided: [decision("mcnv_11", 1, "Ship on Friday", 1000)] });
    await show(); await open();
    await choose(0, "Not decided any more");
    expect(must(entry())).not.toHaveProperty("decided");
    expect(lines()).toEqual([]);
    expect(toasts.value.at(-1)).toMatchObject({ text: "No longer marked as decided.", action: "Undo", undo: true });
    await act(async () => { toasts.value.at(-1)?.onAction?.(); }); await flush(); await flush();
    expect(entry()).toMatchObject({ decided: [{ id: "mcnv_11", by: "u_priya", at: 1000 }] });
  });

  it("is replaced by a later comment, says what it was before, and Undo gives it its place back", async () => {
    const c = talk("launch", ["Ship on Friday", "Friday is a holiday. Ship on Monday."]);
    note("launch", { conversation: c.id, decided: [decision("mcnv_11", 1, "Ship on Friday")] });
    await show(); await open();
    await choose(1, "Replace the decision");
    expect(entry()).toMatchObject({ decided: [{ id: "mcnv_12", by: "u_me", was: { id: "mcnv_11", text: "Ship on Friday", by: "u_priya" } }] });
    expect(lines()).toEqual([`Decided: Friday is a holiday. Ship on Monday. You, ${today()}Before: Ship on Friday (Priya, ${today()})`]);
    expect([messages()[0].textContent?.includes("Replaced by a newer decision"), messages()[1].textContent?.includes("Decided")]).toEqual([true, true]);
    expect(toasts.value.at(-1)).toMatchObject({ text: "Decision replaced.", action: "Undo", undo: true });
    await act(async () => { toasts.value.at(-1)?.onAction?.(); }); await flush(10);
    expect((must(entry()) as { decided?: object[] }).decided).toEqual([expect.objectContaining({ id: "mcnv_11", by: "u_priya" })]);
    expect(lines()).toEqual([`Decided: Ship on Friday Priya, ${today()}`]);
  });

  it("asks which one, when there are several, and offers none to replace where nothing is decided", async () => {
    const c = talk("launch", ["Friday", "Blue", "Green"]);
    await show(); await open();
    await click(must(messages()[2].querySelector<HTMLButtonElement>(".idisc-more")));
    expect([...document.querySelectorAll('[role="menuitem"]')].some((x) => x.textContent?.includes("Replace"))).toBe(false);
    await press(must(document.activeElement), "Escape");
    await act(async () => { emit("portal.collab.ops", { target: { kind: "collab", id: "core/items" }, data: note("launch", { conversation: c.id, count: 3, lastSeq: 3, decided: [decision("mcnv_11", 1, "Friday", 1000), decision("mcnv_12", 2, "Blue", 2000)] }) }); }); await flush();
    await choose(2, "Replace a decision…");
    const which = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    expect(which().map((x) => x.querySelector(".t")?.textContent)).toEqual([expect.stringMatching(/^Blue/), expect.stringMatching(/^Friday/)]);
    expect(document.activeElement).toBe(which()[0]);
    await click(which()[1]); await flush(10);
    expect(entry()).toMatchObject({ decided: [{ id: "mcnv_13", was: { id: "mcnv_11" } }, { id: "mcnv_12" }] });
  });

  it("goes on top of a teammate's change that came first, and a full list takes no more", async () => {
    const c = talk("launch", ["1", "2", "3", "4", "5", "6"]);
    await show(); await open();
    portal.conflict = () => { note("launch", { conversation: c.id, count: 6, lastSeq: 6, decided: [decision("mcnv_11", 1, "1", 1000)] }); };
    await choose(1, "Mark as decided");
    expect(entry()).toMatchObject({ decided: [{ id: "mcnv_12" }, { id: "mcnv_11" }] });
    for (const n of [2, 3, 4]) await choose(n, "Mark as decided");
    await choose(5, "Mark as decided");
    expect((must(entry()) as { decided?: unknown[] }).decided).toHaveLength(5);
    expect(toasts.value.at(-1)?.text).toBe("Not changed. This item has 5 decisions already. Replace one, or take one off first.");
    // Two in view, the rest a press away.
    expect(lines()).toHaveLength(2);
    await click(button("Show all 5 decisions", sheet()));
    expect(lines()).toHaveLength(5);
  });

  it("shows the comment's own words, not what a teammate's Mini wrote in the index", async () => {
    const c = talk("launch", ["We ship on Friday"]);
    note("launch", { conversation: c.id, decided: [decision("mcnv_11", 1, "We never ship")] });
    await show(); await open();
    expect(lines()).toEqual([`Decided: We ship on Friday Priya, ${today()}`]);
  });

  it("looks for an older comment, goes back to it when pressed, and drops one that is not there", async () => {
    const c = talk("launch", Array.from({ length: 170 }, (_, i) => `c${i + 1}`));
    note("launch", { conversation: c.id, count: 170, lastSeq: 170, decided: [decision("mcnv_13", 3, "old"), decision("made-up", 4, "Pay Dev double")] });
    await show(); await open(); await flush();
    expect(lines()).toEqual([`Decided: c3 Priya, ${today()}`]);
    expect((must(entry()) as { decided?: { id: string }[] }).decided?.map((d) => d.id)).toEqual(["mcnv_13"]);
    expect(said()).toHaveLength(50);
    await click(must(sheet().querySelector<HTMLButtonElement>("button.idisc-dec"))); await flush(); await flush(); await flush();
    expect(said()[0]).toBe("c1");
    expect((document.activeElement as HTMLElement).dataset.id).toBe("mcnv_13");
  });

  it("is read by a viewer, who cannot change it, and says it is a note where the comment cannot be read", async () => {
    portal.viewer = true;
    const c = talk("launch", ["Ship on Friday"]);
    note("launch", { conversation: c.id, decided: [decision("mcnv_11", 1, "Ship on Friday")] });
    await show("viewer"); await open();
    expect(lines()).toEqual([`Decided: Ship on Friday Priya, ${today()}. This is a note of it; the comment itself cannot be read here.`]);
    expect(sheet().querySelector("button.idisc-dec")).toBeNull();
    const m = say(c, "user:u_priya", "Come in, @{user:u_me}");
    await act(async () => { spoke(c, m); }); await flush(); await flush(); await flush();
    expect(lines()).toEqual([`Decided: Ship on Friday Priya, ${today()}`]);
    expect(sheet().querySelector(".idisc-more")).toBeNull();
  });

  it("names a comment's menu by its first words, not by all of a long one", async () => {
    talk("launch", ["The copy for the first screen is ready to read, and the headline has two versions"]);
    await show(); await open();
    expect(sheet().querySelector(".idisc-more")?.getAttribute("aria-label")).toBe("Options for Priya's comment: The copy for the first screen is ready…");
  });

  it("has one stop for Tab on the comments, and the arrow keys go to the others", async () => {
    talk("launch", ["a", "b", "c"]);
    await show(); await open();
    const all = [...sheet().querySelectorAll<HTMLButtonElement>(".idisc-more")];
    expect(all.map((b) => b.tabIndex)).toEqual([-1, -1, 0]);
    expect(all.map((b) => b.getAttribute("aria-label"))).toEqual(["a", "b", "c"].map((said) => `Options for Priya's comment: ${said}`));
    await act(async () => { all[2].focus(); });
    await press(all[2], "ArrowUp");
    expect(document.activeElement).toBe(all[1]);
    expect(all.map((b) => b.tabIndex)).toEqual([-1, 0, -1]);
  });
});

describe("a question with answers", () => {
  const BODY = "Blue or green?\n1. Blue\n2. Green";
  const asks = (c: Conv, from = "user:u_priya", body = BODY) => say(c, from, body, { subject: "question" }) as { id: string; seq: number; conversation: string };
  const answers = () => [...sheet().querySelectorAll<HTMLElement>(".idisc-ans")];
  const names = () => answers().map((a) => a.getAttribute("aria-label"));
  const field = (label: string) => must(sheet().querySelector<HTMLInputElement>(`[aria-label="${label}"]`));
  /** A teammate's Mini writes in the room. */
  const wrote = async (by: string, id: string, value: unknown) => {
    const e = { value, seq: ++portal.picksHead, by, at: Date.now() };
    portal.picks.set(id, e);
    await act(async () => { emit("portal.collab.ops", { target: { kind: "room", id: "core/picks" }, data: { head: e.seq, ops: [{ op: "set", id, ...e }] } }); }); await flush();
  };
  const strip = () => [...sheet().querySelectorAll<HTMLButtonElement>("button.idisc-dec")].map((x) => x.textContent?.trim());

  it("is asked from the composer: what was typed is the question, a third answer appears, and one message is sent", async () => {
    talk("launch", ["Hi"]);
    await show(); await open();
    await type(box(), "Blue or green?");
    await askWithAnswers();
    expect(document.activeElement).toBe(field("Question"));
    expect(field("Question").value).toBe("Blue or green?");
    expect(sheet().textContent).toContain("Everyone in Design sees who picked what.");
    expect(must(button("Ask", sheet())).disabled).toBe(true);
    await press(field("Question"), "Enter");
    expect(document.activeElement).toBe(field("Answer 1"));
    await type(field("Answer 1"), "Blue"); await type(field("Answer 2"), "blue");
    expect(sheet().textContent).toContain("Two answers are the same.");
    await type(field("Answer 2"), "Green");
    expect(field("Answer 3").value).toBe("");
    await click(button("Ask", sheet()));
    expect(portal.convs[0].messages.at(-1)).toMatchObject({ body: BODY, subject: "question", from: "user:u_me" });
    expect(portal.convs[0].messages).toHaveLength(2);
    expect(entry()).toMatchObject({ count: 2 });
    expect(portal.picks.get(askId("mcnv_12"))?.value).toEqual({ v: 1, conversation: "cnv_1", place: 2 });
    expect(names()).toEqual(["Blue, no one yet", "Green, no one yet"]);
    expect(box().value).toBe("");
    // One's own question does not wait for oneself.
    expect(strip()).toEqual([]);
  });

  it("can close by itself, at a time chosen while asking", async () => {
    talk("launch", ["Hi"]);
    await show(); await open();
    await askWithAnswers();
    await type(field("Question"), "Blue or green?"); await type(field("Answer 1"), "Blue"); await type(field("Answer 2"), "Green");
    const closes = must([...sheet().querySelectorAll<HTMLSelectElement>("select")].find((s) => s.labels?.[0]?.textContent === "Closes"));
    expect([closes.value, closes.selectedOptions[0].textContent]).toEqual(["", "When I close it"]);
    await act(async () => { closes.value = "hour"; closes.dispatchEvent(new Event("change", { bubbles: true })); });
    const from = Date.now();
    await click(button("Ask", sheet()));
    const mine = portal.picks.get(askId("mcnv_12"))?.value as { until: number };
    expect(mine.until).toBeGreaterThanOrEqual(from + 3_600_000);
    expect(sheet().textContent).toMatch(/Closes (today|tonight|tomorrow) at \d/);
  });

  it("shows whoever asked what came of it, until they went there", async () => {
    const c = talk("launch", ["Hi"]), q = asks(c, "user:u_me");
    await show(); await open();
    await wrote("u_me", askId(q.id), { ...askValue(q as never), until: Date.now() + 300 });
    await wrote("u_dev", pickId(q.id, "u_dev"), pickValue(q as never, [1]));
    expect(strip()).toEqual([]);
    await flush(400);
    expect(strip()).toEqual(["Your question closed: Blue or green? Green has the most: 1 of 1 person."]);
    await click(sheet().querySelector<HTMLButtonElement>("button.idisc-dec") ?? undefined); await flush(); await flush();
    expect(strip()).toEqual([]);
    expect(portal.picks.get(askId(q.id))?.value).toMatchObject({ closed: 1, until: expect.any(Number) });
    expect(button("Mark as decided", sheet())).toBeTruthy();
  });

  it("gets another time from whoever asked, and is open again after it closed, without what came too late", async () => {
    const c = talk("launch", ["Hi"]), q = asks(c, "user:u_me");
    await show(); await open();
    const choose = async (from: string, words: string) => { await click(button(from, sheet())); await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent?.startsWith(words))); };
    await choose("Set a time…", "Close in an hour");
    const first = portal.picks.get(askId(q.id))?.value as { until: number };
    expect(first.until).toBeGreaterThan(Date.now() + 3_500_000);
    expect(sheet().textContent).toMatch(/Closes \w+ at/);
    await choose("Change the time…", "Close it myself");
    expect(portal.picks.get(askId(q.id))?.value).not.toHaveProperty("until");
    await wrote("u_priya", pickId(q.id, "u_priya"), pickValue(q, [1]));
    await wrote("u_me", askId(q.id), askValue(q as never, { people: 1 }));
    await wrote("u_dev", pickId(q.id, "u_dev"), pickValue(q, [0]));
    expect(sheet().textContent).toContain("This question is closed. Green has the most: 1 of 1 person.");
    await choose("Open again…", "Close in an hour");
    expect(names()).toEqual(["Blue, no one yet", "Green, 1: Priya"]);
    expect(portal.picks.has(pickId(q.id, "u_dev"))).toBe(false);
    expect(button("Close the question", sheet())).toBeTruthy();
  });

  it("is closed at its time without anybody pressing anything", async () => {
    const q = asks(talk("launch", ["Hi"]));
    await show(); await open();
    await wrote("u_priya", askId(q.id), { ...askValue(q as never), until: Date.now() + 400 });
    expect(strip()).toHaveLength(1);
    await wrote("u_dev", pickId(q.id, "u_dev"), pickValue(q as never, [1]));
    await flush(500);
    expect(strip()).toEqual([]);
    expect(sheet().textContent).toContain("This question is closed. Green has the most: 1 of 1 person.");
  });

  it("asks a teammate by name: @ in the question lists people, and Enter picks one before it goes on to the answers", async () => {
    talk("launch", ["Hi"]);
    await show(); await open();
    await askWithAnswers();
    await type(field("Question"), "@Pri");
    expect(field("Question").getAttribute("aria-expanded")).toBe("true");
    await press(field("Question"), "Escape");
    // Escape closes the list and not the form.
    expect([field("Question").value, field("Question").getAttribute("aria-expanded")]).toEqual(["@Pri", "false"]);
    await type(field("Question"), "@Priy");
    await press(field("Question"), "Enter");
    expect([field("Question").value, document.activeElement]).toEqual(["@Priya ", field("Question")]);
    await type(field("Question"), "@Priya Blue or green?");
    await press(field("Question"), "Enter");
    expect(document.activeElement).toBe(field("Answer 1"));
    await type(field("Answer 1"), "Blue"); await type(field("Answer 2"), "Green");
    await click(button("Ask", sheet()));
    expect(portal.convs[0].messages.at(-1)).toMatchObject({ body: "@{user:u_priya} Blue or green?\n1. Blue\n2. Green", subject: "question" });
  });

  it("says beside a name in a question who has the item, as it does beside one in a comment", async () => {
    portal.status = { "status:u_priya": { value: { v: 1, text: "Back on Monday", at: 1 }, seq: 1, by: "u_priya", at: 1 } };
    const c = talk("launch", ["Hi"]);
    note("launch", { conversation: c.id, with: { to: "u_dev", toName: "Dev", by: "u_priya", byName: "Priya", at: 1 } });
    await show(); await act(async () => { wireStatus(); }); await open(); await flush(200);
    const hint = () => must(sheet().querySelector(".idisc-says")).textContent;
    await type(box(), "@pri"); await flush(200); await press(box(), "Tab");
    const beside = hint();
    expect(beside).toMatch(/^Priya says: Back on Monday\. Dev has .+\.$/);
    await askWithAnswers();
    await type(field("Question"), "@Priy"); await press(field("Question"), "Enter");
    expect(hint()).toBe(beside);
  });

  it("keeps the words when it was not sent, sends them once, and gives a question without answers back as a comment", async () => {
    talk("launch", ["Hi"]);
    await show(); await open();
    await type(box(), "Blue?");
    await askWithAnswers();
    await press(field("Question"), "Escape");
    expect(box().value).toBe("Blue?");
    await askWithAnswers();
    await type(field("Answer 1"), "Yes"); await type(field("Answer 2"), "No");
    await click(button("Several", sheet()));
    portal.offline = true;
    await click(button("Ask", sheet()));
    expect(sheet().querySelector('[role="alert"], .mini-error-note')?.textContent).toContain("Not asked.");
    portal.offline = false;
    await click(button("Cancel", sheet()));
    expect(box().value).toBe("");
    await askWithAnswers();
    expect(field("Answer 2").value).toBe("No");
    await click(button("Ask", sheet()));
    expect(portal.convs[0].messages.map((m) => m.body)).toEqual(["Hi", "Blue?\n1. Yes\n2. No\nPick one or several."]);
  });

  it("stands first while it waits, is picked with one press, changed, and taken back", async () => {
    const c = talk("launch", ["Hi"]), q = asks(c);
    say(c, "user:u_priya", "And another thing");
    note("launch", { conversation: c.id, count: 3, lastSeq: 3 });
    await show(); await open();
    expect(strip()).toEqual(["Priya asks: Blue or green?"]);
    expect(said()).toEqual(["Hi", "Blue or green?", "And another thing"]);
    expect(sheet().textContent).toContain("Pick one. Everyone in Design sees who picked what.");
    await click(must(sheet().querySelector<HTMLButtonElement>("button.idisc-dec")));
    expect((document.activeElement as HTMLElement).dataset.id).toBe(q.id);
    await click(answers()[0]);
    expect(portal.picks.get(pickId(q.id, "u_me"))?.value).toEqual({ v: 1, conversation: c.id, place: 2, picks: [0] });
    expect(names()).toEqual(["Blue, 1: you", "Green, no one yet"]);
    expect(answers().map((a) => a.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
    expect(strip()).toEqual([]);
    expect(sheet().textContent).not.toContain("sees who picked what");
    await wrote("u_priya", pickId(q.id, "u_priya"), pickValue(q, [1]));
    await click(answers()[1]);
    expect(names()).toEqual(["Blue, no one yet", "Green, 2: you and Priya"]);
    await click(answers()[1]);
    expect(names()).toEqual(["Blue, no one yet", "Green, 1: Priya"]);
    expect(strip()).toEqual(["Priya asks: Blue or green?"]);
    // It counts as the one comment it is.
    expect(entry()).toMatchObject({ count: 3 });
    expect(button("Close the question", sheet())).toBeUndefined();
  });

  it("ends as the last of several quick presses, and says so when a pick did not go through", async () => {
    const c = talk("launch", []), q = asks(c);
    note("launch", { conversation: c.id });
    await show(); await open();
    await act(async () => { answers()[0].click(); }); await act(async () => { answers()[1].click(); }); await flush(); await flush();
    expect(portal.picks.get(pickId(q.id, "u_me"))?.value).toMatchObject({ picks: [1] });
    portal.noPicks = true;
    await click(answers()[0]);
    expect(names()).toEqual(["Blue, no one yet", "Green, 1: you"]);
    expect(sheet().textContent).toContain("Not changed. Mini cannot reach your team right now.");
  });

  it("does not believe an entry that says what somebody else picked, nor a closing by somebody else", async () => {
    const c = talk("launch", []), q = asks(c);
    note("launch", { conversation: c.id });
    await show(); await open();
    await wrote("u_dev", pickId(q.id, "u_priya"), pickValue(q, [0]));
    await wrote("u_dev", askId(q.id), askValue(q, { people: 0 }));
    expect(names()).toEqual(["Blue, no one yet", "Green, no one yet"]);
    await wrote("u_dev", pickId(q.id, "u_dev"), pickValue(q, [0]));
    expect(names()[0]).toMatch(/^Blue, 1: /);
  });

  it("is closed by whoever asked, says the result, and is marked as decided with the answer", async () => {
    const c = talk("launch", ["Hi"]), q = asks(c, "user:u_me");
    note("launch", { conversation: c.id, count: 2, lastSeq: 2 });
    await show(); await open();
    await click(answers()[1]);
    await wrote("u_priya", pickId(q.id, "u_priya"), pickValue(q, [1]));
    await wrote("u_dev", pickId(q.id, "u_leo"), pickValue(q, [0]));
    expect(button("Mark as decided", sheet())).toBeUndefined();
    await act(async () => { button("Close the question", sheet())?.focus(); });
    await click(button("Close the question", sheet()));
    expect(portal.picks.get(askId(q.id))?.value).toMatchObject({ closed: 2 });
    expect(portal.picks.has(pickId(q.id, "u_leo"))).toBe(false);
    expect(sheet().textContent).toContain("This question is closed. Green has the most: 2 of 2 people.");
    expect(answers().map((a) => a.tagName)).toEqual(["DIV", "DIV"]);
    expect(answers()[1].textContent).toBe("Green2You and Priya");
    expect(document.activeElement).toBe(button("Mark as decided", sheet()));
    await click(button("Mark as decided", sheet()));
    expect(entry()).toMatchObject({ decided: [{ id: q.id, text: "Blue or green? Green" }] });
    expect(strip()).toEqual([`Decided: Blue or green? Green You, ${today()}`]);
    expect(button("Mark as decided", sheet())).toBeUndefined();
    await act(async () => { toasts.value.find((x) => x.text === "The question is closed.")?.onAction?.(); }); await flush(); await flush();
    expect(names()).toEqual(["Blue, no one yet", "Green, 2: you and Priya"]);
  });

  it("is found when many comments came after it, and what is left of one that is gone is taken out", async () => {
    const c = talk("launch", ["Hi"]), q = asks(c);
    for (let i = 0; i < 80; i++) say(c, "user:u_priya", `c${i}`);
    note("launch", { conversation: c.id, count: 82, lastSeq: 82 });
    const put = (id: string, value: unknown) => portal.picks.set(id, { value, seq: ++portal.picksHead, by: "u_priya", at: Date.now() });
    put(askId(q.id), askValue(q as never));
    put(askId("gone"), askValue({ ...q, id: "gone", seq: 5 } as never));
    put(pickId("gone", "u_priya"), pickValue({ ...q, id: "gone", seq: 5 } as never, [0]));
    await show(); await open(); await flush(); await flush();
    expect(strip()).toEqual(["Priya asks: Blue or green?"]);
    expect([...portal.picks.keys()]).toEqual([askId(q.id)]);
    await click(must(sheet().querySelector<HTMLButtonElement>("button.idisc-dec"))); await flush(); await flush();
    expect((document.activeElement as HTMLElement).dataset.id).toBe(q.id);
  });

  it("is read by a viewer, with the names in view and nothing to press", async () => {
    portal.viewer = true;
    const c = talk("launch", ["@{user:u_me}"]), q = asks(c);
    note("launch", { conversation: c.id, count: 2, lastSeq: 2 });
    portal.picks.set(pickId(q.id, "u_priya"), { value: pickValue(q as never, [0]), seq: ++portal.picksHead, by: "u_priya", at: Date.now() });
    await show("viewer"); await open();
    expect(answers().map((a) => a.textContent)).toEqual(["Blue1Priya", "Green0"]);
    expect(sheet().querySelector("button.idisc-ans")).toBeNull();
    expect(strip()).toEqual([]);
    expect(button("Ask…", sheet())).toBeUndefined();
  });

  it("shows the question and says so when the picks cannot be read, and reads them on Try again", async () => {
    const c = talk("launch", []); asks(c);
    note("launch", { conversation: c.id });
    portal.noPicks = true;
    await show(); await open();
    expect(answers().map((a) => a.textContent)).toEqual(["Blue", "Green"]);
    expect(sheet().textContent).toContain("Mini cannot show what people picked right now.");
    portal.noPicks = false;
    await click(button("Try again", sheet()));
    expect(names()).toEqual(["Blue, no one yet", "Green, no one yet"]);
  });

  it("is plain text when it was not sent as a question", async () => {
    talk("launch", [BODY]);
    await show(); await open();
    expect(said()).toEqual([BODY]);
    expect(answers()).toEqual([]);
  });
});

describe("somebody who may only look", () => {
  const members = [{ userId: "u_me", name: "Sara", role: "member" }, { userId: "u_priya", name: "Priya", role: "member" }, { userId: "u_dev", name: "Dev", role: "viewer" }, { userId: "u_out", name: "Omar", role: "member" }];
  const row = (kind: "check" | "radio", name: string) => must([...sheet().querySelectorAll<HTMLElement>(`.idisc-pick .mini-${kind}`)].find((x) => x.textContent?.startsWith(name)));
  afterEach(() => { portal.lists = {}; });

  it("cannot be asked for a look, since they could never answer it", async () => {
    portal.lists = { "workspaces/ws/members": members, "orgs/org/members?role=guest": [{ userId: "u_out", name: "Omar", role: "guest" }] };
    talk("launch", ["Hi"]);
    await show(); await open();
    await fromAsk("Ask for a look…"); await flush(200);
    for (const who of ["Dev", "Omar"]) {
      expect(row("check", who).textContent).toBe(`${who}Can only look here, so cannot answer`);
      expect(row("check", who).querySelector("input")?.disabled).toBe(true);
    }
    expect(row("check", "Priya").querySelector("input")?.disabled).toBe(false);
    expect(row("check", "Priya").textContent).toBe("Priya");
  });

  it("can be handed something, and it says that they cannot finish it here", async () => {
    portal.lists = { "workspaces/ws/members": members };
    talk("launch", ["Hi"]);
    await show(); await open();
    await click(button("Hand to a teammate…", sheet())); await flush(200);
    expect(row("radio", "Dev").textContent).toContain("Can only look here");
    expect(row("radio", "Dev").querySelector("input")?.disabled).toBe(false);
  });

  it("is not handed a record of a made app they do not see, also when that app has their name on it", async () => {
    portal.lists = { "workspaces/ws/members": [...members, { userId: "u_gil", name: "Gil", role: "member" }] };
    const by = { id: "u_me", name: "Sara" };
    portal.sharing = { capabilities: { canWrite: true }, made: { can: "manage" }, doc: { entries: Object.fromEntries(Object.entries({ sharing: { on: true, by }, roles: { all: "edit", owner: by }, "role-u_priya": { can: "none", name: "Priya" }, "role-u_out": { can: "view", name: "Omar" } }).map(([k, value], i) => [k, { value, seq: i + 1 }])) } };
    const source = vi.spyOn(api, "appSource").mockResolvedValue({ source: {}, teamKey: "k1" });
    await show();
    await act(async () => { sharedSaid("p", { appId: "local.crm", viewId: "main", key: "deal.1", title: "A deal", bound: team as never, discussion: "handOver" }); }); await flush();
    await open({ hand: true, to: { id: "u_priya", name: "Priya" } }); await flush(200);
    expect(source).toHaveBeenCalledWith("local.crm");
    expect(row("radio", "Priya").textContent).toBe("PriyaCannot see this, so cannot be handed it");
    expect(row("radio", "Priya").querySelector("input")).toMatchObject({ disabled: true, checked: false });
    expect(must(button("Hand over", sheet())).disabled).toBe(true);
    expect(row("radio", "Omar").textContent).toContain("Can only look here");
    expect(row("radio", "Dev").querySelector("input")?.disabled).toBe(false);
    await act(async () => { must(button("Cancel", sheet())).click(); }); await flush(); await open(); await flush(200);
    expect(sheet().textContent).toContain("can read what is said here, also those who do not see this record.");
    await fromAsk("Ask for a look…"); await flush(200);
    expect(row("check", "Priya").textContent).toBe("PriyaCannot see this, so cannot be asked");
    expect(row("check", "Priya").querySelector("input")?.disabled).toBe(true);
    expect(row("check", "Omar").textContent).toBe("Omar");
    source.mockRestore();
  });

  it("is named under a question that asks them, and only then", async () => {
    portal.lists = { "workspaces/ws/members": members };
    talk("launch", ["Hi"]);
    await show(); await open();
    await fromAsk("Ask with answers…"); await flush(200);
    const words = must(sheet().querySelector<HTMLTextAreaElement>('textarea[aria-label="Question"]'));
    await type(words, "@Pri"); await flush(200); await press(words, "Enter"); await flush(200);
    expect(sheet().textContent).not.toContain("can only look here");
    await type(words, `${words.value}and @De`); await flush(200); await press(words, "Enter"); await flush(200);
    expect(sheet().textContent).toContain("Dev can only look here, so they cannot pick an answer.");
  });
});

describe("asking for a look", () => {
  const names = () => [...sheet().querySelectorAll<HTMLElement>(".idisc-pick .mini-check")].map((x) => x.textContent);
  const tick = (name: string) => click(must([...sheet().querySelectorAll<HTMLElement>(".idisc-pick .mini-check")].find((x) => x.textContent === name)).querySelector("input") as HTMLElement);
  /** The line at the top. */
  const top = () => [...sheet().querySelectorAll<HTMLElement>(".idisc-decs .idisc-decl")].map((x) => x.textContent);
  const wrote = async (by: string, id: string, value: unknown) => {
    const e = { value, seq: ++portal.picksHead, by, at: Date.now() };
    portal.picks.set(id, e);
    await act(async () => { emit("portal.collab.ops", { target: { kind: "room", id: "core/picks" }, data: { head: e.seq, ops: [{ op: "set", id, ...e }] } }); }); await flush();
  };
  const LOOK_BODY = "@{user:u_priya} @{user:u_dev} Does this look good? For Friday\n1. Looks good\n2. Needs changes";
  const asks = (c: Conv, from: string, body = LOOK_BODY) => say(c, from, body, { subject: "question" }) as { id: string; seq: number; conversation: string };

  it("offers whoever covers in place of somebody away, for a look, a question and a comment, and never swaps by itself", async () => {
    const until = new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() + 3).getTime(), said = (id: string, cover: object) => ({ [`status:${id}`]: { value: { v: 1, text: "Away", at: 1, until, cover }, seq: 1, by: id, at: 1 } });
    portal.status = { ...said("u_priya", { id: "u_dev", name: "Dev" }) };
    talk("launch", ["Hi"]);
    await show(); await act(async () => { wireStatus(); }); await open();
    const DEV = "Ask Dev, who covers for Priya", asked = () => (portal.convs[0].messages.at(-1) as { body: string }).body;
    await fromAsk("Ask for a look…"); await flush(200);
    await tick("Priya");
    expect(must(sheet().querySelector(".idisc-says")).textContent).toMatch(/^Priya says: Away, until .+\. Dev covers$/);
    expect(must(button(DEV, sheet())).textContent).toBe("Choose Dev instead");
    expect(names()).toContain("Priya");
    await click(button(DEV, sheet()));
    expect(button(DEV, sheet())).toBeUndefined();
    expect(document.activeElement).toBe(sheet().querySelector('input[type="search"]'));
    await click(button("Ask", sheet()));
    expect(asked()).toMatch(/^@\{user:u_dev\} Does this look good\?/);

    await fromAsk("Ask with answers…"); await flush(50);
    const q = () => must(sheet().querySelector<HTMLTextAreaElement>('textarea[aria-label="Question"]'));
    await type(q(), "Red or blue, @pri"); await flush(200); await press(q(), "Tab");
    await click(button(DEV, sheet()));
    expect([q().value.trim(), document.activeElement]).toEqual(["Red or blue, @Dev", q()]);
    await click(button("Cancel", sheet()));

    // The words are a comment again, and there somebody who covers is offered as well, unless both are named.
    await type(box(), "Over to @pri"); await flush(200); await press(box(), "Tab");
    await click(button("Write to Dev, who covers for Priya", sheet()));
    expect(box().value.trim()).toBe("Over to @Dev");
    await type(box(), "@Dev and @pri"); await flush(200); await press(box(), "Tab");
    expect(button("Write to Dev, who covers for Priya", sheet())).toBeUndefined();
    await type(box(), "");
  });

  it("asks the people picked in one message, and says at the top who has looked and who has not", async () => {
    talk("launch", ["Hi"]);
    await show(); await open();
    await fromAsk("Ask for a look…"); await flush(200);
    expect(document.activeElement).toBe(sheet().querySelector('input[type="search"]'));
    expect(must(button("Ask", sheet())).disabled).toBe(true);
    expect(sheet().textContent).toContain("Everyone in Design sees who says it looks good and who has not looked.");
    await tick("Priya"); await tick("Dev");
    // Whoever is picked stays while another name is looked for.
    await type(must(sheet().querySelector<HTMLInputElement>('input[type="search"]')), "oma"); await flush(200);
    expect(names()).toEqual(["Priya", "Dev", "Omar"]);
    await type(must(sheet().querySelector<HTMLTextAreaElement>('textarea[aria-label="Note"]')), " For\nFriday ");
    await click(button("Ask", sheet()));
    const m = must(portal.convs[0].messages.at(-1)) as { id: string; seq: number; conversation: string };
    expect(m).toMatchObject({ body: LOOK_BODY, subject: "question", mentions: ["user:u_priya", "user:u_dev"] });
    expect(portal.convs[0].messages).toHaveLength(2);
    expect(top()).toEqual(["Waiting for Priya and Dev."]);
    await wrote("u_priya", pickId(m.id, "u_priya"), pickValue(m, [0]));
    expect(top()).toEqual(["Looks good to Priya. Waiting for Dev."]);
    // Said once: the line at the top has it, so the question under it does not say it again.
    expect(sheet().querySelector(".idisc-q")?.textContent).not.toContain("Waiting for");
    // Reminding writes the comment and leaves sending it to the person.
    await click(button("Remind Dev…", sheet()));
    expect([box().value, document.activeElement]).toEqual(["@Dev Can you take a look?", box()]);
    expect(portal.convs[0].messages).toHaveLength(2);
    await type(box(), "");
    await wrote("u_dev", pickId(m.id, "u_dev"), pickValue(m, [0]));
    expect(top()).toEqual(["Looks good to Priya and Dev."]);
    expect(button("Ask again…", sheet())).toBeUndefined();
  });

  it("asks again after somebody wants changes, with the same people, and closes the one before", async () => {
    const c = talk("launch", ["Hi"]), q = asks(c, "user:u_me");
    note("launch", { conversation: c.id, count: 2, lastSeq: 2 });
    portal.picks.set(askId(q.id), { value: askValue(q as never), seq: ++portal.picksHead, by: "u_me", at: Date.now() });
    await show(); await open();
    await wrote("u_priya", pickId(q.id, "u_priya"), pickValue(q, [1]));
    expect(top()).toEqual(["Priya asks for changes. Waiting for Dev."]);
    await click(button("Ask again…", sheet())); await flush(200);
    expect(sheet().querySelector("h3")?.textContent).toBe("Ask for another look");
    portal.offline = true;
    await click(button("Ask", sheet()));
    expect(sheet().querySelector('[role="alert"], .mini-error-note')?.textContent).toContain("Not asked.");
    portal.offline = false;
    await click(button("Ask", sheet())); await flush();
    expect(portal.convs[0].messages).toHaveLength(3);
    expect(portal.convs[0].messages.at(-1)).toMatchObject({ body: "@{user:u_priya} @{user:u_dev} Does this look good?\n1. Looks good\n2. Needs changes" });
    expect(portal.picks.get(askId(q.id))?.value).toMatchObject({ closed: 1 });
    expect(top()).toEqual(["Waiting for Priya and Dev."]);
  });

  it("Ask again… has the same people ticked, also when the form was open for a new look", async () => {
    const c = talk("launch", ["Hi"]), q = asks(c, "user:u_me");
    note("launch", { conversation: c.id, count: 2, lastSeq: 2 });
    portal.picks.set(askId(q.id), { value: askValue(q as never), seq: ++portal.picksHead, by: "u_me", at: Date.now() });
    await show(); await open();
    await wrote("u_priya", pickId(q.id, "u_priya"), pickValue(q, [1]));
    await fromAsk("Ask for a look…"); await flush(200);
    await click(button("Ask again…", sheet())); await flush(200);
    expect(sheet().querySelector("h3")?.textContent).toBe("Ask for another look");
    expect([...sheet().querySelectorAll<HTMLInputElement>(".idisc-pick input")].filter((x) => x.checked).map((x) => x.closest(".mini-check")?.textContent)).toEqual(["Priya", "Dev"]);
    expect(document.activeElement).toBe(sheet().querySelector('input[type="search"]'));
  });

  it("waits first for whoever is asked, who answers with one press and is helped to say what to change", async () => {
    const c = talk("launch", []), q = asks(c, "user:u_priya", LOOK_BODY.replace("u_priya", "u_me"));
    note("launch", { conversation: c.id });
    await show(); await open();
    expect(top()).toEqual(["Priya asks: Does this look good? For Friday"]);
    await click(button("Needs changes, no one yet", sheet()));
    expect(portal.picks.get(pickId(q.id, "u_me"))?.value).toMatchObject({ picks: [1] });
    expect(top()).toEqual(["You ask for changes. Waiting for Dev."]);
    // Only whoever asked can ask again or remind.
    expect([button("Ask again…", sheet()), button("Remind Dev…", sheet())]).toEqual([undefined, undefined]);
    await click(button("Say what to change", sheet()));
    expect([box().value, document.activeElement === box()]).toEqual(["@Priya ", true]);
  });

  it("writes what somebody asks for on the task the item is on, with one press, and says nothing about a task otherwise", async () => {
    const invoke = vi.spyOn(api, "invoke").mockImplementation((async () => ({ status: "ok", output: { tasks: [{ id: "t1", title: "Launch page", column: "Review", assignee: "Dev", done: false }], total: 1, done: 0 } })) as never);
    const key = "canvas.copy.launch", c = talk(key, []), q = asks(c, "user:u_me");
    note(key, { conversation: c.id });
    portal.picks.set(askId(q.id), { value: askValue(q as never), seq: ++portal.picksHead, by: "u_me", at: Date.now() });
    apps.value = [...apps.value, { id: "dev.mini.teamboard", name: "Board", enabled: true, manifest: { actions: [{ id: "teamboard.work.tasks.v1", sideEffect: "none" }] } }] as never;
    await show();
    await act(async () => { sharedSaid("p", { appId: CANVAS, viewId: "main", key, title: "Launch plan", bound: team as never }); });
    await open(); await flush(50);
    const tell = () => button("Tell the task “Launch page”", sheet());
    expect([tell(), invoke.mock.calls.length]).toEqual([undefined, 0]);
    await wrote("u_priya", pickId(q.id, "u_priya"), pickValue(q, [1])); await flush(50);
    await act(async () => { must(tell()).focus(); });
    await click(tell()); await flush(50);
    expect(portal.onTask.map((x) => String(x.body).split("\n")[0])).toEqual([expect.stringMatching(/^@\{u_dev\} “.+” needs changes, says Priya\.$/)]);
    expect(tell()).toBeUndefined();
    expect([sheet().querySelector(".idisc-told")?.textContent, document.activeElement]).toEqual(["Written on the task “Launch page”. Dev is told.", sheet().querySelector(".idisc-told")]);
    invoke.mockRestore();
  });

  it("one yes is enough only where more than one is asked, and then nobody else is waited for", async () => {
    talk("launch", ["Hi"]);
    await show(); await open();
    await fromAsk("Ask for a look…"); await flush(200);
    const any = () => [...sheet().querySelectorAll<HTMLElement>(".mini-check")].find((x) => x.textContent?.startsWith("One yes is enough"));
    await tick("Priya"); expect(any()).toBeUndefined();
    await tick("Dev"); await click(must(any()).querySelector("input") as HTMLElement);
    await click(button("Ask", sheet()));
    const m = must(portal.convs[0].messages.at(-1)) as { id: string; seq: number; conversation: string };
    expect(m).toMatchObject({ body: "@{user:u_priya} @{user:u_dev} Does this look good? One yes is enough.\n1. Looks good\n2. Needs changes" });
    expect(top()).toEqual(["Waiting for Priya and Dev. One yes is enough."]);
    await wrote("u_priya", pickId(m.id, "u_priya"), pickValue(m, [1]));
    await wrote("u_dev", pickId(m.id, "u_dev"), pickValue(m, [0]));
    expect(top()[0]).toContain("Looks good to Dev"); expect(top()[0]).not.toContain("Waiting");
  });

  it("opened to answer it goes to what is asked, and opened to ask again it has the same people", async () => {
    const c = talk("launch", ["Hi"]), q = asks(c, "user:u_me");
    note("launch", { conversation: c.id, count: 2, lastSeq: 2 });
    portal.picks.set(askId(q.id), { value: askValue(q as never), seq: ++portal.picksHead, by: "u_me", at: Date.now() });
    await show(); await open();
    const s = must(discussionSheet.value) as Extract<NonNullable<typeof discussionSheet.value>, { mode: "item" }>;
    await act(async () => { discussionSheet.value = { mode: "item", item: s.item, answer: true }; }); await flush(200); await flush();
    expect(sheet().querySelector("h3")).toBeNull();
    expect(document.activeElement?.closest("[data-id], li, article")?.textContent).toContain("Does this look good?");
    await act(async () => { discussionSheet.value = { mode: "item", item: s.item, look: true }; }); await flush(200); await flush();
    expect(sheet().querySelector("h3")?.textContent).toBe("Ask for another look");
    expect([...sheet().querySelectorAll<HTMLInputElement>(".idisc-pick input")].filter((x) => x.checked).map((x) => x.closest(".mini-check")?.textContent)).toEqual(["Priya", "Dev"]);
  });

  it("opens from the command bar, and a viewer reads how it stands with nothing to press", async () => {
    await show();
    focusedId.value = "p";
    await act(async () => { expect(runDiscussionCommand(LOOK)).toBe(true); }); await flush(200); await flush(20);
    expect(sheet().querySelector("h3")?.textContent).toBe("Ask for a look");
    expect(document.activeElement).toBe(sheet().querySelector('input[type="search"]'));
    await press(must(document.activeElement), "Escape");
    expect(sheet().querySelector("h3")).toBeNull();
    await act(async () => { discussionSheet.value = null; });
    portal.viewer = true;
    const c = talk("launch", ["@{user:u_me}"]); asks(c, "user:u_priya", LOOK_BODY.replace("u_priya", "u_me"));
    note("launch", { conversation: c.id, count: 2, lastSeq: 2 });
    await show("viewer"); await open();
    expect(top()).toEqual(["Waiting for you and Dev."]);
    expect(sheet().querySelector(".idisc-decs .btn")).toBeNull();
    await act(async () => { expect(runDiscussionCommand(LOOK)).toBe(false); });
  });
});

describe("a comment without a connection", () => {
  const status = async (to: "online" | "offline") => {
    portal.offline = to === "offline";
    await act(async () => { contexts.value = { ...must(contexts.value), accounts: must(contexts.value).accounts.map((a) => ({ ...a, status: to })) } as never; });
    await flush(600); await flush();
  };
  const waits = () => [...document.querySelectorAll(".idisc-wait li")].map((x) => x.textContent);
  const bodies = () => portal.convs[0]?.messages.map((m) => m.body) ?? [];
  /** Mini closes, with all this window knew, and opens again. What is on the disk stays. */
  const restart = async () => {
    await act(async () => { render(null, root); sharedForgot("p"); resetDiscussionsForTests(); resetThreadForTests(); resetWaitingForTests(); contexts.value = null; });
    await show();
    await act(async () => { wireWaitingComments(); });
  };

  it("takes it out of the box, says that it waits, and sends it once when the connection is back, also after Mini was closed", async () => {
    talk("launch", ["Ready?"]);
    await show(); await open();
    portal.offline = true;
    await type(box(), "Yes, @Pri"); await press(box(), "Enter"); // the person from the list
    await type(box(), `${box().value}almost`); await press(box(), "Enter");
    expect(box().value).toBe("");
    expect(sheet().querySelector('[role="alert"]')).toBeNull();
    expect(waits()).toEqual([expect.stringMatching(/^Yes, @Pri.*almost.*Not sent yet\. It goes out when you are online\./)]);
    await restart(); await status("offline");
    expect(bodies()).toEqual(["Ready?"]);
    await status("online");
    expect(bodies()).toHaveLength(2);
    expect(entry()).toMatchObject({ count: 2, title: "Launch plan" });
    expect(waitingComments.value).toEqual([]);
    expect(localStorage.getItem("mini.discussions.waiting.v1")).toBeNull();
    expect(toasts.value.map((x) => x.text)).toEqual(["Your comment on Launch plan is sent."]);
    await status("offline"); await status("online");
    expect(bodies()).toHaveLength(2);
  });

  it("shows a discussion looked at before as it was, says that it is offline, and reads it again when the connection is back", async () => {
    const c = talk("launch", ["Ready?", "Nearly"]);
    await show(); wireWaitingComments(); await open();
    await click(button("Close", sheet()));
    await status("offline"); portal.log = [];
    await open();
    expect(said()).toEqual(["Ready?", "Nearly"]);
    expect(sheet().textContent).toContain("You are offline. New comments show when you are online again.");
    expect(portal.log).toEqual([]);
    await type(box(), "Me too"); await press(box(), "Enter");
    expect(waits()).toHaveLength(1);
    say(c, "user:u_priya", "Done now");
    await status("online"); await flush(); await flush();
    expect(said()).toEqual(["Ready?", "Nearly", "Done now", "Me too"]);
    expect(bodies()).toHaveLength(4);
    expect(sheet().textContent).not.toContain("You are offline");
  });

  it("offers only the place to write in a discussion that was not looked at here, and shows it when the connection is back", async () => {
    talk("launch", ["Ready?"]);
    await show(); wireWaitingComments(); await status("offline"); await open();
    expect(sheet().textContent).toContain("The comments show when you are online again. What you write here goes out then.");
    expect(button("Hand to a teammate…", sheet())).toBeUndefined();
    await type(box(), "Yes"); await press(box(), "Enter");
    expect(waits()).toEqual([expect.stringContaining("Not sent yet")]);
    await status("online"); await flush(); await flush();
    expect([said(), bodies()]).toEqual([["Ready?", "Yes"], ["Ready?", "Yes"]]);
    expect(waits()).toEqual([]);
    expect(button("Hand to a teammate…", sheet())).toBeDefined();
  });

  it("does not show what was held to somebody else, nor once the Portal has said no to it", async () => {
    talk("launch", ["Ready?"]);
    await show(); await open(); await click(button("Close", sheet()));
    await status("offline");
    const mine = contexts.value;
    await act(async () => { contexts.value = { ...must(mine), accounts: must(mine).accounts.map((a) => ({ ...a, user: { id: "u_other", name: "Kim" } })) } as never; });
    await open();
    expect(said()).toEqual([]);
    await click(button("Close", sheet()));
    await act(async () => { contexts.value = mine; });
    portal.convs = []; portal.room = new Map(); portal.viewer = true;
    await status("online"); await open(); await click(button("Close", sheet()));
    await status("offline"); await open();
    expect(said()).toEqual([]);
  });

  it("sends one whose answer was lost only once, and does not call while the account is known to be offline", async () => {
    talk("launch", ["Ready?"]);
    await show(); await open();
    portal.noAnswer = true;
    await type(box(), "Yes"); await press(box(), "Enter");
    expect([bodies(), waits().length]).toEqual([["Ready?", "Yes"], 1]);
    portal.noAnswer = false;
    await status("offline");
    portal.log = [];
    await type(box(), "And no"); await press(box(), "Enter");
    expect(portal.log).toEqual([]);
    await act(async () => { wireWaitingComments(); });
    await status("online");
    expect(bodies()).toEqual(["Ready?", "Yes", "And no"]);
    // The sheet is open on them, so nothing else says it.
    expect(said()).toEqual(["Ready?", "Yes", "And no"]);
    expect([waits(), toasts.value]).toEqual([[], []]);
  });

  it("goes back into the box to be changed, before what is written there", async () => {
    talk("launch", ["Ready?"]);
    await show(); await open();
    portal.offline = true;
    await type(box(), "Yes"); await press(box(), "Enter");
    await type(box(), "and more");
    await click(button("Edit: Yes", sheet()));
    expect([box().value, waits(), waitingComments.value]).toEqual(["Yes\nand more", [], []]);
    expect(document.activeElement).toBe(box());
    portal.offline = false;
    await press(box(), "Enter");
    expect(bodies()).toEqual(["Ready?", "Yes\nand more"]);
  });

  it("does not name an item nobody has commented on until the item is open again", async () => {
    await show(); await open();
    await status("offline");
    await type(box(), "First"); await press(box(), "Enter");
    // Its owner may have made it private meanwhile: no view says that it is the team's.
    await act(async () => { discussionSheet.value = null; sharedForgot("p"); wireWaitingComments(); });
    await status("online");
    expect([portal.convs, portal.room.size]).toEqual([[], 0]);
    expect(toasts.value.map((x) => x.text)).toEqual(["Your comment on Launch plan is not sent. Nobody has commented here yet. Open the item, then send it."]);
    await show(); await status("online"); await open();
    await click(button("Try again: First", sheet()));
    expect(bodies()).toEqual(["First"]);
    expect(entry()).toMatchObject({ title: "Launch plan", count: 1 });
  });

  it("says why when it is refused, keeps the words, and never sends it as somebody else", async () => {
    talk("launch", ["Ready?"]);
    await show(); await open();
    await status("offline");
    await type(box(), "Yes"); await press(box(), "Enter");
    const mine = contexts.value;
    await act(async () => { wireWaitingComments(); contexts.value = { ...must(mine), accounts: must(mine).accounts.map((a) => ({ ...a, user: { id: "u_other", name: "Kim" } })) } as never; });
    await status("online");
    expect(bodies()).toEqual(["Ready?"]);
    await act(async () => { contexts.value = mine; });
    portal.viewer = true;
    await status("online");
    expect(waits()).toEqual([expect.stringContaining("Not sent. You can read this discussion but not write in it.")]);
    expect(bodies()).toEqual(["Ready?"]);
    // The account is taken off this computer: its words go with it.
    await act(async () => { contexts.value = { ...must(mine), accounts: [{ ...must(mine).accounts[0], id: "acc2", status: "online" }] } as never; });
    await act(async () => { await sendWaiting(); });
    expect(localStorage.getItem("mini.discussions.waiting.v1")).toBeNull();
  });

  it("keeps the words in the box when the Portal refuses them at once", async () => {
    talk("launch", ["Ready?"]);
    await show(); await open();
    portal.viewer = true;
    await type(box(), "Keep me"); await press(box(), "Enter");
    expect(must(sheet().querySelector('[role="alert"]')).textContent).toBe("Not sent. You can read this discussion but not write in it.");
    // It stays through closing the sheet too.
    await act(async () => { discussionSheet.value = null; }); await flush();
    portal.viewer = false;
    await open();
    expect([box().value, waitingComments.value]).toEqual(["Keep me", []]);
    await press(box(), "Enter");
    expect(bodies()).toEqual(["Ready?", "Keep me"]);
  });

  it("reads nothing it cannot use from the disk", () => {
    const good = { id: "a", by: "u", ref: "r", at: { account: "acc", workspace: "ws" }, appId: "x", key: "k", title: "", body: "b", text: "b", picked: [], written: 1000 };
    expect(parseWaiting([good, null, 3, { ...good, at: {} }, { ...good, body: "" }, { ...good, picked: [1] }, { ...good, items: [{}] }, { ...good, written: 1000 - 31 * 86_400_000 }], 2000)).toEqual([good]);
    expect(parseWaiting({}, 0)).toEqual([]);
  });
});

describe("a task from a comment", () => {
  const board = () => { apps.value = [...apps.value, { id: "dev.mini.teamboard", enabled: true, scope: { kind: "local" }, manifest: { id: "dev.mini.teamboard", name: "Team Board", entry: { ui: "ui/index.html" }, capabilities: [], views: [{ id: "main", title: "Board", slots: ["pane"] }] } }] as never; };
  const title = () => must(sheet().querySelector<HTMLInputElement>('input[aria-label="Task"]'));
  const person = (name: string) => [...sheet().querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((x) => x.closest("label")?.textContent === name);

  it("is not offered where Team Board is not on", async () => {
    talk("launch", ["Do it"]);
    await show(); await open();
    await click(must(messages()[0].querySelector<HTMLButtonElement>(".idisc-more")));
    expect([...document.querySelectorAll('[role="menuitem"] .t')].map((x) => x.textContent)).toEqual(["Mark as decided, Everyone in Design sees it"]);
  });

  it("asks first, makes one task with the way back to the item, and offers to open it", async () => {
    board();
    talk("launch", ["Draw the poster, @{user:u_me}\nIn two sizes"]);
    await show(); await open();
    await choose(0, "Make a task");
    expect(document.activeElement).toBe(title());
    expect(title().value).toBe("Draw the poster, @Sara In two sizes");
    expect(person("No one yet")?.checked).toBe(true);
    expect([...sheet().querySelectorAll('.idisc-pick label')].map((x) => x.textContent)).toEqual(["No one yet", "Sara (you)", "Priya"]);
    expect(portal.tasks).toEqual([]);
    await type(title(), "Draw the poster");
    await click(person("Priya"));
    await click(button("Make task", sheet()));
    expect(portal.tasks).toEqual([{ title: "Draw the poster", assignee: "user:u_priya", notes: `From a comment by Priya on Launch plan in Canvas.\n\nDraw the poster, @Sara\nIn two sizes\n\nmini://open?app=${CANVAS}&item=launch&ws=ws` }]);
    expect(messages()[0].textContent).toContain("You made a task");
    await flush(30);
    expect(document.activeElement).toBe(messages()[0].querySelector(".idisc-more"));
    await click(button("Open the task from Priya's comment: Draw the poster, @Sara In two sizes", sheet()));
    expect(layout.value.items.find((i) => i.appId === "dev.mini.teamboard")?.params).toMatchObject({ workspace: "ws", task: "tsk_1" });
    expect(discussionSheet.value).toBeNull();
  });

  it("still says so after Mini was closed, and to everyone else in the place", async () => {
    board();
    talk("launch", ["Draw the poster", "And print it"]);
    await show(); await open();
    await choose(0, "Make a task");
    await click(button("Make task", sheet()));
    await choose(0, "Make a task");
    await click(button("Make task", sheet()));
    // Closed, with all this window knew, and opened again by somebody who may only read.
    await act(async () => { render(null, root); sharedForgot("p"); resetDiscussionsForTests(); contexts.value = null; });
    await show("viewer"); await open();
    expect(messages()[0].textContent).toContain("You made a task");
    expect(messages()[1].textContent).not.toContain("a task");
    await click(button("Open task 2 from Priya's comment: Draw the poster", sheet()));
    expect(layout.value.items.find((i) => i.appId === "dev.mini.teamboard")?.params).toMatchObject({ task: "tsk_2" });
  });

  it("says so first when a teammate made one of the same comment while the form was open, and makes another only when asked again", async () => {
    board();
    const c = talk("launch", ["Draw the poster"]), theirs = { id: "mcnv_11", task: "tsk_9", by: "u_priya", byName: "Priya", at: Date.now() };
    await show(); await open();
    await choose(0, "Make a task");
    await type(title(), "Draw a big poster");
    // It is on the Portal, and the event that says so has not come yet.
    note("launch", { conversation: c.id, tasks: [theirs] });
    await click(button("Make task", sheet()));
    expect(portal.tasks).toEqual([]);
    expect(title().value).toBe("Draw a big poster");
    expect(sheet().querySelector(".idisc-task [role=status]")?.textContent).toBe("Priya made a task from this comment just now.");
    await click(button("Make another", sheet()));
    expect(portal.tasks).toHaveLength(1);
    expect((entry() as { tasks?: { task: string }[] }).tasks?.map((x) => x.task).sort()).toEqual(["tsk_1", "tsk_9"]);
  });

  it("says that both are on the board when a teammate made one in the same moment", async () => {
    board();
    const c = talk("launch", ["Draw the poster"]), theirs = { id: "mcnv_11", task: "tsk_9", by: "u_priya", byName: "Priya", at: Date.now() };
    await show(); await open();
    await choose(0, "Make a task");
    portal.conflict = () => { note("launch", { conversation: c.id, tasks: [theirs] }); };
    await click(button("Make task", sheet()));
    expect(portal.tasks).toHaveLength(1);
    expect(toasts.value.map((x) => x.text)).toEqual(["Priya made a task from this comment at the same moment. Both are on the board."]);
  });

  it("says when it is made but could not be shown under the comment", async () => {
    board();
    talk("launch", ["Do it"]);
    await show(); await open();
    await choose(0, "Make a task");
    portal.noIndex = true;
    await click(button("Make task", sheet()));
    expect(portal.tasks).toHaveLength(1);
    expect(sheet().querySelector('input[aria-label="Task"]')).toBeNull();
    expect(toasts.value.map((x) => x.text)).toContain("Task made. Mini could not show it under the comment.");
  });

  it("gives it to no one unless asked to, and Escape puts the form away and leaves the sheet", async () => {
    board();
    talk("launch", ["Do it"]);
    await show(); await open();
    await choose(0, "Make a task");
    await press(title(), "Escape");
    expect(sheet().querySelector('input[aria-label="Task"]')).toBeNull();
    expect(discussionSheet.value).not.toBeNull();
    await choose(0, "Make a task");
    await click(button("Make task", sheet()));
    expect(portal.tasks).toEqual([expect.not.objectContaining({ assignee: expect.anything() })]);
  });

  it("says why it was not made, and does not call a lost answer a failure", async () => {
    board();
    talk("launch", ["Do it now"]);
    await show(); await open();
    await choose(0, "Make a task");
    portal.noTasks = "refused";
    await click(button("Make task", sheet()));
    expect(must(sheet().querySelector('[role="alert"]')).textContent).toBe("Not made. Priya cannot work on this board: Priya is not a member of it.");
    expect(title().value).toBe("Do it now");
    portal.noTasks = "lost";
    await click(button("Make task", sheet()));
    expect(must(sheet().querySelector('[role="alert"]')).textContent).toContain("may have been made");
  });
});

describe("an item whose app has its own place to talk", () => {
  it("offers no button, count, command to talk or hand-over, only the link, also where a discussion was started before", async () => {
    talk("launch", ["Hi"]);
    await show();
    expect(button("Discuss Launch plan") ?? root.querySelector("button")).toBeTruthy();
    expect(discussionPaletteCommands().length).toBeGreaterThan(0);
    await act(async () => { sharedSaid("p", { appId: CANVAS, viewId: "main", key: "launch", title: "Launch plan", bound: team as never, discussion: false }); });
    await flush();
    expect(sharedInfoOf(view())).toEqual({ available: false, comments: 0, unread: 0, resolved: false });
    expect(root.querySelector("button")).toBeNull();
    expect(discussionPaletteCommands().map((c) => c.name)).toEqual(["discuss.copyLink"]);
  });

  it.each([[[], [HAND_OVER, LOOK, COPY_LINK]], [["Yours now"], [DISCUSS, HAND_OVER, LOOK, COPY_LINK]]])("can be handed over from Mini, and is talked about there only once something was said: %j", async (words, rows) => {
    if (words.length) talk("launch", words);
    await show(); focusedId.value = "p";
    await act(async () => { sharedSaid("p", { appId: CANVAS, viewId: "main", key: "launch", title: "Launch plan", bound: team as never, discussion: "handOver" }); });
    await flush();
    expect(sharedInfoOf(view()).available).toBe(true);
    expect(discussionPaletteCommands().map((c) => c.name)).toEqual(rows);
    await act(async () => { expect(runDiscussionCommand(DISCUSS)).toBe(words.length > 0); });
  });

  it.each([["Cancel", "handOver", false], ["Escape", "handOver", false], ["Cancel", undefined, true]] as const)("with nothing said yet, %s in the hand-over leaves no second place to talk: %s", async (way, discussion, stays) => {
    await show(); focusedId.value = "p";
    await act(async () => { sharedSaid("p", { appId: CANVAS, viewId: "main", key: "launch", title: "Launch plan", bound: team as never, ...(discussion ? { discussion } : {}) }); });
    await flush(); await open({ hand: true }); await flush(200);
    expect(sheet().textContent).not.toContain("Say something about this");
    if (way === "Cancel") await click(button("Cancel", sheet())); else await press(must(sheet().querySelector<HTMLInputElement>('input[type="search"]')), "Escape");
    await flush(200);
    expect(!!discussionSheet.value).toBe(stays);
  });
});

describe("who may only look", () => {
  it("is offered no discussion on an item without one, only the link to it", async () => {
    portal.viewer = true;
    await show("viewer");
    expect(sharedInfoOf(view()).available).toBe(false);
    expect(discussionPaletteCommands().map((r) => r.name)).toEqual([COPY_LINK]);
  });

  it("reads a discussion once mentioned, with no composer, and is told calmly before that", async () => {
    portal.viewer = true;
    const c = talk("launch", ["Hi"]);
    await show("viewer"); await open();
    expect(sheet().textContent).toContain("You are not in this discussion yet");
    expect(sheet().querySelector('[role="alert"]')).toBeNull();
    const m = say(c, "user:u_priya", "Come in, @{user:u_me}");
    await act(async () => { spoke(c, m); }); await flush(); await flush(); await flush();
    expect(said()).toEqual(["Hi", "Come in, @Sara"]);
    expect(sheet().textContent).toContain("You can read this discussion but not write in it.");
    expect(sheet().querySelector('textarea[aria-label="Comment"]')).toBeNull();
    for (const b of ["Resolve", "Hand to a teammate…"]) expect(button(b, sheet()), b).toBeUndefined();
    expect(discussionPaletteCommands().map((r) => r.name)).toEqual([DISCUSS, COPY_LINK]);
  });

  it("is told that there is a discussion, also when its settled line has left the index", async () => {
    portal.viewer = true;
    talk("launch", ["Hi"]); const id = discussionEntryId(CANVAS, "launch");
    portal.room.delete(id); portal.room.set(OFF_ID, { value: { v: 1, items: [[id, 1]] }, seq: ++portal.head });
    await show("viewer");
    expect(sharedInfoOf(view())).toEqual({ available: true, comments: 0, unread: 0, resolved: false });
    await open();
    expect(sheet().textContent).toContain("You are not in this discussion yet");
    expect(portal.log.filter((l) => l.startsWith("POST"))).toEqual([]);
  });
});

describe("a lost connection", () => {
  it("says it could not load and loads on Try again", async () => {
    talk("launch", ["Hi"]);
    await show();
    portal.offline = true;
    await open();
    expect(sheet().textContent).toMatch(/You are offline|Mini cannot load this discussion/);
    portal.offline = false;
    await click(button("Try again", sheet()));
    expect(said()).toEqual(["Hi"]);
  });
});

describe("the list", () => {
  it("puts mine first, splits resolved off, and opens the item with its discussion", async () => {
    talk("b", ["x"], "Budget");
    const c = talk("c", ["x", "y"], "Copy");
    note("c", { conversation: c.id, count: 2, lastSeq: 2, lastAt: 5, with: { to: "u_me", toName: "Sara", by: "u_priya", byName: "Priya", at: 1 } }, "Copy");
    const d = talk("d", ["x"], "Done thing");
    note("d", { conversation: d.id, resolved: { by: "u_priya", byName: "Priya", at: 1 } }, "Done thing");
    await show();
    await act(async () => { openDiscussionList(); }); await flush();
    const rows = () => [...sheet().querySelectorAll<HTMLButtonElement>(".idisc-list .mini-lr")];
    expect(rows().map((r) => must(r.querySelector(".mini-lr-title")).textContent)).toEqual(["Copy", "Budget"]);
    expect(rows()[0].textContent).toContain("With you, from Priya");
    expect(rows()[0].textContent).toContain("2 comments, 2 unread");
    expect(rows()[1].textContent).toMatch(/, just now/); // the same words for a time as What changed and Home
    await click([...sheet().querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent === "Resolved"));
    expect(rows().map((r) => must(r.querySelector(".mini-lr-title")).textContent)).toEqual(["Done thing"]);
    await click([...sheet().querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent === "Open"));
    await click(rows()[0]);
    expect(layout.value.items.some((i) => i.appId === CANVAS && (i.params as { sharedItem?: string })?.sharedItem === "c")).toBe(true);
    expect(said()).toEqual(["x", "y"]);
    await click(button("All discussions", sheet()));
    expect(rows()).toHaveLength(2);
  });

  it("shows what was decided, newest first, resolved items too, and only once there is something", async () => {
    const choice = (words: string) => [...sheet().querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent === words);
    talk("b", ["x"], "Budget");
    await show();
    await act(async () => { openDiscussionList(); }); await flush();
    expect(choice("Decisions")).toBeUndefined();
    const c = talk("c", ["Blue it is"], "Copy"), d = talk("d", ["Friday"], "Done thing");
    note("c", { conversation: c.id, decided: [decision("mcnv_21", 1, "Blue it is", 2000)] }, "Copy");
    await act(async () => { emit("portal.collab.ops", { target: { kind: "collab", id: "core/items" }, data: note("d", { conversation: d.id, resolved: { by: "u_priya", byName: "Priya", at: 1 }, decided: [decision("mcnv_31", 1, "Friday", 3000, { by: "u_me", byName: "Sara" })] }, "Done thing") }); }); await flush(); await flush();
    await click(choice("Decisions"));
    const rows = () => [...sheet().querySelectorAll<HTMLButtonElement>(".team-list .mini-lr")];
    expect(rows().map((r) => must(r.querySelector(".mini-lr-title")).textContent)).toEqual(["Done thing", "Copy"]);
    expect(rows()[0].textContent).toMatch(/Friday You, /);
    expect(rows()[1].textContent).toMatch(/Blue it is Priya, /);
    await click(rows()[1]);
    expect(layout.value.items.some((i) => (i.params as { sharedItem?: string })?.sharedItem === "c")).toBe(true);
    expect(said()).toEqual(["Blue it is"]);
  });

  describe("what meetings and polls decided", () => {
    const HOUR = 3_600_000, start = Date.now() - 26 * HOUR, e = (value: unknown, by = "u_priya", at = start + HOUR) => ({ value, seq: 1, by, at });
    const choice = (words: string) => [...sheet().querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent === words);
    const rows = () => [...sheet().querySelectorAll<HTMLButtonElement>(".team-list .mini-lr")];
    /** One meeting that wrote down a decision, and one poll that closed with an answer in front. */
    const came = () => {
      const place = { event: "e1", start, of: start }, q = { id: "q1", by: "u_priya", asked: start, question: { text: "Which day for the demo?", answers: ["Monday", "Tuesday"], several: false } };
      portal.meetings = {
        schedule: { e1: e({ title: "Design review", kind: "meeting", start, end: start + HOUR, host: { id: "u_priya", name: "Priya" }, attendees: [] }) },
        "schedule-talk": { [outcomeId("p~aaaaaaaa~u_priya", start)]: e({ ...place, text: "We open on a Tuesday", at: start + HOUR, name: "Priya" }) },
        asked: { [pollPickId(q, "u_dev")]: e(pollPickValue(q, [1]), "u_dev", start + 1), [pollKey("q1", "u_priya")]: e(pollValue({ ...q, byName: "Priya", closed: { people: 1 } }), "u_priya", start + 2 * HOUR) },
      };
      apps.value = [...apps.value, { id: "dev.mini.schedule", enabled: true, scope: { kind: "local" }, manifest: { id: "dev.mini.schedule", name: "Schedule", entry: { ui: "ui/index.html" }, capabilities: [], views: [{ id: "main", title: "Schedule", slots: ["pane"] }] } }] as never;
    };
    it("are in the same list, newest first, and each opens where it was decided", async () => {
      came(); const c = talk("c", ["Blue it is"], "Copy"); note("c", { conversation: c.id, decided: [decision("mcnv_11", 1, "Blue it is", 2000)] }, "Copy");
      await show("viewer");
      await act(async () => { openDiscussionList(); }); await flush(); await flush(20);
      await click(choice("Decisions"));
      expect(rows().map((r) => must(r.querySelector(".mini-lr-title")).textContent)).toEqual(["Which day for the demo?", "Design review", "Copy"]);
      expect(rows()[0].textContent).toMatch(/Tuesday.*Priya, /);
      expect(rows()[1].textContent).toMatch(/We open on a Tuesday.*Priya, /);
      await click(rows()[1]);
      expect(layout.value.items.find((i) => i.appId === "dev.mini.schedule")?.params).toMatchObject({ eventId: "e1" });
      await click(rows()[0]);
      expect(pollsSheet.value?.at).toBe("poll:q1:u_priya");
      pollsSheet.value = null;
    });
    it("say when they could not be loaded, beside those of comments, and are there on another try", async () => {
      came(); portal.noMeetings = true; const c = talk("c", ["Blue it is"], "Copy"); note("c", { conversation: c.id, decided: [decision("mcnv_11", 1, "Blue it is", 2000)] }, "Copy");
      await show();
      await act(async () => { openDiscussionList(); }); await flush(); await flush(20);
      await click(choice("Decisions"));
      expect(rows()).toHaveLength(1);
      expect(sheet().textContent).toContain("What meetings and polls decided could not all be loaded.");
      portal.noMeetings = false; await click(button("Try again", sheet())); await flush(20);
      expect(rows()).toHaveLength(3);
      expect(sheet().textContent).not.toContain("could not all be loaded");
    });
    it("cannot be opened without Schedule, and the person is told why", async () => {
      came(); apps.value = apps.value.filter((a) => a.id !== "dev.mini.schedule");
      await show();
      await act(async () => { openDiscussionList(); }); await flush(); await flush(20);
      await click(choice("Decisions"));
      await click(rows()[1]);
      expect(toasts.value.at(-1)?.text).toBe("Design review cannot be opened. Its app is not installed here.");
    });
  });

  it("says where a question is open, and follows its answers", async () => {
    const a = talk("a", ["x"], "Alpha"), slot = (value: unknown, by: string) => ({ value, by, seq: ++portal.picksHead, at: Date.now() });
    talk("b", ["y"], "Beta");
    const q = a.messages[0] as never, qid = String(a.messages[0].id);
    portal.picks.set(askId(qid), slot(askValue(q), "u_priya"));
    await show();
    await act(async () => { openDiscussionList(); }); await flush(); await flush();
    const row = (title: string) => must([...sheet().querySelectorAll(".idisc-list .mini-lr")].find((r) => r.querySelector(".mini-lr-title")?.textContent === title)).textContent;
    expect([row("Alpha"), row("Beta")]).toEqual([expect.stringContaining("1 open question, no answer yet"), expect.not.stringContaining("question")]);
    const id = pickId(qid, "u_priya"), e = slot(pickValue(q, [0]), "u_priya");
    portal.picks.set(id, e);
    await act(async () => { emit("portal.collab.ops", { target: { kind: "room", id: "core/picks" }, data: { head: e.seq, ops: [{ op: "set", id, ...e }] } }); }); await flush();
    expect(row("Alpha")).toContain("1 open question, 1 answer");
    // Going to the item and back keeps following: the item's own view of the answers does not end the list's.
    await click([...sheet().querySelectorAll<HTMLButtonElement>(".idisc-list .mini-lr")].find((r) => r.textContent?.includes("Alpha")));
    await click(button("All discussions", sheet())); await flush(); await flush();
    expect(row("Alpha")).toContain("1 open question, 1 answer");
  });

  it("shows the newest thirty decisions, and all of them on a press", async () => {
    for (let i = 0; i < 32; i++) { const c = talk(`k${i}`, ["Yes"], `Item ${i}`); note(`k${i}`, { conversation: c.id, decided: [decision(`mcnv_d${i}`, 1, "Yes", 1000 + i)] }, `Item ${i}`); }
    await show();
    await act(async () => { openDiscussionList(); }); await flush();
    await click([...sheet().querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent === "Decisions"));
    const titles = () => [...sheet().querySelectorAll(".team-list .mini-lr-title")].map((t) => t.textContent);
    expect([titles().length, titles()[0]]).toEqual([30, "Item 31"]);
    must(button("Show all 32", sheet())).focus();
    await click(button("Show all 32", sheet()));
    expect(titles()).toHaveLength(32);
    expect(document.activeElement?.querySelector(".mini-lr-title")?.textContent).toBe("Item 1");
    expect([...sheet().querySelectorAll<HTMLElement>(".team-list button")].filter((b) => b.tabIndex === 0)).toEqual([document.activeElement]);
  });

  it("finds a decision by its words, a person or the item, and copies out what is shown with names and years", async () => {
    const written: string[] = [], had = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { written.push(t); } } });
    try {
      for (let i = 0; i < 6; i++) { const c = talk(`k${i}`, ["Yes"], `Item ${i}`); note(`k${i}`, { conversation: c.id, decided: [decision(`mcnv_d${i}`, 1, `Choice ${i}`, 1000 + i)] }, `Item ${i}`); }
      await show();
      await act(async () => { openDiscussionList(); }); await flush();
      await click([...sheet().querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent === "Decisions"));
      const field = () => sheet().querySelector<HTMLInputElement>('[aria-label="Find a decision"]');
      expect([field(), button("Copy 6 decisions", sheet()) !== undefined]).toEqual([null, true]);
      const c = talk("plan", ["Ship on Friday", "Ship on Monday"], "Spring launch");
      const at = Date.UTC(2026, 11, 24, 12);
      await act(async () => { emit("portal.collab.ops", { target: { kind: "collab", id: "core/items" }, data: note("plan", { conversation: c.id, decided: [decision("mcnv_p1", 1, "Print 500 copies", at), decision("mcnv_p2", 2, "Ship on Monday", at, { by: "u_me", byName: "Sara", was: decision("mcnv_p3", 1, "Ship on Friday", at) })] }, "Spring launch") }); }); await flush();
      const lines = () => [...sheet().querySelectorAll(".team-list .idisc-decw")].map((x) => x.textContent);
      const find = async (q: string) => { const f = must(field()); await act(async () => { f.value = q; f.dispatchEvent(new Event("input", { bubbles: true })); }); };
      // By what it was before, by who marked it, and by the item, which brings all of its decisions.
      await find("friday"); expect(lines()).toEqual(["Ship on Monday"]);
      await find("sara monday"); expect(lines()).toEqual(["Ship on Monday"]);
      await find("SPRING"); expect(lines()).toHaveLength(2);
      expect(must(sheet().querySelector('[role="status"].sr-only')).textContent).toBe("2 decisions found");
      await click(button("Copy 2", sheet())); await flush();
      const day = new Date(at).toLocaleDateString(undefined, { dateStyle: "medium" });
      expect(written.pop()).toBe(`Decisions in Design\n\nSpring launch (Canvas)\n- Ship on Monday (Sara, ${day})\n  Before: Ship on Friday (Priya, ${day})\n- Print 500 copies (Priya, ${day})`);
      expect(toasts.value.at(-1)?.text).toBe("2 decisions copied.");
      await find("nothing like it");
      expect(sheet().textContent).toContain("No decision has those words");
      expect(button("Copy", sheet())).toBeUndefined();
      await find(""); await click(button("Copy all", sheet())); await flush();
      expect(written.pop()?.match(/^- /gm)).toHaveLength(8);
    } finally { if (had) Object.defineProperty(navigator, "clipboard", had); else Reflect.deleteProperty(navigator, "clipboard"); }
  });

  it("drops an entry a teammate's Mini wrote wrong", async () => {
    portal.room.set("junk", { value: { v: 1, app: CANVAS, key: "k", title: "<img>", conversation: "c", count: 1, lastSeq: 1, lastAt: 1, lastBy: "u" }, seq: ++portal.head });
    portal.room.set("junk2", { value: "nope", seq: ++portal.head });
    await show();
    await act(async () => { openDiscussionList(); }); await flush();
    expect(sheet().querySelectorAll(".idisc-list .mini-lr")).toHaveLength(0);
    expect(sheet().textContent).toContain("No open discussions");
  });
});

describe("what is yours", () => {
  const tell = () => must(button("Tell me what is new", sheet()));
  const radios = () => [...sheet().querySelectorAll<HTMLButtonElement>('[role="radio"]')];
  const titles = () => [...sheet().querySelectorAll(".idisc-list .mini-lr-title")].map((x) => x.textContent);
  const list = async () => { await act(async () => { openDiscussionList(); }); await flush(); };
  const hears = async (data: object) => { await act(async () => { emit("portal.collab.ops", { target: { kind: "collab", id: "core/items" }, data }); }); await flush(); };
  const said1 = () => DISCUSSION_PALETTE_COMMANDS[0].sub;

  it("is an item one asks to hear about: it has a choice of its own, a count, and a line in the command bar", async () => {
    talk("b", ["x"], "Budget"); const c = talk("launch", ["Hi"]);
    await show(); await list();
    expect(radios().map((r) => r.textContent)).toEqual(["Open", "Resolved"]);
    await open();
    expect(tell().getAttribute("aria-pressed")).toBe("false");
    await click(tell());
    expect(tell().getAttribute("aria-pressed")).toBe("true");
    await list();
    expect(said1()).toBe("What your team is talking about here, and what was decided");
    // Somebody writes, and names nobody.
    say(c, "user:u_priya", "Moved to Friday");
    await hears(note("launch", { conversation: c.id, count: 2, lastSeq: 2 }));
    expect(radios()[1].textContent).toBe("Yours1, 1 with new comments");
    expect(said1()).toBe("1 of yours has new comments");
    await click(radios()[1]);
    expect(titles()).toEqual(["Launch plan"]);
    // Nothing of it went to the Portal.
    expect(portal.log.filter((l) => /^(PUT|DELETE)|mute|follow/.test(l))).toEqual([]);
    await open(); await click(tell()); await list();
    expect(radios().map((r) => r.textContent)).toEqual(["Open", "Resolved"]);
  });

  it("comes by itself with a comment, and stays off once it was put off", async () => {
    const c = talk("launch", ["Hi"]);
    await show(); await open();
    await type(box(), "On it"); await click(button("Send", sheet()));
    expect(tell().getAttribute("aria-pressed")).toBe("true");
    // It holds when a teammate has the last word.
    say(c, "user:u_priya", "Thanks"); await hears(note("launch", { conversation: c.id, count: 3, lastSeq: 3 }));
    expect(tell().getAttribute("aria-pressed")).toBe("true");
    await click(tell());
    await type(box(), "One more thing"); await click(button("Send", sheet()));
    expect(tell().getAttribute("aria-pressed")).toBe("false");
  });

  it("learns of a comment written on another computer when the discussion is opened", async () => {
    const c = talk("launch", ["Hi"]);
    say(c, "user:u_me", "Hello"); say(c, "user:u_priya", "Good"); note("launch", { conversation: c.id, count: 3, lastSeq: 3 });
    await show(); await open();
    expect(tell().getAttribute("aria-pressed")).toBe("true");
  });

  it("is what is with somebody, for as long as it is", async () => {
    const c = talk("launch", ["Hi"]), at = { conversation: c.id, with: { to: "u_me", toName: "Sara", by: "u_priya", byName: "Priya", at: 1 } };
    note("launch", at);
    await show(); await open();
    expect(tell().getAttribute("aria-pressed")).toBe("true");
    await hears(note("launch", { conversation: c.id }));
    expect(tell().getAttribute("aria-pressed")).toBe("false");
  });

  it("gives way to a mute in the inbox", async () => {
    const c = talk("launch", ["Hi"]);
    await show(); await open(); await click(tell());
    await act(async () => { mutes.value = [{ account: "acc", org: "org", kind: "conversation", id: c.id, title: "Launch plan", at: 1 }]; });
    expect(tell().getAttribute("aria-pressed")).toBe("false");
    // Asking again ends the mute.
    const save = vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
    await click(tell());
    expect(save).toHaveBeenCalledWith({ "inbox.mutes": [] });
    save.mockRestore();
    expect([mutes.value, tell().getAttribute("aria-pressed")]).toEqual([[], "true"]);
  });

  it("is not offered while the discussion cannot be read", async () => {
    portal.offline = true;
    await show(); await open();
    expect(button("Tell me what is new", sheet())).toBeUndefined();
  });
});

describe("ways in", () => {
  it("answers the app's own button, and the command bar for the pane in front", async () => {
    await show();
    await act(async () => { sharedAsked.value = { view: view(), act: "handOver" }; }); await flush();
    expect(discussionSheet.value).toMatchObject({ mode: "item", hand: true, item: { key: "launch" } });
    expect(sharedAsked.value).toBeNull();
    await act(async () => { discussionSheet.value = null; focusedId.value = "p"; });
    expect(discussionPaletteCommands().map((r) => r.title)).toEqual(["Discuss Launch plan", "Hand Launch plan to a teammate…", "Ask for a look at Launch plan…", "Copy link to Launch plan"]);
    await act(async () => { expect(runDiscussionCommand(DISCUSS)).toBe(true); });
    expect(discussionSheet.value).toMatchObject({ mode: "item" });
    await act(async () => { expect(runDiscussionCommand(HAND_OVER)).toBe(true); }); await flush();
    expect(button("Hand over", sheet())).toBeTruthy();
  });

  it("stays with its item while the pane moves on, and offers the way back", async () => {
    talk("launch", ["Hi"]);
    await show(); await open();
    await act(async () => { sharedSaid("p", { appId: CANVAS, viewId: "main", key: "next", title: "Next", bound: team as never }); }); await flush();
    expect(must(sheet().querySelector("h2")).textContent).toBe("Launch plan");
    expect(said()).toEqual(["Hi"]);
    expect(button("Open in Canvas", sheet())).toBeTruthy();
  });

  it("keeps the name of an item that is only known from its channel when the index lags behind", async () => {
    const c = talk("elsewhere", ["One"], "Budget");
    say(c, "user:u_priya", "Two");
    await show();
    await act(async () => { openDiscussion({ appId: CANVAS, key: "elsewhere", title: "", scope: view().scope }); }); await flush(); await flush();
    expect(entry("elsewhere")).toMatchObject({ title: "Budget", lastSeq: 2 });
  });

  it("closes for a workspace that is only kept running out of sight, and says an item there is not on show", async () => {
    talk("launch", ["Hi"]);
    await show(); await open();
    expect(button("Open in Canvas", sheet())).toBeUndefined();
    await act(async () => {
      layout.value = { mode: 1, items: [] } as never;
      contexts.value = { ...contexts.value, active: { workspace: "home" }, local: [{ id: "home", name: "Home" }] } as never;
    });
    expect(sharedViews.value.has("p")).toBe(true);
    expect(discussionSheet.value).toBeNull();
  });

  it("opens the item and its discussion from the inbox", async () => {
    talk("launch", ["Hi @{user:u_me}"]);
    await show();
    inboxItems.value = toItems("acc", "org", "Org", [{ id: "n1", kind: "message", sender: "Priya", title: discussionTitle(CANVAS, "launch"), body: "Hi", createdAt: 1, readAt: null, workspaceId: "ws", projectId: null, conversationId: "cnv_1", messageId: "m1" } as never]);
    await act(async () => { openInboxItem(inboxItems.value[0].key); }); await flush(); await flush();
    expect(layout.value.items.some((i) => (i.params as { sharedItem?: string })?.sharedItem === "launch")).toBe(true);
    expect(discussionSheet.value).toMatchObject({ mode: "item", item: { appId: CANVAS, key: "launch", title: "Launch plan" } });
    expect(inboxItems.value[0].note.readAt).not.toBeNull();
  });
});
