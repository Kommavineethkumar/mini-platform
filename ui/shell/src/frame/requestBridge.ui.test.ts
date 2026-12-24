// @vitest-environment happy-dom
// An app's own thread asks the shell to review a request over the pane, or to answer a question it asked. The host lets
// only the shell decide requests; the shell decides only questions, and only the asking app's own: never permissions,
// actions, installs or credentials. The review dialog answers a question with its choices or text (never "Allow").
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest, InstalledApp } from "@mini/types";
import { api } from "../api/client";
import * as client from "../api/client";
import { appMenu } from "../state/appMenu";
import { layout, pendingRequests, reviewRequestId, route, winW } from "../state/store";
import { AppFrame } from "./AppFrame";
import { frameById, registerFrame } from "./bridge";
import "./commands";
import { RequestReview, Toasts } from "./Overlays";
import { must } from "../testSupport";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

const HOST = "http://127.0.0.1:7410";
const AGENT = "dev.mini.agent";
const fakeWin = () => ({ postMessage: vi.fn() }) as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
const say = (source: Window, data: unknown) => { window.dispatchEvent(new MessageEvent("message", { data, source: source as unknown as MessageEventSource, origin: "null" })); };
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };

const question = (o: Partial<ApprovalRequest> = {}, detail: Record<string, unknown> = {}): ApprovalRequest => ({
  id: "req_q", kind: "question", actor: { kind: "agent", runId: "run_1", appId: AGENT }, summary: "Which day works?", risk: "low", status: "pending",
  limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 600_000, routedTo: "user",
  detail: { prompt: "Which day works?", choices: [{ id: "tue", label: "Tuesday" }, { id: "wed", label: "Wednesday" }], allowText: true, ...detail }, ...o,
});
const action = (o: Partial<ApprovalRequest> = {}): ApprovalRequest => ({ ...question(), id: "req_a", kind: "action", action: "notes.delete.v1", summary: "Delete a note", detail: { input: { id: "n1" } }, ...o });

const regs: { unregister(): void }[] = [];
let decide: ReturnType<typeof vi.fn>;
beforeEach(() => {
  decide = vi.fn(async () => ({}) as never);
  vi.spyOn(api, "decide").mockImplementation(decide as never);
  vi.spyOn(api, "requests").mockImplementation(async () => pendingRequests.value);
  reviewRequestId.value = null;
  route.value = "";
});
afterEach(() => {
  regs.splice(0).forEach((r) => r.unregister());
  pendingRequests.value = [];
  reviewRequestId.value = null;
  vi.restoreAllMocks();
});
const frame = (appId = AGENT) => {
  const win = fakeWin();
  regs.push(registerFrame({ itemId: `item-${appId}`, appId, win, hostOrigin: HOST, handler: vi.fn() }));
  return win;
};
const replies = (win: { postMessage: ReturnType<typeof vi.fn> }) => win.postMessage.mock.calls.map((c) => c[0]).filter((m) => m?.type === "question.answer.result");

