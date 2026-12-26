// @vitest-environment happy-dom
// Round two hundred and fifty-seven: a question's answer form, on the Requests page and in the shell's review dialog, shows the
// asker's prompt and each choice's label with a card or routing number masked ("My card •••• 1111"), as the agent's own question
// card does since round two hundred and fifty-four; the decided view's "Your answer" masks the label and keeps the person's typed
// words as written. The request is unchanged and a pick still answers by the choice's id.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";
import { api } from "../../api/client";
import { RequestReview } from "../../frame/Overlays";
import { pendingRequests, reviewRequestId } from "../../state/store";
import { CLICK_GUARD_MS } from "../../state/trustModel";
import { RequestsPage } from "../requests";
import { answerText, buildAnswer, questionOf, questionShown } from "../requests/logic";

const FULL = ["4242 4242", "4242424242424242", "4111 1111", "021000021", "1111 1111"];
const everything = (el: ParentNode) => [el.textContent ?? "", ...[...el.querySelectorAll("[title],[aria-label]")].flatMap((e) => [e.getAttribute("title") ?? "", e.getAttribute("aria-label") ?? ""])].join("\n");
const noDigits = (text: string, what: string) => { for (const full of FULL) expect(text, `${what}: ${full}`).not.toContain(full); };

const PROMPT = "Pay the ferry with the company card 4242 4242 4242 4242 or yours?";
const question = (o: Partial<ApprovalRequest> = {}, detail: Record<string, unknown> = {}): ApprovalRequest => ({
  id: "req_q", kind: "question", actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" }, summary: PROMPT, risk: "low", status: "pending",
  limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 600_000, routedTo: "user",
  detail: {
    prompt: PROMPT, allowText: true,
    choices: [{ id: "company", label: "Company card 4242-4242-4242-4242" }, { id: "mine", label: "My card 4111 1111 1111 1111" }, { id: "bank", label: "Bank, routing 021000021" }, { id: "later", label: "Ask me on 2026-12-14" }],
    ...detail,
  },
  ...o,
} as ApprovalRequest);

let root: HTMLElement;
let decide: ReturnType<typeof vi.fn>;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  decide = vi.fn(async () => ({}) as never);
  vi.spyOn(api, "decide").mockImplementation(decide as never);
});
afterEach(() => {
  act(() => { render(null, root); }); root.remove();
  for (const d of document.querySelectorAll("[role=dialog]")) d.remove();
  pendingRequests.value = []; reviewRequestId.value = null;
  vi.restoreAllMocks();
});
const flush = async (n = 4) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const radios = (el: ParentNode) => [...el.querySelectorAll<HTMLButtonElement>('[role="radiogroup"] [role="radio"]')];
const button = (el: ParentNode, t: string) => [...el.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t);

describe("questionShown", () => {
  it("masks the prompt and each label, keeps ids, allowText and waitFor, and leaves the question as written", () => {
    const q = questionOf(question({}, { waitFor: { kind: "sign-in", tabId: "t1" } }));
    if (!q) throw new Error("no question");
    const before = structuredClone(q);
    const s = questionShown(q);
    expect(s.prompt).toBe("Pay the ferry with the company card •••• 4242 or yours?");
    expect(s.choices).toEqual([
      { id: "company", label: "Company card •••• 4242" },
      { id: "mine", label: "My card •••• 1111" },
      { id: "bank", label: "Bank, routing •••••• 021" },
      { id: "later", label: "Ask me on 2026-12-14" },
    ]);
    expect(s.allowText).toBe(true);
    expect(s.waitFor).toEqual(q.waitFor);
    expect(q).toEqual(before);
    // What is sent is built from the question as written, by id.
    expect(buildAnswer(q, { choiceId: "mine" })).toEqual({ answer: { choiceId: "mine" } });
    expect(buildAnswer(s, { choiceId: "mine" })).toEqual(buildAnswer(q, { choiceId: "mine" }));
  });

  it("leaves a question with no card or routing number as written", () => {
    const q = questionOf(question({ summary: "Which day works?" }, { prompt: "Which day works? Order 021000021, version 1.2.3", choices: [{ id: "tue", label: "Tuesday" }] }));
    if (!q) throw new Error("no question");
    expect(questionShown(q)).toEqual(q);
  });
});

