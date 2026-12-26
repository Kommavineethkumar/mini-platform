// @vitest-environment happy-dom
// Ask the session (Trail, Labs): from the top of the notes list, the person building the app puts one question to its review
// session. The field shows only when the app has a review session and that Creative takes questions; a question is one line of
// at most 140 characters; Enter sends; Escape clears; what it did is said in the strip's one live region; the questions asked are
// kept per app (the newest five); the notes that answer one are grouped under it, each with Change this, Done and Not now.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkAsked, WorkFeedbackBack } from "@mini/sdk";
import {
  ASK_REFUSED_LINE, ASKED_LINE, ASKS_LIMITS, asksFor, EARLIER_QUESTION, keepAsk, listRows, markAnswered, questionHeading, questionOf, readAskBook, rowNotes, storedAsks,
  waitingQuestions,
} from "../src/core/ask";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import type { HostModel } from "../src/core/app/model";
import type { SmokeResult } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { homeNotes } from "../src/core/feedback";
import { Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";
import { askedLine, askSaid, BOARD_ASK_ABSENT_LINE, BOARD_ASK_REFUSED_LINE, waitingByQuestion, waitingWhere } from "../src/core/ask";

const PROJECT = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
const Q = "Should sign-up come before the tour?";
const BOARD = { title: "Launch tracker", back: { go: "f1:2,f1:3" } };
const SESSION = { title: "Review: Launch tracker", back: { session: "s1", title: "Review: Launch tracker", kind: "review" } };
const BACK: WorkFeedbackBack = {
  canvas: { notes: [{ id: "n1", text: "Make it say Join free", part: "Sign up", at: 30 }], place: BOARD },
  creative: { notes: [{ id: "n9", text: "Sort the list by date", at: 20 }], place: SESSION },
};
const ANSWERED: WorkFeedbackBack = {
  canvas: BACK.canvas,
  creative: { notes: [{ id: "n9", text: "Sort the list by date", at: 20 }, { id: "a1", text: "Sign-up first", at: 40, answers: "nq1" }, { id: "a2", text: "The tour, it explains why", at: 50, answers: "nq1" }], place: SESSION },
};

describe("Ask the session, as Builder keeps it", () => {
  it("a question is one line, not empty, at most 140 characters", () => {
    expect(questionOf(`  ${Q} `)).toBe(Q);
    for (const bad of ["", "  ", "a\nb", "x".repeat(141)]) expect(questionOf(bad)).toBeNull();
  });

  it("keeps the newest ten questions per app (a question asked in both places is two), the newest apps, and nothing malformed", () => {
    let book = keepAsk([], PROJECT, { id: "nq1", text: Q, at: 1 });
    for (let i = 2; i <= 12; i++) book = keepAsk(book, PROJECT, { id: `nq${i}`, text: `Question ${i}?`, at: i });
    expect(asksFor(book, PROJECT).map((q) => q.id)).toEqual(["nq3", "nq4", "nq5", "nq6", "nq7", "nq8", "nq9", "nq10", "nq11", "nq12"]);
    expect(asksFor(book, PROJECT)).toHaveLength(ASKS_LIMITS.questions);
    expect(keepAsk(book, "../x", { id: "nq9", text: Q, at: 9 })).toBe(book);
    expect(keepAsk(book, PROJECT, { id: "bad id", text: Q, at: 9 })).toBe(book);
    expect(keepAsk(book, PROJECT, { id: "nq9", text: "a\nb", at: 9 })).toBe(book);
    expect(readAskBook(storedAsks(book))).toEqual(book);
    expect(readAskBook({ projects: [{ project: "a", questions: [{ id: "nq1", text: Q, at: 1 }, { id: 3 }, "x"] }, { project: 4 }, "junk"] })).toEqual([{ project: "a", questions: [{ id: "nq1", text: Q, at: 1 }] }]);
    expect(readAskBook(null)).toEqual([]);
    let many: ReturnType<typeof readAskBook> = [];
    for (let i = 0; i < ASKS_LIMITS.projects + 5; i++) many = keepAsk(many, `p${i}`, { id: "nq1", text: Q, at: i });
    expect(many).toHaveLength(ASKS_LIMITS.projects);
  });

  it("a note from the review session or the board says which question it answers", () => {
    const notes = homeNotes({ canvas: { notes: [{ id: "n1", text: "x", at: 1, answers: "nb1" }], place: BOARD }, creative: ANSWERED.creative });
    expect(notes.map((n) => [n.key, n.answers])).toEqual([["creative:a2", "nq1"], ["creative:a1", "nq1"], ["creative:n9", undefined], ["canvas:n1", "nb1"]]);
  });

  it("groups answers under their question where the newest answer stands, oldest answer first, and names an unknown question plainly", () => {
    const notes = homeNotes(ANSWERED);
    const rows = listRows(notes, [{ id: "nq1", text: Q, at: 35 }]);
    expect(rows.map((r) => (r.kind === "note" ? r.note.key : `${questionHeading(r)} [${r.answers.map((a) => a.key).join(", ")}]`))).toEqual([
      `${Q} · 2 answers [creative:a1, creative:a2]`, "canvas:n1", "creative:n9",
    ]);
    expect(rowNotes(rows).map((n) => n.key)).toEqual(["creative:a1", "creative:a2", "canvas:n1", "creative:n9"]);
    const [first] = listRows(notes, []);
    expect(first?.kind === "question" && first.text).toBe(EARLIER_QUESTION);
    expect(questionHeading({ text: Q, answers: notes.slice(0, 1) })).toBe(`${Q} · 1 answer`);
  });

  it("a question is waiting until an answer comes back, and stays answered after its answers are marked done", () => {
    const book = keepAsk(keepAsk([], PROJECT, { id: "nq1", text: Q, at: 1 }), PROJECT, { id: "nq2", text: "Too long?", at: 2 });
    const notes = homeNotes(ANSWERED);
    expect(waitingQuestions(asksFor(book, PROJECT), []).map((q) => q.id)).toEqual(["nq2", "nq1"]);
    expect(waitingQuestions(asksFor(book, PROJECT), notes).map((q) => q.id)).toEqual(["nq2"]);
    const marked = markAnswered(book, PROJECT, notes);
    expect(asksFor(marked, PROJECT).map((q) => [q.id, q.answered])).toEqual([["nq1", true], ["nq2", undefined]]);
    expect(markAnswered(marked, PROJECT, notes)).toBe(marked);
    expect(markAnswered(book, PROJECT, [])).toBe(book);
    expect(waitingQuestions(asksFor(marked, PROJECT), []).map((q) => q.id)).toEqual(["nq2"]);
    expect(readAskBook(storedAsks(marked))).toEqual(marked);
  });
});

const header: AppHeader = { name: "Tally", description: "Count things.", icon: "check", permissions: [] };
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tally</title></head><body><main><h1>Tally</h1><button>Sign up</button></main></body></html>`;
async function appDraft(): Promise<Draft> {
  const app = await commit(undefined, { html: page, header, ask: "Count the cups of tea I drink", status: "done", reply: "@@SAY done", at: 1 });
  return { ...withApp(draftOf("focus"), app), name: "Tally", surfaces: ["main"], projectId: PROJECT };
}
const complete = vi.fn(async function* () { yield { type: "done" as const }; });
const model: HostModel = { complete, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) };
const smoke = async (): Promise<SmokeResult> => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} });

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); complete.mockClear(); });
afterEach(() => { render(null, root); root.remove(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const button = (name: string, within: ParentNode = root) =>
  [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const line = () => root.querySelector<HTMLButtonElement>(".bd-feedback-line");
const field = () => root.querySelector<HTMLInputElement>("#bd-ask-in");
const said = () => root.querySelector<HTMLElement>(".bd-around-said");

type Asker = (project: string, question: string, app?: "canvas" | "creative") => Promise<WorkAsked>;
// `asks`: whether Creative takes questions (true by default); `board`: whether Canvas does (false by default, as a Canvas before 1.3).
function fakeHost(o: { answer?: WorkFeedbackBack; asks?: boolean; board?: boolean; question?: Asker; kept?: unknown; settings?: Record<string, unknown> } = {}) {
  const stored: unknown[] = [];
  const question = vi.fn<Asker>(o.question ?? (async (_p, _q, app) => ({ state: "asked", id: app === "canvas" ? "nb1" : "nq1" })));
  const asks = vi.fn(async (app?: "canvas" | "creative") => (app === "canvas" ? o.board ?? false : o.asks ?? true));
  const source = vi.fn(() => ({ ask: async () => o.answer ?? BACK, rest: vi.fn(), asks, question }));
  const host: Host = {
    store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    model, smoke, settings: () => o.settings ?? { labsTrail: true },
    request: async () => [{ id: "dev.mini.canvas", enabled: true }, { id: "dev.mini.creative", enabled: true }],
    feedback: {
      source, onActive: () => () => {},
      asks: { get: async () => o.kept, set: async (v) => { stored.push(JSON.parse(JSON.stringify(v))); } },
    },
  };
  return { host, stored, question, asks, source };
}
const mount = async (f: ReturnType<typeof fakeHost>) => {
  await act(async () => { render(h(App, { initial: await appDraft(), host: f.host }), root); });
  // Twice: the notes come back first, then each place is asked whether it takes questions.
  await settle();
  await settle();
};
const openList = async () => { await act(async () => { line()?.click(); }); await settle(); return root.querySelector<HTMLElement>("#bd-feedback-list"); };
const type = async (text: string) => { await act(async () => { const f = field(); if (!f) return; f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); }); };
const submit = async () => { await act(async () => { field()?.form?.requestSubmit(); }); await settle(); };

describe("Ask the session on the working screen (Labs, Trail)", () => {
  it("shows the field at the top of the notes list only, never in the strip, when there is a review session that takes questions", async () => {
    const f = fakeHost();
    await mount(f);
    expect(field()).toBeNull();
    expect(root.querySelector(".bd-around-row input")).toBeNull();
    await openList();
    expect(field()?.getAttribute("placeholder")).toBe("Ask the review session…");
    expect(field()?.maxLength).toBe(140);
    expect(f.asks).toHaveBeenCalled();
    // At the top of the list: right before it.
    expect(field()?.form?.nextElementSibling?.id).toBe("bd-feedback-list");
    expect(button("Ask")?.disabled).toBe(true);
  });

  it("an older Creative that does not take questions, or no review session: no field", async () => {
    const old = fakeHost({ asks: false });
    await mount(old);
    await openList();
    expect(field()).toBeNull();
    render(null, root);
    const none = fakeHost({ answer: { canvas: BACK.canvas, creative: null } });
    await mount(none);
    await openList();
    expect(field()).toBeNull();
    expect(none.asks).not.toHaveBeenCalledWith("creative");
  });

  it("Enter sends the question; the strip says so, the field clears, and the question is kept for this app", async () => {
    const f = fakeHost();
    await mount(f);
    await openList();
    await type(`  ${Q} `);
    expect(button("Ask")?.disabled).toBe(false);
    await submit();
    expect(f.question).toHaveBeenCalledWith(PROJECT, Q, "creative");
    expect(said()?.textContent).toBe(ASKED_LINE);
    expect(said()?.getAttribute("role")).toBe("status");
    expect(field()?.value).toBe("");
    expect(f.stored.at(-1)).toEqual({ v: 1, projects: [{ project: PROJECT, questions: [{ id: "nq1", text: Q, at: expect.any(Number) }] }] });
    // Nothing new in the strip: still one action.
    expect(root.querySelectorAll(".bd-around .bd-around-act")).toHaveLength(1);
  });

  it("a question Creative would not take says so, and keeps what was typed", async () => {
    const f = fakeHost({ question: async () => ({ state: "refused" }) });
    await mount(f);
    await openList();
    await type(Q);
    await submit();
    expect(said()?.textContent).toBe(ASK_REFUSED_LINE);
    expect(field()?.value).toBe(Q);
    expect(f.stored).toEqual([]);
  });

  it("Escape clears what was typed; on an empty field it closes the list", async () => {
    const f = fakeHost();
    await mount(f);
    await openList();
    await type(Q);
    await act(async () => { field()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(field()?.value).toBe("");
    expect(root.querySelector("#bd-feedback-list")).toBeTruthy();
    await act(async () => { field()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(root.querySelector("#bd-feedback-list")).toBeNull();
    expect(document.activeElement).toBe(line());
  });

  it("groups the answers under the question, each with Change this, Done and Not now", async () => {
    const f = fakeHost({ answer: ANSWERED, kept: storedAsks(keepAsk([], PROJECT, { id: "nq1", text: Q, at: 35 })) });
    await mount(f);
    const list = await openList();
    const group = list?.querySelector<HTMLElement>('[data-question="nq1"]');
    expect(group?.querySelector(".bd-ask-heading")?.textContent).toBe(`${Q} · 2 answers`);
    const answers = [...(group?.querySelectorAll<HTMLElement>(".bd-feedback-item") ?? [])];
    expect(answers.map((a) => a.querySelector(".bd-feedback-text")?.textContent)).toEqual(["Sign-up first", "The tour, it explains why"]);
    for (const a of answers) for (const b of ["Change this", "Done", "Not now"]) expect(button(b, a)).toBeTruthy();
    // The question itself is not a note: 4 notes, not 5.
    expect(root.querySelector(".bd-around-count")?.textContent).toContain("4 notes");
    await act(async () => { button("Done", answers[0])?.click(); });
    await settle();
    expect(root.querySelector('[data-question="nq1"] .bd-ask-heading')?.textContent).toBe(`${Q} · 1 answer`);
  });

  it("with no notes yet, \"Ask\" opens just the field, focused; the question then waits under it", async () => {
    const f = fakeHost({ answer: { canvas: null, creative: { notes: [], place: SESSION } } });
    await mount(f);
    const acts = [...root.querySelectorAll<HTMLButtonElement>(".bd-around .bd-around-act")];
    expect(acts.map((b) => b.textContent)).toEqual(["Ask"]);
    await act(async () => { acts[0]?.click(); });
    await settle();
    expect(document.activeElement).toBe(field());
    expect(root.querySelector(".bd-ask-none")?.textContent).toBe("No notes yet.");
    await type(Q);
    await submit();
    expect(f.question).toHaveBeenCalledWith(PROJECT, Q, "creative");
    expect(said()?.textContent).toBe(ASKED_LINE);
    expect(root.querySelector(".bd-ask-waiting .bd-ask-heading")?.textContent).toBe("Waiting for answers");
    expect([...root.querySelectorAll("[data-waiting] .bd-ask-text")].map((q) => q.textContent)).toEqual([Q]);
    expect(root.querySelector("[data-waiting] .bd-ask-where")?.textContent).toBe("In the review session");
  });

  it("with no notes: no \"Ask\" for an older Creative, a board alone on an older Canvas, or the lab off", async () => {
    for (const f of [
      fakeHost({ asks: false, answer: { canvas: null, creative: { notes: [], place: SESSION } } }),
      fakeHost({ answer: { canvas: { notes: [], place: BOARD }, creative: null } }),
      fakeHost({ settings: {}, answer: { canvas: null, creative: { notes: [], place: SESSION } } }),
    ]) {
      await mount(f);
      expect(root.querySelectorAll(".bd-around .bd-around-act")).toHaveLength(0);
      expect(field()).toBeNull();
      render(null, root);
    }
  });

  it("with the lab off, nothing is asked and nothing shows", async () => {
    const f = fakeHost({ settings: {} });
    await mount(f);
    expect(f.source).not.toHaveBeenCalled();
    expect(f.asks).not.toHaveBeenCalled();
    expect(field()).toBeNull();
  });
});

describe("Ask the board and the session (Labs, Trail)", () => {
  const toggles = () => [...root.querySelectorAll<HTMLButtonElement>(".bd-ask-to .bd-ask-place")];
  const pressed = () => toggles().map((b) => [b.textContent, b.getAttribute("aria-pressed")]);

  it("says what went and names a place that did not, in plain words", () => {
    expect(askSaid({ canvas: { state: "asked", id: "nb1" }, creative: { state: "asked", id: "nq1" } })).toEqual({ text: "Asked on the board and in the review session. Answers will come back here.", ok: true });
    expect(askSaid({ canvas: { state: "asked", id: "nb1" } })).toEqual({ text: "Asked on the board. Answers will come back here.", ok: true });
    expect(askSaid({ canvas: { state: "refused" }, creative: { state: "asked", id: "nq1" } })).toEqual({ text: `${askedLine(["creative"])} ${BOARD_ASK_REFUSED_LINE}`, ok: false });
    expect(askSaid({ canvas: { state: "absent" }, creative: { state: "refused" } })).toEqual({ text: `${BOARD_ASK_ABSENT_LINE} ${ASK_REFUSED_LINE}`, ok: false });
    // No answer is said as Builder saw it, never as a claim about the other app ("isn't open").
    expect(BOARD_ASK_ABSENT_LINE).toBe("Canvas didn't answer. Open it and try again.");
    expect(askSaid({ creative: { state: "absent" } }).text).toBe("Creative didn't answer. Open it and try again.");
    expect(waitingWhere(["canvas", "creative"])).toBe("On the board and in the review session");
    expect(waitingByQuestion([{ id: "nq1", text: Q, at: 5 }, { id: "nb1", text: Q, at: 5, to: "canvas" }], []).map((w) => [w.id, w.to])).toEqual([["nq1", ["canvas", "creative"]]]);
  });

  it("with a board and a review session that both take questions: two toggles, both on, and the field names both", async () => {
    const f = fakeHost({ board: true });
    await mount(f);
    await openList();
    expect(f.asks).toHaveBeenCalledWith("canvas");
    expect(f.asks).toHaveBeenCalledWith("creative");
    expect(root.querySelector(".bd-ask-to")?.getAttribute("aria-label")).toBe("Where to ask");
    expect(pressed()).toEqual([["Board", "true"], ["Review session", "true"]]);
    expect(field()?.getAttribute("placeholder")).toBe("Ask the board and the review session…");
  });

  it("at least one place stays on: the last one on cannot be turned off", async () => {
    await mount(fakeHost({ board: true }));
    await openList();
    await act(async () => { button("Board")?.click(); });
    expect(pressed()).toEqual([["Board", "false"], ["Review session", "true"]]);
    expect(field()?.getAttribute("placeholder")).toBe("Ask the review session…");
    const last = button("Review session");
    expect(last?.getAttribute("aria-disabled")).toBe("true");
    await act(async () => { last?.click(); });
    expect(pressed()).toEqual([["Board", "false"], ["Review session", "true"]]);
    await act(async () => { button("Board")?.click(); });
    expect(pressed()).toEqual([["Board", "true"], ["Review session", "true"]]);
  });

  it("one press asks each chosen place; the line says both; the waiting question says where it went", async () => {
    const f = fakeHost({ board: true, answer: { canvas: { notes: [], place: BOARD }, creative: { notes: [], place: SESSION } } });
    await mount(f);
    const acts = [...root.querySelectorAll<HTMLButtonElement>(".bd-around .bd-around-act")];
    expect(acts.map((b) => [b.textContent, b.getAttribute("aria-label")])).toEqual([["Ask", "Ask the board and the review session"]]);
    await act(async () => { acts[0]?.click(); });
    await settle();
    await type(Q);
    await submit();
    expect(f.question).toHaveBeenCalledWith(PROJECT, Q, "canvas");
    expect(f.question).toHaveBeenCalledWith(PROJECT, Q, "creative");
    expect(said()?.textContent).toBe("Asked on the board and in the review session. Answers will come back here.");
    expect(f.stored.at(-1)).toEqual({ v: 1, projects: [{ project: PROJECT, questions: [
      expect.objectContaining({ id: "nb1", text: Q, to: "canvas" }), expect.objectContaining({ id: "nq1", text: Q }),
    ] }] });
    const waiting = [...root.querySelectorAll<HTMLElement>("[data-waiting]")];
    expect(waiting.map((w) => [w.querySelector(".bd-ask-text")?.textContent, w.querySelector(".bd-ask-where")?.textContent])).toEqual([[Q, "On the board and in the review session"]]);
  });

  it("asks only the place left on", async () => {
    const f = fakeHost({ board: true });
    await mount(f);
    await openList();
    await act(async () => { button("Review session")?.click(); });
    await type(Q);
    await submit();
    expect(f.question.mock.calls.map((c) => c[2])).toEqual(["canvas"]);
    expect(said()?.textContent).toBe("Asked on the board. Answers will come back here.");
  });

  it("a board that would not take it is named; the session still got it, and what was typed is cleared", async () => {
    const f = fakeHost({ board: true, question: async (_p, _q, app) => (app === "canvas" ? { state: "refused" } : { state: "asked", id: "nq1" }) });
    await mount(f);
    await openList();
    await type(Q);
    await submit();
    expect(said()?.textContent).toBe(`Asked in the review session. Answers will come back here. ${BOARD_ASK_REFUSED_LINE}`);
    expect(field()?.value).toBe("");
    expect(f.stored.at(-1)).toEqual({ v: 1, projects: [{ project: PROJECT, questions: [expect.objectContaining({ id: "nq1" })] }] });
  });

  it("a board alone: no toggles, the field reads \"Ask the board…\"", async () => {
    const f = fakeHost({ board: true, answer: { canvas: { notes: [], place: BOARD }, creative: null } });
    await mount(f);
    const acts = [...root.querySelectorAll<HTMLButtonElement>(".bd-around .bd-around-act")];
    expect(acts.map((b) => [b.textContent, b.getAttribute("aria-label")])).toEqual([["Ask", "Ask the board"]]);
    await act(async () => { acts[0]?.click(); });
    await settle();
    expect(toggles()).toHaveLength(0);
    expect(field()?.getAttribute("placeholder")).toBe("Ask the board…");
  });

  it("an older Canvas that does not take questions: only the review session is offered, with no toggles", async () => {
    const f = fakeHost();
    await mount(f);
    await openList();
    expect(f.asks).toHaveBeenCalledWith("canvas");
    expect(toggles()).toHaveLength(0);
    expect(field()?.getAttribute("placeholder")).toBe("Ask the review session…");
    await type(Q);
    await submit();
    expect(f.question.mock.calls.map((c) => c[2])).toEqual(["creative"]);
  });

  it("the board's answers are grouped under the question, each with the board's place chip; one resolved on the board stays there", async () => {
    const answer: WorkFeedbackBack = {
      canvas: { notes: [{ id: "c1", text: "Tour first", at: 40, answers: "nb1" }, { id: "c2", text: "Sign-up", at: 45, answers: "nb1" }, { id: "c3", text: "Closed on the board", at: 46, answers: "nb1", resolved: true }], place: BOARD },
      creative: { notes: [], place: SESSION },
    };
    const f = fakeHost({ board: true, answer, kept: storedAsks(keepAsk([], PROJECT, { id: "nb1", text: Q, at: 35, to: "canvas" })) });
    await mount(f);
    const list = await openList();
    const group = list?.querySelector<HTMLElement>('[data-question="nb1"]');
    expect(group?.querySelector(".bd-ask-heading")?.textContent).toBe(`${Q} · 2 answers`);
    const chips = [...(group?.querySelectorAll(".bd-feedback-from") ?? [])].map((c) => c.textContent);
    expect(chips).toEqual(["Canvas · Launch tracker", "Canvas · Launch tracker"]);
    expect(root.querySelectorAll("[data-waiting]")).toHaveLength(0);
  });
});
