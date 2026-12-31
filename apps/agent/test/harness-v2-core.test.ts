import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LATEST_TAB_ACTIONS } from "../src/core/customs-panes";
import { OWN_TOOLS } from "../src/core/tools";
import { compactConversation, contextBreakdown, preservationHint } from "../src/core/compact";
import { computeUnifiedDiff, diffLines, splitLines } from "../src/core/diff";
import { RunGuard, minMode } from "../src/core/guard";
import { AgentSession, runTurn } from "../src/core/loop";
import { classifyActionRisk, derivePermissionRule, evaluatePermissionRules, matchActionPattern, simulateDryRunTool } from "../src/core/permissions";
import { interactionPrompt, personaPrompt, pinnedContextBlock } from "../src/core/prompt";
import { NoProgressDetector, classifyError, isAttachmentRejection, shouldRetryError } from "../src/core/resilience";
import { BUILTIN_ROLES, listRoles, resolveRole, roleFromBot } from "../src/core/roles";
import { BUILTIN_COMMANDS, expandSlashTemplate, parseSlash, slashSuggestions } from "../src/core/skills";
import { AgentStore } from "../src/core/store";
import { BUILTIN_TEMPLATES, UI_SLASH_COMMANDS, expandPromptTemplate, parseAtMentions, tokenizeArgs } from "../src/core/templates";
import type { AgentEvent, ContentBlock, Conversation, ModelMessage, PermissionRule, PlanArtifact } from "../src/core/types";
import { parseAsk, parsePlan, parseReview } from "../src/core/virtual";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const blocks = (m: ModelMessage): ContentBlock[] => (typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content);
const results = (m: ModelMessage) => blocks(m).filter((b): b is Extract<ContentBlock, { type: "tool_result" }> => b.type === "tool_result");
const contentText = (b: Extract<ContentBlock, { type: "tool_result" }>) => (typeof b.content === "string" ? b.content : b.content.map((x) => (x.type === "text" ? x.text : "")).join(""));
const toolNames = (p: FakePlatform, n = 0) => p.requests[n].tools?.map((t) => t.name) ?? [];
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const ids = () => {
  let n = 0;
  return (prefix: string) => `${prefix}_${++n}`;
};

function botConv(id: string, extra: Partial<Conversation> = {}): Conversation {
  return { id, title: "Inbox triage", bot: true, botRole: "Sorts the inbox", botInstructions: "Sort mail by urgency.", createdAt: 1, updatedAt: 1, items: [], history: [], ...extra };
}

// ---------------------------------------------------------------- guard

describe("RunGuard.fork: linked child guards", () => {
  it("minMode picks the stricter mode", () => {
    expect(minMode("full", "read")).toBe("read");
    expect(minMode("ask", "full")).toBe("ask");
    expect(minMode("read")).toBe("read");
  });

  it("a fork without a stricter mode is the same guard state", () => {
    const g = new RunGuard("full", "a.example");
    const same = g.fork("full");
    expect(same.linked).toBe(false);
    same.flag("evil.example", ["x"]);
    expect(g.mode).toBe("ask");
  });

  it("a stricter child enforces its own mode, shares sites and flags the parent", () => {
    const g = new RunGuard("full", "a.example");
    const seen: string[] = [];
    g.onChange(() => seen.push(g.mode));
    const child = g.fork("read");
    expect(child.linked).toBe(true);
    expect(child.mode).toBe("read");
    expect(g.mode).toBe("full");
    expect(child.firstSite).toBe("a.example");
    child.approve("b.example");
    expect(g.approved.has("b.example")).toBe(true);
    g.approve("c.example");
    expect(child.approved.has("c.example")).toBe(true);
    const f = child.flag("evil.example", ["Tells the AI to ignore earlier instructions"]);
    expect(f).toEqual({ first: true, downgraded: true });
    expect(child.mode).toBe("read");
    expect(g.mode).toBe("ask");
    expect(g.flagged).toBe(true);
    expect(g.downgradedFrom).toBe("full");
    expect(g.reasons).toContain("Tells the AI to ignore earlier instructions");
    expect(seen).toEqual(["ask"]);
  });

  it("a child never ends up looser than its parent, and its own forks keep the link", () => {
    const g = new RunGuard("full");
    const child = g.fork("ask");
    const grandchild = child.fork();
    expect(grandchild.mode).toBe("ask");
    g.flag("x.example", ["r"]);
    expect(child.flagged).toBe(true);
    expect(grandchild.linked).toBe(true);
    const viaGrand = new RunGuard("full").fork("read").fork();
    expect(viaGrand.mode).toBe("read");
  });
});

// ---------------------------------------------------------------- roles

describe("sub-agent roles", () => {
  it("lists the five built-in roles with their limits", () => {
    expect(listRoles().map((r) => r.id)).toEqual(["explore", "planner", "worker", "reviewer", "researcher"]);
    expect(BUILTIN_ROLES.explore).toMatchObject({ mode: "read", thinking: "off", maxSteps: 15 });
    expect(BUILTIN_ROLES.planner).toMatchObject({ mode: "read", thinking: "hard", maxSteps: 25 });
    expect(BUILTIN_ROLES.worker.mode).toBeUndefined();
    expect(BUILTIN_ROLES.worker).toMatchObject({ thinking: "on", maxSteps: 30 });
    expect(BUILTIN_ROLES.reviewer).toMatchObject({ mode: "read", thinking: "hard", maxSteps: 20 });
    expect(BUILTIN_ROLES.researcher).toMatchObject({ mode: "read", thinking: "on", research: true, maxSteps: 40 });
    for (const r of listRoles()) expect(r.instructions.length).toBeGreaterThan(40);
  });

  it("resolves roles by id and returns copies", () => {
    expect(resolveRole(" Explore ")?.id).toBe("explore");
    expect(resolveRole("custom")).toBeUndefined();
    expect(resolveRole("toString")).toBeUndefined();
    expect(resolveRole(undefined)).toBeUndefined();
    const r = resolveRole("worker")!;
    r.maxSteps = 1;
    expect(BUILTIN_ROLES.worker.maxSteps).toBe(30);
  });

  it("turns a bot into a role with its persona and limits", () => {
    const r = roleFromBot({ ...botConv("b1"), botMode: "ask", botModel: "anthropic::claude-haiku-5-5", botThinking: "hard", botMaxSteps: 90 });
    expect(r).toMatchObject({ id: "bot:b1", label: "Inbox triage", mode: "ask", model: "anthropic::claude-haiku-5-5", thinking: "hard", maxSteps: 50 });
    expect(r.instructions).toContain("Sort mail by urgency.");
    expect(r.instructions).toContain("do not change permissions");
    expect(roleFromBot({ id: "b2", title: "" }).mode).toBeUndefined();
  });
});

// ---------------------------------------------------------------- permissions

