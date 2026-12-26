import { describe, expect, it } from "vitest";
import type { Rule } from "@mini/types";
import { getSetting, withSetting, asMode } from "../settings/core";
import { ACTOR_KINDS, draftOf, emptyDraft, isOrgRule, normalise, orderRules, ruleSource, scopeText, validateRule } from "../settings/rules";
import { connectBody, inviteFields, normalisePortalUrl, parseInvite, validateConnect, type ConnectForm } from "../settings/accountsLogic";
import { modelOptions, parseModels, providerBody, validateProvider, ROUTING_TASKS } from "../settings/modelsLogic";
import { emptyItem, filterItems, itemBody, mask, revealedFields, validateItem } from "../settings/vaultLogic";
import { folderError, teamFolderRows, validateWorkspace } from "../settings/workspacesLogic";
import { mcpHelp } from "../settings/mcp";

const rule = (o: Partial<Rule> = {}): Rule => ({ id: "r1", actorKind: "agent", actionPattern: "terminal.*", where: "*", decision: "ask", source: "local", createdAt: 1, ...o });

describe("core settings", () => {
  it("reads flat and nested keys", () => {
    expect(getSetting({ "agent.mode": "full" }, "agent.mode", "ask")).toBe("full");
    expect(getSetting({ agent: { mode: "read" } }, "agent.mode", "ask")).toBe("read");
    expect(getSetting({}, "agent.mode", "ask")).toBe("ask");
    expect(getSetting(undefined, "a.b", 1)).toBe(1);
    expect(getSetting({ appearance: "dark" }, "appearance.theme", "x")).toBe("x");
  });
  it("writes while keeping the shape", () => {
    expect(withSetting({ x: 1 }, "agent.mode", "full")).toEqual({ x: 1, "agent.mode": "full" });
    expect(withSetting({ "agent.mode": "ask" }, "agent.mode", "read")).toEqual({ "agent.mode": "read" });
    expect(withSetting({ agent: { mode: "ask", other: 1 } }, "agent.mode", "full")).toEqual({ agent: { mode: "full", other: 1 } });
    expect(withSetting(undefined, "a", 1)).toEqual({ a: 1 });
  });
  it("does not mutate its input", () => {
    const s = { agent: { mode: "ask" } };
    withSetting(s, "agent.mode", "full");
    expect(s.agent.mode).toBe("ask");
  });
  it("coerces the agent mode", () => {
    expect(asMode("full")).toBe("full");
    expect(asMode("wat")).toBe("ask");
    expect(asMode(undefined)).toBe("ask");
  });
});

describe("rule editing", () => {
  it("accepts good rules", () => {
    expect(validateRule({ ...emptyDraft(), actionPattern: "terminal.*", where: "git push" })).toEqual({});
    expect(validateRule({ ...emptyDraft(), actionPattern: "cap:vault.fill" })).toEqual({});
    expect(validateRule({ ...emptyDraft(), actionPattern: "*" })).toEqual({});
  });
  it("rejects bad patterns, places and choices", () => {
    expect(validateRule({ ...emptyDraft(), actionPattern: "" }).actionPattern).toMatch(/Enter an action/);
    expect(validateRule({ ...emptyDraft(), actionPattern: "has space" }).actionPattern).toMatch(/letters/);
    expect(validateRule({ ...emptyDraft(), actionPattern: "x".repeat(200) }).actionPattern).toMatch(/too long/);
    expect(validateRule({ ...emptyDraft(), actionPattern: "a.b", where: "  " }).where).toMatch(/\*/);
    expect(validateRule({ ...emptyDraft(), actionPattern: "a.b", decision: "maybe" as never }).decision).toBeDefined();
    expect(validateRule({ ...emptyDraft(), actionPattern: "a.b", actorKind: "robot" as never }).actorKind).toBeDefined();
  });
  it("catches duplicates but not the rule being edited", () => {
    const others = [rule({ id: "r1", actionPattern: "terminal.*", where: "*" })];
    expect(validateRule({ ...emptyDraft(), actionPattern: "terminal.*" }, others).actionPattern).toMatch(/already exists/);
    expect(validateRule({ ...emptyDraft(), actionPattern: "terminal.*" }, others, "r1")).toEqual({});
    expect(validateRule({ ...emptyDraft(), actionPattern: "terminal.*", actorKind: "user" }, others)).toEqual({});
  });
  it("normalises and round-trips drafts", () => {
    expect(normalise({ ...emptyDraft(), actionPattern: "  a.b ", where: "" })).toMatchObject({ actionPattern: "a.b", where: "*" });
    expect(draftOf(rule({ where: "" })).where).toBe("*");
  });
  it("locks org rules, shows who set them and orders them first", () => {
    const org = rule({ id: "o", source: "org:org_1", createdAt: 5 });
    expect(isOrgRule(org)).toBe(true);
    expect(ruleSource(org, (id) => (id === "org_1" ? "Acme" : undefined))).toBe("Set by Acme");
    expect(ruleSource(org, () => undefined)).toBe("Set by your organisation");
    expect(ruleSource(rule(), () => undefined)).toBe("");
    expect(orderRules([rule({ id: "a", createdAt: 1 }), org, rule({ id: "b", createdAt: 0 })]).map((r) => r.id)).toEqual(["o", "b", "a"]);
    expect(scopeText(rule({ scope: { kind: "workspace", id: "w" } }))).toBe("This workspace");
    expect(scopeText(rule())).toBe("Everywhere");
    expect(ACTOR_KINDS.length).toBe(4);
  });
});

