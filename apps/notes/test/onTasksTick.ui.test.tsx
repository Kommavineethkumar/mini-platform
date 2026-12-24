// @vitest-environment happy-dom
// The bar under a note: where it came from, how many of its tasks are finished on Board, and ticking those here.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const m = vi.hoisted(() => ({ kv: new Map<string, unknown>(), answer: {} as unknown, call: vi.fn(), openView: vi.fn(), toastError: vi.fn() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  context: { workspace: "local:ws_1" }, kv: { get: async (k: string) => m.kv.get(k), set: async (k: string, v: unknown) => { m.kv.set(k, v); } },
  cap: async () => ({ actions: [{ id: "teamboard.work.tasks.v1" }] }), call: m.call, onActive: (cb: (a: boolean) => void) => { cb(true); return () => {}; },
  ui: { openView: m.openView, toastError: m.toastError },
} }));
import { CameFrom } from "../src/ui/CameFrom";
import { OnTasks, useOnBoard } from "../src/ui/OnTasks";
import { sentKey, wayKey } from "../src/board/send";
import { finishedLines } from "../src/board/model";
import { MEETING_KEY } from "../src/meeting/record";
import { keepWay, readWays } from "../src/wayBack";

const TEXT = "# Offsite\n\n- [ ] Book the train\n- [ ] Collect diets\n- [x] Send the agenda\n";
const task = (id: string, title: string, done = false) => ({ id, title, column: done ? "Done" : "To do", done });
const host = document.createElement("div"); document.body.append(host);
const settle = async (n = 15) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const tick = vi.fn(async (_t: unknown, _d: boolean): Promise<string | null> => null);
const Bar = ({ text, may }: { text: string; may: boolean }) => <OnTasks noteId="n_1" said={useOnBoard("n_1").said} draft={text} tick={may ? tick : undefined} />;
const draw = async (text = TEXT, may = true) => { await act(async () => { render(<Bar text={text} may={may} />, host); }); await settle(); };
const button = (words: string) => [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.includes(words));
const press = async (words: string) => { expect(button(words)).toBeTruthy(); await act(async () => { button(words)?.click(); }); await settle(); };

beforeEach(() => { vi.clearAllMocks(); m.kv.clear(); m.answer = { tasks: [task("tsk_2", "Collect diets"), task("tsk_1", "Book the train", true)], total: 2, done: 1 }; m.call.mockImplementation(async () => m.answer); });
afterEach(() => { render(null, host); });

it("says how many are done, ticks here what is finished there, and takes that back", async () => {
  await draw();
  expect(button("2 tasks on the Board, 1 done")).toBeTruthy();
  await press("Tick it here");
  expect(tick).toHaveBeenLastCalledWith(expect.objectContaining({ noteId: "n_1", line: 2, text: "Book the train" }), true);
  await draw(TEXT.replace("[ ] Book", "[x] Book"));
  expect(host.textContent).toContain("Ticked here");
  await press("Undo");
  expect(tick).toHaveBeenLastCalledWith(expect.objectContaining({ line: 2 }), false);
  tick.mockResolvedValueOnce("This note changed. Try again.");
  await draw(); await press("Tick it here");
  expect(m.toastError).toHaveBeenCalledWith("This note changed. Try again.");
  await draw(TEXT, false);
  expect(button("Tick")).toBeUndefined();
});

it("asks about the tasks its own sheet made too, and knows their lines whatever they are called on Board", async () => {
  m.kv.set(sentKey("n_1"), { v: 1, lines: [{ key: "a", board: "local:ws_1/", words: "Collect diets", title: "Collect diets", id: "tsk_2", at: 1 }, { key: "b", board: "ws_other/", words: "Book the train", title: "Book the train", id: "tsk_9", at: 1 }] });
  m.answer = { tasks: [task("tsk_2", "Everyone's diets", true)], total: 1, done: 1 };
  await draw();
  expect(m.call).toHaveBeenCalledExactlyOnceWith("teamboard.work.tasks.v1", { from: "notes", back: { noteId: "n_1" }, tasks: ["tsk_2"] });
  await press("Tick it here");
  expect(tick).toHaveBeenCalledWith(expect.objectContaining({ line: 3 }), true);
});

it("ticks no line that only looks like a finished task", () => {
  expect(finishedLines("- [ ] Book the train and the bus", [task("tsk_1", "Book the train", true)], [], "2026-12-24")).toEqual([]);
  expect(finishedLines(TEXT, [task("tsk_1", "Book the train")], [], "2026-12-24")).toEqual([]);
});

it("leads back to what a note was made of, and lists several behind one line", async () => {
  const way = { app: "dev.mini.teamboard", name: "Board", title: "Renew the passport", view: "main", params: { task: "tsk_9" } };
  await keepWay("n_1", way, true);
  await act(async () => { render(<CameFrom noteId="n_1" />, host); }); await settle();
  await press("From Board: Renew the passport");
  expect(m.openView).toHaveBeenLastCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_9" } });
  const chat = { app: "dev.mini.agent", name: "Agent", title: "Which visa", view: "main", params: { conversation: "c1" } };
  await keepWay("n_1", chat, true); await keepWay("n_1", chat, true);
  render(null, host); await act(async () => { render(<CameFrom noteId="n_1" />, host); }); await settle();
  await press("From 2 places"); await press("Which visa");
  expect(m.openView).toHaveBeenLastCalledWith({ app: "dev.mini.agent", view: "main", params: { conversation: "c1" } });
  await keepWay("n_1", chat, false); expect(await readWays("n_1")).toEqual([way]);
  // Nothing that is not a way back is read as one, and a note written here says nothing.
  m.kv.set(wayKey("n_2"), { v: 1, list: [{ app: "x y", name: "Bad", view: "main", params: {} }, null, { app: "dev.a.b", name: "A" }] });
  render(null, host); await act(async () => { render(<CameFrom noteId="n_2" />, host); }); await settle();
  expect(host.innerHTML).toBe("");
});

it("leads back to the event its notes were taken for, on that day", async () => {
  m.kv.set(MEETING_KEY, { meetings: [{ key: "me:ev-1@2026-12-29", series: "me:ev-1", start: Date.UTC(2026, 11, 29, 12), noteId: "n_7", at: 1 }, { key: "ev-2", start: new Date(2026, 11, 30, 9).getTime(), noteId: "n_8", at: 2 }] });
  await act(async () => { render(<CameFrom noteId="n_7" />, host); }); await settle();
  await press("From Schedule");
  expect(m.openView).toHaveBeenLastCalledWith({ app: "dev.mini.schedule", view: "main", params: { eventId: "ev-1", day: "2026-12-29" } });
  expect(await readWays("n_8")).toMatchObject([{ app: "dev.mini.schedule", params: { eventId: "ev-2", day: "2026-12-30" } }]);
  expect(await readWays("n_9")).toEqual([]);
});
