import { describe, expect, it, vi } from "vitest";
import { openInEditor } from "../src/ui/common";
import { DRAFT_ONLY, MAX_ATTACHMENT_TEXT, MAX_ATTACHMENTS, MAX_PREFILL, agentsLaunchParams, hasLaunch, mergeAttachments, parseAgentsLaunch, parseLaunch } from "../src/core/launch";

describe("parseLaunch", () => {
  it("reads the Browser hand-off (B4): prompt prefills, page becomes a page attachment with its URL and title", () => {
    const l = parseLaunch({ prompt: 'Summarise "Calm"', page: { url: "https://a.example/post", title: "Calm", text: "Body text." } });
    expect(l.prefill).toBe('Summarise "Calm"');
    expect(l.send).toBe(false);
    expect(l.attachments).toEqual([{ kind: "page", label: "Calm", text: "Title: Calm\nURL: https://a.example/post\n\nBody text.", url: "https://a.example/post", excerpt: "Body text.", from: { kind: "page", url: "https://a.example/post", title: "Calm" } }]);
  });

  it.each(["intent", "params"])("keeps the URL alongside page text from %s attachments", (delivery) => {
    const data = { prompt: "Summarise", attachments: [{ kind: "page", title: "Article", url: "https://example.org/exact?ref=browser", text: "Selected passage" }] };
    const l = parseLaunch(delivery === "intent" ? { intent: "ask.agent", data } : data);
    expect(l.attachments).toEqual([{ kind: "page", label: "Article", text: "URL: https://example.org/exact?ref=browser\n\nSelected passage", url: "https://example.org/exact?ref=browser", excerpt: "Selected passage", from: { kind: "page", url: "https://example.org/exact?ref=browser", title: "Article" } }]);
    expect(l.send).toBe(false);
  });

  it("keeps a page URL when only the URL is shared or the body is truncated", () => {
    const parse = (text?: string) => parseLaunch({ intent: "ask.agent", data: { attachments: [{ kind: "page", url: "https://example.org/page", text }] } }).attachments[0];
    expect(parse()?.text).toBe("URL: https://example.org/page");
    const long = parse("x".repeat(MAX_ATTACHMENT_TEXT));
    expect(long.text).toHaveLength(MAX_ATTACHMENT_TEXT);
    expect(long.text).toContain("URL: https://example.org/page");
    expect(long.text).toContain("xxx");
  });

  it("reads the Terminal hand-off (SA8): prefill plus terminal attachments, not sent", () => {
    const l = parseLaunch({ prefill: "Why did this fail?", attachments: [{ kind: "terminal", label: "zsh · ~/proj", text: "$ make\nerror: x" }], source: "terminal" });
    expect(l).toMatchObject({ prefill: "Why did this fail?", send: false, source: "terminal" });
    expect(l.attachments).toEqual([{ kind: "terminal", label: "zsh · ~/proj", text: "$ make\nerror: x" }]);
  });

  it("falls back to the page host for the label and to default labels per kind", () => {
    expect(parseLaunch({ page: { url: "https://news.example/a", text: "x" } }).attachments[0].label).toBe("news.example");
    expect(parseLaunch({ attachments: [{ kind: "terminal", text: "out" }] }).attachments[0].label).toBe("Terminal output");
    expect(parseLaunch({ page: { text: "just text" } }).attachments[0].label).toBe("This page");
  });

  it("sends when asked to (send: true) and for the palette, which the person already submitted", () => {
    expect(parseLaunch({ prompt: "hi", send: true }).send).toBe(true);
    expect(parseLaunch({ prompt: "hi", source: "palette" }).send).toBe(true);
    expect(parseLaunch({ source: "palette" }).send).toBe(false);
    expect(parseLaunch({ prompt: "hi", send: "yes" }).send).toBe(false);
  });

  it("treats everything as untrusted: bad shapes are dropped, unknown kinds become text, sizes are bounded", () => {
    expect(hasLaunch(parseLaunch(undefined))).toBe(false);
    expect(hasLaunch(parseLaunch("nope"))).toBe(false);
    expect(hasLaunch(parseLaunch({ prefill: 7, attachments: "x", page: 3 }))).toBe(false);
    const l = parseLaunch({
      prefill: "p".repeat(MAX_PREFILL + 50),
      attachments: [null, 4, { kind: "weird", label: "  a\n\nb  ", text: "t".repeat(MAX_ATTACHMENT_TEXT + 10) }, { kind: "file", text: "   " }, ...Array.from({ length: 10 }, (_, i) => ({ kind: "text", label: `n${i}`, text: "x" }))],
    });
    expect(l.prefill).toHaveLength(MAX_PREFILL);
    expect(l.attachments).toHaveLength(MAX_ATTACHMENTS);
    expect(l.attachments[0]).toMatchObject({ kind: "text", label: "a b" });
    expect(l.attachments[0].text).toHaveLength(MAX_ATTACHMENT_TEXT);
  });

  it("accepts text as another name for the prompt", () => {
    expect(parseLaunch({ text: "ask" }).prefill).toBe("ask");
    expect(parseLaunch({ prefill: "a", prompt: "b" }).prefill).toBe("a");
  });
});

