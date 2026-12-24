import { describe, expect, it } from "vitest";
import { envProposalOf, parseCommands, parseEnvProposal, parseVars, readEnv } from "@mini/types/projectEnv";
import { howToPropose, likelyKind, setupLine } from "./projectEnv";
import { briefOf, parseProjects, serializeProjects } from "./projects";

const item = (appId: string, url?: string) => ({ appId, id: "x", kind: "tab" as const, title: "t", addedAt: 0, ...(url ? { url } : {}) });

describe("a project's environment", () => {
  it("takes variables as .env files have them, and refuses what reads as a secret", () => {
    expect(parseVars('# local\nPORT=3000\nexport NAME="a b"\n\nURL=http://x/?a=b')).toEqual({ vars: [{ name: "PORT", value: "3000" }, { name: "NAME", value: "a b" }, { name: "URL", value: "http://x/?a=b" }], problem: null });
    expect(parseVars("API_TOKEN=abc").problem).toMatch(/Vault/);
    expect(parseVars(`X=ghp_${"a1B2".repeat(8)}`).problem).toMatch(/Vault/);
    expect(parseVars("just words").problem).toMatch(/PORT=3000/);
    expect(parseVars("A B=1").problem).toMatch(/can't be/);
  });
  it("runs its variables and commands in order as one line, and a value can't break out of its quotes", () => {
    const { setup, problem } = parseCommands("npm install\n\n# checks\nnpm test\r\n");
    expect(problem).toBeNull();
    expect(setupLine({ kind: "development", vars: [{ name: "A", value: "it's; rm -rf $HOME" }], setup })).toBe("export A='it'\\''s; rm -rf $HOME' && npm install && npm test");
    expect(parseCommands("echo a\u202eb").problem).toMatch(/can't be shown/);
  });
  it("reads the Agent's block whole or not at all", () => {
    const ok = { project: "pj_abcd1234", kind: "development", guide: " Small steps ", setup: ["npm ci"], vars: [{ name: "PORT", value: "3000" }] };
    expect(parseEnvProposal(JSON.stringify(ok))).toEqual({ project: "pj_abcd1234", env: { kind: "development", guide: "Small steps", setup: ["npm ci"], vars: [{ name: "PORT", value: "3000" }] } });
    expect(parseEnvProposal(JSON.stringify(ok).slice(0, -4))).toBeNull(); // still being written
    for (const bad of [{ ...ok, project: "team:1" }, { ...ok, kind: "root" }, { ...ok, setup: ["a\nb"] }, { ...ok, setup: [1] }, { ...ok, vars: [{ name: "PASSWORD", value: "x" }] }]) expect(envProposalOf(bad)).toBeNull();
    expect(readEnv([])).toBeNull();
  });
  it("is saved with the project; a damaged one is left out and the project stays", () => {
    const p = { id: "pj_abcd1234", name: "Trip", color: "blue", apps: [], items: [], openedAt: 1, createdAt: 1, env: { kind: "research", vars: [], setup: [] }, envAsked: true };
    const read = (x: object) => parseProjects(JSON.stringify({ v: 1, projects: [x] })).state;
    expect(parseProjects(serializeProjects(read(p))).state.projects[0]).toMatchObject({ env: { kind: "research" }, envAsked: true });
    const broken = read({ ...p, env: { kind: "nope" } }).projects[0];
    expect(broken?.name).toBe("Trip");
    expect(broken?.env).toBeUndefined();
  });
  it("tells the Agent the names of variables and never their values, and how to answer", () => {
    const env = { kind: "development" as const, vars: [{ name: "PORT", value: "3917" }], setup: ["npm ci"] };
    const text = briefOf({ name: "Site", items: [], env }, () => "");
    expect(text).toContain("PORT");
    expect(text).not.toContain("3917");
    const how = howToPropose({ id: "pj_abcd1234" }, env);
    const block = how.split("```mini-environment\n")[1]?.split("\n```")[0] ?? "";
    expect(parseEnvProposal(block)?.project).toBe("pj_abcd1234"); // the example it is shown is one Mini reads
  });
  it("guesses the kind from what is inside", () => {
    expect(likelyKind({ apps: [], items: [item("b", "https://github.com/a/b")] })).toBe("development");
    expect(likelyKind({ apps: [], items: [item("b", "https://notgithub.com/")] })).toBe("research");
    expect(likelyKind({ apps: ["dev.mini.terminal"], items: [] })).toBe("development");
  });
});