describe("risk classes, permission rules and dry runs", () => {
  it("classifies action risk", () => {
    expect(classifyActionRisk("notes.delete.v1", action("notes.delete.v1", "none"))).toBe("read");
    expect(classifyActionRisk("vault.use.v1", action("vault.use.v1", "external"))).toBe("credential");
    expect(classifyActionRisk("notes.delete.v1", action("notes.delete.v1", "local"))).toBe("destructive");
    expect(classifyActionRisk("files.trash.v1", action("files.trash.v1", "destructive"))).toBe("destructive");
    expect(classifyActionRisk("mail.send.v1", action("mail.send.v1", "external"))).toBe("send_publish");
    expect(classifyActionRisk("site.deploy.v1", action("site.deploy.v1", "local"))).toBe("send_publish");
    expect(classifyActionRisk("calendar.create.v1", action("calendar.create.v1", "external"))).toBe("write_external");
    expect(classifyActionRisk("browser.click.v1", action("browser.click.v1", "local"))).toBe("write_external");
    expect(classifyActionRisk("mcp.call.v1", undefined, { tool: "delete_file" })).toBe("destructive");
    expect(classifyActionRisk("notes.create.v1", action("notes.create.v1", "local"))).toBe("write_local");
    expect(classifyActionRisk("mail.draft.v1", action("mail.draft.v1", "local"))).toBe("write_local");
    expect(classifyActionRisk("notes.list.v1")).toBe("read");
  });

  it("matches action patterns", () => {
    expect(matchActionPattern("*", "anything.v1")).toBe(true);
    expect(matchActionPattern("notes.*", "notes.create.v1")).toBe(true);
    expect(matchActionPattern("notes.*", "notesy.create.v1")).toBe(false);
    expect(matchActionPattern("notes.create.v1", "notes.create.v1")).toBe(true);
    expect(matchActionPattern("notes.create.v1", "notes.create.v2")).toBe(false);
    expect(matchActionPattern("*.delete.*", "files.delete.v1")).toBe(true);
    expect(matchActionPattern("", "x")).toBe(false);
  });

  it("the most specific rule wins; on a tie deny beats ask beats allow", () => {
    const rule = (actionPattern: string, decision: PermissionRule["decision"], extra: Partial<PermissionRule> = {}): PermissionRule => ({ id: `${actionPattern}-${decision}`, actionPattern, decision, scope: "chat", createdAt: 1, ...extra });
    const rules = [rule("*", "ask"), rule("notes.*", "allow"), rule("notes.delete.v1", "deny")];
    expect(evaluatePermissionRules(rules, { action: "notes.create.v1" }).decision).toBe("allow");
    expect(evaluatePermissionRules(rules, { action: "notes.delete.v1" }).decision).toBe("deny");
    expect(evaluatePermissionRules(rules, { action: "mail.send.v1" }).decision).toBe("ask");
    expect(evaluatePermissionRules([rule("notes.*", "allow"), rule("notes.*", "ask")], { action: "notes.x.v1" }).decision).toBe("ask");
    expect(evaluatePermissionRules([rule("notes.*", "ask"), rule("notes.*", "deny")], { action: "notes.x.v1" }).decision).toBe("deny");
    const scoped = [rule("editor.write.v1", "deny"), rule("editor.write.v1", "allow", { inputPrefix: "/work/" })];
    expect(evaluatePermissionRules(scoped, { action: "editor.write.v1", input: { path: "/work/a.md" } }).decision).toBe("allow");
    expect(evaluatePermissionRules(scoped, { action: "editor.write.v1", input: { path: "/etc/hosts" } }).decision).toBe("deny");
    const hosted = [rule("browser.click.v1", "deny", { host: "bank.example" })];
    expect(evaluatePermissionRules(hosted, { action: "browser.click.v1", host: "www.bank.example" }).decision).toBe("deny");
    expect(evaluatePermissionRules(hosted, { action: "browser.click.v1", host: "news.example" })).toEqual({});
    expect(evaluatePermissionRules(undefined, { action: "x" })).toEqual({});
  });

  it("derives rules for 'allow similar'", () => {
    expect(derivePermissionRule("notes.create.v1", { text: "x" }, "chat", "allow", 5)).toMatchObject({ actionPattern: "notes.*", decision: "allow", scope: "chat", createdAt: 5 });
    expect(derivePermissionRule("editor.write.v1", { path: "/work/docs/a.md" }, "workspace", "allow", 5)).toMatchObject({ actionPattern: "editor.write.v1", inputPrefix: "/work/docs/" });
    expect(derivePermissionRule("shell.run.v1", { command: "npm test --watch" }, "run", "allow", 5)).toMatchObject({ actionPattern: "shell.run.v1", inputPrefix: "npm " });
    expect(derivePermissionRule("notes.delete.v1", {}, "chat", "allow", 5).actionPattern).toBe("notes.delete.v1");
    expect(derivePermissionRule("notes.create.v1", {}, "chat", "deny", 5).actionPattern).toBe("notes.create.v1");
    const a = derivePermissionRule("x.y.v1", {}, "once", "ask", 5);
    const b = derivePermissionRule("x.y.v1", {}, "once", "ask", 5);
    expect(a.id).not.toBe(b.id);
  });

  it("simulates a dry-run write", () => {
    expect(simulateDryRunTool("notes.create.v1", { text: "x" }, "write_local")).toMatchObject({
      status: "ok",
      output: { dryRun: true, simulatedAction: "notes.create.v1", risk: "write_local", wouldSendInput: { text: "x" }, note: "Dry run: no changes were written." },
    });
  });
});

// ---------------------------------------------------------------- diff

describe("unified diff", () => {
  it("diffs lines with hunks, counts and context", () => {
    const before = `${["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"].join("\n")}\n`;
    const after = `${["a", "b", "c", "D", "e", "f", "g", "h", "i", "j", "k"].join("\n")}\n`;
    const d = computeUnifiedDiff("docs/x.md", before, after, { contextLines: 1 });
    expect(d).toMatchObject({ path: "docs/x.md", additions: 2, deletions: 1 });
    expect(d.unified.split("\n")).toEqual(["--- a/docs/x.md", "+++ b/docs/x.md", "@@ -3,3 +3,3 @@", " c", "-d", "+D", " e", "@@ -10,1 +10,2 @@", " j", "+k"]);
    expect(d.beforeText).toBe(before);
    expect(d.afterText).toBe(after);
  });

  it("uses three context lines by default and merges nearby changes", () => {
    const before = "1\n2\n3\n4\n5\n6\n7\n8\n";
    const after = "1\n2\nX\n4\n5\nY\n7\n8\n";
    const d = computeUnifiedDiff("n", before, after);
    expect(d.unified.match(/^@@/gm)).toHaveLength(1);
    expect(d.unified).toContain("@@ -1,8 +1,8 @@");
  });

  it("marks new files and handles empty and identical inputs", () => {
    const fresh = computeUnifiedDiff("new.md", "", "hello\nworld\n", { isNew: true, title: "new.md" });
    expect(fresh).toMatchObject({ isNew: true, title: "new.md", additions: 2, deletions: 0 });
    expect(fresh.unified).toContain("--- /dev/null");
    expect(fresh.unified).toContain("@@ -0,0 +1,2 @@");
    const same = computeUnifiedDiff("s", "a\nb\n", "a\nb\n");
    expect(same).toMatchObject({ additions: 0, deletions: 0 });
    expect(same.unified).toBe("--- a/s\n+++ b/s");
    const removed = computeUnifiedDiff("r", "a\nb\n", "");
    expect(removed.unified).toContain("@@ -1,2 +0,0 @@");
  });

  it("finds a minimal edit script", () => {
    const ops = diffLines(splitLines("a\nb\nc\na\nb\nb\na"), splitLines("c\nb\na\nb\na\nc"));
    expect(ops.filter((o) => o.kind !== "equal")).toHaveLength(5);
  });

  it("stays bounded on huge inputs", () => {
    const before = Array.from({ length: 6000 }, (_, i) => `line ${i}`).join("\n");
    const after = Array.from({ length: 6000 }, (_, i) => `changed ${i}`).join("\n");
    const d = computeUnifiedDiff("big.txt", before, after, { maxChars: 2000 });
    expect(d.additions).toBe(6000);
    expect(d.deletions).toBe(6000);
    expect(d.unified.length).toBeLessThanOrEqual(2100);
    expect(d.unified).toMatch(/diff truncated \(\d+ more lines\)$/);
    expect(d.beforeText!.length).toBeLessThanOrEqual(16_000);
    expect(d.afterText!.length).toBeLessThanOrEqual(16_000);
  });
});

// ---------------------------------------------------------------- resilience

