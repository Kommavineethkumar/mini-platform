// @vitest-environment happy-dom
// What the team is working from, over a pretend portal: on a project's Home, and across every place on Portal's Home.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MiniApiError } from "@mini/sdk";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import type { ProjectRow } from "./projects";

const fx = vi.hoisted(() => ({
  request: vi.fn(), appsAt: vi.fn(), openItem: vi.fn(), active: new Set<(on: boolean) => void>(), role: "member",
  workspaces: [] as { id: string; name: string; role: string; projects: { id: string; name: string; role: string }[] }[],
}));
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()), appsAt: fx.appsAt,
  mini: { portal: { request: fx.request }, shared: { openItem: fx.openItem }, onActive: (f: (on: boolean) => void) => { fx.active.add(f); f(true); return () => { fx.active.delete(f); }; } },
}));
vi.mock("./session", () => ({ useSession: () => ({
  account: "acct", role: "member", isOperator: false, me: { user: { id: "acct/me", name: "Asha" } }, nameOf: (id: string) => id, org: { id: "org_1", name: "Acme", workspaces: fx.workspaces },
}) }));
const { ProjectItems, WithYourTeams, forgetTeamItems } = await import("./sections/TeamItems");

// The list comes into view when the test says so.
let sight: (() => void)[] = [];
vi.stubGlobal("IntersectionObserver", class {
  constructor(private cb: (all: { isIntersecting: boolean }[]) => void) {}
  observe() { sight.push(() => this.cb([{ isIntersecting: true }])); }
  disconnect() {}
});

const CANVAS = "dev.mini.canvas", NOTES = "dev.mini.notes", FILES = "dev.mini.files";
const HOUR = 3_600_000, DAY = 24 * HOUR;
type Entry = readonly [string, { value: unknown; seq: number }];
const shelf = (app: string, key: string, o: object = {}): Entry => [discussionEntryId(app, key), { seq: 1, value: { v: 1, app, key, title: key, by: "priya", byName: "Priya", at: Date.now() - DAY, pos: 0, ...o } }];
const talk = (app: string, key: string, o: object = {}): Entry => [discussionEntryId(app, key), { seq: 1, value: { v: 1, app, key, title: key, conversation: "c1", count: 3, lastSeq: 3, lastAt: Date.now() - 2 * HOUR, lastBy: "priya", lastByName: "Priya", ...o } }];
const withMe = () => ({ with: { to: "me", toName: "Asha", by: "sara", byName: "Sara", at: Date.now() - HOUR } });

let rooms: Record<string, Entry[] | Error> = {};
const root = document.body.appendChild(document.createElement("div"));
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const button = (name: string | RegExp) => [...root.querySelectorAll("button")].find((b) => { const n = b.getAttribute("aria-label") ?? b.textContent ?? ""; return typeof name === "string" ? n === name : name.test(n); });
const press = async (name: string | RegExp) => { const b = button(name); if (!b) throw new Error(`no ${name} in ${root.textContent}`); await act(async () => { b.click(); }); await settle(); };
const titles = () => [...root.querySelectorAll("ul.portal-list > li")].map((l) => l.querySelector(".pt-team-main > .ell")?.textContent);
const line = (n = 0) => root.querySelectorAll("ul.portal-list > li")[n]?.querySelector(".muted.ell")?.textContent;
const reads = () => fx.request.mock.calls.map((c) => String(c[2]).replace("/orgs/org_1/collab/", ""));
const tree = async () => { await act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["tree"] } })); }); await settle(); };
const showAgain = async () => { await act(async () => { for (const f of [...fx.active]) { f(false); f(true); } }); await settle(); };

beforeEach(() => {
  forgetTeamItems(); rooms = {}; sight = [];
  fx.workspaces = [{ id: "acct/ws1", name: "Design", role: "member", projects: [{ id: "acct/p1", name: "Launch", role: "" }] }];
  fx.request.mockImplementation(async (_a: string, _m: string, path: string) => {
    const r = rooms[path.replace("/orgs/org_1/collab/", "")] ?? [];
    if (r instanceof Error) throw r;
    return { head: 1, entries: Object.fromEntries(r) };
  });
  fx.appsAt.mockResolvedValue([[CANVAS, "Canvas"], [NOTES, "Notes"], [FILES, "Files"]].map(([id, name]) => ({ id, name, enabled: true })));
});
afterEach(() => { render(null, root); vi.useRealTimers(); vi.clearAllMocks(); });

