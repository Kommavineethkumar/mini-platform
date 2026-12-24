// @vitest-environment happy-dom
// "Open in" on a project's Home, over a pretend portal and host, beside the list whose read it shares.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import type { ProjectRow } from "./projects";

const fx = vi.hoisted(() => ({ request: vi.fn(), appsAt: vi.fn(), openView: vi.fn(), toast: vi.fn(), active: new Set<(on: boolean) => void>(), account: "acct" }));
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()), appsAt: fx.appsAt,
  mini: { portal: { request: fx.request }, ui: { openView: fx.openView }, onActive: (f: (on: boolean) => void) => { fx.active.add(f); return () => { fx.active.delete(f); }; } },
}));
vi.mock("./kitx", async (orig) => ({ ...(await orig<typeof import("./kitx")>()), toast: fx.toast }));
vi.mock("./session", () => ({ useSession: () => ({
  account: fx.account, role: "member", isOperator: false, me: { user: { id: "acct/me", name: "Asha" } }, nameOf: (id: string) => id,
  org: { id: "org_1", name: "Acme", workspaces: [{ id: "acct/ws1", name: "Design", role: "member", projects: [{ id: "acct/p1", name: "Launch", role: "" }] }] },
}) }));
const { ProjectApps } = await import("./sections/ProjectApps");
const { ProjectItems, forgetTeamItems } = await import("./sections/TeamItems");

const NOTES = "dev.mini.notes", CANVAS = "dev.mini.canvas";
const on = (id: string, name: string, o: object = {}) => ({ id, name, enabled: true, ...o });
const EVERY = [["notes", "Notes"], ["canvas", "Canvas"], ["schedule", "Schedule"], ["files", "Files"], ["agent", "Agent"], ["creative", "Creative"], ["reader", "Reader"], ["teamboard", "Board"]].map(([id, name]) => on(`dev.mini.${id}`, name as string));
const shelf = (app: string, key: string) => [discussionEntryId(app, key), { seq: 1, value: { v: 1, app, key, title: key, by: "priya", byName: "Priya", at: Date.now() - 1000, pos: 0 } }] as const;
const context = { account: "acct", org: "org_1", workspace: "acct/ws1", project: "p1" };

let kept: (readonly [string, unknown])[] | Error = [];
const root = document.body.appendChild(document.createElement("div"));
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const row = (o: Partial<ProjectRow> = {}) => ({ projectId: "acct/p1", workspaceId: "acct/ws1", name: "Launch", status: "active", ...o }) as ProjectRow;
const show = async (r = row(), list = true) => { await act(async () => { render(h("div", {}, h(ProjectApps, { row: r }), list ? h(ProjectItems, { row: r }) : null), root); }); await settle(); };
const strip = () => root.querySelector<HTMLElement>(".pt-apps");
const chips = () => [...(strip()?.querySelectorAll("button") ?? [])];
const words = () => chips().map((b) => b.textContent);
const press = async (name: string) => { const b = chips().find((c) => c.getAttribute("aria-label") === name); if (!b) throw new Error(`no ${name} in ${words()}`); await act(async () => { b.click(); }); await settle(); };

beforeEach(() => {
  forgetTeamItems(); kept = []; fx.account = "acct";
  fx.request.mockImplementation(async (_a: string, _m: string, path: string) => { if (kept instanceof Error) throw kept; return { head: 1, entries: path.endsWith("/shelf") ? Object.fromEntries(kept) : {} }; });
  fx.appsAt.mockResolvedValue(EVERY);
});
afterEach(() => { render(null, root); vi.useRealTimers(); vi.resetAllMocks(); });

it("offers five apps by name and icon, then the others in place", async () => {
  await show();
  expect(words()).toEqual(["Notes", "Canvas", "Schedule", "Files", "Agent", "More"]);
  expect(strip()?.querySelectorAll("img.pt-appicon")).toHaveLength(5);
  expect(document.getElementById(strip()?.getAttribute("aria-labelledby") ?? "")?.textContent).toBe("Open in");
  const more = chips().at(-1);
  expect(more?.getAttribute("aria-expanded")).toBe("false");
  await press("More apps");
  expect(words()).toEqual(["Notes", "Canvas", "Schedule", "Files", "Agent", "Creative", "Reader", "Fewer"]);
  // The same button, so the keyboard stays where it was.
  expect(chips().at(-1)).toBe(more);
  await press("Fewer apps");
  expect(words()).toHaveLength(6);
});