describe("mergeAttachments", () => {
  it("replaces a chip with the same kind and label instead of stacking, keeps the others", () => {
    const a = { kind: "page" as const, label: "Calm", text: "old" };
    const t = { kind: "terminal" as const, label: "zsh", text: "t" };
    expect(mergeAttachments([a, t], [{ ...a, text: "new" }])).toEqual([t, { ...a, text: "new" }]);
  });
});

// Private state never travels in a hand-off (Prompt 3, Task 11): what the Agent takes in and what it hands on.
describe("private launch state", () => {
  const SECRETS = { private: true, privateTab: "PRIVATE-TAB-MARKER", profile: "PRIVATE-PROFILE-MARKER", cookie: "PRIVATE-COOKIE-MARKER", memory: "PRIVATE-MEMORY-MARKER", systemPrompt: "PRIVATE-SYSTEM-MARKER", conversationId: "PRIVATE-CONV-MARKER" };
  const markers = (v: unknown) => Object.values(SECRETS).filter((x) => typeof x === "string" && JSON.stringify(v).includes(x));

  it("takes in only the prompt and each attachment's kind, label, text, url, excerpt, source and the word that it is private; any other field of the hand-off is dropped", () => {
    const l = parseLaunch({ intent: "ask.agent", data: { prompt: "Why?", ...SECRETS, attachments: [{ kind: "page", title: "T", url: "https://a.example/", text: "Body", ...SECRETS }] } });
    expect(Object.keys(l).sort()).toEqual(["attachments", "prefill", "send", "source"]);
    expect(Object.keys(l.attachments[0]).sort()).toEqual(["excerpt", "from", "kind", "label", "private", "text", "url"]);
    expect(l.attachments[0]?.private).toBe(true);
    expect(markers(l)).toEqual([]);
  });

  it("keeps of a terminal attachment also the failed command, its folder and its session, each checked, and nothing beside them", () => {
    const ran = (r: unknown, kind = "terminal") => parseLaunch({ intent: "ask.agent", data: { prompt: "Fix", attachments: [{ kind, title: "npm test", text: "out", ran: r }] } }).attachments[0]?.ran;
    const full = parseLaunch({ intent: "ask.agent", data: { prompt: "Fix", attachments: [{ kind: "terminal", title: "npm test", text: "out", ran: { command: "npm test", cwd: "/w", session: "s1", ...SECRETS }, ...SECRETS }] } });
    expect(full.attachments).toEqual([{ kind: "terminal", label: "npm test", text: "out", private: true, ran: { command: "npm test", cwd: "/w", session: "s1" } }]);
    expect(markers(full)).toEqual([]);
    for (const command of ["", "a\nb", "a\u001b[A", "ls \u202egnp", "x".repeat(2001), 7]) expect(ran({ command, cwd: "/w" })).toBeUndefined();
    expect(ran({ command: "npm test", cwd: "/w\n", session: "a b" })).toEqual({ command: "npm test" });
    expect(ran("npm test")).toBeUndefined();
    expect(ran({ command: "npm test" }, "page")).toBeUndefined();
  });

  it("takes a question typed and asked in the Dashboard's box as asked, and one from any other app as a draft", () => {
    const ask = (from: string | undefined, data: Record<string, unknown> = {}) => parseLaunch({ intent: "ask.agent", from, data: { prompt: "Plan my week", asked: true, ...data } });
    expect(ask("dev.mini.dashboard")).toMatchObject({ prefill: "Plan my week", send: true });
    expect(ask("dev.mini.dashboard", { asked: undefined }).send).toBe(false);
    expect(ask("dev.mini.dashboard", { from: "x", asked: "yes" }).send).toBe(false);
    for (const from of ["com.someone.app", undefined]) expect(ask(from, { from: "dev.mini.dashboard" }).send).toBe(false);
  });

  it("takes the chat an answer is for only from ask.agent and only when it is an id, and never sends it by itself", () => {
    const ask = (chat: unknown, intent = "ask.agent") => parseLaunch({ intent, data: { prompt: "It still fails.", text: "x", chat, send: true }, send: true });
    expect(ask("conv_1")).toMatchObject({ chat: "conv_1", send: false, prefill: "It still fails." });
    for (const bad of ["a b", "", 4, null, "x".repeat(201)]) expect(ask(bad)).not.toHaveProperty("chat");
    expect(ask("conv_1", "share.text")).not.toHaveProperty("chat");
    expect(parseLaunch({ prompt: "x", chat: "conv_1" })).not.toHaveProperty("chat");
  });

  it("takes in nothing from the same fields given as view params", () => {
    expect(markers(parseLaunch({ prompt: "Why?", page: { url: "https://a.example/", title: "T", text: "B", ...SECRETS }, ...SECRETS }))).toEqual([]);
  });

  it("hands the Editor a path and a position only: no chat, memory or launch state", () => {
    const openView = vi.fn();
    const c = { mini: { ui: { openView }, invoke: vi.fn() }, state: { conv: { id: SECRETS.conversationId }, memory: SECRETS.memory } } as never;
    expect(openInEditor(c, "src/a.ts", 3, 2)).toBe(true);
    expect(openView).toHaveBeenCalledWith({ app: "dev.mini.editor", view: "main", params: { path: "src/a.ts", line: 3, column: 2 } });
    expect(markers(openView.mock.calls)).toEqual([]);
  });
});

