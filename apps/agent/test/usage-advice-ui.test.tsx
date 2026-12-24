// @vitest-environment happy-dom
// The advice under the Tasks page's last 7 days: each suggestion opens its place, and asking the Agent only fills the box.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UsageAdvice } from "../src/core/usage-advice";
import { Tasks } from "../src/ui/Tasks";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

const ADVICE: UsageAdvice = {
  tokens: 400_000, runs: 30, usd: 1, growth: 2.5,
  parts: [{ id: "b", name: "Digest", kind: "bot", tokens: 300_000, runs: 20, share: 0.75 }],
  tips: [
    { id: "bot_checks", title: "Digest ran 20 times on its own", why: "It used 75% of the week.", action: "Open its settings", target: { kind: "bot", id: "b" }, tokens: 300_000 },
    { id: "wasted", title: "4 runs that failed used 20%", why: "Issues groups them.", action: "Open Issues", target: { kind: "issues" }, tokens: 80_000 },
  ],
};

async function draw(advice?: UsageAdvice, opens = true) {
  const state = {
    tasks: { loaded: true, runs: [], queued: [], days: [{ day: "2026-12-23", runs: 1, tokens: 1 }], totals: { runs: 1, input: 1, output: 1 }, pausing: [], ...(advice ? { advice } : {}) },
    slots: { limit: 2, running: 0, queued: 0 }, sessions: {}, session: { running: false, queue: [] }, runs: {}, convs: [], queueRemoved: [], conv: undefined as undefined | { id: string },
  };
  const c = { state, mini: { context: { workspace: "local:w" } }, subscribe: () => () => {}, watchTasks: () => () => {}, ownsWaiting: () => false, canRemoveWaiting: () => false, canUndoRemoveWaiting: () => false,
    open: vi.fn(async (id: string) => { if (opens) state.conv = { id }; }), openBotStudio: vi.fn(), toggleInspector: vi.fn(), askAboutUsage: vi.fn(), newChat: vi.fn() };
  const onOpenChat = vi.fn();
  await act(async () => { render(<Tasks c={c as never} onOpenChat={onOpenChat} />, root); });
  const press = async (label: string) => { 
    const b = [...root.querySelectorAll("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent)?.startsWith(label));
    if (!b) throw new Error(`No button "${label}"`);
    await act(async () => { b.click(); });
  };
  return { c, onOpenChat, press };
}

describe("usage advice", () => {
  it("is not there in a light week", async () => {
    await draw();
    expect(root.textContent).not.toContain("Most went to");
  });

  it("opens a bot's settings, and Issues", async () => {
    const { c, onOpenChat, press } = await draw(ADVICE);
    expect(root.textContent).toContain("2.5 times the week before. Most went to Digest (75%).");
    await press("Open its settings");
    expect(c.openBotStudio).toHaveBeenCalledWith("b");
    await press("Open Issues");
    expect(c.toggleInspector).toHaveBeenCalledWith(true, "issues");
    expect(onOpenChat).toHaveBeenCalledTimes(2);
  });

  it("stays on the page when the bot could not be opened", async () => {
    const { c, onOpenChat, press } = await draw(ADVICE, false);
    await press("Open its settings");
    expect(c.openBotStudio).not.toHaveBeenCalled();
    expect(onOpenChat).not.toHaveBeenCalled();
  });

  it("opens a long chat at its memory", async () => {
    const { c, press } = await draw({ ...ADVICE, tips: [{ id: "long_chat", title: "Trip has grown long", why: "", action: "Open the chat", target: { kind: "chat", id: "t" }, tokens: 1 }] });
    await press("Open the chat");
    expect(c.toggleInspector).toHaveBeenCalledWith(true, "context");
  });

  it("asks the Agent in a new chat", async () => {
    const { c, press } = await draw(ADVICE);
    await press("Ask the Agent");
    expect(c.askAboutUsage).toHaveBeenCalled();
  });
});
