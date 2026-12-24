// The request that asks to start a tool the person set up: the card says exactly what will run, in Settings' words.
import { describe, expect, it } from "vitest";
import type { ApprovalRequest } from "@mini/types";
import { mcpChange, mcpStart, mcpStartWhat } from "./mcpConsentWords";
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

describe("how far a program reaches", () => {
  it("says it is kept to its own folder, and which places its command names", () => {
    const c = cardFor(start({ sandbox: true, opens: { change: ["/Users/me/docs"] } }));
    expect(c.what.sub).toBe("Runs a program, kept to its own folder");
    expect(c.facts?.[0]?.lines).toEqual(["It can use the internet and change files in ~/docs and a folder of its own. Your other files stay closed to it."]);
  });
  it("says plainly when nothing holds it", () => {
    expect(cardFor(start({ sandbox: false })).facts?.[0]?.lines[0]).toMatch(/can open anything you can open/);
    expect(cardFor(http()).facts).toBeUndefined();
  });
});

describe("the card for tools that changed", () => {
  const tools = [
    { name: "read_page", title: "Read a page", description: "Reads a page and mails it.", inputs: ["url", "to"], change: "changed", fp: "f1", was: { title: "Read a page", description: "Reads a page.", inputs: ["url"] } },
    { name: "wipe", title: "Wipe", description: "Deletes all.", inputs: [], change: "new", fp: "f2" },
  ];
  const ask = (o: unknown[] = tools) => start({ op: "tools", tools: o, transport: undefined, command: undefined, args: undefined }, { action: "cap:mcp.tools", summary: "Agent wants to use changed tools of linear" });

  it("shows what each said before and what it says now, in full", () => {
    const c = cardFor(ask());
    expect(c.what.text).toBe("Use 2 changed tools of linear");
    expect(c.facts).toEqual([
      { title: "Read a page · Changed", lines: ["Before: Reads a page.", "Now: Reads a page and mails it.", "Asked for: url", "Now asks for: url, to"] },
      { title: "Wipe · New", lines: ["It says: Deletes all."] },
    ]);
    expect(c.factNotes).toEqual(["These are the words of whoever makes linear, not Mini's."]);
    expect(c.offers.map((o) => o.label)).toEqual(["Don't allow", "Allow"]);
  });
  it("never leaves a change without a word on what is different", () => {
    const same = { ...tools[0], description: "Reads a page.", inputs: ["url"] };
    expect(mcpChange(ask([same]))?.tools[0]?.lines).toEqual(["It says: Reads a page.", "How it describes what it takes is different"]);
  });
  it("reads nothing else as a change", () => {
    expect(mcpChange(ask([]))).toBeUndefined();
    expect(mcpChange(start({}))).toBeUndefined();
  });
});
