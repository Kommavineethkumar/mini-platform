// @vitest-environment happy-dom
// "Copy to another workspace…" (docs/design/copy-to-workspace.md), the shell's side: Files hears only whether it may offer it, and one
// destination after the person's press; the panel's words; and what is refused.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h as el, render } from "preact";
import { act } from "preact/test-utils";
import { presenting } from "../state/audience";
import type { AppMessage } from "../state/bridgeMsg";
import { labProjects } from "../state/labSignals";
import { emptyProjects, serializeProjects } from "../state/projects";
import { projectsKey, projectsState } from "../state/projectsStore";
import { contexts, toasts } from "../state/store";
import type { FrameCtx } from "./bridge";
import { PlaceCopyMount } from "./PlaceCopyPanel";

const h = vi.hoisted(() => ({ frames: [] as unknown[], sent: [] as { name: string; args: Record<string, unknown> }[], tap: [] as ((ctx: unknown, msg: unknown) => void)[], keyboard: true, policy: vi.fn(async () => ({ policy: {} as Record<string, unknown> })), beside: vi.fn(() => "p1" as string | null), open: vi.fn() }));
vi.mock("./bridge", async (o) => ({
  ...(await o<object>()), allFrames: () => h.frames, onFrameReady: vi.fn(), onFrameContext: vi.fn(),
  post: (_: unknown, m: { name: string; args: Record<string, unknown> }) => { h.sent.push({ name: m.name, args: m.args }); },
  tapFrameMessages: (fn: (ctx: unknown, msg: unknown) => void) => { h.tap.push(fn); return () => {}; },
}));
vi.mock("./runKeys", async (o) => ({ ...(await o<object>()), frameHasKeyboard: () => h.keyboard }));
vi.mock("../state/otherWorkspace", async (o) => ({ ...(await o<object>()), openBesideIn: h.beside }));
vi.mock("../state/store", async (o) => ({ ...(await o<object>()), openView: h.open }));
vi.mock("../api/client", async (o) => { const m = await o<{ api: object }>(); return { ...m, api: { ...m.api, policyIn: h.policy } }; });
const { placeAsk, resetPlaceCopyForTests, wirePlaceCopy } = await import("./placeCopyFrames");

const HOME = "local:home", DESIGN = "acct_1/design", SALES = "acct_1/sales";
const frame = (appId: string, context: object) => ({ appId, ready: true, context }) as unknown as FrameCtx;
const FILES = frame("dev.mini.files", { workspace: HOME }), NOTES = frame("dev.mini.notes", { workspace: HOME });
const TEAM = frame("dev.mini.files", { account: "acct_1", org: "acme", workspace: DESIGN });
const tree = (local: string[], teams: string[] = []) => ({
  active: { workspace: HOME }, local: local.map((id) => ({ id, name: id.slice(6, 7).toUpperCase() + id.slice(7), folder: `/x/${id}` })),
  accounts: teams.length ? [{ id: "acct_1", portalUrl: "", user: { id: "u", email: "", name: "" }, orgs: [{ id: "acme", name: "Acme", workspaces: teams.map((id) => ({ id, name: id.slice(7), role: "member", projects: [], folder: `/t/${id}` })) }] }] : [],
}) as never;
let n = 0;
const ask = (over: object = {}) => ({ type: "place.pick", id: `ask-00000${++n}`, items: [{ title: "map.pdf", kind: "file" }], files: 1, bytes: 2400, left: 0, ...over });
const say = async (from: FrameCtx, m: object) => { await act(async () => { for (const fn of h.tap) fn(from, m as AppMessage); await new Promise((r) => setTimeout(r)); }); };
const picked = () => h.sent.filter((s) => s.name === "labs.places.picked").map((s) => s.args);
const offers = () => h.sent.filter((s) => s.name === "labs.places.copy").map((s) => s.args.on);
const button = (words: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === words);
const radio = (words: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent?.includes(words));
const press = (b: HTMLElement | undefined) => act(() => { if (!b) throw new Error("no such button"); b.click(); });
const text = () => document.querySelector(".mini-dialog")?.textContent ?? "";

