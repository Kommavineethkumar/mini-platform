import { describe, expect, it } from "vitest";
import type { ApprovalRequest } from "@mini/types";
import { ANSWER_LIMITS, parseAppMessage, questionDecision, requestFromApp } from "./bridgeMsg";

const win = {};
const ev = (data: unknown, over: Partial<{ source: unknown; origin: string }> = {}) => ({ data, source: win, origin: "null", ...over });
const ok = (data: unknown) => parseAppMessage(ev(data), win, "http://127.0.0.1:7410");

describe("bridge message validation", () => {
  it("accepts only the frame we created", () => {
    expect(parseAppMessage(ev({ mini: 1, type: "hello" }, { source: {} }), win)).toBeNull();
    expect(parseAppMessage(ev({ mini: 1, type: "hello" }, { source: null }), null)).toBeNull();
    expect(ok({ mini: 1, type: "hello" })).toEqual({ type: "hello", id: undefined });
  });
  it("requires the mini:1 marker", () => {
    expect(ok({ type: "hello" })).toBeNull();
    expect(ok({ mini: 2, type: "hello" })).toBeNull();
    expect(ok({ mini: "1", type: "hello" })).toBeNull();
    expect(ok("hello")).toBeNull();
    expect(ok(null)).toBeNull();
    expect(ok([1])).toBeNull();
  });
  it("checks the origin (sandbox 'null' or the host)", () => {
    expect(parseAppMessage(ev({ mini: 1, type: "focus" }, { origin: "https://evil.example" }), win, "http://127.0.0.1:7410")).toBeNull();
    expect(parseAppMessage(ev({ mini: 1, type: "focus" }, { origin: "http://127.0.0.1:7410" }), win, "http://127.0.0.1:7410")).toEqual({ type: "focus" });
  });
  it("drops unknown types and messages meant for the app", () => {
    expect(ok({ mini: 1, type: "nope" })).toBeNull();
    expect(ok({ mini: 1, type: "init", token: "x" })).toBeNull();
    expect(ok({ mini: 1, type: "theme", theme: "dark" })).toBeNull();
  });
  it("setTitle", () => {
    expect(ok({ mini: 1, type: "setTitle", title: "Docs", subtitle: "Browser" })).toEqual({ type: "setTitle", title: "Docs", subtitle: "Browser" });
    expect(ok({ mini: 1, type: "setTitle", title: 5 })).toBeNull();
    expect(ok({ mini: 1, type: "setTitle", title: "x".repeat(300) })).toBeNull();
    expect(ok({ mini: 1, type: "setTitle", title: "a", subtitle: 4 })).toBeNull();
  });
  it("island", () => {
    expect(ok({ mini: 1, type: "island", state: "working", text: "Run", progress: 0.3 })).toMatchObject({ type: "island", state: "working", progress: 0.3 });
    expect(ok({ mini: 1, type: "island", state: "rest" })).toMatchObject({ text: "" });
    expect(ok({ mini: 1, type: "island", text: "x" })).toBeNull();
  });
  it("openView", () => {
    expect(ok({ mini: 1, type: "openView", view: "main", slot: "dock", params: { a: 1 } })).toMatchObject({ view: "main", slot: "dock" });
    expect(ok({ mini: 1, type: "openView" })).toBeNull();
    expect(ok({ mini: 1, type: "openView", view: "m", slot: "floating" })).toBeNull();
    expect(ok({ mini: 1, type: "openView", view: "m", app: 3 })).toBeNull();
    // A cross-context open: `context` must be an object with a non-empty workspace (CONTRACT § 5).
    const ctx = { account: "acct_1", org: "org_b", workspace: "acct_1/ws_b", project: "prj_1" };
    expect(ok({ mini: 1, type: "openView", app: "dev.mini.teamboard", view: "main", context: ctx })).toMatchObject({ context: ctx });
    expect(ok({ mini: 1, type: "openView", view: "m", context: { workspace: " local:ws_1 ", project: "" } })).toMatchObject({ context: { workspace: "local:ws_1" } });
    expect(ok({ mini: 1, type: "openView", view: "m" })).not.toHaveProperty("context");
    for (const bad of ["acct_1/ws_b", { workspace: "" }, { workspace: 3 }, { org: "org_b" }, [], { workspace: "w", account: 7 }]) {
      expect(ok({ mini: 1, type: "openView", view: "m", context: bad })).toBeNull();
    }
  });
  it("toast", () => {
    expect(ok({ mini: 1, type: "toast", text: "Saved", action: "Undo" })).toEqual({ type: "toast", text: "Saved", action: "Undo" });
    expect(ok({ mini: 1, type: "toast", text: "" })).toBeNull();
    expect(ok({ mini: 1, type: "toast", text: "x", action: 1 })).toBeNull();
  });
  it("contextMenu", () => {
    const m = ok({ mini: 1, type: "contextMenu", id: "7", x: 4, y: 9, items: [{ label: "Copy", id: "copy" }, { separator: true }, { label: "Delete", danger: true }] });
    expect(m).toMatchObject({ type: "contextMenu", id: "7", x: 4, y: 9 });
    expect((m as any).items.map((i: any) => i.id)).toEqual(["copy", "sep1", "2"]);
    expect(ok({ mini: 1, type: "contextMenu", items: "x" })).toBeNull();
    expect(ok({ mini: 1, type: "contextMenu", items: [{ nolabel: 1 }] })).toBeNull();
    expect(ok({ mini: 1, type: "contextMenu", items: Array.from({ length: 31 }, () => ({ label: "a" })) })).toBeNull();
  });
  it("commandResult needs a reply id", () => {
    expect(ok({ mini: 1, type: "commandResult", re: "c1", output: { a: 1 } })).toMatchObject({ re: "c1", output: { a: 1 } });
    expect(ok({ mini: 1, type: "commandResult", re: "c1", error: { code: "x", message: "bad" } })).toMatchObject({ error: { code: "x", message: "bad" } });
    expect(ok({ mini: 1, type: "commandResult" })).toBeNull();
  });
  it("rejects oversized or non-string ids", () => {
    expect(ok({ mini: 1, type: "requestRect", id: 5 })).toBeNull();
    expect(ok({ mini: 1, type: "requestRect", id: "r1" })).toEqual({ type: "requestRect", id: "r1" });
  });
});

