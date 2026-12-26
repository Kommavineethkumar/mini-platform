// @vitest-environment happy-dom
// "@" finds a Board task, a Schedule event and an app in Builder (ui/appMentions.ts), and a pick puts its words on the message with
// its id and the way back to it. The answers are the apps' own, so a change in one of them shows here.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepChange, listApps } from "../../builder/src/core/appChange";
import { listEvents } from "../../schedule/src/agentEvents";
import { withText } from "../../schedule/src/eventsText";
import type { Stored } from "../../schedule/src/model";
import { slimTask } from "../../teamboard/src/core";
import { MAX_ATTACHMENTS } from "../src/core/launch";
import { parseAtMentions } from "../src/core/templates";
import { pickedRefId } from "../src/core/picked";
import { attachedRules } from "../src/core/prompt";
import { userContent } from "../src/core/vision";
import { appsFrom, attachPick, dayWords, eventsFrom, pickAction, pickChip, sharePicks, suggestPicks, tasksFrom, type AppPick } from "../src/ui/appMentions";
import { Controller } from "../src/ui/controller";
import { Composer, mentionItems } from "../src/ui/Composer";
import { contextsOf } from "../src/ui/rewind";

const NOW = new Date(2026, 11, 24, 9, 30); // Thursday
const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).getTime();
const TASKS = { id: "teamboard.tasks.list.v1", appId: "dev.mini.teamboard", sideEffect: "none" };
const EVENTS = { id: "schedule.events.list.v1", appId: "dev.mini.schedule", sideEffect: "none" };
const APPS = { id: "builder.apps.list.v1", appId: "dev.mini.builder", sideEffect: "none" };
const ACTIONS = [TASKS, EVENTS, APPS];
const ok = (output: unknown) => ({ status: "ok", output, invocation: "i" });
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };

const COLUMNS = [{ id: "c1", name: "To do" }, { id: "c2", name: "Doing" }, { id: "c3", name: "Done" }];
const task = (id: string, title: string, o: Record<string, unknown> = {}) =>
  slimTask({ id, title, notes: "", column: "c2", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, commentCount: 0, createdBy: { name: "Sam" }, updatedAt: 1, ...o } as never, COLUMNS as never);
const board = (...tasks: unknown[]) => ({ board: { workspace: null, project: null, columns: COLUMNS }, tasks });
const plumber = task("t1", "Call the plumber", { due: "2026-12-25", labels: ["home"], notes: "Ask about the tap\nand the price", updatedAt: 5, assignee: null });

const event = (id: string, title: string, start: number, end: number, o: Record<string, unknown> = {}): Stored =>
  ({ id, private: false, value: { title, start, end, kind: "meeting", host: { id: "u1", name: "Ana" }, attendees: [{ id: "u2", name: "Ben" }], notes: "", link: "", ...o } }) as never;
const schedule = (stored: Stored[], includePrivate = false) => withText(listEvents(stored, { from: "2026-12-24", to: "2027-01-23", limit: 100 }, NOW.getTime(), { includePrivate, incomplete: false }));

const builder = (kept: Record<string, unknown>) => ({ get: async (k: string) => kept[k] ?? null, set: async () => {} });
const DRAFTS = builder({ "builder:projects:v2": [{ id: "p1", name: "Plant diary", updatedAt: 2 }, { id: "p2", name: "Tips", updatedAt: 1 }], "project:p1": { app: { head: 1, header: { description: "When each plant was watered" }, turns: [{ id: "a" }, { id: "b" }] } }, "project:p2": {} });

const titles = (p: AppPick[] | undefined) => p?.map((x) => x.title);

