// The request that asks to start a tool the person set up: the card says exactly what will run, in Settings' words.
import { describe, expect, it } from "vitest";
import type { ApprovalRequest } from "@mini/types";
import { mcpStart, mcpStartWhat } from "./mcpConsentWords";
import { cardFor } from "./trustModel";
import { consentText, type McpServer } from "../pages/settings/mcpServersModel";

const start = (detail: Record<string, unknown>, o: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: "req_1", kind: "capability", capability: "mcp", action: "cap:mcp.start", actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" },
  summary: "Agent wants to start the linear tool", risk: "high", status: "pending", limits: {}, createdAt: 0, expiresAt: 600_000, routedTo: "user",
  detail: { server: "linear", hash: "abc", transport: "stdio", op: "start", envNames: ["LINEAR_KEY"], headerNames: [], command: "npx", args: ["-y", "linear-mcp"], cwd: null, ...detail }, ...o,
});
const http = (o: Record<string, unknown> = {}) => start({ transport: "http", command: undefined, args: undefined, url: "https://mcp.linear.app/sse", ...o }, { risk: "medium" });

describe("mcpStart", () => {
  it("reads a program and an address, and nothing else", () => {
    expect(mcpStart(start({}))).toEqual({ server: "linear", transport: "stdio", command: "npx -y linear-mcp" });
    expect(mcpStart(http())).toEqual({ server: "linear", transport: "http", url: "https://mcp.linear.app/sse", host: "mcp.linear.app" });
    expect(mcpStart(start({ op: "stop" }))).toBeUndefined();
    expect(mcpStart(start({}, { capability: "net" }))).toBeUndefined();
    expect(mcpStart(start({ command: undefined }))).toBeUndefined();
  });

  it("says the same first clause as Settings' consent line", () => {
    const stdio: McpServer = { name: "linear", transport: "stdio", command: "npx", args: ["-y", "linear-mcp"], enabled: true, status: "needs_consent" } as McpServer;
    const remote: McpServer = { name: "linear", transport: "http", url: "https://mcp.linear.app/sse", enabled: true, status: "needs_consent" } as McpServer;
    expect(consentText(stdio).startsWith(`Mini will ${mcpStartWhat(start({}).detail)}.`)).toBe(true);
    expect(consentText(remote).startsWith(`Mini will ${mcpStartWhat(http().detail)}.`)).toBe(true);
  });
});

describe("the card for starting a tool", () => {
  it("names the tool, shows the exact command, and offers Allow once and Don't allow only", () => {
    const c = cardFor(start({}));
    expect(c.what.text).toBe("Start the linear tool");
    expect(c.what.sub).toBe("Runs a program on this computer");
    expect(c.preview).toEqual({ kind: "command", text: "npx -y linear-mcp" });
    expect(c.where.text).toBe("On this computer");
    expect(c.undo.text).toBe("Stop it in Settings");
    expect(c.offers.map((o) => o.id)).toEqual(["deny", "once"]);
    expect(c.offers.map((o) => o.label)).toEqual(["Don't allow", "Allow once"]);
    expect(JSON.stringify(c)).not.toMatch(/MCP/);
  });

  it("shows the address and its host for a tool reached over the network, and never offers a lasting yes", () => {
    const c = cardFor(http());
    expect(c.what.text).toBe("Start the linear tool");
    expect(c.what.sub).toBe("Connects to mcp.linear.app");
    expect(c.preview).toEqual({ kind: "command", text: "https://mcp.linear.app/sse" });
    expect(c.where.text).toBe("mcp.linear.app");
    expect(c.offers.map((o) => o.id)).toEqual(["deny", "once"]);
  });

  it("hides anything that looks like a secret", () => {
    const c = cardFor(start({ args: ["--token", "sk-abcdefghijklmnopqrstuvwxyz"] }));
    expect(c.preview?.text).not.toContain("sk-abcdefghijklmnopqrstuvwxyz");
  });

  it("shows control characters, so the command is exactly what runs", () => {
    expect(cardFor(start({ args: ["a\u001bb"] })).preview?.text).toBe("npx a␛b");
  });

  it("leaves every other request as it was", () => {
    const other = cardFor(start({ op: "stop" }));
    expect(other.what.text).not.toBe("Start the linear tool");
  });
});