describe("accounts", () => {
  it("parses invites", () => {
    expect(parseInvite("https://acme.mini.host/join?token=abc123def456ghi789")).toEqual({ portalUrl: "https://acme.mini.host", token: "abc123def456ghi789" });
    expect(parseInvite("mini://join?portal=https%3A%2F%2Facme.test&token=tok_abcdefghijklmnop")).toEqual({ portalUrl: "https://acme.test", token: "tok_abcdefghijklmnop" });
    expect(parseInvite("https://acme.test/invite/XyZ-123")).toEqual({ portalUrl: "https://acme.test", token: "XyZ-123" });
    expect(parseInvite("abcdefghijklmnop1234")).toEqual({ token: "abcdefghijklmnop1234" });
    expect(parseInvite("")).toBeUndefined();
    expect(parseInvite("not a link")).toBeUndefined();
  });
  it("finds the invite in the whole message it came in", () => {
    const link = { portalUrl: "https://acme.mini.host", token: "abc123def456ghi789" };
    expect(parseInvite("Join Acme in Mini: https://acme.mini.host/join?token=abc123def456ghi789\n\nThe link is only for you.")).toEqual(link);
    // In brackets, at the end of a sentence, and after another link.
    expect(parseInvite("See https://acme.example/about#team, then come in (https://acme.mini.host/join?token=abc123def456ghi789).")).toEqual(link);
    // Where the portal gives only a code, with the address or without it, on lines of its own or all on one.
    const code = "uFfR0iiafluubZjR_3Y_P6t5qYJfUPpoQtbKt-vfDC4";
    expect(parseInvite(`Join Acme in Mini.\n\nPortal address: https://portal.acme.test\nInvite code: ${code}\n\nThe code is only for you.`)).toEqual({ portalUrl: "https://portal.acme.test", token: code });
    expect(parseInvite(`Your code is ${code}.`)).toEqual({ token: code });
    // Nothing is guessed from words alone, or when two could be meant.
    expect(parseInvite("Come and join us, internationalisation2026 is what we do")).toBeUndefined();
    expect(parseInvite(`${code} or ${code}2`)).toBeUndefined();
    expect(parseInvite("Read https://acme.example/pricing#plans first")).toBeUndefined();
  });
  it("keeps only the invite of a pasted message in the field, and its address in the next one", () => {
    const code = "uFfR0iiafluubZjR_3Y_P6t5qYJfUPpoQtbKt-vfDC4", link = "https://acme.mini.host/join?token=abc123def456ghi789";
    expect(inviteFields(`Join Acme in Mini: ${link}\n\nThe link is only for you.`)).toEqual({ invite: link, portal: "https://acme.mini.host" });
    expect(inviteFields(`Portal address: http://127.0.0.1:36087 Invite code: ${code}`)).toEqual({ invite: code, portal: "http://127.0.0.1:36087" });
    // What a person types stays as typed, and never empties the address beside it.
    for (const typed of ["", " ", "abc 1", `${code} `, "come in"]) expect(inviteFields(typed)).toEqual({ invite: typed });
  });
  it("normalises portal addresses", () => {
    expect(normalisePortalUrl("acme.mini.host")).toBe("https://acme.mini.host");
    expect(normalisePortalUrl("localhost:7420")).toBe("http://localhost:7420");
    expect(normalisePortalUrl("https://acme.test/some/path/")).toBe("https://acme.test");
    expect(normalisePortalUrl("ftp://x.test")).toBeUndefined();
    expect(normalisePortalUrl("  ")).toBeUndefined();
  });
  const f = (o: Partial<ConnectForm> = {}): ConnectForm => ({ mode: "signin", portal: "acme.test", email: "v@acme.test", password: "secret", name: "", invite: "", ...o });
  it("validates sign in and invite forms", () => {
    expect(validateConnect(f())).toEqual({});
    expect(validateConnect(f({ portal: "", email: "nope", password: "" }))).toMatchObject({ portal: expect.any(String), email: expect.any(String), password: expect.any(String) });
    expect(validateConnect(f({ mode: "invite", invite: "" })).invite).toBeDefined();
    expect(validateConnect(f({ mode: "invite", invite: "https://x.test/join?token=abcdefghijklmnop", portal: "", password: "short" })).password).toMatch(/8/);
    expect(validateConnect(f({ mode: "invite", invite: "abcdefghijklmnop1234", password: "longenough", name: "" })).name).toBeDefined();
  });
  it("builds the request body", () => {
    expect(connectBody(f())).toEqual({ portalUrl: "https://acme.test", email: "v@acme.test", password: "secret" });
    expect(connectBody(f({ mode: "invite", portal: "", invite: "https://acme.test/join?token=abcdefghijklmnop", name: " V " }))).toEqual({ portalUrl: "https://acme.test", email: "v@acme.test", password: "secret", inviteToken: "abcdefghijklmnop", name: "V" });
  });
});

