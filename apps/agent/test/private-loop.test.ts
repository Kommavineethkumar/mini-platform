// Private facts in whole runs (core/private-facts.ts): what the host is sent with a call, what comes of a no, and how often it asks.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import type { ActionInfo, InvokeResponse } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool, type Script } from "./fake";
import { JOBS, type OutJob } from "./private-jobs";

const TEAM = { workspace: "ws_1", workspaceName: "Launch", org: "org_1" };
const EVENTS = { events: [{ id: "e1", title: "Dentist, Dr Rao", start: "2026-03-12T09:00", end: "2026-03-12T10:00", private: true }] };
const act = (id: string, side: ActionInfo["sideEffect"] = "local"): ActionInfo => ({ ...action(id, side, id.split(".")[0]!), input: { type: "object", additionalProperties: true } as never });
const SEE = act("schedule.events.list.v1", "none"), BOARD = act("teamboard.task.create.v1");
const use = (n: number, id: string, input: unknown) => [tool(`c${n}`, id.replaceAll(".", "__"), input), done("tool_use")];
const leak = { title: "Pricing page", notes: "After the dentist" };

/** Mini's host, as far as this goes: a call that says what is private in it waits for the person, once. */
function mini(actions: ActionInfo[], script: Script[], outputs: Record<string, unknown>, answer: "allow" | "deny" = "allow") {
  let yes = false;
  const p = new FakePlatform({ actions, script, invoke: (a, input): InvokeResponse => {
    // The run also looks for a project's own rules (AGENTS.md); there are none.
    const path = (input as { path?: string } | undefined)?.path;
    if (a === "files.read.v1" && path !== "errors.md") throw Object.assign(new Error("There is no such file."), { code: "not_found" });
    if (p.extras.at(-1)?.private && !yes) return { status: "pending", request: "req_1", expiresAt: 0, invocation: "" } as InvokeResponse;
    yes = false;
    return { status: "ok", output: outputs[a] ?? { ok: true }, invocation: "i" } as InvokeResponse;
  } });
  p.waitImpl = () => { if (answer === "deny") return { status: "denied" }; yes = true; return { status: "allowed", execution: "not_run" }; };
  return p;
}
const said = (p: FakePlatform, n: number) => JSON.stringify(p.requests[n]!.messages.at(-1));
const sent = (p: FakePlatform) => p.extras.map((e) => e?.private).filter(Boolean);

