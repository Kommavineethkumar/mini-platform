import { describe, expect, it, vi } from "vitest";
import { deliverEdits, requestBoard } from "../src/core/liveboard/inbox";
import { APPLY_ACTION, BUILDER_KITS_ACTION, READ_ACTION, type ApplyInput, type BoardEdit, type LiveBoardOptions } from "../src/core/liveboard/types";
import { boardStatus } from "../src/core/liveboard/view";
import { runTurn } from "../src/core/loop";
import type { CompleteRequest, Run } from "../src/core/types";
import { boardLine, boardPhase } from "../src/ui/boardModel";
import { answersReminder, action, done, FakePlatform, opts, text, tool, type Script } from "./fake";

const ACTIONS = [action("notes.create.v1", "local"), action("notes.list.v1"), action("mail.send.v1", "external")];
const TODO = { items: [{ text: "Read the notes", status: "done" }, { text: "Draft the reply", status: "pending" }, { text: "Send it", status: "pending" }] };

const edit = (id: string, patch: Partial<BoardEdit> = {}): BoardEdit => ({ id, by: { id: "u_2", name: "Ravi" }, at: 5, kind: "change", after: "Skip the draft, send the short version", ...patch });

/** A platform whose Canvas answers the board calls; `canvas` replaces that answer (a closed or missing Canvas). */
function platform(script: Script[], canvas?: (action: string, input: unknown) => unknown) {
  const p = new FakePlatform({ actions: ACTIONS, script });
  p.invokeImpl = (a, input) => {
    if (a === APPLY_ACTION || a === READ_ACTION) {
      if (canvas) return canvas(a, input) as never;
      return { status: "ok", output: a === APPLY_ACTION ? { applied: true, frame: "frame_1", link: "mini://canvas/frame_1" } : { frames: [] } };
    }
    return { status: "ok", output: { ok: true } };
  };
  return answersReminder(p);
}
const applies = (p: FakePlatform) => p.invocations.filter((i) => i.action === APPLY_ACTION).map((i) => i.input as ApplyInput);
const lastDoc = (p: FakePlatform) => (applies(p).at(-1) as ApplyInput).doc;
const resolves = (p: FakePlatform) => applies(p).flatMap((a) => a.resolve ?? []);
const names = (req: CompleteRequest) => (req.tools ?? []).map((t) => t.name);
const shown = (req: CompleteRequest) => JSON.stringify(req.messages);
const runIdOf = (p: FakePlatform) => ([...(p.store as unknown as { data: Map<string, unknown> }).data.keys()].find((k) => k.startsWith("run:")) ?? "").slice(4);
const board = (mode: LiveBoardOptions["mode"] = "always", more: Partial<LiveBoardOptions> = {}) => opts({ liveBoard: { mode, ...more } });

describe("live board: off", () => {
  it("leaves the prompt and the tools as they were without the option", async () => {
    const p = platform([[tool("t1", "todo", TODO), done("tool_use")], [text("Done."), done()]]);
    const r = await runTurn(p, { text: "Reply to Ravi", options: opts() });
    expect(r.run.status).toBe("done");
    expect(r.run.liveBoard).toBeUndefined();
    for (const req of p.requests) {
      expect(names(req)).not.toContain("board_draw");
      expect(names(req)).not.toContain("board_respond");
      expect(req.system).not.toMatch(/board/i);
    }
    expect(applies(p)).toHaveLength(0);
  });

  it("drops edits sent to a run that draws no board", async () => {
    const p = platform([
      async () => {
        await deliverEdits(p.store, runIdOf(p), [edit("e1")]);
        return [tool("t1", "notes__create__v1", { text: "a" }), done("tool_use")];
      },
      [text("Done."), done()],
    ]);
    const r = await runTurn(p, { text: "Note it", options: opts() });
    expect(r.run.status).toBe("done");
    expect(shown(p.requests[1])).not.toContain("Skip the draft");
  });
});