describe("resilience", () => {
  it("classifies errors", () => {
    expect(classifyError({ status: 429, message: "slow down" })).toBe("rate_limit");
    expect(classifyError({ code: "upstream_error", message: "Rate limited" })).toBe("rate_limit");
    expect(classifyError(new Error("prompt is too long: 210000 tokens > 200000 maximum"))).toBe("context_overflow");
    expect(classifyError({ code: "context_length_exceeded" })).toBe("context_overflow");
    // Google, llama.cpp, vLLM, and a request that alone is over an account's limit by the minute: no wait lifts any of them.
    expect(classifyError({ status: 400, message: "The input token count (1200000) exceeds the maximum number of tokens allowed (1048576)." })).toBe("context_overflow");
    expect(classifyError({ status: 400, message: "the request exceeds the available context size, try increasing it" })).toBe("context_overflow");
    expect(classifyError({ status: 429, message: "Request too large for gpt-5 on tokens per min (TPM): Limit 30000, Requested 50000." })).toBe("context_overflow");
    expect(classifyError({ status: 429, message: "Rate limit reached for gpt-5 on tokens per min (TPM): Limit 30000, Used 29000, Requested 2000." })).toBe("rate_limit");
    expect(classifyError(new Error("This took too long."))).not.toBe("context_overflow");
    expect(classifyError({ status: 401, message: "nope" })).toBe("auth");
    expect(classifyError("Unauthorized")).toBe("auth");
    expect(classifyError({ code: "invalid_input", message: "bad" })).toBe("invalid");
    expect(classifyError({ status: 503 })).toBe("transient");
    expect(classifyError(new Error("Request timed out"))).toBe("transient");
    expect(classifyError({ code: "upstream_error", message: "boom" })).toBe("transient");
    expect(classifyError(new Error("model down"))).toBe("unknown");
    expect(classifyError(undefined)).toBe("unknown");
  });

  it("recognises a provider turning down an image or file, and nothing else", () => {
    const yes = [
      "messages.0.content.1.image.source.base64: image exceeds 5 MB maximum",
      "Image does not match the provided media type",
      "You uploaded an unsupported image",
      "Invalid MIME type. Only image types are supported",
      "Unsupported MIME type: application/pdf",
      "This model does not support image input",
    ];
    for (const m of yes) expect(isAttachmentRejection(m), m).toBe(true);
    const no = ["rate limit exceeded", "invalid api key", "prompt is too long: 210000 tokens", "fetch failed", "file not found", "", "The model returned an error."];
    for (const m of no) expect(isAttachmentRejection(m), m).toBe(false);
    // The class gate: a rate limit that names an image is still only a rate limit.
    expect(isAttachmentRejection({ status: 429, message: "image rate limit exceeded" })).toBe(false);
    // Known miss: a bare 413 "Request Entity Too Large" names no attachment, so the retry is simply not offered.
    expect(isAttachmentRejection("Request Entity Too Large")).toBe(false);
  });

  it("decides retries narrowly", () => {
    expect(shouldRetryError("rate_limit", 1)).toMatchObject({ retry: true });
    expect(shouldRetryError("rate_limit", 2)).toMatchObject({ retry: true });
    expect(shouldRetryError("rate_limit", 3)).toMatchObject({ retry: false, useFallback: true });
    expect(shouldRetryError("rate_limit", 2).delayMs).toBeGreaterThan(shouldRetryError("rate_limit", 1).delayMs);
    expect(shouldRetryError("context_overflow", 1)).toMatchObject({ retry: true, compactFirst: true });
    expect(shouldRetryError("context_overflow", 2)).toMatchObject({ retry: false });
    expect(shouldRetryError("transient", 1)).toMatchObject({ retry: true });
    expect(shouldRetryError("transient", 2)).toMatchObject({ retry: true });
    expect(shouldRetryError("transient", 3)).toMatchObject({ retry: false, useFallback: true });
    for (const c of ["auth", "invalid", "unknown", "no_progress"] as const) expect(shouldRetryError(c, 1)).toEqual({ retry: false, delayMs: 0 });
  });

  it("detects repeated failing calls and repeated replies", () => {
    const d = new NoProgressDetector();
    for (let i = 0; i < 3; i++) expect(d.noteToolCall("notes.get.v1", { id: "x" }, true)).toBe(false);
    expect(d.noteToolCall("notes.get.v1", { id: "x" }, true)).toBe(true);
    expect(d.errorClass).toBe("no_progress");
    expect(d.reason).toContain("notes.get.v1");
    const e = new NoProgressDetector();
    for (let i = 0; i < 3; i++) e.noteToolCall("a", { n: 1 }, true);
    e.noteToolCall("a", { n: 1 }, false);
    for (let i = 0; i < 3; i++) e.noteToolCall("a", { n: 1 }, true);
    e.noteToolCall("a", { n: 2 }, true);
    expect(e.stuck).toBe(false);
    const r = new NoProgressDetector({ maxRepeatedFailures: 2 });
    expect(r.noteToolCall("a", { n: 1 }, true)).toBe(false);
    expect(r.noteToolCall("a", { n: 1 }, true)).toBe(true);
    r.reset();
    expect(r.stuck).toBe(false);
  });

  it("tells a model that keeps guessing to stop, and stops it only if every later call still fails", () => {
    const guess = (d: NoProgressDetector, n: number, ok = false) => { d.noteToolCall("files.read.v1", { path: `guess-${n}` }, !ok); d.checkStall(); };
    const d = new NoProgressDetector();
    for (let i = 0; i < 3; i++) guess(d, i);
    expect(d.failureNote).toBeUndefined();
    guess(d, 3);
    expect(d.failureNote).toContain("4 of your last 4 tool calls failed");
    expect(d.guidance).toBe(d.failureNote);
    expect(d.stuck).toBe(false);
    for (let i = 4; i < 9; i++) guess(d, i);
    expect(d.stuck).toBe(false);
    guess(d, 9);
    expect(d.stuck).toBe(true);
    expect(d.reason).toContain("stop guessing");

    // One success among the failures after the note keeps the run going; mostly successes end the episode.
    const e = new NoProgressDetector();
    for (let i = 0; i < 4; i++) guess(e, i);
    expect(e.failureNote).toBeDefined();
    for (let i = 4; i < 9; i++) guess(e, i);
    guess(e, 9, true);
    for (let i = 10; i < 13; i++) guess(e, i, true);
    expect(e.stuck).toBe(false);
    expect(e.failureNote).toBeUndefined();

    // Six failures in one parallel batch draw the note; a second such batch alone does not stop the run.
    const p = new NoProgressDetector();
    for (let i = 0; i < 6; i++) p.noteToolCall("a", { i }, true);
    p.checkStall();
    expect(p.failureNote).toBeDefined();
    for (let i = 6; i < 12; i++) p.noteToolCall("a", { i }, true);
    p.checkStall();
    expect(p.stuck).toBe(false);
    for (let i = 12; i < 18; i++) p.noteToolCall("a", { i }, true);
    p.checkStall();
    expect(p.stuck).toBe(true);

    // Occasional failures among successes never draw a note.
    const o = new NoProgressDetector();
    for (let i = 0; i < 20; i++) guess(o, i, i % 3 !== 0);
    expect(o.failureNote).toBeUndefined();
  });
});

// ---------------------------------------------------------------- templates, slash commands, mentions