let root: HTMLElement;
beforeEach(() => {
  localStorage.clear(); root = document.body.appendChild(document.createElement("div"));
  h.frames = [FILES, NOTES]; h.sent = []; h.keyboard = true; h.policy.mockClear(); h.policy.mockResolvedValue({ policy: {} }); h.beside.mockClear(); h.beside.mockReturnValue("p1"); h.open.mockClear();
  toasts.value = []; contexts.value = tree([HOME, "local:side"]);
  wirePlaceCopy(); act(() => render(el(PlaceCopyMount, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); resetPlaceCopyForTests(); presenting.value = false; labProjects.value = false; projectsState.value = emptyProjects(); contexts.value = null; });

it("tells Files only that there is somewhere to copy to, and not with one workspace or while presenting", () => {
  expect(offers()).toEqual([true]);
  contexts.value = tree([HOME]);
  expect(offers()).toEqual([true, false]);
  contexts.value = tree([HOME, "local:side"]);
  presenting.value = true;
  expect(offers()).toEqual([true, false, true, false]);
  expect(JSON.stringify(h.sent)).not.toContain("side");
});

it("hands over the one workspace after the press, and nothing before it", async () => {
  const a = ask();
  await say(FILES, a);
  expect(text()).toContain("Goes along"); expect(text()).toContain("The file as it is now");
  expect(text()).toContain("Stays here"); expect(text()).toContain("Its earlier versions, marks and comments");
  expect(text()).not.toContain("Your team");
  expect(picked()).toEqual([]);
  press(button("Copy here"));
  expect(picked()).toEqual([{ id: a.id, to: { workspace: "local:side" }, name: "Side" }]);
});

it("answers nothing but the ask's id when the person closes it", async () => {
  const a = ask();
  await say(FILES, a);
  press(button("Cancel"));
  expect(picked()).toEqual([{ id: a.id }]);
  expect(placeAsk.value).toBeNull();
});

it("asks which when there are several, and says what a team workspace means", async () => {
  contexts.value = tree([HOME, "local:side"], [DESIGN]);
  await say(FILES, ask());
  expect(button("Copy here")?.disabled).toBe(true);
  press(radio("design"));
  expect(text()).toContain("It goes in the folder on this computer. Your team can't see it until you share it.");
  press(button("Copy here"));
  expect(picked().at(-1)?.to).toEqual({ account: "acct_1", org: "acme", workspace: DESIGN });
});

it("keeps an organisation's files in its workspaces, and says so", async () => {
  h.frames = [TEAM];
  contexts.value = tree([HOME], [DESIGN, SALES]);
  await say(TEAM, ask());
  expect(text()).toContain("Files of Acme stay in its workspaces.");
  expect(document.querySelectorAll('[role="radio"]').length).toBe(0); // the one that may have it is chosen already
  press(button("Copy here"));
  expect(picked().at(-1)?.to).toEqual({ account: "acct_1", org: "acme", workspace: SALES });
});

it("follows an organisation that turned export off, and one it can't ask", async () => {
  h.frames = [TEAM];
  contexts.value = tree([HOME], [DESIGN, SALES]);
  h.policy.mockResolvedValueOnce({ policy: { data: { allowExport: false } } });
  await say(TEAM, ask());
  expect(placeAsk.value).toBeNull();
  expect(toasts.value.at(-1)?.text).toBe("Acme doesn't let files be copied out of a workspace.");
  h.policy.mockRejectedValueOnce(new Error("offline"));
  await say(TEAM, ask());
  expect(placeAsk.value).toBeNull();
  expect(picked().every((p) => !p.to)).toBe(true);
});

it("opens for no other app, a frame without the keyboard, or while someone may be looking", async () => {
  await say(NOTES, ask());
  h.keyboard = false; await say(FILES, ask()); h.keyboard = true;
  presenting.value = true; await say(FILES, ask());
  expect(placeAsk.value).toBeNull();
});

it("refuses at the press a workspace that went while the panel was open", async () => {
  contexts.value = tree([HOME, "local:side", "local:third"]);
  await say(FILES, ask());
  press(radio("Side"));
  await act(() => { contexts.value = tree([HOME, "local:third"]); });
  press(button("Copy here"));
  expect(picked().every((p) => !p.to)).toBe(true);
  expect(toasts.value.at(-1)?.text).toContain("Nothing was copied, because Side can't be used now.");
});

it("closes when Mini starts presenting", async () => {
  await say(FILES, ask());
  act(() => { presenting.value = true; });
  expect(placeAsk.value).toBeNull();
});

it("puts the copies in the project chosen there, and takes them out on Undo", async () => {
  const now = Date.now(), key = projectsKey("local:side");
  localStorage.setItem(key, serializeProjects({ v: 1, projects: [{ id: "pj_aaaaaaaa", name: "Trip", color: "blue", apps: [], items: [], openedAt: now, createdAt: now }] }));
  await say(FILES, ask());
  expect(text()).not.toContain("Trip");
  press(button("Cancel"));
  labProjects.value = true;
  const a = ask();
  await say(FILES, a);
  const select = document.querySelector<HTMLSelectElement>(".mini-dialog select");
  expect(select?.textContent).toContain("Trip");
  act(() => { if (select) { select.value = "pj_aaaaaaaa"; select.dispatchEvent(new Event("change", { bubbles: true })); } });
  press(button("Copy here"));
  expect(JSON.stringify(picked())).not.toContain("Trip");
  const kept = () => (JSON.parse(localStorage.getItem(key) ?? "{}") as { projects: { items: { id: string }[] }[] }).projects[0]?.items.map((i) => i.id);
  await say(NOTES, { type: "place.copied", id: a.id, items: [{ path: "x", kind: "file" }] });
  await say(FILES, { type: "place.copied", id: "ask-unknown", items: [{ path: "x", kind: "file" }] });
  expect(kept()).toEqual([]);
  await say(FILES, { type: "place.copied", id: a.id, items: [{ path: "map 2.pdf", kind: "file" }, { path: "Maps", kind: "dir" }] });
  expect(kept()).toEqual(["open:map 2.pdf", "open:Maps/"]);
  await say(FILES, { type: "place.undone", id: a.id, paths: ["map 2.pdf", "Maps"] });
  expect(kept()).toEqual([]);
});

it("shows the copy in Files there: beside this when it fits, else the window goes there", async () => {
  const a = ask();
  await say(FILES, a);
  press(button("Copy here"));
  await say(FILES, { type: "place.show", id: a.id });
  expect(h.beside).not.toHaveBeenCalled(); // nothing was copied yet
  await say(FILES, { type: "place.copied", id: a.id, items: [{ path: "map.pdf", kind: "file" }] });
  await say(FILES, { type: "place.show", id: a.id });
  expect(h.beside).toHaveBeenCalledWith({ workspace: "local:side" }, { app: "dev.mini.files", view: "main", params: { path: "map.pdf" } });
  h.beside.mockReturnValue(null);
  await say(FILES, { type: "place.show", id: a.id });
  expect(h.open).toHaveBeenCalledWith({ appId: "dev.mini.files", viewId: "main", params: { path: "map.pdf" }, context: { workspace: "local:side" } });
});
