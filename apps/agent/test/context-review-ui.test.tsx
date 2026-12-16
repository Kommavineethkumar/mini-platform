// @vitest-environment happy-dom
// Prompt 35, Phase 2: the composer's review panel, the Inspector's "what this run received" view, and the controller
// steps behind them (open, remove, launch, reopen a saved draft, review a blocked run again).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { contextItemId, contextItems, type ConsumedContext, type ContextItem, type ContextReview, type ContextScope } from "../src/core/context-review";
import { MAX_ATTACHMENT_TEXT, parseLaunch } from "../src/core/launch";
import { MAX_PROVENANCE_EXCERPT, type ContextAttachment, type Conversation, type Run } from "../src/core/types";
import { ConsumedContextView, ContextReviewPanel, sizeText } from "../src/ui/ContextReviewPanel";
import * as reviews from "../src/ui/controllerContextReview";
import type { ContextReviewState, UiState } from "../src/ui/uiState";
import { FakePlatform, done, opts, text } from "./fake";
import { runTurn } from "../src/core/loop";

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
    expect(c.toggleReviewItem).toHaveBeenCalledWith(removedId, expect.objectContaining({ convId: "c1" }));
    const launched = vi.fn();
    await act(() => { render(<ContextReviewPanel c={c as never} s={{ contextReview: review({ removed: [removedId] }) } as never} onLaunched={launched} />, root); });
    expect(root.textContent).toContain("1 of 2 items");
    const putBack = [...root.querySelectorAll("button")].find((b) => b.textContent === "Put back")!;
    expect(putBack.getAttribute("aria-pressed")).toBe("true");
    await act(async () => { [...root.querySelectorAll("button")].find((b) => b.textContent === "Launch")!.click(); await Promise.resolve(); });
    expect(c.launchReview).toHaveBeenCalled();
    expect(launched).toHaveBeenCalledWith("go");
  });

  it("shows when the reviewed Agent run is sending and restores the controls after refusal", async () => {
    const c = controller();
    const current = review();
    let finish!: (accepted: boolean) => void;
    c.launchReview.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    await act(() => { render(<ContextReviewPanel c={c as never} s={{ contextReview: current } as never} />, root); });
    const button = (label: string) => need([...root.querySelectorAll("button")].find(b => b.textContent === label), label);
    try {
      await act(() => { const launch = button("Launch"); launch.click(); launch.click(); });
      expect(root.textContent).toContain("Sending this reviewed run");
      expect(button("Launch").disabled).toBe(true);
      expect(button("Remove").disabled).toBe(true);
      expect(c.launchReview).toHaveBeenCalledTimes(1);
    } finally { await act(async () => { finish?.(false); await Promise.resolve(); }); }
    expect(root.textContent).not.toContain("Sending this reviewed run");
    expect(button("Launch").disabled).toBe(false);
    expect(button("Remove").disabled).toBe(false);
  });

  it("shows an unconfirmed launch and does not allow the same review to launch again", async () => {
    const c = controller();
    const first = review();
    const launched = vi.fn();
    c.launchReview.mockRejectedValueOnce(new Error("Fixture launch reply was interrupted"));
    const draw = (contextReview: ContextReviewState) => render(
      <ContextReviewPanel c={c as never} s={{ contextReview } as never} onLaunched={launched} />, root);
    const launch = () => need([...root.querySelectorAll("button")].find(b => b.textContent === "Launch"), "Launch");
    await act(() => draw(first));
    await act(async () => launch().click());
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("check the chat before trying again");
    expect(launch().disabled).toBe(true);
    await act(async () => launch().click());
    expect(c.launchReview).toHaveBeenCalledTimes(1);
    expect(launched).not.toHaveBeenCalled();

    await act(() => draw(review({ text: "Fresh review" })));
    await act(async () => launch().click());
    expect(launched).toHaveBeenCalledExactlyOnceWith("Fresh review");
  });

  it.each([
    ["short", false], ["at limit", false], ["over limit", true], ["page header", true],
    ["multiline page", true], ["short multiline page", false], ["multiline share.url", true],
    ["short multiline share.url", false], ["source-like title", false], ["unrelated excerpt", false],
    ["source-like prose", false], ["wrong source", false],
    ["title cut off", false], ["page at cap", false], ["ask at cap", true],
  ] as const)("tells the reviewer when the captured page is only a preview: %s", async (scenario, partial) => {
    const c = controller();
    const fakeSource = scenario === "source-like title" || scenario === "title cut off";
    const cappedTitle = scenario === "title cut off" || scenario === "page at cap";
    const url = fakeSource ? "https://fixture.test/release" : "https://FIXTURE.TEST/release?hidden=query-marker#private-fragment";
    const prefix = "Check plan".repeat(Math.ceil(MAX_PROVENANCE_EXCERPT / 10)).slice(0, MAX_PROVENANCE_EXCERPT);
    const more = " Keep the unreleased artwork private until Friday.";
    const text = scenario.endsWith("at cap") ? prefix + "x".repeat(MAX_ATTACHMENT_TEXT) :
      scenario.startsWith("short") ? "  A complete sentence.  " : partial ? prefix + more : prefix;
    const title = fakeSource ? `Launch\nURL: ${url}\n\n${prefix} title only${cappedTitle ? "x".repeat(MAX_ATTACHMENT_TEXT) : ""}` :
      scenario.includes("multiline") ? "Launch\nnotes" : "Launch notes";
    const page = { title, url, text };
    const { attachments } = parseLaunch(scenario.endsWith("share.url") ? { intent: "share.url", data: { title, url, excerpt: text } } :
      scenario.includes("page") || fakeSource ? { page } :
      { intent: "ask.agent", data: { attachments: [{ kind: "page", ...page }] } });
    if (scenario === "unrelated excerpt") attachments[0].excerpt = "A different preview.";
    if (scenario === "source-like prose") attachments[0].text = `A quoted URL: ${url}\n\n${prefix}${more}`;
    if (scenario === "wrong source") attachments[0].text = `URL: https://other.test/\n\n${prefix}${more}`;
    if (cappedTitle) expect(attachments[0].text.length).toBe(MAX_ATTACHMENT_TEXT);
    const items = await contextItems({ scope: ALPHA, attachments });
    const shown = review({ attachments, preview: { ...review().preview, items } });
    await act(() => { render(<ContextReviewPanel c={c as never} s={{ contextReview: shown } as never} />, root); });
    await vi.waitFor(() => expect(root.querySelector("details")).toBeTruthy());
    const details = need(root.querySelector("details"), "capture");
    expect(details.open).toBe(false);
    expect(details.querySelector("summary")?.textContent?.includes("This preview shows only part of the attached text.")).toBe(partial);
    expect(details.querySelector("summary")?.textContent?.includes("This preview may omit some attached text.")).toBe(cappedTitle);
    expect(details.querySelector("pre")?.textContent).toBe(attachments[0].excerpt);
    expect(root.textContent).not.toContain("unreleased artwork");
    expect(root.textContent).not.toContain("query-marker");
    expect(root.textContent).not.toContain("private-fragment");
    expect(c.launchReview).not.toHaveBeenCalled();
  });

  it("keeps a long captured source complete and wrappable in its native disclosure", async () => {
    const source = "docs.fixture.test/document/d/" + "agendaIdentifier".repeat(9) + "/edit";
    const attachments: ContextAttachment[] = [{
      kind: "page", label: "Agenda", url: `https://${source}?query-marker#private-fragment`,
      text: "Review Tuesday’s agenda.", excerpt: "Review Tuesday’s agenda.",
    }];
    const items = await contextItems({ scope: ALPHA, attachments });
    const shown = review({ attachments, preview: { ...review().preview, items } });
    const c = controller();
    await act(() => render(<ContextReviewPanel c={c as never} s={{ contextReview: shown } as never} />, root));
    await vi.waitFor(() => expect(root.querySelector("details > summary")).toBeTruthy());
    const summary = need(root.querySelector<HTMLElement>("details > summary"), "captured source");
    expect(summary.textContent?.trim()).toBe(`Captured page: ${source}`);
    expect(summary.style.overflowWrap).toBe("anywhere");
    expect(root.querySelector("details")?.open).toBe(false);
    expect(c.launchReview).not.toHaveBeenCalled();
  });

  it("lets a reviewer identify captures with the same title and URL without leaking them to consumption history", async () => {
    const c = controller();
    const prefix = "A shared introductory paragraph that is longer than the attachment chip preview. ";
    const secret = "sk-abcdefghijklmnopqrstuvwx";
    const captures: ContextAttachment[] = [
      { kind: "page", label: "Release notes", url: "https://a.test/changes?private=query-marker",
        text: `${prefix}ALPHA`, excerpt: `${prefix}ALPHA` },
      { kind: "page", label: "Release notes", url: "https://a.test/changes?private=query-marker",
        text: `${prefix}BRAVO ${secret}`, excerpt: `${prefix}BRAVO ${secret}` },
    ];
    const items = await contextItems({ scope: ALPHA, attachments: captures });
    const initial = review({ attachments: captures, preview: { ...review().preview, items } });
    await act(() => { render(<ContextReviewPanel c={c as never} s={{ contextReview: initial } as never} />, root); });
    await vi.waitFor(() => expect(root.querySelectorAll("details")).toHaveLength(2));
    const preview = [...root.querySelectorAll("details")];
    expect(preview[0].textContent).toContain("a.test/changes");
    expect(preview[0].textContent).toContain("ALPHA");
    expect(preview[1].textContent).toContain("BRAVO");
    expect(root.textContent).not.toContain(secret);
    expect(root.textContent).not.toContain("query-marker");
    const remove = need([...need(preview[1]?.closest("li"), "preview item").querySelectorAll("button")].find(b => b.textContent === "Remove"), "Remove button");
    await act(() => { remove.click(); });
    expect(c.toggleReviewItem).toHaveBeenCalledWith(items[1].id, initial);
    expect(JSON.stringify(items)).not.toContain("BRAVO");
    const scripted = new FakePlatform({ script: [[text("ok"), done()]] });
    const destination = { provider: "mock", model: "test-model" };
    const sent = await runTurn(scripted, {
      text: "Review the remaining capture", attachments: captures,
      options: opts({ ...destination, scope: ALPHA, context: ALPHA, memory: false }),
      contextReview: { scope: ALPHA, destination,
        items: [{ id: items[0].id, revision: items[0].revision }], removed: [items[1].id] },
    });
    expect(scripted.requests).toHaveLength(1);
    const request = JSON.stringify(scripted.requests[0]);
    expect(request).toContain("ALPHA");
    expect(request).not.toContain("BRAVO");
    expect(request).not.toContain(secret);
    expect(sent.run.consumedContext?.sent.map(item => item.id)).toEqual([items[0].id]);
    expect(JSON.stringify(sent.run.consumedContext)).not.toContain("ALPHA");

    const replaced = [
      captures[0], { ...captures[1], text: `${prefix}CHARLIE`, excerpt: `${prefix}CHARLIE` },
    ];
    await act(() => { render(<ContextReviewPanel c={c as never}
      s={{ contextReview: { ...initial, attachments: replaced } } as never} />, root); });
    await vi.waitFor(() => expect(root.querySelectorAll("details")).toHaveLength(1));
    expect(root.textContent).not.toContain("BRAVO");
    expect(root.textContent).not.toContain("CHARLIE");
  });

  it("keeps an independently verified capture visible if another fingerprint read fails", async () => {
    const captures: ContextAttachment[] = [
      { kind: "page", label: "First capture", url: "https://fixture.test/first", text: "Unreadable material", excerpt: "Unreadable material" },
      { kind: "page", label: "Second capture", url: "https://fixture.test/second", text: "Confirmed material", excerpt: "Confirmed material" },
    ];
    const items = await contextItems({ scope: ALPHA, attachments: captures });
    const shown = review({ attachments: captures, preview: { ...review().preview, items } });
    const c = controller();
    const digest = vi.spyOn(globalThis.crypto.subtle, "digest").mockRejectedValueOnce(new Error("Fixture fingerprint read failed"));
    try {
      await act(() => { render(<ContextReviewPanel c={c as never} s={{ contextReview: shown } as never} />, root); });
      await vi.waitFor(() => expect(root.querySelector("details")?.textContent ?? "").toContain("Confirmed material"));
      expect(root.querySelectorAll("details")).toHaveLength(1);
      expect(root.textContent).not.toContain("Unreadable material");
      expect(c.launchReview).not.toHaveBeenCalled();
    } finally { digest.mockRestore(); }
  });

  it("keeps an open captured-page preview while changing which other items are sent", async () => {
    const captures: ContextAttachment[] = [
      { kind: "page", label: "Release notes", url: "https://fixture.test/releases", text: "First excerpt", excerpt: "First excerpt" },
      { kind: "page", label: "Release notes", url: "https://fixture.test/releases", text: "Second excerpt", excerpt: "Second excerpt" },
    ];
    const items = await contextItems({ scope: ALPHA, attachments: captures });
    const initial = review({ attachments: captures, preview: { ...review().preview, items } });
    let shown = initial;
    const draw = () => render(<ContextReviewPanel c={c as never} s={{ contextReview: shown } as never} />, root);
    const c = {
      ...controller(),
      toggleReviewItem: vi.fn(async (id: string, visible: ContextReviewState) => {
        expect(visible).toBe(shown);
        const removed = shown.removed.includes(id) ? [] : [id];
        shown = { ...shown, removed };
        draw();
      }),
    };
    const previews = () => [...root.querySelectorAll<HTMLDetailsElement>("details")];
    await act(() => draw());
    await vi.waitFor(() => expect(previews()).toHaveLength(2));
    const [first, second] = previews();
    first.open = true;
    const otherRow = need(second.closest("li"), "other capture row");
    const toggle = (label: string) => need([...otherRow.querySelectorAll("button")].find(b => b.textContent === label), label);
    await act(async () => toggle("Remove").click());
    expect(root.textContent).toContain("1 of 2 items");
    expect(previews()[0]).toBe(first);
    expect(previews()[0]?.open).toBe(true);
    await act(async () => toggle("Put back").click());
    expect(root.textContent).toContain("2 of 2 items");
    expect(previews()[0]).toBe(first);
    expect(previews()[0]?.open).toBe(true);
    expect(c.toggleReviewItem.mock.calls.map(([id]) => id)).toEqual([items[1].id, items[1].id]);

    // New bytes with the same title, URL and item ID do not borrow a previous verification.
    shown = { ...shown, attachments: [{ ...captures[0], excerpt: "Unreviewed replacement" }, captures[1]] };
    await act(() => draw());
    await vi.waitFor(() => expect(previews()).toHaveLength(1));
    expect(root.textContent).not.toContain("First excerpt");
    expect(root.textContent).not.toContain("Unreviewed replacement");
    expect(previews()[0]?.textContent).toContain("Second excerpt");

    shown = { ...shown, recheck: { items: items.map(item => ({ item, state: "unchanged", removed: false })),
      scopeChanged: true, destinationChanged: false, clean: false } };
    await act(() => draw());
    expect(previews()).toHaveLength(0);
    expect(c.launchReview).not.toHaveBeenCalled();
  });

  it("does not offer to cancel the same review while its Launch is being checked", async () => {
    const c = controller();
    const r = review({ text: "Reviewed request" });
    let finish!: (result: boolean) => void;
    const held = new Promise<boolean>(resolve => { finish = resolve; });
    c.launchReview.mockReturnValueOnce(held);
    await act(() => render(<ContextReviewPanel c={c as never} s={{ contextReview: r } as UiState} />, root));
    const control = (label: string) => need([...root.querySelectorAll("button")].find(b => b.textContent === label), label);
    try {
      const cancel = control("Cancel review");
      await act(() => { control("Launch").click(); cancel.click(); });
      expect(c.launchReview).toHaveBeenCalledExactlyOnceWith(undefined, r);
      expect(c.discardReview).not.toHaveBeenCalled();
      expect(cancel.disabled).toBe(true);
      expect(root.textContent).toContain("Sending this reviewed run…");
      await act(async () => { finish(false); await held; });
      expect(cancel.disabled).toBe(false);
      await act(() => { cancel.click(); });
      expect(c.discardReview).toHaveBeenCalledExactlyOnceWith(r);
    } finally { finish(false); }
  });

  it("announces an exact stale context rebuild without blocking edits or carrying it into another review", async () => {
    const c = controller();
    const stale = (text: string) => {
      const draft = review({ text });
      const changed = draft.preview.items[0];
      return { ...draft, recheck: { clean: false, scopeChanged: false, destinationChanged: false, items: [
        { item: changed, state: "changed" as const, removed: false },
      ] } };
    };
    const original = stale("First reviewed message");
    const replacement = stale("Replacement message");
    let finishFirst!: () => void;
    let finishReplacement!: () => void;
    const first = new Promise<void>(resolve => { finishFirst = resolve; });
    const second = new Promise<void>(resolve => { finishReplacement = resolve; });
    c.refreshReview.mockReturnValueOnce(first).mockReturnValueOnce(second);
    const show = (r: ContextReviewState) => act(() => render(<ContextReviewPanel c={c as never}
      s={{ contextReview: r } as UiState} />, root));
    const control = (label: string) => need([...root.querySelectorAll("button")].find(b => b.textContent === label), label);
    const pending = () => [...root.querySelectorAll('[role="status"]')].some(el => el.textContent === "Rebuilding this context review…");
    try {
      await show(original);
      const rebuild = control("Review again");
      await act(() => { rebuild.click(); rebuild.click(); });
      expect(pending()).toBe(true);
      expect(rebuild.disabled).toBe(true);
      expect(c.refreshReview.mock.calls).toEqual([[original]]);
      expect(control("Launch").disabled).toBe(true);
      expect(control("Cancel review").disabled).toBe(false);
      expect(control("Remove").disabled).toBe(false);
      await act(() => control("Remove").click());
      expect(c.toggleReviewItem).toHaveBeenCalledExactlyOnceWith(original.preview.items[0].id, original);

      await show(replacement);
      expect(pending()).toBe(false);
      expect(control("Review again").disabled).toBe(false);
      await act(() => control("Review again").click());
      expect(c.refreshReview.mock.calls).toEqual([[original], [replacement]]);
      await act(async () => { finishFirst(); await first; });
      expect(pending()).toBe(true);
      expect(control("Review again").disabled).toBe(true);
      await act(async () => { finishReplacement(); await second; });
      expect(pending()).toBe(false);
      expect(control("Launch").disabled).toBe(true);
      await act(() => control("Cancel review").click());
      expect(c.discardReview).toHaveBeenCalledExactlyOnceWith(replacement);
      expect(c.launchReview).not.toHaveBeenCalled();
    } finally {
      finishFirst(); finishReplacement();
    }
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

  it("keeps the message-only receipt for an ordinary run with no extra context", async () => {
    await act(() => { render(<ConsumedContextView c={controller() as never} run={{} as never} consumed={{ ...consumed, sent: [] }} />, root); });
    expect(root.querySelector("h4")?.textContent).toBe("Sent (0)");
    expect(root.textContent).toContain("Nothing beyond the message.");
    expect(root.textContent).not.toContain("Nothing was sent to the model.");
  });

  it.each([
    { history: "no sent rows", sent: [] },
    { history: "inconsistent historical sent rows", sent: consumed.sent },
  ])("a blocked run with $history says nothing was sent and offers to review it again", async ({ sent }) => {
    const c = controller();
    const run = { id: "r1" } as Run;
    await act(() => { render(<ConsumedContextView c={c as never} run={run} consumed={{ ...consumed, sent, blocked: { problems: [{ id: "a", label: "AGENTS.md", reason: "changed" }] } }} />, root); });
    expect(root.textContent).toContain("The run did not start.");
    expect(root.textContent).toContain("AGENTS.md: changed since review");
    expect(root.querySelector("[role='status']")?.textContent).toContain("Nothing was sent to the model.");
    expect(root.querySelector('[aria-label="Sent items"]')).toBeNull();
    expect(root.textContent).not.toMatch(/Sent \(\d+\)|Nothing beyond the message/);
    expect(root.querySelector('[aria-label="Left out items"]')?.textContent).toContain("Draft: removed by you");
    expect(c.reviewRunAgain).not.toHaveBeenCalled();
    await act(() => { [...root.querySelectorAll("button")].find((b) => b.textContent === "Review again")!.click(); });
    expect(c.reviewRunAgain).toHaveBeenCalledExactlyOnceWith(run);
  });
  it("keeps one historical re-review pending, allows a fresh attempt and does not carry pending to a different run", async () => {
    const c = controller();
    const first = { id: "r1", conversationId: "c1" } as Run;
    const next = { id: "r2", conversationId: "c1" } as Run;
    const blocked: ConsumedContext = { ...consumed, sent: [], blocked: { problems: [{ id: "a", reason: "changed" }] } };
    let finishFirst!: () => void;
    let finishSecond!: () => void;
    c.reviewRunAgain
      .mockImplementationOnce(() => new Promise<void>((resolve) => { finishFirst = resolve; }))
      .mockImplementationOnce(() => new Promise<void>((resolve) => { finishSecond = resolve; }));
    const view = (run: Run) => render(<ConsumedContextView c={c as never} run={run} consumed={blocked} />, root);
    const button = () => root.querySelector("button")!;
    await act(() => view(first));
    await act(() => { button().click(); button().click(); });
    await act(() => view({ ...first }));
    expect(c.reviewRunAgain).toHaveBeenCalledExactlyOnceWith(first);
    expect(root.querySelector("[role='status']")?.textContent).toContain("Rebuilding this context review");
    expect(button().disabled).toBe(true);
    await act(() => button().click());
    expect(c.reviewRunAgain).toHaveBeenCalledExactlyOnceWith(first);

    await act(async () => { finishFirst(); });
    expect(root.textContent).not.toContain("Rebuilding this context review");
    expect(button().disabled).toBe(false);
    await act(() => button().click());
    expect(c.reviewRunAgain).toHaveBeenCalledTimes(2);
    expect(button().disabled).toBe(true);

    await act(() => view(next));
    expect(root.textContent).not.toContain("Rebuilding this context review");
    expect(button().disabled).toBe(false);
    await act(async () => { finishSecond(); });
    await act(() => button().click());
    expect(c.reviewRunAgain).toHaveBeenLastCalledWith(next);
    expect(c.reviewRunAgain).toHaveBeenCalledTimes(3);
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

  it("keeps the newest context review when an earlier preview arrives late", async () => {
    const p = agentsHost({ current: "ALPHA-RULES" });
    const { h, sent } = fakeHost(p, conv, [brief]);
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const list = vi.spyOn(p, "listTools").mockImplementationOnce(async () => { await held; return p.actions; });
    const pending = reviews.openReview(h, "Earlier draft");
    try {
      await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(1));
      await reviews.openReview(h, "Replacement draft");
    } finally {
      release();
      await pending;
    }
    expect(h.state.contextReview?.text).toBe("Replacement draft");
    h.set({ contextReview: undefined });
    await reviews.restoreReview(h, "c1");
    expect(h.state.contextReview?.text).toBe("Replacement draft");
    expect(sent).toHaveLength(0);
  });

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

  it("keeps a replacement saved review when the earlier Launch settles", async () => {
    const p = agentsHost({ current: "ALPHA-RULES" });
    const { h, sent } = fakeHost(p, conv);
    const confirm = h.sendReviewed;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    h.sendReviewed = async (...args) => { await held; return confirm(...args); };
    await reviews.openReview(h, "Original narrower review");
    const launch = reviews.launchReview(h);
    const duplicate = reviews.launchReview(h);
    await reviews.openReview(h, "New review with different text");
    release();
    expect(await launch).toBe(true);
    expect(await duplicate).toBe(false);
    expect(sent.map(x => x.text)).toEqual(["Original narrower review"]);
    h.set({ contextReview: undefined });
    await reviews.restoreReview(h, "c1");
    expect(h.state.contextReview?.text).toBe("New review with different text");
  });

  it("Cancel closes this context review without deleting another view's newer saved draft", async () => {
    const p = agentsHost({ current: "ALPHA-RULES" });
    const { h, sent } = fakeHost(p, conv);
    const { h: other } = fakeHost(p, conv);
    await reviews.openReview(h, "Earlier private draft");
    await reviews.openReview(other, "Newer private draft");
    await reviews.discardReview(h);
    expect(h.state.contextReview).toBeUndefined();
    expect(sent).toHaveLength(0);
    await reviews.restoreReview(h, "c1");
    expect(h.state.contextReview?.text).toBe("Newer private draft");
    await reviews.discardReview(h);
    other.set({ contextReview: undefined });
    await reviews.restoreReview(other, "c1");
    expect(other.state.contextReview).toBeUndefined();
  });

  it("Cancel forgets the exact saved review after Review again cannot refresh it", async () => {
    const p = agentsHost({ current: "ALPHA-RULES" });
    const { h, sent } = fakeHost(p, conv);
    await reviews.openReview(h, "Private context draft to cancel");
    vi.spyOn(h, "runOptions").mockImplementationOnce(() => { throw new Error("Fixture preview refused"); });
    await reviews.refreshReview(h);
    expect(h.state.contextReview?.error).toContain("Fixture preview refused");
    await reviews.discardReview(h);
    await reviews.restoreReview(h, "c1");
    expect(h.state.contextReview).toBeUndefined();
    expect(sent).toEqual([]);
  });

  it("Cancel still forgets the exact saved review after its recheck fails", async () => {
    const p = agentsHost({ current: "ALPHA-RULES" });
    const { h } = fakeHost(p, conv);
    await reviews.openReview(h, "Private draft to forget");
    h.set({ contextReview: undefined });
    vi.spyOn(h, "runOptions").mockImplementationOnce(() => { throw new Error("Fixture recheck refused"); });
    await reviews.restoreReview(h, "c1");
    expect(h.state.contextReview?.error).toContain("Fixture recheck refused");
    await reviews.discardReview(h);
    await reviews.restoreReview(h, "c1");
    expect(h.state.contextReview).toBeUndefined();
  });

  it.each(["same context", "changed context"] as const)("retries a failed saved Agent context check without writing or launching: %s", async outcome => {
    const body = { current: "ALPHA-RULES" };
    const p = agentsHost(body);
    const { h, sent } = fakeHost(p, conv, [brief]);
    const c = {
      launchReview: (policy?: ContextReview["onProblem"], expected?: ContextReviewState) => reviews.launchReview(h, policy, expected),
      refreshReview: (expected?: ContextReviewState) => reviews.refreshReview(h, expected),
    };
    const show = () => render(<ContextReviewPanel c={c as never} s={h.state} />, root);
    const control = (label: string) => need([...root.querySelectorAll("button")].find(b => b.textContent === label), label);
    await reviews.openReview(h, "A saved private request");
    const original = need(h.state.contextReview, "original review");
    const drop = need(original.preview.items.find(x => x.kind === "attachment"), "attachment").id;
    await reviews.toggleItem(h, drop);
    h.set({ contextReview: undefined });
    vi.spyOn(h, "runOptions").mockImplementationOnce(() => { throw Error("Fixture context check unavailable."); });
    await reviews.restoreReview(h, conv.id);
    const failed = need(h.state.contextReview, "failed restored review");
    expect(failed.error).toContain("Fixture context check unavailable");
    await act(show);
    const retry = control("Retry saved context check");
    expect(control("Launch").disabled).toBe(true);
    expect(root.querySelector('[aria-label="Items"]')).toBeNull();
    const save = vi.spyOn(p.store, "set");
    const swap = vi.spyOn(p.store, "compareExchange");
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const tools = vi.spyOn(p, "listTools").mockImplementationOnce(async () => { await held; return p.actions; });
    if (outcome === "changed context") body.current = "NEW-RULES";
    try {
      await act(() => { retry.click(); retry.click(); });
      await vi.waitFor(() => expect(tools).toHaveBeenCalledTimes(1));
      expect(root.textContent).toContain("Checking saved context…");
      expect(control("Launch").disabled).toBe(true);
      expect(h.state.contextReview).toBe(failed);
      expect(sent).toEqual([]);
    } finally { release(); }
    await vi.waitFor(() => expect(h.state.contextReview?.recheck?.clean).toBe(outcome === "same context"));
    await act(show);
    const recovered = need(h.state.contextReview, "recovered review");
    expect(recovered.text).toBe(original.text);
    expect(recovered.attachments).toEqual([brief]);
    expect(recovered.removed).toEqual([drop]);
    expect(recovered.preview).toEqual(original.preview);
    expect(save).not.toHaveBeenCalled();
    expect(swap).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
    expect(control("Launch").disabled).toBe(outcome === "changed context");
    if (outcome === "changed context") {
      expect(root.textContent).toContain("Changed since review");
      expect(control("Review again").disabled).toBe(false);
    }
  });

  it.each(["edit", "refresh"] as const)("does not start another launch by trying to %s the same context review while Launch is pending", async (action) => {
    const p = agentsHost({ current: "ALPHA-RULES" });
    const { h } = fakeHost(p, conv, [brief]);
    await reviews.openReview(h, "One review request");
    const original = need(h.state.contextReview, "original review");
    const item = need(original.preview.items.find(x => x.kind === "attachment"), "review attachment");
    let release!: (accepted: boolean) => void;
    const held = new Promise<boolean>(resolve => { release = resolve; });
    const send = vi.spyOn(h, "sendReviewed").mockImplementation(() => held);
    const first = reviews.launchReview(h, undefined, original);
    try {
      if (action === "edit") await reviews.toggleItem(h, item.id, original);
      else await reviews.refreshReview(h, original);
      const latest = need(h.state.contextReview, "visible review");
      const second = reviews.launchReview(h, undefined, latest);
      expect(send).toHaveBeenCalledTimes(1);
      expect(latest).toBe(original);
      release(false);
      expect(await second).toBe(false);
    } finally { release(false); await first; }
    await reviews.toggleItem(h, item.id, original);
    expect(h.state.contextReview?.removed).toEqual([item.id]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("preserves the saved review if a cancel arrives while the same launch is unresolved", async () => {
    const p = agentsHost({ current: "ALPHA-RULES" });
    const { h, sent } = fakeHost(p, conv);
    await reviews.openReview(h, "Review this exact pending launch");
    const original = need(h.state.contextReview, "original review");
    let finish!: (accepted: boolean) => void;
    const held = new Promise<boolean>(resolve => { finish = resolve; });
    const send = vi.spyOn(h, "sendReviewed").mockReturnValue(held);
    const swap = vi.spyOn(p.store, "compareExchange");
    const launch = reviews.launchReview(h, undefined, original);
    try {
      expect(send).toHaveBeenCalledTimes(1);
      await reviews.discardReview(h, original);
      expect(h.state.contextReview).toBe(original);
      expect(swap).not.toHaveBeenCalled();
      expect(sent).toEqual([]);
    } finally { finish(false); await launch; }
    await reviews.discardReview(h, original);
    expect(h.state.contextReview).toBeUndefined();
    expect(swap).toHaveBeenCalledTimes(1);
  });

  it("does not delete a newer review saved by another view while Launch is pending", async () => {
    const p = agentsHost({ current: "ALPHA-RULES" });
    const { h } = fakeHost(p, conv);
    const { h: other } = fakeHost(p, conv);
    let release!: (accepted: boolean) => void;
    h.sendReviewed = () => new Promise<boolean>(resolve => { release = resolve; });
    await reviews.openReview(h, "Original review from this view");
    const launch = reviews.launchReview(h);
    await reviews.openReview(other, "Another view's private review");
    release(true);
    expect(await launch).toBe(true);
    expect(h.state.contextReview).toBeUndefined();
    await reviews.restoreReview(h, "c1");
    expect(h.state.contextReview?.text).toBe("Another view's private review");
  });

  it.each(["edit", "close"])("does not overwrite a pending review refresh after the person chooses to %s", async (change) => {
    const p = agentsHost({ current: "ALPHA-RULES" });
    const { h, sent } = fakeHost(p, conv, [brief]);
    await reviews.openReview(h, "Review this task");
    const r = h.state.contextReview!;
    const item = r.preview.items.find(x => x.kind === "attachment")!;
    const invoke = p.invokeImpl;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    p.invokeImpl = async (...args) => { await held; return invoke(...args); };
    const refreshing = reviews.refreshReview(h);
    if (change === "edit") await reviews.toggleItem(h, item.id);
    else await reviews.discardReview(h);
    release();
    await refreshing;
    if (change === "edit") expect(h.state.contextReview?.removed).toEqual([item.id]);
    else expect(h.state.contextReview).toBeUndefined();
    h.set({ contextReview: undefined });
    await reviews.restoreReview(h, "c1");
    if (change === "edit") expect(h.state.contextReview?.removed).toEqual([item.id]);
    else expect(h.state.contextReview).toBeUndefined();
    expect(sent).toHaveLength(0);
  });

  it("only checks the same Agent context review once while Review again is pending", async () => {
    const p = agentsHost({ current: "ALPHA-RULES" });
    const { h, sent } = fakeHost(p, conv);
    await reviews.openReview(h, "Review exactly this message");
    const original = need(h.state.contextReview, "original review");
    let release = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    const tools = vi.spyOn(p, "listTools").mockImplementation(async () => { await held; return p.actions; });

    const first = reviews.refreshReview(h, original);
    const second = reviews.refreshReview(h, original);
    try {
      await vi.waitFor(() => expect(tools).toHaveBeenCalled());
      expect(tools).toHaveBeenCalledTimes(1);
      expect(h.state.contextReview).toBe(original);
    } finally { release(); await Promise.all([first, second]); }

    const refreshed = need(h.state.contextReview, "refreshed review");
    expect(refreshed).not.toBe(original);
    expect(refreshed.text).toBe(original.text);
    await reviews.refreshReview(h, refreshed);
    expect(tools).toHaveBeenCalledTimes(2);
    expect(sent).toEqual([]);
  });

  it("does not put an old refresh error onto a newer context review", async () => {
    const p = agentsHost({ current: "ALPHA-RULES" });
    const { h } = fakeHost(p, conv);
    await reviews.openReview(h, "Original review");
    let refuse!: () => void;
    const held = new Promise<void>((_, reject) => { refuse = () => reject(new Error("Fixture write refused")); });
    void held.catch(() => {});
    vi.spyOn(p.store, "set").mockImplementationOnce(() => held);
    const refreshing = reviews.refreshReview(h);
    await vi.waitFor(() => expect(p.store.set).toHaveBeenCalledTimes(1));
    await reviews.openReview(h, "Replacement review");
    refuse();
    await refreshing;
    expect(h.state.contextReview?.text).toBe("Replacement review");
    expect(h.state.contextReview?.error).toBeUndefined();
    expect(p.store.set).toHaveBeenCalledTimes(2);
  });

  it("old Agent review controls neither start nor cancel the replacement review before repaint", async () => {
    const p = agentsHost({ current: "ALPHA-RULES" });
    const { h, sent } = fakeHost(p, conv, [brief]);
    const c = {
      launchReview: (policy?: ContextReview["onProblem"], expected?: ContextReviewState) => reviews.launchReview(h, policy, expected),
      discardReview: (expected?: ContextReviewState) => reviews.discardReview(h, expected),
    };
    const launched = vi.fn();
    const show = () => render(<ContextReviewPanel c={c as never} s={h.state} onLaunched={launched} />, root);
    const control = (label: string) => need([...root.querySelectorAll("button")].find(b => b.textContent === label), label);
    await reviews.openReview(h, "Original request");
    await act(show);
    const oldLaunch = control("Launch");
    const oldCancel = control("Cancel review");
    await reviews.openReview(h, "Replacement request");
    await act(async () => {
      oldLaunch.click();
      oldCancel.click();
      await Promise.resolve();
    });
    expect(sent).toEqual([]);
    expect(launched).not.toHaveBeenCalled();
    expect(h.state.contextReview?.text).toBe("Replacement request");
    await act(show);
    await act(async () => { control("Launch").click(); await Promise.resolve(); });
    await vi.waitFor(() => expect(launched).toHaveBeenCalledExactlyOnceWith("Replacement request"));
    expect(sent.map(run => run.text)).toEqual(["Replacement request"]);
  });

  it("old Agent review controls cannot remove an item or recheck the replacement draft", async () => {
    const p = agentsHost({ current: "ALPHA-RULES" });
    const { h, sent } = fakeHost(p, conv, [brief]);
    const c = {
      toggleReviewItem: (id: string, expected?: ContextReviewState) => reviews.toggleItem(h, id, expected),
      refreshReview: (expected?: ContextReviewState) => reviews.refreshReview(h, expected),
    };
    const show = () => render(<ContextReviewPanel c={c as never} s={h.state} />, root);
    const control = (label: string) => need([...root.querySelectorAll("button")].find(b => b.textContent === label), label);
    await reviews.openReview(h, "Original request");
    const original = need(h.state.contextReview, "original review");
    h.set({ contextReview: { ...original, recheck: { clean: false, items: original.preview.items.map(item => ({ item, state: "changed", removed: false })), scopeChanged: false, destinationChanged: false } } });
    await act(show);
    const oldRemove = control("Remove");
    const oldRefresh = control("Review again");
    await reviews.openReview(h, "Replacement request");
    const replacement = need(h.state.contextReview, "replacement review");
    const options = vi.spyOn(h, "runOptions");
    await act(async () => {
      oldRemove.click();
      oldRefresh.click();
      await Promise.resolve();
    });
    expect(h.state.contextReview).toBe(replacement);
    expect(h.state.contextReview?.removed).toEqual([]);
    expect(options).not.toHaveBeenCalled();
    await act(show);
    await act(async () => { control("Remove").click(); });
    expect(h.state.contextReview?.removed).toHaveLength(1);
    expect(sent).toEqual([]);
  });

  it("an older context restore does not replace a freshly opened review of the same chat", async () => {
    const p = agentsHost({ current: "ALPHA-RULES" });
    const { h, sent } = fakeHost(p, conv);
    await reviews.openReview(h, "Saved earlier review");
    h.set({ contextReview: undefined });
    let release = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    const list = vi.spyOn(p, "listTools").mockImplementationOnce(async () => { await held; return p.actions; });
    const restoring = reviews.restoreReview(h, "c1");
    try {
      await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(1));
      await reviews.openReview(h, "New deliberate review");
    } finally {
      release();
      await restoring;
    }
    expect(h.state.contextReview?.text).toBe("New deliberate review");
    expect(sent).toEqual([]);
    h.set({ contextReview: undefined });
    await reviews.restoreReview(h, "c1");
    expect(h.state.contextReview?.text).toBe("New deliberate review");
  });

  it("a blocked run's delayed review does not replace a newer context review", async () => {
    const p = agentsHost({ current: "ALPHA-RULES" });
    const { h, sent } = fakeHost(p, conv, [brief]);
    const blocked = { conversationId: conv.id, startedAt: 2, prompt: "Previously blocked request" } as Run;
    let release = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    const tools = vi.spyOn(p, "listTools").mockImplementationOnce(async () => { await held; return p.actions; });
    const retry = reviews.reviewRunAgain(h, blocked);
    try {
      await vi.waitFor(() => expect(tools).toHaveBeenCalledTimes(1));
      await reviews.openReview(h, "New context request");
    } finally {
      release();
      await retry;
    }
    expect(h.state.contextReview?.text).toBe("New context request");
    h.set({ contextReview: undefined });
    await reviews.restoreReview(h, conv.id);
    expect(h.state.contextReview?.text).toBe("New context request");
    expect(sent).toEqual([]);
  });

  it("reviews the blocked turn's own message even when a newer message has the same timestamp", async () => {
    const p = agentsHost({ current: "ALPHA-RULES" });
    const blocked = { id: "blocked-run", conversationId: conv.id, startedAt: 10, prompt: "Stored original" } as Run;
    const withTurns: Conversation = { ...conv, items: [
      { kind: "user", id: "original", at: 10, text: "Review this original message" },
      { kind: "run", id: "blocked-row", at: 10, runId: blocked.id },
      { kind: "user", id: "later", at: 10, text: "Different newer message" },
    ] };
    const { h, sent } = fakeHost(p, withTurns);
    await reviews.reviewRunAgain(h, blocked);
    expect(h.state.contextReview?.text).toBe("Review this original message");
    expect(sent).toEqual([]);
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

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

describe("context review sizes", () => {
  it("says each size as measured, in bytes, KB or MB", () => {
    expect(sizeText(10)).toBe("10 B");
    expect(sizeText(9318)).toBe("9.1 KB");
    expect(sizeText(20 * 1024)).toBe("20 KB");
    expect(sizeText(3 * 1024 * 1024)).toBe("3.0 MB");
  });
});
