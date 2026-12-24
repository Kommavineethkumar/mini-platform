// A skill used as a runbook (`core/skillSteps.ts`): what counts as one, its inputs, its stops, and what a run does with them.
import { describe, expect, it } from "vitest";
import { Control } from "../src/core/control";
import { prepareToolCall } from "../src/core/gate";
import { runTurn } from "../src/core/loop";
import { skillAttachment } from "../src/core/skills";
import { fillSkillInputs, holdForStops, keepSkillPlan, planWithStop, runbookWords, skillInputs, skillPlan, skillRunbook, skillWithStop, untouched, waitingAtStop } from "../src/core/skillSteps";
import type { AgentHooks, PlanStep, RiskClass } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const DIGEST = "# Weekly note\nKeep it short.\n\n## Steps\n1. Read the notes for {{client}}.\n   Only this week.\n2. Write the note.\n3. Check with me before it goes out.\n4. Send it.\n\n## Tone\n- Plain\n- Kind";
const attach = (body: string) => skillAttachment({ id: "profile:weekly", name: "weekly", description: "", source: "profile", body });
const steps = (...states: [PlanStep["status"], boolean?][]) => ({ steps: states.map(([status, stop], i): PlanStep => ({ id: `s${i}`, text: `${i}`, status, ...(stop ? { stop: true as const } : {}) })) });

describe("what makes a skill a runbook", () => {
  it("reads the list under Steps, with its stops, and nothing outside that section", () => {
    expect(skillRunbook(DIGEST)?.steps).toEqual([
      { text: "Read the notes for {{client}}. Only this week." }, { text: "Write the note." }, { text: "Check with me before it goes out.", stop: true }, { text: "Send it." },
    ]);
  });

  it("leaves an ordinary skill alone: numbered lines with no stop, one step, a list in a code block", () => {
    expect(skillRunbook("1. Read it.\n2. Say it.")).toBeUndefined();
    expect(skillRunbook("## Steps\n1. Only one.")).toBeUndefined();
    expect(skillRunbook("## Steps\n```\n1. a\n2. b\n```")).toBeUndefined();
    expect(skillRunbook("")).toBeUndefined();
  });

  it("takes a numbered list with a stop in it as one, without a heading", () => {
    expect(skillRunbook("1. Read it.\n2. Ask me before you post.\n3. Post.")?.steps.map((s) => !!s.stop)).toEqual([false, true, false]);
  });

  it("knows a stop from a step that only mentions checking", () => {
    for (const t of ["Stop and check with me.", "Pause for my OK.", "Confirm with me first.", "Wait for my approval.", "**Get my OK**"]) expect(skillRunbook(`1. Go.\n2. ${t}`)?.steps[1]?.stop, t).toBe(true);
    for (const t of ["Check the numbers with the sheet.", "Stop the timer.", "Ask the team."]) expect(skillRunbook(`## Steps\n1. Go.\n2. ${t}`)?.steps[1]?.stop, t).toBeUndefined();
  });

  it("says in one line what the text will do", () => {
    expect(runbookWords(DIGEST)).toBe("Shows its 4 steps as they are done, checks with you once and asks for client first.");
    expect(runbookWords("For {{client_name}}.")).toBe("Asks for client name first.");
    expect(runbookWords("Be brief.")).toBeUndefined();
  });
});

describe("inputs", () => {
  it("lists each once with a readable label, and fills only what was given", () => {
    const body = "For {{client_name}} in {{month}}: {{client_name}}. Not {{ this }} or {{X}}.";
    expect(skillInputs(body)).toEqual([{ name: "client_name", label: "Client name" }, { name: "month", label: "Month" }]);
    expect(fillSkillInputs(body, { client_name: " Acme ", month: "  " })).toBe("For Acme in {{month}}: Acme. Not {{ this }} or {{X}}.");
    // A value is not read again for more inputs, and `$&` is just text.
    expect(fillSkillInputs("{{a}} {{b}}", { a: "{{b}} $&", b: "x" })).toBe("{{b}} $& x");
    expect(fillSkillInputs("{{constructor}}", {})).toBe("{{constructor}}");
  });
});

