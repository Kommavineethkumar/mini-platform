// @vitest-environment happy-dom
// A pinned task, event and note as a person meets them: they show how the thing is now, a tick is a tick in the thing itself, and
// one that is gone says so and can be taken off.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

let aud: Record<string, unknown> = {};
vi.mock("@mini/sdk", async () => ({
  mini: { context: { workspace: "w" }, get audience() { return aud; }, redactWidget: (d: unknown, p: string | undefined, s: "dashboard") => redactWidgetOutput(d, p, { ...aud, surface: s }), on: () => () => {}, ui: { setTitle: () => {} }, intents: { send: async () => ({ ok: true }) } },
}));
import { redactWidgetOutput } from "@mini/types";
import type { Instance } from "../src/core/types";
import { modal } from "../src/ui/ctx";
import { audience } from "../src/ui/Redacted";
import { button, decl, labHost, mountLab, press, settle, type LabHost } from "./labKit";

let root: HTMLElement;
beforeEach(() => { aud = {}; audience.value = {}; vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }); root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.innerHTML = ""; vi.unstubAllGlobals(); });

const DECLS = [decl("dev.mini.notes", "pinned", { appName: "Notes" }), decl("dev.mini.schedule", "next", { appName: "Schedule" }), decl("dev.mini.teamboard", "due", { appName: "Board" })];
const pinned = (from: string, title: string, params: Record<string, unknown>, text = "sent"): Instance => ({ id: "p1", ref: { t: "builtin", id: "note" }, size: "m", input: { text, title, from, back: { view: "main", params }, at: Date.now() - 86_400_000 } });
const TASK = pinned("dev.mini.teamboard", "Poster", { task: "tsk_1" });
const NOTE = pinned("dev.mini.notes", "Shopping", { noteId: "n1" }, "Shopping\n- [ ] milk");
const tile = () => { const t = root.querySelector<HTMLElement>('section.w[data-kind="note"]'); if (!t) throw new Error("no tile"); return t; };
const board = (columnId: string, title = "Send the poster files") => ({ board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: columnId ? [{ id: "tsk_1", title, column: columnId === "done" ? "Done" : "To do", columnId, due: null }] : [] });
const mount = async (inst: Instance, answers: Record<string, unknown>, over: Partial<LabHost> = {}) => { const h = labHost(DECLS, { answers, ...over }); return { h, ...(await mountLab(root, { host: h, items: [inst], workspace: () => "w" })) }; };

it("a task shows its words and column now, and its tick finishes it on the board, with Undo", async () => {
  const ran: unknown[] = [];
  const { h, store } = await mount(TASK, { "teamboard.tasks.list.v1": board("todo") }, { invokePerson: async (a, i) => { ran.push([a, i]); h.answers["teamboard.tasks.list.v1"] = board((i as { column: string }).column); return {}; } });
  expect(tile().textContent).toContain("Send the poster files");
  expect(tile().textContent).toContain("To do");
  await press("Mark done: Send the poster files");
  expect(ran).toEqual([["teamboard.task.update.v1", { id: "tsk_1", column: "done" }]]);
  expect(tile().textContent).toContain("Done");
  expect(button("Remove Send the poster files from the Dashboard")).toBeDefined();
  await press("Undo");
  expect(ran[1]).toEqual(["teamboard.task.update.v1", { id: "tsk_1", column: "todo" }]);
  expect(button("Mark done: Send the poster files")).toBeDefined();
  store.dispose();
});

it("a task that is gone says so and can be taken off; one that can't be asked for keeps what was sent", async () => {
  const { store } = await mount(TASK, { "teamboard.tasks.list.v1": board("") });
  expect(tile().textContent).toContain("It isn't on this board any more.");
  await press("Remove Poster from the Dashboard");
  expect(store.doc.value?.items).toEqual([]);
  store.dispose();
  render(null, root);
  const again = await mount(TASK, { "teamboard.tasks.list.v1": new Error("no") });
  expect(tile().textContent).toContain("Poster");
  expect(tile().textContent).toContain("Couldn't check just now");
  expect(button(/^Mark done/)).toBeUndefined();
  again.store.dispose();
});

