// @vitest-environment happy-dom
// Card covers on the real board with real rooms: a team's, seen by two people, and a person's own, kept on this device.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Ctx, Task } from "../src/core";
import type { CoverEntry } from "../src/covers";
import { personalKey } from "../src/personal";
import { device, mineScope, teamNet, teamScope } from "./team";

const h = vi.hoisted(() => ({ request: vi.fn(), collab: undefined as unknown, toast: vi.fn(), toastError: vi.fn(), picture: vi.fn(), command: new Set<(c: unknown) => void>(), kv: new Map<string, unknown>(), context: {} as Record<string, string> }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, get context() { return h.context; }, settings: {}, get collab() { return h.collab; },
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { h.kv.delete(k); } }, call: async () => ({}), ui: { toast: h.toast, toastError: h.toastError, openView() {}, setTitle() {} },
  on: (name: string, cb: (c: unknown) => void) => { if (name === "command") h.command.add(cb); return () => { h.command.delete(cb); }; },
  onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({}),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));
// This window has no canvas: what it makes of a file is coverImage.ts's, seen in a browser.
vi.mock("../src/coverImage", async (original) => ({ ...(await original<object>()), coverPicture: h.picture }));

import { Board } from "../src/Board";

const ANA = { id: "ana", name: "Ana" }, ASHA = { id: "asha", name: "Asha" }, ROOM = "board.covers", SRC = "data:image/jpeg;base64,/9j/4AAQ";
const SHARED = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, OWN = { workspace: "local" };
const root = document.body.appendChild(document.createElement("div"));
let net = teamNet(), canWrite = true;
const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 1, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "u1", name: "Teammate" }, via: null, createdAt: 1, updatedAt: 10, commentCount: 0, ...o,
});
beforeEach(() => {
  net = teamNet(); canWrite = true; h.kv.clear(); h.command.clear(); h.context = SHARED; h.collab = device(net, teamScope(ANA));
  h.picture.mockResolvedValue({ src: SRC });
  h.request.mockImplementation(async (_a: string, method: string, path: string) => {
    if (method === "GET" && path.endsWith("/board")) return {
      board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true, fields: [], columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }] },
      tasks: [task("a"), task("b", { order: 2 })], people: [ANA, ASHA].map((p) => ({ ...p, email: `${p.id}@x.test`, role: "member" })), can: { write: canWrite, columns: false },
    };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: ANA };
    return path.includes("/milestones") ? { milestones: [] } : path.endsWith("/comments") ? { comments: [] } : {};
  });
});
const gone = () => act(() => render(null, root));
afterEach(async () => { await gone(); for (const m of [h.request, h.toast, h.toastError, h.picture]) m.mockReset(); });

const settle = async () => { for (let i = 0; i < 14; i++) await act(async () => { await new Promise((r) => setTimeout(r, 1)); }); };
const mount = async () => { await act(async () => render(<Board ctx={h.context as unknown as Ctx} />, root)); await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle(); };
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the page"); return v; };
const card = (id: string) => must(root.querySelector<HTMLElement>(`[data-task="${id}"]`));
const openTask = async (id: string) => { await press(card(id)); await vi.waitFor(() => expect(document.querySelector(".sheet-sub")).toBeTruthy()); await settle(); };
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const press = async (el: Element | null | undefined) => { const e = must(el) as HTMLElement; await act(async () => { e.focus(); }); await act(async () => { e.click(); }); await settle(); };
const pick = (label: string) => press(document.querySelector(`.cv-pick input[aria-label="${label}"]`));
const undo = async () => { await act(async () => { for (const cb of [...h.command]) cb({ name: "toast.action", args: { action: "Undo" } }); }); await settle(); };
const stored = () => net.stored(ROOM) as Record<string, CoverEntry>;
const teammate = () => device(net, teamScope(ASHA)).room<CoverEntry>(ROOM);
const paste = async (file: File) => {
  const e = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { files: [file] } });
  await act(async () => { must(document.querySelector(".cv-body")).dispatchEvent(e); }); await settle();
};

it("puts a cover on a card from the open task, for everyone, with one Undo for all that was tried", async () => {
  const asha = await teammate();
  await mount();
  await openTask("a"); await press(button("Add cover"));
  expect(document.querySelector('[role="dialog"][aria-label="Cover of Task a"]')).toBeTruthy();
  await pick("Green"); await pick("Dots");
  expect(asha.get("cover.a")?.value).toMatchObject({ kind: "paint", color: "green", pattern: "dots" });
  expect(card("a").querySelector(".t-cover .cv-art")?.getAttribute("data-pattern")).toBe("dots");
  expect(card("a").textContent).toMatch(/^Task a.*Green cover with dots$/);
  expect(h.toast).not.toHaveBeenCalled();
  await press(button("Done"));
  expect(h.toast.mock.calls).toEqual([["Cover added", "Undo"]]);
  expect(button("Add cover")).toBeUndefined();
  expect(document.activeElement).toBe(button("Change cover"));
  await undo();
  expect([stored(), card("a").querySelector(".t-cover")]).toEqual([{}, null]);
  asha.close();
});