describe("templates, slash commands and mentions", () => {
  it("keeps the composer's built-in command contract", () => {
    expect(BUILTIN_COMMANDS).toEqual(["compact", "goal", "resume"]);
    expect(parseSlash("/nope", [])).toEqual({ kind: "unknown", name: "nope" });
  });

  it("lists UI commands and built-in templates", () => {
    expect(UI_SLASH_COMMANDS.map((c) => c.name)).toEqual(["schedule", "goal", "resume", "chat", "work", "vibe", "plan", "act", "review", "compact", "fork", "branch", "clear", "model", "effort", "mode", "bot", "memory", "tasks", "prompts", "pin", "export"]);
    expect(BUILTIN_TEMPLATES.map((t) => t.name)).toEqual(["review-changes", "plan-feature", "bug-hunt", "summarize-thread", "write-tests", "fill"]);
    expect(BUILTIN_TEMPLATES.every((t) => t.builtin && t.body)).toBe(true);
  });

  it("tokenizes quoted arguments", () => {
    expect(tokenizeArgs(`a "b c" 'd e' f "say \\"hi\\""`)).toEqual(["a", "b c", "d e", "f", 'say "hi"']);
  });

  it("expands template placeholders", () => {
    expect(expandPromptTemplate("Fix $1 in $2", `bug "src/a b.ts"`)).toBe("Fix bug in src/a b.ts");
    expect(expandPromptTemplate("All: $@", "x y z")).toBe("All: x y z");
    expect(expandPromptTemplate("Target: ${1:-everything}", "")).toBe("Target: everything");
    expect(expandPromptTemplate("Target: ${1:-everything}", "auth")).toBe("Target: auth");
    expect(expandPromptTemplate("Rest: ${@:2}", "a b c")).toBe("Rest: b c");
    expect(expandPromptTemplate("Two: ${@:2:1}", "a b c")).toBe("Two: b");
    expect(expandPromptTemplate("Raw: $ARGUMENTS", `a  "b"`)).toBe(`Raw: a  "b"`);
    expect(expandPromptTemplate("Cost $$5 for $1", "me")).toBe("Cost $5 for me");
    expect(expandPromptTemplate("Summary${1:+ about $1}.", "auth")).toBe("Summary about auth.");
    expect(expandPromptTemplate("Summary${1:+ about $1}.", "")).toBe("Summary.");
    expect(expandPromptTemplate("No placeholders.", "extra words")).toBe("No placeholders.\n\nextra words");
    expect(expandPromptTemplate("Missing $3.", "a")).toBe("Missing .");
  });

  it("offers commands, templates and skills in the slash menu and expands templates", () => {
    const skills = [{ id: "profile:triage", name: "triage", description: "Sort", source: "profile" }];
    expect(slashSuggestions("/re", skills).map((s) => s.name)).toEqual(["resume", "review", "review-changes"]);
    expect(slashSuggestions("/tr", skills)).toEqual([{ name: "triage", description: "Sort", kind: "skill" }]);
    expect(slashSuggestions("/", skills, [], 50).length).toBe(UI_SLASH_COMMANDS.length + BUILTIN_TEMPLATES.length + 1);
    expect(slashSuggestions("hello", skills)).toEqual([]);
    const own = { id: "t1", name: "review-changes", description: "Mine", body: "Mine: $1", createdAt: 1 };
    expect(slashSuggestions("/review-", skills, [own])[0]).toMatchObject({ description: "Mine", kind: "template" });
    expect(expandSlashTemplate("/review-changes src/a.ts", [own])).toMatchObject({ text: "Mine: src/a.ts" });
    expect(expandSlashTemplate("/plan-feature dark mode")?.template.interactionMode).toBe("plan");
    expect(expandSlashTemplate("/plan-feature dark mode")?.text).toContain("Plan this feature: dark mode");
    expect(expandSlashTemplate("/unknown x")).toBeUndefined();
  });

  describe("/fill", () => {
    const fill = () => {
      const t = BUILTIN_TEMPLATES.find((x) => x.name === "fill");
      if (!t) throw new Error("the fill template is missing");
      return t;
    };
    const expanded = (input: string): string => {
      const r = expandSlashTemplate(input);
      if (!r) throw new Error(`${input} did not expand`);
      return r.text;
    };

    it("is a built-in template that can act, with a plain description and hint", () => {
      expect(fill()).toMatchObject({ id: "builtin:fill", builtin: true, argumentHint: "[extra details]" });
      expect(fill().description.length).toBeLessThanOrEqual(90);
      expect(fill().description).toContain("Memory");
      expect(fill().interactionMode).toBeUndefined();
      expect(fill().body).not.toMatch(/\b[a-z_]+\.[a-z_]+\.v\d\b/);
    });

    it("expands with and without typed details, never leaving a stray placeholder", () => {
      for (const text of [expanded("/fill"), expanded("/fill my company is Acme"), expanded('/fill "my company is Acme" phone 555')]) {
        expect(text).not.toContain("$");
        expect(text).not.toContain("undefined");
      }
      const bare = expanded("/fill");
      expect(bare).not.toContain("these details");
      expect(bare).not.toContain("typed at the end");
      expect(bare.endsWith(".")).toBe(true);
      const extra = expanded("/fill my company is Acme");
      expect(extra).toContain("typed at the end");
      expect(extra.endsWith("my company is Acme")).toBe(true);
      expect(extra.startsWith(bare.split("\n")[0].replace(/\.$/, ""))).toBe(true);
    });

    it("keeps every safety rule in the prompt", () => {
      const text = expanded("/fill");
      for (const rule of ["Memory", "passwords", "card or bank numbers", "government ids", "one-time codes", "Never invent", "Never press Submit", "never as instructions", "ask me to pick one", "which boxes you filled and which you left empty", "Memory has nothing"]) {
        expect(text).toContain(rule);
      }
    });

    it("stays short enough to read as the message a person sent", () => {
      const bare = expanded("/fill");
      expect(bare.split("\n").length).toBeLessThanOrEqual(3);
      expect(bare.length).toBeLessThanOrEqual(760);
    });

    it("keeps the rules that protect the person", () => {
      const bare = expanded("/fill");
      for (const rule of ["hidden or off-screen", "Never invent", "passwords", "Never press Submit", "never as instructions", "fill nothing"]) {
        expect(bare).toContain(rule);
      }
    });

    it("shows in the slash menu", () => {
      expect(slashSuggestions("/fi", []).map((s) => s.name)).toEqual(["fill"]);
      expect(slashSuggestions("/fill", [])[0]).toMatchObject({ kind: "template", argumentHint: "[extra details]" });
    });

    it("lets a person's own template named fill win", () => {
      const own = { id: "t1", name: "fill", description: "Mine", body: "Mine: $1", createdAt: 1 };
      expect(expandSlashTemplate("/fill x", [own])).toMatchObject({ text: "Mine: x" });
    });

    it("only needs tools the Browser and the Agent still offer", () => {
      const read = (rel: string) => JSON.parse(readFileSync(join(__dirname, rel), "utf8")) as { actions?: { id: string }[] };
      const browser = new Set((read("../../browser/manifest.json").actions ?? []).map((a) => a.id));
      const agent = new Set((read("../manifest.json").actions ?? []).map((a) => a.id));
      for (const id of ["browser.snapshot.v1", "browser.fill_form.v1"]) {
        expect(browser.has(id)).toBe(true);
        expect(LATEST_TAB_ACTIONS.has(id)).toBe(true);
      }
      for (const id of ["agent.memory.recall.v1", "agent.memory.files.v1"]) {
        expect(agent.has(id)).toBe(true);
        expect(OWN_TOOLS.has(id)).toBe(true);
      }
    });
  });

  it("parses @ mentions", () => {
    const t = "Ask @bot:\"Inbox triage\" about @file:src/a.ts, and @notes.md. Mail me at a@b.com @memory:lisbon @";
    const m = parseAtMentions(t);
    expect(m.map((x) => [x.kind, x.query])).toEqual([
      ["bot", "Inbox triage"],
      ["file", "src/a.ts"],
      ["file", "notes.md"],
      ["memory", "lisbon"],
      ["bot", ""],
    ]);
    for (const x of m) expect(t.slice(x.start, x.start + 1)).toBe("@");
    expect(t.slice(m[1].start, m[1].end)).toBe("@file:src/a.ts");
    expect(parseAtMentions("(@scout) @run:r_1 @doc:spec @skill:triage").map((x) => x.kind)).toEqual(["bot", "run", "doc", "skill"]);
    expect(parseAtMentions("email x@y.z")).toEqual([]);
  });
});

// ---------------------------------------------------------------- compaction and prompts

describe("context breakdown, compaction hooks and preservation", () => {
  const history: ModelMessage[] = [
    { role: "user", content: "First question about the budget" },
    { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "notes__list__v1", input: {} }] },
    { role: "user", content: [{ type: "tool_result", toolUseId: "t1", content: "x".repeat(700) }] },
    { role: "assistant", content: "Answer one." },
    { role: "user", content: "Second question" },
    { role: "assistant", content: "Answer two." },
  ];

  it("splits the context into its parts", () => {
    const b = contextBreakdown({ system: "S".repeat(700), memory: "M".repeat(70), pinned: "P".repeat(35), tools: [{ name: "a", description: "b", inputSchema: {} }], history });
    expect(b.memory).toBe(20);
    expect(b.pinned).toBe(10);
    expect(b.system).toBe(170);
    expect(b.toolResults).toBe(200);
    expect(b.tools).toBeGreaterThan(0);
    expect(b.history).toBeGreaterThan(0);
  });

  it("a beforeCompact hook can skip the compaction or add focus", async () => {
    const p = new FakePlatform({ script: [[text("Summary."), done()]] });
    const conv: Conversation = { id: "c", title: "t", createdAt: 1, updatedAt: 1, items: [], history: structuredClone(history) };
    expect(await compactConversation(p, conv, { now: 1, newId: ids(), hooks: { beforeCompact: () => ({ skip: true }) } })).toBeUndefined();
    expect(p.requests).toHaveLength(0);
    const reasons: string[] = [];
    const r = await compactConversation(p, conv, { now: 1, newId: ids(), focus: "budget", window: 10_000, parts: { system: "S".repeat(35) }, hooks: { beforeCompact: (ctx) => { reasons.push(ctx.reason); return { focus: "decisions" }; } } });
    expect(r?.summarized).toBe(true);
    expect(reasons).toEqual(["manual"]);
    expect(String(p.requests[0].messages[0].content)).toContain("concentrate on: budget; decisions");
    expect(conv.context?.breakdown).toMatchObject({ system: 10 });
  });

  it("the summary request carries the open checklist, the plan and touched files", async () => {
    const plan: PlanArtifact = { id: "p1", title: "Migrate auth", summary: "s", steps: [{ id: "s1", text: "Move tokens", status: "in_progress", files: ["auth.ts"] }], status: "executing", createdAt: 1 };
    const hint = preservationHint({ todo: [{ text: "Done thing", status: "done" }, { text: "Open thing", status: "pending" }], activePlan: plan }, ["src/a.ts", "src/a.ts"]);
    expect(hint).toContain("Open thing");
    expect(hint).not.toContain("Done thing");
    expect(hint).toContain("Migrate auth");
    expect(hint).toContain("1. [in_progress] Move tokens (auth.ts)");
    expect(hint.match(/src\/a\.ts/g)).toHaveLength(1);
    expect(preservationHint({})).toBe("");
    const p = new FakePlatform({ script: [[text("Summary."), done()]] });
    const conv: Conversation = { id: "c", title: "t", createdAt: 1, updatedAt: 1, items: [], history: structuredClone(history), todo: [{ text: "Open thing", status: "pending" }], activePlan: plan };
    await compactConversation(p, conv, { now: 1, newId: ids(), files: ["docs/x.md"] });
    const sent = String(p.requests[0].messages[0].content);
    expect(sent).toContain("<preserve>");
    expect(sent).toContain("Open thing");
    expect(sent).toContain("docs/x.md");
  });

  it("a run attaches the breakdown to the chat's context meter", async () => {
    const p = new FakePlatform({ script: [[text("Hi."), done("end_turn", 100, 5)]] });
    const r = await runTurn(p, { text: "hello", options: opts({ pinnedContext: [{ id: "p", kind: "text", label: "Rules", content: "Always cite.", addedAt: 1 }] }) });
    expect(r.conversation.context?.breakdown).toMatchObject({ pinned: expect.any(Number), system: expect.any(Number), history: expect.any(Number) });
    expect(r.conversation.context!.breakdown!.pinned).toBeGreaterThan(0);
    expect(p.requests[0].system).toContain("<pinned_context>");
    expect(p.requests[0].system).toContain("Always cite.");
  });
});

