// Starting points for third-party MCP servers, and the Vault-reference rule the dialog enforces.
import { describe, expect, it } from "vitest";
import { MCP_PRESETS, emptyMcpDraft, isVaultRef, presetDraft, presetProblems, uniquePresetName, validateMcp } from "./mcpServersModel";

const preset = (id: string) => {
  const p = MCP_PRESETS.find((x) => x.id === id);
  if (!p) throw new Error(`no preset ${id}`);
  return p;
};
const slack = preset("slack");
const figma = preset("figma");
// The braces form of a Vault reference, built here so the literal is not mistaken for a template.
const braced = (id: string) => `$\{vault:${id}}`;

describe("MCP presets", () => {
  it("offers Slack and Figma, each with three or four plain steps and a pinned version", () => {
    expect(MCP_PRESETS.map((p) => p.id)).toEqual(["slack", "figma"]);
    for (const p of MCP_PRESETS) {
      expect(p.steps.length).toBeGreaterThanOrEqual(3);
      expect(p.steps.length).toBeLessThanOrEqual(4);
      const pkg = p.args.find((a) => /@\d+\.\d+\.\d+$/.test(a));
      expect(pkg, `${p.id} pins an exact version`).toBeTruthy();
      expect(p.args.join(" ")).not.toContain("@latest");
      expect([p.blurb, ...p.steps, p.tokenLabel].join(" ")).not.toMatch(/\b(mcp|vi_|stdio|oauth)\b/i);
    }
  });

  it("fills a stdio draft that names the token variable and keeps the token out of it", () => {
    const d = presetDraft(figma, "vi_7", []);
    expect(d).toMatchObject({ name: "figma", transport: "stdio", command: "npx", sideEffect: "external" });
    expect(d.args).toBe("-y figma-developer-mcp@0.13.2 --stdio");
    expect(d.env).toBe("FIGMA_API_KEY=vault:vi_7");
    expect(presetDraft(slack, "vi_7", []).env).toBe("SLACK_MCP_XOXP_TOKEN=vault:vi_7");
  });

  it("leaves the token empty until an item is picked, and says so", () => {
    const d = presetDraft(slack, "", []);
    expect(d.env).toBe("SLACK_MCP_XOXP_TOKEN=");
    expect(presetProblems(slack, d)).toEqual({ token: "Pick the Slack token from your Vault." });
    expect(presetProblems(slack, presetDraft(slack, "vi_1", []))).toEqual({});
  });

  it("gives a second Slack server a name that is free and within 32 characters", () => {
    expect(uniquePresetName("slack", [])).toBe("slack");
    expect(uniquePresetName("slack", ["slack"])).toBe("slack-2");
    expect(uniquePresetName("slack", ["slack", "slack-2"])).toBe("slack-3");
    expect(presetDraft(slack, "", ["slack"]).name).toBe("slack-2");
    expect(uniquePresetName("x".repeat(32), ["x".repeat(32)]).length).toBeLessThanOrEqual(32);
  });

  it("a filled preset passes the usual checks", () => {
    expect(validateMcp(presetDraft(figma, "vi_7", []), [], false)).toEqual({});
  });
});

describe("Vault references in a server's environment and headers", () => {
  it("accepts only what the host can resolve", () => {
    for (const ok of ["vault:vi_123", `Bearer ${braced("vi_123")}`, braced("a") + braced("b")]) expect(isVaultRef(ok), ok).toBe(true);
    for (const bad of ["vault:", "vault:<item id>", "vault: vi_1", braced(""), "vault:vi_1 extra", "plain"]) expect(isVaultRef(bad), bad).toBe(false);
  });

  it("rejects a bare vault: or a placeholder in the environment, with a different line from a plain secret", () => {
    const d = { ...emptyMcpDraft(), name: "x", command: "npx" };
    expect(validateMcp({ ...d, env: "API_KEY=vault:" }, [], false).env).toMatch(/names no real Vault item/);
    expect(validateMcp({ ...d, env: "API_KEY=vault:<item id>" }, [], false).env).toMatch(/names no real Vault item/);
    expect(validateMcp({ ...d, env: "API_KEY=abc123" }, [], false).env).toMatch(/looks like a secret/);
    expect(validateMcp({ ...d, env: "API_KEY=vault:vi_1" }, [], false).env).toBeUndefined();
  });

  it("applies the same rule to headers", () => {
    const d = { ...emptyMcpDraft(), name: "x", transport: "http" as const, url: "https://mcp.example.com/mcp" };
    expect(validateMcp({ ...d, headers: "Authorization: vault:" }, [], false).headers).toMatch(/names no real Vault item/);
    expect(validateMcp({ ...d, headers: `Authorization: Bearer ${braced("vi_1")}` }, [], false).headers).toBeUndefined();
  });

  it("each npx preset says the server comes from the npm registry and runs with the token", () => {
    for (const p of MCP_PRESETS.filter((x) => x.command === "npx")) expect(p.steps.join(" "), p.id).toContain("from the npm registry, and it then runs with your token");
  });
});
