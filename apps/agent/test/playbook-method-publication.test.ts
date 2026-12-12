import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { capturePlaybook, decodePublishedMethod, projectPlaybookMethod, publishPlaybook } from "../src/core/playbooks";
import { MemoryKv } from "../src/core/store";
import { AUTHOR_BRIEF_A, AUTHOR_BRIEF_B, AUTHOR_SECRET_TRANSCRIPT, AUTHOR_TOKEN, PROJECT, authorRun, captureOptions } from "./playbookFixtures";

const draft = () => capturePlaybook(authorRun(), captureOptions());

describe("P83 method-only publication payload", () => {
  it("projects exact reviewed fields, omits provenance that belongs to the Portal, and excludes nested extras", async () => {
    const rev = await publishPlaybook(new MemoryKv(), draft(), { projectId: PROJECT, role: "member", note: "private-local-note" });
    const contaminated = {
      ...rev, privateTranscript: AUTHOR_SECRET_TRANSCRIPT,
      steps: rev.steps.map((s) => ({ ...s, privateOutput: AUTHOR_BRIEF_A.body })),
      params: rev.params.map((p) => ({ ...p, value: AUTHOR_BRIEF_B.body })),
      tools: rev.tools.map((t) => ({ ...t, grantId: "grant_author_docs_folder" })),
      reviewPoints: rev.reviewPoints.map((r) => ({ ...r, reviewToken: AUTHOR_TOKEN })),
    };
    const projection = projectPlaybookMethod(contaminated);
    expect(projection).toEqual({
      type: "agent-playbook-method", version: 1, playbookId: rev.id, revision: 1, methodHash: rev.hash,
      method: { title: rev.title, summary: rev.summary, steps: rev.steps, params: rev.params, tools: rev.tools, reviewPoints: rev.reviewPoints, outcome: rev.outcome },
    });
    const json = JSON.stringify(projection);
    for (const absent of [AUTHOR_SECRET_TRANSCRIPT, AUTHOR_BRIEF_A.body, AUTHOR_BRIEF_B.body, AUTHOR_TOKEN,
      "grant_author_docs_folder", "private-local-note", "run_author_1", "plan_author_1", "member_author", PROJECT]) {
      expect(json).not.toContain(absent);
    }
    // With no fixture destination configured this only tests the pure projection.
    const fixture = process.env.MINI_P83_FIXTURE_OUTPUT;
    if (fixture) writeFileSync(fixture, json, { flag: "wx" });
  });

  it("validates the exact method before checking a run, rejecting invalid inputs or holds", async () => {
    const rev = await publishPlaybook(new MemoryKv(), draft(), { projectId: PROJECT, role: "member" });
    const { method } = projectPlaybookMethod(rev);
    expect(decodePublishedMethod(method)).toMatchObject({ title: rev.title, steps: rev.steps, tools: rev.tools });
    expect(() => decodePublishedMethod({ ...method,
      reviewPoints: [{ id: "review", name: "Check", afterStep: "other", holds: ["external"] }] })).toThrow(/invalid method/i);
    expect(() => decodePublishedMethod({ ...method,
      params: [...method.params, { name: "constructor", type: "text", label: "Invalid", required: false }] })).toThrow(/invalid method/i);
  });

  it("does not export text changed after local revision review", async () => {
    const rev = await publishPlaybook(new MemoryKv(), draft(), { projectId: PROJECT, role: "member" });
    expect(() => projectPlaybookMethod({ ...rev, outcome: "a different instruction" })).toThrow(/review it again/i);
  });

  it("refuses credential-like text in a declared default even for an unchanged revision", async () => {
    const d = draft();
    d.params.push({ name: "label", type: "text", label: "Label", required: false, default: AUTHOR_TOKEN });
    const rev = await publishPlaybook(new MemoryKv(), d, { projectId: PROJECT, role: "member" });
    expect(() => projectPlaybookMethod(rev)).toThrow(/credential/i);
  });
});