it("keeps a picture with its words, and takes it off from the card's own menu", async () => {
  await mount();
  await openTask("a"); await press(button("Add cover"));
  await paste(new File(["x"], "roof.png", { type: "image/png" }));
  const words = must(document.querySelector<HTMLInputElement>(".cv-body input.inp"));
  await act(async () => { words.value = "The team  on the roof "; words.dispatchEvent(new Event("input", { bubbles: true })); });
  await press(button("Done"));
  expect(stored()["cover.a"]).toMatchObject({ kind: "picture", src: SRC, words: "The team on the roof", part: "middle" });
  expect(card("a").textContent).toContain("Cover picture: The team on the roof");
  await press(button("Close"));
  await press(card("a").parentElement?.querySelector(".card-more"));
  const row = () => [...document.querySelectorAll('[role="menuitem"]')].find((r) => r.textContent === "Cover…");
  if (!row()) await press([...document.querySelectorAll('[role="menuitem"]')].find((r) => r.textContent?.startsWith("More")));
  await press(row()); await press(button("Remove cover"));
  expect([stored(), h.toast.mock.lastCall]).toEqual([{}, ["Cover removed", "Undo"]]);
});

it("says why a file is no cover, and leaves the one there is", async () => {
  h.picture.mockResolvedValue({ why: "This picture cannot be opened here." });
  await mount();
  await openTask("a"); await press(button("Add cover")); await pick("Red");
  await paste(new File(["x"], "a.png", { type: "image/png" }));
  expect(document.querySelector('.cv-note[role="alert"]')?.textContent).toBe("This picture cannot be opened here.");
  expect(stored()["cover.a"]).toMatchObject({ color: "red" });
});

it("does not undo over what a teammate set since, and says so", async () => {
  await mount();
  await openTask("a"); await press(button("Add cover")); await pick("Red"); await press(button("Done"));
  const asha = await teammate();
  await act(async () => { await asha.update("cover.a", { v: 1, at: 9, kind: "paint", color: "teal", pattern: "waves" }); }); await settle();
  await undo();
  expect(stored()["cover.a"]).toMatchObject({ color: "teal" });
  expect(h.toastError).toHaveBeenCalledWith("Somebody changed this cover meanwhile, so theirs stays.");
  asha.close();
});

it("tells of a connection that is gone, and changes nothing", async () => {
  await mount();
  await openTask("a"); await press(button("Add cover"));
  await act(async () => net.online(ROOM, false)); await settle();
  expect(document.querySelector(".cv-note")?.textContent).toBe("You are offline. Covers can be changed when you are back online.");
  expect([...document.querySelectorAll<HTMLFieldSetElement>(".cv-set")].every((f) => f.disabled)).toBe(true);
  await act(async () => net.online(ROOM, true)); await settle();
  net.refuse("too_large"); await pick("Red");
  expect(document.querySelector('.cv-note[role="alert"]')?.textContent).toContain("as many cover pictures as it can keep");
  expect([stored(), card("a").querySelector(".t-cover")]).toEqual([{}, null]);
});

it("shows covers to somebody who can only look, with nothing to press", async () => {
  const asha = await teammate();
  await asha.update("cover.a", { v: 1, at: 9, kind: "paint", color: "teal", pattern: "waves" });
  canWrite = false; h.collab = device(net, teamScope(ANA, "viewer"));
  await mount();
  await openTask("a");
  expect([!!card("a").querySelector(".t-cover"), !!document.querySelector(".cv-band .cv-art"), document.querySelector(".cv-open")]).toEqual([true, true, null]);
  asha.close();
});

it("leaves covers off the cards when Display says so, and keeps them on a person's own board", async () => {
  h.context = OWN; h.collab = device(net, mineScope());
  h.kv.set(personalKey(OWN.workspace), { v: 1, seq: 9, createdAt: 1, comments: [], tasks: [task("a", { workspaceId: "local", projectId: null })] });
  await mount();
  await openTask("a"); await press(button("Add cover"));
  expect(document.querySelector(".cv-body")?.textContent).not.toContain("Everyone on this board");
  await pick("Pink"); await press(button("Done")); await press(button("Close"));
  await gone(); await mount();
  expect(card("a").querySelector(".t-cover")).toBeTruthy();
  // A copy looks like it.
  await press(card("a").parentElement?.querySelector(".card-more"));
  const row = () => [...document.querySelectorAll('[role="menuitem"]')].find((r) => r.textContent === "Duplicate");
  if (!row()) await press([...document.querySelectorAll('[role="menuitem"]')].find((r) => r.textContent?.startsWith("More")));
  await press(row());
  await vi.waitFor(() => expect(root.querySelectorAll("[data-task] > .t-cover")).toHaveLength(2));
  await press(button("Display"));
  await press([...document.querySelectorAll(".dm-parts label")].find((l) => l.textContent === "Cover"));
  expect([card("a").querySelector(".t-cover"), card("a").textContent?.includes("Pink cover")]).toEqual([null, false]);
});
