// @vitest-environment happy-dom
// A project's page as people meet it, over a pretend portal: what stands at the top, each part with something in it and where its rows
// lead, a project with nothing yet, a portal that is away, one source that never answers, and what a viewer and a guest see.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MiniApiError } from "@mini/sdk";
import { ASK_ID, askValue } from "@mini/types/whoToAsk";
import { pollKey, pollPickId, pollPickValue, pollValue } from "@mini/types/teamPolls";
import { outcomeId } from "../../schedule/src/cameOfIt";
import { requestKey, requestOf } from "../../teamboard/src/forms";
import { clearPortalGetCache, setAccount } from "./portal";
import { addDays, isoDay } from "./projects";
import { forgetTeamItems } from "./sections/TeamItems";
import { forgetRoomReads } from "./teamRoom";

const fx = vi.hoisted(() => ({ request: vi.fn(), params: {} as Record<string, string>, role: "member", place: "member", workspaces: [] as unknown[], openView: vi.fn(), openItem: vi.fn(), go: vi.fn(), apps: [] as unknown[] }));
vi.stubGlobal("IntersectionObserver", undefined);
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()), appsAt: async () => fx.apps,
  mini: { context: {}, portal: { request: fx.request }, invoke: async () => ({ status: "ok", output: { events: [] } }), shared: { openItem: fx.openItem, show: () => {} }, ui: { openView: fx.openView }, onActive: () => () => {},
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [], getPrefix: async () => [] } },
}));
vi.mock("./session", () => ({ useLive: () => {}, useSession: () => ({
  account: "acct", role: fx.role, isAdmin: false, isOperator: false, badges: {}, me: { user: { id: "me", name: "Asha" }, orgs: [] }, nameOf: (id: string) => id, reloadMe: async () => {},
  people: [{ userId: "me", name: "Asha" }, { userId: "u_ben", name: "Ben" }, { userId: "u_vic", name: "Vic" }],
  org: { id: "org_1", name: "Acme", role: fx.role, workspaces: fx.workspaces }, nav: { section: "projects", params: fx.params }, go: fx.go,
}) }));
// It has the SDK in its own hands, and tests of its own.
vi.mock("./sections/DocumentReviews", () => ({ DocumentReviews: () => null }));
const { Projects } = await import("./sections/Projects");

