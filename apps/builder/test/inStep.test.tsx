// @vitest-environment happy-dom
// Keeping the board and session in step (Trail, Labs): an app put on a board, or sent for feedback in a review session, keeps
// changing here. Builder keeps what it last sent to each place (per app, on this device) and, when the app now differs, offers one
// line in its own words of what it sent, "Sent an older version to the board and the review session", with Update (Say only what
// was confirmed: never "The board shows an older version"). Update asks Canvas (`work.feedback.canvas`) and Creative
// (`work.feedback.creative`), each only where it is behind; the line then says what their answers said and goes. A place not
// open, older or silent: the kit's "Canvas board not confirmed", what to do in its title, nothing changed here for it.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WORK_FEEDBACK_LINKS, workFeedbackSource, type LinkConsumer, type LinkStatus, type WorkBoardUpdate, type WorkOutline, type WorkScreenPart } from "@mini/sdk";
import type { AppHeader } from "../src/core/app/format";
import { partsOf } from "../src/core/app/changes";
import { commit, withApp } from "../src/core/app/history";
import type { HostModel } from "../src/core/app/model";
import type { SmokeResult } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { canvasOutline, toCanvas } from "../src/core/handoff";
import { TRAIL_BOARD_NOT_CONFIRMED, TRAIL_REVIEW_NOT_CONFIRMED } from "@mini/kit";
import {
  ABSENT_WORDS, absentHint, BEHIND_WORDS, behindShort, behindWords, BOARD_UPDATED_MS, BOARDS_LIMITS, boardBehind, BOTH_BEHIND_WORDS, inStepSaid, keepSent, keepUpdated, outlineNow, readBoards,
  REFUSED_WORDS, screenBehind, SESSION_ABSENT_WORDS, SESSION_BEHIND_WORDS, SESSION_REFUSED_WORDS, sentFor, sentScreenFor, sentTimesFor, sessionToldWords, storedBoards, updatedWords,
} from "../src/core/inStep";
import { Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";

const PROJECT = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
const header: AppHeader = { name: "Tally", description: "Count things.", icon: "check", permissions: [] };
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tally</title></head><body><main><h1>Tally</h1><button>Add one</button></main></body></html>`;
const NOW: WorkOutline = { title: "Tally", groups: [{ title: "Headings", items: ["Tally"] }, { title: "Buttons", items: ["Add one"] }] };
const OLD: WorkOutline = { title: "Tally", groups: [{ title: "Headings", items: ["Tally"] }, { title: "Buttons", items: ["Add one", "Reset"] }] };
/** The app's parts in page order now, as a board drawn as a sketch of the screen was sent them. */
const SCREEN_NOW: WorkScreenPart[] = [{ k: "heading", t: "Tally" }, { k: "button", t: "Add one" }];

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

  it("says which places this device sent an older version, as a sentence and as the strip's short words, claiming nothing of them", () => {
    expect(behindWords(["canvas"])).toBe(BEHIND_WORDS);
    expect(behindWords(["creative"])).toBe(SESSION_BEHIND_WORDS);
    expect(behindWords(["canvas", "creative"])).toBe(BOTH_BEHIND_WORDS);
    expect(BEHIND_WORDS).toBe("This app has changed since it was last sent to the board.");
    expect(SESSION_BEHIND_WORDS).toBe("This app has changed since it was last sent to the review session.");
    expect(BOTH_BEHIND_WORDS).toBe("This app has changed since it was last sent to the board and the review session.");
    // The words of Where this app is's rows ("Sent an older version"), naming the place.
    expect(behindShort(["canvas"])).toBe("Sent an older version to the board");
    expect(behindShort(["creative"])).toBe("Sent an older version to the review session");
    expect(behindShort(["canvas", "creative"])).toBe("Sent an older version to the board and the review session");
    // Nothing here says what the board or the session shows: that is only said from their answers.
    for (const w of [BEHIND_WORDS, SESSION_BEHIND_WORDS, BOTH_BEHIND_WORDS, ...(["canvas", "creative"] as const).map((t) => behindShort([t]))]) {
      expect(w, w).not.toMatch(/\bshows?\b|older version (on|in) /i);
    }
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
    // Confirmed: Creative answered that nothing changed, so the session has this version, by its own word.
    expect(sessionToldWords(0, 0)).toBe("The review session already has this version.");
    expect(inStepSaid({ canvas: { state: "updated", added: 1, gone: 0 }, creative: { state: "absent" } }))
      .toEqual({ text: "Board updated: 1 new. Creative review not confirmed.", ok: false, hint: "Creative didn't answer. Open it and press Update again." });
    expect(inStepSaid({ canvas: { state: "absent" }, creative: { state: "updated", added: 0, gone: 2 } }))
      .toEqual({ text: "Canvas board not confirmed. Review session told: 2 not in the app now.", ok: false, hint: "Canvas didn't answer. Open it and press Update again." });
    expect(inStepSaid({ canvas: { state: "refused" }, creative: { state: "refused" } })).toEqual({ text: `${REFUSED_WORDS} ${SESSION_REFUSED_WORDS}`, ok: false });
    // No answer from either: the kit's words for both, one hint naming both apps.
    expect(inStepSaid({ canvas: { state: "absent" }, creative: { state: "absent" } }))
      .toEqual({ text: "Canvas board not confirmed. Creative review not confirmed.", ok: false, hint: absentHint(["canvas", "creative"]) });
    expect(absentHint(["canvas", "creative"])).toBe("Canvas and Creative didn't answer. Open them and press Update again.");
    // Alone, the kit's words as the panels say them.
    expect(inStepSaid({ canvas: { state: "absent" } })).toEqual({ text: TRAIL_BOARD_NOT_CONFIRMED, ok: false, hint: absentHint(["canvas"]) });
    expect(inStepSaid({ creative: { state: "absent" } })).toEqual({ text: TRAIL_REVIEW_NOT_CONFIRMED, ok: false, hint: absentHint(["creative"]) });
    expect(ABSENT_WORDS).toBe("Canvas board not confirmed");
    expect(SESSION_ABSENT_WORDS).toBe("Creative review not confirmed");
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
// One calm line (ui/AroundThisApp.tsx): what is behind and its Update sit on the right of the strip under the app's name.
const strip = () => root.querySelector<HTMLElement>("section.bd-around");
const line = () => strip()?.querySelector<HTMLElement>(".bd-around-side") ?? null;
const updateButton = () => [...(line()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === "Update");

type Update = (project: string, outline: WorkOutline, app?: "canvas" | "creative", screen?: readonly WorkScreenPart[] | null) => Promise<WorkBoardUpdate>;
function fakeHost(o: { settings?: Record<string, unknown>; kept?: unknown; sessions?: unknown; update?: Update | null; screens?: (() => Promise<boolean>) | null } = {}) {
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
      source: () => ({ ask: async () => ({ canvas: null, creative: null }), rest, ...(update ? { update } : {}), ...(o.screens ? { screens: o.screens } : {}) }),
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
const sentBefore = (outline: WorkOutline, screen?: WorkScreenPart[]) => storedBoards([{ project: PROJECT, outline, ...(screen ? { screen } : {}) }]);
/** What the book holds after a send from here: what went, and when (Every step has its moment). */
const sentNow = (outline: WorkOutline, screen?: WorkScreenPart[]) => storedBoards([{ project: PROJECT, outline, ...(screen ? { screen } : {}), sentAt: expect.any(Number) }]);
/** After a confirmed Update of what was sent before (an older book, no time): what the place holds now, and when it was updated. */
const updatedNow = (outline: WorkOutline, screen?: WorkScreenPart[]) => storedBoards([{ project: PROJECT, outline, ...(screen ? { screen } : {}), updatedAt: [expect.any(Number)] }]);

describe("Keeping the board in step on the working screen (Labs, Trail)", () => {
  it("shows one line with Update only when the app was put on a board and changed since", async () => {
    await mount(fakeHost({ kept: sentBefore(OLD) }));
    expect(line()?.textContent).toBe(`${behindShort(["canvas"])}Update`);
    expect(line()?.querySelector(".bd-around-words")?.getAttribute("title")).toBe(BEHIND_WORDS);
    expect(line()?.textContent).toBe("Sent an older version to the boardUpdate");
    expect(updateButton()?.getAttribute("aria-label")).toBe("Update the board");
    expect(line()?.querySelector(".bd-around-said")?.getAttribute("role")).toBe("status");
    expect(root.querySelectorAll("section.bd-around")).toHaveLength(1);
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
    expect(strip()).toBeNull();
    expect(f.update).not.toHaveBeenCalled();
  });

  it("Update sends what the app shows now; the line says what changed, the board is in step, and the line goes", async () => {
    const f = fakeHost({ kept: sentBefore(OLD), update: vi.fn<Update>(async () => ({ state: "updated", added: 3, gone: 1 })) });
    await mount(f);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    await act(async () => { updateButton()?.click(); });
    await settle();
    // The board's update carries a sketch of the screen too: the app's parts in page order (the source sends it only to a Canvas that takes it).
    expect(f.update).toHaveBeenCalledWith(PROJECT, NOW, "canvas", [{ k: "heading", t: "Tally" }, { k: "button", t: "Add one" }]);
    expect(f.update).toHaveBeenCalledTimes(1);
    expect(f.rest).toHaveBeenCalled();
    expect(line()?.textContent).toBe("Board updated: 3 new, 1 not in the app now.");
    expect(f.stored.at(-1)).toEqual(updatedNow(NOW, SCREEN_NOW));
    await act(async () => { vi.advanceTimersByTime(BOARD_UPDATED_MS + 10); });
    expect(line()?.textContent).toBe("");
  });

  it("Canvas not open, older, silent, or failing: says it is not confirmed in one line, keeps the one button, and changes nothing here", async () => {
    const HINT = "Canvas didn't answer. Open it and press Update again.";
    const cases: [Update | null, string, string | null][] = [
      [vi.fn<Update>(async () => ({ state: "absent" })), ABSENT_WORDS, HINT],
      [null, ABSENT_WORDS, HINT],
      [vi.fn<Update>(async () => { throw new Error("no answer"); }), ABSENT_WORDS, HINT],
      // Canvas answered that it would not: its word, said as such, with nothing to add.
      [vi.fn<Update>(async () => ({ state: "refused" })), REFUSED_WORDS, null],
    ];
    for (const [update, words, hint] of cases) {
      render(null, root);
      const f = fakeHost({ kept: sentBefore(OLD), update });
      await mount(f);
      await act(async () => { updateButton()?.click(); });
      await settle();
      const msg = line()?.querySelector<HTMLElement>(".bd-around-msg");
      // On screen: the words alone (no "Sent an older version" beside them), then the one Update.
      expect(msg?.querySelector(".ell")?.textContent).toBe(words);
      expect(line()?.querySelector(".bd-around-words")).toBeNull();
      expect(line()?.querySelectorAll("button")).toHaveLength(1);
      expect(updateButton()?.getAttribute("aria-label")).toBe("Update the board");
      // What to do: in the title, and read out after the words in the polite live region.
      expect(msg?.getAttribute("title")).toBe(hint ? `${words}. ${hint}` : words);
      expect(line()?.textContent).toBe(hint ? `${words}. ${hint}Update` : `${words}Update`);
      expect(msg?.closest('[role="status"]')).not.toBeNull();
      expect(f.stored).toEqual([]);
      expect(root.querySelector('[role="alert"]')).toBeNull();
    }
    expect(ABSENT_WORDS).toBe(TRAIL_BOARD_NOT_CONFIRMED);
  });

  it("while Update is on its way, it says Updating…, keeps the focus, and a second press asks nothing more", async () => {
    let answer: (r: WorkBoardUpdate) => void = () => {};
    const update = vi.fn<Update>(() => new Promise<WorkBoardUpdate>((r) => { answer = r; }));
    const f = fakeHost({ kept: sentBefore(OLD), update });
    await mount(f);
    const button = line()?.querySelector<HTMLButtonElement>(".bd-instep-update");
    button?.focus();
    await act(async () => { button?.click(); });
    const busy = line()?.querySelector<HTMLButtonElement>(".bd-instep-update");
    expect(busy?.textContent?.trim()).toBe("Updating…");
    expect(busy?.getAttribute("aria-disabled")).toBe("true");
    expect(busy?.getAttribute("aria-label")).toBe("Updating the board");
    expect(busy?.disabled).toBe(false);
    expect(document.activeElement).toBe(busy);
    await act(async () => { busy?.click(); });
    expect(update).toHaveBeenCalledTimes(1);
    await act(async () => { answer({ state: "updated", added: 1, gone: 0 }); });
    await settle();
    expect(line()?.textContent).toBe("Board updated: 1 new.");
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
    expect(f.stored.at(-1)).toEqual(sentNow(NOW, SCREEN_NOW));
    expect(line()?.textContent).toBe("");
  });
});

describe("A sketch of the screen: a change of page order alone (Labs, Trail)", () => {
  const REORDERED: WorkScreenPart[] = [{ k: "button", t: "Add one" }, { k: "heading", t: "Tally" }];

  it("keeps the page order sent to a board beside the outline, and reads it back; a change of order, kind or words is behind", () => {
    const book = keepSent([], PROJECT, NOW, SCREEN_NOW);
    expect(sentScreenFor(book, PROJECT)).toEqual(SCREEN_NOW);
    expect(readBoards(storedBoards(book))).toEqual(book);
    expect(Object.keys(book[0] ?? {})).toEqual(["project", "outline", "screen"]);
    // A bad screen is no screen; the outline still reads.
    expect(readBoards({ v: 1, projects: [{ project: PROJECT, outline: NOW, screen: "x" }] })).toEqual([{ project: PROJECT, outline: NOW }]);
    expect(keepSent([], PROJECT, NOW, [])).toEqual([{ project: PROJECT, outline: NOW }]);
    expect(screenBehind(SCREEN_NOW, SCREEN_NOW)).toBe(false);
    expect(screenBehind(SCREEN_NOW, REORDERED)).toBe(true);
    expect(screenBehind(SCREEN_NOW, [{ k: "field", t: "Tally" }, { k: "button", t: "Add one" }])).toBe(true);
    // Nothing sent, or nothing now: not behind on the page order.
    expect(screenBehind(null, SCREEN_NOW)).toBe(false);
    expect(screenBehind(SCREEN_NOW, null)).toBe(false);
  });

  it("offers Update for a reorder only when the board's Canvas takes the page order; the update carries it", async () => {
    const screens = vi.fn(async () => true);
    const f = fakeHost({ kept: sentBefore(NOW, REORDERED), screens });
    await mount(f);
    expect(screens).toHaveBeenCalled();
    // The links close once every place asked has answered.
    await settle();
    expect(f.rest).toHaveBeenCalled();
    expect(line()?.textContent).toBe(`${behindShort(["canvas"])}Update`);
    await act(async () => { updateButton()?.click(); });
    await settle();
    expect(f.update).toHaveBeenCalledWith(PROJECT, NOW, "canvas", SCREEN_NOW);
    expect(f.stored.at(-1)).toEqual(updatedNow(NOW, SCREEN_NOW));
  });

  it("an older Canvas, one that is not open, or a board sent without the page order: a reorder is not behind", async () => {
    for (const o of [{ kept: sentBefore(NOW, REORDERED), screens: async () => false }, { kept: sentBefore(NOW, REORDERED), screens: null }, { kept: sentBefore(NOW), screens: async () => true }]) {
      render(null, root);
      const f = fakeHost(o);
      await mount(f);
      expect(line()?.textContent).toBe("");
      expect(f.update).not.toHaveBeenCalled();
    }
    // Canvas opened since it said no: asked again when the window gets focus.
    render(null, root);
    let yes = false;
    const f = fakeHost({ kept: sentBefore(NOW, REORDERED), screens: async () => yes });
    await mount(f);
    expect(line()?.textContent).toBe("");
    yes = true;
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await settle();
    expect(line()?.textContent).toBe(`${behindShort(["canvas"])}Update`);
  });
});

describe("Keeping the review session in step too (Labs, Trail)", () => {
  const counts = (added: number, gone: number): WorkBoardUpdate => ({ state: "updated", added, gone });

  it("one line and one press for both places it was sent: each is asked once, and the line says what came of it", async () => {
    const update = vi.fn<Update>(async (_p, _o, app) => (app === "creative" ? counts(1, 1) : counts(3, 1)));
    const f = fakeHost({ kept: sentBefore(OLD), sessions: sentBefore(OLD), update });
    await mount(f);
    expect(line()?.textContent).toBe(`${behindShort(["canvas", "creative"])}Update`);
    expect(updateButton()?.getAttribute("aria-label")).toBe("Update the board and the review session");
    expect(line()?.querySelectorAll("button")).toHaveLength(1);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    await act(async () => { updateButton()?.click(); });
    await settle();
    expect(update.mock.calls.map((c) => c[2]).sort()).toEqual(["canvas", "creative"]);
    expect(update.mock.calls.every((c) => c[0] === PROJECT && JSON.stringify(c[1]) === JSON.stringify(NOW))).toBe(true);
    // The screen goes to both places; the source passes it on only to an app that says it takes it (sdk workFeedbackSource).
    expect(update.mock.calls.find((c) => c[2] === "creative")?.[3]).toEqual(SCREEN_NOW);
    expect(update.mock.calls.find((c) => c[2] === "canvas")?.[3]).toEqual([{ k: "heading", t: "Tally" }, { k: "button", t: "Add one" }]);
    expect(line()?.textContent).toBe("Updated: board 3 new, 1 not in the app now; session told.");
    expect(f.stored.at(-1)).toEqual(updatedNow(NOW, SCREEN_NOW));
    expect(f.told.at(-1)).toEqual(updatedNow(NOW, SCREEN_NOW));
    await act(async () => { vi.advanceTimersByTime(BOARD_UPDATED_MS + 10); });
    expect(line()?.textContent).toBe("");
  });

  it("asks only the place that is behind: a session sent this version is left alone", async () => {
    const update = vi.fn<Update>(async () => counts(2, 0));
    const f = fakeHost({ kept: sentBefore(NOW), sessions: sentBefore(OLD), update });
    await mount(f);
    expect(line()?.textContent).toBe(`${behindShort(["creative"])}Update`);
    expect(updateButton()?.getAttribute("aria-label")).toBe("Update the review session");
    await act(async () => { updateButton()?.click(); });
    await settle();
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(PROJECT, NOW, "creative", SCREEN_NOW);
    expect(line()?.textContent).toBe("Review session told: 2 new.");
    expect(f.stored).toEqual([]);
  });

  it("a part that did not go says which app in plain words, keeps that one behind, and keeps the other's success", async () => {
    const update = vi.fn<Update>(async (_p, _o, app) => (app === "creative" ? { state: "absent" } : counts(1, 0)));
    const f = fakeHost({ kept: sentBefore(OLD), sessions: sentBefore(OLD), update });
    await mount(f);
    await act(async () => { updateButton()?.click(); });
    await settle();
    expect(line()?.textContent).toBe(`Board updated: 1 new. ${SESSION_ABSENT_WORDS}. Creative didn't answer. Open it and press Update again.Update`);
    expect(line()?.querySelector(".bd-around-msg .ell")?.textContent).toBe(`Board updated: 1 new. ${SESSION_ABSENT_WORDS}.`);
    expect(updateButton()?.getAttribute("aria-label")).toBe("Update the review session");
    expect(f.stored.at(-1)).toEqual(updatedNow(NOW, SCREEN_NOW));
    expect(f.told).toEqual([]);
    // Another try asks only the session.
    update.mockClear();
    update.mockImplementation(async () => counts(0, 1));
    await act(async () => { updateButton()?.click(); });
    await settle();
    expect(update.mock.calls.map((c) => c[2])).toEqual(["creative"]);
    expect(line()?.textContent).toBe("Review session told: 1 not in the app now.");
  });

  it("an older Creative (no update) reads as no answer; a board-only app never names Creative", async () => {
    const older = vi.fn<Update>(async (_p, _o, app) => (app === "creative" ? { state: "absent" } : counts(1, 0)));
    const f = fakeHost({ kept: sentBefore(OLD), update: older });
    await mount(f);
    expect(line()?.textContent).toBe(`${behindShort(["canvas"])}Update`);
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
        // The screen in the session: the app's parts in page order go too, and are kept as what the session was sent.
        expect(opened.params.handoff.screen).toEqual(SCREEN_NOW);
        expect(f.told.at(-1)).toEqual(sentNow(NOW, SCREEN_NOW));
        expect(f.stored).toEqual([]);
        expect(line()?.textContent).toBe("");
      } else {
        expect("outline" in opened.params.handoff).toBe(false);
        expect("screen" in opened.params.handoff).toBe(false);
        expect(f.told).toEqual([]);
      }
    }
  });
});

