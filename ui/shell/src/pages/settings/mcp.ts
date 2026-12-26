// Instructions for connecting external agents (MCP), one block per client, built from the same command and endpoint.
// Formats follow docs/EXTERNAL_AGENTS.md (Claude Code's `claude mcp add`, Codex's config.toml, Cursor's mcp.json).
export interface McpHelp {
  /** The stdio command every client runs. */
  stdio: string;
  /** Claude Code: one terminal command (stdio). */
  claudeCode: string;
  /** Claude Code over HTTP: the token stays a placeholder, Mini never shows it here. */
  claudeCodeHttp: string;
  /** Codex: the table for `~/.codex/config.toml`. */
  codex: string;
  /** Cursor: `~/.cursor/mcp.json` (or `.cursor/mcp.json` in a project). */
  cursor: string;
  /** Any client: the generic stdio JSON config. */
  json: string;
  /** Streamable HTTP endpoint. */
  http: string;
}

/** The four clients the connect page has a tab for. */
export type McpClient = "claude" | "codex" | "cursor" | "any";
export const MCP_CLIENTS: { value: McpClient; label: string }[] = [
  { value: "claude", label: "Claude Code" },
  { value: "codex", label: "Codex" },
  { value: "cursor", label: "Cursor" },
  { value: "any", label: "Another one" },
];

/** Placeholder for the agent's own token in an HTTP config. */
export const TOKEN_PLACEHOLDER = "<agent token>";

export function mcpHelp(hostUrl: string): McpHelp {
  const http = `${hostUrl.replace(/\/$/, "")}/mcp`;
  const cmd = "mini";
  const args = (name: string) => ["mcp", "--name", name];
  return {
    stdio: "mini mcp",
    claudeCode: `claude mcp add mini -- mini mcp --name "Claude Code"`,
    claudeCodeHttp: `claude mcp add --transport http mini ${http} --header "Authorization: Bearer ${TOKEN_PLACEHOLDER}"`,
    codex: ["[mcp_servers.mini]", `command = "${cmd}"`, `args = ${JSON.stringify(args("Codex")).replace(/,/g, ", ")}`].join("\n"),
    cursor: JSON.stringify({ mcpServers: { mini: { command: cmd, args: args("Cursor") } } }, null, 2),
    json: JSON.stringify({ mcpServers: { mini: { command: cmd, args: ["mcp"] } } }, null, 2),
    http,
  };
}

/** The tab a settings search row lands on (its row lives in that tab). */
export function clientForRow(row: string | undefined): McpClient | undefined {
  if (row === "connect-claude-code") return "claude";
  if (row === "connect-codex") return "codex";
  if (row === "connect-cursor") return "cursor";
  if (row === "connect-mcp-stdio" || row === "connect-mcp-http") return "any";
  return undefined;
}

/** The tools every connected agent has, before and after you allow any pane (docs/EXTERNAL_AGENTS.md "Core tools"). */
export const CORE_TOOLS: { name: string; what: string }[] = [
  { name: "mini_list_apps", what: "The installed apps and their actions" },
  { name: "mini_list_actions", what: "Every action it may call, with its side effect" },
  { name: "mini_recent_activity", what: "Recent activity it may see" },
  { name: "mini_capabilities", what: "What Mini can do, and which tool fits" },
  { name: "mini_wait_request", what: "Keep waiting for your answer on a request" },
];

/** An action's MCP tool name: the action id with `.` replaced by `__` (`notes.create.v1` → `notes__create__v1`). */
export function toolName(actionId: string): string {
  return actionId.replace(/\./g, "__");
}