describe("island and link messages (one dispatcher for the shell, PL-22)", () => {
  it("validates island.mode, island.dock, island.act and island.start", () => {
    expect(ok({ mini: 1, type: "island.mode", mode: "bogus" })).toBeNull();
    expect(ok({ mini: 1, type: "island.mode", id: "", mode: "bar" })).toBeNull();
    expect(ok({ mini: 1, type: "island.dock", w: "x", h: 3 })).toBeNull();
    expect(ok({ mini: 1, type: "island.dock", w: 99999, h: -5 })).toEqual({ type: "island.dock", w: 560, h: 0 });
    expect(ok({ mini: 1, type: "island.act", op: "", key: "k" })).toBeNull();
    expect(ok({ mini: 1, type: "island.act", op: "tap", key: "k", action: 5 })).toBeNull();
    expect(ok({ mini: 1, type: "island.act", op: "tap", key: "k", action: "pause" })).toEqual({ type: "island.act", op: "tap", key: "k", action: "pause" });
    expect(ok({ mini: 1, type: "island.start" })).toEqual({ type: "island.start" });
  });
  it("hands link.* to the link parser and drops malformed ones", () => {
    expect(ok({ mini: 1, type: "link.hello", link: "island.activities", role: "provider", version: "1.0.0", features: ["compact"] }))
      .toMatchObject({ type: "link.hello", role: "provider" });
    expect(ok({ mini: 1, type: "link.hello", link: "island.activities", role: "nobody" })).toBeNull();
    expect(ok({ mini: 1, type: "link.call", link: "island.activities", id: "", name: "x" })).toBeNull();
    expect(ok({ mini: 1, type: "link.publish", link: "island.activities", kind: "other", data: 1 })).toBeNull();
  });
  it("widget suggestions (AK10): an id, a widget and words; nothing else gets through", () => {
    expect(ok({ mini: 1, type: "widgets.suggest", id: "s1", widget: "recent", reason: "Try it", until: 1e12, level: "glance" })).toEqual({ type: "widgets.suggest", id: "s1", widget: "recent", reason: "Try it", until: 1e12, level: "glance" });
    expect(ok({ mini: 1, type: "widgets.suggest", widget: "recent", reason: "Try it" })).toBeNull(); // no id: nobody to answer
    expect(ok({ mini: 1, type: "widgets.suggest", id: "s1", widget: "", reason: "x" })).toBeNull();
    expect(ok({ mini: 1, type: "widgets.suggest", id: "s1", widget: "w", reason: 5 })).toBeNull();
    expect(ok({ mini: 1, type: "widgets.suggest", id: "s1", widget: "w", reason: "x", until: "soon" })).toBeNull();
    expect(ok({ mini: 1, type: "widgets.suggest", id: "s1", widget: "w", reason: "x".repeat(401) })).toBeNull();
    expect(ok({ mini: 1, type: "suggestion.act", card: "app:a/w", op: "add" })).toEqual({ type: "suggestion.act", card: "app:a/w", op: "add" });
    expect(ok({ mini: 1, type: "suggestion.act", card: "app:a/w", op: "format-disk" })).toBeNull();
    expect(ok({ mini: 1, type: "suggestion.act", op: "add" })).toBeNull();
    expect(ok({ mini: 1, type: "suggestions.watch", visible: true })).toEqual({ type: "suggestions.watch", visible: true });
    expect(ok({ mini: 1, type: "suggestions.watch", visible: "yes" })).toBeNull();
    expect(ok({ mini: 1, type: "suggestions", cards: [] })).toBeNull(); // shell → app only
  });
});

