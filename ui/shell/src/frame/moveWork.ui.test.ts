// @vitest-environment happy-dom
// "Move or copy to another workspace" (docs/design/move-work.md), the window with a thing that is for a whole team or not at all: a board
// becomes a project there. Who has it, where it is opened, and what Undo asks for. The apps' own steps are stood in for.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h as el, render } from "preact";
import { act } from "preact/test-utils";
import type { AppMessage } from "../state/bridgeMsg";
import { contexts, toasts } from "../state/store";
import type { FrameCtx } from "./bridge";
import { MoveWorkMount } from "./MoveWork";

const h = vi.hoisted(() => ({
  on: new Map<string, (ctx: unknown, msg: unknown) => void>(), frames: new Set<string>(["i1"]), said: [] as boolean[], asked: [] as { action: string; input: Record<string, any>; context: object }[],
  answers: {} as Record<string, unknown>, open: vi.fn(), refresh: vi.fn(async () => {}),
}));
vi.mock("./bridge", async (o) => ({ ...(await o<object>()), handleCentrally: (type: string, fn: (ctx: unknown, msg: unknown) => void) => { h.on.set(type, fn); }, post: (_: unknown, m: { ok: boolean }) => { h.said.push(m.ok); } }));
vi.mock("../state/frames", async (o) => ({ ...(await o<object>()), visibleFrames: { peek: () => h.frames } }));
vi.mock("../state/sharedItems", async (o) => ({ ...(await o<object>()), openShared: h.open }));
vi.mock("../state/otherWorkspace", async (o) => ({ ...(await o<object>()), loadOtherApps: async () => {}, otherApps: () => ({ state: "loading" }) }));
vi.mock("../state/store", async (o) => ({ ...(await o<object>()), refreshContexts: h.refresh }));
vi.mock("../api/client", async (o) => {
  const m = await o<{ api: object }>();
  return { ...m, api: { ...m.api, policyIn: async () => ({ policy: {} }), invoke: async (a: { action: string; input: Record<string, any>; context: object }) => { h.asked.push(a); return { status: "ok", output: h.answers[a.action.split(".")[2] ?? ""] ?? { done: true } }; } } };
});
await import("./moveWorkFrames");

const HOME = { workspace: "local:home" }, DESIGN = { account: "acct_1", org: "acme", workspace: "acct_1/design" };
const tree = (role = "member") => ({
  active: HOME, local: [{ id: "local:home", name: "Home", folder: "/h" }],
  accounts: [{ id: "acct_1", portalUrl: "", user: { id: "u", email: "", name: "" }, orgs: [{ id: "acme", name: "Acme", workspaces: [{ id: "acct_1/design", name: "Design", role, projects: [], folder: "/d" }] }] }],
}) as never;
const PARCEL = { key: "mine:board", title: "Your board", kind: "board", shared: false, mark: "m1", goes: ["3 tasks"], mine: ["1 comment"], stays: ["Covers"], linksHere: 0, body: {}, onlyTeam: "A board in a team workspace is for everyone in it.", becomes: { me: "Joins yours.", team: "It becomes a new project there." }, away: "Moving takes these tasks off your board here." };
const frame = { appId: "dev.mini.teamboard", itemId: "i1", context: HOME } as unknown as FrameCtx;
const say = (m: object) => act(async () => { h.on.get("work.move")?.(frame, { type: "work.move", id: "1", ...m } as unknown as AppMessage); await new Promise((r) => setTimeout(r, 10)); });
const button = (words: string) => { const b = [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === words); if (!b) throw new Error(`no ${words}`); return b; };
const press = (words: string) => act(async () => { button(words).click(); await new Promise((r) => setTimeout(r, 10)); });
const text = () => document.querySelector(".mini-dialog")?.textContent ?? "";
const steps = () => h.asked.map((a) => a.action.split(".")[2]);

let root: HTMLElement;
beforeEach(() => {
  localStorage.clear(); root = document.body.appendChild(document.createElement("div")); h.asked = []; h.said = []; toasts.value = []; h.open.mockClear(); h.refresh.mockClear();
  h.answers = { give: PARCEL, take: { key: "board", title: "Home board", mark: "m2", project: "acct_1/prj_9" } };
  contexts.value = tree(); act(() => render(el(MoveWorkMount, {}), root));
});
afterEach(async () => { try { await press("Cancel"); } catch { /* it closed */ } act(() => render(null, root)); root.remove(); contexts.value = null; });

it("has it for everyone in a team workspace, with what that leaves behind, and opens the project it became", async () => {
  await say({ act: "open", key: "mine:board" });
  expect(text()).toContain("Everyone in Design. A board in a team workspace is for everyone in it.");
  expect(text()).toContain("It becomes a new project there.");
  expect(text()).toContain("Moving takes these tasks off your board here.");
  expect(text()).toMatch(/Stays here1 comment, Covers/);
  expect(document.querySelector('.mvw-who [role="radio"]')).toBeNull();
  await press("Move");
  expect(steps()).toEqual(["give", "take", "leave"]);
  expect(document.querySelector(".mini-dialog")).toBeNull(); // It is done, so the window is gone.
  expect(h.asked[1]?.input).toMatchObject({ team: true, fromName: "Home", from: HOME });
  expect(h.refresh).toHaveBeenCalled();
  const toast = toasts.value[0];
  toast?.second?.run();
  expect(h.open).toHaveBeenLastCalledWith("dev.mini.teamboard", "board", undefined, { ...DESIGN, project: "acct_1/prj_9" });
  // A link to one of its tasks leads to the project.
  h.said = [];
  await say({ act: "follow", key: "mine:t1", within: "mine:board" });
  expect(h.said).toEqual([true]);
  expect(h.open).toHaveBeenLastCalledWith("dev.mini.teamboard", "board", undefined, { ...DESIGN, project: "acct_1/prj_9" });
  await act(async () => { toast?.onAction?.(); await new Promise((r) => setTimeout(r, 10)); });
  expect(steps().slice(3)).toEqual(["back", "untake"]);
  expect(h.asked.at(-1)).toMatchObject({ context: DESIGN, input: { key: "board", mark: "m2", team: true } });
  await say({ act: "follow", key: "mine:t1", within: "mine:board" });
  expect(h.said).toEqual([true, false]);
});

it("stays open with the reason when the other workspace could not take it, and nothing is taken off here", async () => {
  await say({ act: "open", key: "mine:board" });
  h.answers.take = null;
  await press("Move");
  expect(text()).toContain("Nothing was moved.");
  expect(button("Move").disabled).toBe(false);
  expect(steps()).not.toContain("leave");
});

it("can't go to a team workspace where this person only looks", async () => {
  contexts.value = tree("viewer");
  await say({ act: "open", key: "mine:board" });
  expect(text()).toContain("You can only look at things in Design, so this board can’t go there.");
  expect([button("Move").disabled, button("Copy").disabled]).toEqual([true, true]);
});