describe("models", () => {
  it("parses model lists", () => {
    expect(parseModels("a, b\nc , a")).toEqual(["a", "b", "c"]);
    expect(parseModels(" ")).toEqual([]);
  });
  it("validates providers", () => {
    expect(validateProvider({ kind: "anthropic", baseUrl: "", apiKey: "", models: "claude" }).apiKey).toBeDefined();
    expect(validateProvider({ kind: "anthropic", baseUrl: "", apiKey: "sk", models: "claude" })).toEqual({});
    expect(validateProvider({ kind: "anthropic", baseUrl: "", apiKey: "sk", models: "" }).models).toBeDefined();
    expect(validateProvider({ kind: "ollama", baseUrl: "localhost", apiKey: "", models: "llama" }).baseUrl).toBeDefined();
    expect(validateProvider({ kind: "ollama", baseUrl: "http://localhost:11434", apiKey: "", models: "llama" })).toEqual({});
    expect(validateProvider({ kind: "openai_compatible", baseUrl: "https://x.test/v1", apiKey: "", models: "m" })).toEqual({});
    expect(validateProvider({ kind: "openai", baseUrl: "", apiKey: "k", models: "bad name" }).models).toBeDefined();
  });
  it("lets a provider declare speech models, and a speech-only server skip chat models", () => {
    const local = { kind: "openai_compatible" as const, baseUrl: "http://127.0.0.1:8080/v1", apiKey: "" };
    expect(validateProvider({ ...local, models: "", transcribe: "ggml-base.en" })).toEqual({});
    expect(validateProvider({ ...local, models: "", voice: "af_heart" })).toEqual({ models: expect.any(String), voice: expect.any(String) });
    expect(validateProvider({ ...local, models: "m", speak: "x".repeat(101) }).speak).toBeDefined();
    expect(validateProvider({ kind: "openai", baseUrl: "", apiKey: "k", models: "", speak: "tts-1" }).models).toBeDefined();
    expect(validateProvider({ kind: "openai", baseUrl: "", apiKey: "k", models: "gpt-5", voice: "nova" })).toEqual({});
    expect(providerBody({ ...local, models: "", transcribe: " ggml-base.en ", speak: " ", voice: "" })).toEqual({ kind: "openai_compatible", baseUrl: "http://127.0.0.1:8080/v1", models: [], default: undefined, speech: { transcribe: "ggml-base.en" } });
    expect(providerBody({ ...local, models: "m" }).speech).toBeUndefined();
    expect(providerBody({ kind: "ollama", baseUrl: "http://localhost:11434", apiKey: "", models: "llama", speak: "kokoro" }).speech).toBeUndefined();
  });
  it("builds provider bodies with the first model as default and the key only when given", () => {
    expect(providerBody({ kind: "anthropic", baseUrl: "", apiKey: " sk ", models: "a, b" })).toEqual({ kind: "anthropic", models: ["a", "b"], default: "a", apiKey: "sk" });
    expect(providerBody({ kind: "ollama", baseUrl: "http://localhost:11434/", apiKey: "", models: "llama" })).toEqual({ kind: "ollama", models: ["llama"], default: "llama", baseUrl: "http://localhost:11434" });
  });
  it("lists each model once for routing", () => {
    const o = modelOptions([{ id: "1", kind: "anthropic", models: ["m1", "m2"] }, { id: "2", kind: "openai_compatible", models: ["m2", "m3"] }]);
    expect(o.map((x) => x.value)).toEqual(["m1", "m2", "m3"]);
    expect(ROUTING_TASKS.map((t) => t.key)).toContain("agent");
  });
});