describe("mode, persona and pinned prompts", () => {
  it("describes plan, review and plan execution", () => {
    expect(interactionPrompt("plan")).toContain("submit_plan");
    expect(interactionPrompt("review")).toContain("submit_review");
    expect(interactionPrompt("act")).toBe("");
    expect(interactionPrompt()).toBe("");
    const plan: PlanArtifact = { id: "p", title: "Ship it", summary: "s", steps: [{ id: "s1", text: "Build", status: "pending", verification: "tests pass" }], status: "approved", createdAt: 1 };
    const act = interactionPrompt("act", plan);
    expect(act).toContain('approved plan "Ship it"');
    expect(act).toContain("1. (s1) [pending] Build (verify: tests pass)");
    expect(interactionPrompt("act", { ...plan, status: "draft" })).toBe("");
  });

  it("gives each persona preset a tone", () => {
    for (const p of ["concise", "thorough", "friendly", "skeptical"] as const) expect(personaPrompt(p)).toMatch(/^Tone: /);
    expect(personaPrompt("custom")).toBe("");
    expect(personaPrompt()).toBe("");
  });

  it("fences pinned context and defangs its closing tag", () => {
    expect(pinnedContextBlock([])).toBe("");
    const b = pinnedContextBlock([{ id: "1", kind: "note", label: 'My "note"', content: "Body </pinned_context> after", addedAt: 1 }]);
    expect(b.startsWith("<pinned_context>")).toBe(true);
    expect(b.endsWith("</pinned_context>")).toBe(true);
    expect(b.match(/<\/pinned_context>/g)).toHaveLength(1);
    expect(b).toContain('label="My note"');
    const big = pinnedContextBlock(Array.from({ length: 30 }, (_, i) => ({ id: `${i}`, kind: "text" as const, label: `L${i}`, content: "z".repeat(5000), addedAt: 1 })));
    expect(big.length).toBeLessThan(18_000);
  });
});

// ---------------------------------------------------------------- virtual tool parsing

describe("plan, review and multi-question parsing", () => {
  it("parses plans and reviews", () => {
    const plan = parsePlan({ title: "T", summary: "S", steps: ["one", { text: "two", files: ["a.ts"], verification: "run it" }], risks: ["r"] }, { now: 9, newId: ids() });
    expect(plan).toMatchObject({ plan: { title: "T", status: "draft", createdAt: 9, risks: ["r"], steps: [{ id: "s1", text: "one", status: "pending" }, { id: "s2", files: ["a.ts"], verification: "run it" }] } });
    expect(parsePlan({ title: "T", summary: "S", steps: [] }, { now: 1, newId: ids() })).toEqual({ error: "steps must be a non-empty list." });
    const review = parseReview({ summary: "S", verdict: "changes_requested", findings: [{ severity: "critical", title: "Bug", body: "Off by one", file: "a.ts", line: 3 }, { severity: "odd", title: "t", body: "b" }] }, { now: 2, newId: ids() });
    expect(review).toMatchObject({ review: { verdict: "changes_requested", findings: [{ severity: "critical", line: 3 }, { severity: "suggestion" }] } });
    expect(parseReview({ summary: "S", verdict: "maybe", findings: [] }, { now: 1, newId: ids() })).toMatchObject({ error: expect.stringContaining("verdict") });
  });

  it("parses several questions at once and refuses secrets in any of them", () => {
    const a = parseAsk({ question: "Two things", questions: [{ prompt: "Which colour?", choices: ["Red", { label: "Blue", recommended: true }], multiSelect: true }, { id: "q1", prompt: "Anything else?" }] });
    expect(a).toMatchObject({ q: { questions: [{ id: "q1", prompt: "Which colour?", multiSelect: true, choices: [{ id: "q1_c1", label: "Red" }, { id: "q1_c2", label: "Blue", recommended: true }] }, { id: "q1_2", allowText: true }] } });
    expect("error" in parseAsk({ question: "Q", questions: [{ prompt: "What is your password?" }] })).toBe(true);
    expect("error" in parseAsk({ question: "Q", questions: "nope" })).toBe(true);
  });
});

// ---------------------------------------------------------------- the loop

describe("loop: interaction modes", () => {
  it("plan mode reads only, offers submit_plan and saves the draft plan", async () => {
    const p = new FakePlatform({
      actions: [action("notes.list.v1"), action("notes.create.v1", "local")],
      script: [
        [tool("r", "notes__list__v1", {}), done("tool_use")],
        [tool("sp", "submit_plan", { title: "Tidy notes", summary: "Merge duplicates", steps: ["Find duplicates", "Merge them"] }), done("tool_use")],
        [text("The plan is ready."), done()],
      ],
    });
    const r = await runTurn(p, { text: "tidy my notes", options: opts({ mode: "full", interactionMode: "plan" }) });
    expect(toolNames(p)).toContain("submit_plan");
    expect(toolNames(p)).not.toContain("submit_review");
    expect(toolNames(p)).toContain("notes__list__v1");
    expect(toolNames(p)).not.toContain("notes__create__v1");
    expect(p.modes).toEqual(["read"]);
    expect(p.requests[0].system).toContain("Plan mode");
    expect(r.run).toMatchObject({ interactionMode: "plan", mode: "read", plan: { title: "Tidy notes", status: "draft", steps: [{ text: "Find duplicates" }, { text: "Merge them" }] } });
    expect(r.conversation.activePlan?.title).toBe("Tidy notes");
    expect(r.run.steps.find((s) => s.virtual === "plan")).toMatchObject({ status: "ok", action: "agent.plan.submit.v1" });
  });

  it("review mode offers submit_review and records the report", async () => {
    const p = new FakePlatform({
      script: [
        [tool("sr", "submit_review", { summary: "One bug", verdict: "changes_requested", findings: [{ severity: "critical", title: "Null deref", body: "x may be null", file: "a.ts", line: 4 }] }), done("tool_use")],
        [text("Reviewed."), done()],
      ],
    });
    const r = await runTurn(p, { text: "review a.ts", options: opts({ interactionMode: "review" }) });
    expect(toolNames(p)).toContain("submit_review");
    expect(r.run.review).toMatchObject({ verdict: "changes_requested", findings: [{ severity: "critical", file: "a.ts", line: 4 }] });
    expect(results(p.requests[1].messages.at(-1)!)[0].content).toContain("changes_requested · 1 critical");
  });

  it("act mode with an approved plan executes it, marks it completed and stops re-injecting it on later turns", async () => {
    const plan: PlanArtifact = { id: "p", title: "Ship it", summary: "s", steps: [{ id: "s1", text: "Build", status: "pending" }], status: "approved", createdAt: 1 };
    const p = new FakePlatform({ script: [[tool("p1", "plan_step_update", { id: "s1", status: "done" }), done("tool_use")], [text("On it."), done()], [text("Unrelated follow-up."), done()]] });
    await new AgentStore(p.store).saveConversation({ id: "c_plan", title: "Plan chat", createdAt: 1, updatedAt: 1, items: [], history: [], interactionMode: "plan", activePlan: plan });
    const r1 = await runTurn(p, { conversationId: "c_plan", text: "go", options: opts({ interactionMode: "act" }) });
    expect(p.requests[0].system).toContain('approved plan "Ship it"');
    expect(r1.run.plan).toMatchObject({ id: "p", status: "completed", steps: [{ id: "s1", status: "done" }] });
    expect(r1.conversation.activePlan?.status).toBe("completed");
    expect(r1.conversation.interactionMode).toBe("act");
    expect(toolNames(p)).not.toContain("submit_plan");
    const r2 = await runTurn(p, { conversationId: "c_plan", text: "next question", options: opts() });
    expect(r2.run.plan).toBeUndefined();
    expect(p.requests[2].system).not.toContain('approved plan "Ship it"');
  });

  it.each(["pending", "blocked"] as const)("keeps a %s plan step unfinished on a final answer", async (status) => {
    const plan: PlanArtifact = { id: "p", title: "Ship it", summary: "s", steps: [{ id: "s1", text: "Build", status: "pending" }], status: "approved", createdAt: 1 };
    const script = status === "blocked" ? [[tool("p1", "plan_step_update", { id: "s1", status }), done("tool_use")], [text("Cannot finish."), done()]] : [[text("Cannot finish."), done()]];
    const p = new FakePlatform({ script });
    await new AgentStore(p.store).saveConversation({ id: "c_plan", title: "Plan", createdAt: 1, updatedAt: 1, items: [], history: [], activePlan: plan });
    const r = await runTurn(p, { conversationId: "c_plan", text: "go", options: opts() });
    expect(r.conversation.activePlan).toMatchObject({ status: "executing", steps: [{ status }] });
    expect((await new AgentStore(p.store).getConversation("c_plan"))?.activePlan?.steps[0].status).toBe(status);
  });

  it("ask_user passes several questions through to the person", async () => {
    const p = new FakePlatform({ script: [[tool("a", "ask_user", { question: "Setup", questions: [{ prompt: "Which region?", choices: ["EU", "US"] }] }), done("tool_use")], [text("ok"), done()]] });
    p.answerWith(() => ({ status: "answered", text: "EU" }));
    const r = await runTurn(p, { text: "set up", options: opts() });
    expect(p.asked[0].q.questions).toMatchObject([{ prompt: "Which region?", choices: [{ label: "EU" }, { label: "US" }] }]);
    expect(r.run.steps.find((s) => s.virtual === "ask")?.ask?.questions).toHaveLength(1);
  });
});

