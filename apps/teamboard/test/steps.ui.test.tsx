// @vitest-environment happy-dom
// Steps in a task, on the real shared board with a small portal that merges and refuses as the real one does: ticked, added,
// renamed, moved and deleted from the sheet, each saved by itself, with a teammate at work on the same notes.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Ctx, Task } from "../src/core";
import { PERSONAL_COLUMNS, personalKey } from "../src/personal";

type Body = Record<string, unknown> & { base?: Task; notes?: string; column?: string };
const h = vi.hoisted(() => ({ request: vi.fn(), toast: vi.fn(), toastError: vi.fn(), on: new Map<string, Set<(v: unknown) => void>>(), kv: new Map<string, unknown>() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, settings: {},
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { if (k.startsWith("teamboard.offline.")) throw new Error("no room"); h.kv.set(k, structuredClone(v)); }, delete: async () => {} }, call: async () => ({}), ui: { toast: h.toast, toastError: h.toastError, openView() {} },
  on: (type: string, fn: (v: unknown) => void) => { const s = h.on.get(type) ?? new Set(); s.add(fn); h.on.set(type, s); return () => { s.delete(fn); }; },
  onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async (_m: string, path: string) => h.request("acct", "GET", path.replace("/api/v1/portal/acct", "")),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";

vi.setConfig({ testTimeout: 20_000 }); // whole boards are drawn here, on machines that may be busy

const NOTES = "Ship it soon.\n\n- [ ] Book the room\n- [x] Ask Zoe\n- [ ] Send the slides\n\n```\n- [ ] code\n```\nThe end";
const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "u1", name: "Teammate" }, via: null, createdAt: 1, updatedAt: 10, commentCount: 0, ...o,
});
let tasks: Task[] = [], write = true, review = false;
let hold: (() => Promise<void>) | null = null, fail: (() => unknown) | null = null;
const saves: Body[] = [];
const root = document.createElement("div");
document.body.append(root);
const clash = (current: string) => Object.assign(new Error("Someone else changed this."), { code: "conflict", detail: { reason: "field_conflict", field: "notes", current } });

beforeEach(() => {
  h.kv.clear(); write = true; review = false; hold = null; fail = null; saves.length = 0;
  tasks = [task("a", { notes: NOTES }), task("b", { order: 1, notes: "Just words" })];
  h.request.mockImplementation(async (_a: string, method: string, path: string, body?: Body) => {
    if (method === "GET" && path.endsWith("/board")) return {
      board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true, fields: [],
        columns: [{ id: "todo", name: "To do" }, { id: "review", name: "Review" }, { id: "done", name: "Done" }],
        ...(review ? { reviewWorkflow: { reviewColumn: "review", doneColumn: "done", reviewerId: "ana", revision: "r1" } } : {}) },
      tasks: structuredClone(tasks), people: [{ id: "ana", name: "Ana", email: "a@x.test", role: "member" }], can: { write, columns: false, delete: true } };
    if (method === "GET" && path.includes("/milestones")) return { milestones: [] };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: { id: "ana", name: "Ana" } };
    if (path.endsWith("/comments")) return { comments: [] };
    if (path.includes("/decision")) throw Object.assign(new Error("Not found."), { code: "not_found", status: 404 });
    const t = tasks.find((x) => x.id === /tasks\/([^/]+)/.exec(path)?.[1]);
    if (!t) return {};
    if (method === "GET") return { task: structuredClone(t), comments: [] };
    if (!body) return {};
    saves.push(structuredClone(body));
    await hold?.();
    const no = fail?.();
    if (no) throw no;
    if (path.endsWith("/move")) { t.column = body.column ?? t.column; t.updatedAt++; return { task: structuredClone(t) }; }
    if (body.notes !== undefined && body.base && body.base.notes !== t.notes) throw clash(t.notes);
    if (body.notes !== undefined) t.notes = body.notes.trimEnd();
    if (body.title) t.title = String(body.title);
    if (body.column) t.column = body.column;
    t.updatedAt++;
    return { task: structuredClone(t) };
  });
});
afterEach(async () => { await act(() => render(null, root)); h.request.mockReset(); h.toast.mockReset(); h.toastError.mockReset(); h.on.clear(); });