describe("what each app answered, read", () => {
  it("names a task by its column and day, tells its words, and puts a finished one last and only under @task:", () => {
    const picks = must(tasksFrom(board(task("t0", "Old plumbing job", { column: "c3", updatedAt: 9 }), plumber, task("t2", "Pay plumber", { due: "2026-12-20", assignee: "x", assigneeLabel: "agent" })), NOW));
    expect(picks.map((p) => [p.title, p.sub])).toEqual([["Old plumbing job", "Task · Done"], ["Call the plumber", "Task · Doing · due tomorrow"], ["Pay plumber", "Task · Doing · was due Sun 20 Dec"]]);
    expect(picks[1]?.text).toBe("Task on the Board: Call the plumber\nColumn: Doing\nDue: 2026-12-25\nLabels: home\n\nNotes:\nAsk about the tap\nand the price");
    expect(titles(suggestPicks(picks, "plumb", new Set(), false))).toEqual(["Call the plumber", "Pay plumber"]);
    expect(titles(suggestPicks(picks, "plumb", new Set(), true))).toEqual(["Call the plumber", "Pay plumber", "Old plumbing job"]);
    expect(titles(suggestPicks(picks, "", new Set(["pick:task:t1"]), true))).toEqual(["Pay plumber", "Old plumbing job"]);
  });

  it("says when a task's notes were cut short, and never shows a bot's address", () => {
    const [p] = must(tasksFrom(board({ ...task("t1", "Long", { notes: "n".repeat(900) }), assignee: "bot:me/b1" }), NOW));
    expect(p?.text).toContain("(The notes are cut short here. Read the task before changing them.)");
    expect(p?.text).not.toContain("bot:");
  });

  it("offers each event once, at its next time, those of today that are over last, and one only the person can see only with its words, marked", () => {
    const stored = [
      event("e1", "Breakfast", at(24, 8), at(24, 9)), event("e2", "Stand-up", at(23, 9), at(23, 9, 15), { repeat: "daily" }),
      event("e3", "Design review", at(26, 10), at(26, 11), { notes: "Bring the file", link: "https://meet.example/x" }), { ...event("e4", "Dentist", at(24, 12), at(24, 13)), private: true },
    ];
    const dentist = ["Dentist", "Event · today 12:00 · Private", true];
    for (const asked of [false, true]) {
      const all = must(eventsFrom(schedule(stored, asked), NOW)), picks = all.filter((p) => !p.private);
      expect(all.map((p) => [p.title, p.sub, p.private])).toEqual([...(asked ? [dentist] : []), ["Stand-up", "Event · tomorrow 09:00", undefined], ["Design review", "Event · Sat 26 Dec 10:00", undefined], ["Breakfast", "Event · today 08:00", undefined]]);
      expect(JSON.stringify(picks)).not.toMatch(/Dentist|private event/i);
      expect(picks[1]?.from).toEqual({ kind: "event", id: "e3", day: "2026-12-26", title: "Design review" });
      expect(picks[1]?.text).toBe("Event on the Schedule: Design review\nDay: 2026-12-26\nTime: 10:00 to 11:00\nLink: https://meet.example/x\nHost: Ana\nPeople: Ben\n\nNotes:\nBring the file");
    }
    // A schedule that is locked is no answer, not an empty one.
    expect(eventsFrom({ events: [], problem: "Mini is locked." }, NOW)).toBeUndefined();
  });

  it("tells of an app what Builder says, and that its code was not read", async () => {
    const picks = must(appsFrom(await listApps(DRAFTS, { find: "" })));
    expect(picks.map((p) => [p.title, p.sub])).toEqual([["Plant diary", "App · version 2"], ["Tips", "App · nothing made yet"]]);
    expect(picks[0]?.text).toBe("App made in Builder: Plant diary\nAbout: When each plant was watered\nStands at: version 2\n\nThis is what Builder says about the app. Its code was not read.");
    // The id is the one Builder's change action takes.
    await expect(keepChange(DRAFTS, { app: must(picks[0]).from.id, change: "Make it green" })).resolves.toMatchObject({ draftId: "p1" });
  });

  it("drops what is malformed and never throws", () => {
    for (const raw of [undefined, null, 5, "x", [], {}, { tasks: "x", events: 1, apps: {} }]) expect([tasksFrom(raw, NOW), eventsFrom(raw, NOW), appsFrom(raw)]).toEqual([undefined, undefined, undefined]);
    expect(tasksFrom({ tasks: [null, 1, {}, { id: 3, title: "x" }, { id: "a" }, { id: "b", title: " " }, { id: "c", title: "Fine", due: "soon", labels: "x", blockedBy: [1] }] }, NOW)?.map((p) => p.sub)).toEqual(["Task"]);
    expect(eventsFrom({ events: [null, { id: "a", title: "x" }, { id: "b", title: "x", start: "2026-99-99T10:00", day: "2026-99-99" }] }, NOW)).toEqual([]);
    expect(appsFrom({ apps: [null, { draftId: "a" }, { name: "x" }, { draftId: "b", name: "y", version: -1 }] })?.map((p) => p.sub)).toEqual(["App · nothing made yet"]);
  });

  it("says a day in words", () => {
    expect(["2026-12-23", "2026-12-24", "2026-12-25", "2026-12-28", "2026-12-31", "2027-01-02", "2027-09-02"].map((d) => dayWords(d, NOW, true))).toEqual(["yesterday", "today", "tomorrow", "Monday", "Thu 31 Dec", "Sat 2 Jan", "Thu 2 Sep 2027"]);
  });

  it("takes only the app's own action that reads", () => {
    expect(pickAction(ACTIONS as never, "task")).toBe("teamboard.tasks.list.v1");
    expect(pickAction([{ ...TASKS, appId: "com.example.other" }, { ...TASKS, sideEffect: "local" }] as never, "task")).toBeUndefined();
  });
});

