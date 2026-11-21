// @vitest-environment happy-dom
// Prompt 35, Phase 2: the composer's review panel, the Inspector's "what this run received" view, and the controller
// steps behind them (open, remove, launch, reopen a saved draft, review a blocked run again).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { contextItemId, type ConsumedContext, type ContextItem, type ContextReview, type ContextScope } from "../src/core/context-review";
import type { ContextAttachment, Conversation, Run } from "../src/core/types";
import { ConsumedContextView, ContextReviewPanel } from "../src/ui/ContextReviewPanel";
import * as reviews from "../src/ui/controllerContextReview";
import type { ContextReviewState, UiState } from "../src/ui/uiState";
import { FakePlatform, opts } from "./fake";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

const ALPHA: ContextScope = { workspace: "w", project: "alpha" };
const item = (kind: ContextItem["kind"], local: string, label: string, extra: Partial<ContextItem> = {}): ContextItem => ({
  id: contextItemId(kind, ALPHA, local), kind, label, reason: `Reason for ${label}`, revision: "abcdef0123456789", scope: ALPHA, bytes: 10, redactions: 0, ...extra,
});

function review(over: Partial<ContextReviewState> = {}): ContextReviewState {
  return {
    convId: "c1", text: "go", attachments: [], removed: [],
    preview: {
      scope: ALPHA, destination: { provider: "mock", model: "test-model" }, createdAt: 1,
      items: [item("instruction", "AGENTS.md", "AGENTS.md"), item("attachment", "0:brief", "brief", { redactions: 1 })],
      denied: [{ id: contextItemId("instruction", ALPHA, "CLAUDE.md"), kind: "instruction", label: "CLAUDE.md" }],
    },
    ...over,
  };
}

const controller = () => ({ toggleReviewItem: vi.fn(async () => {}), launchReview: vi.fn(async () => true), refreshReview: vi.fn(async () => {}), discardReview: vi.fn(async () => {}), reviewRunAgain: vi.fn(async () => {}) });

describe("context review panel (Prompt 35)", () => {
  it("lists each item with why, revision, destination and redactions; refused items are shown as refused", async () => {
    const c = controller();
    await act(() => { render(<ContextReviewPanel c={c as never} s={{ contextReview: review() } as never} />, root); });
    const region = root.querySelector('[role="region"]')!;
    expect(region.getAttribute("aria-label")).toMatch(/what this run will read/i);
    const text = region.textContent!;
    expect(text).toContain("2 of 2 items");
    expect(text).toContain("w / alpha");
    expect(text).toContain("mock · test-model");
    expect(text).toContain("Reason for AGENTS.md");
    expect(text).toContain("abcdef01");
    expect(text).toContain("1 secret redacted");
    expect(root.querySelector('[aria-label="Refused items"]')!.textContent).toContain("CLAUDE.md (access denied)");
    // Each Remove button is a real button described by its item's label, so a screen reader hears which item it removes.
    const removeButtons = [...root.querySelectorAll("button")].filter((b) => b.textContent === "Remove");
    expect(removeButtons).toHaveLength(2);
    const described = document.getElementById(removeButtons[0].getAttribute("aria-describedby")!)!;
    expect(described.textContent).toContain("AGENTS.md");
  });

  it("removes an item, shows it as removed and launches", async () => {
    const c = controller();
    const removedId = review().preview.items[1].id;
    await act(() => { render(<ContextReviewPanel c={c as never} s={{ contextReview: review() } as never} />, root); });
    const remove = [...root.querySelectorAll("button")].filter((b) => b.textContent === "Remove")[1];
    await act(() => { remove.click(); });
    expect(c.toggleReviewItem).toHaveBeenCalledWith(removedId);
    const launched = vi.fn();
    await act(() => { render(<ContextReviewPanel c={c as never} s={{ contextReview: review({ removed: [removedId] }) } as never} onLaunched={launched} />, root); });
    expect(root.textContent).toContain("1 of 2 items");
    const putBack = [...root.querySelectorAll("button")].find((b) => b.textContent === "Put back")!;
    expect(putBack.getAttribute("aria-pressed")).toBe("true");
    await act(async () => { [...root.querySelectorAll("button")].find((b) => b.textContent === "Launch")!.click(); await Promise.resolve(); });
    expect(c.launchReview).toHaveBeenCalled();
    expect(launched).toHaveBeenCalledWith("go");
  });

  it("a reopened draft that changed is marked, cannot launch, and offers a fresh review", async () => {
    const c = controller();
    const r = review();
    const recheck = { items: [{ item: r.preview.items[0], state: "changed" as const, removed: false }, { item: r.preview.items[1], state: "unchanged" as const, removed: false }], scopeChanged: false, destinationChanged: false, clean: false };
    await act(() => { render(<ContextReviewPanel c={c as never} s={{ contextReview: { ...r, recheck } } as never} />, root); });
    expect(root.textContent).toContain("Changed since review");
    const launch = [...root.querySelectorAll("button")].find((b) => b.textContent === "Launch")!;
    expect(launch.disabled).toBe(true);
    await act(() => { [...root.querySelectorAll("button")].find((b) => b.textContent === "Review again")!.click(); });
    expect(c.refreshReview).toHaveBeenCalled();
  });
});