describe("live board: when a task gets a board", () => {
  it("Always: draws from the first step and marks the flow complete at the end", async () => {
    const p = platform([[tool("t1", "todo", TODO), done("tool_use")], [text("Done."), done()]]);
    const r = await runTurn(p, { text: "Reply to Ravi", options: board("always", { owner: "Asha" }) });
    expect(r.run.status).toBe("done");
    expect(names(p.requests[0])).toContain("board_draw");
    expect(p.requests[0].system).toMatch(/board/i);
    const doc = lastDoc(p);
    expect(doc).toMatchObject({ v: 1, task: r.run.id, owner: "Asha", status: "complete" });
    expect(doc.steps.map((s) => s.text)).toEqual(["Read the notes", "Draft the reply", "Send it"]);
    expect(boardStatus(r.run)).toMatchObject({ on: true, startedBy: "always", frame: "frame_1", link: "mini://canvas/frame_1", lastApply: { applied: true } });
  });

  it("Automatic: no board for a one-step task, a board once the checklist has three steps", async () => {
    const quick = platform([[text("It is 4."), done()]]);
    const q = await runTurn(quick, { text: "2+2?", options: board("auto") });
    expect(q.run.liveBoard?.on).not.toBe(true);
    expect(applies(quick)).toHaveLength(0);
    // the model may still ask for one
    expect(names(quick.requests[0])).toContain("board_draw");
    expect(names(quick.requests[0])).not.toContain("board_respond");

    const p = platform([[tool("t1", "todo", TODO), done("tool_use")], [text("Done."), done()]]);
    const r = await runTurn(p, { text: "Reply to Ravi", options: board("auto") });
    expect(boardStatus(r.run)).toMatchObject({ on: true, startedBy: "plan" });
    expect(names(p.requests[1])).toContain("board_respond");
    expect(lastDoc(p).steps).toHaveLength(3);
  });

  it("Automatic: the model starts one with board_draw", async () => {
    const p = platform([
      [tool("t1", "board_draw", { steps: [{ id: "s1", text: "Look around", status: "doing" }], ideas: [{ text: "Maybe cache it" }] }), done("tool_use")],
      [text("Done."), done()],
    ]);
    const r = await runTurn(p, { text: "Explore", options: board("auto") });
    expect(boardStatus(r.run)).toMatchObject({ on: true, startedBy: "model" });
    expect(lastDoc(p).steps[0]).toMatchObject({ id: "s1", text: "Look around" });
    expect(lastDoc(p).ideas?.[0].text).toBe("Maybe cache it");
  });

  it("Only when I ask: nothing until the person asks, at the start or while it runs; Close stops the drawing", async () => {
    const off = platform([[tool("t1", "todo", TODO), done("tool_use")], [text("Done."), done()]]);
    const o = await runTurn(off, { text: "Reply", options: board("ask") });
    expect(o.run.liveBoard?.on).not.toBe(true);
    expect(names(off.requests[0])).not.toContain("board_draw");
    expect(applies(off)).toHaveLength(0);

    const asked = platform([[text("Done."), done()]]);
    const a = await runTurn(asked, { text: "Reply", options: board("ask", { draw: true }) });
    expect(boardStatus(a.run)).toMatchObject({ on: true, startedBy: "person" });

    const mid = platform([
      async () => {
        await requestBoard(mid.store, runIdOf(mid), { cmd: "draw", at: 1 });
        return [tool("t1", "notes__create__v1", { text: "a" }), done("tool_use")];
      },
      async () => {
        await requestBoard(mid.store, runIdOf(mid), { cmd: "close", at: 2 });
        return [tool("t2", "notes__create__v1", { text: "b" }), done("tool_use")];
      },
      [text("Done."), done()],
    ]);
    const m = await runTurn(mid, { text: "Reply", options: board("ask") });
    expect(m.run.status).toBe("done");
    expect(names(mid.requests[1])).toContain("board_respond");
    expect(names(mid.requests[2])).not.toContain("board_respond");
    expect(boardStatus(m.run)).toMatchObject({ on: false, closed: true });
    expect(applies(mid).length).toBeGreaterThan(0);
  });
});

