// @vitest-environment happy-dom
// Who has a task open, on the real shared board with real rooms: faces on the card, "is writing a comment" in the sheet, never
// yourself, and only the card concerned redrawn.
import { options, render, type VNode } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Ctx, Task } from "../src/core";
import { device, teamNet, teamScope } from "./team";

const h = vi.hoisted(() => ({ request: vi.fn(), collab: undefined as unknown }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, settings: {},
  get collab() { return h.collab; },
  kv: { get: async () => undefined, set: async () => {}, delete: async () => {} }, call: async () => ({}), ui: { toast() {}, toastError() {}, openView() {} },
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({}),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";
import { WRITING_LOST_MS, WRITING_STOPS_MS, nameList } from "../src/presence";

const ANA = { id: "ana", name: "Ana" }, ASHA = { id: "asha", name: "Asha" }, PRIYA = { id: "priya", name: "Priya" };
const task = (id: string, order: number): Task => ({
  id, title: `Task ${id}`, order, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "u1", name: "Teammate" }, via: null, createdAt: 1, updatedAt: 10, commentCount: 0,
});
const SHARED: Ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
let count = 3, write = true;
let net = teamNet();
const root = document.body.appendChild(document.createElement("div"));
const open: { close(): void }[] = [];

beforeEach(() => {
  count = 3; write = true; net = teamNet();
  h.collab = device(net, teamScope(ANA));
  h.request.mockImplementation(async (_a: string, method: string, path: string) => {
    if (method === "GET" && path.endsWith("/board")) return {
      board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true, fields: [], columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] },
      tasks: Array.from({ length: count }, (_, i) => task(`t${i + 1}`, i)), people: [ANA, ASHA, PRIYA].map((p) => ({ ...p, email: `${p.id}@x.test`, role: "member" })), can: { write, columns: false },
    };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: ANA };
    if (path.endsWith("/comments")) return method === "POST" ? new Promise(() => {}) : { comments: [] };
    return path.includes("/milestones") ? { milestones: [] } : {};
  });
});
afterEach(async () => { vi.useRealTimers(); for (const r of open.splice(0)) r.close(); await act(() => render(null, root)); h.request.mockReset(); });

const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => { await act(async () => render(<Board ctx={SHARED} />, root)); await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle(); };
/** Another window, on a device of its own, on the same board. */
const join = async (who: { id: string; name: string }) => {
  const d = device(net, teamScope(who));
  const room = await d.room("board");
  open.push(room);
  return { room, visible: d.visible, see: async (p: Parameters<typeof room.setPresence>[0]) => { await act(async () => room.setPresence(p)); await act(async () => { await new Promise((r) => setTimeout(r, 110)); }); } };
};
const card = (id: string) => root.querySelector<HTMLElement>(`[data-task="${id}"]`);
const faces = (id: string) => card(id)?.querySelector<HTMLElement>('.t-here[role="img"]');
const box = () => { const el = document.querySelector<HTMLInputElement>('[aria-label="Write a comment"]'); if (!el) throw new Error("no comment box"); return el; };
const type = (text: string) => act(async () => { box().value = text; box().dispatchEvent(new InputEvent("input", { bubbles: true })); });
const line = () => document.querySelector("#ts-writing");

it("shows who has a task open on its card, and takes them off when they close it or leave", async () => {
  await mount();
  const asha = await join(ASHA), priya = await join(PRIYA);
  expect(root.querySelector(".t-here")).toBeNull();
  await asha.see({ selection: ["t2"] });
  expect(faces("t2")?.getAttribute("aria-label")).toBe("Asha has this open");
  expect([faces("t1"), faces("t3")]).toEqual([null, null]);
  await priya.see({ selection: ["t2"] });
  expect(faces("t2")?.getAttribute("aria-label")).toBe("Asha and Priya have this open");
  await asha.see({ selection: ["t3"] });
  expect([faces("t2")?.title, faces("t3")?.title]).toEqual(["Priya has this open", "Asha has this open"]);
  await act(async () => priya.room.close());
  expect(faces("t2")).toBeNull();
  // The face fades, then nothing of it is left.
  await vi.waitFor(() => expect(card("t2")?.querySelector(".t-here")).toBeNull());
});

it("counts a person once and never shows you to yourself, whichever window you use", async () => {
  await mount();
  const mine = await join(ANA), one = await join(ASHA), two = await join(ASHA);
  await mine.see({ selection: ["t1"], editing: "t1:Write a comment" });
  await one.see({ selection: ["t1"] }); await two.see({ selection: ["t1"] });
  expect(faces("t1")?.getAttribute("aria-label")).toBe("Asha has this open");
  await act(async () => card("t1")?.click()); await settle();
  await mine.see({ selection: ["t1"], editing: "t1:Write a comment" });
  expect(line()?.textContent).toBe("");
  // In the sheet's head, one face a person, and nothing is put in over the fields.
  expect(document.querySelector(".sheet-sub .t-with")?.getAttribute("aria-label")).toBe("Asha has this open");
  expect(document.querySelectorAll(".sheet-sub .t-with .t-face")).toHaveLength(1);
  expect(document.querySelector(".sheet-body .t-with, .sheet-body .presence-stack")).toBeNull();
  await one.see({ selection: [] }); await two.see({ selection: [] });
  expect(document.querySelector(".t-with")).toBeNull();
  expect([faces("t1"), line()]).toEqual([null, null]);
});

