// @vitest-environment happy-dom
// Team goals that count themselves from tasks, on the real App: a stand-in room and a stand-in Board that answers by project, may
// refuse, and says when tasks changed (test/two-people.integration.test.tsx runs it on a real Portal with the real Board).
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { COUNTS_KEY, TASKS_READ, type TaskRule } from "../src/core/goalTasks";
import { GOALS_LAST_KEY, goalId, newGoal, newStep, stepId, type GoalFields, type GoalValue } from "../src/core/goals";
import { Store } from "../src/store";
import { modal } from "../src/ui/ctx";
import { FakeRoom } from "./fakeRoom";
import { button, key, labHost, mountLab, press, settle } from "./labKit";

const H = vi.hoisted(() => ({ collab: undefined as unknown, on: new Map<string, Set<(e: unknown) => void>>() }));
vi.mock("@mini/sdk", async () => { const { redactWidgetOutput } = await import("@mini/types/redaction"); return { mini: {
  get collab() { return H.collab; }, audience: {}, shared: { show: () => {}, onOpen: () => () => {} }, intents: { send: async () => ({ ok: true }) }, activeInterval: () => () => {}, redactWidget: (d: unknown, p: string | undefined) => redactWidgetOutput(d, p, { surface: "dashboard" }),
  on: (t: string, f: (e: unknown) => void) => { const s = H.on.get(t) ?? new Set(); H.on.set(t, s); s.add(f); return () => { s.delete(f); }; },
} }; });

const NOW = new Date(2026, 0, 14, 10, 30), LIST = "teamboard.tasks.list.v1", PROJECTS = "teamboard.projects.list.v1";
const scopeOf = (o: { canWrite?: boolean; project?: string; ws?: string } = {}) => {
  const { canWrite = true, project, ws = "w1" } = o;
  return { kind: project ? "project" : "workspace", key: `${project ? "project" : "workspace"}:${ws}:${project ?? ""}`, account: "acct", orgId: "org", workspaceId: `acct/${ws}`, ...(project ? { projectId: project } : {}), label: { workspace: "Studio", org: "Org", ...(project ? { project: "Website" } : {}) }, role: canWrite ? "member" : "viewer", capabilities: { canRead: true, canWrite, canArrange: canWrite, isPersonal: false }, self: { id: "me", name: "Ben" } };
};
type T = { id: string; title: string; columnId: string; assignee: string | null; labels: string[]; due: string | null; updatedAt: number };
let room: FakeRoom, scope: ReturnType<typeof scopeOf>, tasks: Record<string, T[]>, names: Record<string, string>, no: Record<string, string>, reads: { action: string; input: { column?: string; limit?: number }; at?: { project?: string } }[], opened: unknown[], hasBoard: boolean, gate: Promise<void> | null;
const root = document.createElement("div");
document.body.append(root);
let store: Store | undefined;

const host = () => labHost([], {
  async actions() { return (hasBoard ? [{ id: LIST, appId: "dev.mini.teamboard", title: "List tasks", sideEffect: "none" }] : []) as never; },
  openView: (a) => { opened.push(a); },
  async invokeRead(action, input, at) {
    if (action !== LIST && action !== PROJECTS) return {};
    if ((input as { assignee?: string }).assignee) return {}; // the summary's own read of what is mine
    reads.push({ action, input: input as object, ...(at ? { at } : {}) });
    await gate;
    const p = at?.project ?? "";
    if (action === PROJECTS) { if (no.projects) throw Object.assign(new Error("no"), { code: no.projects }); return { projects: Object.entries(names).filter(([id]) => id).map(([id, name]) => ({ id, name })) }; }
    if (!hasBoard) throw Object.assign(new Error("No installed app provides it here."), { code: "not_found" });
    if (no[p]) throw Object.assign(new Error("Website is not yours"), { code: no[p] });
    const { column, limit = 200 } = input as { column?: string; limit?: number }, cols = ["todo", "doing", "done"];
    return { board: { workspace: "Studio", project: p ? names[p] : null, columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }] }, tasks: (tasks[p] ?? []).filter((t) => !column || t.columnId === column).sort((a, z) => cols.indexOf(a.columnId) - cols.indexOf(z.columnId)).slice(0, limit) };
  },
});