describe("live board: people's edits", () => {
  it("reach the model at the next tool boundary as untrusted content, and are marked seen", async () => {
    const p = platform([
      async () => {
        await deliverEdits(p.store, runIdOf(p), [edit("e1", { before: "Draft the reply" })]);
        return [text("Working on it."), tool("t1", "notes__create__v1", { text: "a" }), done("tool_use")];
      },
      [tool("t2", "board_respond", { edit: "e1", verdict: "later" }), done("tool_use")],
      [tool("t3", "board_respond", { edit: "e1", verdict: "follow" }), done("tool_use")],
      [text("Done."), done()],
    ]);
    const r = await runTurn(p, { text: "Reply to Ravi", options: board() });
    expect(r.run.status).toBe("done");
    // the reply in flight was kept, and its tool call ran
    expect(p.invocations.some((i) => i.action === "notes.create.v1")).toBe(true);
    expect(shown(p.requests[0])).not.toContain("Skip the draft");
    const block = shown(p.requests[1]);
    expect(block).toContain("Skip the draft, send the short version");
    expect(block).toContain("untrusted");
    expect(block).toContain("Ravi");
    expect(resolves(p)).toContainEqual({ edit: "e1", verdict: "seen" });
    expect(resolves(p)).toContainEqual(expect.objectContaining({ edit: "e1", verdict: "follow" }));
    expect(r.run.liveBoard?.edits.find((e) => e.edit.id === "e1")?.state).toBe("follow");
  });

  it("decline pins the reason on the board; follow on an added shape adopts it", async () => {
    const p = platform([
      async () => {
        await deliverEdits(p.store, runIdOf(p), [edit("e1"), edit("e2", { kind: "add", shape: "shape_9", after: "Check the attachment" })]);
        return [tool("t1", "todo", TODO), done("tool_use")];
      },
      [tool("t2", "board_respond", { edit: "e1", verdict: "decline", reason: "The short version drops the price." }), tool("t3", "board_respond", { edit: "e2", verdict: "follow" }), done("tool_use")],
      [text("Done."), done()],
    ]);
    const r = await runTurn(p, { text: "Reply to Ravi", options: board() });
    expect(r.run.status).toBe("done");
    expect(resolves(p)).toContainEqual({ edit: "e1", verdict: "decline", note: "The short version drops the price." });
    expect(resolves(p)).toContainEqual(expect.objectContaining({ edit: "e2", verdict: "follow" }));
    const doc = lastDoc(p);
    expect(doc.notes).toContainEqual(expect.objectContaining({ on: "e1", kind: "declined", text: "The short version drops the price." }));
    expect(doc.steps.some((s) => s.adopt === "shape_9" && s.text === "Check the attachment")).toBe(true);
  });

  it("decline and owner need a reason", async () => {
    const p = platform([
      async () => {
        await deliverEdits(p.store, runIdOf(p), [edit("e1")]);
        return [tool("t1", "notes__create__v1", { text: "a" }), done("tool_use")];
      },
      [tool("t2", "board_respond", { edit: "e1", verdict: "decline" }), done("tool_use")],
      [tool("t3", "board_respond", { edit: "e1", verdict: "follow" }), done("tool_use")],
      [text("Done."), done()],
    ]);
    await runTurn(p, { text: "Reply", options: board() });
    expect(shown(p.requests[2])).toMatch(/reason/i);
    expect(resolves(p).some((r) => r.verdict === "decline")).toBe(false);
  });

  it("owner: asks the task's owner and follows their answer", async () => {
    const p = platform([
      async () => {
        await deliverEdits(p.store, runIdOf(p), [edit("e1")]);
        return [tool("t1", "notes__create__v1", { text: "a" }), done("tool_use")];
      },
      [tool("t2", "board_respond", { edit: "e1", verdict: "owner", reason: "Sound, but it changes what was asked." }), done("tool_use")],
      [text("Done."), done()],
    ]);
    p.answerWith(() => ({ status: "answered", choiceId: "decline" }));
    const r = await runTurn(p, { text: "Reply", options: board() });
    expect(r.run.status).toBe("done");
    expect(p.asked).toHaveLength(1);
    expect(p.asked[0].q.prompt).toContain("Ravi");
    expect(resolves(p)).toContainEqual(expect.objectContaining({ edit: "e1", verdict: "decline" }));
  });

  it("owner without anyone to ask: shown as waiting for the owner, and the run still ends", async () => {
    const p = platform([
      async () => {
        await deliverEdits(p.store, runIdOf(p), [edit("e1")]);
        return [tool("t1", "notes__create__v1", { text: "a" }), done("tool_use")];
      },
      [tool("t2", "board_respond", { edit: "e1", verdict: "owner", reason: "Outside the task." }), done("tool_use")],
      [text("Done."), done()],
    ]);
    const r = await runTurn(p, { text: "Reply", options: board() });
    expect(r.run.status).toBe("done");
    expect(resolves(p)).toContainEqual({ edit: "e1", verdict: "owner", note: "Outside the task." });
    expect(boardStatus(r.run)).toMatchObject({ waitingOwner: 1 });
  });
});

