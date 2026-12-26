// @vitest-environment happy-dom
// Pre-mended, STA-07: an action a rule blocked names the rule and opens it in the Trust ledger; a request declined or left to
// expire offers Ask again (the caller's own retry). On the error card, in Activity's event sheet and in the error toast.
// With the switch off, nothing changes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import type { ActivityEvent, Rule } from "@mini/types";
import { HostError, api, explain } from "../../api/client";
import { humanError } from "../common/errors";
import { setKindFixRunner, type KindFix } from "../common/kindFailures";
import { ErrorState } from "../common/ui";
import { ActivityPage } from "../activity";
import type { PageProps } from "../common/shell";
import { labKind, labPremended, resetLabsForTest } from "../../state/labs";
import { failToast, route, toasts } from "../../state/store";

/** The value, or a clear failure when the test setup did not produce it. */
function must<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`Expected ${what}`);
  return v;
}

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); toasts.value = []; });
afterEach(() => { act(() => { render(null, root); }); root.remove(); resetLabsForTest(); setKindFixRunner(null); vi.restoreAllMocks(); toasts.value = []; });

const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async (vnode: ComponentChild) => { act(() => { render(vnode, root); }); await flush(); await flush(); };
const html = async (vnode: ComponentChild) => { await mount(vnode); const out = root.innerHTML.replace(/fail-t\d+/g, "fail-t"); act(() => { render(null, root); }); return out; };
const fact = (n: number) => root.querySelector(`.mini-fail-fact[data-step="${n}"] dd`)?.textContent;
const buttons = () => [...root.querySelectorAll<HTMLButtonElement>(".mini-fail-acts button")].map((b) => b.textContent?.trim()).filter((t) => t !== "Details");
const button = (label: string) => { const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === label); if (!b) throw new Error(`missing button ${label}`); return b; };
const last = () => toasts.value[toasts.value.length - 1];

const thisYear = new Date().getFullYear();
const OCT3 = new Date(thisYear, 9, 3, 12).getTime();
const rule = (p: Partial<Rule> = {}): Rule => ({ id: "r1", actorKind: "agent", actionPattern: "notes.delete.v1", where: "*", decision: "deny", source: "local", createdAt: OCT3, ...p });
const blocked = new HostError(403, { code: "denied_by_rule", message: "A rule blocks notes.delete.v1.", detail: { rule: "r1" } } as never);
const expired = new HostError(408, { code: "request_expired", message: "The request expired before anyone answered." } as never);