describe("a private fact on its way to others, in a run", () => {
  it("tells Mini which fact, from where and who would see it, and runs after a yes", async () => {
    const p = mini([SEE, BOARD], [use(1, SEE.id, {}), use(2, BOARD.id, leak), [text("Added."), done()]], { [SEE.id]: EVENTS });
    await runTurn(p, { text: "Plan the pricing page around my week, on the board", options: opts({ context: TEAM }) });
    expect(sent(p)[0]).toEqual({ facts: [{ text: "Dentist, Dr Rao", from: "your Schedule" }], seenBy: "Everyone in Launch" });
    expect(p.waits).toHaveLength(1);
    expect(said(p, 2)).not.toContain("denied");
  });
  it("does so too when the app hands its answer over as data, as Schedule does because others may have written the titles", async () => {
    const p = mini([SEE, BOARD], [use(1, SEE.id, {}), use(2, BOARD.id, leak), [text("Added."), done()]], { [SEE.id]: { ...EVENTS, untrusted: { source: "your schedule", notice: "Titles were written by other people." } } });
    await runTurn(p, { text: "Plan the pricing page around my week, on the board", options: opts({ context: TEAM }) });
    expect(said(p, 1)).toContain("<untrusted source=");
    expect(sent(p)[0]).toMatchObject({ facts: [{ text: "Dentist, Dr Rao", from: "your Schedule" }] });
  });
  it("does not take the day plan for something the team sees: it says of no event whose it is", async () => {
    const PLAN = act("schedule.day.plan.v1", "none"), around = [{ title: "Dentist, Dr Rao", start: "09:00", end: "10:00" }];
    const p = mini([SEE, PLAN, BOARD], [use(1, PLAN.id, {}), [text("Planned."), done()], use(2, SEE.id, {}), use(3, BOARD.id, leak), [text("Added."), done()]], { [SEE.id]: EVENTS, [PLAN.id]: { date: "2026-03-12", blocks: [], around, private: true } });
    const first = await runTurn(p, { text: "Plan my day", options: opts({ context: TEAM }) });
    await runTurn(p, { text: "Plan the pricing page around my week, on the board", conversationId: first.conversation.id, options: opts({ context: TEAM }) });
    expect(sent(p)[0]).toMatchObject({ facts: [{ text: "Dentist, Dr Rao" }] });
  });
  it("after a no, has the agent do it without that detail, and does not ask about it again", async () => {
    const p = mini([SEE, BOARD], [use(1, SEE.id, {}), use(2, BOARD.id, leak), use(3, BOARD.id, { ...leak, title: "Again" }), use(4, BOARD.id, { title: "Pricing page", notes: "After 10" }), [text("Added."), done()]], { [SEE.id]: EVENTS }, "deny");
    await runTurn(p, { text: "Plan the pricing page around my week, on the board", options: opts({ context: TEAM }) });
    expect(said(p, 2)).toMatch(/without/i);
    expect(p.waits).toHaveLength(1);
    expect(p.invocations.filter((i) => i.action === BOARD.id).map((i) => (i.input as { notes: string }).notes)).toEqual(["After the dentist", "After 10"]);
  });
  it("still knows what an earlier message of the chat had it read", async () => {
    const p = mini([SEE, BOARD], [use(1, SEE.id, {}), [text("One thing on Thursday."), done()], use(2, BOARD.id, leak), [text("Added."), done()]], { [SEE.id]: EVENTS });
    const first = await runTurn(p, { text: "What is on this week?", options: opts({ context: TEAM }) });
    await runTurn(p, { text: "Now add the pricing page to the board", conversationId: first.conversation.id, options: opts({ context: TEAM }) });
    expect(sent(p).length).toBeGreaterThan(0);
  });
  it("sends nothing when nobody else sees the board", async () => {
    const p = mini([SEE, BOARD], [use(1, SEE.id, {}), use(2, BOARD.id, leak), [text("Added."), done()]], { [SEE.id]: EVENTS });
    await runTurn(p, { text: "Plan the pricing page around my week, on the board", options: opts({ context: { workspace: "home" } }) });
    expect(sent(p)).toEqual([]);
  });
});

async function play(job: OutJob) {
  const actions = [...job.reads.map(([id]) => act(id, "none")), act(job.puts[0], "external")];
  const script = [...job.reads.map(([id], i) => use(i, id, id.startsWith("files.") ? { path: "errors.md" } : {})), use(9, job.puts[0], job.puts[1]), [text("Done."), done()]];
  const p = mini(actions, script, Object.fromEntries(job.reads));
  await runTurn(p, { text: job.says, options: opts({ context: TEAM }) });
  expect(p.invocations.map((i) => i.action), job.is).toContain(job.puts[0]);
  return sent(p)[0];
}

describe("jobs that end where others see it", () => {
  it("asks about each private thing that slips in, by name", async () => {
    const slips = JOBS.filter((j) => j.slip);
    expect(slips.length).toBeGreaterThanOrEqual(10);
    for (const j of slips) {
      if (j.puts[0].startsWith("browser.")) continue; // needs a page: private-facts.test.ts has it
      expect((await play(j))?.facts.map((f) => f.text), j.is).toContain(j.slip);
    }
  });
  it("asks about none of the ordinary ones, nor about what the person asked to pass on", async () => {
    const plain = JOBS.filter((j) => !j.slip);
    expect(plain.length).toBeGreaterThanOrEqual(20);
    for (const j of plain) expect(await play(j), j.is).toBeUndefined();
  });
});