describe("on a project's Home", () => {
  const P = "project/p1/core";
  const row = (o: Partial<ProjectRow> = {}) => ({ projectId: "acct/p1", workspaceId: "acct/ws1", name: "Launch", status: "active", ...o }) as ProjectRow;
  const show = async (o?: Partial<ProjectRow>) => { await act(async () => { render(h(ProjectItems, { row: row(o) }), root); }); await settle(); };

  it("lists each thing once with its app and one fact, and opens it in this project", async () => {
    rooms = { [`${P}/shelf`]: [shelf(CANVAS, "plan", { title: "Launch plan", note: "Start here" })], [`${P}/items`]: [talk(CANVAS, "plan"), talk(NOTES, "brief", { title: "Brief", ...withMe() })] };
    await show();
    expect(root.querySelector("h3")?.textContent).toBe("What we are working from");
    expect(titles()).toEqual(["Brief", "Launch plan"]);
    expect([line(0), line(1)]).toEqual(["Notes · With you, from Sara", "Canvas · Start here"]);
    expect(root.querySelectorAll(".pt-team-end")[0]?.textContent).toBe("With you1 h ago");
    expect(root.querySelectorAll(".pt-team-end")[1]?.textContent).toBe("2 h ago");
    expect(root.querySelectorAll("img.pt-appicon")).toHaveLength(2);
    expect(root.querySelector(".mini-chips")).toBeNull();
    await press("Launch plan. Canvas. Start here. 2 h ago. Open in Canvas");
    expect(fx.openItem.mock.calls).toEqual([[{ app: CANVAS, key: "plan", context: { account: "acct", org: "org_1", workspace: "acct/ws1", project: "p1" } }]]);
    expect(reads().sort()).toEqual([`${P}/items`, `${P}/shelf`]);
  });

  it("says that an app is missing or off here, and does not let it be pressed", async () => {
    rooms[`${P}/shelf`] = [shelf(CANVAS, "a", { pos: 1 }), shelf(NOTES, "b", { pos: 2 }), shelf("com.acme.crm", "c", { pos: 3 })];
    fx.appsAt.mockResolvedValue([{ id: CANVAS, name: "Canvas", enabled: false }, { id: NOTES, name: "Notes" }]);
    await show();
    expect([line(0), line(1), line(2)]).toEqual(["Canvas is turned off in this project", "Notes · Kept by Priya", "Crm is not installed in this project"]);
    expect(root.querySelectorAll("li button")).toHaveLength(1);
  });

  it("can still be opened when the apps could not be asked", async () => {
    rooms[`${P}/shelf`] = [shelf(CANVAS, "a")];
    fx.appsAt.mockRejectedValue(new Error("offline"));
    await show();
    expect(button(/^a\. Canvas\. Kept by Priya\./)).toBeDefined();
  });

  it("tells someone who may write how things get here, and shows nothing to anyone else or in a closed project", async () => {
    await show();
    expect(root.querySelector("p")?.textContent).toBe("Keep a board, note or file for the team from its own menu and it shows up here.");
    expect(fx.appsAt).not.toHaveBeenCalled();
    render(null, root);
    await show({ status: "archived" });
    expect(root.textContent).toBe("");
    render(null, root);
    fx.workspaces = [{ id: "ws1", name: "Design", role: "viewer", projects: [{ id: "p1", name: "Launch", role: "viewer" }] }];
    await show();
    expect(root.textContent).toBe("");
  });

  it("says what could not be checked and tries it again, but takes a portal without these rooms, or a refusal, as nothing here", async () => {
    rooms = { [`${P}/shelf`]: new Error("offline"), [`${P}/items`]: [talk(CANVAS, "plan")] };
    await show();
    expect(titles()).toEqual(["plan"]);
    expect(root.querySelector('[role="status"]')?.textContent).toContain("Some of this could not be checked.");
    rooms[`${P}/shelf`] = [shelf(NOTES, "brief")];
    await press("Try again");
    expect(titles()).toEqual(["brief", "plan"]);
    expect(root.querySelector('[role="status"]')).toBeNull();
    // What is on show stays when a later read fails.
    rooms = { [`${P}/shelf`]: new Error("offline"), [`${P}/items`]: new Error("offline") };
    await tree();
    expect(titles()).toEqual(["brief", "plan"]);
    expect(root.textContent).toContain("Some of this could not be checked.");
    rooms = { [`${P}/shelf`]: Object.assign(new MiniApiError("not_found", "no route"), { status: 404 }), [`${P}/items`]: Object.assign(new MiniApiError("forbidden", "no"), { status: 403 }) };
    await tree();
    expect(titles()).toEqual([]);
    expect(root.querySelector('[role="status"]')).toBeNull();
  });

  it("draws a teammate's words as text", async () => {
    rooms[`${P}/shelf`] = [shelf(CANVAS, "x", { title: "<img src=x>", note: "<b>now</b>" }), shelf(CANVAS, "y", { title: "comments:dev.mini.vault:secret" })];
    await show();
    expect(titles()).toEqual(["<img src=x>"]);
    expect(root.querySelector('img[src="x"], b')).toBeNull();
    expect(root.textContent).not.toMatch(/comments:|dev\.mini/);
  });

  it("shows five, then all, and filters a long mixed list by app", async () => {
    rooms[`${P}/shelf`] = [...[1, 2, 3, 4, 5].map((n) => shelf(CANVAS, `c${n}`, { pos: n })), ...[6, 7].map((n) => shelf(NOTES, `n${n}`, { pos: n })), shelf(FILES, "f8", { pos: 8 })];
    await show();
    expect(titles()).toEqual(["c1", "c2", "c3", "c4", "c5"]);
    const chips = () => [...root.querySelectorAll(".mini-chips button")].map((b) => `${b.querySelector(".mini-chip-t")?.textContent}${b.getAttribute("aria-pressed") === "true" ? "*" : ""}`);
    expect(chips()).toEqual(["All*", "Canvas", "Notes", "Files"]);
    await press("Show all (8)");
    expect(titles()).toHaveLength(8);
    await press(/^Notes\d*$/);
    expect(titles()).toEqual(["n6", "n7"]);
    expect(chips()).toEqual(["All", "Canvas", "Notes*", "Files"]);
    await press(/^Notes\d*$/);
    expect(titles()).toHaveLength(8);
  });

  it("reads again on a change to the organisation, and when it is looked at after more than a minute", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    rooms[`${P}/shelf`] = [shelf(CANVAS, "plan")];
    await show();
    expect(reads()).toHaveLength(2);
    await showAgain();
    render(null, root);
    await show();
    expect(titles()).toEqual(["plan"]);
    expect(reads()).toHaveLength(2);
    await tree();
    expect(reads()).toHaveLength(4);
    vi.setSystemTime(Date.now() + 61_000);
    rooms[`${P}/shelf`] = [shelf(CANVAS, "next")];
    await showAgain();
    expect(titles()).toEqual(["next"]);
    expect(reads()).toHaveLength(6);
  });
});