beforeAll(async () => { await Promise.all([import("../src/ui/Goals"), import("../src/ui/GoalPanel"), import("../src/ui/GoalDialog"), import("../src/ui/TeamDates"), import("../src/ui/Notices"), import("../src/ui/TeamToday")]); });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  H.on.clear();
  scope = scopeOf(); room = new FakeRoom(scope); tasks = { "": [], prj_1: [], prj_2: [] }; names = { "": "", prj_1: "Website", prj_2: "App" }; no = {}; reads = []; opened = []; hasBoard = true; gate = null;
  H.collab = {
    scope: () => scope, onScope: () => () => {},
    room: async (name: string) => {
      if (name !== "goals") return new Promise(() => {});
      if (room.closed) { const r = new FakeRoom(scope); r.rows = new Map(room.rows); r.seq = room.seq; r.status = "live"; room = r; }
      room.readOnly = !scope.capabilities.canWrite; return room;
    },
  };
});
afterEach(() => { vi.restoreAllMocks(); render(null, root); store?.dispose(); store = undefined; modal.value = null; (document.activeElement as HTMLElement | null)?.blur?.(); vi.useRealTimers(); });

const mount = async (mem?: Map<string, unknown>) => {
  vi.spyOn(Store.prototype, "orgWorkspace").mockReturnValue(true);
  const m = await mountLab(root, { host: host(), ...(mem ? { mem } : {}) });
  store = m.store; await settle(); return m;
};
const must = <V,>(v: V | null | undefined, what = "that"): V => { if (v === null || v === undefined) throw new Error(`no ${what}`); return v; };
const now = async (f: () => void) => { await act(async () => f()); await settle(); };
const task = (p: string, title: string, o: Partial<T> = {}) => { const t: T = { id: `tsk_${title.replace(/\W/g, "")}`, title, columnId: "todo", assignee: null, labels: [], due: null, updatedAt: Date.now() - 3_600_000, ...o }; tasks[p]?.push(t); return t; };
const goal = (k: string, f: GoalFields, by = "asha", at = Date.now() - 86_400_000) => room.put(goalId(k), newGoal(f, by === "me" ? "Ben" : "Asha", at), by, at);
const flat = (e: Element | null | undefined) => { const c = e?.cloneNode(true) as HTMLElement | undefined; for (const x of c?.querySelectorAll('[aria-hidden="true"]') ?? []) x.remove(); return (c?.textContent ?? "").replace(/\s+/g, " ").trim(); };
const card = () => root.querySelector<HTMLElement>('[data-testid="team-goals"]');
const row = (title: string) => must([...(card()?.querySelectorAll<HTMLElement>(".gl-row") ?? [])].find((r) => r.querySelector(".tt-text")?.textContent === title), title);
const says = (title: string) => [flat(row(title).querySelector(".gl-where")), flat(row(title).querySelector(".gl-meta"))];
const sheet = () => document.querySelector<HTMLElement>('[role="dialog"]');
const lists = () => [...(sheet()?.querySelectorAll("section") ?? [])].map((s) => [flat(s.querySelector("h3")), ...[...s.querySelectorAll("li")].map(flat)]);
const boardReads = () => reads.filter((r) => r.action === LIST);
/** The Portal says that something changed, a while after the last read (reads of one board keep their distance). */
const told = async (e: object = {}, type = "portal.invalidate") => {
  vi.setSystemTime(Date.now() + 3000);
  await act(async () => { for (const f of H.on.get(type) ?? []) f({ type, account: "acct", orgId: "org", scopes: ["tasks"], workspaceIds: ["w1"], projectIds: [], ...e }); await new Promise((r) => setTimeout(r, 300)); });
  await settle();
};
const tick = async (ms: number) => { vi.setSystemTime(Date.now() + ms); await now(() => { must(store).minute.value = Date.now(); }); };
const select = (label: string) => { const l = must([...(sheet()?.querySelectorAll("label") ?? [])].find((x) => x.textContent === label), label); return must(document.getElementById(l.htmlFor) as HTMLSelectElement | null, label); };
const choose = async (label: string, option: string) => { await now(() => { const s = select(label), o = must([...s.options].find((x) => x.textContent === option), option); s.value = o.value; s.dispatchEvent(new Event("change", { bubbles: true })); }); };
const box = () => must(sheet()?.querySelector<HTMLInputElement>('input[type="checkbox"]'), "the box");
const field = (name: string) => sheet()?.querySelector<HTMLInputElement>(`[name="goal-${name}"]`) ?? null;
const type = (name: string, v: string) => now(() => { const i = must(field(name), name); i.focus(); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); });
const change = async (title: string) => { await press(`More for ${title}`); await now(() => must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === "Change…")).click()); };
const project: TaskRule = { project: "prj_1" };

