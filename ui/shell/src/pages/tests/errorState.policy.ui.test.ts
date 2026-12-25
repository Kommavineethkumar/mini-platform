// @vitest-environment happy-dom
// Pre-mended, STA-08 "Blocked by org policy": a refusal by an organisation's policy key keeps the organisation's own words,
// names whose policy and the area, says nothing was done and who to ask, and offers no button. A refusal by the agent's Read
// mode says who chose Read: you (it opens your own mode setting, only to show it), the task, or the organisation (no button).
// Your own Privacy and data choice opens that row. Nothing here changes a setting, a mode or a policy.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import type { ActivityEvent, ContextsTree, OrgPolicyInfo } from "@mini/types";
import { HostError, api, explain } from "../../api/client";
import { humanError } from "../common/errors";
import { setKindFixRunner, type KindFix } from "../common/kindFailures";
import { ErrorState } from "../common/ui";
import { ActivityPage } from "../activity";
import type { PageProps } from "../common/shell";
import { labPremended, resetLabsForTest } from "../../state/labs";
import { contexts, failToast, route, toasts } from "../../state/store";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); toasts.value = []; });
afterEach(() => { act(() => { render(null, root); }); root.remove(); resetLabsForTest(); setKindFixRunner(null); vi.restoreAllMocks(); toasts.value = []; contexts.value = null; });

const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async (vnode: ComponentChild) => { act(() => { render(vnode, root); }); for (let i = 0; i < 4; i++) await flush(); };
const fact = (n: number) => root.querySelector(`.mini-fail-fact[data-step="${n}"] dd`)?.textContent;
const buttons = () => [...root.querySelectorAll<HTMLButtonElement>(".mini-fail-acts button")].map((b) => b.textContent?.trim()).filter((t) => t !== "Details");
const button = (label: string) => { const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === label); if (!b) throw new Error(`missing button ${label}`); return b; };
const last = () => toasts.value[toasts.value.length - 1];

const ACME: ContextsTree = { local: [], accounts: [{ id: "a1", name: "Work", orgs: [{ id: "o1", name: "Acme", workspaces: [] }] }] as never, active: { account: "a1", org: "o1", workspace: "w1" } as never };
const policyInfo = (p: Partial<OrgPolicyInfo> = {}): OrgPolicyInfo => ({ org: "o1", account: "a1", role: "member", fetchedAt: 1, stale: false, policy: {}, enforcement: {}, warnings: [], ...p });
const SITES = "Your organisation's policy only lets the agent work on certain sites, and shop.example is not one of them.";
const sites = new HostError(403, { code: "denied_by_rule", message: SITES, detail: { policy: "agent.domains", site: "shop.example" } } as never);
const readOnly = new HostError(403, { code: "denied_by_rule", message: "Agents are in read-only mode, so notes.delete.v1 was not run." } as never);
const noCli = new HostError(403, { code: "denied_by_rule", message: "Mini does not hand your private content to the command line (Settings › Privacy and security › Privacy and data).", detail: { policy: "privacy.release.cli", via: "cli" } } as never);