describe("answerText", () => {
  it("masks the picked label and keeps the person's typed words as written", () => {
    const done = (answer: Record<string, unknown>) => question({ status: "allowed" }, { answer });
    expect(answerText(done({ choiceId: "mine" }))).toBe("My card •••• 1111");
    expect(answerText(done({ choiceId: "bank", text: "use 4111 1111 1111 1111" }))).toBe("Bank, routing •••••• 021: use 4111 1111 1111 1111");
    expect(answerText(done({ text: "Mine, 4111 1111 1111 1111" }))).toBe("Mine, 4111 1111 1111 1111");
    expect(answerText(done({ choiceId: "later" }))).toBe("Ask me on 2026-12-14");
    expect(answerText(done({ choiceId: "4242424242424242" }))).toBe("•••• 4242");
  });
});

describe("the Requests page's answer form", () => {
  it("shows the prompt and choices masked, and a pick answers by the choice's id", async () => {
    const r = question();
    const before = structuredClone(r);
    vi.spyOn(api, "requests").mockImplementation(async () => [r]);
    act(() => { render(h(RequestsPage, { navigate() {}, openApp() {}, toast() {} }), root); });
    await flush();
    const form = root.querySelector('[aria-label="Answer the question"]');
    if (!form) throw new Error("no form");
    expect(form.textContent).toContain("Pay the ferry with the company card •••• 4242 or yours?");
    expect(radios(form).map((b) => b.textContent)).toEqual(["Company card •••• 4242", "My card •••• 1111", "Bank, routing •••••• 021", "Ask me on 2026-12-14"]);
    noDigits(everything(root), "Requests page");
    act(() => { radios(form)[1]?.click(); });
    // The answer waits out the click-through guard, as a button that allows does.
    await act(async () => { await new Promise((res) => setTimeout(res, CLICK_GUARD_MS + 30)); });
    await act(async () => { button(form, "Send answer")?.click(); await flush(); });
    expect(decide).toHaveBeenCalledWith("req_q", "answer", undefined, undefined, { choiceId: "mine" });
    expect(r).toEqual(before);
  });

  it("a decided question's answer masks the label and keeps the typed words", async () => {
    const r = question({ status: "allowed", decision: "answer", decidedAt: Date.now() } as Partial<ApprovalRequest>, { answer: { choiceId: "mine", text: "the blue one" } });
    vi.spyOn(api, "requests").mockImplementation(async () => [r]);
    act(() => { render(h(RequestsPage, { navigate() {}, openApp() {}, toast() {} }), root); });
    await flush();
    const decided = [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Decided");
    await act(async () => { decided?.click(); });
    await flush();
    expect(root.textContent).toContain("My card •••• 1111: the blue one");
    noDigits(everything(root), "decided question");
  });
});

describe("the shell's review dialog for a question", () => {
  it("shows the prompt and choices masked, and a pick answers by the choice's id", async () => {
    const r = question();
    const before = structuredClone(r);
    vi.spyOn(api, "requests").mockImplementation(async () => pendingRequests.value);
    pendingRequests.value = [r];
    reviewRequestId.value = "req_q";
    act(() => { render(h(RequestReview, { id: "req_q" }), root); });
    expect(document.body.textContent).toContain("Pay the ferry with the company card •••• 4242 or yours?");
    expect(radios(document).map((b) => b.textContent)).toEqual(["Company card •••• 4242", "My card •••• 1111", "Bank, routing •••••• 021", "Ask me on 2026-12-14"]);
    noDigits(everything(document.body), "review dialog");
    act(() => { radios(document)[2]?.click(); });
    await act(async () => { button(document, "Send answer")?.click(); await flush(); });
    expect(decide).toHaveBeenCalledWith("req_q", "answer", undefined, undefined, { choiceId: "bank" });
    expect(r).toEqual(before);
  });
});
