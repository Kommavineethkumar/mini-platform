// What skills add to each request, measured on the requests themselves with the cost model beside this file (no network, no
// provider; 3.5 characters a token, so an estimate and not a bill). The rule it holds: one line for each skill in use, its text
// only once a job reads it, and never a change that throws the provider's cache away.
//   EVAL_REPORT=1 npx vitest run test/harness-eval/skill-cost.test.ts
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { runTurn } from "../../src/core/loop";
import { parseSkillHeader } from "../../src/core/skillFile";
import type { CompleteRequest, SkillBody } from "../../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "../fake";
import { costOf } from "./cost-model";

const APPS = join(__dirname, "../../..");
/** The skills Mini ships, as they are in the repository. */
const shipped: SkillBody[] = readdirSync(APPS).sort().flatMap((app) => {
  const dir = join(APPS, app, "static/skills");
  return existsSync(dir) ? readdirSync(dir).sort().map((name) => {
    const { fields, body } = parseSkillHeader(readFileSync(join(dir, name, "SKILL.md"), "utf8"));
    return { id: `app:dev.mini.${app}:${name}`, name, description: fields.find(([k]) => k === "description")?.[1] ?? "", source: `app:dev.mini.${app}`, body: body.trim() };
  }) : [];
});
const STEPS = "1. Read the sheet for last week.\n2. Group the rows by region, newest first.\n3. Write three lines on what changed and why.\n4. Check with me before you send it.\n".repeat(4);
const own = (n: number): SkillBody[] => Array.from({ length: n }, (_, i) => ({ id: `profile:report-${i}`, name: `report-${i}`, description: `Write the weekly report for region ${i}, grouped the way I like it, and show it to me before it is sent`, source: "profile", body: STEPS }));

const READ = { ...action("agent.skill.read.v1", "none", "agent"), appId: "dev.mini.agent" };
/** Three messages in one chat, each with one look-up; the second one reads a skill when `reads` is set. */
async function chat(skills: SkillBody[], reads?: string): Promise<CompleteRequest[]> {
  const p = new FakePlatform({
    actions: [READ, action("files.read.v1")],
    script: [0, 1, 2].flatMap((n) => [
      ...(reads && n === 1 ? [[tool("k", "agent__skill__read__v1", { name: reads }), done("tool_use")]] : []),
      [tool(`f${n}`, "files__read__v1", { path: `part-${n}.md` }), done("tool_use")],
      [text(`Part ${n}.`), done()],
    ]),
    invoke: (a) => (a === "agent.skill.read.v1" ? { status: "ok", output: { id: `profile:${reads}`, name: reads, instructions: STEPS } } : { status: "ok", output: { content: "words ".repeat(300) } }),
  });
  p.skills = skills;
  let conversationId: string | undefined;
  for (let n = 0; n < 3; n++) conversationId = (await runTurn(p, { text: `Do part ${n}`, conversationId, // Memory writes what was finished into the system prompt between messages: not what is measured here.
    options: opts({ contextWindow: 200_000, memory: false, rememberTasks: false }) })).conversation.id;
  return p.requests;
}
const systemTokens = (r: CompleteRequest[]) => Math.ceil((r[0]?.system?.length ?? 0) / 3.5);

describe("what skills cost", () => {
  it("a line each, whatever a skill says; its text once, when a job reads it; the cache is kept", async () => {
    const [none, few, oneMore, hundred, read] = [await chat([]), await chat(shipped), await chat([...own(1), ...shipped]), await chat([...own(100 - shipped.length), ...shipped]), await chat([...own(1), ...shipped], "report-0")];
    const base = systemTokens(none), lines = systemTokens(few) - base, line = systemTokens(oneMore) - systemTokens(few), full = systemTokens(hundred) - base;
    const texts = Math.ceil(shipped.reduce((n, s) => n + s.body.length, 0) / 3.5);
    const cost = { none: costOf(none), few: costOf(few), read: costOf(read) };
    if (process.env.EVAL_REPORT) {
      console.log([
        `Skills Mini ships: ${shipped.length}. Their lines add ${lines} tokens to each request; their texts would add ${texts}.`,
        `One more skill of the person's adds ${line} tokens to each request; a hundred skills add ${full}.`,
        `Three messages (${none.length} requests), in fresh-token prices: ${cost.none.weighted} without skills, ${cost.few.weighted} with them (${Math.round((cost.few.weighted - cost.none.weighted) / none.length)} a request).`,
        `Reading one skill of ${Math.ceil(STEPS.length / 3.5)} tokens in the second message: ${cost.read.weighted - costOf(oneMore).weighted} more over the ${read.length} requests.`,
      ].join("\n"));
    }
    expect(line).toBeLessThan(45);
    expect(lines).toBeLessThan(800);
    expect(full).toBeLessThan(1_700);
    expect(lines * 5).toBeLessThan(texts);
    // No skill's text is sent until it is read, and then it is in the conversation, never in the system prompt.
    const said = STEPS.slice(0, 40);
    expect(JSON.stringify(oneMore)).not.toContain(said);
    expect(read.every((r) => !r.system?.includes(said))).toBe(true);
    // The system prompt is the same in every request, also around the read: nothing before the conversation is paid for twice.
    expect(new Set(read.map((r) => r.system)).size).toBe(1);
    expect(new Set(read.map((r) => JSON.stringify(r.tools))).size).toBe(1);
  });
});