describe("a stop", () => {
  it("is where a run waits only when it is the next step", () => {
    expect(waitingAtStop(steps(["done"], ["in_progress", true], ["pending"]))).toBe(true);
    expect(waitingAtStop(steps(["done"], ["pending"], ["pending", true]))).toBe(false);
    expect(waitingAtStop(steps(["done"], ["done", true]))).toBe(false);
    expect(untouched(steps(["pending"], ["pending"]))).toBe(true);
  });

  it("asks before anything leaves or is deleted, and never softens an answer already given", async () => {
    const plan = skillPlan([attach(DIGEST)], 1, (p) => `${p}_1`);
    const ask = (risk: RiskClass, existing?: Parameters<typeof holdForStops>[1]) => holdForStops(planWithStop(plan), existing)?.beforeToolCall?.({ risk } as Parameters<NonNullable<AgentHooks["beforeToolCall"]>>[0]);
    for (const risk of ["write_external", "send_publish", "destructive", "credential"] as RiskClass[]) expect(await ask(risk), risk).toMatchObject({ decision: "ask" });
    expect(await ask("write_local")).toBeUndefined();
    expect(await ask("send_publish", { beforeToolCall: async () => ({ decision: "deny", reason: "no" }) })).toEqual({ decision: "deny", reason: "no" });
    expect(planWithStop({ skill: "x", steps: steps(["pending"]).steps })).toBeUndefined();
    expect(holdForStops(undefined)).toBeUndefined();
  });

  it("holds for any skill on the message, not only the one it follows", () => {
    expect(skillWithStop([attach("## Steps\n- One\n- Two"), attach("1. Write.\n2. Check with me.\n3. Send.")])).toBe("weekly");
    expect(skillWithStop([attach("## Steps\n- One\n- Two")])).toBeUndefined();
  });

  it("stays with the chat after a failure while a stop is still to come", () => {
    const p = steps(["done"], ["in_progress"], ["pending", true]);
    expect(keepSkillPlan(p, false)).toBe(true);
    expect(keepSkillPlan(p, true)).toBe(false);
    expect(keepSkillPlan(steps(["done"], ["done", true], ["pending"]), false)).toBe(false);
  });
});

describe("a run that follows one", () => {
  const plan = (p: FakePlatform, i: number) => {
  const req = p.requests[i];
  if (!req) throw new Error(`No model call ${i}`);
  return req;
};

  it("tracks the steps, keeps the skill's words out of the instructions, and leaves nothing behind when it ends", async () => {
    const p = new FakePlatform({ script: [[text("Nothing to mark."), done()]] });
    const r = await runTurn(p, { text: "/weekly", attachments: [attach("## Steps\n1. Secret phrase alpha.\n2. Write.")], options: opts() });
    expect(JSON.stringify(plan(p, 0).system ?? "")).not.toContain("Secret phrase alpha");
    expect(JSON.stringify(plan(p, 0).messages)).toContain("Secret phrase alpha");
    // Never marked: no empty checklist is left in the chat.
    expect(r.run.plan).toBeUndefined();
    expect(r.conversation.activePlan).toBeUndefined();
  });

  it("asks before a send even when the chat runs without asking", async () => {
    const send = action("mail.send.v1", "external");
    const script = () => [[tool("t1", "mail__send__v1", { to: "a" }), done("tool_use")], [text("Sent."), done()]];
    const plain = new FakePlatform({ actions: [send], script: script(), invoke: () => ({ status: "ok", output: {} }) });
    await runTurn(plain, { text: "go", options: opts({ mode: "full" }) });
    const held = new FakePlatform({ actions: [send], script: script(), invoke: () => ({ status: "ok", output: {} }) });
    await runTurn(held, { text: "/weekly", attachments: [attach("1. Write.\n2. Check with me.\n3. Send.")], options: opts({ mode: "full" }) });
    // The host is told to ask for this one call; it only ever lowers what the chat allows.
    expect(plain.modes).toEqual(["full"]);
    expect(held.modes).toEqual(["ask"]);
  });

  it("asks as well when the skill is steered into a run that is already going", async () => {
    const control = new Control();
    control.steer({ text: "/weekly", attachments: [attach("1. Write.\n2. Check with me.\n3. Send.")] });
    const p = new FakePlatform({ actions: [action("mail.send.v1", "external")], script: [[tool("t1", "mail__send__v1", { to: "a" }), done("tool_use")], [text("Sent."), done()]], invoke: () => ({ status: "ok", output: {} }) });
    const r = await runTurn(p, { text: "go", options: opts({ mode: "full", control }) });
    expect(p.modes).toEqual(["ask"]);
    expect(r.run.heldBySkill).toBe("weekly");
  });

  it("holds a background command as the command it runs", async () => {
    const call = (hooks?: ReturnType<typeof holdForStops>) => prepareToolCall({ action: "agent.bash_background.v1", input: { command: "git", args: ["push"] }, mode: "full", run: {} as never, hooks });
    expect((await call()).call.requiresApproval).toBe(false);
    expect(await call(holdForStops("weekly"))).toMatchObject({ kind: "ready", call: { requiresApproval: true, mode: "ask" } });
  });
});
