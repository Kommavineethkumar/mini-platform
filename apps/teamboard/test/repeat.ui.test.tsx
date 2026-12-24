// @vitest-environment happy-dom
// Repeating tasks on the real board and sheet: a personal one, and a team's with the portal's rules for what is saved.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setOverlayHold, setOverlayReady } from "@mini/kit";
import { dayString } from "../src/core";
import type { Ctx, Task } from "../src/core";
import { type PersonalState, personalApi, personalKey } from "../src/personal";
import type { NewTask, TaskPatch } from "../src/portal";
import { dayWords, nextDate, notesBody, readPattern, repeatOf } from "../src/repeat";
import type { Repeat } from "../src/repeat";
import { ME, PRIYA } from "./fake-portal";
import { refuse, teamBoard } from "./repeat-portal";

const h = vi.hoisted(() => ({ request: vi.fn(), toast: vi.fn(), toastError: vi.fn(), kv: new Map<string, unknown>(), settings: {} as Record<string, unknown>, context: { workspace: "local:ws_1" } as Record<string, string>, live: (() => {}) as () => void }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, get context() { return h.context; }, get settings() { return h.settings; },
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async () => {},
    compareExchange: async (k: string, was: unknown, next: unknown) => { if (JSON.stringify(h.kv.get(k)) !== JSON.stringify(was)) return false; h.kv.set(k, structuredClone(next)); return true; } },
  call: async () => ({}), cap: async () => ({ actions: [] }), invoke: async () => ({ status: "error" }), ui: { toast: h.toast, toastError: h.toastError, openView() {} },
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({ comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: ({ onChange }: { onChange: () => void }) => { h.live = onChange; return true; } }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));
document.hasFocus = () => true;
vi.setConfig({ testTimeout: 20_000 }); // the whole board and its sheet, read in for the first time on a busy machine

import { Board } from "../src/Board";