describe("The screen in the session (Labs, Trail)", () => {
  const REORDERED: WorkScreenPart[] = [{ k: "button", t: "Add one" }, { k: "heading", t: "Tally" }];

  it("a change of page order alone puts the session behind only when its Creative takes the page order; the update carries it", async () => {
    const screens = vi.fn(async (app?: string) => app === "creative");
    const f = fakeHost({ kept: undefined, sessions: sentBefore(NOW, REORDERED), screens: screens as never });
    await mount(f);
    expect(screens).toHaveBeenCalledWith("creative");
    expect(line()?.textContent).toBe(`${behindShort(["creative"])}Update`);
    await act(async () => { updateButton()?.click(); });
    await settle();
    expect(f.update).toHaveBeenCalledWith(PROJECT, NOW, "creative", SCREEN_NOW);
    expect(f.told.at(-1)).toEqual(updatedNow(NOW, SCREEN_NOW));
    // An older Creative, or a session sent without the page order: a reorder is not behind.
    for (const o of [{ sessions: sentBefore(NOW, REORDERED), screens: async () => false }, { sessions: sentBefore(NOW), screens: async () => true }]) {
      render(null, root);
      const g = fakeHost({ kept: undefined, ...o });
      await mount(g);
      expect(line()?.textContent).toBe("");
      expect(g.update).not.toHaveBeenCalled();
    }
  });

  it("through the real source, the session gets the screen only when its Creative says `screen`", async () => {
    for (const features of [["answered", "update", "ask", "screen"], ["answered", "update", "ask"]]) {
      const calls: [string, unknown][] = [];
      const link = {
        consume: (id: string) => {
          let status: LinkStatus = { link: id, state: "down", reason: "no_provider" };
          const subs = new Set<(s: LinkStatus) => void>();
          setTimeout(() => { status = { link: id, state: "up", peer: { appId: "dev.mini.creative", version: "1.4.0", features } }; for (const fn of subs) fn(status); }, 0);
          return {
            get status() { return status; },
            on: (ev: string, fn: (s: LinkStatus) => void) => { if (ev === "status") subs.add(fn); return () => { subs.delete(fn); }; },
            call: async (name: string, args: unknown) => { calls.push([`${id} ${name}`, args]); return { ok: true, added: 0, gone: 0 }; },
            close: () => {},
          } as unknown as LinkConsumer;
        },
      };
      render(null, root);
      const f = fakeHost({ kept: undefined, sessions: sentBefore(OLD) });
      const source = workFeedbackSource(link);
      f.host.feedback = { ...f.host.feedback, source: () => source } as Host["feedback"];
      await mount(f);
      await act(async () => { updateButton()?.click(); });
      await settle();
      const update = calls.find(([c]) => c === `${WORK_FEEDBACK_LINKS.creative} update`)?.[1] as Record<string, unknown> | undefined;
      expect(update?.outline).toEqual(NOW);
      if (features.includes("screen")) expect(update?.screen).toEqual(SCREEN_NOW);
      else expect(update && "screen" in update).toBe(false);
    }
  });
});

