// A run tells the truth about how it ended and what it could reach: a reply the provider cut short or declined is not
// "done", a tool listing that failed is not "nothing installed", and the date the model is given is the person's own.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { promptDate, systemPrompt } from "../src/core/prompt";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

describe("a reply that did not finish", () => {
  it.each(["max_tokens", "length", "model_context_window_exceeded"])("a reply cut off by %s ends stopped, and says so", async (stopReason) => {
    // Mini asks for the rest three times, and not at all when it is the model's whole window that is full.
    const p = new FakePlatform({ script: Array.from({ length: 4 }, () => [text("The three steps are: first,"), done(stopReason)]) });
    const r = await runTurn(p, { text: "How do I set this up?", options: opts() });
    expect(p.requests).toHaveLength(stopReason === "model_context_window_exceeded" ? 1 : 4);
    expect(r.run).toMatchObject({ status: "stopped", reason: "output_limit" });
    expect(r.conversation.lastStatus).toBe("stopped");
    expect(r.text).toContain("The three steps are: first,");
    expect(r.text).toContain("cut off");
  });

  it.each(["refusal", "content_filter"])("a reply the model declined (%s) ends stopped, not done", async (stopReason) => {
    const p = new FakePlatform({ script: [[done(stopReason)]] });
    const r = await runTurn(p, { text: "Do the thing", options: opts() });
    expect(r.run).toMatchObject({ status: "stopped", reason: "refusal" });
    expect(r.text).toContain("declined");
  });

  it("a cut-off reply after a tool call keeps the tool's step and still ends stopped", async () => {
    const p = new FakePlatform({
      actions: [action("notes.search.v1")],
      script: [[tool("t1", "notes__search__v1", { query: "wifi" }), done("tool_use")], ...Array.from({ length: 4 }, () => [text("I found two notes. The first"), done("max_tokens")])],
    });
    const r = await runTurn(p, { text: "Find my wifi note", options: opts() });
    expect(p.invocations).toHaveLength(1);
    expect(r.run).toMatchObject({ status: "stopped", reason: "output_limit" });
  });

  it("goes on where the cut was and ends as one answer", async () => {
    const p = new FakePlatform({ script: [[text("One, two, th"), done("max_tokens")], [text("ree."), done()]] });
    const r = await runTurn(p, { text: "Count", options: opts() });
    expect(r.run).toMatchObject({ status: "done", reason: "end_turn" });
    expect(r.text).toBe("One, two, three.");
    expect(p.requests[1]!.messages.at(-1)!.content).toContain("Continue exactly where it stopped");
  });

  it("a complete reply still ends done, with nothing added to it", async () => {
    const p = new FakePlatform({ script: [[text("All set."), done()]] });
    const r = await runTurn(p, { text: "Thanks", options: opts() });
    expect(r.run).toMatchObject({ status: "done", reason: "end_turn" });
    expect(r.text).toBe("All set.");
  });
});

describe("a tool listing that failed", () => {
  const failing = () =>
    Object.assign(new FakePlatform({ script: [[text("I could not load Mini's actions, so I cannot check your notes."), done()]] }), {
      listTools: async (): Promise<never> => {
        throw new Error("host unavailable");
      },
    });

  it("tells the model its tools did not load instead of that nothing is installed", async () => {
    const p = failing();
    await runTurn(p, { text: "What is in my notes?", options: opts() });
    const system = p.requests[0].system;
    expect(system).toContain("could not load its app actions");
    expect(system).toContain("do not describe their data from memory");
    expect(system).not.toContain("No app actions are available");
  });

  it("tells the person too, as a notice on the run", async () => {
    const r = await runTurn(failing(), { text: "What is in my notes?", options: opts() });
    expect(r.run.segments).toContainEqual({ type: "notice", kind: "info", text: expect.stringContaining("could not load its app actions") });
  });

  it("a listing that worked and is empty gets neither", async () => {
    const p = new FakePlatform({ script: [[text("Nothing is installed."), done()]] });
    const r = await runTurn(p, { text: "What is in my notes?", options: opts() });
    expect(p.requests[0].system).toContain("No app actions are available right now, so you cannot read or change anything in Mini.");
    expect(p.requests[0].system).not.toContain("could not load");
    expect(r.run.segments.some((s) => s.type === "notice")).toBe(false);
  });
});

describe("what the system prompt claims", () => {
  // 2026-11-23 20:30 UTC: already the 24th east of UTC+03:30, still the 23rd everywhere west of that.
  const now = Date.UTC(2026, 10, 23, 20, 30);

  it("gives the person's own date and labels the offset", () => {
    expect(promptDate(now, 330)).toBe("2026-11-24 (UTC+05:30)");
    expect(promptDate(now, -480)).toBe("2026-11-23 (UTC-08:00)");
    expect(promptDate(now, 0)).toBe("2026-11-23 (UTC+00:00)");
  });

  it("falls back to a UTC date that says it is UTC", () => {
    expect(promptDate(now)).toBe("2026-11-23 (UTC)");
    expect(promptDate(now, Number.NaN)).toBe("2026-11-23 (UTC)");
  });

  it("uses the device offset the run was started with", () => {
    expect(systemPrompt(opts({ tzOffsetMinutes: 330 }), [], now)).toContain("Today is 2026-11-24 (UTC+05:30).");
    expect(systemPrompt(opts(), [], now)).toContain("Today is 2026-11-23 (UTC).");
  });

  it("asks for a claim of success to rest on a tool result", () => {
    expect(systemPrompt(opts(), [action("notes.create.v1", "local")], now)).toContain("Say something was done only when its tool result shows it worked.");
  });
});
