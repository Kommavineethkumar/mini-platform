// Instructions for connecting external agents (MCP).
export interface McpHelp { stdio: string; claudeCode: string; json: string; http: string }

export function mcpHelp(hostUrl: string): McpHelp {
  const http = `${hostUrl.replace(/\/$/, "")}/mcp`;
  return {
    stdio: "mini mcp",
    claudeCode: "claude mcp add mini -- mini mcp",
    json: JSON.stringify({ mcpServers: { mini: { command: "mini", args: ["mcp"] } } }, null, 2),
    http,
  };
}
