// @vitest-environment happy-dom
// Spending in the app: a row under the chat header's More… opens the page over the app's own stored runs, with the
// cost of an older list entry filled in from the run's record and "not recorded" where there is none.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { K } from "../src/core/store";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";
import { headerMoreNames, moreOn, moreRow, pickMore } from "./headerMore";

function stub() {
  const data = new Map<string, unknown>();
  const mini = {
    context: { workspace: "test" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", name: "Fake One", provider: "test", default: true }] },
    cap: async () => ({ actions: [] }),
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, data };
}
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  vi.restoreAllMocks();
});
const settle = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };

describe("Spending from the chat header", () => {
  it("is a row behind More… (not a daily row), opens the page, and reads the stored runs", async () => {
    const { mini, data } = stub();
    const now = Date.now();
    const entry = (id: string, o: Record<string, unknown> = {}) => ({ id, conversationId: "c1", title: "Plan the trip", status: "done", startedAt: now - 1000, endedAt: now, steps: 1, tokens: { inputTokens: 2000, outputTokens: 1000 }, origin: "ui", model: "test::fake", ...o });
    data.set(K.runIndex, [entry("new", { cost: { usd: 1.5, unpriced: false } }), entry("old"), entry("never")]);
    // An entry written before entries carried the cost: its record has it.
    data.set(K.run("old"), { ...entry("old"), steps: [], cost: { usd: 0.25, unpriced: false } });
    data.set(K.run("never"), { ...entry("never"), steps: [] });
    const c = new Controller(mini as never, init);
    controllers.push(c);
    await c.load();
    await act(() => render(<Chat c={c} />, root));
    await settle();

    // Closed, the menu's first level does not list it: it sits behind "More…".
    const more = root.querySelector<HTMLButtonElement>('header button[aria-label="More"]');
    await act(async () => { more?.click(); });
    expect(headerMoreNames()).not.toContain("Spending");
    expect(headerMoreNames().length).toBeLessThanOrEqual(10);
    expect(await moreRow("Spending")).toBeTruthy();

    await pickMore("Spending");
    await vi.waitFor(() => { expect(root.querySelector("[data-spend-total]")?.textContent).toBe("$1.75"); });
    expect(root.textContent).toContain("1 run has no recorded cost and is not in this sum.");
    expect(root.textContent).toContain("3 runs");
    expect(await moreOn("Spending")).toBe(true);

    const tab = [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "By model");
    await act(async () => { tab?.click(); });
    expect(root.querySelector("tbody tr")?.textContent).toContain("Fake One");
  });
});