describe("what this run received (Prompt 35)", () => {
  const consumed: ConsumedContext = {
    scope: ALPHA, destination: { provider: "mock", model: "test-model" }, at: 1,
    sent: [{ id: "a", kind: "instruction", label: "AGENTS.md", revision: "1234567890", redactions: 2 }],
    leftOut: [{ id: "b", label: "Draft", reason: "removed" }, { id: "c", label: "CLAUDE.md", reason: "denied" }],
  };

  it("shows what was sent and what was left out, from the consumed record", async () => {
    await act(() => { render(<ConsumedContextView c={controller() as never} run={{} as never} consumed={consumed} />, root); });
    expect(root.querySelector('[aria-label="Sent items"]')!.textContent).toContain("AGENTS.md · revision 12345678 · 2 secrets redacted");
    const left = root.querySelector('[aria-label="Left out items"]')!.textContent!;
    expect(left).toContain("Draft: removed by you");
    expect(left).toContain("CLAUDE.md: access lost");
  });

  it("a blocked run says why and offers to review it again", async () => {
    const c = controller();
    const run = { id: "r1" } as Run;
    await act(() => { render(<ConsumedContextView c={c as never} run={run} consumed={{ ...consumed, sent: [], blocked: { problems: [{ id: "a", label: "AGENTS.md", reason: "changed" }] } }} />, root); });
    expect(root.textContent).toContain("The run did not start.");
    expect(root.textContent).toContain("AGENTS.md: changed since review");
    await act(() => { [...root.querySelectorAll("button")].find((b) => b.textContent === "Review again")!.click(); });
    expect(c.reviewRunAgain).toHaveBeenCalledWith(run);
  });
});

/** A controller stand-in: state is replaced on every set, as in the real controller. */
function fakeHost(p: FakePlatform, conv: Conversation, attachments: ContextAttachment[] = []) {
  let state = { conv, attachments } as unknown as UiState;
  const sent: { text: string; attachments: ContextAttachment[]; review: ContextReview }[] = [];
  const h: reviews.ContextReviewHost = {
    get state() { return state; },
    platform: p,
    set: (patch) => { state = { ...state, ...patch }; },
    runOptions: () => opts({ context: ALPHA, model: "test-model", provider: "mock" } as never),
    sendReviewed: async (text, att, rv) => { sent.push({ text, attachments: att, review: rv }); return true; },
  };
  return { h, sent };
}

function agentsHost(body: { current: string | undefined }) {
  const p = new FakePlatform({ script: [] });
  p.actions = [{ id: "editor.read.v1", appId: "editor", appName: "Editor", title: "read", description: "", input: { type: "object" }, sideEffect: "none" } as never];
  p.invokeImpl = (_a, input) => {
    const path = (input as { path: string }).path;
    return path.endsWith("AGENTS.md") && body.current !== undefined
      ? { status: "ok", output: { content: body.current } }
      : ({ status: "denied", error: { code: "not_found", message: "missing" }, invocation: "i" } as never);
  };
  return p;
}

describe("controller review steps (Prompt 35)", () => {
  const conv = { id: "c1", title: "", createdAt: 1, updatedAt: 1, items: [], history: [], projectId: "alpha" } as unknown as Conversation;
  const brief: ContextAttachment = { kind: "text", label: "brief", text: "BRIEF" };

  it("opens, removes an item, and launches with exactly the kept items; the draft is cleared", async () => {
    const body = { current: "ALPHA-RULES" };
    const p = agentsHost(body);
    const { h, sent } = fakeHost(p, conv, [brief]);
    await reviews.openReview(h, "go");
    const r = h.state.contextReview!;
    expect(r.preview.items.map((x) => x.kind).sort()).toEqual(["attachment", "instruction"]);
    const drop = r.preview.items.find((x) => x.kind === "attachment")!.id;
    await reviews.toggleItem(h, drop);
    expect(h.state.contextReview!.removed).toEqual([drop]);
    expect(await reviews.launchReview(h)).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].review.removed).toEqual([drop]);
    expect(sent[0].review.items.map((x) => x.id)).not.toContain(drop);
    expect(h.state.contextReview).toBeUndefined();
    expect(h.state.attachments).toEqual([]);
    // The draft was cleared: reopening the chat brings nothing back.
    await reviews.restoreReview(h, "c1");
    expect(h.state.contextReview).toBeUndefined();
  });

  it("a reopened draft whose file changed is marked and cannot launch until reviewed again", async () => {
    const body = { current: "ALPHA-RULES" };
    const p = agentsHost(body);
    const { h, sent } = fakeHost(p, conv);
    await reviews.openReview(h, "go");
    const original = h.state.contextReview!.preview.items[0];
    h.set({ contextReview: undefined });
    body.current = "ALPHA-RULES v2";
    await reviews.restoreReview(h, "c1");
    const r = h.state.contextReview!;
    expect(r.recheck!.clean).toBe(false);
    expect(r.recheck!.items.find((x) => x.item.id === original.id)!.state).toBe("changed");
    expect(await reviews.launchReview(h)).toBe(false);
    expect(sent).toHaveLength(0);
    expect(h.state.contextReview!.notice).toMatch(/review again/i);
    await reviews.refreshReview(h);
    expect(h.state.contextReview!.recheck).toBeUndefined();
    expect(h.state.contextReview!.preview.items[0].revision).not.toBe(original.revision);
    expect(await reviews.launchReview(h)).toBe(true);
    expect(sent[0].review.items[0].revision).not.toBe(original.revision);
  });
});