describe("the error card", () => {
  it("with Pre-mended off, nothing changes and the policy is not read", async () => {
    const policy = vi.spyOn(api, "policy").mockResolvedValue(policyInfo());
    await mount(h(ErrorState, { error: humanError(sites), cause: sites, onRetry: () => {} }));
    expect(root.querySelector("[data-denial]")).toBeNull();
    expect(policy).not.toHaveBeenCalled();
  });

  it("an organisation's policy: its own words, whose policy and the area, who to ask, and no button even with a retry", async () => {
    labPremended.value = true;
    vi.spyOn(api, "contexts").mockResolvedValue(ACME);
    vi.spyOn(api, "policy").mockResolvedValue(policyInfo());
    const rules = vi.spyOn(api, "rules").mockResolvedValue([]);
    const retry = vi.fn();
    await mount(h(ErrorState, { error: humanError(sites), cause: sites, onRetry: retry, title: "The agent stopped" }));
    const card = root.querySelector(".mini-error-card");
    expect(card?.getAttribute("data-denial")).toBe("policy");
    expect(card?.getAttribute("data-policy")).toBe("agent.domains");
    expect(card?.getAttribute("data-tone")).toBe("blocked");
    expect(fact(1)).toBe(`${SITES} This is Acme’s policy for Agent, sites the agent may work on.`);
    expect(fact(2)).toBe("Nothing was done, so nothing changed.");
    expect(fact(3)).toBe("If you think it’s wrong, ask Acme.");
    expect(buttons()).toEqual([]);
    expect(retry).not.toHaveBeenCalled();
    expect(rules).not.toHaveBeenCalled();
  });

  it("a high-risk action the policy refuses: the action id goes to Details, not the sentence", async () => {
    labPremended.value = true;
    vi.spyOn(api, "contexts").mockResolvedValue(ACME);
    vi.spyOn(api, "policy").mockResolvedValue(policyInfo());
    const e = new HostError(403, { code: "denied_by_rule", message: "Your organisation's policy blocks mail.send.v1.", detail: { policy: "agent.highRisk", rule: "hr1" } } as never);
    const rules = vi.spyOn(api, "rules").mockResolvedValue([]);
    await mount(h(ErrorState, { error: humanError(e), cause: e }));
    expect(fact(1)).toBe("Acme’s policy for Agent, high-risk actions does not allow this.");
    act(() => { button("Details").click(); });
    expect(root.textContent).toContain("Policy: agent.highRisk · Blocked action: mail.send.v1");
    expect(rules).not.toHaveBeenCalled();
  });

  it("Read mode you chose: says so and opens your own mode setting, changing nothing", async () => {
    labPremended.value = true;
    vi.spyOn(api, "policy").mockResolvedValue(policyInfo({ org: null }));
    vi.spyOn(api, "coreSettings").mockResolvedValue({ "agent.mode": "read" });
    const save = vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
    const ran: KindFix[] = [];
    setKindFixRunner((f) => { ran.push(f); });
    await mount(h(ErrorState, { error: humanError(readOnly), cause: readOnly, onRetry: () => {} }));
    expect(root.querySelector("[data-denial]")?.getAttribute("data-denial")).toBe("mode");
    expect(fact(1)).toBe("The agent may only look, which you chose in Settings › Agent › Access, so the agent looked but did not do this.");
    expect(buttons()).toEqual(["See what it may do"]);
    act(() => { button("See what it may do").click(); });
    expect(ran).toEqual([{ id: "settings", label: "", section: "agent", row: "agent-mode" }]);
    expect(save).not.toHaveBeenCalled();
  });

  it("Read mode the organisation keeps the agent to: names it, no button", async () => {
    labPremended.value = true;
    vi.spyOn(api, "contexts").mockResolvedValue(ACME);
    vi.spyOn(api, "policy").mockResolvedValue(policyInfo({ policy: { agent: { allowAsk: false, allowFull: false } } }));
    vi.spyOn(api, "coreSettings").mockResolvedValue({ "agent.mode": "ask" });
    setKindFixRunner(() => {});
    await mount(h(ErrorState, { error: humanError(readOnly), cause: readOnly, onRetry: () => {} }));
    expect(fact(1)).toBe("Acme lets the agent only read here, so the agent looked but did not do this. This is Acme’s policy for Agent, modes.");
    expect(fact(3)).toBe("If you think it’s wrong, ask Acme.");
    expect(buttons()).toEqual([]);
  });

  it("a task that ran in Read while your mode is Ask: says so, no button", async () => {
    labPremended.value = true;
    vi.spyOn(api, "policy").mockResolvedValue(policyInfo({ org: null }));
    vi.spyOn(api, "coreSettings").mockResolvedValue({ "agent.mode": "ask" });
    setKindFixRunner(() => {});
    await mount(h(ErrorState, { error: humanError(readOnly), cause: readOnly }));
    expect(fact(1)).toBe("This task was set to only look, so the agent looked but did not do this.");
    expect(buttons()).toEqual([]);
  });

  it("your own Privacy and data choice opens that row", async () => {
    labPremended.value = true;
    const ran: KindFix[] = [];
    setKindFixRunner((f) => { ran.push(f); });
    await mount(h(ErrorState, { error: humanError(noCli), cause: noCli }));
    expect(fact(1)).toBe("You chose never to hand your private content to the command line, so Mini did not.");
    act(() => { button("Open the setting").click(); });
    expect(ran).toEqual([{ id: "settings", label: "", section: "privacy", row: "release-cli" }]);
  });
});

describe("Activity's event sheet", () => {
  it("a refusal by the policy where it happened reads that workspace's policy and names its organisation", async () => {
    labPremended.value = true;
    contexts.value = ACME;
    const here = vi.spyOn(api, "policy").mockResolvedValue(policyInfo({ org: null }));
    const there = vi.spyOn(api, "policyIn").mockResolvedValue(policyInfo({ policy: { agent: { allowAsk: false, allowFull: false } } }));
    vi.spyOn(api, "coreSettings").mockResolvedValue({ "agent.mode": "full" });
    const ev: ActivityEvent = {
      id: "e1", at: Date.now(), actor: { kind: "agent", runId: "run_abcdef123456" } as never, appId: "dev.mini.notes", kind: "action.denied", action: "notes.delete.v1",
      summary: "Blocked: Delete note", result: "denied", context: { account: "a1", org: "o1", workspace: "w1" } as never,
      detail: { error: { code: "denied_by_rule", message: "Agents are in read-only mode, so notes.delete.v1 was not run." } },
    };
    vi.spyOn(api, "activity").mockResolvedValue([ev] as never);
    vi.spyOn(api, "activityStats").mockResolvedValue({ days: [], totals: {} } as never);
    await mount(h(ActivityPage, { navigate: vi.fn(), openApp: () => {}, toast: () => {}, params: { id: "e1" } } as unknown as PageProps));
    for (let i = 0; i < 4; i++) await flush();
    const card = document.querySelector<HTMLElement>("[data-denial='mode']");
    expect(card?.textContent).toContain("Acme lets the agent only read here");
    expect(there).toHaveBeenCalledWith({ account: "a1", org: "o1", workspace: "w1" });
    expect(here).not.toHaveBeenCalled();
  });
});

describe("the error toast", () => {
  it("with Pre-mended off it says what it said before", () => {
    failToast(sites);
    expect(last()).toMatchObject({ text: explain(sites), icon: "warn" });
  });

  it("an organisation's policy: plain words and no button", () => {
    labPremended.value = true;
    failToast(sites, { retry: () => {} });
    expect(last().text).toBe(`${SITES} This is your organisation’s policy for Agent, sites the agent may work on. Nothing was done, so nothing changed. If you think it’s wrong, ask your organisation.`);
    expect(last().action).toBeUndefined();
  });

  it("your own Privacy and data choice: Open the setting goes to that row", () => {
    labPremended.value = true;
    failToast(noCli);
    expect(last().action).toBe("Open the setting");
    act(() => { last().onAction?.(); });
    expect(route.value).toBe("settings/privacy");
  });
});
