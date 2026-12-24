import { describe, expect, it } from "vitest";
import type { ApprovalRequest } from "@mini/types";
import { answerText, buildAnswer, decisionLabel, decisionsFor, looksSecret, questionOf, taskSite } from "../requests/logic";
import { bodyOf, consentText, draftOfServer, emptyMcpDraft, parsePairs, primaryAction, splitArgs, validateMcp, type McpServer } from "../settings/mcpServersModel";

const q = (detail: any, o: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: "req_q", kind: "question", actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" }, summary: "Which account?", detail, risk: "low", status: "pending", limits: {},
  createdAt: 0, expiresAt: 30 * 60_000, routedTo: "user", task: "run_1", ...o,
});

describe("question requests", () => {
  it("reads choices, text and waitFor from detail", () => {
    const v = questionOf(q({ prompt: "Which account?", choices: [{ id: "work", label: "Work" }, { id: "home", label: "Home" }], allowText: true, waitFor: null }))!;
    expect(v.choices.map((c) => c.id)).toEqual(["work", "home"]);
    expect(v.allowText).toBe(true);
    expect(v.waitFor).toBeUndefined();
    const w = questionOf(q({ prompt: "Sign in", waitFor: { kind: "sign-in", tabId: "t1" } }))!;
    expect(w.waitFor).toMatchObject({ kind: "sign-in", label: "Sign in", tabId: "t1" });
    expect(questionOf({ ...q({}), kind: "action" })).toBeUndefined();
  });
  it("has no allow/deny buttons: it is answered with its own form", () => {
    expect(decisionsFor("question")).toEqual([]);
  });
  it("builds the answer body, refusing anything the host would refuse", () => {
    const v = questionOf(q({ prompt: "p", choices: [{ id: "a", label: "A" }], allowText: true }))!;
    expect(buildAnswer(v, { choiceId: "a" }).answer).toEqual({ choiceId: "a" });
    expect(buildAnswer(v, { choiceId: "a", text: " because " }).answer).toEqual({ choiceId: "a", text: "because" });
    expect(buildAnswer(v, { text: "  hello " }).answer).toEqual({ text: "hello" });
    expect(buildAnswer(v, { choiceId: "zzz" }).problem).toMatch(/Pick one/);
    expect(buildAnswer(v, {}).problem).toMatch(/Pick a choice or write/);
    expect(buildAnswer(v, { text: "x".repeat(2001) }).problem).toMatch(/under 2000/);
    const choicesOnly = questionOf(q({ prompt: "p", choices: [{ id: "a", label: "A" }] }))!;
    expect(buildAnswer(choicesOnly, { text: "free" }).problem).toBeDefined();
    const wait = questionOf(q({ prompt: "Sign in", waitFor: { kind: "sign-in" } }))!;
    expect(buildAnswer(wait, {}).answer).toEqual({ done: true });
  });
  it("warns when free text looks like a secret", () => {
    expect(looksSecret("my password: hunter2")).toBe(true);
    expect(looksSecret("otp = 123456")).toBe(true);
    expect(looksSecret("the blue one")).toBe(false);
  });
  it("shows the stored answer", () => {
    const base = { choices: [{ id: "a", label: "Alpha" }], allowText: true };
    expect(answerText(q({ prompt: "p", ...base, answer: { choiceId: "a", text: "yes" } }, { status: "allowed" }))).toBe("Alpha: yes");
    expect(answerText(q({ prompt: "p", waitFor: { kind: "mfa" }, answer: { done: true } }, { status: "allowed" }))).toBe("Done");
    expect(answerText(q({ prompt: "p", ...base }))).toBeUndefined();
    expect(decisionLabel("answer", "allowed")).toBe("Answered");
  });
});