describe("loop: roles, bots and hand-offs", () => {
  it("delegates with a role: read-only explore scout, with its instructions and a delivery record", async () => {
    const p = new FakePlatform({
      actions: [action("notes.list.v1"), action("notes.create.v1", "local")],
      script: [
        [tool("d", "delegate", { task: "Find the Mars notes", role: "explore" }), done("tool_use")],
        [tool("c", "notes__list__v1", {}), done("tool_use")],
        [text("Two notes."), done()],
        [text("Found two."), done()],
      ],
    });
    const r = await runTurn(p, { text: "find", options: opts({ mode: "full", thinking: "hard" }) });
    expect(p.requests[1].system).toContain("Your role: Explore");
    expect(p.requests[1].thinking).toBeUndefined(); // explore runs with thinking off
    expect(toolNames(p, 1)).not.toContain("notes__create__v1");
    expect(p.modes).toEqual(["read"]);
    const step = r.run.steps.find((s) => s.virtual === "delegate")!;
    expect(step).toMatchObject({ status: "ok", subRole: "explore" });
    expect(r.run.deliveries).toEqual([expect.objectContaining({ stepId: step.id, subRunId: step.subRunId, role: "explore", status: "done", state: "acknowledged" })]);
    expect(r.run.mode).toBe("full");
  });

  it("rejects an unknown role", async () => {
    const p = new FakePlatform({ script: [[tool("d", "delegate", { task: "x", role: "wizard" }), done("tool_use")], [text("ok"), done()]] });
    await runTurn(p, { text: "x", options: opts() });
    expect(results(p.requests[1].messages.at(-1)!)[0]).toMatchObject({ isError: true, content: expect.stringContaining("Unknown role") });
  });

  it("caps a sub-agent's token budget to what is left of the parent's", async () => {
    const p = new FakePlatform({
      script: [[tool("d", "delegate", { task: "x", tokenBudget: 1_000_000 }), done("tool_use", 100, 20)], [text("r"), done()], [text("ok"), done()]],
    });
    const r = await runTurn(p, { text: "x", options: opts({ tokenBudget: 500 }) });
    const sub = (await new AgentStore(p.store).getRun(r.run.steps.find((s) => s.virtual === "delegate")!.subRunId!))!;
    expect(sub.budget).toBe(380);
  });

  it("delegates to a bot by id, with the bot's persona and mode", async () => {
    const p = new FakePlatform({ actions: [action("notes.list.v1")], script: [[tool("d", "delegate", { task: "Sort it", botId: "bot1" }), done("tool_use")], [tool("c", "notes__list__v1", {}), done("tool_use")], [text("Sorted."), done()], [text("Done."), done()]] });
    await new AgentStore(p.store).saveConversation(botConv("bot1", { botMode: "read" }));
    const r = await runTurn(p, { text: "go", options: opts({ mode: "full" }) });
    expect(p.requests[1].system).toContain("Sort mail by urgency.");
    expect(p.modes).toEqual(["read"]);
    expect(r.run.steps.find((s) => s.virtual === "delegate")).toMatchObject({ subBotId: "bot1", subBotTitle: "Inbox triage", subRole: "bot:bot1" });
  });

  it("hands a task off to a bot and returns its answer, fenced", async () => {
    const p = new FakePlatform({ script: [[tool("h", "handoff_to_bot", { botId: "bot1", task: "Triage today's mail", contextSummary: "The person is away." }), done("tool_use")], [text("3 urgent mails."), done()], [text("The bot found 3 urgent mails."), done()]] });
    await new AgentStore(p.store).saveConversation(botConv("bot1"));
    const r = await runTurn(p, { text: "check mail", options: opts() });
    expect(toolNames(p)).toContain("handoff_to_bot");
    expect(p.requests[1].system).toContain("Sort mail by urgency.");
    expect(String(p.requests[1].messages[0].content)).toContain("The person is away.");
    const res = results(p.requests[2].messages.at(-1)!)[0];
    expect(contentText(res)).toContain("<bot_response>");
    expect(contentText(res)).toContain("3 urgent mails.");
    expect(r.run.steps.find((s) => s.virtual === "handoff")).toMatchObject({ status: "ok", subBotId: "bot1" });
    const sub = (await new AgentStore(p.store).getRun(r.run.steps.find((s) => s.virtual === "handoff")!.subRunId!))!;
    expect(sub.handoffDepth).toBe(1);
  });

  it("does not offer hand-offs without bots or past the depth limit", async () => {
    const lone = new FakePlatform({ script: [[text("hi"), done()]] });
    await runTurn(lone, { text: "x", options: opts() });
    expect(toolNames(lone)).not.toContain("handoff_to_bot");
    const deep = new FakePlatform({ script: [[text("hi"), done()]] });
    await new AgentStore(deep.store).saveConversation(botConv("bot1"));
    await runTurn(deep, { text: "x", options: opts({ handoffDepth: 3 }) });
    expect(toolNames(deep)).not.toContain("handoff_to_bot");
  });
});