// Circle it (labs): a block the person circled with a pen and chose "Ask the Agent about this" for arrives as their draft
// question, and is never sent, whatever else the hand-off says.
describe("a hand-off from Circle it", () => {
  it("is a draft only, even when it asks to be sent", () => {
    const q = "About this, from my note:\n\n> Buy milk\n\n";
    expect(parseLaunch({ prefill: q, source: "ink", send: true })).toMatchObject({ prefill: q, send: false, source: "ink" });
    expect(DRAFT_ONLY.has("ink") && DRAFT_ONLY.has("cable") && DRAFT_ONLY.has("customs")).toBe(true);
    expect(parseLaunch({ prefill: q, send: true }).send).toBe(true);
  });
});

// Tide (labs): the line the person would have told a run that had already ended, handed to that run's chat after their
// press of "Write in its chat". It waits in the message box; nothing sends it but the person.
describe("a hand-off from Tide", () => {
  it("is a draft only, even when it asks to be sent", () => {
    const line = "I missed your request (git push to harbour/api) before it expired, so it was not allowed. If it is still needed, ask me again.";
    expect(parseLaunch({ conversationId: "c_1", prefill: line, source: "tide", send: true })).toMatchObject({ prefill: line, send: false, source: "tide" });
    expect(DRAFT_ONLY.has("tide")).toBe(true);
  });
});

