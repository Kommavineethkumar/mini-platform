// @vitest-environment happy-dom
// AGT-18 "What this run received": token sizes for each reviewed item and their total, the in-thread summary card
// ("This run will receive 7 items · about 12.4k tokens") built from the open review, and the sizes on the record of
// what was sent. All sizes come from the Agent's own estimate and say "about".
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { estimateTokens } from "../src/core/compact";
import { contextItemId, contextItems, gateContext, type ConsumedContext, type ContextItem, type ContextScope } from "../src/core/context-review";
import { redactSecrets } from "../src/core/memory/safety";
import type { ContextAttachment } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { ConsumedContextView, ContextReviewPanel } from "../src/ui/ContextReviewPanel";
import { Controller } from "../src/ui/controller";
import { kTokens } from "../src/ui/common";
import { REVIEW_REGION_ID, kTok, runSummary, sentTokens, summaryDetail, summaryHeadline, tokenText } from "../src/ui/contextSummary";
import { goToReview, RunSummaryCard } from "../src/ui/RunSummaryCard";
import type { ContextReviewState } from "../src/ui/uiState";

const A: ContextScope = { workspace: "w", project: "alpha" };
const item = (kind: ContextItem["kind"], local: string, label: string, tokens: number | undefined, extra: Partial<ContextItem> = {}): ContextItem => ({
  id: contextItemId(kind, A, local), kind, label, reason: `Reason for ${label}`, revision: "abcdef0123456789", scope: A, bytes: 100, redactions: 0,
  ...(tokens === undefined ? {} : { tokens }), ...extra,
});

const ITEMS = [
  item("attachment", "0:q3-invoices.csv", "q3-invoices.csv", 9_100),
  item("pinned", "p1", "Vendor budgets", 1_200),
  item("memory", "m1", "Prefers £, UK dates", 40),
  item("attachment", "1:receipt.png", "receipt.png", 1_400),
  item("pinned", "p2", "Draft: Northwind", 500),
];

function review(over: Partial<ContextReviewState> = {}): ContextReviewState {
  return {
    convId: "c1", text: "Check Q3 invoices", attachments: [], removed: [],
    preview: { scope: A, destination: { provider: "mock", model: "test-model" }, createdAt: 1, items: ITEMS, denied: [] },
    ...over,
  };
}

const root = document.createElement("div");
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected an element");
  return x;
}
document.body.append(root);
afterEach(() => render(null, root));

describe("token sizes of reviewed items", () => {
  it("measures each item with the Agent's own estimate, after secrets are redacted", async () => {
    const secret = "sk-abcdefghijklmnopqrstuvwx";
    const items = await contextItems({
      scope: A,
      attachments: [{ kind: "file", label: "notes.md", text: "x".repeat(700) }, { kind: "text", label: "key", text: `token ${secret}` }],
      pinned: [{ id: "p1", kind: "note" as const, label: "Budgets", addedAt: 1, content: "y".repeat(350) }],
    });
    const [file, key, pinned] = items;
    expect(file.tokens).toBe(estimateTokens([{ role: "user", content: [{ type: "text", text: "x".repeat(700) }] }]));
    expect(file.tokens).toBe(200);
    expect(pinned.tokens).toBe(100);
    // The secret is not what is sent, so it is not what is counted.
    expect(key.redactions).toBe(1);
    expect(key.tokens).toBe(estimateTokens([], redactSecrets(`token ${secret}`).text));
    expect(key.tokens).toBeLessThan(estimateTokens([], `token ${secret}`));
  });

  it("counts a picture as a picture and cuts long text as the message cuts it", async () => {
    const png = "iVBORw0KGgo".repeat(10_000);
    const [pic, long] = await contextItems({
      scope: A,
      attachments: [{ kind: "image", label: "receipt.png", text: "", mediaType: "image/png", data: png }, { kind: "file", label: "big.csv", text: "z".repeat(100_000) }],
    });
    // A picture is a fixed size in the estimate, not the length of its base64.
    expect(pic.tokens).toBe(estimateTokens([{ role: "user", content: [{ type: "image", mediaType: "image/png", data: png }] }]));
    expect(pic.tokens).toBeLessThan(2_000);
    expect(long.tokens).toBe(Math.ceil(40_000 / 3.5));
  });

  it("keeps each sent item's size on the record of what the run received", async () => {
    const items = await contextItems({ scope: A, pinned: [{ id: "p1", kind: "note" as const, label: "Budgets", addedAt: 1, content: "y".repeat(350) }, { id: "p2", kind: "note" as const, label: "Old", addedAt: 1, content: "z" }] });
    const g = gateContext({ scope: A, destination: {}, items: [{ id: items[0].id, revision: items[0].revision }], removed: [items[1].id] }, items, { scope: A, destination: {}, now: 1 });
    expect(g.consumed.sent).toEqual([expect.objectContaining({ label: "Budgets", tokens: 100 })]);
    expect(sentTokens(g.consumed)).toBe(100);
    expect(sentTokens({ sent: [{ id: "a", kind: "pinned", label: "old record", revision: "r", redactions: 0 }] })).toBeUndefined();
  });
});

