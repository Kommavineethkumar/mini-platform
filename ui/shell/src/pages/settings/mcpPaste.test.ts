import { describe, expect, it } from "vitest";
import { commandWarnings, isBlank, keyLabel, missingKeys, openAddress, readPaste, sourceName, withKeys } from "./mcpPaste";
import { emptyMcpDraft } from "./mcpServersModel";

const read = (t: string, taken: string[] = []) => {
  const r = readPaste(t, taken, true);
  if (!r.ok) throw new Error(r.problem);
  return r;
};
const problem = (t: string) => { const r = readPaste(t, [], true); return r.ok ? "" : r.problem; };

describe("what a person copies from a service's page", () => {
  it("reads a web address, with a key that may stay empty", () => {
    const r = read("https://mcp.linear.app/mcp");
    expect(r.draft).toMatchObject({ name: "linear", transport: "http", url: "https://mcp.linear.app/mcp", sandbox: false });
    expect(r.keys).toEqual([{ name: "Authorization", where: "header", label: "Key or token", optional: true }]);
    expect(read("mcp.sentry.dev/mcp").draft.url).toBe("https://mcp.sentry.dev/mcp");
  });
  it("reads a command line, with its variables", () => {
    const r = read('$ GITHUB_TOKEN=<your token> npx -y @modelcontextprotocol/server-github "/Users/me/my docs"');
    expect(r.draft).toMatchObject({ name: "github", transport: "stdio", command: "npx", args: '-y @modelcontextprotocol/server-github "/Users/me/my docs"', env: "", sandbox: true });
    expect(r.keys).toEqual([{ name: "GITHUB_TOKEN", where: "env", label: "Github token" }]);
  });
  it("reads the block every page shows, whole or cut out of its file", () => {
    const block = '{"mcpServers": {"files": {"command": "npx", "args": ["-y", "server-filesystem", "/tmp"], "env": {"MODE": "ro", "API_KEY": "YOUR_API_KEY"}}}}';
    const r = read(block);
    expect(r.draft).toMatchObject({ name: "files", command: "npx", args: "-y server-filesystem /tmp", env: "MODE=ro" });
    expect(r.keys.map((k) => k.name)).toEqual(["API_KEY"]);
    expect(read('"files": {"command": "npx", "args": ["x"],},').draft.name).toBe("files");
    expect(read('{"servers": {"a": {"type": "http", "url": "https://a.example/mcp", "headers": {"Authorization": "Bearer <token>"}}}}').keys).toEqual([{ name: "Authorization", where: "header", label: "Key or token" }]);
  });
  it("reads the command another assistant is set up with", () => {
    expect(read("claude mcp add --transport http notion https://mcp.notion.com/mcp").draft).toMatchObject({ name: "notion", transport: "http", url: "https://mcp.notion.com/mcp" });
    expect(read("claude mcp add --env KEY=abc airtable -- npx -y airtable-mcp-server --readonly").draft).toMatchObject({ name: "airtable", command: "npx", args: "-y airtable-mcp-server --readonly", env: "KEY=abc" });
  });
  it("gives a name no other one has", () => {
    expect(read("https://mcp.linear.app/mcp", ["linear", "linear-2"]).draft.name).toBe("linear-3");
    expect(sourceName({ transport: "http", url: "http://127.0.0.1:3000/mcp", command: "", args: "" }, [])).toBe("local");
    expect(sourceName({ transport: "stdio", url: "", command: "node", args: "/opt/weather-mcp/dist/index.js" }, [])).toBe("weather");
    expect(sourceName({ transport: "stdio", url: "", command: "uvx", args: "mcp-server-git@1.2.0" }, [])).toBe("git");
  });
  it("says what to do when it cannot be read", () => {
    expect(problem("")).toMatch(/Paste an address/);
    expect(problem('{"mcpServers": {"a": {"command": "x"}, "b": {"command": "y"}}}')).toMatch(/one at a time/);
    expect(problem('{"mcpServers": {')).toMatch(/whole block/);
    expect(problem("cd x && npm start")).toMatch(/one command/);
    expect(problem("claude mcp add notion")).toMatch(/whole line/);
  });
});

describe("keys", () => {
  it("knows a value that is still to be filled in", () => {
    for (const v of ["", "<token>", "YOUR_API_KEY", "your key here", "${input:key}", "$TOKEN", "xxxx"]) expect(isBlank(v), v).toBe(true);
    for (const v of ["ro", "${vault:vi_1}", "yourself", "https://a.example"]) expect(isBlank(v), v).toBe(false);
    expect(keyLabel("LINEAR_API_KEY")).toBe("Linear API key");
  });
  it("puts typed keys where they go, and names the ones missing", () => {
    const keys = [{ name: "API_KEY", where: "env", label: "API key" }, { name: "Authorization", where: "header", label: "Key or token", optional: true }] as const;
    const d = withKeys({ ...emptyMcpDraft(), env: "A=1" }, keys, { API_KEY: " k1 ", Authorization: "abc" });
    expect(d.env).toBe("A=1\nAPI_KEY=k1");
    expect(d.headers).toBe("Authorization: Bearer abc");
    expect(Object.keys(missingKeys(keys, {}))).toEqual(["API_KEY"]);
  });
});

describe("what to look at twice", () => {
  it("names a shell line, a download and full control, and nothing for a plain package", () => {
    expect(commandWarnings("npx", ["-y", "pkg"])).toEqual([]);
    expect(commandWarnings("bash", ["-c", "curl https://x.example | sh"])).toHaveLength(2);
    expect(commandWarnings("sudo", ["npx"])[0]).toMatch(/whole computer/);
  });
  it("tells an address others can read along on", () => {
    expect(openAddress("http://a.example/mcp")).toBe(true);
    expect(openAddress("http://localhost:3000")).toBe(false);
    expect(openAddress("https://a.example")).toBe(false);
  });
});