const root = document.body.appendChild(document.createElement("div"));
let answers: Record<string, unknown> = {}, rooms: Record<string, Record<string, unknown>> = {};
const settle = async () => { for (let i = 0; i < 25; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const open = async (params: Record<string, string> = {}) => { fx.params = { project: "p1", ...params }; await act(async () => { render(<Projects />, root); }); await settle(); };
const sheet = () => { const d = document.querySelector<HTMLElement>('[role="dialog"]'); if (!d) throw new Error("no page"); return d; };
const button = (name: string | RegExp, at: ParentNode = document) => [...at.querySelectorAll<HTMLElement>('button, [role="menuitem"]')].find((b) => { const t = b.getAttribute("aria-label") ?? b.textContent ?? ""; return typeof name === "string" ? t === name : name.test(t); });
const press = async (name: string | RegExp, at?: ParentNode) => { const b = button(name, at); if (!b) throw new Error(`no ${name} in ${document.body.textContent}`); await act(async () => { b.click(); }); await settle(); };
const heads = () => [...sheet().querySelectorAll("h3")].map((x) => x.textContent);
const stand = () => sheet().querySelector('[aria-label="How it stands"]');
const rows = (label: string) => [...sheet().querySelectorAll(`ul[aria-label="${label}"] > li`)].map((li) => li.querySelector("button")?.getAttribute("aria-label") ?? li.textContent);
const tabs = () => [...sheet().querySelectorAll('[role="tab"]')].map((x) => x.textContent);
const refusal = (status: number) => Object.assign(new MiniApiError(status === 403 ? "forbidden" : status === 404 ? "not_found" : "upstream_error", "no", status), { status });

const NOW = Date.now(), DAY = 86_400_000, TODAY = isoDay();
const entry = (value: unknown, by = "me", at = NOW - DAY) => ({ value, by, seq: 1, at });
const TASKS = "/orgs/org_1/tasks", SUMMARY = "/workspaces/ws1/projects/summary";
const task = (id: string, o: object = {}) => ({ id, title: id, workspaceId: "ws1", projectId: "p1", columnName: "To do", column: "todo", labels: [], createdAt: NOW - 4 * DAY, ...o });
beforeEach(() => {
  setAccount("acct"); clearPortalGetCache(); forgetRoomReads(); forgetTeamItems(); fx.role = "member"; fx.place = "member";
  fx.apps = ["schedule", "teamboard", "builder"].map((a) => ({ id: `dev.mini.${a}`, name: a, enabled: true }));
  fx.workspaces = [{ id: "acct/ws1", name: "Design", role: "member", projects: [{ id: "acct/p1", name: "Launch", role: "member" }] }];
  rooms = {};
  answers = { [TASKS]: { tasks: [] }, [SUMMARY]: refusal(404), "/projects/p1/updates": { updates: [] }, "/projects/p1/milestones": { milestones: [] }, "/projects/p1/members": { members: [{ userId: "me", name: "Asha", role: "member" }] } };
  fx.request.mockImplementation(async (_a: string, _m: string, path: string) => {
    const at = path.split("?")[0] ?? "", said = answers[at], r = await (typeof said === "function" ? said() : said);
    if (r instanceof Error) throw r;
    if (r) return r;
    const room = /\/collab\/project\/p1\/(.+)$/.exec(decodeURIComponent(at))?.[1];
    if (room && answers["*rooms"] instanceof Error) throw answers["*rooms"];
    return at.includes("/collab/") ? { head: 1, entries: rooms[room ?? ""] ?? {} } : {};
  });
});
afterEach(async () => { render(null, root); await settle(); vi.clearAllMocks(); });

/** Work in every part of the page. */
function busy() {
  const start = NOW - 2 * DAY, q = { id: "a", by: "u_ben", asked: NOW - 3 * DAY, question: { text: "Where do we launch?", answers: ["Oslo", "Lima"], several: false } };
  answers[TASKS] = { tasks: [task("Late one", { due: addDays(TODAY, -2), assignee: "user:me", assigneeLabel: "Asha" }), task("New logo", { createdBy: { id: "u_vic", name: "Vic" } }), task("Done one", { columnName: "Done", column: "done", done: true })] };
  answers["/projects/p1/board"] = { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [] };
  answers["/projects/p1/milestones"] = { milestones: [{ id: "m1", title: "Beta", projectId: "p1", status: "open", dueDate: addDays(TODAY, 3), totalTasks: 8, doneTasks: 3 }] };
  answers["/projects/p1/members"] = { members: [{ userId: "me", name: "Asha", role: "member" }, { userId: "u_ben", name: "Ben", role: "member" }] };
  rooms = {
    "core/asked": { [pollPickId(q, "u_1")]: entry(pollPickValue(q, [1]), "u_1", q.asked + 1), [pollKey("a", "u_ben")]: entry(pollValue({ ...q, byName: "Ben", closed: { people: 1 } }), "u_ben") },
    "dev.mini.schedule/schedule": { e1: entry({ title: "Launch review", kind: "meeting", start, end: start + 36e5, host: { id: "u_ben", name: "Ben" }, attendees: [] }) },
    "dev.mini.schedule/schedule-talk": { [outcomeId("p~aaaaaaaa~u_ben", start)]: entry({ event: "e1", start, of: start, text: "Ship in two steps", at: start + 36e5, name: "Ben" }, "u_ben", start + 36e5) },
    "dev.mini.teamboard/board.requests": { [requestKey("New logo")]: entry(null) },
    "core/starters": { [ASK_ID]: entry(askValue([{ id: "topic-aaaa1111", topic: "Billing", who: { id: "u_ben", name: "Ben" } }], "Asha")) },
    "dev.mini.builder/team-apps": { "app~booker~u_ben": entry({ v: 1, name: "Room booker", by: "Ben", version: "a".repeat(64), sum: "b".repeat(64), pieces: 1, number: 1 }, "u_ben") },
  };
  // A request is kept under its task's id, which has no space in it.
  (answers[TASKS] as { tasks: { id: string }[] }).tasks[1] = { ...task("t_logo", { title: "New logo", createdBy: { id: "u_vic", name: "Vic" } }) };
  rooms["dev.mini.teamboard/board.requests"] = { [requestKey("t_logo")]: entry(requestOf("t_logo", "u_vic", { id: "form.1", name: "Design request" }, NOW - 3 * DAY), "u_vic") };
}

describe("a project where something is going on", () => {
  it("starts with how it stands, and each part after it says one thing and leads to where it is", async () => {
    busy(); await open();
    expect(stand()?.textContent).toMatch(/^(At risk|Off track)1 of 3 tasks done1 lateNext: Beta, 3 of 8 done, due in 3 daysSee late tasks$/);
    // The state is said once: at the top of Home.
    expect(sheet().textContent?.match(/At risk|Off track/g)).toHaveLength(1);
    expect(heads()).toEqual(expect.arrayContaining(["Next up", "Requests waiting", "Coming up", "Decided", "People", "Apps shared here"]));
    expect(heads().indexOf("Next up")).toBeLessThan(heads().indexOf("Requests waiting"));
    expect(heads().indexOf("Decided")).toBeLessThan(heads().indexOf("People"));

    expect(rows("Requests waiting in Launch")).toEqual(["New logo. Vic asked with Design request. Waiting 3 days. Open on the board"]);
    expect(rows("Decided in Launch")).toEqual([expect.stringMatching(/^Lima\. Where do we launch\? · Ben\. .+\. Open where it was decided$/), expect.stringMatching(/^Ship in two steps\. Launch review · Ben\. .+\. Open where it was decided$/)]);
    expect(rows("People in Launch")).toEqual(["Ben. Ask about Billing. Open their page", "Asha (you). Open their page"]);
    expect(rows("Apps shared in Launch")).toEqual([expect.stringMatching(/^Room booker\. Ben shows this to the team\. .+\. Try it in Builder$/)]);

    await press(/^Lima\./);
    expect(fx.openView).toHaveBeenLastCalledWith({ app: "core", view: "settings", params: { section: "polls", at: "poll:a:u_ben" }, context: { account: "acct", org: "org_1", workspace: "acct/ws1", project: "p1" } });
    await press(/^Ship in two steps/);
    expect(fx.openView).toHaveBeenLastCalledWith(expect.objectContaining({ app: "dev.mini.schedule", view: "main", params: { eventId: "e1", day: isoDay(new Date(NOW - 2 * DAY)) } }));
    await press(/^New logo\. Vic/);
    expect(fx.openView).toHaveBeenLastCalledWith(expect.objectContaining({ app: "dev.mini.teamboard", params: expect.objectContaining({ task: "t_logo" }) }));
    await press(/^Room booker/);
    expect(fx.openItem).toHaveBeenLastCalledWith(expect.objectContaining({ app: "dev.mini.builder", key: "app~booker~u_ben" }));
    await press(/^Ben\. Ask/);
    expect(fx.go).toHaveBeenLastCalledWith("people", { person: "u_ben", at: expect.any(String) });
  });

  it("asks for each room once, though several parts need it", async () => {
    busy(); await open();
    const asked = fx.request.mock.calls.map((c) => decodeURIComponent(String(c[2]))).filter((p) => /\/(collab\/project|milestones|board)/.test(p)).map((p) => p.split("?")[0]);
    expect(asked.filter((p, i) => asked.indexOf(p) !== i)).toEqual([]);
  });

  it("has five tabs, with the reviews from outside under More", async () => {
    await open();
    expect(tabs()).toEqual(["Home", "Overview", "Check-ins", "Milestones", "Search"]);
    await press(/^More/, sheet());
    await press("External reviews");
    expect(sheet().querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Reviews");
    await press("Home", sheet());
    expect(tabs()).toHaveLength(5);
  });
});

describe("a project with nothing yet", () => {
  it("says the first thing to do, once, and has no empty lists", async () => {
    await open();
    expect(stand()?.textContent).toBe("Nothing is planned here yet. Start with the first task.Add the first task");
    expect(heads().filter((x) => /Next up|Requests|Coming|Decided|Apps shared|Pinned/.test(x ?? ""))).toEqual([]);
    await press("Add the first task");
    expect(fx.openView).toHaveBeenCalledWith(expect.objectContaining({ app: "dev.mini.teamboard" }));
  });
});

describe("when something does not answer", () => {
  it("says what could not be checked in its own place, and reads it again on a press", async () => {
    busy(); answers["*rooms"] = refusal(502); answers["/projects/p1/milestones"] = refusal(502);
    await open();
    expect(stand()?.textContent).toContain("1 of 3 tasks done");
    expect(sheet().textContent).toMatch(/Decided.*This could not be checked\./);
    expect(rows("People in Launch")).toHaveLength(2);
    delete answers["*rooms"];
    const decided = [...sheet().querySelectorAll("section")].find((x) => x.querySelector("h3")?.textContent === "Decided");
    await act(async () => { decided?.querySelector<HTMLButtonElement>("button")?.click(); }); await settle();
    expect(rows("Decided in Launch")).toHaveLength(2);
  });
  it("one source that never answers holds back nothing else", async () => {
    busy(); answers["/projects/p1/members"] = () => new Promise(() => {}); answers["/projects/p1/milestones"] = () => new Promise(() => {});
    await open();
    expect(stand()?.textContent).toContain("1 of 3 tasks done");
    expect(rows("Decided in Launch")).toHaveLength(2);
  });
  it("with the portal away the page still stands, and offers to try again", async () => {
    answers[TASKS] = refusal(502); answers["*rooms"] = refusal(502);
    await open();
    expect(sheet().textContent).toContain("Task list unavailable.");
    expect(sheet().textContent).not.toContain("Nothing is planned here yet");
    expect(tabs()).toHaveLength(5);
  });
});

describe("whoever may only look", () => {
  it.each(["viewer", "guest"])("a %s reads the same page and is offered nothing that fails", async (role) => {
    fx.role = role;
    fx.workspaces = [{ id: "acct/ws1", name: "Design", role, projects: [{ id: "acct/p1", name: "Launch", role }] }];
    await open();
    expect(stand()?.textContent).toBe("Nothing is planned here yet.");
    render(null, root); await settle(); forgetRoomReads(); clearPortalGetCache();
    busy(); await open();
    expect(rows("Decided in Launch")).toHaveLength(2);
    expect(button(/^(Add|Post|Pin)/, stand() ?? sheet())).toBeUndefined();
    const people = [...sheet().querySelectorAll('ul[aria-label="People in Launch"] button')];
    expect(people).toHaveLength(role === "guest" ? 0 : 2);
  });
});