it("draws three faces and a number for the rest", async () => {
  await mount();
  for (const name of ["Asha", "Ben", "Chitra", "Dev", "Esha"]) await (await join({ id: name, name })).see({ selection: ["t1"] });
  expect(faces("t1")?.getAttribute("aria-label")).toBe("Asha, Ben, Chitra and 2 others have this open");
  expect([...(faces("t1")?.children ?? [])].map((x) => x.textContent)).toEqual(["A", "B", "C", "+2"]);
  expect([nameList(["A", "B", "C"]), nameList(["A", "B", "C", "D"])]).toEqual(["A, B and C", "A, B, C and 1 other"]);
});

it("redraws only the card concerned, and nothing at all for a heartbeat that changes no task", async () => {
  count = 300;
  await mount();
  const asha = await join(ASHA);
  const drawn: string[] = [];
  const before = options.diffed;
  options.diffed = (v: VNode) => { if (typeof v.type === "function" && /^(Card|CardFaces|ColumnView|Board|TaskSheet)$/.test(v.type.name)) drawn.push(v.type.name); before?.(v); };
  try {
    await asha.see({ selection: ["t10"] });
    expect(faces("t10")).toBeTruthy();
    expect(new Set(drawn)).toEqual(new Set(["CardFaces"]));
    expect(drawn.length).toBeLessThanOrEqual(3);
    drawn.length = 0;
    for (let x = 0; x < 3; x++) await asha.see({ selection: ["t10"], cursor: { x } });
    expect(drawn).toEqual([]);
  } finally { options.diffed = before; }
});

it("says a teammate is writing only while they are, and drops them when they are not heard from", async () => {
  await mount();
  const asha = await join(ASHA), priya = await join(PRIYA);
  await act(async () => card("t1")?.click()); await settle();
  expect(line()).toBeNull();
  await asha.see({ selection: ["t1"], editing: null });
  expect(line()?.textContent).toBe(""); // its place is kept, so the words move nothing
  expect(box().getAttribute("aria-describedby")?.split(" ")).toContain("ts-writing"); // beside who will be told
  await asha.see({ editing: "t1:Write a comment" });
  expect(line()?.textContent).toBe("Asha is writing a comment");
  await priya.see({ selection: ["t2"], editing: "t2:Write a comment" });
  expect(line()?.textContent).toBe("Asha is writing a comment");
  await priya.see({ selection: ["t1"], editing: "t1:Write a comment" });
  expect(line()?.textContent).toBe("Asha and Priya are writing comments");
  await priya.see({ editing: null });
  expect(line()?.textContent).toBe("Asha is writing a comment");
  asha.visible(false); // her window falls silent without taking it back
  await vi.waitFor(() => expect(line()?.textContent).toBe(""), { timeout: WRITING_LOST_MS + 500 });
}, 10_000);

it("tells the others while you write, and takes it back when you pause, clear the box, post or leave it", async () => {
  await mount();
  const asha = await join(ASHA);
  const seen = () => asha.room.presence().find((p) => p.id === "ana");
  await act(async () => card("t1")?.click()); await settle();
  const said = () => vi.waitFor(() => expect(seen()?.editing).toBe("t1:Write a comment"));
  const quiet = (timeout = 500) => vi.waitFor(() => expect(seen()?.editing).toBeUndefined(), { timeout });
  await act(async () => box().focus()); await act(async () => { await new Promise((r) => setTimeout(r, 150)); });
  await vi.waitFor(() => expect(seen()?.selection).toEqual(["t1"]));
  expect(seen()?.editing).toBeUndefined(); // in the box, but not a word yet
  await type("On it"); await said();
  await quiet(WRITING_STOPS_MS + 500);
  await type("On it, and"); await said();
  await type("  "); await quiet();
  await type("Done"); await said();
  await act(async () => box().blur()); await quiet();
  await act(async () => box().focus());
  await type("Done now"); await said();
  await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await quiet();
}, 10_000);

it("shows a viewer the same faces", async () => {
  write = false;
  h.collab = device(net, teamScope(ANA, "viewer"));
  await mount();
  await (await join(ASHA)).see({ selection: ["t1"] });
  expect(faces("t1")?.getAttribute("aria-label")).toBe("Asha has this open");
});

it("shows someone who can only read a task as having it open, not as editing it", async () => {
  const seenBy = async (may: boolean) => {
    write = may;
    await mount();
    const asha = await join(ASHA);
    await act(async () => card("t1")?.click()); await settle();
    const notes = await vi.waitFor(() => { const el = document.querySelector<HTMLTextAreaElement>("#ts-notes"); if (!el) throw new Error("no notes"); return el; });
    await act(async () => { notes.blur(); notes.focus(); });
    await vi.waitFor(() => expect(asha.room.presence()[0]?.selection).toEqual(["t1"]));
    await act(async () => { await new Promise((r) => setTimeout(r, 150)); });
    const editing = asha.room.presence()[0]?.editing ?? null;
    asha.room.close();
    await act(() => render(null, root));
    return editing;
  };
  expect(await seenBy(true)).toBe("t1:ts-notes");
  expect(await seenBy(false)).toBeNull();
});