// Every step has its moment (docs/design/trail.md "The story so far"): each book's entry keeps when this device sent the app there and
// when that place confirmed an Update, times only, read strictly, at most 3 Updates; only the place's own "updated" is kept.
describe("Every step has its moment: the times kept with what was sent (Labs, Trail)", () => {
  it("a send keeps when it went; a confirmed Update keeps that and adds its own time, the newest 3; a new send starts over", () => {
    let book = keepSent([], PROJECT, OLD, null, 1000);
    expect(sentTimesFor(book, PROJECT)).toEqual({ sentAt: 1000 });
    for (const t of [2000, 3000, 4000, 5000]) book = keepUpdated(book, PROJECT, NOW, SCREEN_NOW, t);
    expect(book).toEqual([{ project: PROJECT, outline: NOW, screen: SCREEN_NOW, sentAt: 1000, updatedAt: [3000, 4000, 5000] }]);
    expect(BOARDS_LIMITS.updates).toBe(3);
    expect(readBoards(storedBoards(book))).toEqual(book);
    // Sent again: what went then, from that moment, with no Updates of the earlier send.
    expect(sentTimesFor(keepSent(book, PROJECT, NOW, null, 6000), PROJECT)).toEqual({ sentAt: 6000 });
    // Kept with no time given (an older caller): untimed, and an Update with none keeps what was there.
    expect(keepSent([], PROJECT, NOW)).toEqual([{ project: PROJECT, outline: NOW }]);
    expect(sentTimesFor(keepUpdated(book, PROJECT, NOW), PROJECT)).toEqual({ sentAt: 1000, updatedAt: [3000, 4000, 5000] });
    expect(sentTimesFor(book, "other")).toBeNull();
    expect(keepUpdated(book, "../x", NOW, null, 7000)).toBe(book);
    // No words: the times are numbers and nothing else.
    expect(Object.keys(book[0] ?? {}).sort()).toEqual(["outline", "project", "screen", "sentAt", "updatedAt"]);
  });

  it("reads the times strictly: off the rules is no time, an older book reads as before, and the entry itself is never lost", () => {
    const read = (e: Record<string, unknown>) => readBoards({ v: 1, projects: [{ project: PROJECT, outline: NOW, ...e }] });
    expect(read({})).toEqual([{ project: PROJECT, outline: NOW }]);
    expect(read({ sentAt: -1, updatedAt: "soon" })).toEqual([{ project: PROJECT, outline: NOW }]);
    expect(read({ sentAt: "1000", updatedAt: [Number.NaN] })).toEqual([{ project: PROJECT, outline: NOW }]);
    // One bad time makes the Updates none; one before the send is dropped; sorted, the newest 3.
    expect(read({ sentAt: 1000, updatedAt: [2000, null] })).toEqual([{ project: PROJECT, outline: NOW, sentAt: 1000 }]);
    expect(read({ sentAt: 1000, updatedAt: [500, 4000, 2000, 3000, 5000] })).toEqual([{ project: PROJECT, outline: NOW, sentAt: 1000, updatedAt: [3000, 4000, 5000] }]);
    expect(read({ sentAt: 1000.4, updatedAt: [] })).toEqual([{ project: PROJECT, outline: NOW, sentAt: 1000 }]);
    expect(read({ updatedAt: Array.from({ length: 50 }, (_, i) => i) })).toEqual([{ project: PROJECT, outline: NOW }]);
  });

  it("on the working screen, a confirmed Update keeps its time with the send's; one with no answer or refused keeps nothing", async () => {
    const timed = storedBoards(keepSent([], PROJECT, OLD, null, 1000));
    const f = fakeHost({ kept: timed, update: vi.fn<Update>(async () => ({ state: "updated", added: 1, gone: 0 })) });
    await mount(f);
    await act(async () => { updateButton()?.click(); });
    await settle();
    const after = readBoards(f.stored.at(-1));
    expect(sentTimesFor(after, PROJECT)).toEqual({ sentAt: 1000, updatedAt: [expect.any(Number)] });
    expect(after[0]?.updatedAt?.[0]).toBeGreaterThanOrEqual(1000);
    for (const answer of [{ state: "absent" }, { state: "refused" }] as WorkBoardUpdate[]) {
      render(null, root);
      const g = fakeHost({ kept: timed, update: vi.fn<Update>(async () => answer) });
      await mount(g);
      await act(async () => { updateButton()?.click(); });
      await settle();
      expect(g.stored).toEqual([]);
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