it("an event is a countdown to when it is now, and opens in Schedule", async () => {
  const d = new Date(); d.setDate(d.getDate() + 3); d.setHours(10, 0, 0, 0);
  const { h, store } = await mount(pinned("dev.mini.schedule", "Design review", { eventId: "e1", day: "2026-01-01" }), { "schedule.event.when.v1": { found: true, start: d.getTime(), end: d.getTime() + 3_600_000 } });
  expect(h.reads).toContainEqual({ action: "schedule.event.when.v1", input: { id: "e1", day: "2026-01-01" } });
  expect(root.querySelector(".cd-fig")?.textContent).toBe("3 days to go");
  await press(/^Design review: 3 days to go/);
  expect(h.opened).toEqual([{ app: "dev.mini.schedule", view: "main", params: { eventId: "e1", day: "2026-01-01" } }]);
  store.dispose();
});

it("a note shows its own words now, and a tick is a tick in the note", async () => {
  const ran: unknown[] = [];
  const { store } = await mount(NOTE, { "notes.get.v1": { note: { title: "Groceries", text: "# Groceries\n- [ ] milk\n- [ ] eggs", updatedAt: Date.now() } } }, { invokePerson: async (a, i) => { ran.push([a, i]); return {}; } });
  expect(tile().getAttribute("aria-label")).toMatch(/^Groceries/);
  expect(tile().textContent).toContain("0 of 2 done");
  expect(tile().textContent).toContain("Changed");
  await act(async () => { tile().querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1].click(); });
  expect(ran).toEqual([["notes.todo.set.v1", { id: "n1", line: 2, text: "eggs", done: true, expectedWorkspace: "w" }]]);
  await settle();
  store.dispose();
});

it("a locked note has no boxes to tick here: its rows are read, and the way to tick them is said", async () => {
  const { h, store } = await mount(NOTE, { "notes.get.v1": { note: { title: "Groceries", text: "# Groceries\n- [x] milk\n- [ ] eggs", agentAccess: "read", updatedAt: Date.now() } } });
  expect(tile().querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
  expect([...tile().querySelectorAll(".pin-check")].map((x) => [x.textContent, x.getAttribute("title")])).toEqual([["✓milk, done", "This note is locked for other apps. Tick it in Notes."], ["•eggs", "This note is locked for other apps. Tick it in Notes."]]);
  await press(/^From Notes/);
  expect(h.opened).toEqual([{ app: "dev.mini.notes", view: "main", params: { noteId: "n1" } }]);
  store.dispose();
});

it("a note that is gone offers to keep the copy, which is then only a copy", async () => {
  const { store } = await mount(NOTE, { "notes.get.v1": Object.assign(new Error("No note with id n1"), { code: "worker_error" }) });
  expect(tile().textContent).toContain("It was deleted in Notes, or is in its Trash.");
  await press("Keep the copy");
  expect(tile().textContent).toContain("milk");
  expect(tile().textContent).toContain("Copied");
  expect(store.doc.value?.items[0].input).not.toHaveProperty("back");
  store.dispose();
});

it("a selection of a note stays the words that were selected", async () => {
  const { store } = await mount(NOTE, { "notes.get.v1": { note: { title: "Shopping", text: "Shopping\n- [ ] milk\n- [ ] eggs", updatedAt: 1000 } } });
  expect(tile().textContent).not.toContain("eggs");
  expect(store.doc.value?.items[0].input).toHaveProperty("part", true);
  store.dispose();
});

it("a countdown asks for a day, then counts to it under its own name", async () => {
  const { store } = await mount({ id: "c1", ref: { t: "builtin", id: "countdown" }, size: "s" }, {});
  expect(button("Pick a day…")).toBeDefined();
  const d = new Date(); d.setDate(d.getDate() + 12);
  await act(async () => { store.setSettings("c1", { day: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }); store.rename("c1", "Lisbon"); });
  await settle();
  expect(root.querySelector(".cd-fig")?.textContent).toBe("12 days to go");
  expect(root.querySelector('section.w[data-kind="countdown"]')?.getAttribute("aria-label")).toMatch(/^Lisbon/);
  store.dispose();
});

it("a countdown added from the catalog asks for its day at once", async () => {
  const { store } = await mount({ id: "k", ref: { t: "builtin", id: "clock" }, size: "s" }, {});
  await act(async () => { store.editing.value = true; });
  await settle();
  await vi.waitFor(() => expect(button("Add Countdown")).toBeDefined());
  await press("Add Countdown");
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"] input[type="date"]')).not.toBeNull());
  expect(store.doc.value?.items).toHaveLength(2);
  // Nothing is wrong yet: an empty day is only said to be missing once Save is pressed.
  const said = () => document.querySelector('[role="dialog"]')?.textContent ?? "";
  expect(said()).not.toContain("Day is needed.");
  await press("Save");
  expect(said()).toContain("Day is needed.");
  await act(async () => { modal.value = null; });
  store.dispose();
});