describe("the summary model", () => {
  it("writes token counts the way the rest of the Agent does (kTokens), always as an estimate", () => {
    expect(kTok(40)).toBe("40");
    expect(kTok(9_100)).toBe("9.1k");
    expect(kTok(12_400)).toBe("12k");
    expect(kTok(2_000)).toBe("2k");
    expect(kTok(130_400)).toBe("130k");
    expect(kTok(39.6)).toBe("40");
    expect(kTok(-5)).toBe("0");
    for (const n of [0, 40, 999, 1_000, 9_100, 9_960, 12_400, 99_500, 130_400]) expect(kTok(n)).toBe(kTokens(n));
    expect(tokenText(1)).toBe("about 1 token");
    expect(tokenText(12_400)).toBe("about 12k tokens");
  });

  it("sums the kept items, says what kinds they are and what was removed", () => {
    const all = runSummary(review());
    expect(all).toMatchObject({ total: 5, kept: 5, removed: 0, tokens: 12_240, bytes: 500, stale: false });
    expect(summaryHeadline(all)).toBe("This run will receive 5 items · about 12k tokens");
    expect(summaryDetail(all)).toBe("2 attachments · 2 pinned items · 1 memory note");

    const less = runSummary(review({ removed: [ITEMS[3].id] }));
    expect(less).toMatchObject({ kept: 4, removed: 1, tokens: 10_840 });
    expect(summaryHeadline(less)).toBe("This run will receive 4 items · about 11k tokens");
    expect(summaryDetail(less)).toBe("1 attachment · 2 pinned items · 1 memory note · 1 removed, not sent");
  });

  it("gives no total when a kept item has no size, and says so plainly when nothing is kept", () => {
    const old = runSummary(review({ preview: { ...review().preview, items: [...ITEMS, item("skill", "s", "Old skill", undefined)] } }));
    expect(old.tokens).toBeUndefined();
    expect(summaryHeadline(old)).toBe("This run will receive 6 items");
    // Removing the unsized item brings the total back.
    expect(runSummary(review({ preview: { ...review().preview, items: [...ITEMS, item("skill", "s", "Old skill", undefined)] }, removed: [contextItemId("skill", A, "s")] })).tokens).toBe(12_240);
    const none = runSummary(review({ removed: ITEMS.map((x) => x.id) }));
    expect(summaryHeadline(none)).toBe("This run will receive nothing beyond your message");
    expect(summaryDetail(none)).toBe("5 removed, not sent");
  });

  it("follows a reopened draft's re-checked items and marks it stale", () => {
    const recheck = { items: [{ item: { ...ITEMS[0], tokens: 9_900 }, state: "changed" as const, removed: false }], scopeChanged: false, destinationChanged: false, clean: false };
    expect(runSummary(review({ recheck }))).toMatchObject({ total: 1, kept: 1, tokens: 9_900, stale: true });
  });
});