describe("question.answer from an app's thread", () => {
  it("answers the app's own question with a choice, a typed answer or a cancel, and says how it went", async () => {
    pendingRequests.value = [question()];
    const win = frame();
    say(win, { mini: 1, type: "question.answer", id: "q1", requestId: "req_q", decision: "answer", choiceId: "tue" });
    await flush();
    expect(decide).toHaveBeenCalledWith("req_q", "answer", undefined, undefined, { choiceId: "tue" });
    expect(replies(win)).toEqual([{ mini: 1, type: "question.answer.result", re: "q1", ok: true }]);
    say(win, { mini: 1, type: "question.answer", id: "q2", requestId: "req_q", decision: "answer", text: "Thursday after 3" });
    await flush();
    expect(decide).toHaveBeenLastCalledWith("req_q", "answer", undefined, undefined, { text: "Thursday after 3" });
    say(win, { mini: 1, type: "question.answer", id: "q3", requestId: "req_q", decision: "deny" });
    await flush();
    expect(decide).toHaveBeenLastCalledWith("req_q", "deny", undefined, undefined, undefined);
    expect(decide.mock.calls.every((c) => c[1] === "answer" || c[1] === "deny")).toBe(true);
  });

  it("never decides anything that is not a question, nor another app's question", async () => {
    pendingRequests.value = [action(), question({ id: "req_notes", actor: { kind: "agent", runId: "r", appId: "dev.mini.notes" } })];
    const win = frame();
    say(win, { mini: 1, type: "question.answer", id: "a1", requestId: "req_a", decision: "answer", choiceId: "tue" });
    say(win, { mini: 1, type: "question.answer", id: "a2", requestId: "req_a", decision: "deny" });
    say(win, { mini: 1, type: "question.answer", id: "a3", requestId: "req_notes", decision: "answer", choiceId: "tue" });
    // A permission decision is not even a valid message.
    say(win, { mini: 1, type: "question.answer", id: "a4", requestId: "req_a", decision: "allow_always" });
    await flush();
    expect(decide).not.toHaveBeenCalled();
    const r = replies(win);
    expect(r.map((x) => [x.re, x.ok])).toEqual([["a1", false], ["a2", false], ["a3", false]]);
    expect(r[0].error).toContain("Only a question");
    expect(r[2].error).toContain("another app");
  });

  it("checks the answer against the question, and a request it does not know yet is looked up once", async () => {
    pendingRequests.value = [];
    const later = question({ id: "req_late" }, { allowText: false });
    vi.spyOn(api, "requests").mockImplementation(async () => [later]);
    const win = frame();
    say(win, { mini: 1, type: "question.answer", id: "t1", requestId: "req_late", decision: "answer", text: "typed" });
    await flush();
    expect(decide).not.toHaveBeenCalled();
    expect(replies(win)[0]).toMatchObject({ re: "t1", ok: false, error: expect.stringContaining("typed answer") });
    say(win, { mini: 1, type: "question.answer", id: "t2", requestId: "req_late", decision: "answer", choiceId: "wed" });
    await flush();
    expect(decide).toHaveBeenCalledWith("req_late", "answer", undefined, undefined, { choiceId: "wed" });
  });

  it("passes the host's refusal back to the app", async () => {
    pendingRequests.value = [question()];
    decide.mockRejectedValueOnce(Object.assign(new Error("This request is already allowed."), { code: "conflict" }));
    const win = frame();
    say(win, { mini: 1, type: "question.answer", id: "e1", requestId: "req_q", decision: "answer", choiceId: "tue" });
    await flush();
    expect(replies(win)[0]).toMatchObject({ re: "e1", ok: false, error: expect.stringMatching(/already/i) });
  });

  it("passes a refused decision back in the card's plain words, not the host's error text", async () => {
    pendingRequests.value = [question()];
    decide.mockRejectedValueOnce(Object.assign(new Error("invalid_input: stained"), { code: "invalid_input", detail: { reason: "stained" } }));
    const win = frame();
    say(win, { mini: 1, type: "question.answer", id: "e2", requestId: "req_q", decision: "answer", choiceId: "tue" });
    await flush();
    expect(replies(win)[0]).toEqual({ mini: 1, type: "question.answer.result", re: "e2", ok: false, error: "This has text from other sites, so it can only be allowed once." });
  });
});

describe("request.review from an app's thread", () => {
  it("opens the review dialog over the pane for the app's own request, and the Requests page otherwise", async () => {
    pendingRequests.value = [action(), action({ id: "req_x", actor: { kind: "app", appId: "dev.mini.notes" } })];
    const win = frame();
    say(win, { mini: 1, type: "request.review", requestId: "req_a" });
    await flush();
    expect(reviewRequestId.value).toBe("req_a");
    expect(decide).not.toHaveBeenCalled(); // reviewing decides nothing
    reviewRequestId.value = null;
    say(win, { mini: 1, type: "request.review", requestId: "req_x" });
    await flush();
    expect(reviewRequestId.value).toBeNull();
    expect(route.value).toBe("requests/req_x");
    say(win, { mini: 1, type: "request.review", requestId: "req_gone" });
    await flush();
    expect(route.value).toBe("requests/req_gone");
  });
});