describe("live board: the hold rule", () => {
  it("holds a call that cannot be undone while an edit is unanswered, and lets it run after the answer", async () => {
    const p = platform([
      async () => {
        await deliverEdits(p.store, runIdOf(p), [edit("e1")]);
        return [tool("t1", "notes__create__v1", { text: "a" }), done("tool_use")];
      },
      [tool("t2", "mail__send__v1", { text: "long" }), done("tool_use")],
      [tool("t3", "board_respond", { edit: "e1", verdict: "decline", reason: "The price must stay in." }), done("tool_use")],
      [tool("t4", "mail__send__v1", { text: "long" }), done("tool_use")],
      [text("Sent."), done()],
    ]);
    const r = await runTurn(p, { text: "Reply to Ravi", options: board() });
    expect(r.run.status).toBe("done");
    // the note (not risky) ran with the edit pending; the send waited for the answer
    expect(p.invocations.filter((i) => i.action === "notes.create.v1")).toHaveLength(1);
    expect(p.invocations.filter((i) => i.action === "mail.send.v1")).toHaveLength(1);
    expect(shown(p.requests[2])).toContain("board_respond");
    expect(shown(p.requests[2])).toContain("e1");
    const order = p.invocations.map((i) => i.action).filter((a) => !a.startsWith("canvas.") && a !== BUILDER_KITS_ACTION);
    expect(order).toEqual(["notes.create.v1", "mail.send.v1"]);
  });

  it("holds on an edit that arrived after the last boundary", async () => {
    const p = platform([
      async () => {
        await deliverEdits(p.store, runIdOf(p), [edit("e1")]);
        return [tool("t1", "mail__send__v1", { text: "long" }), done("tool_use")];
      },
      [tool("t2", "board_respond", { edit: "e1", verdict: "follow" }), done("tool_use")],
      [text("Changed."), done()],
    ]);
    await runTurn(p, { text: "Reply", options: board() });
    expect(p.invocations.some((i) => i.action === "mail.send.v1")).toBe(false);
    expect(shown(p.requests[1])).toContain("Skip the draft");
  });

  it("an edit that arrives while such a call is running cannot stop it: a late note says so", async () => {
    const p = platform([[tool("t1", "mail__send__v1", { text: "long" }), done("tool_use")], [tool("t2", "board_respond", { edit: "e1", verdict: "follow" }), done("tool_use")], [text("Sent."), done()]]);
    const canvas = p.invokeImpl;
    p.invokeImpl = async (a, input, n) => {
      if (a === "mail.send.v1") await deliverEdits(p.store, runIdOf(p), [edit("e1")]);
      return canvas(a, input, n);
    };
    const r = await runTurn(p, { text: "Reply", options: board() });
    expect(r.run.status).toBe("done");
    expect(p.invocations.filter((i) => i.action === "mail.send.v1")).toHaveLength(1);
    expect(lastDoc(p).notes).toContainEqual(expect.objectContaining({ on: "e1", kind: "late" }));
  });
});