it("shows done of all with nothing to press, and moves by itself when the Portal says that tasks changed", async () => {
  task("prj_1", "Copy", { columnId: "done" }); const b = task("prj_1", "Pictures"); task("prj_1", "Domain", { columnId: "doing" });
  goal("a", { title: "Launch the site", tasks: project, day: "2026-01-31" });
  await mount();
  expect(says("Launch the site")).toEqual([expect.stringMatching(/^1 of 3 tasks by .*31/), "Tasks in Website"]);
  expect(row("Launch the site").querySelector(".gl-bar i")?.getAttribute("style")).toMatch(/33\.3%/);
  expect([...row("Launch the site").querySelectorAll("button, input")].map((x) => x.getAttribute("aria-label") ?? x.textContent)).toEqual(["Launch the site", "More for Launch the site"]);
  b.columnId = "done"; b.updatedAt = Date.now();
  await told({ projectIds: ["prj_1"] });
  expect(says("Launch the site")[0]).toMatch(/^2 of 3 tasks/);
  // The last one: said once, and reached until one is opened again.
  tasks.prj_1.forEach((t) => { t.columnId = "done"; });
  await told({ projectIds: ["prj_1"] });
  expect(says("Launch the site")[0]).toMatch(/^3 of 3 tasks Reached/);
  expect(store?.announce.value).toBe("Your team reached a goal: Launch the site.");
  b.columnId = "todo";
  await told({ projectIds: ["prj_1"] });
  expect(says("Launch the site")[0]).toMatch(/^2 of 3 tasks by/);
  expect(room.writes).toEqual([]); // nothing of it goes into the shared entry
});

it("reads each board once for all goals and sheets that need it, and only for word of that board", async () => {
  task("prj_1", "Copy", { labels: ["Launch"] }); task("", "Invoice");
  goal("a", { title: "All of it", tasks: project }); goal("b", { title: "The launch", tasks: { project: "prj_1", label: "launch" } }); goal("c", { title: "Studio's", tasks: {} }); goal("d", { title: "By hand", target: 5000 });
  await mount();
  expect(boardReads().map((r) => [r.at, r.input])).toEqual([[{ account: "acct", org: "org", workspace: "acct/w1", project: "prj_1" }, { limit: TASKS_READ }], [{ account: "acct", org: "org", workspace: "acct/w1" }, { limit: TASKS_READ }]]);
  expect([says("All of it")[0], says("The launch"), says("Studio's")]).toEqual(["0 of 1 task", ["0 of 1 task", "Tasks with the label “launch” in Website"], ["0 of 1 task", "Tasks in Studio"]]);
  await press("The launch"); await press("Close");
  expect(boardReads()).toHaveLength(2);
  for (const e of [{ workspaceIds: ["w2"], projectIds: ["prj_9"] }, { orgId: "other" }, { account: "else" }, { scopes: ["catalog"] }]) await told(e);
  expect(boardReads()).toHaveLength(2);
  await told({ projectIds: ["prj_1"] }); // the workspace's own board may be meant as well: the Portal names the workspace, too
  expect(boardReads()).toHaveLength(4);
  await tick(5 * 60_000);
  expect(boardReads()).toHaveLength(4);
  await tick(6 * 60_000); // nothing heard for long: one second look
  expect(boardReads()).toHaveLength(6);
});

it("reads nothing without such a goal, and nothing while the Dashboard is off screen: what it missed is read when it is back", async () => {
  goal("d", { title: "By hand", target: 5000 });
  await mount();
  expect(reads).toEqual([]);
  await now(() => goal("a", { title: "Launch the site", tasks: project }));
  expect(boardReads()).toHaveLength(1);
  task("prj_1", "Copy");
  await now(() => must(store).setHidden("test", true));
  await told({ projectIds: ["prj_1"] }); await tick(20 * 60_000);
  expect(boardReads()).toHaveLength(1);
  await now(() => must(store).setHidden("test", false));
  expect(boardReads()).toHaveLength(2);
  expect(says("Launch the site")[0]).toBe("0 of 1 task");
});