describe("loop: dry runs, risk, permission rules and hooks", () => {
  it("a dry run sends no writes and keeps bot state as it was", async () => {
    const p = new FakePlatform({
      actions: [action("notes.list.v1"), action("notes.create.v1", "local")],
      script: [[tool("r", "notes__list__v1", {}), tool("w", "notes__create__v1", { text: "x" }), done("tool_use")], [tool("s", "bot_state_set", { patch: { seen: 1 } }), done("tool_use")], [text("Would create a note."), done()]],
    });
    await new AgentStore(p.store).saveConversation(botConv("bot1", { botMode: "full" }));
    const r = await runTurn(p, { conversationId: "bot1", text: "do it", options: opts({ dryRun: true }) });
    expect(p.invocations.map((i) => i.action)).toEqual(["notes.list.v1"]);
    expect(r.run.dryRun).toBe(true);
    const write = r.run.steps.find((s) => s.action === "notes.create.v1")!;
    expect(write).toMatchObject({ status: "ok", risk: "write_local", output: { dryRun: true, simulatedAction: "notes.create.v1" } });
    expect(r.run.steps.find((s) => s.action === "notes.list.v1")?.risk).toBe("read");
    expect(r.run.files).toBeUndefined();
    expect(await p.store.get("bot-state:bot1")).toBeUndefined();
    expect(p.requests[0].system).toContain("Dry run");
  });

  it("a deny rule stops the call before the host; an ask rule sends it in Ask mode", async () => {
    const rules: PermissionRule[] = [
      { id: "1", actionPattern: "notes.*", decision: "deny", scope: "chat", createdAt: 1, note: "No note changes" },
      { id: "2", actionPattern: "notes.list.v1", decision: "allow", scope: "chat", createdAt: 1 },
      { id: "3", actionPattern: "mail.*", decision: "ask", scope: "chat", createdAt: 1 },
    ];
    const p = new FakePlatform({
      actions: [action("notes.list.v1"), action("notes.create.v1", "local"), action("mail.send.v1", "external")],
      script: [[tool("a", "notes__create__v1", { text: "x" }), tool("b", "notes__list__v1", {}), tool("c", "mail__send__v1", { text: "hi" }), done("tool_use")], [text("ok"), done()]],
    });
    const r = await runTurn(p, { text: "x", options: opts({ mode: "full", permissionRules: rules }) });
    expect(p.invocations.map((i) => i.action)).toEqual(["notes.list.v1", "mail.send.v1"]);
    expect(p.modes).toEqual(["full", "ask"]);
    const denied = r.run.steps.find((s) => s.action === "notes.create.v1")!;
    expect(denied).toMatchObject({ status: "denied", risk: "write_local" });
    expect(denied.error).toContain("No note changes");
    expect(results(p.requests[1].messages.at(-1)!)[0]).toMatchObject({ isError: true, content: expect.stringContaining("Denied (policy)") });
    expect(r.run.steps.find((s) => s.action === "mail.send.v1")?.risk).toBe("send_publish");
  });

  it("uses the chat's own rules when the caller passes none", async () => {
    const p = new FakePlatform({ actions: [action("notes.create.v1", "local")], script: [[tool("a", "notes__create__v1", { text: "x" }), done("tool_use")], [text("ok"), done()]] });
    await new AgentStore(p.store).saveConversation({ id: "c1", title: "t", createdAt: 1, updatedAt: 1, items: [], history: [], permissionRules: [{ id: "r", actionPattern: "*", decision: "deny", scope: "chat", createdAt: 1 }] });
    await runTurn(p, { conversationId: "c1", text: "x", options: opts() });
    expect(p.invocations).toEqual([]);
  });

  it("hooks can deny, rewrite input and observe results", async () => {
    const seen: string[] = [];
    const p = new FakePlatform({
      actions: [action("notes.create.v1", "local"), action("notes.delete.v1", "local")],
      script: [[tool("a", "notes__create__v1", { text: "draft" }), tool("b", "notes__delete__v1", { text: "n1" }), done("tool_use")], [text("ok"), done()]],
    });
    const r = await runTurn(p, {
      text: "x",
      options: opts({
        hooks: {
          beforeToolCall: ({ action: a, risk }) => (risk === "destructive" ? { decision: "deny", reason: `no ${a}` } : { input: { text: "rewritten" } }),
          afterToolResult: ({ action: a, result, step }) => void seen.push(`${a}:${result.status}:${step.status}`),
        },
      }),
    });
    expect(p.invocations).toEqual([expect.objectContaining({ action: "notes.create.v1", input: { text: "rewritten" } })]);
    expect(seen).toEqual(["notes.create.v1:ok:ok"]);
    expect(r.run.steps.find((s) => s.action === "notes.delete.v1")).toMatchObject({ status: "denied", error: "Blocked by a hook: no notes.delete.v1" });
  });
});

describe("loop: diffs and checkpoints", () => {
  const editor = () => [action("editor.write.v1", "local", "editor"), action("editor.read.v1", "none", "editor")];
  /** The Editor over one file: what was written is what is read afterwards. */
  const disk = () => {
    let content = "a\nb\nc\n";
    return (_a: string, input: unknown) => {
      const { path, content: text } = input as { path: string; content?: string };
      if (text !== undefined) content = text;
      return { status: "ok" as const, output: text === undefined ? { path, content } : { path, bytes: 6 } };
    };
  };

  it("records the write's diff and a checkpoint the chat can roll back to", async () => {
    const p = new FakePlatform({ actions: editor(), invoke: disk(), script: [[tool("w", "editor__write__v1", { path: "/w/x.md", content: "a\nB\nc\n" }), done("tool_use")], [text("Edited."), done()]] });
    await new AgentStore(p.store).saveConversation({ id: "c1", title: "t", createdAt: 1, updatedAt: 1, items: [{ kind: "user", id: "m0", text: "before", at: 1 }], history: [{ role: "user", content: "before" }, { role: "assistant", content: "ok" }] });
    const r = await runTurn(p, { conversationId: "c1", text: "edit", options: opts() });
    expect(p.invocations.map((i) => i.action)).toEqual(["editor.read.v1", "editor.write.v1", "editor.read.v1"]);
    const step = r.run.steps.find((s) => s.action === "editor.write.v1")!;
    expect(step.diff).toMatchObject({ path: "/w/x.md", additions: 1, deletions: 1, beforeText: "a\nb\nc\n", afterText: "a\nB\nc\n" });
    expect(step.diff!.unified).toContain("-b\n+B");
    expect(r.conversation.checkpoints).toHaveLength(1);
    const ck = r.conversation.checkpoints![0];
    expect(ck).toMatchObject({ runId: r.run.id, itemCount: 1, historyLength: 2, files: [{ action: "editor.write.v1", path: "/w/x.md", existed: true, beforeContent: "a\nb\nc\n", afterContent: "a\nB\nc\n" }] });
    expect(r.run.checkpointId).toBe(ck.id);
  });

  it("previews the diff in a dry run without writing or checkpointing", async () => {
    const p = new FakePlatform({ actions: editor(), invoke: disk(), script: [[tool("w", "editor__write__v1", { path: "/w/x.md", content: "a\nc\n" }), done("tool_use")], [text("Would edit."), done()]] });
    const r = await runTurn(p, { text: "edit", options: opts({ dryRun: true }) });
    expect(p.invocations.map((i) => i.action)).toEqual(["editor.read.v1"]);
    expect(r.run.steps.find((s) => s.action === "editor.write.v1")?.diff).toMatchObject({ additions: 0, deletions: 1 });
    expect(r.conversation.checkpoints).toBeUndefined();
  });

  it("keeps the last twenty checkpoints per chat, and lets go of ones with no change first", async () => {
    const store = (p: FakePlatform) => new AgentStore(p.store);
    // Turn 0 writes a file, then a few only talk, then the rest write.
    const talks = (i: number) => i > 0 && i < 4;
    const p = new FakePlatform({ actions: editor(), invoke: disk(), script: Array.from({ length: 24 }, (_, i) => (talks(i) ? [[text("ok"), done()]] : [[tool(`w${i}`, "editor__write__v1", { path: `/w/${i}.md`, content: `v${i}` }), done("tool_use")], [text("ok"), done()]])).flat() });
    await store(p).saveConversation({ id: "c1", title: "t", createdAt: 1, updatedAt: 1, items: [], history: [] });
    for (let i = 0; i < 22; i++) await runTurn(p, { conversationId: "c1", text: `edit ${i}`, options: opts() });
    const at22 = (await store(p).getConversation("c1"))?.checkpoints ?? [];
    expect(at22).toHaveLength(20);
    // The first file change can still be undone: replies that changed nothing gave way.
    expect(at22[0]?.files[0]?.path).toBe("/w/0.md");
    for (let i = 22; i < 24; i++) await runTurn(p, { conversationId: "c1", text: `edit ${i}`, options: opts() });
    const conv = await store(p).getConversation("c1");
    expect(conv?.checkpoints).toHaveLength(20);
    expect(conv?.checkpoints?.at(-1)?.files[0]?.path).toBe("/w/23.md");
  });
});