it("opens an app's main view in this project, wherever the person is", async () => {
  fx.appsAt.mockResolvedValue([on(NOTES, "Notes", { manifest: { views: [{ id: "main" }] } }), on("dev.mini.schedule", "Schedule", { manifest: { views: [{ id: "week" }] } })]);
  await show();
  expect(words()).toEqual(["Notes", "Schedule"]);
  await press("Open Notes");
  await press("Open Schedule");
  expect(fx.openView.mock.calls).toEqual([[{ app: NOTES, view: "main", context }], [{ app: "dev.mini.schedule", view: "week", context }]]);
  expect(fx.toast).not.toHaveBeenCalled();
});

it("says so when an app could not be opened", async () => {
  fx.openView.mockImplementation(() => { throw new Error("no shell"); });
  await show();
  await press("Open Canvas");
  expect(fx.toast.mock.calls).toEqual([["Canvas could not be opened. Check that it is installed for this workspace.", "error"]]);
});

it("puts the apps the team has things in first, and reads the project once for the row and the list", async () => {
  kept = [shelf(CANVAS, "a"), shelf(CANVAS, "b"), shelf(NOTES, "c"), shelf("dev.mini.trips", "d")];
  await show();
  expect(chips().slice(0, 3).map((b) => b.getAttribute("aria-label"))).toEqual(["Open Canvas, 2 items", "Open Notes, 1 item", "Open Schedule"]);
  expect(root.querySelectorAll("ul.portal-list > li")).toHaveLength(4);
  expect(fx.request).toHaveBeenCalledTimes(2);
  expect(fx.appsAt.mock.calls).toEqual([[context]]);
});

it("asks for the apps once itself when the team has nothing here, and not again when the project is opened again", async () => {
  await show();
  render(null, root);
  await show();
  expect(words()).toHaveLength(6);
  expect(fx.appsAt).toHaveBeenCalledTimes(1);
  expect(fx.request).toHaveBeenCalledTimes(2);
});

it("follows what is on in the project when it is looked at again after a minute, without going away meanwhile", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  await show();
  let answer: (v: unknown) => void = () => {};
  fx.appsAt.mockImplementation(() => new Promise((r) => { answer = r; }));
  vi.setSystemTime(Date.now() + 61_000);
  await act(async () => { for (const f of [...fx.active]) f(true); });
  await settle();
  expect(words()).toHaveLength(6);
  await act(async () => { answer([on(CANVAS, "Canvas")]); });
  await settle();
  expect(words()).toEqual(["Canvas"]);
});

it("draws nothing while the apps are not known, when they cannot be read, when none is on, and for a workspace's own board", async () => {
  fx.appsAt.mockReturnValue(new Promise(() => {}));
  await show();
  expect(strip()).toBeNull();
  for (const apps of [{ error: "no" }, null, [], [on(NOTES, "Notes", { enabled: false }), on("dev.mini.teamboard", "Board")]]) {
    render(null, root); forgetTeamItems();
    fx.appsAt.mockResolvedValue(apps);
    await show();
    expect(strip(), JSON.stringify(apps)).toBeNull();
  }
  render(null, root); forgetTeamItems();
  fx.appsAt.mockRejectedValue(new Error("offline"));
  await show();
  expect(strip()).toBeNull();
  render(null, root); fx.appsAt.mockClear();
  await show(row({ projectId: null }));
  expect(strip()).toBeNull();
  expect(fx.appsAt).not.toHaveBeenCalled();
});

it("still offers the apps when the team's things could not be read", async () => {
  kept = new Error("offline");
  await show(row(), false);
  expect(words()).toHaveLength(6);
});

it("draws a name as text, and shows nothing of one account under another", async () => {
  fx.appsAt.mockResolvedValue([on(NOTES, "<img src=x>")]);
  await show();
  expect(words()).toEqual(["<img src=x>"]);
  expect(root.querySelector('img[src="x"]')).toBeNull();
  fx.account = "other";
  fx.appsAt.mockReturnValue(new Promise(() => {}));
  await show();
  expect(strip()).toBeNull();
});