it("opens with what is left and who has it, and what changed in Done this week; each opens on its own board", async () => {
  for (let i = 1; i <= 7; i++) task("prj_1", `Left ${i}`, i === 1 ? { assignee: "Asha" } : i === 7 ? { assignee: "bot:usr_1/bot_2", due: "2026-01-20" } : {});
  task("prj_1", "Copy", { columnId: "done", assignee: "Ben" }); task("prj_1", "Old", { columnId: "done", updatedAt: Date.now() - 9 * 86_400_000 });
  goal("a", { title: "Launch the site", tasks: project });
  await mount(); await press("Launch the site");
  const [left, week] = lists();
  expect(left).toEqual(["Left", expect.stringMatching(/^Left 7 A bot, due .*20/), "Left 1 Asha", "Left 2 Nobody yet", "Left 3 Nobody yet", "Left 4 Nobody yet"]);
  expect(week).toEqual(["In Done, changed in the last 7 days", expect.stringMatching(/^Copy Ben, today at /)]);
  expect(sheet()?.textContent).not.toMatch(/usr_1|bot_2|tsk_/);
  expect([...must(sheet()).querySelectorAll("input")]).toEqual([]);
  const at = { account: "acct", org: "org", workspace: "acct/w1", project: "prj_1" };
  await press(/^Left 1/); await press("2 more on Board");
  expect(opened).toEqual([{ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_Left1" }, context: at }, { app: "dev.mini.teamboard", view: "main", params: undefined, context: at }]);
  // Finished by somebody else while the keyboard is on it: the next one takes it over.
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as never); // happy-dom lays nothing out
  must(button(/^Left 1/)).focus();
  must(tasks.prj_1.find((t) => t.title === "Left 1")).columnId = "done";
  await told({ projectIds: ["prj_1"] });
  expect(lists()[0]).not.toContain("Left 1 Asha");
  expect(document.activeElement?.textContent).toMatch(/^Left 2/);
  await key(document.activeElement ?? document.body, "Escape");
  expect(sheet()).toBeNull();
});

it("a board of the place itself opens a task without going anywhere else", async () => {
  task("", "Invoice"); goal("a", { title: "Paperwork", tasks: {} });
  await mount(); await press("Paperwork"); await press(/^Invoice/);
  expect(opened).toEqual([{ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_Invoice" } }]);
});

it.each(["forbidden", "not_found"])("a project that is not theirs to see, or is gone (%s), is one plain sentence: no count, name or title, also none from before", async (code) => {
  task("prj_1", "Secret copy", { columnId: "done" }); no.prj_1 = code;
  goal("a", { title: "Launch the site", tasks: { project: "prj_1", label: "Hush" }, day: "2026-01-10" });
  const c = { done: 7, open: 2, moreDone: false, moreOpen: false, moved: 1, at: Date.now() - 1000 };
  const { mem } = await mount(new Map<string, unknown>([[COUNTS_KEY, { v: 1, scope: scope.key, me: "me", counts: { "prj_1|hush": c } }]]));
  expect(says("Launch the site")).toEqual([expect.stringMatching(/^No number to show by /), "You can't see the tasks this goal counts, or their project was removed."]);
  expect(row("Launch the site").querySelector(".gl-bar")).toBeNull();
  await press("Launch the site");
  expect(lists()).toEqual([]);
  expect(document.body.textContent).not.toMatch(/Hush|Website|Secret|[79] tasks|was due/);
  expect(mem.get(COUNTS_KEY)).toMatchObject({ counts: {} });
  // Somebody who may change the goal chooses again; the old choice is named by nothing they could not read.
  await press("Choose other tasks…");
  expect([...select("Tasks in").options].map((o) => o.textContent)).toEqual(["Studio", "App", "Website"]);
  expect([...select("With the label").options].map((o) => o.textContent)).toEqual(["Any label", "The label it counts now"]);
  expect(sheet()?.textContent).toContain("You can't see these tasks, or their project was removed.");
});

it("takes access away in the middle: the count goes at once, here and from this device", async () => {
  task("prj_1", "Copy"); goal("a", { title: "Launch the site", tasks: project });
  const { mem } = await mount(); await press("Launch the site");
  expect(mem.get(COUNTS_KEY)).toMatchObject({ v: 1, me: "me", counts: { "prj_1|": { done: 0, open: 1 } } });
  expect(JSON.stringify(mem.get(COUNTS_KEY))).not.toMatch(/Copy|Website/);
  no.prj_1 = "forbidden"; await told({ scopes: ["tree"], workspaceIds: [], projectIds: [] });
  expect(sheet()?.textContent).not.toMatch(/Copy|Website|0 of 1/);
  expect(says("Launch the site")[0]).toBe("No number to show");
  expect(mem.get(COUNTS_KEY)).toMatchObject({ counts: {} });
  delete no.prj_1; await told({ scopes: ["tree"], workspaceIds: [], projectIds: [] });
  expect(says("Launch the site")).toEqual(["0 of 1 task", "Tasks in Website"]);
});

it("a read that fails keeps the last number with its time, tries again, and is never a 0", async () => {
  task("prj_1", "Copy", { columnId: "done" }); task("prj_1", "Pictures"); goal("a", { title: "Launch the site", tasks: project });
  const { mem } = await mount();
  no.prj_1 = "network_error"; tasks.prj_1.push({ ...tasks.prj_1[1], id: "x" }); await tick(5 * 60_000);
  await told({ projectIds: ["prj_1"] });
  expect(says("Launch the site")).toEqual(["1 of 2 tasks", expect.stringMatching(/^As last read today at 10:30/)]);
  await press("Launch the site");
  expect(sheet()?.textContent).toMatch(/As last read today at 10:30.*\. Board could not be read since\./);
  delete no.prj_1; await press("Read again");
  expect(says("Launch the site")).toEqual(["1 of 3 tasks", "Tasks in Website"]);
  await press("Close");
  // Started again without a Portal: the number this device last read, and when.
  no.prj_1 = "network_error"; render(null, root); store?.dispose();
  await mount(mem);
  expect(says("Launch the site")).toEqual(["1 of 3 tasks", expect.stringMatching(/^As last read /)]);
  const n = boardReads().length;
  await tick(60_000); expect(boardReads()).toHaveLength(n);
  delete no.prj_1; await tick(61_000);
  expect(says("Launch the site")).toEqual(["1 of 3 tasks", "Tasks in Website"]);
});

it("nothing known and nothing read: it says so, and counts nobody else's numbers", async () => {
  no.prj_1 = "timeout"; goal("a", { title: "Launch the site", tasks: project });
  const c = { done: 7, open: 2, moreDone: false, moreOpen: false, moved: 1, at: 5 };
  await mount(new Map<string, unknown>([[COUNTS_KEY, { v: 1, scope: scope.key, me: "asha", counts: { "prj_1|": c } }]]));
  expect(says("Launch the site")).toEqual(["No number to show", "The tasks could not be read. Mini tries again in a few minutes."]);
});

it("without Board there is a sentence, and nothing about tasks in the dialog of another goal", async () => {
  hasBoard = false; goal("a", { title: "Launch the site", tasks: project }); goal("d", { title: "By hand", target: 5000 });
  await mount();
  expect(says("Launch the site")).toEqual(["No number to show", "Board is not on this Mini, so the tasks can't be counted here."]);
  await change("By hand");
  expect(sheet()?.querySelector('input[type="checkbox"]')).toBeNull();
});

it("a goal is made to count itself: which board and label, what that comes to now, and only the rule is shared", async () => {
  task("", "Invoice"); task("prj_1", "Copy", { labels: ["Launch"], columnId: "done" }); task("prj_1", "Pictures", { labels: ["launch", "design"] }); task("prj_1", "Domain");
  await mount(); await now(() => { modal.value = { t: "goal-edit" }; });
  await type("title", "Launch the site"); await type("target", "20");
  await now(() => { box().focus(); box().click(); });
  expect([field("target"), field("unit")]).toEqual([null, null]);
  expect(document.activeElement).toBe(box());
  expect(sheet()?.textContent).toContain("Now: 0 of 1 task.");
  await choose("Tasks in", "Website");
  expect(sheet()?.textContent).toContain("Now: 1 of 3 tasks.");
  expect([...select("With the label").options].map((o) => o.textContent)).toEqual(["Any label", "design", "launch"]);
  await choose("With the label", "launch");
  expect(sheet()?.textContent).toContain("Now: 1 of 2 tasks.");
  await press("Add");
  expect(room.writes).toEqual([{ id: expect.stringMatching(/^goal\./), value: { title: "Launch the site", name: "Ben", born: expect.any(Number), start: 0, tasks: { project: "prj_1", label: "launch" } } }]);
  expect(JSON.stringify(room.writes)).not.toMatch(/Website|Copy|Pictures/);
  expect(says("Launch the site")).toEqual(["1 of 2 tasks", "Tasks with the label “launch” in Website"]);
});

it("from hand to tasks and back: the number moved by hand is as it was", async () => {
  task("", "Invoice", { columnId: "done" }); task("", "Letter");
  goal("a", { title: "Paperwork", target: 20_000, unit: "papers", at: 4000 }); room.put(stepId("a", "s1"), newStep(3000, "Asha"), "asha");
  await mount(); await change("Paperwork");
  await type("target", "nonsense"); await now(() => box().click()); await press("Save");
  expect(says("Paperwork")).toEqual(["1 of 2 tasks", "Tasks in Studio"]);
  expect(room.get(goalId("a"))?.value).toMatchObject({ target: 20_000, unit: "papers", start: 4000, tasks: {} });
  expect(button("One more")).toBeUndefined();
  await change("Paperwork"); await now(() => box().click());
  expect(field("target")?.value).toBe("20");
  await press("Save");
  expect(says("Paperwork")[0]).toBe("7 of 20 papers");
  expect((must(room.get(goalId("a"))).value as GoalValue).tasks).toBeUndefined();
  expect(button("One more")).toBeDefined();
});

it("a goal that somebody makes count itself takes no step by hand, and a number that was being typed is not lost without a word", async () => {
  goal("a", { title: "Paperwork", target: 20_000 }); goal("b", { title: "Letters", target: 20_000 });
  await mount(); await press("Paperwork"); await type("to", "7");
  // Their change lands with the press: the room has it, the page has not drawn it yet.
  const itself = (k: string, title: string) => ({ id: goalId(k), value: newGoal({ title, target: 20_000, tasks: {} }, "Asha", Date.now()), by: "asha", at: Date.now(), seq: 99 });
  room.rows.set(goalId("a"), itself("a", "Paperwork"));
  await press("Save");
  expect(store?.toastText.value).toBe("Someone just made this goal count itself from tasks, so your number was not saved.");
  expect(sheet()?.textContent).toContain("It counts itself from tasks on Board");
  await press("Close");
  // The same for "One more" on the card: why is said on the goal, which stays.
  const b = must([...row("Letters").querySelectorAll("button")].find((x) => x.textContent === "One more"));
  room.rows.set(goalId("b"), itself("b", "Letters"));
  await now(() => b.click());
  expect(row("Letters").querySelector('[role="alert"]')?.textContent).toBe("This goal counts itself from tasks on Board now, so nothing was added by hand.");
  expect(room.writes).toEqual([]);
});

it("a label nobody uses, and a board without tasks, are no tasks yet and not a goal reached", async () => {
  task("", "Invoice"); goal("a", { title: "Later", tasks: { label: "Someday" } }); goal("b", { title: "Empty", tasks: { project: "prj_2" } });
  await mount();
  expect([says("Later"), says("Empty")]).toEqual([["No tasks yet", "Tasks with the label “Someday” in Studio"], ["No tasks yet", "Tasks in App"]]);
  expect(row("Later").hasAttribute("data-reached")).toBe(false);
  await press("Later");
  expect(lists()).toEqual([["Left"]]);
  expect(sheet()?.textContent).toContain("No task has the label “Someday” yet.");
});

it("a renamed project shows its new name, and the goal goes on counting", async () => {
  task("prj_1", "Copy"); goal("a", { title: "Launch the site", tasks: project });
  await mount(); names.prj_1 = "Web shop";
  await told({ scopes: ["tree"], workspaceIds: [], projectIds: [] });
  expect(says("Launch the site")).toEqual(["0 of 1 task", "Tasks in Web shop"]);
});

it("a board with more tasks than one read returns is read by column, and says at least where a column is cut", async () => {
  for (let i = 0; i < TASKS_READ; i++) task("prj_1", `Open ${i}`);
  for (let i = 0; i < 40; i++) task("prj_1", `Done ${i}`, { columnId: "done" });
  goal("a", { title: "Clear the list", tasks: project });
  await mount();
  expect(boardReads().map((r) => r.input.column)).toEqual([undefined, "todo", "doing", "done"]);
  expect(says("Clear the list")[0]).toBe("40 of more than 540 tasks");
  await press("Clear the list");
  expect(button("More on Board")).toBeDefined();
});

it("in a project the goal follows that project's board, and no other is offered", async () => {
  scope = scopeOf({ project: "prj_1" }); room = new FakeRoom(scope);
  task("prj_1", "Copy"); goal("a", { title: "Launch the site", tasks: {} });
  await mount();
  expect(says("Launch the site")).toEqual(["0 of 1 task", "Tasks in Website"]);
  expect(boardReads()[0].at).toMatchObject({ project: "prj_1" });
  await change("Launch the site");
  expect([...must(sheet()).querySelectorAll("label")].map((l) => l.textContent)).not.toContain("Tasks in");
  expect(reads.filter((r) => r.action === PROJECTS)).toEqual([]);
  await told({ projectIds: ["prj_2"] }); expect(boardReads()).toHaveLength(1);
  await told({ projectIds: ["prj_1"] }); expect(boardReads()).toHaveLength(2);
});

it("a viewer reads the count and the tasks, and is offered nothing that they can't do", async () => {
  scope = scopeOf({ canWrite: false }); room = new FakeRoom(scope);
  task("prj_1", "Copy", { assignee: "Asha" }); goal("a", { title: "Launch the site", tasks: project }); goal("b", { title: "Hidden", tasks: { project: "prj_2" } }); no.prj_2 = "forbidden";
  await mount();
  expect(says("Launch the site")[0]).toBe("0 of 1 task");
  expect(button("More for Launch the site")).toBeUndefined();
  await press("Launch the site"); expect(lists()[0]).toEqual(["Left", "Copy Asha"]); await press("Close");
  await press("Hidden"); expect(button("Choose other tasks…")).toBeUndefined();
});

it("an answer for a team the person has left is not used", async () => {
  let go = () => {}; gate = new Promise((r) => { go = r; });
  task("prj_1", "Copy"); goal("a", { title: "Launch the site", tasks: project });
  const { mem } = await mount();
  expect(says("Launch the site")).toEqual(["Counting…", "Reading the tasks on Board"]);
  scope = scopeOf({ ws: "w2" }); room = new FakeRoom(scope);
  await now(() => must(store).setHidden("test", true)); await now(() => must(store).setHidden("test", false));
  go(); await settle();
  expect(card()).toBeNull();
  expect(mem.has(COUNTS_KEY)).toBe(false);
});

it("two windows: a goal changed elsewhere to other tasks counts those here at once", async () => {
  task("prj_1", "Copy"); task("prj_2", "Icon", { columnId: "done" }); goal("a", { title: "Launch the site", tasks: project });
  const { mem } = await mount();
  await now(() => goal("a", { title: "Launch the site", tasks: { project: "prj_2" } }, "me"));
  expect(says("Launch the site")).toEqual([expect.stringMatching(/^1 of 1 task Reached/), "Tasks in App"]);
  expect(Object.keys((mem.get(COUNTS_KEY) as { counts: object }).counts)).toEqual(["prj_2|"]);
  expect(mem.has(GOALS_LAST_KEY)).toBe(true);
});

it("long and foreign words stay whole and in their own direction", async () => {
  const long = `${"Donaudampfschifffahrt".repeat(4)} שלום`;
  task("prj_1", long, { assignee: long }); goal("a", { title: "Launch the site", tasks: project });
  await mount(); await press("Launch the site");
  const line = must(sheet()?.querySelector(".gt-line"));
  expect([line.querySelector(".wu-line-t")?.textContent, line.querySelector(".wu-line-t")?.getAttribute("dir"), line.querySelector(".gt-note")?.getAttribute("dir")]).toEqual([long, "auto", "auto"]);
});
