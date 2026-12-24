import { describe, expect, it } from "vitest";
import type { ActionInfo, ActivityEvent, Rule } from "@mini/types";
import { WEEK_MS, agentTools, callsWord, isActive, paneScopes, tokenWords, weekCalls } from "./connectedAgentModel";
import { CORE_TOOLS, MCP_CLIENTS, TOKEN_PLACEHOLDER, clientForRow, mcpHelp, toolName } from "./mcp";

const action = (appId: string, appName: string, id: string, title = id): ActionInfo => ({ appId, appName, id, title, sideEffect: "none", handler: "worker" }) as unknown as ActionInfo;
const CATALOG = [action("dev.mini.notes", "Notes", "notes.create.v1", "Create a note"), action("dev.mini.files", "Files", "files.read.v1", "Read a file"), action("dev.mini.notes", "Notes", "notes.list.v1", "List notes")];
const rule = (o: Partial<Rule>): Rule => ({ id: "r", actorKind: "external", actionPattern: "notes.*", where: "*", decision: "allow", source: "local", createdAt: 1, ...o });
const ev = (o: Partial<ActivityEvent>): ActivityEvent => ({ id: "e", at: 0, actor: { kind: "external", agentId: "ag_c", name: "Cursor" }, kind: "action.invoke", action: "notes.list.v1", summary: "s", result: "ok", detail: {}, ...o });

describe("connect blocks per client (AGT-53)", () => {
  const h = mcpHelp("http://127.0.0.1:7410/");
  it("has a tab for Claude Code, Codex, Cursor and any client", () => {
    expect(MCP_CLIENTS.map((c) => c.label)).toEqual(["Claude Code", "Codex", "Cursor", "Another one"]);
  });
  it("builds every block from the same command and endpoint", () => {
    expect(h.claudeCode).toBe('claude mcp add mini -- mini mcp --name "Claude Code"');
    expect(h.claudeCodeHttp).toBe(`claude mcp add --transport http mini http://127.0.0.1:7410/mcp --header "Authorization: Bearer ${TOKEN_PLACEHOLDER}"`);
    expect(h.codex).toBe('[mcp_servers.mini]\ncommand = "mini"\nargs = ["mcp", "--name", "Codex"]');
    expect(JSON.parse(h.cursor)).toEqual({ mcpServers: { mini: { command: "mini", args: ["mcp", "--name", "Cursor"] } } });
    expect(JSON.parse(h.json).mcpServers.mini).toEqual({ command: "mini", args: ["mcp"] });
    expect(h.http).toBe("http://127.0.0.1:7410/mcp");
  });
  it("sends a settings search row to the tab that holds it", () => {
    expect(clientForRow("connect-codex")).toBe("codex");
    expect(clientForRow("connect-cursor")).toBe("cursor");
    expect(clientForRow("connect-mcp-http")).toBe("any");
    expect(clientForRow("connect-mcp-stdio")).toBe("any");
    expect(clientForRow("connect-claude-code")).toBe("claude");
    expect(clientForRow("connected-agents")).toBeUndefined();
    expect(clientForRow(undefined)).toBeUndefined();
  });
  it("names an action's tool the way the MCP server does", () => {
    expect(toolName("notes.create.v1")).toBe("notes__create__v1");
  });
});

describe("what a connected agent may use (AGT-53, AGT-55)", () => {
  it("lists the core tools, then one tool per action, by app, once each", () => {
    const t = agentTools([...CATALOG, ...CATALOG.slice(0, 1)]);
    expect(t.core).toEqual(CORE_TOOLS.map((c) => c.name));
    expect(t.actions.map((a) => a.tool)).toEqual(["files__read__v1", "notes__create__v1", "notes__list__v1"]);
    expect(t.actions[0]).toEqual({ tool: "files__read__v1", title: "Read a file", app: "Files" });
    expect(agentTools([]).actions).toEqual([]);
  });
  it("keeps only this agent's own allow rules that have not ended, named by app", () => {
    const now = 1_000;
    const rules = [
      rule({ id: "mine", constraints: { agent: "ag_c" }, where: "ws_1", expiresAt: 5_000 }),
      rule({ id: "other", constraints: { agent: "ag_x" } }),
      rule({ id: "nobody" }),
      rule({ id: "ended", constraints: { agent: "ag_c" }, expiresAt: 500 }),
      rule({ id: "deny", constraints: { agent: "ag_c" }, decision: "deny" }),
      rule({ id: "files", constraints: { agent: "ag_c" }, actionPattern: "files.*" }),
      rule({ id: "unknown", constraints: { agent: "ag_c" }, actionPattern: "maps.*" }),
    ];
    expect(paneScopes(rules, "ag_c", CATALOG, now)).toEqual([
      { id: "mine", pattern: "notes.*", app: "Notes", where: "ws_1", endsAt: 5_000 },
      { id: "files", pattern: "files.*", app: "Files", where: "*" },
      { id: "unknown", pattern: "maps.*", app: "maps", where: "*" },
    ]);
  });
});

describe("calls this week and the token (AGT-55)", () => {
  const now = 30 * 86_400_000;
  it("counts this agent's action calls of the last seven days only", () => {
    const list = [
      ev({ id: "1", at: now - 1000 }),
      ev({ id: "2", at: now - WEEK_MS + 1 }),
      ev({ id: "3", at: now - WEEK_MS - 1 }),
      ev({ id: "4", at: now - 1000, actor: { kind: "external", agentId: "ag_x", name: "Cursor" } }),
      ev({ id: "5", at: now - 1000, action: undefined, kind: "agent.connected" }),
      ev({ id: "6", at: now - 1000, actor: { kind: "agent", runId: "r", appId: "dev.mini.agent" } }),
    ];
    expect(weekCalls(list, "ag_c", now).map((e) => e.id)).toEqual(["1", "2"]);
  });
  it("says or more when the read stopped at its limit", () => {
    expect(callsWord(41, false)).toBe("41");
    expect(callsWord(1000, true)).toBe(`${(1000).toLocaleString()} or more`);
    expect(callsWord(undefined, false)).toBeUndefined();
  });
  it("speaks of the token without ever giving it", () => {
    expect(isActive({ status: "connected" })).toBe(true);
    expect(tokenWords({ status: "active" })).toMatch(/never shown/);
    expect(tokenWords({ status: "pending" })).toMatch(/Requests/);
    expect(tokenWords({ status: "revoked" })).toMatch(/stopped working/);
  });
});
