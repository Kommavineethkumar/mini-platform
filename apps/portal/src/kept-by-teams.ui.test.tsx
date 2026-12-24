// @vitest-environment happy-dom
// Everything the teams keep, in Library › Shared, the way there from Home, and what a project's Search finds of it, over a pretend portal.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MiniApiError } from "@mini/sdk";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import type { ProjectRow } from "./projects";

const fx = vi.hoisted(() => ({
  request: vi.fn(), search: vi.fn(), appsAt: vi.fn(), openItem: vi.fn(), go: vi.fn(), params: {} as Record<string, string>, account: "acct",
  workspaces: [] as { id: string; name: string; role: string; projects: { id: string; name: string; role: string }[] }[],
}));
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()), appsAt: fx.appsAt,
  mini: { portal: { request: fx.request }, shared: { openItem: fx.openItem }, onActive: () => () => {}, ui: { toast: vi.fn() } },
}));
vi.mock("./portal", async (orig) => ({ ...(await orig<typeof import("./portal")>()), projectSearch: fx.search, snapshots: async () => [] }));
vi.mock("./session", async (orig) => ({ ...(await orig<typeof import("./session")>()), useLive: () => {}, useSession: () => ({
  account: fx.account, role: "member", isOperator: false, me: { user: { id: "acct/me", name: "Asha" } }, nameOf: (id: string) => id, go: fx.go, nav: { section: "shared", params: fx.params },
  org: { id: "org_1", name: "Acme", workspaces: fx.workspaces },
}) }));
const { ProjectItems, WithYourTeams, forgetTeamItems } = await import("./sections/TeamItems");
const { Shared } = await import("./sections/Shared");
const { ProjectSearch } = await import("./sections/ProjectSearch");

vi.stubGlobal("IntersectionObserver", class { constructor(private cb: (all: { isIntersecting: boolean }[]) => void) {} observe() { queueMicrotask(() => this.cb([{ isIntersecting: true }])); } disconnect() {} });

const CANVAS = "dev.mini.canvas", NOTES = "dev.mini.notes", FILES = "dev.mini.files";
const HOUR = 3_600_000, DAY = 24 * HOUR;
type Entry = readonly [string, { value: unknown; seq: number }];
const shelf = (app: string, key: string, o: object = {}): Entry => [discussionEntryId(app, key), { seq: 1, value: { v: 1, app, key, title: key, by: "priya", byName: "Priya", at: Date.now() - DAY, pos: 0, ...o } }];
const talk = (app: string, key: string, o: object = {}): Entry => [discussionEntryId(app, key), { seq: 1, value: { v: 1, app, key, title: key, conversation: "c1", count: 3, lastSeq: 3, lastAt: Date.now() - 2 * HOUR, lastBy: "priya", lastByName: "Priya", ...o } }];

let rooms: Record<string, Entry[] | Error> = {};
const root = document.body.appendChild(document.createElement("div"));
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const draw = async (what: Parameters<typeof render>[0]) => { await act(async () => { render(what, root); }); await settle(); };
const button = (name: string | RegExp) => [...root.querySelectorAll("button")].find((b) => { const n = b.getAttribute("aria-label") ?? b.textContent ?? ""; return typeof name === "string" ? n === name : name.test(n); });
const press = async (name: string | RegExp) => { const b = button(name); if (!b) throw new Error(`no ${name} in ${root.textContent}`); await act(async () => { b.click(); }); await settle(); };
const type = async (value: string) => {
  const el = root.querySelector<HTMLInputElement>("input:not([type=checkbox])");
  if (!el) throw new Error("no search box");
  await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await settle();
};
const reads = () => fx.request.mock.calls.map((c) => String(c[2])).filter((p) => p.includes("/collab/"));
/** What is listed, under the title of each group. */
const groups = () => Object.fromEntries([...root.querySelectorAll("section")].map((s) => [s.querySelector("h3")?.textContent, [...s.querySelectorAll(".pt-team-main > .ell:first-child")].map((e) => e.textContent)]));

beforeEach(() => {
  forgetTeamItems(); rooms = {}; fx.params = {}; fx.account = "acct";
  fx.workspaces = [{ id: "acct/ws1", name: "Design", role: "member", projects: [{ id: "acct/p1", name: "Launch", role: "" }] }, { id: "acct/ws2", name: "Ops", role: "member", projects: [] }];
  fx.request.mockImplementation(async (_a: string, _m: string, path: string) => {
    const r = rooms[path.replace("/orgs/org_1/collab/", "")] ?? [];
    if (r instanceof Error) throw r;
    return { head: 1, entries: Object.fromEntries(r) };
  });
  fx.appsAt.mockResolvedValue([[CANVAS, "Canvas"], [NOTES, "Notes"], [FILES, "Files"]].map(([id, name]) => ({ id, name, enabled: true })));
});
afterEach(() => { render(null, root); vi.clearAllMocks(); });