describe("on Portal's Home", () => {
  const scrollTo = async () => { await act(async () => { for (const f of sight.splice(0)) f(); }); await settle(); };
  const paint = async () => { await act(async () => { render(h(WithYourTeams, {}), root); }); await settle(); };
  const show = async () => { await paint(); await scrollTo(); };

  it("reads nothing before it is nearly on screen, and draws nothing when there is nothing", async () => {
    await paint();
    expect(reads()).toEqual([]);
    await scrollTo();
    expect(reads()).toHaveLength(4);
    expect(root.innerHTML).toBe("");
  });

  it("puts what is with me first, then the newest, each with its place, and leaves out what is old", async () => {
    rooms = {
      "workspace/ws1/core/shelf": [shelf(CANVAS, "roadmap"), shelf(CANVAS, "ancient", { at: Date.now() - 20 * DAY })],
      "project/p1/core/items": [talk(NOTES, "brief"), talk(FILES, "budget", { ...withMe(), lastAt: Date.now() - 30 * DAY })],
    };
    await show();
    expect(root.querySelector("h3")?.nextElementSibling?.textContent).toBe("1 with you");
    expect(titles()).toEqual(["budget", "brief", "roadmap"]);
    expect([line(0), line(1), line(2)]).toEqual(["Files · With you, from Sara · Design › Launch", "Notes · 3 comments, last from Priya · Design › Launch", "Canvas · Kept by Priya · Design"]);
    await press(/^roadmap\./);
    expect(fx.openItem).toHaveBeenCalledWith({ app: CANVAS, key: "roadmap", context: { account: "acct", org: "org_1", workspace: "acct/ws1" } });
  });

  it("says the place once when it is the same for all", async () => {
    rooms["project/p1/core/items"] = [talk(NOTES, "brief"), talk(NOTES, "plan")];
    await show();
    expect(root.querySelector("h3")?.nextElementSibling?.textContent).toBe("Design › Launch");
    expect(line()).toBe("Notes · 3 comments, last from Priya");
  });

  it("skips a place that fails, says so, and asks only that one again", async () => {
    rooms = { "workspace/ws1/core/shelf": [shelf(CANVAS, "roadmap")], "project/p1/core/items": new Error("offline") };
    await show();
    expect(titles()).toEqual(["roadmap"]);
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Some workspaces and projects could not be checked. Try again");
    fx.request.mockClear();
    rooms["project/p1/core/items"] = [talk(NOTES, "brief")];
    await press("Try again");
    expect(reads().every((r) => r.startsWith("project/p1/"))).toBe(true);
    expect(titles()).toEqual(["brief", "roadmap"]);
    expect(root.querySelector('[role="status"]')).toBeNull();
  });

  it("reads 24 places at most, four at a time, and says that there are more", async () => {
    fx.workspaces = Array.from({ length: 15 }, (_, n) => ({ id: `w${n}`, name: `Team ${n}`, role: "member", projects: [{ id: `q${n}`, name: "Work", role: "" }] }));
    rooms["workspace/w0/core/shelf"] = [shelf(CANVAS, "roadmap")];
    const answer = fx.request.getMockImplementation() as (...a: unknown[]) => Promise<unknown>;
    let now = 0, most = 0;
    fx.request.mockImplementation(async (...a: unknown[]) => { most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 0)); now--; return answer(...a); });
    await show();
    await vi.waitFor(() => expect(titles()).toEqual(["roadmap"]));
    expect(new Set(reads().map((r) => r.split("/core/")[0])).size).toBe(24);
    expect(most).toBe(8); // two rooms in each of four places
    expect(root.textContent).toContain("These are from the first 24 of your 30 workspaces and projects.");
  });
});