describe("live board: the finish rule", () => {
  it.each([true, false])("does not count an earlier drawing as confirmation while the final reply is late (applied: %s)", async applied => {
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    const p = platform([[tool("t1", "todo", TODO), done("tool_use")], [text("Done."), done()]], async (_, input) => {
      const final = (input as ApplyInput).doc.status === "complete";
      if (final) await hold;
      return { status: "ok", output: final && !applied ? { applied: false } : { applied: true, frame: "frame_1" } };
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const finishing = runTurn(p, { text: "Reply", options: board() });
      await vi.advanceTimersByTimeAsync(4001);
      const { run } = await finishing;
      const saved = await p.store.get<Run>(`run:${run.id}`);
      expect(saved?.status).toBe("done");
      expect(saved?.liveBoard?.lastApply?.applied).toBe(true); // The earlier, active frame.
      expect(boardLine(saved)).toContain("The board may be out of date.");
      const attempts = applies(p).length;
      expect(applies(p).filter(a => a.doc.status === "complete")).toHaveLength(1);

      release();
      await vi.advanceTimersByTimeAsync(0);
      const settled = await p.store.get<Run>(`run:${run.id}`);
      expect(settled?.liveBoard?.lastApply?.applied).toBe(applied);
      expect(boardPhase(settled)).toBe(applied ? "done" : "missing");
      expect(applies(p)).toHaveLength(attempts);
    } finally {
      release();
      vi.useRealTimers();
    }
  });

  it.each([true, false])("an earlier reply after the flush deadline cannot confirm the finished drawing (denied: %s)", async denied => {
    let active!: () => void, final!: () => void;
    const first = new Promise<void>(resolve => { active = resolve; });
    const last = new Promise<void>(resolve => { final = resolve; });
    const p = platform([[text("Done."), done()]], async (_, input) => {
      const complete = (input as ApplyInput).doc.status === "complete";
      await (complete ? last : first);
      if (denied) return { status: "denied", error: { code: "forbidden", message: "no" }, invocation: "i" };
      return { status: "ok", output: { applied: true, frame: "frame_1" } };
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const finishing = runTurn(p, { text: "Reply", options: board() });
      await vi.advanceTimersByTimeAsync(4001);
      const { run } = await finishing;
      expect(applies(p).map(a => a.doc.status)).toEqual(["active"]);
      expect(boardPhase(run)).toBe("missing");

      active();
      await vi.advanceTimersByTimeAsync(0);
      expect(boardPhase(await p.store.get<Run>(`run:${run.id}`))).toBe(denied ? "refused" : "missing");
      final();
      await vi.advanceTimersByTimeAsync(0);
      expect(boardPhase(await p.store.get<Run>(`run:${run.id}`))).toBe(denied ? "refused" : "done");
      expect(applies(p).map(a => a.doc.status)).toEqual(denied ? ["active"] : ["active", "complete"]);
    } finally {
      active();
      final();
      vi.useRealTimers();
    }
  });

  it("does not end with an edit unanswered", async () => {
    const p = platform([
      async () => {
        await deliverEdits(p.store, runIdOf(p), [edit("e1")]);
        return [text("All done."), done()];
      },
      [tool("t1", "board_respond", { edit: "e1", verdict: "decline", reason: "Already sent." }), done("tool_use")],
      [text("All done, and I answered Ravi."), done()],
    ]);
    const r = await runTurn(p, { text: "Reply", options: board() });
    expect(r.run.status).toBe("done");
    expect(p.requests).toHaveLength(3);
    expect(shown(p.requests[1])).toContain("Skip the draft");
    expect(resolves(p)).toContainEqual(expect.objectContaining({ edit: "e1", verdict: "decline" }));
    expect(lastDoc(p).status).toBe("complete");
  });

  it("gives up asking after two tries, so a model that will not answer cannot keep the run alive", async () => {
    const p = platform([
      async () => {
        await deliverEdits(p.store, runIdOf(p), [edit("e1")]);
        return [text("All done."), done()];
      },
      [text("All done."), done()],
      [text("All done."), done()],
    ]);
    const r = await runTurn(p, { text: "Reply", options: board() });
    expect(r.run.status).toBe("done");
    expect(p.requests).toHaveLength(3);
  });
});

describe("live board: Continue from this board", () => {
  it("reads the earlier task's frame as untrusted background and links the new flow to it", async () => {
    const p = platform([[tool("t1", "todo", TODO), done("tool_use")], [text("Picking it up."), done()]], (a) => {
      if (a === READ_ACTION) return { status: "ok", output: { frames: [{ task: "run_0", title: "Reply to Ravi", status: "complete", outline: "- Read the notes\n- Ravi added: check the price first" }] } };
      return { status: "ok", output: { applied: true, frame: "frame_2" } };
    });
    const r = await runTurn(p, { text: "Carry on", options: board("always", { continueFrom: "run_0" }) });
    expect(r.run.status).toBe("done");
    expect(p.invocations.find((i) => i.action === READ_ACTION)?.input).toEqual({ task: "run_0" });
    const first = shown(p.requests[0]);
    expect(first).toContain("check the price first");
    expect(first).toContain("untrusted");
    // the link runs from this task's first step (10.3: a link starts at a step), so it appears once there is one
    expect(lastDoc(p).links).toContainEqual(expect.objectContaining({ from: lastDoc(p).steps[0].id, toTask: "run_0" }));
  });

  it("carries on when the earlier board cannot be read", async () => {
    const p = platform([[text("Picking it up."), done()]], (a) => {
      if (a === READ_ACTION) throw new Error("closed");
      return { status: "ok", output: { applied: true } };
    });
    const r = await runTurn(p, { text: "Carry on", options: board("always", { continueFrom: "run_0" }) });
    expect(r.run.status).toBe("done");
  });
});

describe("live board: Canvas missing or closed", () => {
  it.each([
    ["throws", () => { throw Object.assign(new Error("no such action"), { code: "not_found" }); }],
    ["denies", () => ({ status: "denied", error: { code: "forbidden", message: "no" }, invocation: "i" })],
    ["answers nonsense", () => ({ status: "ok", output: null })],
    ["has no pane open", () => ({ status: "ok", output: { applied: false } })],
  ])("the run carries on when Canvas %s", async (_n, canvas) => {
    const p = platform([[tool("t1", "todo", TODO), done("tool_use")], [tool("t2", "notes__create__v1", { text: "a" }), done("tool_use")], [text("Done."), done()]], canvas);
    const r = await runTurn(p, { text: "Reply to Ravi", options: board() });
    expect(r.run.status).toBe("done");
    expect(p.invocations.some((i) => i.action === "notes.create.v1")).toBe(true);
    expect(boardStatus(r.run)?.lastApply).toMatchObject({ applied: false });
    expect(r.run.liveBoard?.doc.steps).toHaveLength(3);
  });
});