describe("Kept by teams", () => {
  const show = async () => { fx.params = { tab: "kept" }; await draw(h(Shared, {})); };

  it("reads nothing until it is chosen, then lists everything under the name of its place, however old, and opens it there", async () => {
    rooms = { "workspace/ws1/core/shelf": [shelf(CANVAS, "roadmap", { at: Date.now() - 90 * DAY })], "project/p1/core/items": [talk(NOTES, "brief")], "workspace/ws2/core/shelf": [shelf(FILES, "rota")] };
    await draw(h(Shared, {}));
    expect(reads()).toEqual([]);
    expect([...root.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).toEqual(["Shared snapshots", "Kept by teams", "Partner review", "Team skills"]);
    await press("Kept by teams");
    expect(groups()).toEqual({ Design: ["roadmap"], "Design › Launch": ["brief"], Ops: ["rota"] });
    expect(reads()).toHaveLength(6);
    await press(/^brief\. Notes\. 3 comments, last from Priya\./);
    expect(fx.openItem.mock.calls).toEqual([[{ app: NOTES, key: "brief", context: { account: "acct", org: "org_1", workspace: "acct/ws1", project: "p1" } }]]);
  });

  it("finds by title, note, app or place, and says when nothing matches", async () => {
    rooms = { "workspace/ws1/core/shelf": [shelf(CANVAS, "roadmap", { note: "Dates and owners" }), shelf(NOTES, "minutes")], "project/p1/core/shelf": [shelf(NOTES, "brief")] };
    await show();
    await type("owners"); expect(groups()).toEqual({ Design: ["roadmap"] });
    await type("notes launch"); expect(groups()).toEqual({ "Design › Launch": ["brief"] });
    await type("nothing like it"); expect(groups()).toEqual({});
    expect(root.textContent).toContain("Nothing matches");
    await press("Show everything");
    expect(Object.keys(groups())).toEqual(["Design", "Design › Launch"]);
  });

  it("shows the things of one app over every place, five of a place before all", async () => {
    rooms = { "workspace/ws1/core/shelf": [1, 2, 3, 4, 5, 6].map((n) => shelf(CANVAS, `c${n}`, { pos: n })), "workspace/ws2/core/shelf": [shelf(NOTES, "n1", { pos: 1 }), shelf(FILES, "f1", { pos: 2 })] };
    await show();
    expect(groups().Design).toEqual(["c1", "c2", "c3", "c4", "c5"]);
    await press("Show all (6)");
    expect(groups().Design).toHaveLength(6);
    await press(/^Notes\d*$/);
    expect(groups()).toEqual({ Ops: ["n1"] });
    await type("c1");
    expect(root.textContent).toContain("Nothing matches");
    expect(button(/^Notes\d*$/)?.getAttribute("aria-pressed")).toBe("true");
  });

  it("says how things get here when nothing is kept, and never says so when it could not look", async () => {
    await show();
    expect(root.textContent).toContain("Nothing kept yet");
    render(null, root); forgetTeamItems();
    rooms = { "workspace/ws1/core/shelf": new Error("offline") };
    await show();
    expect(root.textContent).not.toContain("Nothing kept yet");
    expect(root.querySelector('p[role="status"]')?.textContent).toBe("Some workspaces and projects could not be checked. Try again");
    rooms = { "workspace/ws1/core/shelf": [shelf(CANVAS, "roadmap")] };
    await press("Try again");
    expect(groups()).toEqual({ Design: ["roadmap"] });
  });

  it("draws a teammate's words as text, and leaves out what is not wholly right", async () => {
    rooms["workspace/ws1/core/shelf"] = [shelf(CANVAS, "x", { title: "<img src=x>", note: "<b>now</b>" }), shelf(CANVAS, "y", { title: "comments:dev.mini.vault:secret" }), shelf(CANVAS, "z", { pos: "1" })];
    await show();
    expect(groups()).toEqual({ Design: ["<img src=x>"] });
    expect(root.querySelector('img[src="x"], b')).toBeNull();
    expect(root.textContent).not.toMatch(/comments:|dev\.mini/);
  });

  it("says when there are more places than it reads, and is no choice for someone in none", async () => {
    fx.workspaces = Array.from({ length: 30 }, (_, n) => ({ id: `w${n}`, name: `Team ${n}`, role: "member", projects: [] }));
    await show();
    await vi.waitFor(() => expect(root.textContent).toContain("These are from the first 24 of your 30 workspaces and projects."));
    expect(reads()).toHaveLength(48);
    render(null, root);
    fx.workspaces = []; fx.params = {};
    await draw(h(Shared, {}));
    expect(button("Kept by teams")).toBeUndefined();
  });

  it("shows nothing of one account under another", async () => {
    rooms["workspace/ws1/core/shelf"] = [shelf(CANVAS, "roadmap")];
    await show();
    fx.account = "other"; rooms = {};
    await show();
    expect(groups()).toEqual({});
  });
});

it("leads there from Home only when Home leaves something out", async () => {
  rooms["workspace/ws1/core/shelf"] = [shelf(CANVAS, "roadmap")];
  await draw(h(WithYourTeams, {}));
  expect(groups()).toEqual({ "With your teams": ["roadmap"] });
  expect(button(/^See all/)).toBeUndefined();
  render(null, root); forgetTeamItems();
  rooms["workspace/ws1/core/shelf"] = [shelf(CANVAS, "roadmap"), shelf(CANVAS, "ancient", { at: Date.now() - 40 * DAY })];
  await draw(h(WithYourTeams, {}));
  expect(groups()).toEqual({ "With your teams": ["roadmap"] });
  await press(/^See all/);
  expect(fx.go).toHaveBeenCalledWith("shared", { tab: "kept" });
});

describe("a project's Search", () => {
  const P = "project/p1/core/shelf", W = "What we are working from";
  const show = () => draw(h(ProjectSearch, { projectId: "acct/p1", projectName: "Launch" }));
  const project = { id: "p1", name: "Launch", workspaceId: "ws1", workspaceName: "Design" };
  const none = { project, query: "plan", results: [], total: 0, truncated: false };

  it("reads once something is typed, shows what matches by title or note, and opens it, with nothing to pick for the Agent", async () => {
    rooms[P] = [shelf(CANVAS, "plan", { title: "Launch plan", pos: 1 }), shelf(NOTES, "brief", { note: "The plan in words", pos: 2 }), shelf(FILES, "budget", { pos: 3 })];
    await show();
    expect(reads()).toEqual([]);
    await type("plan");
    expect(groups()).toEqual({ [W]: ["Launch plan", "brief"] });
    expect(root.querySelector('input[type="checkbox"]')).toBeNull();
    await press(/^Launch plan\. Canvas\./);
    expect(fx.openItem).toHaveBeenCalledWith({ app: CANVAS, key: "plan", context: { account: "acct", org: "org_1", workspace: "acct/ws1", project: "p1" } });
    fx.search.mockResolvedValue(none);
    await press("Search");
    expect(root.textContent).toContain("Nothing else found");
    await type("");
    expect(groups()).toEqual({});
    await type("budget");
    expect(groups()).toEqual({ [W]: ["budget"] });
    expect(reads()).toHaveLength(2);
  });

  it("uses what the project's Home has read, and shows five", async () => {
    rooms[P] = [1, 2, 3, 4, 5, 6, 7].map((n) => shelf(CANVAS, `plan ${n}`, { pos: n }));
    await draw(h(ProjectItems, { row: { projectId: "acct/p1", workspaceId: "acct/ws1", name: "Launch", status: "active" } as ProjectRow }));
    render(null, root);
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(Date.now() + 10 * 60_000);
    try {
      fx.request.mockClear();
      await show(); await type("plan");
      expect(groups()[W]).toHaveLength(5);
      expect(root.querySelector("h3")?.nextElementSibling?.textContent).toBe("5 of 7");
      expect(reads()).toEqual([]);
    } finally { vi.useRealTimers(); }
  });

  it("says when it could not look, and shows nothing of a project one can no longer open", async () => {
    rooms[P] = new Error("offline");
    await show(); await type("plan");
    expect(root.querySelector('p[role="status"]')?.textContent).toBe("This could not be checked. Try again");
    rooms[P] = [shelf(CANVAS, "plan")];
    await press("Try again");
    expect(groups()).toEqual({ [W]: ["plan"] });
    fx.search.mockRejectedValueOnce(Object.assign(new MiniApiError("not_found", "no"), { status: 404 }));
    await press("Search");
    expect(root.textContent).toContain("You no longer have access to this project.");
    expect(groups()).toEqual({});
    await type("pla");
    expect(groups()).toEqual({});
    fx.search.mockResolvedValue({ ...none, query: "pla" });
    await press("Search");
    expect(groups()).toEqual({ [W]: ["plan"] });
  });
});
