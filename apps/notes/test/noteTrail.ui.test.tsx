// @vitest-environment happy-dom
// The quiet row under a note: where it came from, and where its to-dos are on Board now, whichever way they went there.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const m = vi.hoisted(() => ({ kv: new Map<string, unknown>(), tasks: [] as Record<string, unknown>[], ctx: { workspace: "local:ws_1" } as Record<string, unknown>, invoke: vi.fn(), openView: vi.fn(), toastError: vi.fn(), cbs: new Map<string, (v: unknown) => void>() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  get context() { return m.ctx; }, kv: { get: async (k: string) => m.kv.get(k), set: async (k: string, v: unknown) => { m.kv.set(k, v); } },
  on: (n: string, cb: (v: unknown) => void) => { m.cbs.set(n, cb); return () => {}; }, invokeOrWait: m.invoke, ui: { openView: m.openView, toastError: m.toastError },
} }));
import { NoteTrail } from "../src/ui/NoteTrail";
import { sentKey, wayKey, wentKey } from "../src/board/send";

const TEXT = "# Offsite\n\n- [ ] Book the train\n- [ ] Collect diets\n- [x] Send the agenda\n";
const task = (id: string, title: string, columnId: string, from?: string) => ({ id, title, columnId, column: columnId === "done" ? "Done" : "Doing", ...(from ? { from: { view: "main", params: { noteId: from } } } : {}) });
const host = document.createElement("div"); document.body.append(host);
const settle = async (n = 15) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const flush = vi.fn(async () => true), tick = vi.fn(async (_t: unknown, _d: boolean): Promise<string | null> => null);
const draw = async (text = TEXT, fixed = false) => { await act(async () => { render(<NoteTrail noteId="n_1" draft={text} fixed={fixed} again="" flush={flush} tick={tick} />, host); }); await settle(); };
const button = (words: string) => [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.includes(words));
const press = async (words: string) => { expect(button(words)).toBeTruthy(); await act(async () => { button(words)?.click(); }); await settle(); };

beforeEach(() => {
  vi.clearAllMocks(); m.kv.clear(); m.ctx = { workspace: "local:ws_1" }; m.tasks = [];
  m.invoke.mockImplementation(async () => ({ status: "ok", output: { board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: m.tasks } }));
});
afterEach(() => { render(null, host); });

it("is not there, and asks Board nothing, for a note that went nowhere", async () => {
  await draw();
  expect(host.innerHTML).toBe("");
  expect(m.invoke).not.toHaveBeenCalled();
});

it("counts the tasks of a note sent with Send to…, shows each, and ticks here what is finished there", async () => {
  m.kv.set(wentKey("n_1"), true);
  m.tasks = [task("tsk_1", "Book the train", "done", "n_1"), task("tsk_2", "Collect diets", "todo", "n_1"), task("tsk_3", "Something else", "todo"), task("tsk_4", "Another note", "todo", "n_2")];
  await draw();
  expect(button("2 tasks on Board, 1 done")?.getAttribute("aria-haspopup")).toBe("menu");
  await press("2 tasks on Board, 1 done");
  expect([...document.querySelectorAll('[role="menuitem"]')].map((r) => r.querySelector(".t")?.firstChild?.textContent)).toEqual(["Collect diets", "Book the train", "Open Board"]);
  await press("Collect diets");
  expect(m.openView).toHaveBeenLastCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_2" } });
  await press("Tick it here");
  expect(flush).toHaveBeenCalled();
  expect(tick).toHaveBeenLastCalledWith(expect.objectContaining({ noteId: "n_1", line: 2, text: "Book the train" }), true);
  await draw(TEXT.replace("[ ] Book", "[x] Book"));
  expect(host.textContent).toContain("Ticked here");
  await press("Undo");
  expect(tick).toHaveBeenLastCalledWith(expect.objectContaining({ line: 2 }), false);
});

it("counts what the note's own sheet sent, says when it cannot tick, and offers no tick where the note is fixed", async () => {
  m.kv.set(sentKey("n_1"), { v: 1, lines: [{ key: "a", board: "local:ws_1/", words: "Collect diets", title: "Collect diets", id: "tsk_2", at: 1 }] });
  m.tasks = [task("tsk_2", "Collect all diets", "done")];
  tick.mockResolvedValueOnce("This note changed. Try again.");
  await draw();
  expect(button("1 task on Board, done")).toBeTruthy();
  await press("Tick it here");
  expect(m.toastError).toHaveBeenCalledWith("This note changed. Try again.");
  await draw(TEXT, true);
  expect(button("Tick")).toBeUndefined();
  // Deleted on Board: there is nothing to say any more.
  m.tasks = []; await act(async () => { window.dispatchEvent(new Event("focus")); }); await settle();
  expect(host.innerHTML).toBe("");
});

it("leads back to what the note was made of, and never asks a team's board", async () => {
  m.ctx = { workspace: "ws_t", org: "org_1", account: "a" };
  m.kv.set(wentKey("n_1"), true);
  m.kv.set(wayKey("n_1"), { v: 1, list: [{ app: "dev.mini.teamboard", name: "Board", title: "Renew passport", view: "main", params: { task: "tsk_9" } }, { app: "x y", name: "Bad", view: "main", params: {} }] });
  await draw();
  await press("Renew passport · Board");
  expect(m.openView).toHaveBeenLastCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_9" } });
  expect(host.querySelectorAll("button")).toHaveLength(1);
  expect(m.invoke).not.toHaveBeenCalled();
});
