// @vitest-environment happy-dom
// Round two hundred and eighty-four: the words a refusal is said in (the card in Activity's sheet and on a page, and the error
// toast) can carry what the person did not type: an organisation's rule's place, the note someone left when they said no, an
// organisation's own sentence. Each card or routing number in ①, ③ and Details is masked; the refusal, the rule, the line the
// button opens and the caller's retry are as they were. Words with no number are as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Rule } from "@mini/types";
import { HostError, api } from "../../api/client";
import { DenialCard } from "../common/DenialCard";
import { denialWords, readDenial, type Denial } from "../common/denial";
import { labPremended, resetLabsForTest } from "../../state/labs";
import { failToast, toasts } from "../../state/store";

const NOW = Date.UTC(2026, 11, 9, 12);
const OCT3 = Date.UTC(2026, 9, 3, 12);
const DIGITS = /4242 4242|4242424242424242|021000021/;
const rule = (p: Partial<Rule> = {}): Rule => ({ id: "r1", actorKind: "agent", actionPattern: "payments.send.v1", where: "*", decision: "deny", source: "local", createdAt: OCT3, ...p });
const host = (code: string, message: string, detail?: unknown) => new HostError(403, { code, message, ...(detail !== undefined ? { detail } : {}) } as never);

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); toasts.value = []; });
afterEach(() => { act(() => { render(null, root); }); root.remove(); resetLabsForTest(); vi.restoreAllMocks(); toasts.value = []; });

/** Wait for something drawn asynchronously, bounded, rather than for a fixed time. */
const until = async (check: () => void) => {
  const end = Date.now() + 3000;
  for (;;) {
    // Let the view draw between looks (act flushes its renders), then look again until the bound.
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    try { check(); return; } catch (e) { if (Date.now() > end) throw e; }
  }
};
const fact = (n: number) => root.querySelector(`.mini-fail-fact[data-step="${n}"] dd`)?.textContent ?? "";

describe("denialWords", () => {
  it("masks a card number in the note someone left when they said no", () => {
    const d = readDenial(host("request_denied", "The person denied it: not card 4242 4242 4242 4242, use the other one"));
    expect(d).toEqual({ kind: "declined", note: "not card 4242 4242 4242 4242, use the other one" });
    const w = denialWords(d as Denial, { canRetry: true });
    expect(w.happened).toBe("The request was declined, with the note “not card •••• 4242, use the other one”.");
    expect(w.again).toEqual({ label: "Ask again" });
  });

  it("masks a labelled routing number in an organisation's own sentence", () => {
    const d: Denial = { kind: "policy", policy: "agent.highRisk", said: "Your organisation does not allow payments to routing 021000021" };
    const w = denialWords(d, { orgId: "o1", orgNameOf: () => "Acme" });
    expect(w.happened).toBe("Your organisation does not allow payments to routing •••••• 021. This is Acme’s policy for Agent, high-risk actions.");
    expect(w.details).toBe("Policy: agent.highRisk");
    expect(d.said).toBe("Your organisation does not allow payments to routing 021000021");
  });

  it("masks a card number in the place of an organisation's rule, and opens the rule by its id", () => {
    const r = rule({ source: "org:o1", where: "card 4242 4242 4242 4242" });
    const w = denialWords({ kind: "rule", ruleId: "r1", org: true, action: "payments.send.v1" }, { rule: r, now: NOW, orgNameOf: () => "Acme" });
    expect(w.happened).toContain("in card •••• 4242");
    expect(w.happened).not.toMatch(DIGITS);
    expect(w.open).toEqual({ label: "See the rule", line: "rule:r1" });
    expect(r.where).toBe("card 4242 4242 4242 4242");
  });

  it("leaves words with no card or routing number as they were, keys and all", () => {
    expect(denialWords({ kind: "expired" }, { canRetry: false })).toStrictEqual({
      kind: "expired", safe: "Nothing was done, so nothing changed.",
      happened: "Nobody answered the request in time, so it expired.", todo: "Ask for it again when you are ready.",
    });
    expect(denialWords({ kind: "declined", note: "order 2026-12-10, not now" }).happened).toBe("The request was declined, with the note “order 2026-12-10, not now”.");
  });
});

describe("the card and the toast", () => {
  beforeEach(() => { labPremended.value = true; });

  it("the card draws the rule's place masked once the rules are read, and its button opens the rule by its id", async () => {
    vi.spyOn(api, "rules").mockResolvedValue([rule({ where: "routing 021000021" })]);
    const opened: (string | undefined)[] = [];
    act(() => { render(h(DenialCard, { denial: { kind: "rule", ruleId: "r1", action: "payments.send.v1" }, title: "Why it was not allowed", now: NOW, onOpen: (line) => { opened.push(line); } }), root); });
    await until(() => expect(root.querySelector(".mini-error-card")?.getAttribute("data-rule")).toBe("found"));
    expect(fact(1)).toContain("in routing •••••• 021");
    expect(root.textContent ?? "").not.toMatch(DIGITS);
    const open = [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Open the rule");
    act(() => { open?.click(); });
    expect(opened).toEqual(["rule:r1"]);
  });

  it("the card draws a declined note masked, and Ask again runs the caller's retry", async () => {
    const retry = vi.fn();
    act(() => { render(h(DenialCard, { denial: { kind: "declined", note: "wrong card 4242.4242.4242.4242" }, title: "Not allowed", onRetry: retry }), root); });
    await until(() => expect(fact(1)).toBe("The request was declined, with the note “wrong card •••• 4242”."));
    expect(root.textContent ?? "").not.toMatch(/4242\.4242/);
    const again = [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Ask again");
    act(() => { again?.click(); });
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("the error toast says a declined note masked", () => {
    failToast(host("request_denied", "The person denied it: not card 4242 4242 4242 4242"), { retry: () => {} });
    const last = toasts.value[toasts.value.length - 1];
    expect(last?.text).toBe("The request was declined, with the note “not card •••• 4242”. Nothing was done, so nothing changed. Ask again if you meant to allow it.");
  });
});