const controller = () => ({ toggleReviewItem: vi.fn(async () => {}), launchReview: vi.fn(async () => true), refreshReview: vi.fn(async () => {}), discardReview: vi.fn(async () => {}), reviewRunAgain: vi.fn(async () => {}) });

describe("sizes in the review panel", () => {
  it("shows each item's size and the total as estimates, and says removed items are not sent", async () => {
    await act(() => { render(<ContextReviewPanel c={controller() as never} s={{ contextReview: review() } as never} />, root); });
    const region = must(document.getElementById(REVIEW_REGION_ID));
    expect(region.getAttribute("role")).toBe("region");
    expect(region.querySelector("header")?.textContent).toContain("5 of 5 items · about 12k tokens");
    const rows = [...region.querySelectorAll('[aria-label="Items"] > li')].map((li) => li.textContent ?? "");
    expect(rows[0]).toContain("q3-invoices.csv");
    expect(rows[0]).toContain("about 9.1k tokens");
    expect(rows[2]).toContain("about 40 tokens");
    expect(region.textContent).not.toContain("Removed items are not sent");

    await act(() => { render(<ContextReviewPanel c={controller() as never} s={{ contextReview: review({ removed: [ITEMS[3].id] }) } as never} />, root); });
    expect(root.querySelector("header")?.textContent).toContain("4 of 5 items · about 11k tokens");
    expect(root.textContent).toContain("Removed items are not sent. Saved memory, notes and files are unchanged.");
  });

  it("the record of what was received shows each sent item's size and their total", async () => {
    const consumed: ConsumedContext = {
      scope: A, destination: { provider: "mock", model: "m" }, at: 1, leftOut: [],
      sent: [{ id: "a", kind: "instruction", label: "AGENTS.md", revision: "1234567890", redactions: 0, tokens: 1_200 }, { id: "b", kind: "memory", label: "UK dates", revision: "abcdefabcd", redactions: 0, tokens: 40 }],
    };
    await act(() => { render(<ConsumedContextView c={controller() as never} run={{} as never} consumed={consumed} />, root); });
    expect(root.querySelector("h4")?.textContent).toBe("Sent (2) · about 1.2k tokens");
    expect(root.querySelector('[aria-label="Sent items"]')?.textContent).toContain("AGENTS.md · about 1.2k tokens · revision 12345678");
  });
});

describe("the in-thread summary card", () => {
  it("says what the run will receive and takes the person to the review", async () => {
    await act(() => { render(<><RunSummaryCard review={review({ removed: [ITEMS[3].id] })} /><ContextReviewPanel c={controller() as never} s={{ contextReview: review({ removed: [ITEMS[3].id] }) } as never} /></>, root); });
    const card = must(root.querySelector('[aria-label="Run summary"]'));
    expect(card.textContent).toContain("This run will receive 4 items · about 11k tokens");
    expect(card.textContent).toContain("1 removed, not sent");
    const region = must(document.getElementById(REVIEW_REGION_ID));
    const scrolled = vi.fn();
    region.scrollIntoView = scrolled;
    await act(() => { [...card.querySelectorAll("button")].find((b) => b.textContent === "Review below")?.click(); });
    expect(scrolled).toHaveBeenCalled();
    expect(document.activeElement).toBe(region);
  });

  it.each([["full", "smooth"], ["reduced", "auto"]] as const)(
    "honors the %s motion setting without losing review focus", async (preference, behavior) => {
      const html = document.documentElement;
      const previous = html.getAttribute("data-motion");
      html.setAttribute("data-motion", preference);
      try {
        await act(() => { render(<><RunSummaryCard review={review({})} /><ContextReviewPanel c={controller() as never} s={{ contextReview: review({}) } as never} /></>, root); });
        const card = must(root.querySelector('[aria-label="Run summary"]'));
        const region = must(document.getElementById(REVIEW_REGION_ID));
        const scroll = vi.fn();
        region.scrollIntoView = scroll;
        await act(() => { [...card.querySelectorAll("button")].find((b) => b.textContent === "Review below")?.click(); });
        expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: "nearest", behavior });
        expect(document.activeElement).toBe(region);
      } finally {
        if (previous === null) html.removeAttribute("data-motion");
        else html.setAttribute("data-motion", previous);
      }
    },
  );

  it("shows nothing for a review that could not be built, and warns when the review is stale", async () => {
    await act(() => { render(<RunSummaryCard review={review({ error: "Type a message first: what the run reads depends on it." })} />, root); });
    expect(root.querySelector('[aria-label="Run summary"]')).toBeNull();
    const recheck = { items: [{ item: ITEMS[0], state: "changed" as const, removed: false }], scopeChanged: false, destinationChanged: false, clean: false };
    await act(() => { render(<RunSummaryCard review={review({ recheck })} />, root); });
    expect(root.textContent).toContain("Changed since review: review again before it runs");
  });

  it("going to the review with no review open does nothing", () => {
    expect(() => goToReview(document)).not.toThrow();
  });
});