describe("allow_task_site", () => {
  const action = (detail: any, o: Partial<ApprovalRequest> = {}): ApprovalRequest => q(detail, { kind: "action", action: "browser.click.v1", summary: "Click", ...o });
  it("is offered only for a site-scoped action request in a task", () => {
    expect(taskSite(action({ whereKind: "site", where: "shop.example" }))).toBe("shop.example");
    expect(taskSite(action({ whereKind: "path", where: "/tmp" }))).toBeUndefined();
    expect(taskSite(action({ whereKind: "site", where: "shop.example" }, { task: undefined }))).toBeUndefined();
    const r = action({ whereKind: "site", where: "shop.example" });
    expect(decisionsFor("action", r).map((d) => d.decision)).toEqual(["deny", "allow_once", "allow_task_site", "allow_task", "allow_always"]);
    expect(decisionsFor("action", r)[2]!.label).toBe("Allow shop.example for this task");
    expect(decisionsFor("action").map((d) => d.decision)).toEqual(["deny", "allow_once", "allow_task", "allow_always"]);
  });
  it("labels the decision", () => { expect(decisionLabel("allow_task_site", "allowed")).toMatch(/site/); });
});

describe("MCP servers settings", () => {
  const server = (o: Partial<McpServer> = {}): McpServer => ({ name: "files", transport: "stdio", command: "npx", args: ["-y", "srv"], env: {}, headers: {}, enabled: true, consented: false, status: "needs_consent", sideEffect: "external", tools: [], ...o });
  it("picks the primary button from the state", () => {
    expect(primaryAction(server())).toEqual({ label: "Allow and start", action: "start" });
    expect(primaryAction(server({ consented: true, status: "idle" }))).toEqual({ label: "Start", action: "start" });
    expect(primaryAction(server({ status: "running" }))).toEqual({ label: "Stop", action: "stop" });
    expect(primaryAction(server({ enabled: false, status: "disabled" }))).toEqual({ label: "Turn on", action: "enable" });
    expect(primaryAction(server({ status: "error" }))!.label).toBe("Try again");
  });
  it("says what consent runs", () => {
    expect(consentText(server())).toContain("run npx -y srv");
    expect(consentText(server({ transport: "http", url: "https://x.example/mcp" }))).toContain("connect to https://x.example/mcp");
  });
  it("validates the form", () => {
    const d = { ...emptyMcpDraft(), name: "Bad Name" };
    expect(validateMcp(d, [], false).name).toBeDefined();
    expect(validateMcp({ ...d, name: "ok" }, [], false).command).toBeDefined();
    expect(validateMcp({ ...d, name: "files", command: "npx" }, ["files"], false).name).toMatch(/already/);
    expect(validateMcp({ ...d, name: "files", command: "npx" }, ["files"], true)).toEqual({});
    expect(validateMcp({ ...d, name: "h", transport: "http", url: "ftp://x" }, [], false).url).toBeDefined();
    expect(validateMcp({ ...d, name: "h", command: "x", env: "API_KEY=sk-live-123" }, [], false).env).toBeUndefined(); // the host moves it to the Vault
    expect(validateMcp({ ...d, name: "h", command: "x", env: "API_KEY=vault:vi_1" }, [], false).env).toBeUndefined();
    expect(validateMcp({ ...d, name: "h", command: "x", env: "oops" }, [], false).env).toMatch(/NAME=value/);
    expect(validateMcp({ ...d, name: "h", transport: "http", url: "https://a.example", headers: "Authorization: Bearer abc" }, [], false).headers).toMatch(/Vault/);
  });
  it("builds the request body and round-trips a server", () => {
    const d = { ...emptyMcpDraft(), name: "files", command: "npx", args: '-y "my pkg" /tmp', env: "A=1\n# c\nB=vault:vi_2", sideEffect: "local" as const };
    expect(bodyOf(d)).toEqual({ command: "npx", args: ["-y", "my pkg", "/tmp"], env: { A: "1", B: "vault:vi_2" }, sideEffect: "local" });
    expect(bodyOf({ ...emptyMcpDraft(), transport: "http", url: " https://a.example/mcp ", headers: "X-Key: ${vault:vi_3}" })).toEqual({ url: "https://a.example/mcp", headers: { "X-Key": "${vault:vi_3}" } });
    const s = server({ args: ["-y", "my pkg"], env: { A: "1" } });
    expect(draftOfServer(s).args).toBe('-y "my pkg"');
    expect(splitArgs(draftOfServer(s).args)).toEqual(["-y", "my pkg"]);
    expect(parsePairs("A=1=2", "variable").value).toEqual({ A: "1=2" });
  });
});
