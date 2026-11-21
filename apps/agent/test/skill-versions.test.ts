// Prompt 18 · skill versions: what a skill carries (version, portal scope), how the run records the skills that
// governed it, and how a recorded version compares with what is live later (superseded / retracted, never replaced).
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { asSkills, skillAttachment, sourceLabel } from "../src/core/skills";
import { noteSkill, runSkillStatus, skillFromReadOutput, sortedRunSkills } from "../src/core/skillUse";
import type { Run, RunSkill, SkillInfo } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const team = (name: string, scope: "org" | "workspace" | "project", version: number, scopeId?: string, extra: Partial<SkillInfo> = {}): SkillInfo => ({
  id: scope === "org" ? `team:acme:${name}` : `team:acme:${scope}:${scopeId}:${name}`,
  name,
  description: `${name} at ${scope}`,
  source: "team:acme",
  version,
  scope,
  ...(scopeId ? { scopeId } : {}),
  ...extra,
});

describe("what a skill carries", () => {
  it("keeps the portal version and scope the host sends, and drops malformed ones", () => {
    const [a, b, c] = asSkills({
      skills: [
        { id: "team:acme:ws:ws_1:triage", name: "triage", description: "", source: "team:acme", version: 3, scope: "workspace", scopeId: "ws_1" },
        { id: "profile:notes", name: "notes", description: "", source: "profile" },
        { id: "team:acme:x", name: "x", description: "", source: "team:acme", version: 1.5, scope: "galaxy", scopeId: 7 },
      ],
    });
    expect(a).toMatchObject({ version: 3, scope: "workspace", scopeId: "ws_1" });
    expect(b.version).toBeUndefined();
    expect(b.scope).toBeUndefined();
    expect(c.version).toBeUndefined();
    expect(c.scope).toBeUndefined();
    expect(c.scopeId).toBeUndefined();
  });

  it("names the scope for people", () => {
    expect(sourceLabel("team:acme", "org")).toBe("your team (acme)");
    expect(sourceLabel("team:acme", "workspace")).toMatch(/workspace/);
    expect(sourceLabel("team:acme", "project")).toMatch(/project/);
  });

  it("a /name attachment carries the id, version and scope it was invoked at", () => {
    const att = skillAttachment({ ...team("triage", "project", 2, "p_a"), body: "Steps" });
    expect(att.skill).toMatchObject({ id: "team:acme:project:p_a:triage", version: 2, scope: "project", scopeId: "p_a" });
  });
});

describe("the run's record", () => {
  it("adds each use once and keeps the first version that governed", () => {
    const run: Pick<Run, "skills"> = {};
    const v2 = team("triage", "org", 2);
    noteSkill(run, v2, "listed");
    noteSkill(run, v2, "read");
    noteSkill(run, v2, "read");
    expect(run.skills).toEqual([{ id: v2.id, name: "triage", source: "team:acme", version: 2, scope: "org", uses: ["listed", "read"] }]);
    // republished mid-run: v3 is a separate entry, v2's record is untouched
    noteSkill(run, { ...v2, version: 3 }, "invoked");
    expect(run.skills!.map((s) => [s.version, s.uses])).toEqual([[2, ["listed", "read"]], [3, ["invoked"]]]);
  });

  it("reads the skill back from agent.skill.read.v1 output", () => {
    const listed = [team("triage", "workspace", 4, "ws_1")];
    expect(skillFromReadOutput({ id: listed[0].id, name: "triage", version: 4 }, listed)).toMatchObject({ id: listed[0].id, version: 4, scope: "workspace", scopeId: "ws_1" });
    expect(skillFromReadOutput({ name: "triage" }, listed)).toMatchObject({ id: listed[0].id, version: 4 });
    expect(skillFromReadOutput({ name: "ghost" }, listed)).toBeUndefined();
    expect(skillFromReadOutput("nope", listed)).toBeUndefined();
  });

  it("orders invoked, then read, then only listed", () => {
    const mk = (name: string, uses: RunSkill["uses"]): RunSkill => ({ id: `profile:${name}`, name, source: "profile", uses });
    expect(sortedRunSkills([mk("b", ["listed"]), mk("a", ["listed"]), mk("c", ["read"]), mk("d", ["listed", "invoked"])]).map((s) => s.name)).toEqual(["d", "c", "a", "b"]);
  });
});

describe("a past run against what is live now", () => {
  const rec: RunSkill = { id: "team:acme:triage", name: "triage", source: "team:acme", version: 2, scope: "org", uses: ["read"] };

  it("current, superseded, retracted, unversioned, unknown", () => {
    expect(runSkillStatus(rec, [team("triage", "org", 2)])).toBe("current");
    expect(runSkillStatus(rec, [team("triage", "org", 3)])).toBe("superseded");
    // v2 retracted, v1 still live: the run followed a retracted version, not v1
    expect(runSkillStatus(rec, [team("triage", "org", 1)])).toBe("retracted");
    // every version retracted
    expect(runSkillStatus(rec, [])).toBe("retracted");
    expect(runSkillStatus({ ...rec, version: undefined, id: "profile:triage", source: "profile" }, [])).toBe("unversioned");
    expect(runSkillStatus(rec, undefined)).toBe("unknown");
  });

  it("the recorded version is never rewritten by a later check", () => {
    const copy = { ...rec };
    runSkillStatus(copy, [team("triage", "org", 9)]);
    expect(copy).toEqual(rec);
  });
});

describe("through the loop", () => {
  const read = { ...action("agent.skill.read.v1", "none", "agent"), appId: "dev.mini.agent" };

  it("lists skills for the run's own workspace and project and records what was offered and read", async () => {
    const skill = { ...team("triage", "project", 5, "p_a"), body: "1. Sort." };
    const p = new FakePlatform({
      actions: [read],
      script: [[tool("t1", "agent__skill__read__v1", { name: "triage" }), done("tool_use")], [text("ok"), done()]],
      invoke: (a) => (a === "agent.skill.read.v1" ? { status: "ok", output: { id: skill.id, name: "triage", version: 5, instructions: "1. Sort." } } : { status: "ok", output: {} }),
    });
    p.skills = [skill];
    const r = await runTurn(p, { text: "hi", options: opts({ scope: { workspace: "ws_1", project: "p_a" } }) });
    expect(p.skillContexts[0]).toEqual({ workspace: "ws_1", project: "p_a" });
    expect(r.run.skillsContext).toEqual({ workspace: "ws_1", project: "p_a" });
    expect(r.run.skills).toEqual([{ id: skill.id, name: "triage", source: "team:acme", version: 5, scope: "project", scopeId: "p_a", uses: ["listed", "read"] }]);
  });

  it("records a /name invocation with the version it was sent at", async () => {
    const skill = { ...team("weekly", "workspace", 2, "ws_1"), body: "Write it." };
    const p = new FakePlatform({ actions: [read], script: [[text("ok"), done()]] });
    p.skills = [skill];
    const r = await runTurn(p, { text: "go", attachments: [skillAttachment(skill)], options: opts() });
    expect(r.run.skills?.find((s) => s.id === skill.id)).toMatchObject({ version: 2, scope: "workspace", uses: expect.arrayContaining(["listed", "invoked"]) });
  });

  it("records nothing when the agent cannot read skills", async () => {
    const p = new FakePlatform({ actions: [], script: [[text("ok"), done()]] });
    p.skills = [{ ...team("triage", "org", 1), body: "x" }];
    const r = await runTurn(p, { text: "hi", options: opts() });
    expect(r.run.skills ?? []).toEqual([]);
  });
});