describe("RequestReview for a question", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); });
  const buttons = () => [...document.querySelectorAll<HTMLButtonElement>("button")];
  const button = (t: string) => buttons().find((b) => b.textContent?.trim() === t);

  it("answers with a choice or text, or cancels; it offers no Allow buttons", async () => {
    pendingRequests.value = [question()];
    reviewRequestId.value = "req_q";
    act(() => { render(h(RequestReview, { id: "req_q" }), root); });
    expect(document.body.textContent).toContain("Which day works?");
    expect(button("Allow once")).toBeUndefined();
    expect(button("Always allow")).toBeUndefined();
    const radios = [...document.querySelectorAll<HTMLButtonElement>('[role="radiogroup"] [role="radio"]')];
    expect(radios.map((r) => r.textContent)).toEqual(["Tuesday", "Wednesday"]);
    act(() => { button("Send answer")!.click(); });
    expect(document.body.textContent).toContain("Pick a choice or write an answer.");
    act(() => { radios[1]!.click(); });
    await act(async () => { button("Send answer")!.click(); await flush(); });
    expect(decide).toHaveBeenCalledWith("req_q", "answer", undefined, undefined, { choiceId: "wed" });
    expect(reviewRequestId.value).toBeNull();
  });

  it("the choices are one Tab stop, and the arrow keys, Home and End move and choose", async () => {
    pendingRequests.value = [question()];
    act(() => { render(h(RequestReview, { id: "req_q" }), root); });
    const group = must(document.querySelector<HTMLElement>('[role="radiogroup"][aria-label="Choices"]'), "choices group");
    const radios = [...group.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    // None chosen yet: the first takes Tab.
    expect(radios.map((r) => r.tabIndex)).toEqual([0, -1]);
    must(radios[0], "first radio").focus();
    const key = (k: string) => act(() => { must(document.activeElement, "active element").dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });
    key("ArrowDown");
    expect(radios.map((r) => r.getAttribute("aria-checked"))).toEqual(["false", "true"]);
    expect(radios.map((r) => r.tabIndex)).toEqual([-1, 0]);
    expect(document.activeElement).toBe(radios[1]);
    key("ArrowDown"); // wraps, as a radio group does
    expect(document.activeElement).toBe(radios[0]);
    expect(must(radios[0], "first radio").getAttribute("aria-checked")).toBe("true");
    key("End");
    expect(document.activeElement).toBe(radios[1]);
    await act(async () => { must(button("Send answer"), "Send answer").click(); await flush(); });
    expect(decide).toHaveBeenCalledWith("req_q", "answer", undefined, undefined, { choiceId: "wed" });
  });

  it("a typed answer, and Cancel the question", async () => {
    pendingRequests.value = [question()];
    act(() => { render(h(RequestReview, { id: "req_q" }), root); });
    const input = document.querySelector<HTMLInputElement>("input.inp")!;
    act(() => { input.value = "Friday"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { button("Send answer")!.click(); await flush(); });
    expect(decide).toHaveBeenLastCalledWith("req_q", "answer", undefined, undefined, { text: "Friday" });
    act(() => { render(null, root); });
    act(() => { render(h(RequestReview, { id: "req_q" }), root); });
    await act(async () => { button("Cancel the question")!.click(); await flush(); });
    expect(decide).toHaveBeenLastCalledWith("req_q", "deny", undefined, undefined, undefined);
  });

  it("a hand-off question is answered with Done", async () => {
    pendingRequests.value = [question({}, { choices: [], allowText: false, waitFor: { kind: "sign-in" } })];
    act(() => { render(h(RequestReview, { id: "req_q" }), root); });
    expect(document.body.textContent).toContain("Sign in in the tab");
    await act(async () => { button("Done")!.click(); await flush(); });
    expect(decide).toHaveBeenCalledWith("req_q", "answer", undefined, undefined, { done: true });
  });

  it("a question routed to the organisation's admins says so and cannot be answered or cancelled here", async () => {
    pendingRequests.value = [question({ routedTo: "org:acme" })];
    act(() => { render(h(RequestReview, { id: "req_q" }), root); });
    expect(document.body.textContent).toContain("Routed to your organisation");
    expect(document.body.textContent).toContain("send this question to its admins");
    expect(button("Send answer")!.disabled).toBe(true);
    expect(button("Cancel the question")!.disabled).toBe(true);
    const radios = [...document.querySelectorAll<HTMLButtonElement>('[role="radiogroup"] [role="radio"]')];
    expect(radios.every((r) => r.disabled)).toBe(true);
    const input = document.querySelector<HTMLInputElement>("input.inp")!;
    expect(input.disabled).toBe(true);
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); button("Send answer")!.click(); await flush(); });
    expect(decide).not.toHaveBeenCalled();
    // The person's own question is answered as before.
    act(() => { render(null, root); });
    pendingRequests.value = [question()];
    act(() => { render(h(RequestReview, { id: "req_q" }), root); });
    expect(button("Send answer")!.disabled).toBe(false);
    expect(document.body.textContent).not.toContain("Routed to your organisation");
  });

  it("other requests keep their Allow buttons, and a question's toast says Answer, not Approve", () => {
    pendingRequests.value = [action()];
    act(() => { render(h(RequestReview, { id: "req_a" }), root); });
    expect(button("Allow once")).toBeTruthy();
    act(() => { render(null, root); });
    layout.value = { ...layout.value, items: [] };
    pendingRequests.value = [question()];
    act(() => { render(h(Toasts, {}), root); });
    expect(button("Answer")).toBeTruthy();
    expect(button("Allow once")).toBeUndefined();
  });
});

