// @vitest-environment happy-dom
// The live board, both sides joined, for the Agent's verdicts on other people's edits (spec sections 6 and 10.3) and for who
// made what. The Agent's real worker and the real Canvas app run; only the platform's action invoke is stood in for, by a
// bridge that checks every payload against the receiving app's manifest (see liveboardJoin.tsx).
import { describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown,
  handlers: new Map<string, (input: unknown, ctx?: unknown) => unknown>(),
  call: undefined as unknown as (action: string, input: unknown) => Promise<unknown>,
}));
// These tasks go on the team's shared board, as when the person picks it. A task's own board: liveboard.session.test.tsx.
vi.mock("../../agent/src/core/liveboard/view", async (actual) => {
  const real = await actual<typeof import("../../agent/src/core/liveboard/view")>();
  return { ...real, liveBoardOptions: ((s, o = {}) => real.liveBoardOptions(s, { board: {}, ...o })) satisfies typeof real.liveBoardOptions };
});
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = (action: string, fn: (input: unknown) => unknown) => {
    mocks.handlers.set(action, fn);
    return () => { if (mocks.handlers.get(action) === fn) mocks.handlers.delete(action); };
  };
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "ws_1" }; }, settings: {},
      view: { params: {} }, on: () => () => {}, handle, duplicate: real.makeDuplicate(() => () => {}),
      call: (action: string, input: unknown) => mocks.call(action, input),
      ui: { setTitle: () => {}, toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import worker from "../../agent/src/worker";
import { ON, call, fakeCtx, say, type CapArgs } from "../../agent/test/liveboardHost";
import { READ_ACTION, type BoardEdit, type ReadOutput } from "../src/liveboard";
import { isBox, isConnector, type BoxShape, type Connector, type Shape, type ShapeId } from "../src/model";
import { QUIET_MS } from "../src/useLiveboard";
import { ASHA, BEN, joinHarness, tick, until, type JoinPerson } from "./liveboardJoin";

const join = joinHarness(mocks);

const STEPS = [
  { id: "a", text: "Gather the numbers", status: "done" },
  { id: "b", text: "Draft", status: "doing" },
  { id: "c", text: "Send", status: "todo" },
];
const TIMEOUT = { timeout: 60_000 };

// ---------------------------------------------------------------- what a person draws, and what is read back

/** A step-like box a person draws, as a child of `parent` (the Agent's frame, or the root). */
const box = (parent: ShapeId | "root", pos: string, at: { x: number; y: number }, text: string): BoxShape =>
  ({ kind: "rect", parent: { id: parent, pos }, x: at.x, y: at.y, w: 160, h: 60, rot: 0, fill: "accent", stroke: "none", text } as BoxShape);
const line = (parent: ShapeId, pos: string, from: ShapeId, to: ShapeId): Connector =>
  ({ kind: "connector", parent: { id: parent, pos }, from: { shape: from, side: "auto" }, to: { shape: to, side: "auto" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "neutral" });
/** One write, so Canvas reads it as one change. */
const draw = (who: JoinPerson, shapes: [ShapeId, Shape][]) => act(async () => { await who.board.batch(shapes.map(([id, value]) => ({ op: "set" as const, id, value }))); });

/** A box's place on the board itself: its own corner plus those of the frames it sits in. */
function placed(who: JoinPerson, id: ShapeId): { x: number; y: number; w: number; h: number } | undefined {
  const s = who.board.get(id)?.value;
  if (!isBox(s)) return undefined;
  let x = s.x, y = s.y, up = s.parent.id;
  while (up !== "root") {
    const p = who.board.get(up)?.value;
    if (!isBox(p)) break;
    x += p.x; y += p.y; up = p.parent.id;
  }
  return { x, y, w: s.w, h: s.h };
}
const joins = (who: JoinPerson, a: ShapeId, b: ShapeId): Connector[] =>
  who.board.entries().map((e) => e.value).filter((s): s is Connector => isConnector(s) && "shape" in s.from && "shape" in s.to
    && ((s.from.shape === a && s.to.shape === b) || (s.from.shape === b && s.to.shape === a)));
/** The shapes (not lines) whose text holds `part`. */
const withText = (who: JoinPerson, part: string): ShapeId[] =>
  who.board.entries().filter((e) => isBox(e.value) && (e.value.text ?? "").includes(part)).map((e) => e.id as ShapeId);
const edited = (): BoardEdit[] => join.deliveries().flatMap((d) => d.input.edits);

/** The Agent's cursor in the pane as the person sees it: where the element is moved to (screen px) and what it is named. */
function cursorInPane(): { x: number; y: number } | undefined {
  const all = [...(join.pane()?.querySelectorAll(".peer-cursor") ?? [])];
  const mine = all.find((c) => (c.querySelector(".peer-tag")?.textContent ?? "").includes("Agent"));
  const at = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(mine?.getAttribute("style") ?? "");
  return at ? { x: Number(at[1]), y: Number(at[2]) } : undefined;
}

/**
 * The scripted model: draws the plan, lets `edit` happen on the board while the run is working, then answers each open
 * edit with what `reply` says (first the lines' shapes' adds, then the rest) until none is left.
 */
function scriptedRun(opts: {
  edit: () => Promise<void>;
  expect: (all: BoardEdit[]) => boolean;
  reply: (e: BoardEdit) => { verdict: string; reason?: string };
  between?: (e: BoardEdit) => Promise<void> | void;
}) {
  const answered = new Set<string>();
  const order = (e: BoardEdit) => ["add", "change", "remove", "connect", "disconnect"].indexOf(e.kind);
  return async (_args: CapArgs, n: number) => {
    if (n === 0) return call("t1", "board_draw", { title: "Ship the report", steps: STEPS, focus: "b" });
    if (n === 1) {
      await opts.edit();
      await tick(QUIET_MS + 400);
      await until("Canvas has told the Agent of every edit", () => opts.expect(edited()), 20_000);
      return call("t2", "notes__create__v1", { text: "numbers" });
    }
    const open = edited().filter((e) => !answered.has(e.id)).sort((x, y) => order(x) - order(y))[0];
    if (!open) return say("Done.");
    await opts.between?.(open);
    answered.add(open.id);
    return call(`r${n}`, "board_respond", { edit: open.id, ...opts.reply(open) });
  };
}

const run = async (respond: (a: CapArgs, n: number) => unknown) => {
  const host = fakeCtx(respond as never, ON, join.kv, join.toCanvas);
  const out = await worker["agent.ask.v1"]({ prompt: "ship the report" } as never, host.ctx as never) as { status: string; runId: string };
  await tick(300);
  return out;
};
const stepShape = (who: JoinPerson, step: string): ShapeId => {
  const at = who.entry()?.steps[step]?.[0];
  if (!at) throw new Error(`step ${step} is not on the board`);
  return at;
};
const planOnBoard = (who: JoinPerson) => until("the plan is on the board", () => ["a", "b", "c"].every((k) => who.entry()?.steps[k]?.[0] && who.board.get(who.entry()?.steps[k]?.[0] as ShapeId)));

describe("the Agent's verdicts on a person's edits, with both apps real", () => {
  it("follow: a person's own shape, wired into the flow, becomes a step of the plan: the same shape, not copied, not moved", TIMEOUT, async () => {
    const asha = await join.person(ASHA);
    const P = "p:9001" as ShapeId;
    const TEXT = "Ask finance first";
    let before: { x: number; y: number; parent: string } | undefined;
    let seenShown = false;
    const out = await run(scriptedRun({
      edit: async () => {
        await planOnBoard(asha);
        const frame = asha.entry()?.frame[0];
        const a = placed(asha, stepShape(asha, "a"));
        if (!frame || !a) throw new Error("no frame");
        const rel = { x: a.x - (placed(asha, frame)?.x ?? 0) + a.w + 60, y: a.y - (placed(asha, frame)?.y ?? 0) };
        await draw(asha, [
          [P, box(frame, "a8", rel, TEXT)],
          ["p:9002" as ShapeId, line(frame, "a9", stepShape(asha, "a"), P)],
          ["p:9003" as ShapeId, line(frame, "aa", P, stepShape(asha, "c"))],
        ]);
        const s = asha.shape(P);
        before = s ? { x: s.x, y: s.y, parent: s.parent.id } : undefined;
      },
      expect: (all) => all.some((e) => e.kind === "add" && e.shape === P) && all.filter((e) => e.kind === "connect").length >= 2,
      between: async () => {
        // Before the verdict the person's shape is marked as seen.
        if (!seenShown) { await until("the edit is marked Seen", () => asha.texts().some((t) => t === "Seen")); seenShown = true; }
      },
      reply: () => ({ verdict: "follow" }),
    }));
    expect(out.status).toBe("done");
    expect(join.refused).toEqual([]);
    expect(seenShown).toBe(true);
    if (!before) throw new Error("the person's shape was never drawn");

    await until("the board shows the follow", () => asha.text(P).includes("Changed because"));
    // The same shape is now a step of the plan in the live board's books.
    const asStep = Object.entries(asha.entry()?.steps ?? {}).filter(([, w]) => w[0] === P);
    expect(asStep).toHaveLength(1);
    const adopting = join.applies().map((a) => a.input.doc.steps.find((s) => s.adopt === P)).find((s) => !!s);
    expect(adopting).toMatchObject({ adopt: P, text: TEXT });
    expect(asStep[0]?.[0]).toBe(adopting?.id);
    // Not copied and not moved.
    expect(withText(asha, TEXT)).toEqual([P]);
    const now = asha.shape(P);
    expect(now ? { x: now.x, y: now.y, parent: now.parent.id } : undefined).toEqual(before);
    // The step reads as changed, and nothing is left marked Seen.
    expect(asha.text(P)).toContain(TEXT);
    expect(asha.text(P)).toMatch(/Changed because: .*Asha/);
    expect(asha.texts().filter((t) => t === "Seen" || t.startsWith("Waiting for the owner"))).toEqual([]);
    expect(Object.keys(asha.entry()?.edits ?? {})).toEqual([]);
    // The person's connectors are still there, and the flow reaches it.
    expect(joins(asha, stepShape(asha, "a"), P).length).toBeGreaterThan(0);
  });

  it("decline: the note stands beside the edit, the person's own shape stays but is unwired, nothing a person drew is deleted", TIMEOUT, async () => {
    const asha = await join.person(ASHA);
    const ben = await join.person(BEN);
    const P = "p:9101" as ShapeId, INSIDE = "p:9104" as ShapeId, OUTSIDE = "p:9105" as ShapeId;
    const TEXT = "Skip the review", LUNCH = "Lunch menu", PARKING = "Parking list";
    const NOTE_P = "Skipping the review would send unchecked numbers.", NOTE_B = "Charts would double the run time.", NOTE_U = "Not part of this task.", NOTE_L = "The review stays in the flow.";
    const kept = (id: ShapeId) => { const s = asha.shape(id); return s ? { text: s.text, x: s.x, y: s.y, parent: s.parent.id } : undefined; };
    let drawn: Record<string, ReturnType<typeof kept>> = {};
    const out = await run(scriptedRun({
      edit: async () => {
        await planOnBoard(asha);
        const frame = asha.entry()?.frame[0];
        const a = placed(asha, stepShape(asha, "a")), f = frame && placed(asha, frame);
        if (!frame || !a || !f) throw new Error("no frame");
        const rel = { x: a.x - f.x + a.w + 60, y: a.y - f.y };
        await draw(asha, [
          [P, box(frame, "a8", rel, TEXT)],
          ["p:9102" as ShapeId, line(frame, "a9", stepShape(asha, "a"), P)],
          ["p:9103" as ShapeId, line(frame, "aa", P, stepShape(asha, "c"))],
          [INSIDE, box(frame, "ab", { x: rel.x, y: rel.y + 200 }, LUNCH)],
          [OUTSIDE, box("root", "ac", { x: f.x + f.w + 900, y: f.y }, PARKING)],
        ]);
        drawn = { [P]: kept(P), [INSIDE]: kept(INSIDE), [OUTSIDE]: kept(OUTSIDE) };
        const b = stepShape(asha, "b"), was = ben.board.get(b);
        if (!was) throw new Error("step b is not on the board");
        await act(async () => { await ben.board.update(b, { ...was.value, text: "Draft it with charts" } as never); });
      },
      expect: (all) => ["add", "change"].every((k) => all.some((e) => e.kind === k)) && all.filter((e) => e.kind === "connect").length >= 2 && all.filter((e) => e.kind === "add").length >= 2,
      reply: (e) => ({
        verdict: "decline",
        reason: e.kind === "change" ? NOTE_B : e.kind === "connect" ? NOTE_L : e.shape === INSIDE ? NOTE_U : NOTE_P,
      }),
    }));
    expect(out.status).toBe("done");
    expect(join.refused).toEqual([]);
    const b = stepShape(asha, "b");
    await until("the step reads as the Agent wrote it", () => !asha.text(b).includes("with charts") && withText(asha, NOTE_B).length > 0 && withText(asha, NOTE_P).length > 0);

    // The person's shape is kept as it was drawn, and nothing joins it to the flow any more.
    expect(kept(P)).toEqual(drawn[P]);
    const toP = asha.board.entries().filter((e) => isConnector(e.value) && [e.value.from, e.value.to].some((x) => "shape" in x && x.shape === P));
    expect(toP).toEqual([]);
    expect(joins(asha, stepShape(asha, "a"), P)).toEqual([]);
    expect(joins(asha, P, stepShape(asha, "c"))).toEqual([]);
    // The Agent's own flow is still whole.
    expect(joins(asha, stepShape(asha, "a"), b).length).toBeGreaterThan(0);

    // The note is beside the person's shape: in the same parent, just right of it, level with it.
    const [noteP] = withText(asha, NOTE_P);
    const np = noteP && placed(asha, noteP), pp = placed(asha, P);
    if (!np || !pp || !noteP) throw new Error("the note or the shape is not on the board");
    expect(asha.text(noteP)).toBe(`Not taken: ${NOTE_P}`);
    expect(asha.shape(noteP)?.kind).toBe("sticky");
    expect(np.x).toBeGreaterThanOrEqual(pp.x + pp.w);
    expect(np.x - (pp.x + pp.w)).toBeLessThanOrEqual(40);
    expect(np.y).toBeGreaterThanOrEqual(pp.y - 1);
    expect(np.y).toBeLessThan(pp.y + pp.h);
    expect((asha.shape(noteP) as BoxShape).parent.id).toBe((asha.shape(P) as BoxShape).parent.id);

    // The Agent's step is put back, with its reason on a note tied to it.
    expect(asha.text(b)).toContain("Draft");
    expect(asha.text(b)).not.toContain("with charts");
    const [noteB] = withText(asha, NOTE_B);
    const nb = noteB && placed(asha, noteB), sb = placed(asha, b);
    if (!nb || !sb || !noteB) throw new Error("the step's note is not on the board");
    expect(asha.text(noteB)).toBe(`Not taken: ${NOTE_B}`);
    expect(joins(asha, noteB, b).length).toBeGreaterThan(0);
    // Close to the step: the gap between the two boxes is small next to the board's size.
    const gap = Math.max(0, nb.x - (sb.x + sb.w), sb.x - (nb.x + nb.w)) + Math.max(0, nb.y - (sb.y + sb.h), sb.y - (nb.y + nb.h));
    expect(gap).toBeLessThanOrEqual(160);

    // Nothing else a person drew was touched: a shape inside the frame (itself declined, but not deleted) and one outside it.
    expect(kept(INSIDE)).toEqual(drawn[INSIDE]);
    expect(kept(OUTSIDE)).toEqual(drawn[OUTSIDE]);
    expect(withText(asha, LUNCH)).toEqual([INSIDE]);
    expect(withText(asha, PARKING)).toEqual([OUTSIDE]);
    expect(withText(asha, TEXT)).toEqual([P]);
    // The declines went through Canvas with their reasons.
    const resolved = join.applies().flatMap((x) => x.input.resolve ?? []);
    expect(resolved.filter((r) => r.verdict === "decline" && r.note === NOTE_P)).not.toHaveLength(0);
    expect(resolved.filter((r) => r.verdict === "decline" && r.note === NOTE_B)).toHaveLength(1);
  });

  it("who made what: the Agent's shapes carry its mark, an edited step names the person until it is answered, and its cursor sits at the step in progress and follows the focus", TIMEOUT, async () => {
    const asha = await join.person(ASHA);
    const ben = await join.person(BEN);
    const P = "p:9201" as ShapeId;
    const NOTE = "Charts would double the run time.";
    const outline = async () => {
      const task = join.kv.size ? [...join.kv.keys()].find((k) => k.startsWith("run:"))?.slice(4) : undefined;
      const res = await join.toCanvas(READ_ACTION, { task }) as { output: ReadOutput };
      return res.output.frames[0]?.outline ?? "";
    };
    const lineOf = (text: string, part: string) => text.split("\n").find((l) => l.includes(part)) ?? "";
    /** Where the cursor stands against a step's box: its offset from the box's right edge and from its middle, in screen px. */
    const against = (step: string) => {
      const c = cursorInPane(), box = placed(asha, stepShape(asha, step));
      return c && box ? { dx: c.x - (box.x + box.w), dy: c.y - (box.y + box.h / 2) } : undefined;
    };
    /** Waits until the Agent has stopped writing to the board for a moment, so a read is not caught between two writes. */
    const quiet = async () => { for (let last = -1; last !== join.applies().length;) { last = join.applies().length; await tick(250); } };
    const seen: Record<string, unknown> = {};
    let asked = 0;

    const respond = async (_args: CapArgs, n: number) => {
      if (n === 0) return call("t1", "board_draw", { title: "Ship the report", steps: STEPS, focus: "b" });
      if (n === 1) {
        await planOnBoard(asha);
        const frame = asha.entry()?.frame[0];
        const a = placed(asha, stepShape(asha, "a")), f = frame && placed(asha, frame);
        if (!frame || !a || !f) throw new Error("no frame");

        // The Agent's mark: the frame is named for it, every shape in the frame is listed in the books as its own, and
        // the board reads each of them back as the Agent's.
        const books = asha.entry();
        const listed = new Set<string>([books?.frame[0] ?? "", ...Object.values(books?.steps ?? {}).map((w) => w[0]), ...Object.values(books?.lines ?? {}).map((w) => w[0]), ...Object.values(books?.extra ?? {}).map((w) => w[0])]);
        seen.frame = asha.text(frame);
        seen.unlisted = asha.board.entries().filter((e) => !listed.has(e.id)).map((e) => e.id);
        seen.outline = await outline();

        // The cursor is at the step in progress.
        await until("the Agent's cursor is on the board", () => !!cursorInPane());
        seen.atB = against("b");
        seen.atBRaw = cursorInPane();

        // A person adds a shape of their own and another changes the Agent's step b.
        const rel = { x: a.x - f.x + a.w + 60, y: a.y - f.y };
        await draw(asha, [[P, box(frame, "a8", rel, "Ask finance first")]]);
        const b = stepShape(asha, "b"), was = ben.board.get(b);
        if (!was) throw new Error("step b is not on the board");
        await act(async () => { await ben.board.update(b, { ...was.value, text: "Draft it with charts" } as never); });
        await tick(QUIET_MS + 400);
        await until("Canvas has told the Agent", () => edited().some((e) => e.kind === "change") && edited().some((e) => e.kind === "add"), 20_000);
        return call("t2", "notes__create__v1", { text: "numbers" });
      }
      if (n === 2) {
        // Unanswered: the step reads as edited by Ben, the other shape as Asha's.
        await quiet();
        seen.pending = await outline();
        const add = edited().find((e) => e.kind === "add");
        if (!add) throw new Error("no add edit");
        return call("t3", "board_respond", { edit: add.id, verdict: "follow" });
      }
      if (n === 3) {
        const change = edited().find((e) => e.kind === "change");
        if (!change) throw new Error("no change edit");
        return call("t4", "board_respond", { edit: change.id, verdict: "decline", reason: NOTE });
      }
      if (n === 4) {
        await until("the step is put back", () => !asha.text(stepShape(asha, "b")).includes("with charts") && withText(asha, NOTE).length > 0);
        await quiet();
        seen.answered = await outline();
        // Focus moves on: the cursor follows.
        return call("t5", "board_draw", { focus: "c" });
      }
      if (n === 5) {
        await until("the cursor has moved to the next step", () => { const c = against("c"); return !!c && c.dx === 40 && c.dy === 40; });
        seen.atC = against("c");
        seen.atCRaw = cursorInPane();
        asked = n;
        return say("Done.");
      }
      return say("Done.");
    };
    const out = await run(respond);
    expect(out.status).toBe("done");
    expect(asked).toBe(5);
    expect(join.refused).toEqual([]);

    // The Agent's mark: the frame is named for it, nothing in the frame is unlisted (so nothing there is read as a person's),
    // and the board reads every one of its lines back as the Agent's.
    expect(String(seen.frame).startsWith("Agent · Ship the report")).toBe(true);
    expect(seen.unlisted).toEqual([]);
    const lines = String(seen.outline).split("\n");
    expect(lines).toHaveLength(3);
    expect(lines.every((l) => l.endsWith("(Agent)"))).toBe(true);

    // A step a person changed reads as edited by that person while it is unanswered, and plain Agent again after. Someone
    // else's own shape reads as theirs.
    expect(lineOf(String(seen.pending), "Draft it with charts")).toContain("(Agent, edited by Ben)");
    expect(lineOf(String(seen.pending), "Ask finance first")).toContain("(Asha)");
    expect(lineOf(String(seen.answered), "Draft")).toMatch(/\(Agent\)$/);
    expect(String(seen.answered)).not.toContain("edited by");
    expect(String(seen.answered)).not.toContain("(Asha)");

    // The cursor is at the step in progress: the app puts it at the box's right edge, mid-height (the board is at its home
    // view, so that is 40 px right and down of the box's own corner in the pane), and it moves with the focus to step c.
    expect(seen.atB).toEqual({ dx: 40, dy: 40 });
    expect(seen.atC).toEqual({ dx: 40, dy: 40 });
    expect(seen.atBRaw).not.toEqual(seen.atCRaw);

    // The run is over: the Agent leaves the board and its cursor goes with it.
    await until("the cursor has left", () => !cursorInPane());
  });
});