describe("vault", () => {
  it("validates items", () => {
    expect(validateItem(emptyItem("login"), false)).toMatchObject({ title: expect.any(String), secret: expect.any(String) });
    expect(validateItem({ ...emptyItem("login"), title: "gh", secret: "x", site: "git hub" }, false).site).toBeDefined();
    expect(validateItem({ ...emptyItem("login"), title: "gh", secret: "x", site: "github.com" }, false)).toEqual({});
    expect(validateItem({ ...emptyItem("login"), title: "gh" }, true)).toEqual({}); // keep current secret
    expect(validateItem({ ...emptyItem("note"), title: "n", secret: "  " }, false).secret).toBeDefined();
    expect(validateItem({ ...emptyItem("api_key"), title: "k" }, false).secret).toBeDefined();
  });
  it("builds bodies; empty secret on edit is omitted", () => {
    expect(itemBody({ ...emptyItem("login"), title: " gh ", site: "github.com", username: "v", secret: "pw" }, false)).toEqual({ kind: "login", title: "gh", site: "github.com", username: "v", secret: "pw" });
    expect("secret" in itemBody({ ...emptyItem("login"), title: "gh" }, true)).toBe(false);
    expect(itemBody({ ...emptyItem("api_key"), title: "k", provider: "anthropic", secret: "sk" }, false)).toMatchObject({ provider: "anthropic", secret: "sk" });
  });
  it("shows only secret fields after a reveal, and masks by default", () => {
    expect(revealedFields({ id: "v", kind: "login", title: "t", username: "u", password: "hunter2", secret: "s", empty: "" })).toEqual([["Password", "hunter2"], ["Secret", "s"]]);
    expect(mask(3)).toBe("•••");
  });
  it("filters by kind and text", () => {
    const items = [
      { id: "1", kind: "login" as const, title: "github.com", username: "vinny", createdAt: 0, updatedAt: 0 },
      { id: "2", kind: "api_key" as const, title: "Anthropic", provider: "anthropic", createdAt: 0, updatedAt: 0 },
    ];
    expect(filterItems(items, "login", "").map((i) => i.id)).toEqual(["1"]);
    expect(filterItems(items, "login", "VIN").map((i) => i.id)).toEqual(["1"]);
    expect(filterItems(items, "api_key", "git")).toEqual([]);
  });
});

describe("workspaces and mcp", () => {
  it("validates workspace forms", () => {
    expect(validateWorkspace({ name: "", folder: "" }).name).toBeDefined();
    expect(validateWorkspace({ name: "Mini", folder: "" }, ["mini"]).name).toMatch(/already/);
    expect(validateWorkspace({ name: "Mini", folder: "" }, ["Mini"], "Mini")).toEqual({});
    expect(validateWorkspace({ name: "x", folder: "rel/path" }).folder).toBeDefined();
    expect(validateWorkspace({ name: "x", folder: "~/projects" })).toEqual({});
    // The host's own limit (@mini/types/workspace): a name it keeps can always be saved again from here.
    expect(validateWorkspace({ name: "x".repeat(80), folder: "" })).toEqual({});
    expect(validateWorkspace({ name: "x".repeat(81), folder: "" }).name).toMatch(/80 characters/);
  });

  it("lists each team workspace with the folder it has on this computer", () => {
    const ws = (id: string, name: string, folder?: string) => ({ id, name, role: "member", projects: [], folder });
    const tree = { local: [], active: { workspace: "local:a" }, accounts: [{ id: "acct1", portalUrl: "", user: { id: "", email: "", name: "" },
      orgs: [{ id: "o1", name: "Acme", role: "member", workspaces: [ws("acct1/w1", "Eng", "/eng"), ws("acct1/w2", "Ops")] }] }] };
    expect(teamFolderRows(tree)).toEqual([
      { id: "acct1/w1", name: "Eng", org: "Acme", folder: "/eng", context: { account: "acct1", org: "o1", workspace: "acct1/w1" } },
      { id: "acct1/w2", name: "Ops", org: "Acme", context: { account: "acct1", org: "o1", workspace: "acct1/w2" } },
    ]);
    expect(teamFolderRows(null)).toEqual([]);
    expect(folderError("")).toBeUndefined();
    expect(folderError("team/files")).toMatch(/full folder path/);
  });
  it("gives connection instructions for the running host", () => {
    const h = mcpHelp("http://127.0.0.1:7410/");
    expect(h.http).toBe("http://127.0.0.1:7410/mcp");
    expect(h.stdio).toBe("mini mcp");
    expect(JSON.parse(h.json).mcpServers.mini).toEqual({ command: "mini", args: ["mcp"] });
  });
});
