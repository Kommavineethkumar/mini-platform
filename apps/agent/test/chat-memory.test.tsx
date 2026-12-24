// @vitest-environment happy-dom
// The meter in the message box and the first part of the details' Context tab (ui/ChatMemory.tsx): what fills a chat's memory,
// in plain words, and a press for each way to save. A press on the meter shows; it changes nothing by itself.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WasteReport } from "../src/core/session-waste";
import type { Run } from "../src/core/types";
import { MemorySection, fillStory } from "../src/ui/ChatMemory";
import { ContextMeter } from "../src/ui/Composer";
import { Controller } from "../src/ui/controller";
import { fillRows, pieceName, roomOf, roomWords, waysLine, wayWords } from "../src/ui/memoryWords";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

const BREAKDOWN = { system: 5000, tools: 9000, memory: 500, pinned: 0, history: 20_000, toolResults: 15_500 };
const REPORT: WasteReport = {
  tokens: 400_000, calls: 12,
  found: [
    { kind: "old_results", tokens: 12_000, share: 0.24, of: "memory", basis: "estimated", count: 3, fix: { kind: "shorten", ids: ["a", "b"] } },
    { kind: "cold", tokens: 60_000, share: 0.15, of: "chat", basis: "measured", count: 2, breaks: 2, switches: 0, usd: 0.108, fix: { kind: "summarize" } },
    { kind: "thinking", tokens: 6000, share: 0.8, of: "chat", basis: "measured", count: 4, fix: { kind: "effort" } },
    { kind: "failed_answers", tokens: 9000, share: 0.02, of: "chat", basis: "measured", count: 1, fix: { kind: "run", runId: "r9" } },
  ],
};
const longPage = "x".repeat(20_000);
const HISTORY = [
  { role: "user", content: "q" }, { role: "assistant", content: [{ type: "tool_use", id: "a", name: "browser_read__v1", input: {} }] },
  { role: "user", content: [{ type: "tool_result", toolUseId: "a", content: longPage }] },
  { role: "user", content: "next" }, { role: "assistant", content: [{ type: "tool_use", id: "b", name: "files_read__v1", input: {} }] },
  { role: "user", content: [{ type: "tool_result", toolUseId: "b", content: longPage }] }, { role: "assistant", content: "ok" },
];