describe("contextMenu from a hidden frame", () => {
  const item = { id: "m1", appId: "dev.test.menu", viewId: "main", slot: "pane" as const };
  const app = { id: item.appId, version: "1.0.0", enabled: true, manifest: { name: "Menu", entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], capabilities: [], actions: [] } } as unknown as InstalledApp;
  let root: HTMLElement;
  beforeEach(() => {
    root = document.createElement("div"); document.body.append(root);
    vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue({ postMessage: vi.fn() } as unknown as Window);
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.spyOn(client, "hostUrl").mockReturnValue("http://localhost");
    vi.spyOn(api, "appToken").mockResolvedValue({ token: "token_0123456789" } as never);
    vi.spyOn(api, "settings").mockResolvedValue({});
    vi.spyOn(api, "started").mockResolvedValue({} as never);
    layout.value = { mode: 1, items: [item] }; winW.value = 1600;
  });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.unstubAllGlobals(); });

  it("answers at once with nothing chosen, and shows no menu", async () => {
    await act(async () => { render(h(AppFrame, { item, app, hidden: true }), root); });
    const frame = frameById(item.id);
    expect(frame).toBeDefined();
    if (!frame) return;
    const win = frame.win as unknown as { postMessage: ReturnType<typeof vi.fn> };
    win.postMessage.mockClear();
    await frame.handler({ type: "contextMenu", id: "c1", items: [{ id: "open", label: "Open" }] });
    expect(appMenu.value).toBeNull();
    expect(win.postMessage.mock.calls.map((c) => c[0]).filter((m) => m?.type === "commandResult"))
      .toEqual([{ mini: 1, type: "commandResult", re: "c1", output: { selected: null } }]);
  });
});