describe("parseAgentsLaunch", () => {
  it("reads the Agents hand-off: the list, a run's list, or one sub-agent of a run", () => {
    expect(parseAgentsLaunch({ conversationId: "c_1", agents: "1" })).toEqual({});
    expect(parseAgentsLaunch({ conversationId: "c_1", agents: "1", agentRun: "run_1" })).toEqual({ runId: "run_1" });
    expect(parseAgentsLaunch({ conversationId: "c_1", agents: "1", agentRun: "run_1", agentId: "st_1:child_2" })).toEqual({ runId: "run_1", id: "st_1:child_2" });
  });

  it("is nothing when not asked for, and drops the whole hand-off when any of it is malformed", () => {
    for (const params of [undefined, null, "agents", [], {}, { conversationId: "c_1" }, { agents: true }, { agents: 1 }, { agents: "yes" }, { agentRun: "run_1", agentId: "st_1" }]) expect(parseAgentsLaunch(params)).toBeUndefined();
    const bad = [{ agentRun: "" }, { agentRun: 7 }, { agentRun: { runId: "run_1" } }, { agentRun: "run 1" }, { agentRun: "run\n1" }, { agentRun: "r".repeat(201) }, { agentId: "st_1" }, { agentRun: "run_1", agentId: "" }, { agentRun: "run_1", agentId: ["st_1"] }, { agentRun: "run_1", agentId: "s".repeat(201) }];
    for (const more of bad) expect(parseAgentsLaunch({ agents: "1", ...more })).toBeUndefined();
  });

  it("agentsLaunchParams writes flat strings that read back the same", () => {
    expect(agentsLaunchParams("c_1")).toEqual({ conversationId: "c_1", agents: "1" });
    expect(agentsLaunchParams("c_1", "run_1")).toEqual({ conversationId: "c_1", agents: "1", agentRun: "run_1" });
    expect(agentsLaunchParams("c_1", "run_1", "st_1")).toEqual({ conversationId: "c_1", agents: "1", agentRun: "run_1", agentId: "st_1" });
    // A sub-agent is only named within a run.
    expect(agentsLaunchParams("c_1", undefined, "st_1")).toEqual({ conversationId: "c_1", agents: "1" });
    expect(parseAgentsLaunch(agentsLaunchParams("c_1", "run_1", "st_1"))).toEqual({ runId: "run_1", id: "st_1" });
    // A launch with only these params carries nothing to put in the composer.
    expect(hasLaunch(parseLaunch(agentsLaunchParams("c_1", "run_1")))).toBe(false);
  });
});

describe("the way back to what another app sent", () => {
  const share = (data: Record<string, unknown>, from?: string) => parseLaunch({ intent: "share.text", data, ...(from ? { from } : {}) }).attachments[0];
  it("keeps the page or the PDF shared words came from", () => {
    expect(share({ title: "Tides", text: "High at six", url: "https://example.org/tides?utm_source=x" })?.from).toEqual({ kind: "page", url: "https://example.org/tides", title: "Tides" });
    expect(share({ title: "Tides", text: "High at six", path: "papers/tides.pdf", page: 3, sourceTitle: "Tide tables" })?.from).toEqual({ kind: "document", path: "papers/tides.pdf", page: 3, title: "Tide tables" });
    expect(share({ title: "Tides", text: "High at six" })).not.toHaveProperty("from");
  });
  it("takes the sender's own way back as the source, opened only in the app the host named", () => {
    const back = { view: "main", params: { task: "tsk_1" } };
    expect(share({ title: "Call the plumber", text: "The tap", back }, "dev.mini.teamboard")?.from).toEqual({ kind: "task", id: "tsk_1", title: "Call the plumber" });
    for (const from of [undefined, "dev.acme.board"]) expect(share({ title: "Call the plumber", text: "The tap", back }, from)).not.toHaveProperty("from");
  });
  it("gives it to each attachment of a question that names no place of its own", () => {
    const l = parseLaunch({ intent: "ask.agent", from: "dev.mini.schedule", data: { prompt: "Prepare me", back: { view: "main", params: { eventId: "e1", day: "2026-12-24" } }, attachments: [{ kind: "text", title: "Event", text: "Review at ten" }, { kind: "page", title: "Agenda", url: "https://example.org/a", text: "One" }] } });
    expect(l.attachments.map((a) => a.from?.kind)).toEqual(["event", "page"]);
    expect(l.send).toBe(false);
  });
});