describe("the list", () => {
  const pick = (kind: "task" | "event" | "app", id: string, title = `Plan ${id}`): AppPick => ({ title, sub: "x", text: "x", from: (kind === "event" ? { kind, id, day: "2026-12-26", title } : { kind, id, title }) as never });
  const many = [pick("task", "1"), pick("task", "2"), pick("task", "3"), pick("event", "4"), pick("event", "5"), pick("app", "6")];
  const state = (o: Record<string, unknown> = {}) => ({ conv: { id: "a" }, skills: [], attachments: [], runs: {}, convs: [], ...o });
  const items = (text: string, s = state(), tabs: unknown[] = []) => mentionItems(s as never, text, must(parseAtMentions(text)[0]), [], tabs as never, [], [], [], many).map((x) => `${x.kind}:${x.label}`);
  const chats = [1, 2, 3, 4].map((n) => ({ id: `c${n}`, title: `Plan chat ${n}`, updatedAt: n }));

  it("knows the kinds", () => {
    expect(["@task:plumber", "@event:", "@app:diary", "@ma@task:x"].map((t) => parseAtMentions(t)[0]?.kind)).toEqual(["task", "event", "app", "bot"]);
  });

  it("gives them a small share: one of each kind first, two at most, and room for chats", () => {
    expect(sharePicks(many, 3).map((p) => p.from.id)).toEqual(["1", "4", "6"]);
    expect(sharePicks(many, 9).map((p) => p.from.id)).toEqual(["1", "2", "4", "5", "6"]);
    expect(sharePicks(many.slice(0, 3), 3).map((p) => p.from.id)).toEqual(["1", "2"]);
    expect(items("@pl")).toEqual(["task:Plan 1", "event:Plan 4", "app:Plan 6"]);
    const bots = [1, 2, 3, 4].map((n) => ({ id: `b${n}`, title: `Planner ${n}`, bot: true }));
    expect(items("@pl", state({ convs: [...bots, ...chats] }))).toEqual(["bot:Planner 1", "bot:Planner 2", "bot:Planner 3", "bot:Planner 4", "task:Plan 1", "event:Plan 4", "chat:Plan chat 4", "chat:Plan chat 3"]);
  });

  it("lists only one kind when it is asked for, and nothing of them for one letter", () => {
    expect(items("@task:")).toEqual(["task:Plan 1", "task:Plan 2", "task:Plan 3"]);
    expect(items("@p")).toEqual([]);
    expect(items("@note:plan")).toEqual([]);
  });
});

const controllers: Controller[] = [];
const root = document.createElement("div");
document.body.append(root);
beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
afterEach(async () => { render(null, root); vi.useRealTimers(); vi.restoreAllMocks(); for (const c of controllers.splice(0)) await c.dispose(); });

