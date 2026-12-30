// A chat as a Markdown file: the pure text (core/chat-export.ts) and the worker action that hands it to another app or
// agent (`agent.chat.export.v1`). The chat's menu row is tested in a DOM in chat-export-ui.test.tsx.
import { describe, expect, it } from "vitest";
import { chatExportDate, chatMarkdown, exportFileName, runMarkdown } from "../src/core/chat-export";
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
    // A title in another script names its file too: each of these was "chat.md", or only its digits.
    expect(exportFileName("東京旅行の計画 2026")).toBe("東京旅行の計画-2026.md");
    expect(exportFileName("План поездки")).toBe("план-поездки.md");
    expect(exportFileName("यात्रा की योजना")).toBe("यात्रा-की-योजना.md");
    expect(exportFileName("서울 여행")).toBe("서울-여행.md");
    expect(exportFileName("Café Zoë")).toBe("cafe-zoe.md");
  });
});

describe("an export stays well-formed whatever one turn holds", () => {
  const note = (id: string, text: string): ConvItem => ({ kind: "note", id, text, at: DEC_16 });
  const two = (first: string) => chat({ items: [user("u1", first), runItem("i1", "r1"), user("u2", "Next question")] });
  const md = (first: string, reply: string) => chatMarkdown(two(first), { r1: run("r1", reply) });

  it("closes a code fence a reply left open, so the next turn is not swallowed by it", () => {
    expect(md("Show me", "Here it is:\n\n```ts\nconst a = 1;")).toBe("# Trip plan\n\n## You\n\nShow me\n\n## Agent\n\nHere it is:\n\n```ts\nconst a = 1;\n```\n\n## You\n\nNext question\n");
  });

  it("closes a fence a message left open, with the same character and length it was opened with", () => {
    expect(md("~~~~\nold text\n```\nstill inside", "Done.")).toContain("still inside\n~~~~\n\n## Agent\n\nDone.");
    expect(md("   `````md\n```\ninner\n```", "Done.")).toContain("inner\n```\n`````\n\n## Agent");
  });

  it("leaves a turn alone when its fences are closed, or when a line only looks like a fence", () => {
    const closed = "```\ncode\n```\n\nand\n\n~~~\nmore\n~~~~";
    expect(md(closed, "Done.")).toContain(`## You\n\n${closed}\n\n## Agent\n\nDone.\n\n## You`);
    // Four spaces of indent is an indented block, and a backtick fence cannot have a backtick in its info text.
    const notFences = "    ```\ntext\n``` a `b`\nmore";
    expect(md(notFences, "Done.")).toContain(`## You\n\n${notFences}\n\n## Agent`);
  });

  it("closes an open fence in one run's export too", () => {
    expect(runMarkdown(run("r1", "```\nopen", { prompt: "```sh\nls" }))).toContain("## Prompt\n\n```sh\nls\n```\n\n## Reply\n\n```\nopen\n```\n");
  });

  it("quotes every line of a note, not only its first", () => {
    const conv = chat({ items: [user("u1", "Hi"), note("n1", "Earlier messages were summarized.\n\nThe summary follows.\n# Not a heading"), user("u2", "Next question")] });
    expect(chatMarkdown(conv, {}, { steps: true })).toBe("# Trip plan\n\n## You\n\nHi\n\n> Earlier messages were summarized.\n>\n> The summary follows.\n> # Not a heading\n\n## You\n\nNext question\n");
  });

  it("replaces what looks like a credential in an action's title, result or error, and leaves the turns themselves alone", () => {
    const KEY = "sk-abcdefghijklmnopqrstuv";
    const steps = [
      step("s1", { title: `Open page · https://ava:hunter2pass@intranet.example/x`, action: "browser.open.v1", summary: `OPENAI_API_KEY=${KEY} loaded` }),
      step("s2", { title: "Read file", action: "files.read.v1", status: "error", error: `Refused: token: ${KEY}` }),
      step("s3", { title: "Team", action: "agent.team.v1", children: [{ id: "k1", task: `Use ${KEY}`, status: "done", summary: `password is hunter2hunter2` }] as never }),
    ];
    const r = run("r1", `Your key is ${KEY}.`, { steps });
    const out = chatMarkdown(chat({ items: [user("u1", "Find my key"), runItem("i1", "r1")] }), { r1: r }, { steps: true });
    const actions = out.slice(out.indexOf("<details>"), out.indexOf("</details>"));
    expect(actions).not.toContain(KEY);
    expect(actions).not.toContain("hunter2");
    expect(actions).toContain("- [x] Open page · [redacted]intranet.example/x `browser.open` — OPENAI_API_KEY=[redacted] loaded");
    expect(actions).toContain("- [!] Read file `files.read` — failed: Refused: [redacted]");
    // The reply is what the person was told and asked to export.
    expect(out).toContain(`Your key is ${KEY}.`);
    const one = runMarkdown(r);
    expect(one.slice(one.indexOf("## Actions"), one.indexOf("## Reply"))).not.toContain(KEY);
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
