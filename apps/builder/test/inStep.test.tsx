// @vitest-environment happy-dom
// Keeping the board and session in step (Trail, Labs): an app put on a board, or sent for feedback in a review session, keeps
// changing here. Builder keeps what it last sent to each place (per app, on this device) and, when the app now differs, offers one
// line, "The board and the review session show an older version." with Update. Update asks Canvas (`work.feedback.canvas`) and
// Creative (`work.feedback.creative`), each only where it is behind; the line then says what came of it and goes. A place not
// open, older or silent: one plain sentence naming it, nothing changed here for it.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkBoardUpdate, WorkOutline } from "@mini/sdk";
import type { AppHeader } from "../src/core/app/format";
import { partsOf } from "../src/core/app/changes";
import { commit, withApp } from "../src/core/app/history";
import type { HostModel } from "../src/core/app/model";
import type { SmokeResult } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { canvasOutline, toCanvas } from "../src/core/handoff";
import {
  ABSENT_WORDS, BEHIND_WORDS, BOARD_UPDATED_MS, BOARDS_LIMITS, boardBehind, BOTH_BEHIND_WORDS, inStepSaid, keepSent, outlineNow, readBoards, REFUSED_WORDS,
  SESSION_ABSENT_WORDS, SESSION_BEHIND_WORDS, SESSION_REFUSED_WORDS, sentFor, sessionToldWords, storedBoards, updatedWords,
} from "../src/core/inStep";
import { Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";

const PROJECT = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
const header: AppHeader = { name: "Tally", description: "Count things.", icon: "check", permissions: [] };
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tally</title></head><body><main><h1>Tally</h1><button>Add one</button></main></body></html>`;
const NOW: WorkOutline = { title: "Tally", groups: [{ title: "Headings", items: ["Tally"] }, { title: "Buttons", items: ["Add one"] }] };
const OLD: WorkOutline = { title: "Tally", groups: [{ title: "Headings", items: ["Tally"] }, { title: "Buttons", items: ["Add one", "Reset"] }] };

describe("Keeping the board in step, as Builder reads it", () => {
  it("what the app would put on a board now is what Put on a board sends", () => {
    const summary = { name: "Tally", ask: "Count", parts: partsOf(page) };
    const sent = toCanvas(summary, "abcdefgh12", 1).handoff;
    expect(canvasOutline(summary)).toEqual({ title: sent.title, groups: sent.groups });
    expect(outlineNow(summary)).toEqual(NOW);
  });

  it("is behind only when the app was put on a board and differs from what was sent", () => {
    expect(boardBehind(null, NOW)).toBe(false);
    expect(boardBehind(NOW, NOW)).toBe(false);
    expect(boardBehind(OLD, NOW)).toBe(true);
    expect(boardBehind({ ...NOW, title: "Tally 2" }, NOW)).toBe(true);
  });

  it("keeps what was sent per app, the newest apps, small, and reads back nothing malformed", () => {
    let book = keepSent([], PROJECT, OLD);
    book = keepSent(book, "other", NOW);
    book = keepSent(book, PROJECT, NOW);
    expect(sentFor(book, PROJECT)).toEqual(NOW);
    expect(book.at(-1)?.project).toBe(PROJECT);
    expect(keepSent(book, "../x", NOW)).toBe(book);
    expect(readBoards(storedBoards(book))).toEqual(book);
    expect(readBoards({ v: 1, projects: [{ project: "a", outline: NOW }, { project: "b", outline: { title: "x", groups: [], extra: 1 } }, "junk", { project: 4 }] }))
      .toEqual([{ project: "a", outline: NOW }]);
    expect(readBoards({ projects: [{ project: "a", outline: NOW }] })).toEqual([]);
    expect(readBoards(null)).toEqual([]);
    let many: ReturnType<typeof readBoards> = [];
    for (let i = 0; i < BOARDS_LIMITS.projects + 5; i++) many = keepSent(many, `p${i}`, NOW);
    expect(many).toHaveLength(BOARDS_LIMITS.projects);
    // Only the app's own words: no person, no code.
    expect(Object.keys(storedBoards(book))).toEqual(["v", "projects"]);
    expect(Object.keys(book[0] ?? {})).toEqual(["project", "outline"]);
  });

  it("says what changed on the board in plain words", () => {
    expect(updatedWords(3, 1)).toBe("Board updated: 3 new, 1 not in the app now.");
    expect(updatedWords(1, 0)).toBe("Board updated: 1 new.");
    expect(updatedWords(0, 2)).toBe("Board updated: 2 not in the app now.");
    expect(updatedWords(0, 0)).toBe("Board updated.");
  });

  it("says what came of one press for both places, one place, or a part that did not go", () => {
    expect(inStepSaid({ canvas: { state: "updated", added: 3, gone: 1 }, creative: { state: "updated", added: 3, gone: 1 } }))
      .toEqual({ text: "Updated: board 3 new, 1 not in the app now; session told.", ok: true });
    expect(inStepSaid({ canvas: { state: "updated", added: 0, gone: 0 }, creative: { state: "updated", added: 0, gone: 0 } }))
      .toEqual({ text: "Updated: board up to date; session up to date.", ok: true });
    expect(inStepSaid({ creative: { state: "updated", added: 2, gone: 0 } })).toEqual({ text: sessionToldWords(2, 0), ok: true });
    expect(sessionToldWords(2, 1)).toBe("Review session told: 2 new, 1 not in the app now.");
    expect(inStepSaid({ canvas: { state: "updated", added: 1, gone: 0 }, creative: { state: "absent" } }))
      .toEqual({ text: `Board updated: 1 new. ${SESSION_ABSENT_WORDS}`, ok: false });
    expect(inStepSaid({ canvas: { state: "absent" }, creative: { state: "updated", added: 0, gone: 2 } }))
      .toEqual({ text: `${ABSENT_WORDS} Review session told: 2 not in the app now.`, ok: false });
    expect(inStepSaid({ canvas: { state: "refused" }, creative: { state: "refused" } })).toEqual({ text: `${REFUSED_WORDS} ${SESSION_REFUSED_WORDS}`, ok: false });
    expect(SESSION_ABSENT_WORDS).toBe("Creative isn't open. Open it and try again.");
  });
});

async function appDraft(): Promise<Draft> {
  const app = await commit(undefined, { html: page, header, ask: "Count the cups of tea I drink", status: "done", reply: "@@SAY done", at: 1 });
  return { ...withApp(draftOf("focus"), app), name: "Tally", surfaces: ["main"], projectId: PROJECT };
}
const model: HostModel = { complete: async function* () { yield { type: "done" as const }; }, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) };
const smoke = async (): Promise<SmokeResult> => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} });

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); vi.useRealTimers(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const line = () => root.querySelector<HTMLElement>(".bd-instep");
const updateButton = () => [...(line()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === "Update");

type Update = (project: string, outline: WorkOutline, app?: "canvas" | "creative") => Promise<WorkBoardUpdate>;
function fakeHost(o: { settings?: Record<string, unknown>; kept?: unknown; sessions?: unknown; update?: Update | null } = {}) {
  const stored: unknown[] = [];
  const told: unknown[] = [];
  const rest = vi.fn();
  const update = o.update === undefined ? vi.fn<Update>(async () => ({ state: "updated", added: 0, gone: 1 })) : o.update;
  const opened: unknown[] = [];
  const host: Host = {
    store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    model, smoke, settings: () => o.settings ?? { labsTrail: true },
    openView: (x) => { opened.push(x); },
    request: async () => [{ id: "dev.mini.canvas", enabled: true }, { id: "dev.mini.creative", enabled: true }],
    feedback: {
      source: () => ({ ask: async () => ({ canvas: null, creative: null }), rest, ...(update ? { update } : {}) }),
      boards: { get: async () => o.kept, set: async (v) => { stored.push(JSON.parse(JSON.stringify(v))); } },
      sessions: { get: async () => o.sessions, set: async (v) => { told.push(JSON.parse(JSON.stringify(v))); } },
    },
  };
  return { host, stored, told, update, rest, opened };
}
const mount = async (f: ReturnType<typeof fakeHost>) => {
  await act(async () => { render(h(App, { initial: await appDraft(), host: f.host }), root); });
  await settle();
};
const sentBefore = (outline: WorkOutline) => storedBoards([{ project: PROJECT, outline }]);

describe("Keeping the board in step on the working screen (Labs, Trail)", () => {
  it("shows one line with Update only when the app was put on a board and changed since", async () => {
    await mount(fakeHost({ kept: sentBefore(OLD) }));
    expect(line()?.textContent).toBe(`${BEHIND_WORDS}Update`);
    expect(updateButton()?.getAttribute("aria-label")).toBe("Update the board");
    expect(line()?.getAttribute("role")).toBe("status");
    expect(root.querySelectorAll(".bd-instep")).toHaveLength(1);
    render(null, root);
    // Never put on a board, or the board already shows this version: nothing.
    await mount(fakeHost({ kept: undefined }));
    expect(line()?.textContent).toBe("");
    render(null, root);
    await mount(fakeHost({ kept: sentBefore(NOW) }));
    expect(line()?.textContent).toBe("");
  });

  it("with the lab off, shows nothing and asks nothing", async () => {
    const f = fakeHost({ settings: {}, kept: sentBefore(OLD) });
    await mount(f);
    expect(line()).toBeNull();
    expect(f.update).not.toHaveBeenCalled();
  });

  it("Update sends what the app shows now; the line says what changed, the board is in step, and the line goes", async () => {
    const f = fakeHost({ kept: sentBefore(OLD), update: vi.fn<Update>(async () => ({ state: "updated", added: 3, gone: 1 })) });
    await mount(f);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    await act(async () => { updateButton()?.click(); });
    await settle();
    expect(f.update).toHaveBeenCalledWith(PROJECT, NOW, "canvas");
    expect(f.update).toHaveBeenCalledTimes(1);
    expect(f.rest).toHaveBeenCalled();
    expect(line()?.textContent).toBe("Board updated: 3 new, 1 not in the app now.");
    expect(f.stored.at(-1)).toEqual(sentBefore(NOW));
    await act(async () => { vi.advanceTimersByTime(BOARD_UPDATED_MS + 10); });
    expect(line()?.textContent).toBe("");
  });

  it("Canvas not open, older, silent, or failing: says so in one plain line, keeps the button, and changes nothing here", async () => {
    const cases: [Update | null, string][] = [
      [vi.fn<Update>(async () => ({ state: "absent" })), ABSENT_WORDS],
      [null, ABSENT_WORDS],
      [vi.fn<Update>(async () => { throw new Error("no answer"); }), ABSENT_WORDS],
      [vi.fn<Update>(async () => ({ state: "refused" })), REFUSED_WORDS],
    ];
    for (const [update, words] of cases) {
      render(null, root);
      const f = fakeHost({ kept: sentBefore(OLD), update });
      await mount(f);
      await act(async () => { updateButton()?.click(); });
      await settle();
      expect(line()?.textContent).toBe(`${words}Update`);
      expect(f.stored).toEqual([]);
      expect(root.querySelector('[role="alert"]')).toBeNull();
    }
    expect(ABSENT_WORDS).toBe("Canvas isn't open. Open it and try again.");
  });

  it("Put on a board keeps what was sent, so the line waits for the app to change", async () => {
    const f = fakeHost({ kept: undefined });
    await mount(f);
    await act(async () => { [...root.querySelectorAll<HTMLButtonElement>(".bd-work-head button")].find((b) => b.getAttribute("aria-label") === "More")?.click(); });
    const send = [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')].find((b) => b.textContent?.trim() === "Send to…");
    await act(async () => { send?.click(); });
    const board = [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')].find((b) => b.textContent?.trim() === "Put on a board");
    await act(async () => { board?.click(); });
    await settle();
    expect((f.opened.at(-1) as { app: string }).app).toBe("dev.mini.canvas");
    expect(f.stored.at(-1)).toEqual(sentBefore(NOW));
    expect(line()?.textContent).toBe("");
  });
});

describe("Keeping the review session in step too (Labs, Trail)", () => {
  const counts = (added: number, gone: number): WorkBoardUpdate => ({ state: "updated", added, gone });

  it("one line and one press for both places it was sent: each is asked once, and the line says what came of it", async () => {
    const update = vi.fn<Update>(async (_p, _o, app) => (app === "creative" ? counts(1, 1) : counts(3, 1)));
    const f = fakeHost({ kept: sentBefore(OLD), sessions: sentBefore(OLD), update });
    await mount(f);
    expect(line()?.textContent).toBe(`${BOTH_BEHIND_WORDS}Update`);
    expect(updateButton()?.getAttribute("aria-label")).toBe("Update the board and the review session");
    expect(line()?.querySelectorAll("button")).toHaveLength(1);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    await act(async () => { updateButton()?.click(); });
    await settle();
    expect(update.mock.calls.map((c) => c[2]).sort()).toEqual(["canvas", "creative"]);
    expect(update.mock.calls.every((c) => c[0] === PROJECT && JSON.stringify(c[1]) === JSON.stringify(NOW))).toBe(true);
    expect(line()?.textContent).toBe("Updated: board 3 new, 1 not in the app now; session told.");
    expect(f.stored.at(-1)).toEqual(sentBefore(NOW));
    expect(f.told.at(-1)).toEqual(sentBefore(NOW));
    await act(async () => { vi.advanceTimersByTime(BOARD_UPDATED_MS + 10); });
    expect(line()?.textContent).toBe("");
  });

  it("asks only the place that is behind: a session sent this version is left alone", async () => {
    const update = vi.fn<Update>(async () => counts(2, 0));
    const f = fakeHost({ kept: sentBefore(NOW), sessions: sentBefore(OLD), update });
    await mount(f);
    expect(line()?.textContent).toBe(`${SESSION_BEHIND_WORDS}Update`);
    expect(updateButton()?.getAttribute("aria-label")).toBe("Update the review session");
    await act(async () => { updateButton()?.click(); });
    await settle();
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(PROJECT, NOW, "creative");
    expect(line()?.textContent).toBe("Review session told: 2 new.");
    expect(f.stored).toEqual([]);
  });

  it("a part that did not go says which app in plain words, keeps that one behind, and keeps the other's success", async () => {
    const update = vi.fn<Update>(async (_p, _o, app) => (app === "creative" ? { state: "absent" } : counts(1, 0)));
    const f = fakeHost({ kept: sentBefore(OLD), sessions: sentBefore(OLD), update });
    await mount(f);
    await act(async () => { updateButton()?.click(); });
    await settle();
    expect(line()?.textContent).toBe(`Board updated: 1 new. ${SESSION_ABSENT_WORDS}Update`);
    expect(updateButton()?.getAttribute("aria-label")).toBe("Update the review session");
    expect(f.stored.at(-1)).toEqual(sentBefore(NOW));
    expect(f.told).toEqual([]);
    // Another try asks only the session.
    update.mockClear();
    update.mockImplementation(async () => counts(0, 1));
    await act(async () => { updateButton()?.click(); });
    await settle();
    expect(update.mock.calls.map((c) => c[2])).toEqual(["creative"]);
    expect(line()?.textContent).toBe("Review session told: 1 not in the app now.");
  });

  it("an older Creative (no update) reads as not open; a board-only app never names Creative", async () => {
    const older = vi.fn<Update>(async (_p, _o, app) => (app === "creative" ? { state: "absent" } : counts(1, 0)));
    const f = fakeHost({ kept: sentBefore(OLD), update: older });
    await mount(f);
    expect(line()?.textContent).toBe(`${BEHIND_WORDS}Update`);
    await act(async () => { updateButton()?.click(); });
    await settle();
    expect(older.mock.calls.map((c) => c[2])).toEqual(["canvas"]);
    expect(line()?.textContent).toBe("Board updated: 1 new.");
    expect(line()?.textContent).not.toContain("Creative");
  });

  it("Get feedback in a session keeps what was sent for the session, and the hand-off carries the outline with the lab on", async () => {
    for (const lab of [true, false]) {
      render(null, root);
      const f = fakeHost({ kept: undefined, settings: lab ? { labsTrail: true } : {} });
      await mount(f);
      await act(async () => { [...root.querySelectorAll<HTMLButtonElement>(".bd-work-head button")].find((b) => b.getAttribute("aria-label") === "More")?.click(); });
      const send = [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')].find((b) => b.textContent?.trim() === "Send to…");
      await act(async () => { send?.click(); });
      const session = [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')].find((b) => b.textContent?.trim() === "Get feedback in a session");
      await act(async () => { session?.click(); });
      await settle();
      const opened = f.opened.at(-1) as { app: string; params: { handoff: Record<string, unknown> } };
      expect(opened.app).toBe("dev.mini.creative");
      if (lab) {
        expect(opened.params.handoff.outline).toEqual(NOW);
        expect(f.told.at(-1)).toEqual(sentBefore(NOW));
        expect(f.stored).toEqual([]);
        expect(line()?.textContent).toBe("");
      } else {
        expect("outline" in opened.params.handoff).toBe(false);
        expect(f.told).toEqual([]);
      }
    }
  });
});
describe("Board update receipts stay with the visit that requested them", () => {
  it.each(["switch apps", "turn Trail off and on"])("drops a late success when you %s", async (action) => {
    let finish!: (result: WorkBoardUpdate) => void;
    const pending = new Promise<WorkBoardUpdate>((resolve) => { finish = resolve; });
    const f = fakeHost({ kept: sentBefore(OLD), update: () => pending });
    let open!: (params: unknown) => void | Promise<void>;
    let settings!: (s: Record<string, unknown>) => void;
    f.host.onViewParams = (cb) => { open = cb; return () => {}; };
    f.host.onSettings = (cb) => { settings = cb; };
    await f.host.store.save({ ...await appDraft(), projectId: "another", name: "Another" });
    await mount(f);
    await act(async () => { updateButton()?.click(); });
    expect(updateButton()?.disabled).toBe(true);
    if (action === "switch apps") {
      await act(async () => { await open({ project: "another" }); });
      await settle();
      expect(line()?.textContent).toBe("");
    } else {
      await act(() => { settings({ labsTrail: false }); });
      expect(line()).toBeNull();
      await act(() => { settings({ labsTrail: true }); });
      await settle();
    }
    await act(async () => { finish({ state: "updated", added: 3, gone: 1 }); await pending; });
    await settle();
    expect(line()?.textContent).not.toContain("Board updated");
    if (action === "switch apps") expect(f.stored.at(-1)).toEqual(sentBefore(NOW));
    else {
      expect(f.stored).toHaveLength(0);
      expect(updateButton()?.disabled).toBe(false);
    }
  });
});

it("keeps another project's Update busy until its own reply arrives", async () => {
  let finishA!: (result: WorkBoardUpdate) => void;
  let finishB!: (result: WorkBoardUpdate) => void;
  const first = new Promise<WorkBoardUpdate>((resolve) => { finishA = resolve; });
  const second = new Promise<WorkBoardUpdate>((resolve) => { finishB = resolve; });
  const kept = storedBoards([{ project: PROJECT, outline: OLD }, { project: "another", outline: OLD }]);
  const f = fakeHost({ kept, update: (p) => p === PROJECT ? first : second });
  let open!: (params: unknown) => void | Promise<void>;
  f.host.onViewParams = (cb) => { open = cb; return () => {}; };
  await f.host.store.save({ ...await appDraft(), projectId: "another", name: "Another" });
  await mount(f);
  await act(async () => { updateButton()?.click(); });
  expect(updateButton()?.disabled).toBe(true);
  await act(async () => { await open({ project: "another" }); });
  await settle();
  expect(updateButton()?.disabled).toBe(false);
  await act(async () => { updateButton()?.click(); });
  expect(updateButton()?.disabled).toBe(true);
  await act(async () => { finishA({ state: "refused" }); await first; });
  await settle();
  expect(updateButton()?.disabled).toBe(true);
  expect(line()?.textContent).toBe(`${BEHIND_WORDS}Update`);
  await act(async () => { finishB({ state: "updated", added: 1, gone: 0 }); await second; });
  await settle();
  expect(line()?.textContent).toBe("Board updated: 1 new.");
});

it("waits for the first request when revisiting A, then lets you update its newer version", async () => {
  let finishOld!: (result: WorkBoardUpdate) => void;
  let finishNew!: (result: WorkBoardUpdate) => void;
  const first = new Promise<WorkBoardUpdate>((resolve) => { finishOld = resolve; });
  const second = new Promise<WorkBoardUpdate>((resolve) => { finishNew = resolve; });
  const update = vi.fn<Update>().mockReturnValueOnce(first).mockReturnValueOnce(second);
  const f = fakeHost({ kept: sentBefore(OLD), update });
  let open!: (params: unknown) => void | Promise<void>;
  f.host.onViewParams = (cb) => { open = cb; return () => {}; };
  await f.host.store.save({ ...await appDraft(), projectId: "another", name: "Another" });
  await mount(f);
  await act(async () => { updateButton()?.click(); });
  expect(update).toHaveBeenNthCalledWith(1, PROJECT, NOW, "canvas");
  await act(async () => { await open({ project: "another" }); });
  const current = { ...NOW, title: "Tally revisited" };
  await f.host.store.save({ ...await appDraft(), name: current.title });
  await act(async () => { await open({ project: PROJECT }); });
  await settle();
  expect(updateButton()?.disabled).toBe(true);
  await act(async () => { updateButton()?.click(); });
  expect(update).toHaveBeenCalledTimes(1);
  await act(async () => { finishOld({ state: "updated", added: 5, gone: 1 }); await first; });
  await settle();
  expect(line()?.textContent).toBe(`${BEHIND_WORDS}Update`);
  expect(updateButton()?.disabled).toBe(false);
  expect(f.stored.at(-1)).toEqual(sentBefore(NOW));
  await act(async () => { updateButton()?.click(); });
  expect(update).toHaveBeenNthCalledWith(2, PROJECT, current, "canvas");
  await act(async () => { finishNew({ state: "updated", added: 1, gone: 0 }); await second; });
  await settle();
  expect(line()?.textContent).toBe("Board updated: 1 new.");
  expect(f.stored.at(-1)).toEqual(sentBefore(current));

});

it("preserves other boards and the newly sent outline when the initial book read is delayed", async () => {
  let finish!: (value: unknown) => void;
  const reading = new Promise<unknown>((resolve) => { finish = resolve; });
  const f = fakeHost();
  const boards = f.host.feedback?.boards;
  if (!boards) throw new Error("The fixture needs a boards book");
  boards.get = () => reading;
  await mount(f);
  await act(async () => { [...root.querySelectorAll<HTMLButtonElement>(".bd-work-head button")].find((b) => b.getAttribute("aria-label") === "More")?.click(); });
  const send = [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')].find((b) => b.textContent?.trim() === "Send to…");
  await act(async () => { send?.click(); });
  const board = [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')].find((b) => b.textContent?.trim() === "Put on a board");
  await act(async () => { board?.click(); });
  await settle();
  expect(f.opened.at(-1)).toMatchObject({ app: "dev.mini.canvas" });
  expect(f.stored).toHaveLength(0);
  const prior = [{ project: "another", outline: OLD }, { project: PROJECT, outline: OLD }];
  await act(async () => { finish(storedBoards(prior)); await reading; });
  await settle();
  expect(line()?.textContent).toBe("");
  expect(f.stored.at(-1)).toEqual(storedBoards(keepSent(prior, PROJECT, NOW)));
});

it("keeps a slow review-session book independent of board updates and merges its queued send", async () => {
  let finish!: (value: unknown) => void;
  const reading = new Promise<unknown>((resolve) => { finish = resolve; });
  const f = fakeHost({ kept: sentBefore(OLD) });
  const sessions = f.host.feedback?.sessions;
  if (!sessions) throw new Error("The fixture needs a review-session book");
  sessions.get = () => reading;
  await mount(f);
  expect(line()?.textContent).toBe(`${BEHIND_WORDS}Update`);
  await act(async () => { updateButton()?.click(); });
  await settle();
  expect(f.update).toHaveBeenCalledExactlyOnceWith(PROJECT, NOW, "canvas");
  expect(f.stored.at(-1)).toEqual(sentBefore(NOW));

  await act(async () => { [...root.querySelectorAll<HTMLButtonElement>(".bd-work-head button")].find((b) => b.getAttribute("aria-label") === "More")?.click(); });
  const send = [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')].find((b) => b.textContent?.trim() === "Send to…");
  await act(async () => { send?.click(); });
  const review = [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')].find((b) => b.textContent?.trim() === "Get feedback in a session");
  await act(async () => { review?.click(); });
  await settle();
  expect(f.opened.at(-1)).toMatchObject({ app: "dev.mini.creative" });
  expect(f.told).toHaveLength(0);
  const prior = [{ project: "other-session", outline: OLD }, { project: PROJECT, outline: OLD }];
  await act(async () => { finish(storedBoards(prior)); await reading; });
  await settle();
  expect(updateButton()).toBeUndefined();
  expect(f.told.at(-1)).toEqual(storedBoards(keepSent(prior, PROJECT, NOW)));
  expect(f.stored).toEqual([sentBefore(NOW)]);
});


it.each([
  { to: "canvas", label: "Put on a board", otherLabel: "Update the review session" },
  { to: "creative", label: "Get feedback in a session", otherLabel: "Update the board" },
] as const)("retains the latest $to handoff when an earlier update replies later", async ({ to, label, otherLabel }) => {
  let finish!: (result: WorkBoardUpdate) => void;
  const earlier = new Promise<WorkBoardUpdate>((resolve) => { finish = resolve; });
  const update = vi.fn<Update>(async (_p, _outline, app) =>
    app === to ? earlier : { state: "updated", added: 1, gone: 0 });
  const f = fakeHost({ kept: sentBefore(OLD), sessions: sentBefore(OLD), update });
  await mount(f);
  await act(async () => { updateButton()?.click(); });
  await settle();
  expect(update).toHaveBeenCalledWith(PROJECT, NOW, to);
  expect(updateButton()?.disabled).toBe(true);

  await act(() => { root.querySelector<HTMLButtonElement>('button[aria-label="App name"]')?.click(); });
  const name = root.querySelector<HTMLInputElement>('input[aria-label="App name"]');
  if (!name) throw new Error("The app name field did not open");
  const newer = { ...NOW, title: "Tally for a new place" };
  await act(() => {
    name.value = newer.title;
    name.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await act(() => { root.querySelector<HTMLButtonElement>('.bd-work-head button[aria-label="More"]')?.click(); });
  const menu = (row: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')]
    .find((b) => b.textContent?.trim() === row);
  await act(() => { menu("Send to…")?.click(); });
  await act(() => { menu(label)?.click(); });
  await settle();
  expect(f.opened).toEqual([expect.objectContaining({ app: `dev.mini.${to}` })]);
  const latest = to === "canvas" ? f.stored : f.told;
  const other = to === "canvas" ? f.told : f.stored;
  expect(latest.at(-1)).toEqual(sentBefore(newer));
  expect(other.at(-1)).toEqual(sentBefore(NOW));

  await act(async () => { finish({ state: "updated", added: 3, gone: 1 }); await earlier; });
  await settle();
  expect(latest).toEqual([sentBefore(newer)]);
  expect(other).toEqual([sentBefore(NOW)]);
  expect(updateButton()?.getAttribute("aria-label")).toBe(otherLabel);
  expect(updateButton()?.disabled).toBe(false);
  expect(update).toHaveBeenCalledTimes(2);
});