const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const SHARED = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
const mount = async (ctx: Ctx = SHARED) => { await act(async () => render(<Board ctx={ctx} />, root)); await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle(); };
const press = async (el: Element | null | undefined) => { if (!(el instanceof HTMLElement)) throw new Error("nothing to press"); await act(async () => { el.focus(); el.click(); }); await settle(); };
const key = async (k: string, o: KeyboardEventInit = {}, el: Element | null = document.activeElement) => { await act(async () => { (el ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await settle(); };
const type = async (el: HTMLTextAreaElement | HTMLInputElement | null | undefined, value: string) => { if (!el) throw new Error("no field"); await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const card = (id: string) => root.querySelector<HTMLElement>(`[data-task="${id}"]`);
const open = async (id: string) => { await press(card(id)); await vi.waitFor(() => expect(sheet()).toBeTruthy()); await settle(); };
const sheet = () => root.querySelector<HTMLElement>(".mini-sheet");
const rows = () => [...root.querySelectorAll<HTMLElement>(".step")];
const list = () => rows().map((r) => `${r.querySelector<HTMLInputElement>("input")?.checked ? "x" : "-"} ${r.querySelector(".step-text")?.textContent}`);
const tick = (i: number) => press(rows()[i]?.querySelector("input"));
const field = () => root.querySelector<HTMLTextAreaElement>(".step-field textarea");
const box = () => root.querySelector<HTMLTextAreaElement>("#ts-notes");
const byText = (text: string, inside: ParentNode = document) => [...inside.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const primary = () => root.querySelector<HTMLButtonElement>(".mini-sheet .df .btn.primary");
const teammate = (notes: string, o: Partial<Task> = {}) => { const t = tasks[0]; if (t) Object.assign(t, { notes, updatedAt: t.updatedAt + 5, ...o }); };
const now = () => tasks[0]?.notes ?? "";

it("says how many steps are done on the card and in the table, and nothing on a task without steps", async () => {
  await mount();
  expect(card("a")?.querySelector(".steps-badge")?.textContent).toBe(" 1/31 of 3 steps done");
  expect(card("b")?.querySelector(".steps-badge")).toBeNull();
  await key("v", {}, document.body);
  await vi.waitFor(() => expect(root.querySelector(".tv")).toBeTruthy());
  expect([...root.querySelectorAll(".tv .steps-badge")].map((x) => x.textContent?.trim())).toEqual(["1/31 of 3 steps done"]);
  await open("b");
  expect([root.querySelector(".steps"), byText("Add steps") !== undefined, byText("Turn the list into steps")]).toEqual([null, true, undefined]);
});

it("saves a tick by itself, sends only the notes, and shows it on the card with the sheet still open", async () => {
  await mount(); await open("a");
  expect([list(), root.querySelector(".steps-count")?.textContent]).toEqual([["- Book the room", "x Ask Zoe", "- Send the slides"], "1 of 3 done"]);
  await tick(0);
  expect(saves.map((b) => [Object.keys(b).sort(), b.notes])).toEqual([[["base", "notes"], NOTES.replace("[ ] Book", "[x] Book")]]);
  expect([now(), box()?.value, primary()?.disabled]).toEqual([NOTES.replace("[ ] Book", "[x] Book"), now(), true]);
  expect(card("a")?.querySelector(".steps-badge")?.textContent).toContain("2 of 3");
  expect(root.querySelector('.steps [role="status"]')?.textContent).toBe("“Book the room” is done. 2 of 3 steps done.");
  await key("z", { metaKey: true, ctrlKey: true }, rows()[0]?.querySelector("input"));
  expect([now(), root.querySelector(".steps-note")?.textContent]).toEqual([NOTES, "Undone."]);
  await press(byText("Close")); expect(sheet()).toBeNull();
});

it("leaves unsaved typing in the sheet alone, and Save then keeps both", async () => {
  await mount(); await open("a");
  await type(box(), `${NOTES}\nMore from me`);
  await tick(2);
  expect(now()).toBe(NOTES.replace("[ ] Send", "[x] Send"));
  expect([box()?.value, primary()?.disabled]).toEqual([`${NOTES.replace("[ ] Send", "[x] Send")}\nMore from me`, false]);
  await press(primary());
  expect([now(), sheet(), saves[1]?.base?.notes]).toEqual([`${NOTES.replace("[ ] Send", "[x] Send")}\nMore from me`, null, NOTES.replace("[ ] Send", "[x] Send")]);
});

it("keeps what a teammate wrote meanwhile, and shows it", async () => {
  await mount(); await open("a");
  teammate(NOTES.replace("Ship it soon.", "Ship it on Friday.").replace("[ ] Send", "[x] Send"));
  await tick(0);
  const both = NOTES.replace("Ship it soon.", "Ship it on Friday.").replace("[ ] Send", "[x] Send").replace("[ ] Book", "[x] Book");
  expect([now(), box()?.value, list()]).toEqual([both, both, ["x Book the room", "x Ask Zoe", "x Send the slides"]]);
});

it("says so when a teammate changed that very step, and shows theirs", async () => {
  await mount(); await open("a");
  teammate(NOTES.replace("Book the room", "Book the big room"));
  await tick(0);
  expect([now().includes("- [ ] Book the big room"), list()[0], primary()?.disabled]).toEqual([true, "- Book the big room", true]);
  expect(root.querySelector('.steps [role="alert"]')?.textContent).toBe("Someone changed this step in the meantime, so nothing was saved. The steps are up to date now.");
  await type(box(), `${now()}\nTyping`); teammate(now().replace("[x] Ask Zoe", "[x] Ask Zoe and Ana"));
  await tick(1);
  expect([box()?.value.endsWith("Typing"), list()[1], now().includes("Ana")]).toEqual([true, "x Ask Zoe", true]);
});

it("keeps a change that could not be saved in the notes, for Save to try again", async () => {
  await mount(); await open("a");
  fail = () => Object.assign(new Error("x"), { code: "network_error" });
  await tick(0);
  expect(root.querySelector('.steps [role="alert"]')?.textContent).toBe("This was not saved. The portal could not be reached. Check your connection and try again. Your change is still here: press Save to try again.");
  expect([list()[0], now(), primary()?.disabled]).toEqual(["x Book the room", NOTES, false]);
  fail = null; await press(primary());
  expect(now()).toBe(NOTES.replace("[ ] Book", "[x] Book"));
});

it("saves quick ticks one after another, waits for them before Save, and finishes after the sheet is closed", async () => {
  await mount(); await open("a");
  let go = () => {};
  hold = () => new Promise<void>((r) => { go = r; });
  await tick(0); await tick(2);
  expect([saves.length, list()]).toEqual([1, ["x Book the room", "x Ask Zoe", "x Send the slides"]]);
  await type(root.querySelector<HTMLTextAreaElement>(".sheet-title"), "New title"); await press(primary());
  hold = null; await act(async () => { go(); }); await settle();
  const all = NOTES.replace("[ ] Book", "[x] Book").replace("[ ] Send", "[x] Send");
  expect([saves.map((b) => Object.keys(b).sort().join()), now(), tasks[0]?.title, sheet()]).toEqual([["base,notes", "base,notes", "base,title"], all, "New title", null]);
  await open("a"); hold = () => new Promise<void>((r) => { go = r; });
  await tick(0); await press(byText("Close"));
  expect(sheet()).toBeNull();
  fail = () => Object.assign(new Error("x"), { code: "forbidden" }); hold = null; await act(async () => { go(); }); await settle();
  expect(h.toastError.mock.calls[0]?.[0]).toMatch(/^“New title”: This was not saved\./);
});

it("adds steps with Enter one after another, takes a paste of many lines, and Escape stops without closing the sheet", async () => {
  await mount(); await open("b"); await press(byText("Add steps"));
  expect(document.activeElement).toBe(field());
  await type(field(), "First 🎉"); await key("Enter");
  await key("Enter"); // nothing typed: nothing added
  await type(field(), "Second"); await key("Enter", { isComposing: true });
  expect(tasks[1]?.notes).toBe("Just words\n\n- [ ] First 🎉");
  await key("Enter");
  expect([tasks[1]?.notes, document.activeElement === field(), field()?.value]).toEqual(["Just words\n\n- [ ] First 🎉\n- [ ] Second", true, ""]);
  const paste = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(paste, "clipboardData", { value: { getData: () => "• milk\r\n[x] eggs\n\n" } });
  await act(async () => { field()?.dispatchEvent(paste); }); await settle();
  expect(list()).toEqual(["- First 🎉", "- Second", "- milk", "x eggs"]);
  await type(field(), "not this"); await key("Escape");
  expect([sheet() !== null, field(), document.activeElement?.textContent, list().length]).toEqual([true, null, "Add a step", 4]);
  await press(byText("Undo", root)); // the paste, at once
  expect(list()).toEqual(["- First 🎉", "- Second"]);
  await press(byText("Add a step")); await type(field(), "Left in the field"); await press(byText("Close"));
  expect([sheet(), tasks[1]?.notes.endsWith("- [ ] Left in the field")]).toEqual([null, true]);
});

it("renames, moves and deletes from the keyboard with the focus kept, and puts each back", async () => {
  await mount(); await open("a");
  const at = () => { const row = document.activeElement?.closest(".step"); return row ? rows().indexOf(row as HTMLElement) : -1; };
  await act(async () => rows()[0]?.querySelector<HTMLElement>("input")?.focus());
  await key("ArrowDown"); expect(at()).toBe(1); await key("ArrowUp");
  await key("ArrowDown", { altKey: true });
  expect([list(), at(), now()]).toEqual([["x Ask Zoe", "- Book the room", "- Send the slides"], 1, NOTES.replace("- [ ] Book the room\n- [x] Ask Zoe", "- [x] Ask Zoe\n- [ ] Book the room")]);
  await key("z", { ctrlKey: true, metaKey: true }); expect(now()).toBe(NOTES);
  await act(async () => rows()[2]?.querySelector<HTMLElement>("input")?.focus());
  await key("Enter"); await type(field(), "Send the deck"); await key("Enter");
  expect([now(), document.activeElement?.textContent]).toEqual([NOTES.replace("Send the slides", "Send the deck"), "Send the deck"]);
  await press(document.activeElement); await type(field(), "no"); await key("Escape");
  expect([now().includes("Send the deck"), sheet() !== null]).toEqual([true, true]);
  await act(async () => rows()[1]?.querySelector<HTMLElement>("input")?.focus());
  await key("Delete");
  expect([list(), at(), root.querySelector(".steps-note span")?.textContent]).toEqual([["- Book the room", "- Send the deck"], 1, "“Ask Zoe” deleted."]);
  await press(byText("Undo", root));
  expect(now()).toBe(NOTES.replace("Send the slides", "Send the deck"));
  await press(rows()[2]?.querySelector('[aria-label^="More for"]')); await press([...document.querySelectorAll('[role="menuitem"]')].find((x) => x.querySelector(".t")?.textContent === "Move up"));
  expect(list()).toEqual(["- Book the room", "- Send the deck", "x Ask Zoe"]);
});

it("folds the notes box away while the steps already say all of it, and keeps it open once used", async () => {
  const fold = () => root.querySelector(".notes-fold .mini-disc-head");
  if (tasks[1]) tasks[1].notes = "- [ ] a\r\n- [x] b";
  await mount(); await open("a"); expect([fold(), box()?.closest("[hidden]")]).toEqual([null, null]);
  await press(byText("Close")); await open("b");
  expect([fold()?.getAttribute("aria-expanded"), box()?.closest("[hidden]") !== null]).toEqual(["false", true]);
  await tick(0); expect([tasks[1]?.notes, primary()?.disabled]).toEqual(["- [x] a\r\n- [x] b", true]);
  await press(fold()); expect(box()?.closest("[hidden]")).toBeNull();
  const same = box(); await type(same, "- [x] a\n- [x] b\nAnd more"); await settle();
  expect(box()).toBe(same); // still the box that is typed in
  await press(fold()); // closed with other words in it: a plain box
  await vi.waitFor(() => expect([fold(), document.activeElement]).toEqual([null, box()]));
  await press(primary()); expect(tasks[1]?.notes).toBe("- [x] a\r\n- [x] b\r\nAnd more");
});

it("turns a plain list into steps, and back", async () => {
  if (tasks[1]) tasks[1].notes = "Bring:\r\n- milk\r\n- eggs\r\n";
  await mount(); await open("b"); await press(byText("Turn the list into steps"));
  expect(tasks[1]?.notes).toBe("Bring:\r\n- [ ] milk\r\n- [ ] eggs");
  expect(document.activeElement).toBe(rows()[0]?.querySelector("input"));
  await press(byText("Undo", root));
  expect([tasks[1]?.notes, rows().length]).toEqual(["Bring:\r\n- milk\r\n- eggs", 0]);
});

it("offers the next place once every step is done: Done, or the review a board asks for", async () => {
  if (tasks[0]) tasks[0].notes = "- [ ] Only one";
  await mount(); await open("a");
  expect(byText("Move to Done")).toBeUndefined();
  await tick(0); await press(byText("Move to Done"));
  expect([tasks[0]?.column, sheet(), root.querySelector(".tb-undo-btn") !== null]).toEqual(["done", null, true]);
  await open("a"); expect(byText("Move to Done")).toBeUndefined();
  await act(() => render(null, root));
  review = true; if (tasks[0]) tasks[0].column = "todo";
  await mount(); await open("a");
  expect(byText("Move to Done")).toBeUndefined();
  await press(byText("Move to Review"));
  expect(tasks[0]?.column).toBe("review");
});

it("asks before it leaves unsaved edits behind", async () => {
  if (tasks[0]) tasks[0].notes = "- [x] Only one";
  await mount(); await open("a"); await type(root.querySelector<HTMLTextAreaElement>(".sheet-title"), "Changed");
  await press(byText("Move to Done"));
  expect([sheet()?.textContent?.includes("Discard your changes?"), tasks[0]?.column]).toEqual([true, "todo"]);
});

it("shows the steps to someone who can only read, says why they cannot be ticked", async () => {
  write = false; await mount(); await open("a");
  expect([list().length, rows()[0]?.querySelector("input")?.disabled, root.querySelector(".step button, .step-add"), byText("Add steps")]).toEqual([3, true, null, undefined]);
  expect(root.querySelector(".steps-why")?.textContent).toContain("You can view this board but not change it");
});

it("holds a tick for Save on a task whose agent run is approved, and ticks a decision like any other", async () => {
  Object.assign(tasks[0] ?? {}, { risk: "high", approvalStatus: "approved" });
  await mount(); await open("a"); await tick(0);
  expect([saves.length, list()[0], primary()?.disabled, root.querySelector(".steps-why")?.textContent?.includes("need a new approval")]).toEqual([0, "x Book the room", false, true]);
  await press(primary());
  expect([saves.length, now().includes("[x] Book")]).toEqual([1, true]);
  await act(() => render(null, root));
  Object.assign(tasks[0] ?? {}, { risk: null, approvalStatus: "none", labels: ["decision"] });
  await mount(); await open("a"); await tick(2);
  expect(now()).toContain("[x] Send the slides");
});

it("works with two hundred steps and with full notes", async () => {
  if (tasks[0]) tasks[0].notes = Array.from({ length: 200 }, (_, i) => `- [ ] Step ${i + 1}`).join("\n");
  if (tasks[1]) tasks[1].notes = `- [ ] a\n${"é".repeat(9_991)}`;
  await mount(); await open("a"); await tick(150);
  expect([rows().length, now().split("\n")[150]]).toEqual([200, "- [x] Step 151"]);
  await press(byText("Close")); await open("b"); await press(byText("Add a step")); await type(field(), "One more"); await key("Enter");
  expect([root.querySelector('.steps [role="alert"]')?.textContent, field()?.value, tasks[1]?.notes.length]).toEqual(["These notes are full. Shorten them to make room for more steps.", "One more", 9_999]);
  await key("Escape"); await tick(0);
  expect(tasks[1]?.notes.startsWith("- [x] a")).toBe(true);
});

it("works on the personal board, and keeps what an agent wrote there meanwhile", async () => {
  const WS = "local:w", k = personalKey(WS), state = () => h.kv.get(k) as { tasks: Task[] };
  h.kv.set(k, { v: 1, seq: 9, createdAt: 1, tasks: [task("a", { boardId: k, workspaceId: WS, projectId: null, column: PERSONAL_COLUMNS[0]?.id ?? "todo", createdBy: { id: "me", name: "You" }, notes: "- [ ] a\n- [ ] b" })], comments: [], deps: [] });
  await mount({ workspace: WS }); await open("a");
  h.kv.set(k, { ...state(), tasks: state().tasks.map((t) => ({ ...t, notes: "- [ ] a\n- [x] b\nFound more.", updatedAt: 90 })) });
  await tick(0);
  expect([state().tasks[0]?.notes, list(), box()?.value]).toEqual(["- [x] a\n- [x] b\nFound more.", ["x a", "x b"], "- [x] a\n- [x] b\nFound more."]);
  await press(byText("Move to Done"));
  expect(state().tasks[0]?.column).toBe(PERSONAL_COLUMNS.at(-1)?.id);
});

it("shows in a step's menu the keys that do the same from its row", async () => {
  await mount();
  await open("a");
  await press(rows()[0]?.querySelector(".step-more button"));
  const keysOf = (label: string) => [...document.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent?.startsWith(label))?.querySelector(".mi-k")?.textContent;
  expect(keysOf("Rename")).toBe("F2");
  expect(keysOf("Move down")).toBe("Alt+↓");
});
