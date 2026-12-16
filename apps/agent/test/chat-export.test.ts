// A chat as a Markdown file: the pure text (core/chat-export.ts) and the worker action that hands it to another app or
// agent (`agent.chat.export.v1`). The chat's menu row is tested in a DOM in chat-export-ui.test.tsx.
import { describe, expect, it } from "vitest";
import { chatExportDate, chatMarkdown, exportFileName } from "../src/core/chat-export";
import type { Conversation, ConvItem, Run, Step } from "../src/core/types";
import manifest from "../manifest.json";
import worker from "../src/worker";

const DEC_16 = Date.UTC(2026, 11, 16, 9, 30);
const DAY = 24 * 60 * 60_000;

const user = (id: string, text: string, attachments?: Extract<ConvItem, { kind: "user" }>["attachments"]): ConvItem => ({ kind: "user", id, text, at: DEC_16, ...(attachments ? { attachments } : {}) });
const runItem = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: DEC_16 });
const step = (id: string, o: Partial<Step>): Step => ({ id, kind: "tool", title: id, status: "ok", startedAt: 1, endedAt: 2, ...o });
const run = (id: string, text: string, o: Partial<Run> = {}): Run => ({
  id, conversationId: "c1", title: "Trip", prompt: "p", status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps: [], segments: [{ type: "text", text }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
const chat = (o: Partial<Conversation> = {}): Conversation => ({
  id: "c1", title: "Trip plan", createdAt: DEC_16, updatedAt: DEC_16,
  items: [
    user("u1", "Plan the trip", [{ kind: "file", label: "itinerary.pdf" }, { kind: "image", label: "map.png", mediaType: "image/png", data: "AAAA" }]),
    runItem("i1", "r1"),
    user("u2", "Thanks"),
    runItem("i2", "r2"),
  ],
  history: [], lastRunId: "r2", lastStatus: "done", ...o,
});
const runs = {
  r1: run("r1", "Nothing is booked yet.", {
    steps: [
      step("s1", { title: "Search flights", action: "browser.search.v1", summary: "3 results" }),
      step("s2", { title: "Save a note", action: "notes.create.v1", status: "error", error: "Storage is full" }),
      step("m1", { kind: "model", title: "Thinking" }),
    ],
  }),
  r2: run("r2", "You are welcome."),
};

describe("Export a chat as Markdown", () => {
  it("exports a chat as Markdown: title, date, each turn with who said it, tool calls as short summaries, attachments by name", () => {
    expect(chatMarkdown(chat(), runs, { steps: true, date: true, tzOffsetMinutes: 0 })).toBe([
      "# Trip plan",
      "_16 December 2026_",
      "## You\n\nPlan the trip\n\n_Attached: itinerary.pdf, map.png_",
      "## Agent",
      "<details><summary>2 actions</summary>",
      "- [x] Search flights `browser.search` — 3 results\n- [!] Save a note `notes.create` — failed: Storage is full",
      "</details>",
      "Nothing is booked yet.",
      "## You\n\nThanks",
      "## Agent\n\nYou are welcome.",
    ].map((part) => `${part}\n`).join("\n"));
  });

  it("never puts an attachment's contents in the file, only its name", () => {
    const md = chatMarkdown(chat(), runs, { steps: true, date: true, tzOffsetMinutes: 0 });
    expect(md).not.toContain("AAAA");
    expect(md).not.toContain("image/png");
  });

  it("says both days when the chat went on past the day it started, in the reader's time zone", () => {
    expect(chatExportDate({ createdAt: DEC_16, updatedAt: DEC_16 + 2 * DAY }, 0)).toBe("16 December 2026 to 18 December 2026");
    // 23:30 UTC on the 16th is already the 17th one hour east.
    expect(chatExportDate({ createdAt: Date.UTC(2026, 11, 16, 23, 30), updatedAt: Date.UTC(2026, 11, 16, 23, 40) }, 60)).toBe("17 December 2026");
    expect(chatExportDate({ createdAt: Number.NaN, updatedAt: Number.NaN }, 0)).toBe("");
  });

  it("names a bot by its name, keeps a title on one line, and leaves the short copy as it was", () => {
    const bot = chatMarkdown(chat({ title: "Orion\nthe  scout", bot: true }), runs, { date: true, tzOffsetMinutes: 0 });
    expect(bot.startsWith("# Orion the scout\n\n_16 December 2026_\n\n## You\n\nPlan the trip\n\n## Orion the scout\n\nNothing is booked yet.")).toBe(true);
    expect(chatMarkdown(chat(), runs)).toBe("# Trip plan\n\n## You\n\nPlan the trip\n\n## Agent\n\nNothing is booked yet.\n\n## You\n\nThanks\n\n## Agent\n\nYou are welcome.\n");
    expect(chatMarkdown(undefined, {})).toBe("");
    expect(exportFileName("Trip plan: Lisbon & Porto")).toBe("trip-plan-lisbon-porto.md");
    expect(exportFileName("///")).toBe("chat.md");
  });
});

// ---------------------------------------------------------------------------------------------------------------- worker

function fakeCtx(kv = new Map<string, unknown>()) {
  const ctx = {
    actor: { kind: "user" as const },
    context: { workspace: "local:ws_1" },
    settings: {},
    log() {},
    async invoke() { throw new Error("not used"); },
    async cap(cap: string, op: string, args: { key: string; value?: unknown } = { key: "" }) {
      if (cap === "storage.kv" && op === "get") return { value: kv.has(args.key) ? JSON.parse(JSON.stringify(kv.get(args.key))) : undefined };
      throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
    },
  };
  return { ctx, kv };
}

describe("agent.chat.export.v1", () => {
  const seeded = () => {
    const { ctx, kv } = fakeCtx();
    kv.set("conv:c1", chat());
    kv.set("run:r1", runs.r1);
    kv.set("run:r2", runs.r2);
    return { ctx, kv };
  };

  it("returns the chat as Markdown with a file name, and changes nothing", async () => {
    const { ctx, kv } = seeded();
    const before = JSON.stringify([...kv]);
    const out = await worker["agent.chat.export.v1"]({ conversationId: "c1", tzOffsetMinutes: 0 }, ctx as never);
    expect(out).toEqual({
      conversationId: "c1", title: "Trip plan", fileName: "trip-plan.md", messages: 2, answers: 2,
      markdown: chatMarkdown(chat(), runs, { steps: true, date: true, tzOffsetMinutes: 0 }),
    });
    expect(out.markdown).toContain("- [x] Search flights `browser.search` — 3 results");
    expect(JSON.stringify([...kv])).toBe(before);
  });

  it("leaves the tool calls out when asked to", async () => {
    const { ctx } = seeded();
    const out = await worker["agent.chat.export.v1"]({ conversationId: "c1", steps: false, tzOffsetMinutes: 0 }, ctx as never);
    expect(out.markdown).not.toContain("<details>");
    expect(out.markdown).toContain("_16 December 2026_");
    expect(out.markdown).toContain("Nothing is booked yet.");
  });

  it("refuses a missing chat and bad input in plain words", async () => {
    const { ctx } = seeded();
    await expect(worker["agent.chat.export.v1"]({ conversationId: "missing" }, ctx as never)).rejects.toMatchObject({ code: "not_found", message: "That chat does not exist." });
    await expect(worker["agent.chat.export.v1"]({ conversationId: "" }, ctx as never)).rejects.toMatchObject({ code: "invalid_input", message: "conversationId is required" });
    await expect(worker["agent.chat.export.v1"]({ conversationId: "c1", steps: "yes" as never }, ctx as never)).rejects.toMatchObject({ code: "invalid_input", message: "steps must be true or false" });
    await expect(worker["agent.chat.export.v1"]({ conversationId: "c1", tzOffsetMinutes: 5000 }, ctx as never)).rejects.toMatchObject({ code: "invalid_input", message: "tzOffsetMinutes must be a whole number of minutes between -840 and 840" });
  });

  it("is declared in the manifest as a read that asks for the chat", () => {
    const a = (manifest as { actions: { id: string; sideEffect?: string; handler?: string; input?: { required?: string[] } }[] }).actions.find((x) => x.id === "agent.chat.export.v1");
    expect(a).toMatchObject({ sideEffect: "none", handler: "worker", input: { required: ["conversationId"] } });
  });
});