describe("an app's own thread: request.review and question.answer", () => {
  it("request.review carries a well-formed request id and nothing else", () => {
    expect(ok({ mini: 1, type: "request.review", requestId: "req_1", decision: "allow_always" })).toEqual({ type: "request.review", requestId: "req_1" });
    expect(ok({ mini: 1, type: "request.review" })).toBeNull();
    expect(ok({ mini: 1, type: "request.review", requestId: "" })).toBeNull();
    expect(ok({ mini: 1, type: "request.review", requestId: 7 })).toBeNull();
    expect(ok({ mini: 1, type: "request.review", requestId: "../settings" })).toBeNull();
    expect(ok({ mini: 1, type: "request.review", requestId: "r".repeat(201) })).toBeNull();
  });
  it("question.answer is answer or deny only, with bounded choice and text", () => {
    expect(ok({ mini: 1, type: "question.answer", id: "q1", requestId: "req_1", decision: "answer", choiceId: "a" })).toEqual({ type: "question.answer", id: "q1", requestId: "req_1", decision: "answer", choiceId: "a" });
    expect(ok({ mini: 1, type: "question.answer", requestId: "req_1", decision: "answer", text: "Tuesday" })).toEqual({ type: "question.answer", id: undefined, requestId: "req_1", decision: "answer", text: "Tuesday" });
    expect(ok({ mini: 1, type: "question.answer", requestId: "req_1", decision: "answer", done: true })).toMatchObject({ decision: "answer", done: true });
    // A cancel carries nothing else.
    expect(ok({ mini: 1, type: "question.answer", requestId: "req_1", decision: "deny", choiceId: "a", text: "x" })).toEqual({ type: "question.answer", id: undefined, requestId: "req_1", decision: "deny" });
    // Never a permission decision.
    for (const decision of ["allow_once", "allow_task", "allow_always", "allow_task_site", "", undefined, 1]) expect(ok({ mini: 1, type: "question.answer", requestId: "req_1", decision, choiceId: "a" })).toBeNull();
    expect(ok({ mini: 1, type: "question.answer", requestId: "req_1", decision: "answer" })).toBeNull(); // nothing to send
    expect(ok({ mini: 1, type: "question.answer", requestId: "req_1", decision: "answer", text: "   " })).toBeNull();
    expect(ok({ mini: 1, type: "question.answer", requestId: "req_1", decision: "answer", text: "x".repeat(ANSWER_LIMITS.text) })).toMatchObject({ decision: "answer" });
    expect(ok({ mini: 1, type: "question.answer", requestId: "req_1", decision: "answer", text: "x".repeat(ANSWER_LIMITS.text + 1) })).toBeNull();
    expect(ok({ mini: 1, type: "question.answer", requestId: "req_1", decision: "answer", choiceId: "c".repeat(ANSWER_LIMITS.choiceId + 1) })).toBeNull();
    expect(ok({ mini: 1, type: "question.answer", requestId: "req_1", decision: "answer", choiceId: 3 })).toBeNull();
    expect(ok({ mini: 1, type: "question.answer", requestId: "req_1", decision: "answer", choiceId: "a", done: "yes" })).toBeNull();
    expect(ok({ mini: 1, type: "question.answer", decision: "answer", choiceId: "a" })).toBeNull();
    expect(ok({ mini: 1, type: "question.answer", requestId: "req 1", decision: "answer", choiceId: "a" })).toBeNull();
    expect(ok({ mini: 1, type: "question.answer.result", re: "q1", ok: true })).toBeNull(); // shell → app only
  });

  const question = (o: Partial<ApprovalRequest> = {}, detail: Record<string, unknown> = {}): ApprovalRequest => ({
    id: "req_q", kind: "question", actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" }, summary: "Which day?", risk: "low", status: "pending",
    limits: {}, createdAt: 1, expiresAt: 2, routedTo: "user", detail: { prompt: "Which day?", choices: [{ id: "tue", label: "Tuesday" }, { id: "wed", label: "Wednesday" }], allowText: true, ...detail }, ...o,
  });
  const msg = (o: Record<string, unknown> = {}) => ({ requestId: "req_q", decision: "answer" as const, ...o });

  it("questionDecision answers only a pending question the same app asked", () => {
    expect(questionDecision(question(), msg({ choiceId: "tue" }), "dev.mini.agent")).toEqual({ ok: true, decision: "answer", answer: { choiceId: "tue" } });
    expect(questionDecision(question(), msg({ choiceId: "wed", text: "  after lunch " }), "dev.mini.agent")).toEqual({ ok: true, decision: "answer", answer: { choiceId: "wed", text: "after lunch" } });
    expect(questionDecision(question(), msg({ decision: "deny" }), "dev.mini.agent")).toEqual({ ok: true, decision: "deny" });
    expect(questionDecision(question({ actor: { kind: "app", appId: "dev.mini.agent" } }), msg({ text: "Friday" }), "dev.mini.agent")).toMatchObject({ ok: true, answer: { text: "Friday" } });
    // Another app's question, a request that is not a question, an answered one, an admin's one, a missing one.
    expect(questionDecision(question(), msg({ choiceId: "tue" }), "dev.mini.notes")).toMatchObject({ ok: false, reason: expect.stringContaining("another app") });
    expect(questionDecision(question({ actor: { kind: "external", agentId: "x", name: "Codex" } }), msg({ choiceId: "tue" }), "dev.mini.agent").ok).toBe(false);
    expect(questionDecision(question({ actor: { kind: "user" } }), msg({ choiceId: "tue" }), "dev.mini.agent").ok).toBe(false);
    for (const kind of ["action", "capability", "credential", "install", "update", "agent_connect"] as const) {
      expect(questionDecision(question({ kind }), msg({ choiceId: "tue" }), "dev.mini.agent")).toMatchObject({ ok: false, reason: expect.stringContaining("Only a question") });
      expect(questionDecision(question({ kind }), msg({ decision: "deny" }), "dev.mini.agent").ok).toBe(false); // not even a deny
    }
    expect(questionDecision(question({ status: "allowed" }), msg({ choiceId: "tue" }), "dev.mini.agent").ok).toBe(false);
    expect(questionDecision(question({ routedTo: "org:acme" }), msg({ choiceId: "tue" }), "dev.mini.agent")).toMatchObject({ ok: false, reason: expect.stringContaining("admin") });
    expect(questionDecision(undefined, msg({ choiceId: "tue" }), "dev.mini.agent").ok).toBe(false);
    expect(questionDecision(question({ id: "req_other" }), msg({ choiceId: "tue" }), "dev.mini.agent").ok).toBe(false);
  });

  it("questionDecision keeps the answer to what the question takes", () => {
    expect(questionDecision(question(), msg({ choiceId: "thu" }), "dev.mini.agent")).toMatchObject({ ok: false, reason: "That is not one of the choices." });
    expect(questionDecision(question({}, { allowText: false }), msg({ text: "Friday" }), "dev.mini.agent")).toMatchObject({ ok: false, reason: expect.stringContaining("typed answer") });
    expect(questionDecision(question(), msg({ done: true }), "dev.mini.agent")).toMatchObject({ ok: false, reason: expect.stringContaining("not waiting") });
    expect(questionDecision(question({}, { choices: [], allowText: false, waitFor: { kind: "sign-in" } }), msg({ done: true }), "dev.mini.agent")).toEqual({ ok: true, decision: "answer", answer: { done: true } });
    expect(questionDecision(question(), msg({}), "dev.mini.agent").ok).toBe(false);
    expect(requestFromApp({ actor: { kind: "agent", runId: "r", appId: "a" } }, "a")).toBe(true);
    expect(requestFromApp({ actor: { kind: "system" } }, "a")).toBe(false);
  });
});