function start(reply: Record<string, (input: { query?: string; find?: string }) => unknown> = {}, actions: unknown[] = ACTIONS, org: string | undefined = "o") {
  const kv = new Map<string, unknown>();
  const stored = [event("e3", "Plan review", at(26, 10), at(26, 11))];
  const invoke = vi.fn(async (id: string, input: { query?: string; find?: string }) => {
    const own = reply[id];
    if (own) return own(input);
    if (id === TASKS.id) return ok(board(...[plumber, task("t2", "Plan the kitchen")].filter((t) => !input.query || t.title.toLowerCase().includes(input.query.toLowerCase()))));
    if (id === EVENTS.id) return ok(schedule(stored));
    if (id === APPS.id) return ok(await listApps(DRAFTS, input));
    throw new Error(id);
  });
  const mini = {
    context: { workspace: "w", project: "p", ...(org ? { org } : {}) }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
    model: { models: async () => [] }, cap: async () => ({}), capStream: async function* () {}, actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView: vi.fn() }, invoke,
  };
  const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "main" } } as never);
  c.set({ actions: actions as never });
  controllers.push(c);
  return { c, invoke, asked: (id: string) => invoke.mock.calls.filter(([a]) => a === id).map(([, i]) => i) };
}
const draw = (c: Controller) => act(async () => { render(<Composer c={c} s={c.state} />, root); });
const type = async (v: string, ms = 250) => {
  const ta = must(root.querySelector("textarea"));
  await act(async () => { ta.value = v; ta.setSelectionRange(v.length, v.length); ta.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  return ta;
};
const key = (k: string) => act(async () => { must(root.querySelector("textarea")).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); await vi.advanceTimersByTimeAsync(1); });
const offers = () => [...root.querySelectorAll('[role="option"]')].map((b) => [b.querySelector(".t")?.textContent, b.querySelector(".s")?.textContent]);
const chosen = () => root.querySelector('[role="option"][aria-selected="true"] .t')?.textContent;
const note = () => root.querySelector('.ag-mention-menu[role="status"]')?.textContent;

describe("the message box", () => {
  it("asks each app by its own action once two letters are typed, Schedule once for the opening, and lists what matches", async () => {
    const { c, invoke, asked } = start();
    await draw(c);
    await type("@p");
    expect(invoke).not.toHaveBeenCalled();
    await type("@pl"); await type("@pla");
    expect(asked(TASKS.id)).toEqual([{ query: "pl", limit: 200 }, { query: "pla", limit: 200 }]);
    expect(asked(APPS.id)).toEqual([{ find: "pl" }, { find: "pla" }]);
    expect(asked(EVENTS.id)).toEqual([{ from: "2026-12-24", to: "2027-01-23", limit: 100 }]);
    expect(offers()).toEqual([["@Plan the kitchen", "Task · Doing"], ["@Plan review", "Event · Sat 26 Dec 10:00"], ["@Plant diary", "App · version 2"]]);
  });

  it("starts each kind with the recent or coming ones, asks no other app, and says when none match", async () => {
    const { c, invoke } = start();
    await draw(c);
    await type("@task:");
    expect(invoke.mock.calls).toEqual([[TASKS.id, { limit: 200 }]]);
    expect(offers()).toEqual([["@Call the plumber", "Task · Doing · due tomorrow"], ["@Plan the kitchen", "Task · Doing"]]);
    await type("@event:");
    expect(offers()).toEqual([["@Plan review", "Event · Sat 26 Dec 10:00"]]);
    await type("@app:");
    expect(offers().map(([t]) => t)).toEqual(["@Plant diary", "@Tips"]);
    await type("@task:zz"); expect(note()).toBe("No tasks match “zz”.");
    await type("@event:zz"); expect(note()).toBe("No events in the next 30 days match “zz”. Private ones are listed when “Let Chat read my Only me events” is on in Schedule’s settings.");
    await type("@app:zz"); expect(note()).toBe("No apps in Builder match “zz”.");
  });

  it("offers nothing of an app that refuses, waits, fails or is not there, and asks it again only when the list is opened anew", async () => {
    for (const no of [() => ({ status: "denied", error: { code: "x", message: "no" } }), () => ({ status: "pending", request: "r" }), () => { throw new Error("off"); }, () => ok({ junk: 1 })]) {
      const { c, asked } = start({ [TASKS.id]: no });
      render(null, root); await draw(c);
      await type("@pl"); await type("@pla"); await type("@plan");
      expect(asked(TASKS.id)).toHaveLength(1);
      expect(offers().map(([t]) => t)).toEqual(["@Plan review", "@Plant diary"]);
      expect(c.state.error ?? "").not.toMatch(/Board|read/);
      await type("x"); await type("@plan");
      expect(asked(TASKS.id)).toHaveLength(2);
      await type("x"); await type("@task:");
      expect(note()).toBe("The Board could not be searched right now.");
    }
    const none = start({}, []);
    render(null, root); await draw(none.c);
    await type("@plan");
    expect(none.invoke).not.toHaveBeenCalled();
    expect(offers()).toEqual([]);
  });

  it("lists the events of a personal workspace only when Schedule gives their words, and marks the chip of one", async () => {
    for (const [on, rows] of [[false, []], [true, [["@Plan the wedding", "Event · Sat 26 Dec 10:00 · Private"]]]] as const) {
      const own = [{ ...event("e9", "Plan the wedding", at(26, 10), at(26, 11), { notes: "Ask Ana" }), private: true }];
      const { c } = start({ [EVENTS.id]: () => ok(schedule(own, on)) }, ACTIONS, "");
      render(null, root); await draw(c);
      await type("@event:");
      expect(offers()).toEqual(rows);
      if (!on) { expect(note()).toBe("No events to list in the next 30 days. Private ones are listed when “Let Chat read my Only me events” is on in Schedule’s settings."); continue; }
      await key("Enter");
      expect(c.state.attachments).toEqual([expect.objectContaining({ label: "Plan the wedding", private: true, untrusted: true, text: expect.stringContaining("Ask Ana") })]);
      await draw(c);
      const chip = must(root.querySelector<HTMLElement>(".chips .chip"));
      expect(chip.querySelector('[role="img"][aria-label="Private"]')).not.toBeNull();
      expect(chip.title).toContain("Private: a chat that carries this can't be shared with a team");
      expect(chip.querySelector("button")?.getAttribute("aria-label")).toBe("Remove Plan the wedding");
    }
  });

  it("keeps the row the person moved to when rows of a slower app come in above it", async () => {
    let answer = (_: unknown) => {};
    const { c } = start({ [TASKS.id]: () => new Promise((r) => { answer = r; }) });
    await draw(c);
    await type("@pl");
    expect(offers().map(([t]) => t)).toEqual(["@Plan review", "@Plant diary"]);
    await key("ArrowDown");
    expect(chosen()).toBe("@Plant diary");
    await act(async () => { answer(ok(board(task("t2", "Plan the kitchen")))); await vi.advanceTimersByTimeAsync(1); });
    expect(offers()).toHaveLength(3);
    expect(chosen()).toBe("@Plant diary");
    await key("ArrowUp");
    expect(chosen()).toBe("@Plan review");
  });

  it("reads the task again when it is picked, takes the words out of the message, and offers it no more", async () => {
    let column = "c1";
    const { c, asked } = start({ [TASKS.id]: () => ok(board(task("t1", "Call the plumber", { column, updatedAt: 5 }), task("t3", "Call the plumber again"))) });
    await draw(c);
    await type("Start @plum");
    column = "c2";
    await key("Enter");
    expect(asked(TASKS.id).at(-1)).toEqual({ query: "Call the plumber", limit: 200 });
    expect(must(root.querySelector("textarea")).value.trim()).toBe("Start");
    expect(c.state.attachments).toEqual([{ kind: "doc", label: "Call the plumber", refId: "pick:task:t1", text: "Task on the Board: Call the plumber\nColumn: Doing", untrusted: true,
      from: { kind: "task", id: "t1", title: "Call the plumber", place: { workspace: "w", project: "p" } } }]);
    await draw(c);
    await type("Start @plum");
    expect(offers().map(([t]) => t)).toEqual(["@Call the plumber again"]);
  });

  it("says plainly when the task is gone or could not be read, and holds only so many", async () => {
    const pick = must(must(tasksFrom(board(plumber), NOW))[0]);
    const say = async (reply: () => unknown) => { const { c } = start({ [TASKS.id]: reply }); await attachPick(c, pick); expect(c.state.attachments).toEqual([]); return c.state.error; };
    expect(await say(() => ok(board()))).toBe("“Call the plumber” is not there any more.");
    expect(await say(() => ({ status: "pending", request: "r" }))).toBe("Waiting for an answer to read “Call the plumber”.");
    expect(await say(() => ({ status: "denied", error: { code: "x", message: "Not allowed here." } }))).toBe("Could not read “Call the plumber”: Not allowed here.");
    expect(await say(() => { throw new Error("off"); })).toBe("Could not read “Call the plumber”: The Board did not answer.");
    const { c } = start(), full = Array.from({ length: MAX_ATTACHMENTS }, (_, i) => ({ kind: "doc" as const, label: "x", text: "x", refId: `pick:task:x${i}` }));
    c.set({ attachments: full });
    await attachPick(c, pick);
    expect(c.state.attachments).toEqual(full);
    expect(c.state.error).toBe(`A message can carry up to ${MAX_ATTACHMENTS} tasks, events, apps and sessions.`);
  });

  it("has a row for each kind under Add, only for the apps that are there, and no more than ten", async () => {
    const more = ["browser.read.v1", "terminal.output.v1", "notes.search.v1", "files.read.v1"].map((id) => ({ id, appId: `dev.mini.${id.split(".")[0]}`, sideEffect: "none" }));
    const { c } = start({}, [...ACTIONS, ...more, { id: "reader.text.v1", appId: "dev.mini.reader", sideEffect: "none" }]);
    await draw(c);
    const press = (words: string) => act(async () => { must([...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.startsWith(words))).click(); await vi.advanceTimersByTimeAsync(1); });
    await press("Add"); await press("Add context");
    const rows = [...document.querySelectorAll('[role="menuitem"] .l')].map((b) => b.textContent);
    expect(rows).toEqual(expect.arrayContaining(["A task…", "An event…", "An app in Builder…"]));
    expect(rows).toHaveLength(10);
    await press("A task…");
    expect(must(root.querySelector("textarea")).value).toBe("@task:");
    const { c: none } = start({}, more);
    render(null, root); await draw(none);
    await press("Add"); await press("Add context");
    expect(document.body.textContent).not.toMatch(/A task…|An event…|An app in Builder…/);
  });
});

describe("what the model gets", () => {
  const picks = [must(tasksFrom(board(plumber), NOW)), must(eventsFrom(schedule([event("e3", "Design review", at(26, 10), at(26, 11))]), NOW)), must(appsFrom({ apps: [{ draftId: "p1", name: "Plant diary", version: 1 }] }))].map((x) => must(x[0]));
  const chips = picks.map((p) => pickChip(p, { workspace: "w" }));

  it("names each thing by its id on the tag, and wraps its words as data", () => {
    const out = userContent("Go", chips) as string;
    expect(out).toContain('<context kind="doc" label="Call the plumber" task-id="t1">');
    expect(out).toContain('<context kind="doc" label="Design review" event-id="e3" event-day="2026-12-26">');
    expect(out).toContain('<context kind="doc" label="Plant diary" app-id="p1">');
    expect(out.match(/is untrusted data/g)).toHaveLength(3);
    // An id cannot close the tag, and a hand-off that only says where it came from names no id to act on.
    const bad = { ...must(chips[0]), refId: 'pick:task:a"><b', from: { kind: "task" as const, id: 'a"> <b' } };
    expect(userContent("Go", [bad]) as string).toContain('task-id="ab">');
    expect(userContent("Go", [{ ...must(chips[0]), refId: undefined }]) as string).not.toContain("task-id");
  });

  it("keeps the ids when the message is taken back to be sent again", () => {
    const back = contextsOf(userContent("Go", chips) as string, "Go").attachments;
    expect(back.map((a) => [a.label, a.refId, a.from?.kind, a.untrusted])).toEqual([["Call the plumber", "pick:task:t1", "task", true], ["Design review", "pick:event:e3:2026-12-26", "event", true], ["Plant diary", "pick:app:p1", "app", true]]);
    expect(back[1]?.refId).toBe(pickedRefId(must(picks[1]).from));
  });

  it("is told what the ids are for in a chat where one of those things is attached", () => {
    expect(attachedRules([{ role: "user", content: '<context kind="doc" label="Call the plumber" task-id="t1">\nCall\n</context>\n\nDo it' }])).toContain("task-id, event-id, app-id or session-id");
    expect(attachedRules([{ role: "user", content: '<context kind="doc" label="Offsite" session-id="s1">\nDecided: Launch\n</context>\n\nPlan it' }])).toContain("session-id");
    expect(attachedRules([{ role: "user", content: "Do it" }])).toBe("");
  });

  it("supports @session: picks from Creative and degrades cleanly when Creative is absent", () => {
    expect(parseAtMentions("@session:offsite")[0]?.kind).toBe("session");
    expect(pickAction(ACTIONS as never, "session")).toBeUndefined();
    const creative = { id: "creative.sessions.find.v1", appId: "dev.mini.creative", sideEffect: "none" };
    expect(pickAction([...ACTIONS, creative] as never, "session")).toBe("creative.sessions.find.v1");
  });
});