describe("the error card", () => {
  it("with Pre-mended off, a refusal draws exactly what it did before and the rules are not read", async () => {
    const rules = vi.spyOn(api, "rules").mockResolvedValue([rule()]);
    const props = { error: humanError(blocked), onRetry: () => {}, title: "Mini cannot delete that" };
    const before = await html(h(ErrorState, props));
    expect(await html(h(ErrorState, { ...props, cause: blocked }))).toBe(before);
    expect(before).not.toContain("data-denial");
    expect(rules).not.toHaveBeenCalled();
  });

  it("names your rule and the day you set it, says nothing was done, and opens that line in the ledger", async () => {
    labPremended.value = true;
    vi.spyOn(api, "rules").mockResolvedValue([rule({ id: "other" }), rule()]);
    const ran: KindFix[] = [];
    setKindFixRunner((f) => { ran.push(f); });
    const retry = vi.fn();
    await mount(h(ErrorState, { error: humanError(blocked), cause: blocked, onRetry: retry, title: "Delete “Q3 plan” wasn’t allowed" }));
    const card = must(root.querySelector(".mini-error-card"), "the error card");
    expect(card.getAttribute("data-tone")).toBe("blocked");
    expect(card.getAttribute("data-denial")).toBe("rule");
    expect(card.getAttribute("data-rule")).toBe("found");
    expect(fact(1)).toBe("The rule “Never let the agent delete (notes.delete)” (you set it on Oct 3) stopped it.");
    expect(fact(2)).toBe("Nothing was done, so nothing changed.");
    expect(fact(3)).toBe("Change the rule if you meant to allow it.");
    expect(buttons()).toEqual(["Open the rule"]);
    act(() => { button("Open the rule").click(); });
    expect(ran).toEqual([{ id: "settings", label: "", section: "agent", row: "trust", line: "rule:r1" }]);
    expect(retry).not.toHaveBeenCalled();
  });

  it("wins over Kind failures' generic words when both are on", async () => {
    labPremended.value = true; labKind.value = true;
    vi.spyOn(api, "rules").mockResolvedValue([rule()]);
    await mount(h(ErrorState, { error: humanError(blocked), cause: blocked }));
    expect(root.querySelector("[data-denial]")).not.toBeNull();
    expect(root.querySelector("[data-kind]")).toBeNull();
  });

  it("a rule that is gone since says so and offers the caller's Try again", async () => {
    labPremended.value = true;
    vi.spyOn(api, "rules").mockResolvedValue([]);
    const retry = vi.fn();
    await mount(h(ErrorState, { error: humanError(blocked), cause: blocked, onRetry: retry }));
    expect(must(root.querySelector(".mini-error-card"), "the error card").getAttribute("data-rule")).toBe("gone");
    expect(fact(1)).toBe("A rule stopped it, and that rule is no longer in Settings › Agent › Access.");
    expect(buttons()).toEqual(["Try again"]);
    act(() => { button("Try again").click(); });
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("when the rules cannot be read it says only what the refusal says", async () => {
    labPremended.value = true;
    vi.spyOn(api, "rules").mockRejectedValue(new TypeError("Failed to fetch"));
    setKindFixRunner(() => {});
    await mount(h(ErrorState, { error: humanError(blocked), cause: blocked }));
    expect(fact(1)).toBe("A rule you set stopped it.");
    expect(buttons()).toEqual(["Open the rule"]);
  });

  it("an expired request offers Ask again, which is the caller's retry; without a retry there is no button", async () => {
    labPremended.value = true;
    const rules = vi.spyOn(api, "rules").mockResolvedValue([]);
    const retry = vi.fn();
    await mount(h(ErrorState, { error: humanError(expired), cause: expired, onRetry: retry }));
    expect(fact(1)).toBe("Nobody answered the request in time, so it expired.");
    expect(buttons()).toEqual(["Ask again"]);
    act(() => { button("Ask again").click(); });
    expect(retry).toHaveBeenCalledTimes(1);
    expect(rules).not.toHaveBeenCalled();
    await mount(h(ErrorState, { error: humanError(expired), cause: expired }));
    expect(buttons()).toEqual([]);
  });

  it("an organisation's policy key keeps its own words (STA-08, more in errorState.policy.ui.test.ts)", async () => {
    labPremended.value = true;
    vi.spyOn(api, "policy").mockResolvedValue({ org: null, account: null, role: null, fetchedAt: null, stale: false, policy: {}, enforcement: {}, warnings: [] });
    const rules = vi.spyOn(api, "rules").mockResolvedValue([]);
    const e = new HostError(403, { code: "denied_by_rule", message: "Your organisation doesn't allow openai models here.", detail: { policy: "models.allowedProviders" } } as never);
    await mount(h(ErrorState, { error: humanError(e), cause: e }));
    expect(root.querySelector("[data-denial]")?.getAttribute("data-denial")).toBe("policy");
    expect(fact(1)).toMatch(/^Your organisation doesn't allow openai models here\. /);
    expect(rules).not.toHaveBeenCalled();
  });
});

describe("Activity's event sheet", () => {
  const ev = (p: Partial<ActivityEvent> = {}): ActivityEvent => ({
    id: "e1", at: Date.now(), actor: { kind: "agent", runId: "run_abcdef123456" } as never, appId: "dev.mini.notes", kind: "action.denied", action: "notes.delete.v1",
    summary: "Blocked: Delete note", result: "denied",
    detail: { invocation: "i1", error: { code: "denied_by_rule", message: "A rule blocks notes.delete.v1.", detail: { rule: "r1" } } }, ...p,
  });
  const page = async (events: ActivityEvent[], navigate = vi.fn()) => {
    vi.spyOn(api, "activity").mockResolvedValue(events as never);
    vi.spyOn(api, "activityStats").mockResolvedValue({ days: [], totals: {} } as never);
    const props = { navigate, openApp: () => {}, toast: () => {}, params: { id: "e1" } } as unknown as PageProps;
    await mount(h(ActivityPage, props));
    for (let i = 0; i < 5; i++) await flush();
    return navigate;
  };

  it("a refused action says which rule stopped it and opens that rule in the ledger", async () => {
    labPremended.value = true;
    vi.spyOn(api, "rules").mockResolvedValue([rule()]);
    const nav = await page([ev()]);
    const card = document.querySelector<HTMLElement>("[data-denial='rule']");
    expect(card?.textContent).toContain("The rule “Never let the agent delete (notes.delete)” (you set it on Oct 3) stopped it.");
    const open = [...document.querySelectorAll<HTMLButtonElement>("[data-denial] button")].find((b) => b.textContent?.trim() === "Open the rule");
    if (!open) throw new Error("Expected the Open the rule button");
    act(() => { open.click(); });
    expect(nav).toHaveBeenCalledWith("settings", { section: "agent", row: "trust", line: "rule:r1" });
  });

  it("shows nothing new for an allowed event, or with the switch off", async () => {
    labPremended.value = true;
    vi.spyOn(api, "rules").mockResolvedValue([rule()]);
    await page([ev({ result: "ok", kind: "action.invoked", detail: {} })]);
    expect(document.body.textContent).toContain("Detail");
    expect(document.querySelector("[data-denial]")).toBeNull();
    act(() => { render(null, root); });
    labPremended.value = false;
    await page([ev()]);
    expect(document.body.textContent).toContain("Detail");
    expect(document.querySelector("[data-denial]")).toBeNull();
  });
});

describe("the error toast", () => {
  it("with Pre-mended off it says what it said before", () => {
    failToast(blocked);
    expect(last()).toMatchObject({ text: explain(blocked), icon: "warn" });
    expect(last().action).toBeUndefined();
  });

  it("a rule: plain words and Open the rule, which opens Agent and access at that line", () => {
    labPremended.value = true;
    failToast(blocked, { lead: "Could not delete the note: " });
    expect(last().text).toBe("Could not delete the note. A rule you set stopped it. Nothing was done, so nothing changed. Change the rule if you meant to allow it.");
    expect(last().action).toBe("Open the rule");
    act(() => { last().onAction?.(); });
    expect(route.value).toBe("settings/agent");
  });

  it("an expired request: Ask again runs the caller's retry, and no button without one", () => {
    labPremended.value = true;
    const retry = vi.fn();
    failToast(expired, { retry });
    expect(last().action).toBe("Ask again");
    last().onAction?.();
    expect(retry).toHaveBeenCalledTimes(1);
    failToast(expired);
    expect(last().action).toBeUndefined();
    expect(last().text).toBe("Nobody answered the request in time, so it expired. Nothing was done, so nothing changed. Ask for it again when you are ready.");
  });
});