const WS = "local:ws_1", TEAM = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
const must = <T,>(v: T | null | undefined, what = "that"): T => { if (v == null) throw new Error(`not on the page: ${what}`); return v; };
const pattern = (w: string, day: string): Repeat => must(readPattern(w, day));
const today = dayString(new Date());
const away = (n: number) => { const d = new Date(); return dayString(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)); };
const root = document.createElement("div");
document.body.append(root);
const settle = async (n = 14) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
const press = async (el: HTMLElement | null | undefined, what?: string) => { const b = must(el, what); await act(async () => { b.focus(); b.click(); }); await settle(); };
const choose = async (id: string, value: string) => { const s = must(document.querySelector<HTMLSelectElement>(id), id); await act(async () => { s.value = value; s.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(2); };
const button = (words: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === words);
const card = (id: string) => must(root.querySelector<HTMLElement>(`[data-task="${id}"]`), id);
const open = async (id: string) => { await press(card(id)); await vi.waitFor(() => expect(document.querySelector(".mini-sheet")).toBeTruthy(), { timeout: 5000 }); await settle(); };
const said = () => document.querySelector("#ts-repeat-said")?.textContent;
const bar = () => root.querySelector(".tb-undo-msg")?.textContent ?? "";
const move = async (id: string, key: string) => { card(id).focus(); await act(async () => { card(id).dispatchEvent(new KeyboardEvent("keydown", { key, altKey: true, bubbles: true, cancelable: true })); }); await settle(); };
beforeEach(() => { h.kv.clear(); h.settings = {}; });
afterEach(async () => { await act(() => render(null, root)); document.getElementById("mini-overlay-root")?.remove(); setOverlayHold(null); setOverlayReady(null); h.toast.mockReset(); h.toastError.mockReset(); h.request.mockReset(); });

describe("on the personal board", () => {
  const kv = { get: async (k: string) => structuredClone(h.kv.get(k)) as never, set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); } };
  const stored = () => (h.kv.get(personalKey(WS)) as PersonalState).tasks;
  const start = async (t: NewTask) => {
    h.context = { workspace: WS };
    const made = await personalApi(kv, { workspace: WS }).createTask(t);
    await act(async () => render(<Board ctx={{ workspace: WS } as Ctx} />, root));
    await vi.waitFor(() => card(made.id));
    await settle();
    return made;
  };

  it("does not repeat until somebody chooses it, gives it the first day that fits, and says so", async () => {
    const t = await start({ title: "Send the report", notes: "Numbers" });
    expect(card(t.id).querySelector(".repeat-badge")).toBeNull();
    await open(t.id);
    expect(must(document.querySelector<HTMLSelectElement>("#ts-repeat")).value).toBe("");
    const weekly = pattern("every week", today);
    await choose("#ts-repeat", `every week on ${new Date().toLocaleDateString("en-US", { weekday: "long" })}`);
    expect(said()).toBe(`Next: ${dayWords(nextDate(weekly, today, today), today)}.Due date set to today, the first day that fits.`);
    expect(must(document.querySelector<HTMLTextAreaElement>("#ts-notes")).value).toBe("Numbers");
    await press(button("Save"));
    const now = must(stored().find((x) => x.id === t.id));
    expect(now.due).toBe(today);
    expect(notesBody(now.notes)).toBe("Numbers");
    expect(repeatOf(now.notes)).toEqual(weekly);
    expect(card(t.id).querySelector(".repeat-badge")?.getAttribute("title")).toMatch(/^Repeats every week on /);
    expect(card(t.id).querySelector(".repeat-badge .sr-only")?.textContent).toMatch(/^Repeats every week on /);
  });

  it("keeps the line out of the notes box while they are written anew, and stops with Does not repeat", async () => {
    const t = await start({ title: "Send the report", notes: "Repeats every day\n\nOld", due: today });
    await open(t.id);
    const box = must(document.querySelector<HTMLTextAreaElement>("#ts-notes"));
    expect(box.value).toBe("Old");
    await act(async () => { box.value = "New\n"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(box.value).toBe("New\n");
    await press(button("Save"));
    expect(stored().find((x) => x.id === t.id)?.notes).toBe("Repeats every day\n\nNew\n");
    await open(t.id);
    await choose("#ts-repeat", "");
    await press(button("Save"));
    expect(stored().find((x) => x.id === t.id)?.notes).toBe("New\n");
  });

  it("leaves a sentence somebody is typing in the box, though it reads like the line", async () => {
    const t = await start({ title: "Call the bank", notes: "", due: today });
    await open(t.id);
    const box = must(document.querySelector<HTMLTextAreaElement>("#ts-notes"));
    for (const words of ["Repeats every day", "Repeats every day at noon"]) {
      await act(async () => { box.value = words; box.dispatchEvent(new Event("input", { bubbles: true })); });
      expect(box.value).toBe(words);
    }
    expect(must(document.querySelector<HTMLSelectElement>("#ts-repeat")).value).toBe("");
  });

  it("takes other patterns in Custom, on days and in the column it starts in", async () => {
    const t = await start({ title: "Send the report", due: "2027-01-04", column: "doing" });
    await open(t.id);
    await choose("#ts-repeat", "custom");
    const n = must(document.querySelector<HTMLInputElement>("#ts-repeat-n"));
    await act(async () => { n.value = "2"; n.dispatchEvent(new Event("input", { bubbles: true })); });
    await press(button("Thursday"));
    await choose("#ts-repeat-col", "doing");
    expect(said()).toContain(`Every 2 weeks on Monday and Thursday. Next: ${dayWords("2027-01-07", today)}`);
    // the last day stays: a week without a day is no pattern
    await press(button("Thursday")); await press(button("Monday"));
    expect(said()).toContain("Every 2 weeks on Monday.");
    await press(button("Save"));
    await move(t.id, "ArrowRight");
    const next = must(stored().find((x) => x.title === t.title && x.id !== t.id));
    expect(next).toMatchObject({ column: "doing", due: "2027-01-18" });
    expect(next.notes).toBe('Repeats every 2 weeks on Monday, the next one in "Doing"');
  });

  it("makes the next one from the board, and one Undo takes back both", async () => {
    const t = await start({ title: "Send the report", notes: "Repeats every 3 days\n\n- [x] Numbers", due: today, column: "doing", labels: ["Money"] });
    await move(t.id, "ArrowRight");
    expect(bar()).toBe(`Moved to Done. Next one is due ${dayWords(away(3), today)} · Send the report`);
    const next = must(stored().find((x) => x.title === t.title && x.id !== t.id));
    expect(next).toMatchObject({ column: "todo", due: away(3), labels: ["Money"], notes: "Repeats every 3 days\n\n- [ ] Numbers" });
    expect(card(next.id)).toBeTruthy();
    await press(root.querySelector<HTMLElement>(".tb-undo-btn"));
    expect(stored().filter((x) => x.title === t.title)).toMatchObject([{ id: t.id, column: "doing", notes: "Repeats every 3 days\n\n- [x] Numbers" }]);
    expect(root.querySelector(`[data-task="${next.id}"]`)).toBeNull();
    expect(h.toast).toHaveBeenLastCalledWith(`The next one, due ${dayWords(away(3), today)}, was taken away again.`);
  });

  it("skips one to its next date, with Undo", async () => {
    const t = await start({ title: "Send the report", notes: "Repeats every 3 days", due: today });
    await open(t.id);
    await press(button("More task actions"));
    await press([...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((b) => b.textContent?.trim() === "Skip this one"));
    expect(document.querySelector(".mini-sheet")).toBeNull();
    expect(stored().find((x) => x.id === t.id)).toMatchObject({ due: away(3), column: "todo" });
    await press(root.querySelector<HTMLElement>(".tb-undo-btn"));
    expect(stored().find((x) => x.id === t.id)?.due).toBe(today);
  });

  it("offers the next one on a finished task that an older version left without", async () => {
    const t = await start({ title: "Send the report", notes: "Repeats every 3 days", due: away(-1), column: "done" });
    await open(t.id);
    expect(document.querySelector(".repeat-said")?.textContent).toBe("Every 3 daysThe next one was not made yet.Make the next one");
    await press(button("Make the next one"));
    expect(stored().filter((x) => x.title === t.title)).toHaveLength(2);
    expect(document.querySelector(".repeat-said")?.textContent).toContain(`The next one is due ${dayWords(away(2), today)}.`);
    await press(button("Open the next one"));
    expect(must(document.querySelector<HTMLSelectElement>("#ts-col")).value).toBe("todo");
  });
  it("makes a copy that does not repeat", async () => {
    const t = await start({ title: "Send the report", notes: "Repeats every 3 days\n\nx", due: today });
    await open(t.id);
    await press(button("More task actions"));
    await press([...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((b) => b.textContent?.trim() === "Duplicate task"));
    expect(stored().filter((x) => x.title === t.title).map((x) => x.notes)).toEqual(["Repeats every 3 days\n\nx", "x"]);
    expect(h.toast).toHaveBeenCalledWith("Task duplicated. This is the copy. The copy does not repeat.");
  });
});

describe("on a team's board", () => {
  let b: ReturnType<typeof teamBoard>, write = true, way: ((at: "ask" | "answer", op: string) => Promise<void> | void) | undefined;
  const start = async (t: Partial<NewTask>, o: { review?: boolean; write?: boolean; who?: typeof ME; more?: number } = {}) => {
    h.context = { ...TEAM }; write = o.write ?? true; way = undefined;
    b = teamBoard({ review: !!o.review, way: (at, op) => way?.(at, op) });
    const mine = b.as(ME);
    const made = await b.as(o.who ?? ME).createTask({ title: "Send the report", notes: "Repeats every 3 days", due: today, ...t });
    for (let i = 0; i < (o.more ?? 0); i++) await mine.createTask({ title: `Report ${i}`, notes: "Repeats every 3 days", due: today, column: t.column });
    h.request.mockImplementation(async (_account: string, method: string, path: string, body?: unknown) => {
      const id = decodeURIComponent(/tasks\/([^/]+)/.exec(path)?.[1] ?? ""), rev = "a".repeat(64);
      if (method === "GET" && path.endsWith("/board")) { const d = await mine.board(); return { ...d, board: { ...d.board, orgId: "org_1", onboarded: true }, can: { ...d.can, write } }; }
      if (path.replace(/^\//, "") === "me") return { user: { id: ME.id, name: ME.name } };
      if (id && path.endsWith("/deletion-review")) {
        if (method === "GET") { const r = await must(mine.previewDeletion)(id); b.reviews.set("b".repeat(64), r.reviewedDeletion); return { ...r, reviewedDeletion: "b".repeat(64) }; }
        await must(mine.deleteReviewedTask)(id, must(b.reviews.get("b".repeat(64)))); return { ok: true };
      }
      if (method === "GET" && id && !/tasks\/[^/]+\/./.test(path)) return { ...(await mine.task(id)), reviewedRevision: rev, completionReviewedRevision: rev, completionAuthority: { canComplete: true, workflowRevision: "r1" } };
      if (method === "GET") return { milestones: [], notifications: [], members: [], decisions: [], references: [], bots: [], tasks: [], comments: [] };
      if (method === "POST" && path.endsWith("/tasks")) return { task: await mine.createTask(body as NewTask) };
      if (method === "POST" && path.endsWith("/move")) return { task: await mine.moveTask(id, (body as { column: string }).column) };
      if (method === "PATCH") return { task: await mine.updateTask(id, body as TaskPatch) };
      return {};
    });
    await act(async () => render(<Board ctx={TEAM as Ctx} />, root));
    await vi.waitFor(() => card(made.id));
    await settle();
    return made;
  };
  const named = (title = "Send the report"): Task[] => b.tasks.filter((t) => t.title === title);

  it("makes one, and Undo takes it away through the portal's reviewed deletion", async () => {
    const t = await start({ column: "review" });
    await move(t.id, "ArrowRight");
    expect(bar()).toContain(`Next one is due ${dayWords(away(3), today)}`);
    expect(named()).toHaveLength(2);
    await press(root.querySelector<HTMLElement>(".tb-undo-btn"));
    expect(named()).toMatchObject([{ id: t.id, column: "review", notes: "Repeats every 3 days" }]);
    expect(b.calls.filter((c) => c === "delete")).toHaveLength(1);
  });
  it("leaves the next one when a teammate changed it, and says so", async () => {
    const t = await start({ column: "review" });
    await move(t.id, "ArrowRight");
    const next = must(named().find((x) => x.id !== t.id));
    await b.as(PRIYA).updateTask(next.id, { title: "Send the report to Asha" });
    await press(root.querySelector<HTMLElement>(".tb-undo-btn"));
    expect(b.tasks).toHaveLength(2);
    expect(h.toast).toHaveBeenLastCalledWith(`The next one, due ${dayWords(away(3), today)}, stays. It was already changed.`);
    expect(b.tasks.filter((x) => repeatOf(x.notes)).map((x) => x.id)).toEqual([next.id]);
  });
  it("makes one after the board's review, not when the task goes to Review", async () => {
    const t = await start({ column: "doing" }, { review: true });
    await move(t.id, "ArrowRight");
    expect(named()).toHaveLength(1);
    await move(t.id, "ArrowRight");
    expect(named()).toHaveLength(1); // the review is asked for first
    await vi.waitFor(() => must(button("Mark as done")));
    await press(button("Mark as done"));
    await settle();
    expect(named().map((x) => x.column).sort()).toEqual(["done", "todo"]);
  });
  it("makes one when the answer to the move was lost but the board shows it done", async () => {
    const t = await start({ column: "review" });
    way = (at, op) => { if (at === "answer" && op === "move") throw refuse("network_error", "gone"); };
    await move(t.id, "ArrowRight");
    await settle();
    expect(named().map((x) => x.column).sort()).toEqual(["done", "todo"]);
    expect(h.toast).toHaveBeenLastCalledWith(`Next one is due ${dayWords(away(3), today)}.`);
  });
  it("says why when it was refused, and offers it again on the finished task", async () => {
    const t = await start({ column: "review" });
    way = (at, op) => { if (at === "ask" && op === "create") throw refuse("conflict", "This board is full (5000 tasks)."); };
    await move(t.id, "ArrowRight");
    expect(h.toastError).toHaveBeenCalledWith("The next one was not made. This board is full (5000 tasks).");
    way = undefined;
    await open(t.id);
    await press(button("Make the next one"));
    expect(named()).toHaveLength(2);
  });
  it("makes one for each of several tasks changed at once, and their Undo takes them back", async () => {
    h.settings = { labsSeveralTasks: true };
    const t = await start({ column: "review" }, { more: 2 });
    for (const box of [...root.querySelectorAll<HTMLElement>(".pick")]) await press(box);
    await press(button("Move to…"));
    await press([...document.querySelectorAll<HTMLElement>("[role=menuitem], [role=menuitemcheckbox], [role=menuitemradio]")].find((x) => x.textContent?.trim() === "Done"), "Done");
    await settle(40);
    expect(b.tasks.filter((x) => x.column === "todo")).toHaveLength(3);
    expect(h.toast).toHaveBeenCalledWith("3 of them repeat. The next ones are on the board.");
    await press([...root.querySelectorAll<HTMLElement>(".sel-bar button")].find((x) => x.textContent?.trim() === "Undo"), "Undo");
    await settle(40);
    expect(b.tasks.map((x) => x.column)).toEqual(["review", "review", "review"]);
    expect(b.tasks.every((x) => !!repeatOf(x.notes))).toBe(true);
    expect(t.id).toBe(b.tasks[0]?.id);
  });
  it("only says it to somebody who may read the board", async () => {
    const t = await start({}, { write: false, who: PRIYA });
    await open(t.id);
    expect(document.querySelector("#ts-repeat")).toBeNull();
    expect(document.querySelector(".repeat-said")?.textContent).toBe(`Every 3 daysNext: ${dayWords(away(3), today)}.`);
    await press(button("More task actions"));
    expect([...document.querySelectorAll("[role=menuitem]")].map((x) => x.textContent?.trim())).not.toContain("Skip this one");
  });
});