function fake(o: { near?: boolean; running?: boolean; ways?: WasteReport; meter?: object | null; runs?: Record<string, unknown> } = {}) {
  const state = {
    conv: { id: "c", items: [{ kind: "run", id: "i", at: 1, runId: "r1" }], history: HISTORY, context: { used: 50_000, at: 1, breakdown: BREAKDOWN } },
    runs: o.runs ?? {}, session: { running: !!o.running, queue: [] }, compacting: false,
  };
  const c = {
    state, mini: {}, contextMeter: () => (o.meter === null ? undefined : { used: 50_000, window: 200_000, ratio: o.near ? 0.8 : 0.25, estimated: false, near: !!o.near, breakdown: BREAKDOWN, ...o.meter }),
    waysToSave: vi.fn(() => o.ways), compact: vi.fn(async () => {}), shortenResults: vi.fn(async () => {}), lowerEffort: vi.fn(), toggleInspector: vi.fn(), compactsItself: () => true,
  };
  return { c, s: state };
}
const press = (label: string) => act(async () => {
  const b = [...root.querySelectorAll("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent ?? "").startsWith(label));
  if (!b) throw new Error(`No button "${label}" in ${root.textContent}`);
  b.click();
});
const meter = async (o: Parameters<typeof fake>[0] = {}) => { const f = fake(o); await act(async () => { render(<ContextMeter c={f.c as never} s={f.s as never} />, root); }); return f; };
const section = async (o: Parameters<typeof fake>[0] = {}) => { const f = fake(o); await act(async () => { render(<MemorySection c={f.c as never} s={f.s as never} />, root); }); return f; };

describe("the meter", () => {
  it("opens an explanation, and does not summarize on the first press", async () => {
    const { c } = await meter({ ways: REPORT });
    const b = root.querySelector("button")!;
    expect(b.getAttribute("aria-label")).toBe("Conversation memory 25% full. See what fills it");
    await press("Conversation memory");
    expect(c.compact).not.toHaveBeenCalled();
    const pop = root.querySelector('[role="dialog"]')!;
    expect(pop.textContent).toContain("Conversation memory: 25% fullPlenty of room left.");
    expect([...pop.querySelectorAll(".mem-parts li")].map((x) => x.textContent)).toEqual(["Your conversation40%", "What tools brought back31%", "Tools it can use18%"]);
    // No token counts in front of the person here: they are in the titles and the details.
    expect(pop.textContent).not.toMatch(/token/i);
    await press("Summarise older messages");
    expect(c.compact).toHaveBeenCalledTimes(1);
    expect(root.querySelector('[role="dialog"]')).toBeNull();
  });

  it("leads to the details, from the ways to save too", async () => {
    const { c } = await meter({ ways: REPORT });
    await press("Conversation memory");
    await press("4 ways to save in this chat");
    expect(c.toggleInspector).toHaveBeenCalledWith(true, "context");
  });

  it("opens the details in place in the side panel, which has none beside it", async () => {
    const f = fake({ ways: REPORT });
    await act(async () => { render(<ContextMeter c={f.c as never} s={f.s as never} inPlace />, root); });
    await press("Conversation memory");
    await press("4 ways to save in this chat");
    expect(f.c.toggleInspector).not.toHaveBeenCalled();
    await press("Shorten them");
    expect(f.c.shortenResults).toHaveBeenCalledWith(["a", "b"]);
    expect(root.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it("while the Agent works it still explains, but cannot summarize", async () => {
    const { c } = await meter({ running: true, ways: REPORT });
    await press("Conversation memory");
    expect([...root.querySelectorAll("button")].find((x) => x.textContent === "Summarise older messages")!.disabled).toBe(true);
    expect(c.waysToSave).not.toHaveBeenCalled();
  });

  it("is not there without a known size", async () => {
    await meter({ meter: null });
    expect(root.innerHTML).toBe("");
  });
});

describe("the details", () => {
  it("offers each fix, three at a time", async () => {
    const { c } = await section({ ways: REPORT });
    expect(root.querySelectorAll('[aria-label="Ways to save in this chat"] > li')).toHaveLength(3);
    await press("Shorten them");
    expect(c.shortenResults).toHaveBeenCalledWith(["a", "b"]);
    await press("Summarise older messages: It read the whole chat again");
    expect(c.compact).toHaveBeenCalledTimes(1);
    await press("Use less effort");
    expect(c.lowerEffort).toHaveBeenCalledTimes(1);
    expect(root.querySelector('[aria-label="More ways to save"]')!.textContent).toContain("1 answer failed");
  });

  it("says when nothing is wasted, and nothing at all in a small chat", async () => {
    await section({ ways: { tokens: 50_000, calls: 3, found: [] } });
    expect(root.textContent).toContain("Nothing in this chat looks wasted.");
    await section();
    expect(root.textContent).not.toContain("Ways to save");
  });

  it("names the largest results by their step, and shortens one that is no longer in use", async () => {
    const { c } = await section({ runs: { r1: { id: "r1", steps: [{ id: "s", kind: "tool", toolUseId: "a", title: "Read page · example.com" }] } } });
    const rows = [...root.querySelectorAll(".mem-big li")].map((x) => x.textContent);
    expect(rows).toEqual(["Read page · example.com11%Shorten", "Read11%In use"]);
    await press("Shorten Read page · example.com");
    expect(c.shortenResults).toHaveBeenCalledWith(["a"]);
  });

  it("draws how it filled up from the calls the provider counted", async () => {
    const steps = [10_000, 60_000, 30_000].map((x, i) => ({ id: `m${i}`, kind: "model", title: "", startedAt: i, tokens: { inputTokens: x, outputTokens: 0 } }));
    await section({ runs: { r1: { id: "r1", steps } } });
    expect(root.textContent).toContain("From 5% to 15% over 3 calls to the model, 30% at its fullest.");
    expect(fillStory([{ provider: "acp_x", steps } as unknown as Run])).toEqual([]);
  });
});

describe("words", () => {
  it("gives shares that add up to 100", () => {
    const rows = fillRows({ system: 1, tools: 1, memory: 1, pinned: 0, history: 0, toolResults: 0 });
    expect(rows.map((r) => r.pct).reduce((a, b) => a + b)).toBe(100);
    expect(fillRows({ system: 0, tools: 0, memory: 0, pinned: 0, history: 0, toolResults: 0 })).toEqual([]);
  });
  it("says what to do only when there is something to do", () => {
    expect(roomWords(roomOf(0.1, false), true)).toBe("Plenty of room left.");
    expect(roomWords(roomOf(0.6, false), true)).toContain("Filling up");
    expect(roomWords(roomOf(0.8, true), true)).toContain("when you send");
    expect(roomWords(roomOf(0.8, true), false)).toContain("Summarise older messages");
    expect(waysLine(undefined)).toBe("");
    expect(waysLine({ ...REPORT, found: REPORT.found.slice(0, 1) })).toBe("1 way to save in this chat");
  });
  it("marks an estimate as one, and gives money only when it is measured", () => {
    const [old, cold] = REPORT.found.map(wayWords);
    expect(old.size).toBe("About 12k tokens · 24% of its memory · estimated");
    expect(cold.size).toBe("60k tokens · 15% of what this chat used · about $0.11");
    expect(cold.why).toContain("This happened 2 times, mostly after a break of 5 minutes or more.");
  });
  it("hides a card number in a step's name", () => {
    expect(pieceName({ id: "a" }, new Map([["a", { title: "Search · 4242 4242 4242 4242" } as never]]))).not.toContain("4242 4242 4242");
    expect(pieceName({ id: "a", tool: "web_page_read__v2" }, new Map())).toBe("Page read");
  });
});

describe("shortening from the view", () => {
  it("shortens the stored chat, keeps what the person sees, and says how full it is now", async () => {
    const kv = new Map<string, unknown>();
    const mini = {
      context: { workspace: "w" }, settings: {}, on: () => () => {},
      kv: { get: async (k: string) => structuredClone(kv.get(k)), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
      model: { models: async () => [{ id: "m1", provider: "p", default: true, contextWindow: 40_000 }] },
      cap: async (cap: string, op: string) => (cap === "storage.kv" && op === "compareExchange" ? Promise.reject(Object.assign(new Error("No such operation."), { code: "not_found" })) : cap === "actions.invoke" && op === "list" ? { actions: [] } : {}),
      capStream: async function* () { yield { type: "text", text: "Reply." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 20_000, outputTokens: 10 } }; },
      actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
    };
    const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
    await c.load({ openLast: false });
    await c.send("first");
    await c.session.idle();
    const id = c.state.conv!.id, stored = kv.get(`conv:${id}`) as { history: unknown[]; items: unknown[] };
    kv.set(`conv:${id}`, { ...stored, history: HISTORY });
    const items = structuredClone(stored.items);
    await c.shortenResults(["a"]);
    const after = kv.get(`conv:${id}`) as { history: { content: { content: string }[] }[]; items: unknown[] };
    expect(after.history[2].content[0].content.length).toBeLessThan(800);
    expect(after.history[5].content[0].content).toBe(longPage);
    expect(after.items).toEqual(items);
    expect(c.state.info).toMatch(/^Made room\. The memory is now about \d+% full\.$/);
    await c.shortenResults(["a"]);
    expect(c.state.info).toBe("There was nothing left to shorten.");
    c.dispose();
  });
});