describe("engine actions and Browser tab drags", () => {
  it("requires a request id and a valid action", () => {
    expect(ok({ mini: 1, type: "ui/engineAction", id: "r1", action: "warm", engineId: "pack" })).toEqual({ type: "ui/engineAction", id: "r1", action: "warm", engineId: "pack" });
    expect(ok({ mini: 1, type: "ui/engineAction", action: "warm", engineId: "pack" })).toBeNull();
    expect(ok({ mini: 1, type: "ui/engineAction", id: "r1", action: "execute", engineId: "pack" })).toBeNull();
  });
  it("validates a drag payload and finite end coordinates", () => {
    const tab = { appId: "dev.mini.browser", tabId: "t", url: "", title: "Tab", sourceInstance: "a" };
    expect(ok({ mini: 1, type: "ui/tabDrag", active: true, tab })).toEqual({ type: "ui/tabDrag", active: true, tab });
    expect(ok({ mini: 1, type: "ui/tabDrag", active: true })).toBeNull();
    expect(ok({ mini: 1, type: "ui/tabDrag", active: false, end: { x: Infinity, y: 0 } })).toEqual({ type: "ui/tabDrag", active: false });
    expect(ok({ mini: 1, type: "ui/tabDrag", active: false, end: { x: -5, y: 0, unhandled: true } })).toMatchObject({ end: { x: -5, y: 0, unhandled: true } });
  });
});


it("preserves validated pane/window routing", () => {
  const base = { mini: 1, type: "openView", view: "main" };
  expect(ok({ ...base, slot: "window", instance: "pane-2", newInstance: true })).toMatchObject({ slot: "window", instance: "pane-2", newInstance: true });
  expect(ok({ ...base, slot: "pane", popout: true })).toMatchObject({ slot: "window" });
  for (const instance of ["", "  ", "x".repeat(129), "x\ny", "x\u007fy", 3]) expect(ok({ ...base, instance })).toBeNull();
  expect(ok({ ...base, newInstance: "true" })).toBeNull();
  expect(ok({ ...base, popout: 1 })).toBeNull();
});