// The whole chat, drawn with a real controller: the card shows while a review is open, in the thread once the chat
// has one, and goes when the review is cancelled. Nothing is sent to build it.
function stub() {
  const data = new Map<string, unknown>();
  const sends: unknown[] = [];
  const mini = {
    context: { workspace: "test" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      return { actions: [] };
    },
    capStream: async function* (...args: unknown[]) { sends.push(args); yield { type: "text", text: "Done." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, sends };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

describe("the summary card in the chat", () => {
  let chatRoot: HTMLElement;
  const controllers: Controller[] = [];
  beforeEach(() => { chatRoot = document.createElement("div"); document.body.append(chatRoot); });
  afterEach(async () => {
    await act(() => render(null, chatRoot));
    chatRoot.remove();
    for (const c of controllers.splice(0)) c.dispose();
  });
  const settle = async (ms = 40) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };

  it("sits above the review in a new chat and in the thread of an open one, and sends nothing", async () => {
    const s = stub();
    const c = new Controller(s.mini as never, init);
    controllers.push(c);
    await c.load();
    await act(() => render(<Chat c={c} />, chatRoot));
    await settle();
    const note: ContextAttachment = { kind: "file", label: "notes.md", text: "n".repeat(700) };

    // A new chat has no thread yet: the card sits with the review in the composer.
    await act(async () => { c.set({ attachments: [note] }); await c.reviewContext("Sum up my notes"); });
    await settle();
    let card = chatRoot.querySelector('[aria-label="Run summary"]');
    expect(card?.textContent).toContain("This run will receive 1 item · about 200 tokens");
    expect(card?.closest(".composer-wrap")).not.toBeNull();
    expect(s.sends).toHaveLength(0);
    await act(async () => { await c.discardReview(); });
    await settle();
    expect(chatRoot.querySelector('[aria-label="Run summary"]')).toBeNull();

    // Once the chat has a thread, the card is the last thing in it.
    await act(async () => { c.set({ attachments: [] }); await c.send("hello"); });
    await vi.waitFor(async () => {
      await settle(20);
      expect(c.state.conv?.items.length).toBe(2);
      expect(c.state.session.running).toBeFalsy();
    }, { timeout: 3_000 });
    await settle();
    const sent = s.sends.length;
    await act(async () => { c.set({ attachments: [note] }); await c.reviewContext("And now my notes"); });
    await settle();
    card = chatRoot.querySelector('[aria-label="Run summary"]');
    expect(card?.closest(".ag-thread")).not.toBeNull();
    expect(card?.textContent).toContain("about 200 tokens");
    expect(chatRoot.querySelectorAll('[aria-label="Run summary"]')).toHaveLength(1);
    expect(s.sends).toHaveLength(sent);
  });
});