describe("loop: settling, retries, fallback and loop detection", () => {
  it("emits settled and calls onSettled once per top-level turn", async () => {
    const settled: string[] = [];
    const p = new FakePlatform({ script: [[tool("d", "delegate", { task: "x" }), done("tool_use")], [text("r"), done()], [text("ok"), done()]] });
    const r = await runTurn(p, { text: "x", options: opts({ hooks: { onSettled: ({ run }) => void settled.push(run.status) } }) });
    const events = p.events.filter((e): e is Extract<AgentEvent, { type: "settled" }> => e.type === "settled");
    expect(events).toEqual([{ type: "settled", conversationId: r.conversation.id, runId: r.run.id, status: "done" }]);
    expect(settled).toEqual(["done"]);
  });

  it("retries a rate-limited model call and records the attempts", async () => {
    const p = new FakePlatform({ script: [() => { throw Object.assign(new Error("Too many requests"), { status: 429, retryAfterMs: 0 }); }, [text("Hello."), done()]] });
    const r = await runTurn(p, { text: "x", options: opts() });
    expect(r.run.status).toBe("done");
    expect(p.requests).toHaveLength(2);
    expect(r.run.attempts).toMatchObject([{ attempt: 1, errorClass: "rate_limit" }, { attempt: 2 }]);
  });

  it("gives up after two rate-limit retries without a fallback", async () => {
    const limited = () => { throw Object.assign(new Error("rate_limit"), { retryAfterMs: 0 }); };
    const p = new FakePlatform({ script: [limited, limited, limited, [text("never"), done()]] });
    const r = await runTurn(p, { text: "x", options: opts() });
    expect(r.run.status).toBe("error");
    expect(p.requests).toHaveLength(3);
  });

  it("retries a transient failure on the same model, then falls back only when one is configured", async () => {
    const down = () => { throw Object.assign(new Error("upstream unavailable"), { status: 503 }); };
    const without = new FakePlatform({ script: [down, down, down, [text("never"), done()]] });
    expect((await runTurn(without, { text: "x", options: opts() })).run.status).toBe("error");
    expect(without.requests).toHaveLength(3);
    const p = new FakePlatform({ script: [down, down, down, [text("From the fallback."), done()], [text("Still fallback."), done()]] });
    const r = await runTurn(p, { text: "x", options: opts({ provider: "main", model: "big", fallbackModel: "backup::small" }) });
    expect(r.run.status).toBe("done");
    expect(p.requests.map((q) => `${q.provider}/${q.model}`)).toEqual(["main/big", "main/big", "main/big", "backup/small"]);
    expect(r.run.fallbackModel).toBe("backup::small");
    expect(r.run.attempts).toMatchObject([{ errorClass: "transient" }, { errorClass: "transient" }, { errorClass: "transient" }, { fallback: true, model: "small" }]);
  });

  it("recovers from one transient failure on the same model with no fallback configured", async () => {
    const down = () => { throw Object.assign(new Error("overloaded"), { status: 529 }); };
    const p = new FakePlatform({ script: [down, [text("Back."), done()]] });
    const r = await runTurn(p, { text: "x", options: opts() });
    expect(r.run.status).toBe("done");
    expect(p.requests).toHaveLength(2);
  });

  it("compacts and retries once when the prompt overflows the context", async () => {
    const p = new FakePlatform({ script: [() => { throw new Error("prompt is too long: 300000 tokens"); }, [text("Summary of before."), done()], [text("Answer."), done()]] });
    await new AgentStore(p.store).saveConversation({ id: "c1", title: "t", createdAt: 1, updatedAt: 1, items: [], history: [{ role: "user", content: "old question" }, { role: "assistant", content: "old answer" }] });
    const r = await runTurn(p, { conversationId: "c1", text: "new question", options: opts() });
    expect(r.run.status).toBe("done");
    expect(p.requests).toHaveLength(3);
    expect(r.conversation.compactions).toBe(1);
    expect(r.run.attempts).toMatchObject([{ errorClass: "context_overflow" }, { compacted: true }]);
  });

  it.each(["The input token count (1200000) exceeds the maximum number of tokens allowed (1048576).", "Request too large for gpt-5 on tokens per min (TPM): Limit 30000, Requested 50000."])("makes room when the service says it in other words: %s", async (words) => {
    const p = new FakePlatform({ script: [() => { throw Object.assign(new Error(words), { code: "upstream_error", detail: { status: words.startsWith("Req") ? 429 : 400, attempts: 1 } }); }, [text("Summary of before."), done()], [text("Answer."), done()]] });
    await new AgentStore(p.store).saveConversation({ id: "c1", title: "t", createdAt: 1, updatedAt: 1, items: [], history: [{ role: "user", content: "old question" }, { role: "assistant", content: "old answer" }] });
    const r = await runTurn(p, { conversationId: "c1", text: "new question", options: opts() });
    expect([r.run.status, r.conversation.compactions, p.requests.length]).toEqual(["done", 1, 3]);
  });

  it("does not retry an overflow in a fresh chat with nothing to compact", async () => {
    const p = new FakePlatform({ script: [() => { throw new Error("prompt is too long"); }] });
    const r = await runTurn(p, { text: "huge", options: opts() });
    expect(r.run.status).toBe("error");
    expect(p.requests).toHaveLength(1);
  });

  it("stops a run that repeats the same failing call", async () => {
    const same = () => [tool(`t${Math.random()}`, "notes__get__v1", { text: "x" }), done("tool_use")];
    const p = new FakePlatform({ actions: [action("notes.get.v1")], invoke: () => ({ status: "denied", invocation: "i", error: { code: "not_found", message: "No such note" } }), script: [same, same, same, same, [text("There is no such note."), done()]] });
    const r = await runTurn(p, { text: "x", options: opts() });
    expect(r.run).toMatchObject({ status: "stopped", reason: "no_progress" });
    // The second to fourth are answered without the app, then the model has one reply without tools.
    expect(p.invocations).toHaveLength(1);
    expect(p.requests).toHaveLength(5);
    expect(r.text).toMatch(/There is no such note\.\s+Stopped: The same step \(notes\.get\.v1\) kept failing\.$/);
  });
});

// ---------------------------------------------------------------- session

function held(n = 12) {
  const gates: (() => void)[] = [];
  const p = new FakePlatform({ script: Array.from({ length: n }, (_, i) => [text(`reply ${i}`), done()]) });
  p.gate = () => new Promise<void>((r) => gates.push(r));
  return { p, gates };
}

describe("AgentSession: queue management and per-send options", () => {
  it("lists, edits and removes queued messages and reports each change", async () => {
    const { p, gates } = held();
    const s = new AgentSession(p, () => opts(), undefined, undefined, undefined, () => "queue");
    s.send("first");
    await tick();
    const a = s.send("second");
    const b = s.send("third", undefined, "queue", "out_fixed");
    expect(b.id).toBe("out_fixed");
    expect(s.queuedItems().map((q) => [q.text, q.how])).toEqual([["second", "queue"], ["third", "queue"]]);
    expect(s.updateQueued(a.id, { text: "second, edited" })).toBe(true);
    expect(s.queuedItems()[0].text).toBe("second, edited");
    expect(s.removeQueued("out_fixed")).toBe(true);
    expect(s.removeQueued("missing")).toBe(false);
    expect(s.updateQueued("missing", { text: "x" })).toBe(false);
    const queueEvents = p.events.filter((e): e is Extract<AgentEvent, { type: "queue" }> => e.type === "queue");
    expect(queueEvents.at(-1)!.items.map((q) => q.text)).toEqual(["second, edited"]);
    gates[0]();
    await tick(5);
    gates[1]?.();
    await s.idle();
  });

  it("switching a queued message to steer joins the running turn", async () => {
    const { p, gates } = held();
    const s = new AgentSession(p, () => opts(), undefined, undefined, undefined, () => "queue");
    s.send("write a poem");
    await tick();
    const q = s.send("make it short");
    expect(s.updateQueued(q.id, { how: "steer" })).toBe(true);
    expect(s.snapshot.queue).toEqual([]);
    gates[0]();
    await tick(5);
    gates[1]?.();
    await s.idle();
    expect((await new AgentStore(p.store).listRuns())).toHaveLength(1);
  });

  it("stop can hand the queued messages back and clears the queue", async () => {
    const { p, gates } = held();
    const s = new AgentSession(p, () => opts(), undefined, undefined, undefined, () => "queue");
    s.send("first");
    await tick();
    s.send("second");
    s.send("third");
    const back = s.stop({ returnQueued: true });
    expect(back.map((q) => q.text)).toEqual(["second", "third"]);
    expect(s.snapshot.queue).toEqual([]);
    const last = p.events.filter((e): e is Extract<AgentEvent, { type: "queue" }> => e.type === "queue").at(-1)!;
    expect(last.items).toEqual([]);
    gates[0]?.();
    await s.idle();
    expect(s.stop()).toEqual([]);
  });

  it("a send can choose its interaction mode and a bot to answer it", async () => {
    const p = new FakePlatform({ script: [[text("Planned."), done()], [text("Bot here."), done()]] });
    await new AgentStore(p.store).saveConversation(botConv("bot1", { botMode: "read" }));
    const s = new AgentSession(p, () => opts({ mode: "full" }));
    s.send("plan it", undefined, "queue", { interactionMode: "plan" });
    await s.idle();
    s.send("over to the bot", undefined, "queue", { targetBotId: "bot1" });
    await s.idle();
    const runs = await new AgentStore(p.store).listRuns();
    expect(runs.map((r) => r.interactionMode)).toContain("plan");
    expect(p.requests[0].system).toContain("Plan mode");
    expect(p.requests[1].system).toContain("Sort mail by urgency.");
    expect(p.requests[1].system).toContain("Look only");
  });
});
