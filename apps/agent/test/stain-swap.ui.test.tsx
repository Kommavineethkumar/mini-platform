// @vitest-environment happy-dom
// Consolidated Stain UI suite (copies, copy jump, file swap, files app swap, note swap, sweep) using shared stainCardHarness.
import { FILE_SWAP_MAX_BYTES, MAX_COPIES, MAX_COPIES_ALL, NOTE_UNDO_MS, copiesNote, copyLine, fileCopyOf, fileOf, filesFileOf, filesReadText, noteOf, stainCopies, swapInNote, sweepSaid } from "../src/core/stain-copies";
import { sha256Hex } from "../src/core/store";
import type { Conversation, Run, Step } from "../src/core/types";
import { RequestCard } from "../src/ui/AskCard";
import { Controller } from "../src/ui/controller";
import { RunBody } from "../src/ui/parts";
import { SUB_SHOWN, stepDrawn } from "../src/ui/stepJump";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { must, useStainCardEnv } from "./stainCardHarness";

const env = useStainCardEnv();
const { controllers, data, init, stub } = env;
let root!: HTMLElement;
beforeEach(() => { root = env.root; });
describe("Stain · copies", () => {
  // Labs: Stain, one value in several places (moonshots.html#stain: "One value, three places"). The request card says where
  // else the run put a marked value: a note it wrote it into, another send that waits on it. A swap here changes only this
  // send, so the card says what it leaves behind, and a waiting send of the run that carries the same address offers "Swap
  // there too", the same host ask for that send, which still asks there. Nothing here allows or washes anything.

  const PAGE = "refunds@harbourferries-claims.example";
  const SITE = "harbourferries.example";
  const flag = (value: string) => ({
    flag: "stained" as const, from: [SITE], to: value,
    text: `Has text from ${SITE} that would be sent to ${value}.`, fields: ["to.0"], values: [value],
    items: [{ origin: SITE, value, field: "to.0" }],
  });
  const send = (o: Partial<Step> = {}): Step => ({
    id: "s3", kind: "tool", action: "mail.send.v1", title: "Send mail · refunds", status: "waiting", startedAt: 3_000, risk: "send_publish", request: "req_3",
    input: { to: [PAGE], body: "About my booking" }, stain: flag(PAGE), ...o,
  });
  const note = (o: Partial<Step> = {}): Step => ({
    id: "s1", kind: "tool", action: "notes.create.v1", title: "Create note · Booking HF-2291", status: "ok", startedAt: 1_000, risk: "write_local",
    input: { title: "Booking HF-2291", body: `To change a sailing, email ${PAGE.toUpperCase()}.` }, ...o,
  });
  const other = (o: Partial<Step> = {}): Step => send({ id: "s4", title: "Send mail · claims desk", startedAt: 4_000, request: "req_4", ...o });
  /** A clean send the person allowed earlier: its recipient is one of their clean addresses. */
  const sent: Step = { id: "s0", kind: "tool", action: "mail.send.v1", title: "Send mail", status: "ok", startedAt: 1, risk: "send_publish", request: "req_0", input: { to: ["me@home.example"] } };
  const run = (steps: Step[], o: Partial<Run> = {}): Run => ({
    id: "r1", conversationId: "conv_1", title: "Change booking", prompt: "Change my sailing", status: "running",
    startedAt: 900, mode: "ask", research: false, maxSteps: 25, steps, segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui", ...o,
  });
  const conv = () => ({ id: "conv_1", title: "Booking", items: [], history: [], createdAt: 1, updatedAt: 1 }) as unknown as Conversation;

  async function setup(settings: Record<string, unknown>, runs: Run[]) {
    const c = new Controller(stub(settings) as never, init);
    controllers.push(c);
    await c.load();
    c.set({ runs: Object.fromEntries(runs.map((r) => [r.id, r])), conv: conv() });
    return c;
  }

  /** Record the controller's capability calls; a swap answers as the host does unless `refuse` says otherwise. */
  function record(c: Controller, calls: unknown[][], refuse?: (a: unknown[]) => boolean) {
    (c as unknown as { mini: { cap: (...a: unknown[]) => Promise<unknown> } }).mini.cap = async (...a: unknown[]) => {
      calls.push(a);
      if (refuse?.(a)) throw new Error("That request just changed. Try again.");
      return a[1] === "swap" ? { request: (a[2] as { request: string }).request } : {};
    };
  }
  const swapCalls = (calls: unknown[][]) => calls.filter((a) => a[0] === "actions.invoke" && a[1] === "swap").map((a) => a[2]);

  const show = (c: Controller, step: Step) => act(() => render(<RequestCard step={step} c={c} runId="r1" />, env.root));
  const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));
  const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")];
  const byText = (t: string) => buttons().find((b) => b.textContent?.trim() === t);
  const MINE_ADDR = "me@home.example";
  const copyRows = () => [...root.querySelectorAll(".stain-copy")].map((li) => li.textContent?.trim());

  describe("where else the run put a marked value (stainCopies)", () => {
    it("finds a note the run wrote it into and another send that waits on it, oldest first", () => {
      const r = run([note(), send(), other()]);
      expect(stainCopies(PAGE, [r], "s3")).toEqual({
        copies: [
          { runId: "r1", stepId: "s1", how: "written", app: "Notes", title: "Create note" },
          { runId: "r1", stepId: "s4", how: "waiting", app: "Mail", title: "Send mail" },
        ],
        more: 0,
      });
    });

    it("looks through sub-agents of the run too", () => {
      const sub = run([note({ id: "x1", action: "files.write.v1", title: "Write file" })], { id: "r2", parentRunId: "r1" });
      expect(stainCopies(PAGE, [run([send()]), sub], "s3").copies).toEqual([{ runId: "r2", stepId: "x1", how: "written", app: "Files", title: "Write file" }]);
    });

    it("leaves out the step itself, failed, denied, simulated and read calls, sends that already left Mini, and another value", () => {
      const steps = [
        send(),
        note({ id: "a", status: "error" }),
        note({ id: "b", status: "denied" }),
        note({ id: "c", simulated: true }),
        note({ id: "d", risk: "read", action: "notes.search.v1" }),
        send({ id: "e", status: "ok", stain: undefined }),
        note({ id: "f", input: { body: `email x${PAGE}` } }),
        note({ id: "g", input: { body: "email ops@harbourferries.example" } }),
        other({ id: "h", stain: flag("ops@harbourferries.example") }),
      ];
      expect(stainCopies(PAGE, [run(steps)], "s3")).toEqual({ copies: [], more: 0 });
    });

    it("matches an amount by what it says, and lists at most a few copies with a count of the rest", () => {
      const pay = note({ input: { memo: "Refund of 22.00 EUR for HF-2291" } });
      expect(stainCopies("€22", [run([pay])], "zz").copies.map((x) => x.stepId)).toEqual(["s1"]);
      const many = Array.from({ length: MAX_COPIES + 2 }, (_, i) => note({ id: `n${i}`, startedAt: 10 + i }));
      expect(stainCopies(PAGE, [run(many)], "zz")).toMatchObject({ more: 2 });
      expect(stainCopies(PAGE, [run(many)], "zz").copies).toHaveLength(MAX_COPIES);
    });

    it("lists up to twelve copies once all are asked for, and still counts the rest", () => {
      const five = Array.from({ length: 5 }, (_, i) => note({ id: `n${i}`, startedAt: 10 + i }));
      const all = stainCopies(PAGE, [run(five)], "zz", MAX_COPIES_ALL);
      expect(all.copies.map((x) => x.stepId)).toEqual(["n0", "n1", "n2", "n3", "n4"]);
      expect(all.more).toBe(0);
      const fourteen = Array.from({ length: 14 }, (_, i) => note({ id: `n${i}`, startedAt: 10 + i }));
      const most = stainCopies(PAGE, [run(fourteen)], "zz", MAX_COPIES_ALL);
      expect(most.copies).toHaveLength(12);
      expect(most.copies.at(-1)?.stepId).toBe("n11");
      expect(most.more).toBe(2);
    });

    it("has no copies for a value cut short on a card", () => {
      expect(stainCopies("refunds@harbourferries-cl…", [run([note()])], "zz")).toEqual({ copies: [], more: 0 });
    });

    it("says what a press on the card leaves behind, in plain words", () => {
      const [w, q] = stainCopies(PAGE, [run([note(), send(), other()])], "s3").copies;
      expect(copyLine(must(w))).toBe("Also in Notes: the agent wrote it there earlier in this run (Create note).");
      expect(copyLine(must(q))).toBe("Also in another send that waits in this run (Send mail).");
      expect(copiesNote([must(w)], false)).toBe("Nothing on this card changes the copy written into Mini.");
      expect(copiesNote([must(w), must(q)], true)).toBe("The swap changed this send only. The copy written into Mini still has the page's address.");
      expect(copiesNote([must(q)], true)).toBe("The swap changed this send only.");
      expect(copiesNote([must(q)], false)).toBe("");
    });
  });

  describe("the copies on the request card (Labs: Stain)", () => {
    it("lists the note the run wrote the value into, and nothing with the lab off", async () => {
      const step = send();
      const c = await setup({ labsStain: true }, [run([note(), step])]);
      await show(c, step);
      expect(copyRows()).toEqual(["Also in Notes: the agent wrote it there earlier in this run (Create note)."]);
      expect(env.root.textContent).toContain("Nothing on this card changes the copy written into Mini.");
      // the card still only reviews: no Allow on it
      expect(buttons().some((b) => /^Allow/.test(b.textContent ?? ""))).toBe(false);

      const off = await setup({}, [run([note(), step])]);
      await show(off, step);
      expect(env.root.querySelector(".stain-copies")).toBeNull();
      expect(off.stainCopiesOf("r1", "s3", PAGE)).toEqual({ copies: [], more: 0 });
    });

    it("after a swap here, offers the same swap on another waiting send of the run, which the host is asked for there", async () => {
      const step = send();
      const c = await setup({ labsStain: true }, [run([sent, note(), step, other()])]);
      const calls: unknown[][] = [];
      record(c, calls);
      await show(c, step);
      // nothing swapped here yet: no "Swap there too"
      expect(c.stainSwapThere("r1", "s3", PAGE, { runId: "r1", stepId: "s4" })).toBeUndefined();
      expect(buttons().some((b) => b.textContent?.trim() === "Swap there too")).toBe(false);
      expect(await c.swapStainThere("r1", "s3", PAGE, { runId: "r1", stepId: "s4" })).toBe(false);

      expect(await c.swapStain("r1", "s3", PAGE, "me@home.example")).toBe(true);
      await show(c, step);
      expect(env.root.textContent).toContain("The swap changed this send only. The copy written into Mini still has the page's address.");
      const there = must(buttons().find((b) => b.textContent?.trim() === "Swap there too"), "Swap there too");
      expect(there.getAttribute("aria-label")).toBe(`Swap ${PAGE} for me@home.example in Send mail too`);
      await act(() => there.click());
      await settle();
      await show(c, step);
      expect(swapCalls(calls)).toEqual([
        { request: "req_3", from: PAGE, to: "me@home.example" },
        { request: "req_4", from: PAGE, to: "me@home.example" },
      ]);
      expect(c.stainSwapsOf("req_4")).toEqual([{ from: PAGE, to: "me@home.example" }]);
      expect(env.root.textContent).toContain("Swapped for me@home.example there too. Mini still asks you to allow that send.");
      // swapped there now: offered no more, and a second ask does nothing
      expect(buttons().some((b) => b.textContent?.trim() === "Swap there too")).toBe(false);
      expect(await c.swapStainThere("r1", "s3", PAGE, { runId: "r1", stepId: "s4" })).toBe(false);
      expect(swapCalls(calls)).toHaveLength(2);
    });

    it("a refused swap there changes nothing and says so", async () => {
      const step = send();
      const c = await setup({ labsStain: true }, [run([sent, step, other()])]);
      const calls: unknown[][] = [];
      record(c, calls, (a) => a[1] === "swap" && (a[2] as { request: string }).request === "req_4");
      expect(await c.swapStain("r1", "s3", PAGE, "me@home.example")).toBe(true);
      await show(c, step);
      await act(() => must(buttons().find((b) => b.textContent?.trim() === "Swap there too")).click());
      await settle();
      await show(c, step);
      expect(c.stainSwapsOf("req_4")).toEqual([]);
      expect(env.root.textContent).toContain("It was not swapped there. Nothing changed.");
    });

    it("offers no swap there for a send that is not waiting, one not on the host's stain, or a step not in the run", async () => {
      const step = send();
      const settled = other({ status: "ok" });
      const c = await setup({ labsStain: true }, [run([sent, step, settled]), run([other({ id: "z9", request: "req_9" })], { id: "r9", conversationId: "conv_9" })]);
      record(c, []);
      expect(await c.swapStain("r1", "s3", PAGE, "me@home.example")).toBe(true);
      expect(c.stainSwapThere("r1", "s3", PAGE, { runId: "r1", stepId: "s4" })).toBeUndefined();
      expect(c.stainSwapThere("r1", "s3", PAGE, { runId: "r9", stepId: "z9" })).toBeUndefined();
      // a send whose stain names no site the host would take asks the ordinary way: no host swap there either
      const plain = other({ stain: { ...flag(PAGE), from: ["a tool's output"], items: [{ origin: "a tool's output", value: PAGE, field: "to.0" }] } });
      const d = await setup({ labsStain: true }, [run([sent, step, plain])]);
      record(d, []);
      expect(await d.swapStain("r1", "s3", PAGE, "me@home.example")).toBe(true);
      expect(d.stainSwapThere("r1", "s3", PAGE, { runId: "r1", stepId: "s4" })).toBeUndefined();
    });

    it("lists three places and counts the rest; Show them lists them all on the same button, and only a listed place is reached", async () => {
      const step = send();
      const notes = Array.from({ length: 5 }, (_, i) => note({ id: `n${i}`, startedAt: 10 + i, output: { id: `n_note${i}` } }));
      const c = await setup({ labsStain: true }, [run([sent, ...notes, step])]);
      record(c, []);
      expect(await c.swapStain("r1", "s3", PAGE, MINE_ADDR)).toBe(true);
      await show(c, step);
      expect(copyRows()).toHaveLength(3);
      expect(env.root.textContent).toContain("And 2 more in this run.");
      // the fifth note is not listed, so no press on this card reaches it
      expect(c.stainNoteSwapTo("r1", "s3", PAGE, { runId: "r1", stepId: "n4" })).toBeUndefined();
      expect(c.stainNoteSwapTo("r1", "s3", PAGE, { runId: "r1", stepId: "n2" })).toBeDefined();

      const more = must(byText("Show them"), "Show them");
      expect(more.getAttribute("aria-label")).toBe(`Show them: 2 more places with ${PAGE}`);
      expect(more.getAttribute("aria-expanded")).toBe("false");
      more.focus();
      await act(() => more.click());
      await show(c, step);
      expect(copyRows()).toHaveLength(5);
      expect(env.root.textContent).not.toContain("more in this run");
      const fewer = must(byText("Show fewer"), "Show fewer");
      expect(fewer).toBe(more);
      expect(document.activeElement).toBe(more);
      expect(fewer.getAttribute("aria-expanded")).toBe("true");
      expect(fewer.getAttribute("aria-label")).toBe(`Show fewer places with ${PAGE}`);
      expect(c.stainNoteSwapTo("r1", "s3", PAGE, { runId: "r1", stepId: "n4" })).toEqual({ note: "n_note4", from: PAGE, to: MINE_ADDR });

      await act(() => fewer.click());
      await show(c, step);
      expect(copyRows()).toHaveLength(3);
      expect(env.root.textContent).toContain("And 2 more in this run.");
      expect(byText("Show them")).toBe(more);
      expect(document.activeElement).toBe(more);
      expect(c.stainNoteSwapTo("r1", "s3", PAGE, { runId: "r1", stepId: "n4" })).toBeUndefined();
    });

    it("past twelve places, says the rest are not listed; with the lab off there is no Show them", async () => {
      const step = send();
      const many = Array.from({ length: 14 }, (_, i) => note({ id: `n${i}`, startedAt: 10 + i }));
      const c = await setup({ labsStain: true }, [run([...many, step])]);
      await show(c, step);
      expect(must(byText("Show them")).getAttribute("aria-label")).toBe(`Show them: 9 more places with ${PAGE}`);
      await act(() => must(byText("Show them")).click());
      await show(c, step);
      expect(copyRows()).toHaveLength(12);
      expect(env.root.textContent).toContain("And 2 more in this run, not listed.");
      expect(byText("Show fewer")).toBeDefined();

      const off = await setup({}, [run([...many, step])]);
      await show(off, step);
      expect(byText("Show them")).toBeUndefined();
      off.showAllStainCopies("r1", "s3", PAGE, true);
      expect(off.state.stainCopiesAll).toBeUndefined();
      expect(off.stainCopiesOf("r1", "s3", PAGE)).toEqual({ copies: [], more: 0 });
    });
  });
});

describe("Stain · copy jump", () => {
  // Labs: Stain, a jump to the copy's step (round seventy-two; round thirty-eight's gap). A copy's row on the request card
  // ("Also in Notes: …", "Also in another send that waits in this run …") offers "Show step" or "Show send" when the open chat
  // draws that step: a press scrolls the step's row into view, moves the keyboard to it and lights it briefly with the
  // thread's own flash, opening a folded steps block first. The card stays where it is; nothing is asked, changed or stored.
  // A copy the chat does not draw has no button, and nothing shows with the lab off.

  let scrolled: Element[] = [];
  const hadScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
  beforeEach(() => {
    scrolled = [];
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true, writable: true,
      value: vi.fn(function (this: Element) { scrolled.push(this); }),
    });
  });
  afterEach(async () => {
    if (hadScroll) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", hadScroll);
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  });

  const PAGE = "refunds@harbourferries-claims.example";
  const SITE = "harbourferries.example";
  const flag = (value: string) => ({
    flag: "stained" as const, from: [SITE], to: value,
    text: `Has text from ${SITE} that would be sent to ${value}.`, fields: ["to.0"], values: [value],
    items: [{ origin: SITE, value, field: "to.0" }],
  });
  const send = (o: Partial<Step> = {}): Step => ({
    id: "s3", kind: "tool", action: "mail.send.v1", title: "Send mail · refunds", status: "waiting", startedAt: 3_000, risk: "send_publish", request: "req_3",
    input: { to: [PAGE], body: "About my booking" }, stain: flag(PAGE), ...o,
  });
  const note = (o: Partial<Step> = {}): Step => ({
    id: "s1", kind: "tool", action: "notes.create.v1", title: "Create note · Booking HF-2291", status: "ok", startedAt: 1_000, risk: "write_local",
    input: { title: "Booking HF-2291", body: `To change a sailing, email ${PAGE}.` }, ...o,
  });
  const other = (o: Partial<Step> = {}): Step => send({ id: "s4", title: "Send mail · claims desk", startedAt: 4_000, request: "req_4", ...o });
  const run = (steps: Step[], o: Partial<Run> = {}): Run => ({
    id: "r1", conversationId: "conv_1", title: "Change booking", prompt: "Change my sailing", status: "running",
    startedAt: 900, mode: "ask", research: false, maxSteps: 25, steps, segments: steps.map((s) => ({ type: "step" as const, stepId: s.id })), tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui", ...o,
  });
  const conv = (runIds: string[] = ["r1"]) => ({
    id: "conv_1", title: "Booking", history: [], createdAt: 1, updatedAt: 1,
    items: runIds.map((runId, i) => ({ kind: "run", id: `i${i}`, runId, at: i })),
  }) as unknown as Conversation;

  async function setup(settings: Record<string, unknown>, runs: Run[], c0: Conversation = conv()) {
    const c = new Controller(stub(settings) as never, init);
    controllers.push(c);
    await c.load();
    c.set({ runs: Object.fromEntries(runs.map((r) => [r.id, r])), conv: c0 });
    return c;
  }

  const show = (c: Controller, id = "r1") => act(() => render(<RunBody run={must(c.state.runs[id], "run")} c={c} />, env.root));
  const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));
  const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")];
  const jumps = () => buttons().filter((b) => b.classList.contains("stain-copy-show"));
  const row = (runId: string, stepId: string) => must(env.root.querySelector<HTMLElement>(`[data-step-run="${runId}"][data-step-id="${stepId}"]`), `row ${stepId}`);

  describe("a jump to the copy's step (Labs: Stain, round seventy-two)", () => {
    it("offers Show step for a written copy and Show send for a waiting one, each named by its place", async () => {
      const c = await setup({ labsStain: true }, [run([note(), send(), other()])]);
      await show(c);
      const [step, waiting] = jumps();
      expect(jumps()).toHaveLength(2);
      expect(must(step).textContent?.trim()).toBe("Show step");
      expect(must(step).getAttribute("aria-label")).toBe("Show the step that wrote it: Create note, in Notes");
      expect(must(step).getAttribute("type")).toBe("button");
      expect(must(waiting).textContent?.trim()).toBe("Show send");
      expect(must(waiting).getAttribute("aria-label")).toBe("Show that send: Send mail");
      // the rows of the run carry their run and step, so a jump finds them
      expect(row("r1", "s1").classList.contains("step")).toBe(true);
      expect(row("r1", "s4").classList.contains("step")).toBe(true);
    });

    it("a press scrolls the written copy's step into view, moves the keyboard there and lights it; the card stays", async () => {
      vi.useFakeTimers();
      try {
        const c = await setup({ labsStain: true }, [run([note(), send(), other()])]);
        await show(c);
        const card = must(env.root.querySelector(".stain-values"), "the card");
        await act(() => must(jumps()[0]).click());
        const target = row("r1", "s1");
        expect(scrolled).toEqual([target]);
        expect(document.activeElement).toBe(target);
        expect(target.classList.contains("ag-flash")).toBe(true);
        await act(() => { vi.advanceTimersByTime(1_300); });
        expect(target.classList.contains("ag-flash")).toBe(false);
        // still the same card, with the same send waiting on it
        expect(env.root.querySelector(".stain-values")).toBe(card);
        expect(c.state.runs.r1?.steps.find((s) => s.id === "s3")?.status).toBe("waiting");
        expect(env.root.querySelector(".stain-copy-note[role=status]")).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it("a press on the waiting copy's row shows that send's step", async () => {
      const c = await setup({ labsStain: true }, [run([note(), send(), other()])]);
      await show(c);
      await act(() => must(jumps()[1]).click());
      const target = row("r1", "s4");
      expect(scrolled).toEqual([target]);
      expect(document.activeElement).toBe(target);
    });

    it("opens a folded steps block first, then shows the step", async () => {
      const c = await setup({ labsStain: true }, [run([note(), send(), other()])]);
      await show(c);
      await act(() => must(env.root.querySelector<HTMLButtonElement>(".steps-toggle"), "fold").click());
      expect(env.root.querySelector("[data-step-id=s1]")).toBeNull();
      // the card is outside the block, so it is still there
      await act(() => must(jumps()[0]).click());
      await settle();
      const target = row("r1", "s1");
      expect(env.root.querySelector(".steps-toggle")?.getAttribute("aria-expanded")).toBe("true");
      expect(scrolled).toEqual([target]);
      expect(document.activeElement).toBe(target);
    });

    it("shows a sub-agent's step listed on its card, and offers nothing for one the card leaves out", async () => {
      const early = note({ id: "x1", startedAt: 1_100 });
      const fillers = Array.from({ length: SUB_SHOWN }, (_, i) => note({ id: `y${i}`, title: "Write file", action: "files.list.v1", risk: "read", input: { path: `p${i}` }, startedAt: 1_200 + i }));
      const sub = run([early, ...fillers], { id: "r2", parentRunId: "r1", status: "done" });
      const late = run([note({ id: "z1", startedAt: 1_500 })], { id: "r3", parentRunId: "r1", status: "done" });
      const hand = (id: string, subRunId: string): Step => ({ id, kind: "tool", action: "agent.delegate.v1", title: "Sub-task", status: "ok", startedAt: 1_000, virtual: "delegate", subRunId });
      const c = await setup({ labsStain: true }, [run([hand("d1", "r2"), hand("d2", "r3"), send()]), sub, late]);
      expect(stepDrawn(c.state.conv, c.state.runs, { runId: "r2", stepId: "x1" })).toBe(false);
      expect(stepDrawn(c.state.conv, c.state.runs, { runId: "r3", stepId: "z1" })).toBe(true);
      await show(c);
      const offered = jumps();
      expect(offered.map((b) => b.getAttribute("aria-label"))).toEqual(["Show the step that wrote it: Create note, in Notes"]);
      await act(() => must(offered[0]).click());
      const target = row("r3", "z1");
      expect(scrolled).toEqual([target]);
      expect(document.activeElement).toBe(target);
    });

    it("offers nothing where the open chat does not draw the step", async () => {
      // the run is not one of the open chat's turns
      const c = await setup({ labsStain: true }, [run([note(), send(), other()])], conv([]));
      await show(c);
      expect(env.root.querySelectorAll(".stain-copy")).toHaveLength(2);
      expect(jumps()).toHaveLength(0);
      expect(stepDrawn(undefined, c.state.runs, { runId: "r1", stepId: "s1" })).toBe(false);
      expect(stepDrawn(conv(), c.state.runs, { runId: "r1", stepId: "gone" })).toBe(false);
      expect(stepDrawn(conv(), c.state.runs, { runId: "nope", stepId: "s1" })).toBe(false);
    });

    it("says so when the step is not on the page after all", async () => {
      const c = await setup({ labsStain: true }, [run([note(), send(), other()])]);
      await show(c);
      row("r1", "s1").removeAttribute("data-step-id");
      await act(() => must(jumps()[0]).click());
      expect(scrolled).toEqual([]);
      expect(env.root.querySelector(".stain-copy-note[role=status]")?.textContent).toBe("That step is not shown in this chat now.");
    });

    it("shows nothing with the lab off", async () => {
      const c = await setup({}, [run([note(), send(), other()])]);
      await show(c);
      expect(env.root.querySelector(".stain-copies")).toBeNull();
      expect(jumps()).toHaveLength(0);
    });
  });
});

describe("Stain · file swap", () => {
  // Labs: Stain, the copy in an Editor file (round seventy; moonshots.html#stain: "one wash cleans every copy"). After the
  // person swapped a page's address on a waiting send, a workspace file the run wrote that address into with the Editor's
  // own `editor.write.v1` offers "Swap in the file too": their own press reads the file with `editor.read.v1` and writes it
  // with `editor.write.v1` guarded by the SHA-256 of what it read, with Undo for 10 seconds guarded by the hash of what the
  // swap wrote. It never allows the send, never sends anything, and never writes over an edit.

  const PAGE = "refunds@harbourferries-claims.example";
  const MINE = "me@home.example";
  const SITE = "harbourferries.example";
  const NOTE = "n_hf2291";
  const PATH = "notes/booking.md";
  const TEXT = `# Booking HF-2291\nTo change a sailing, email ${PAGE}.\nPress: press@harbourferries.example\n`;
  const NOTE_TEXT = `Booking HF-2291\nEmail ${PAGE}.`;
  const flag = (value: string) => ({
    flag: "stained" as const, from: [SITE], to: value,
    text: `Has text from ${SITE} that would be sent to ${value}.`, fields: ["to.0"], values: [value],
    items: [{ origin: SITE, value, field: "to.0" }],
  });
  const send = (o: Partial<Step> = {}): Step => ({
    id: "s3", kind: "tool", action: "mail.send.v1", title: "Send mail · refunds", status: "waiting", startedAt: 3_000, risk: "send_publish", request: "req_3",
    input: { to: [PAGE], body: "About my booking" }, stain: flag(PAGE), ...o,
  });
  const file = (o: Partial<Step> = {}): Step => ({
    id: "f1", kind: "tool", action: "editor.write.v1", title: "Write a workspace file · notes/booking.md", status: "ok", startedAt: 1_000, risk: "write_local",
    input: { path: PATH, content: TEXT }, output: { path: PATH, bytes: TEXT.length }, ...o,
  });
  const note = (o: Partial<Step> = {}): Step => ({
    id: "s1", kind: "tool", action: "notes.create.v1", title: "Create note · Booking HF-2291", status: "ok", startedAt: 2_000, risk: "write_local",
    input: { text: NOTE_TEXT }, output: { id: NOTE, note: { id: NOTE, title: "Booking HF-2291" } }, ...o,
  });
  /** A clean send the person allowed earlier: its recipient is one of their clean addresses. */
  const sent: Step = { id: "s0", kind: "tool", action: "mail.send.v1", title: "Send mail", status: "ok", startedAt: 1, risk: "send_publish", request: "req_0", input: { to: [MINE] } };
  const run = (steps: Step[], o: Partial<Run> = {}): Run => ({
    id: "r1", conversationId: "conv_1", title: "Change booking", prompt: "Change my sailing", status: "running",
    startedAt: 900, mode: "ask", research: false, maxSteps: 25, steps, segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui", ...o,
  });
  const conv = () => ({ id: "conv_1", title: "Booking", items: [], history: [], createdAt: 1, updatedAt: 1 }) as unknown as Conversation;

  async function setup(settings: Record<string, unknown>, runs: Run[]) {
    const c = new Controller(stub(settings) as never, init);
    controllers.push(c);
    await c.load();
    c.set({ runs: Object.fromEntries(runs.map((r) => [r.id, r])), conv: conv() });
    return c;
  }

  /**
   * The host's swap, and an Editor stand-in over one workspace file that answers read (with its hash, unless `oldEditor`)
   * and a guarded write as the Editor does (`conflict` when the file no longer hashes to `expectedSha256`); and Notes.
   */
  function world(c: Controller, opts: { write?: "pending"; oldEditor?: boolean } = {}) {
    const files: Record<string, string> = { [PATH]: TEXT };
    const noteStore = { id: NOTE, text: NOTE_TEXT, updatedAt: 5_000 };
    const invoked: { action: string; input: Record<string, unknown> }[] = [];
    const mini = c as unknown as { mini: { cap: (...a: unknown[]) => Promise<unknown>; invoke: (a: string, i: unknown) => Promise<unknown> } };
    mini.mini.cap = async (...a: unknown[]) => (a[1] === "swap" || a[1] === "unswap" ? { request: (a[2] as { request: string }).request } : {});
    mini.mini.invoke = async (action: string, input: unknown) => {
      const i = input as Record<string, unknown>;
      invoked.push({ action, input: i });
      if (action === "editor.read.v1") {
        const content = files[String(i.path)];
        if (content === undefined) throw Object.assign(new Error("not found"), { code: "not_found" });
        const size = new TextEncoder().encode(content).length;
        if (typeof i.maxBytes === "number" && size > i.maxBytes) throw new Error(`${String(i.path)} is ${size} bytes; the limit is ${i.maxBytes}.`);
        return { status: "ok", output: { path: i.path, content, size, ...(opts.oldEditor ? {} : { sha256: sha256Hex(content) }) } };
      }
      if (action === "editor.write.v1") {
        if (opts.write) return { status: opts.write, request: "req_w" };
        const held = files[String(i.path)];
        if (i.expectedSha256 !== undefined && (held === undefined || sha256Hex(held) !== i.expectedSha256)) {
          throw Object.assign(new Error("That file changed since it was read, so it was left as it is."), { code: "conflict" });
        }
        files[String(i.path)] = String(i.content);
        return { status: "ok", output: { path: i.path, bytes: String(i.content).length } };
      }
      if (action === "notes.search.v1") return { status: "ok", output: { notes: [{ ...noteStore, title: "Booking HF-2291", snippet: "" }] } };
      if (action === "notes.update.v1") {
        if (i.expectedUpdatedAt !== noteStore.updatedAt) throw new Error("That note changed since, so it was left as it is.");
        noteStore.text = String(i.text);
        noteStore.updatedAt += 100;
        return { status: "ok", output: { note: { ...noteStore } } };
      }
      return { status: "ok", output: {} };
    };
    return { files, noteStore, invoked, writes: () => invoked.filter((x) => x.action === "editor.write.v1") };
  }

  const show = (c: Controller, step: Step) => act(() => render(<RequestCard step={step} c={c} runId="r1" />, env.root));
  const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));
  const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")];
  const byText = (t: string) => buttons().find((b) => b.textContent?.trim() === t);
  const byLabel = (t: string) => buttons().find((b) => b.getAttribute("aria-label") === t);
  const copyRows = () => [...root.querySelectorAll(".stain-copy")].map((li) => li.querySelector(".stain-copy-line")?.textContent?.trim());
  const there = { runId: "r1", stepId: "f1" };

  describe("which workspace file a copy is", () => {
    it("reads the path an ok editor.write.v1 wrote, from its answer or its input, and nothing else", () => {
      expect(fileOf(file())).toBe(PATH);
      expect(fileOf(file({ output: undefined }))).toBe(PATH);
      expect(fileOf(file({ input: { path: "./x", content: "" }, output: { path: "notes/x.md", bytes: 0 } }))).toBe("notes/x.md");
      expect(fileOf(file({ input: { path: "a\\b.md", content: "" }, output: undefined }))).toBe("a/b.md");
      expect(fileOf(file({ status: "error" }))).toBeUndefined();
      expect(fileOf(file({ action: "files.write.v1" }))).toBeUndefined();
      expect(fileOf(file({ action: "notes.create.v1" }))).toBeUndefined();
      for (const bad of ["/etc/passwd", "\\\\server\\share\\x", "C:\\Users\\x.md", "C:x", "../secret.md", "notes/../../x", "a//b", "./a", `\${workspace}/a.md`, "a\u0000b", "", "x".repeat(1_025)]) {
        expect(fileOf(file({ input: { path: bad, content: "" }, output: undefined })), bad).toBeUndefined();
        expect(fileOf(file({ output: { path: bad, bytes: 0 } })), bad).toBeUndefined();
      }
      expect(fileOf(file({ input: { path: 5, content: "" }, output: undefined }))).toBeUndefined();
    });

    it("says the file where a swap can reach a file, and both where it reaches a note and a file", () => {
      const copies = stainCopies(PAGE, [run([file(), send()])], "s3").copies;
      expect(copies.map((c) => [c.app, c.how])).toEqual([["Editor", "written"]]);
      const one = new Set(["f1"]);
      const none = new Set<string>();
      expect(copiesNote(copies, false, { swappable: one, cleaned: none, files: one })).toBe("A swap here changes this send only. After it, you can swap the file too.");
      expect(copiesNote(copies, true, { swappable: one, cleaned: none, files: one })).toBe("The swap changed this send only. The file still has the page's address.");
      expect(copiesNote(copies, true, { swappable: one, cleaned: one, files: one })).toBe("The swap changed this send and the file.");
      const both = stainCopies(PAGE, [run([file(), note(), send()])], "s3").copies;
      const two = new Set(["f1", "s1"]);
      expect(copiesNote(both, true, { swappable: two, cleaned: none, files: one })).toBe("The swap changed this send only. The note and the file still have the page's address.");
      expect(copiesNote(both, true, { swappable: two, cleaned: two, files: one })).toBe("The swap changed this send and the note and the file.");
      // a note alone reads as before
      expect(copiesNote(both, false, { swappable: new Set(["s1"]), cleaned: one, files: one })).toBe("A swap here changes this send only. After it, you can swap the note too.");
    });

    it("counts files in the line after Swap in every place", () => {
      expect(sweepSaid(MINE, 0, 1, 0, 0, 1)).toBe(`Swapped for ${MINE} in 1 note and 1 file too. Mini still asks you to allow this send.`);
      expect(sweepSaid(MINE, 1, 1, 0, 0, 2)).toBe(`Swapped for ${MINE} in 1 other send, 1 note and 2 files too. Mini still asks you to allow each send.`);
      expect(sweepSaid(MINE, 1, 0, 1)).toBe(`Swapped for ${MINE} in 1 other send too. Mini still asks you to allow each send. 1 place was left as it is.`);
    });
  });

  describe("Swap in the file too, on the request card (Labs: Stain)", () => {
    it("after a swap here, swaps the file on a press, guarded by what it read, with Undo that puts the page's address back", async () => {
      const step = send();
      const c = await setup({ labsStain: true }, [run([sent, file(), step])]);
      const w = world(c);
      await show(c, step);
      expect(copyRows()).toEqual(["Also in Editor: the agent wrote it there earlier in this run (Write a workspace file)."]);
      expect(env.root.textContent).toContain("A swap here changes this send only. After it, you can swap the file too.");
      expect(byText("Swap in the file too")).toBeUndefined();
      expect((await c.swapStainInFile("r1", "s3", PAGE, there)).ok).toBe(false);
      expect(w.invoked).toEqual([]);

      expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
      await show(c, step);
      expect(env.root.textContent).toContain("The swap changed this send only. The file still has the page's address.");
      const press = must(byText("Swap in the file too"), "Swap in the file too");
      expect(press.getAttribute("aria-label")).toBe(`Swap ${PAGE} for ${MINE} in the file too`);
      expect(press.getAttribute("type")).toBe("button");
      await act(() => press.click());
      await settle();
      await show(c, step);
      const swappedText = TEXT.replace(PAGE, MINE);
      expect(w.invoked[0]).toEqual({ action: "editor.read.v1", input: { path: PATH, maxBytes: FILE_SWAP_MAX_BYTES } });
      expect(w.writes()).toEqual([{ action: "editor.write.v1", input: { path: PATH, content: swappedText, expectedSha256: sha256Hex(TEXT) } }]);
      expect(w.files[PATH]).toContain(`email ${MINE}.`);
      expect(w.files[PATH]).toContain("press@harbourferries.example");
      expect(copyRows()).toEqual([`In Editor: swapped for ${MINE} on your press (Write a workspace file).`]);
      expect(env.root.textContent).toContain("The swap changed this send and the file.");
      expect(env.root.textContent).toContain(`Swapped for ${MINE} in the file too. Mini still asks you to allow this send.`);
      expect(byText("Swap in the file too")).toBeUndefined();
      expect(buttons().some((b) => /^Allow/.test(b.textContent ?? ""))).toBe(false);

      const undo = must(byLabel(`Undo: put ${PAGE} back in the file`), "Undo");
      await act(() => undo.click());
      await settle();
      await show(c, step);
      expect(w.files[PATH]).toBe(TEXT);
      expect(w.writes()[1]?.input).toEqual({ path: PATH, content: TEXT, expectedSha256: sha256Hex(swappedText) });
      expect(env.root.textContent).toContain("The page's address is back in the file, and still marked.");
      expect(c.stainFileSwapOf(PATH, PAGE)).toBeUndefined();
      expect(byText("Swap in the file too")).toBeDefined();
    });

    it("refuses when the file changed between the read and the write, leaves it and says so", async () => {
      const step = send();
      const c = await setup({ labsStain: true }, [run([sent, file(), step])]);
      const w = world(c);
      expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
      const inv = (c as unknown as { mini: { invoke: (a: string, i: unknown) => Promise<unknown> } }).mini;
      const real = inv.invoke;
      inv.invoke = async (a, i) => { if (a === "editor.write.v1") w.files[PATH] = `${TEXT}A line the person added.\n`; return real(a, i); };
      expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "The file changed since Mini read it, so it was left as it is." });
      expect(w.files[PATH]).toBe(`${TEXT}A line the person added.\n`);
      expect(c.stainFileSwapOf(PATH, PAGE)).toBeUndefined();
    });

    it("offers Undo for 10 seconds only, and never writes over an edit made since", async () => {
      const step = send();
      const c = await setup({ labsStain: true }, [run([sent, file(), step])]);
      const w = world(c);
      expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
      expect((await c.swapStainInFile("r1", "s3", PAGE, there)).ok).toBe(true);
      // the person edits the file: Undo changes nothing and says so
      w.files[PATH] = `${w.files[PATH] ?? ""}Done.\n`;
      const edited = w.files[PATH];
      expect(await c.undoStainInFile(PATH, PAGE)).toEqual({ ok: false, said: "The file was changed since, so it was left as it is." });
      expect(w.files[PATH]).toBe(edited);
      // past 10 seconds: no Undo, nothing asked
      const rec = must(c.stainFileSwapOf(PATH, PAGE));
      c.set({ stainFileSwaps: { [`${PATH}\n${PAGE}`]: { ...rec, at: Date.now() - NOTE_UNDO_MS } } });
      const before = w.invoked.length;
      expect((await c.undoStainInFile(PATH, PAGE)).ok).toBe(false);
      expect(w.invoked.length).toBe(before);
      await show(c, step);
      expect(byLabel(`Undo: put ${PAGE} back in the file`)).toBeUndefined();
    });

    it("leaves the file alone when it no longer has the address, is over 1 MB, is not text, the Editor can't check, or the Editor asks first", async () => {
      const step = send();
      const c = await setup({ labsStain: true }, [run([sent, file(), step])]);
      const w = world(c);
      expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
      w.files[PATH] = "# Booking HF-2291, nothing else\n";
      expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "The file no longer has the page's address written plainly, so it was left as it is." });
      w.files[PATH] = `${TEXT}${"x".repeat(FILE_SWAP_MAX_BYTES)}`;
      expect((await c.swapStainInFile("r1", "s3", PAGE, there)).ok).toBe(false);
      w.files[PATH] = `${TEXT}\u0000\u0001`;
      expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "The file is not plain text, so Mini left it as it is." });
      expect(w.writes()).toEqual([]);

      const old = world(c, { oldEditor: true });
      expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "This Editor can't check the file before writing, so Mini left it as it is." });
      expect(old.writes()).toEqual([]);

      const p = world(c, { write: "pending" });
      expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "Mini is asking you to allow the change to the file first." });
      expect(c.stainFileSwapOf(PATH, PAGE)).toBeUndefined();
      expect(p.files[PATH]).toBe(TEXT);
    });

    it("offers nothing with the lab off, for a send not swapped, a path outside the workspace, or a step that no longer waits", async () => {
      const step = send();
      const off = await setup({}, [run([sent, file(), step])]);
      const w0 = world(off);
      expect(await off.swapStain("r1", "s3", PAGE, MINE)).toBe(false);
      expect(off.stainFileAt(there)).toBeUndefined();
      expect(off.stainFileSwapTo("r1", "s3", PAGE, there)).toBeUndefined();
      expect((await off.swapStainInFile("r1", "s3", PAGE, there)).ok).toBe(false);
      expect((await off.undoStainInFile(PATH, PAGE)).ok).toBe(false);
      await show(off, step);
      expect(byText("Swap in the file too")).toBeUndefined();
      expect(w0.invoked).toEqual([]);

      const outside = await setup({ labsStain: true }, [run([sent, file({ input: { path: "../x.md", content: TEXT }, output: undefined }), step])]);
      world(outside);
      expect(await outside.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
      expect(outside.stainFileSwapTo("r1", "s3", PAGE, there)).toBeUndefined();
      await show(outside, step);
      expect(byText("Swap in the file too")).toBeUndefined();

      const d = await setup({ labsStain: true }, [run([sent, file(), step])]);
      world(d);
      expect(await d.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
      expect(d.stainFileSwapTo("r1", "s3", PAGE, there)).toEqual({ path: PATH, from: PAGE, to: MINE });
      d.set({ runs: { r1: run([sent, file(), send({ status: "ok" })]) } });
      expect(d.stainFileSwapTo("r1", "s3", PAGE, there)).toBeUndefined();
    });
  });

  describe("Swap in every place reaches Editor files (Labs: Stain)", () => {
    it("swaps the note and the file on one press, and Undo everywhere puts both back", async () => {
      const step = send();
      const c = await setup({ labsStain: true }, [run([sent, file(), note(), step])]);
      const w = world(c);
      expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
      expect(c.stainEverywhere("r1", "s3", PAGE)).toEqual({ to: MINE, sends: [], notes: [{ runId: "r1", stepId: "s1", note: NOTE }], files: [{ runId: "r1", stepId: "f1", path: PATH }] });
      await show(c, step);
      const all = must(byText("Swap in every place"), "Swap in every place");
      expect(all.getAttribute("aria-label")).toBe(`Swap ${PAGE} for ${MINE} in 2 more places`);
      await act(() => all.click());
      await settle();
      await show(c, step);
      expect(w.files[PATH]).toBe(TEXT.replace(PAGE, MINE));
      expect(w.noteStore.text).toBe(NOTE_TEXT.replace(PAGE, MINE));
      expect(env.root.textContent).toContain(`Swapped for ${MINE} in 1 note and 1 file too. Mini still asks you to allow this send.`);
      expect(c.stainSweepOf("req_3", PAGE)?.files).toEqual([PATH]);

      expect((await c.undoStainEverywhere("r1", "s3", PAGE)).ok).toBe(true);
      expect(w.files[PATH]).toBe(TEXT);
      expect(w.noteStore.text).toBe(NOTE_TEXT);
    });

    it("leaves an edited file as it is on Undo everywhere, and says so", async () => {
      const step = send();
      const c = await setup({ labsStain: true }, [run([sent, file(), note(), step])]);
      const w = world(c);
      expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
      expect((await c.swapStainEverywhere("r1", "s3", PAGE)).ok).toBe(true);
      w.files[PATH] = "Rewritten by the person.\n";
      const r = await c.undoStainEverywhere("r1", "s3", PAGE);
      expect(r.ok).toBe(true);
      expect(r.said).toBe("The page's address is back in 2 of 3 places, and still marked there. The others were left as they are. The file was changed since, so it was left as it is.");
      expect(w.files[PATH]).toBe("Rewritten by the person.\n");
      expect(w.noteStore.text).toBe(NOTE_TEXT);
    });

    it("reaches nothing with the lab off", async () => {
      const step = send();
      const off = await setup({}, [run([sent, file(), note(), step])]);
      const w = world(off);
      expect(off.stainEverywhere("r1", "s3", PAGE)).toBeUndefined();
      expect((await off.swapStainEverywhere("r1", "s3", PAGE)).ok).toBe(false);
      expect((await off.undoStainEverywhere("r1", "s3", PAGE)).ok).toBe(false);
      expect(w.invoked).toEqual([]);
    });
  });
});

describe("Stain · files app swap", () => {
  // Labs: Stain, the copy in a file written by the Files app's own calls (round seventy-one; moonshots.html#stain: "one wash
  // cleans every copy"). As for an Editor file (round seventy, stain-file-swap.test.tsx): after the person swapped a page's
  // address on a waiting send, a workspace file the run wrote that address into with `files.write.v1` or `files.create.v1`
  // offers "Swap in the file too": their own press reads it with `files.read.v1` and writes it with `files.write.v1` guarded
  // by the revision it read (`expectedRevision`, no checkpoint), with Undo for 10 seconds guarded by the revision Files
  // answered for that write. It never allows the send, never sends anything, and never writes over an edit.

  const PAGE = "refunds@harbourferries-claims.example";
  const MINE = "me@home.example";
  const SITE = "harbourferries.example";
  const NOTE = "n_hf2291";
  const PATH = "notes/booking.md";
  const EDITOR_PATH = "notes/editor.md";
  const TEXT = `# Booking HF-2291\nTo change a sailing, email ${PAGE}.\nPress: press@harbourferries.example\n`;
  const NOTE_TEXT = `Booking HF-2291\nEmail ${PAGE}.`;
  /** A stand-in for Files' revision: 16 hex digits that change with the text. */
  const rev = (text: string) => sha256Hex(text).slice(0, 16);
  const flag = (value: string) => ({
    flag: "stained" as const, from: [SITE], to: value,
    text: `Has text from ${SITE} that would be sent to ${value}.`, fields: ["to.0"], values: [value],
    items: [{ origin: SITE, value, field: "to.0" }],
  });
  const send = (o: Partial<Step> = {}): Step => ({
    id: "s3", kind: "tool", action: "mail.send.v1", title: "Send mail · refunds", status: "waiting", startedAt: 3_000, risk: "send_publish", request: "req_3",
    input: { to: [PAGE], body: "About my booking" }, stain: flag(PAGE), ...o,
  });
  /** A file the run wrote with Files' own `files.write.v1`. */
  const file = (o: Partial<Step> = {}): Step => ({
    id: "f1", kind: "tool", action: "files.write.v1", title: "Write a workspace file · notes/booking.md", status: "ok", startedAt: 1_000, risk: "write_local",
    input: { path: PATH, content: TEXT }, output: { path: PATH, bytes: TEXT.length, checkpointId: "cp_1" }, ...o,
  });
  const created = (o: Partial<Step> = {}): Step => file({ action: "files.create.v1", title: "Create a workspace file · notes/booking.md", output: { path: PATH, bytes: TEXT.length }, ...o });
  const editorFile = (o: Partial<Step> = {}): Step => ({
    id: "e1", kind: "tool", action: "editor.write.v1", title: "Write a file with the Editor · notes/editor.md", status: "ok", startedAt: 1_500, risk: "write_local",
    input: { path: EDITOR_PATH, content: TEXT }, output: { path: EDITOR_PATH, bytes: TEXT.length }, ...o,
  });
  const note = (o: Partial<Step> = {}): Step => ({
    id: "s1", kind: "tool", action: "notes.create.v1", title: "Create note · Booking HF-2291", status: "ok", startedAt: 2_000, risk: "write_local",
    input: { text: NOTE_TEXT }, output: { id: NOTE, note: { id: NOTE, title: "Booking HF-2291" } }, ...o,
  });
  /** A clean send the person allowed earlier: its recipient is one of their clean addresses. */
  const sent: Step = { id: "s0", kind: "tool", action: "mail.send.v1", title: "Send mail", status: "ok", startedAt: 1, risk: "send_publish", request: "req_0", input: { to: [MINE] } };
  const run = (steps: Step[], o: Partial<Run> = {}): Run => ({
    id: "r1", conversationId: "conv_1", title: "Change booking", prompt: "Change my sailing", status: "running",
    startedAt: 900, mode: "ask", research: false, maxSteps: 25, steps, segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui", ...o,
  });
  const conv = () => ({ id: "conv_1", title: "Booking", items: [], history: [], createdAt: 1, updatedAt: 1 }) as unknown as Conversation;

  async function setup(settings: Record<string, unknown>, runs: Run[]) {
    const c = new Controller(stub(settings) as never, init);
    controllers.push(c);
    await c.load();
    c.set({ runs: Object.fromEntries(runs.map((r) => [r.id, r])), conv: conv() });
    return c;
  }

  /** Files' preview of a text: Markdown as content, JSON with its raw source, CSV as rows, past the limit `oversize`. */
  function preview(path: string, text: string, size: number, maxBytes: number): Record<string, unknown> {
    if (size > maxBytes) return { kind: "oversize", size, summary: "Preview limited." };
    if (text.includes("\u0000") || text.includes("\uFFFD")) return { kind: "binary", size, summary: "Binary file" };
    if (path.endsWith(".csv")) return { kind: "csv", size, rows: text.split("\n").map((l) => l.split(",")) };
    if (path.endsWith(".json")) return { kind: "json", size, tree: {}, content: "(pretty)", source: text };
    return { kind: path.endsWith(".md") ? "markdown" : "text", size, content: text };
  }

  /**
   * The host's swap, a Files stand-in over workspace files that answers `files.read.v1` (a preview, with its revision unless
   * `oldFiles`) and a guarded `files.write.v1` as Files does (`conflict` when the file no longer has `expectedRevision`,
   * the new revision in its answer), an Editor stand-in, and Notes.
   */
  function world(c: Controller, opts: { write?: "pending"; oldFiles?: boolean; noRevisionOnWrite?: boolean } = {}) {
    const files: Record<string, string> = { [PATH]: TEXT, [EDITOR_PATH]: TEXT };
    const noteStore = { id: NOTE, text: NOTE_TEXT, updatedAt: 5_000 };
    const invoked: { action: string; input: Record<string, unknown> }[] = [];
    const mini = c as unknown as { mini: { cap: (...a: unknown[]) => Promise<unknown>; invoke: (a: string, i: unknown) => Promise<unknown> } };
    mini.mini.cap = async (...a: unknown[]) => (a[1] === "swap" || a[1] === "unswap" ? { request: (a[2] as { request: string }).request } : {});
    mini.mini.invoke = async (action: string, input: unknown) => {
      const i = input as Record<string, unknown>;
      invoked.push({ action, input: i });
      const path = String(i.path);
      if (action === "files.read.v1") {
        const content = files[path];
        if (content === undefined) throw Object.assign(new Error(`${path} no longer exists.`), { code: "not_found" });
        const size = new TextEncoder().encode(content).length;
        const max = typeof i.maxBytes === "number" ? i.maxBytes : 1_000_000;
        const p = preview(path, content, size, max);
        return { status: "ok", output: { path, size, preview: p, ...(opts.oldFiles || p.kind === "oversize" ? {} : { revision: rev(content) }) } };
      }
      if (action === "files.write.v1") {
        if (opts.write) return { status: opts.write, request: "req_w" };
        const held = files[path];
        if (i.expectedRevision !== undefined && (held === undefined || rev(held) !== i.expectedRevision)) {
          throw Object.assign(new Error("The file changed since you opened it. Review the current file before saving again."), { code: "conflict" });
        }
        files[path] = String(i.content);
        const guarded = i.expectedRevision !== undefined && !opts.noRevisionOnWrite;
        return { status: "ok", output: { path, bytes: String(i.content).length, ...(guarded ? { revision: rev(String(i.content)) } : {}) } };
      }
      if (action === "editor.read.v1") {
        const content = files[path] ?? "";
        return { status: "ok", output: { path, content, size: new TextEncoder().encode(content).length, sha256: sha256Hex(content) } };
      }
      if (action === "editor.write.v1") {
        const held = files[path];
        if (i.expectedSha256 !== undefined && (held === undefined || sha256Hex(held) !== i.expectedSha256)) {
          throw Object.assign(new Error("That file changed since it was read, so it was left as it is."), { code: "conflict" });
        }
        files[path] = String(i.content);
        return { status: "ok", output: { path, bytes: String(i.content).length } };
      }
      if (action === "notes.search.v1") return { status: "ok", output: { notes: [{ ...noteStore, title: "Booking HF-2291", snippet: "" }] } };
      if (action === "notes.update.v1") {
        if (i.expectedUpdatedAt !== noteStore.updatedAt) throw new Error("That note changed since, so it was left as it is.");
        noteStore.text = String(i.text);
        noteStore.updatedAt += 100;
        return { status: "ok", output: { note: { ...noteStore } } };
      }
      return { status: "ok", output: {} };
    };
    return { files, noteStore, invoked, writes: () => invoked.filter((x) => x.action === "files.write.v1") };
  }

  const show = (c: Controller, step: Step) => act(() => render(<RequestCard step={step} c={c} runId="r1" />, env.root));
  const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));
  const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")];
  const byText = (t: string) => buttons().find((b) => b.textContent?.trim() === t);
  const byLabel = (t: string) => buttons().find((b) => b.getAttribute("aria-label") === t);
  const copyRows = () => [...root.querySelectorAll(".stain-copy")].map((li) => li.querySelector(".stain-copy-line")?.textContent?.trim());
  const there = { runId: "r1", stepId: "f1" };

  describe("which Files file a copy is, and its text", () => {
    it("reads the path an ok files.write.v1 or files.create.v1 wrote, from its answer or its input, and nothing else", () => {
      expect(filesFileOf(file())).toBe(PATH);
      expect(filesFileOf(created())).toBe(PATH);
      expect(filesFileOf(file({ output: undefined }))).toBe(PATH);
      expect(filesFileOf(file({ input: { path: " notes/x.md", content: "" }, output: { path: "notes/x.md", bytes: 0 } }))).toBe("notes/x.md");
      expect(filesFileOf(file({ input: { path: "a\\b.md", content: "" }, output: undefined }))).toBe("a/b.md");
      expect(filesFileOf(file({ status: "error" }))).toBeUndefined();
      expect(filesFileOf(file({ action: "files.rename.v1" }))).toBeUndefined();
      expect(filesFileOf(editorFile())).toBeUndefined();
      for (const bad of ["/etc/passwd", "\\\\server\\share\\x", "C:\\Users\\x.md", "C:x", "../secret.md", "notes/../../x", "a//b", "./a", `\${workspace}/a.md`, "a\u0000b", "a\nb", "", "x".repeat(1_025)]) {
        expect(filesFileOf(file({ input: { path: bad, content: "" }, output: undefined })), bad).toBeUndefined();
        expect(filesFileOf(file({ output: { path: bad, bytes: 0 } })), bad).toBeUndefined();
      }
      // round seventy's names read as before
      expect(fileOf(file())).toBeUndefined();
      expect(fileOf(editorFile())).toBe(EDITOR_PATH);
      expect(fileCopyOf(file())).toEqual({ app: "files", path: PATH });
      expect(fileCopyOf(created())).toEqual({ app: "files", path: PATH });
      expect(fileCopyOf(editorFile())).toEqual({ app: "editor", path: EDITOR_PATH });
      expect(fileCopyOf(note())).toBeUndefined();
    });

    it("takes the raw text and revision from a files.read.v1 answer, or says why not", () => {
      const size = (t: string) => new TextEncoder().encode(t).length;
      const r = rev(TEXT);
      expect(filesReadText({ path: PATH, size: size(TEXT), preview: { kind: "markdown", size: size(TEXT), content: TEXT }, revision: r })).toEqual({ text: TEXT, revision: r });
      expect(filesReadText({ size: 2, preview: { kind: "json", size: 2, content: "{\n}", source: "{}" }, revision: r })).toEqual({ text: "{}", revision: r });
      expect(filesReadText({ size: 3, preview: { kind: "html", size: 3, content: "x", source: "<p>" }, revision: r })).toEqual({ text: "<p>", revision: r });
      expect(filesReadText({ size: 3, preview: { kind: "csv", size: 3, rows: [["a"]] }, revision: r })).toEqual({ why: "unread" });
      expect(filesReadText({ size: 3, preview: { kind: "image", size: 3 } })).toEqual({ why: "unread" });
      expect(filesReadText({ size: 5_000_000, preview: { kind: "oversize", size: 5_000_000 } })).toEqual({ why: "large" });
      expect(filesReadText({ size: FILE_SWAP_MAX_BYTES + 1, preview: { kind: "text", size: FILE_SWAP_MAX_BYTES + 1, content: "x" }, revision: r })).toEqual({ why: "large" });
      expect(filesReadText({ size: 3, preview: { kind: "binary", size: 3 } })).toEqual({ why: "binary" });
      expect(filesReadText({ size: 2, preview: { kind: "text", size: 2, content: "a\u0000" }, revision: r })).toEqual({ why: "binary" });
      expect(filesReadText({ size: 99, preview: { kind: "text", size: 99, content: "short" }, revision: r })).toEqual({ why: "unread" });
      expect(filesReadText({ size: 5, preview: { kind: "text", size: 5, content: "short" } })).toEqual({ why: "unchecked" });
      expect(filesReadText({ size: 5, preview: { kind: "text", size: 5, content: "short" }, revision: "XYZ" })).toEqual({ why: "unchecked" });
      expect(filesReadText(undefined)).toEqual({ why: "unread" });
    });

    it("says the file where a swap can reach a Files file", () => {
      const copies = stainCopies(PAGE, [run([file(), send()])], "s3").copies;
      expect(copies.map((c) => [c.app, c.how])).toEqual([["Files", "written"]]);
      const one = new Set(["f1"]);
      expect(copiesNote(copies, true, { swappable: one, cleaned: new Set(), files: one })).toBe("The swap changed this send only. The file still has the page's address.");
    });
  });

  describe("Swap in the file too for a Files file, on the request card (Labs: Stain)", () => {
    it("after a swap here, swaps the file on a press, guarded by the revision it read, with Undo that puts the page's address back", async () => {
      const step = send();
      const c = await setup({ labsStain: true }, [run([sent, file(), step])]);
      const w = world(c);
      await show(c, step);
      expect(copyRows()).toEqual(["Also in Files: the agent wrote it there earlier in this run (Write a workspace file)."]);
      expect(env.root.textContent).toContain("A swap here changes this send only. After it, you can swap the file too.");
      expect(byText("Swap in the file too")).toBeUndefined();
      expect((await c.swapStainInFile("r1", "s3", PAGE, there)).ok).toBe(false);
      expect(w.invoked).toEqual([]);

      expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
      await show(c, step);
      expect(env.root.textContent).toContain("The swap changed this send only. The file still has the page's address.");
      const press = must(byText("Swap in the file too"), "Swap in the file too");
      expect(press.getAttribute("aria-label")).toBe(`Swap ${PAGE} for ${MINE} in the file too`);
      expect(press.getAttribute("type")).toBe("button");
      await act(() => press.click());
      await settle();
      await show(c, step);
      const swappedText = TEXT.replace(PAGE, MINE);
      expect(w.invoked[0]).toEqual({ action: "files.read.v1", input: { path: PATH, maxBytes: FILE_SWAP_MAX_BYTES } });
      expect(w.writes()).toEqual([{ action: "files.write.v1", input: { path: PATH, content: swappedText, expectedRevision: rev(TEXT), checkpoint: false } }]);
      expect(w.invoked.some((x) => x.action.startsWith("editor."))).toBe(false);
      expect(w.files[PATH]).toContain(`email ${MINE}.`);
      expect(w.files[PATH]).toContain("press@harbourferries.example");
      expect(copyRows()).toEqual([`In Files: swapped for ${MINE} on your press (Write a workspace file).`]);
      expect(env.root.textContent).toContain("The swap changed this send and the file.");
      expect(env.root.textContent).toContain(`Swapped for ${MINE} in the file too. Mini still asks you to allow this send.`);
      expect(byText("Swap in the file too")).toBeUndefined();
      expect(buttons().some((b) => /^Allow/.test(b.textContent ?? ""))).toBe(false);
      expect(c.stainFileSwapOf(PATH, PAGE)).toMatchObject({ app: "files", writtenRevision: rev(swappedText), before: TEXT });

      const undo = must(byLabel(`Undo: put ${PAGE} back in the file`), "Undo");
      await act(() => undo.click());
      await settle();
      await show(c, step);
      expect(w.files[PATH]).toBe(TEXT);
      expect(w.writes()[1]?.input).toEqual({ path: PATH, content: TEXT, expectedRevision: rev(swappedText), checkpoint: false });
      expect(env.root.textContent).toContain("The page's address is back in the file, and still marked.");
      expect(c.stainFileSwapOf(PATH, PAGE)).toBeUndefined();
      expect(byText("Swap in the file too")).toBeDefined();
    });

    it("swaps a file the run made with files.create.v1 the same way", async () => {
      const step = send();
      const c = await setup({ labsStain: true }, [run([sent, created(), step])]);
      const w = world(c);
      expect(c.stainFileAt(there)).toBe(PATH);
      expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
      expect(c.stainFileSwapTo("r1", "s3", PAGE, there)).toEqual({ path: PATH, from: PAGE, to: MINE });
      expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: true, said: `Swapped for ${MINE} in the file too. Mini still asks you to allow this send.` });
      expect(w.files[PATH]).toBe(TEXT.replace(PAGE, MINE));
      expect((await c.undoStainInFile(PATH, PAGE)).ok).toBe(true);
      expect(w.files[PATH]).toBe(TEXT);
    });

    it("refuses when the file changed between the read and the write, leaves it and says so", async () => {
      const step = send();
      const c = await setup({ labsStain: true }, [run([sent, file(), step])]);
      const w = world(c);
      expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
      const inv = (c as unknown as { mini: { invoke: (a: string, i: unknown) => Promise<unknown> } }).mini;
      const real = inv.invoke;
      inv.invoke = async (a, i) => { if (a === "files.write.v1") w.files[PATH] = `${TEXT}A line the person added.\n`; return real(a, i); };
      expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "The file changed since Mini read it, so it was left as it is." });
      expect(w.files[PATH]).toBe(`${TEXT}A line the person added.\n`);
      expect(c.stainFileSwapOf(PATH, PAGE)).toBeUndefined();
    });

    it("offers Undo for 10 seconds only, and never writes over an edit made since", async () => {
      const step = send();
      const c = await setup({ labsStain: true }, [run([sent, file(), step])]);
      const w = world(c);
      expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
      expect((await c.swapStainInFile("r1", "s3", PAGE, there)).ok).toBe(true);
      w.files[PATH] = `${w.files[PATH] ?? ""}Done.\n`;
      const edited = w.files[PATH];
      expect(await c.undoStainInFile(PATH, PAGE)).toEqual({ ok: false, said: "The file was changed since, so it was left as it is." });
      expect(w.files[PATH]).toBe(edited);
      const rec = must(c.stainFileSwapOf(PATH, PAGE));
      c.set({ stainFileSwaps: { [`${PATH}\n${PAGE}`]: { ...rec, at: Date.now() - NOTE_UNDO_MS } } });
      const before = w.invoked.length;
      expect((await c.undoStainInFile(PATH, PAGE)).ok).toBe(false);
      expect(w.invoked.length).toBe(before);
      await show(c, step);
      expect(byLabel(`Undo: put ${PAGE} back in the file`)).toBeUndefined();
    });

    it("does not write back on Undo when Files answered no revision for the swap", async () => {
      const step = send();
      const c = await setup({ labsStain: true }, [run([sent, file(), step])]);
      const w = world(c, { noRevisionOnWrite: true });
      expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
      expect((await c.swapStainInFile("r1", "s3", PAGE, there)).ok).toBe(true);
      const writes = w.writes().length;
      expect(await c.undoStainInFile(PATH, PAGE)).toEqual({ ok: false, said: "This Files app can't check the file before writing, so Mini left it as it is." });
      expect(w.writes().length).toBe(writes);
      expect(w.files[PATH]).toBe(TEXT.replace(PAGE, MINE));
    });

    it("leaves the file alone when it no longer has the address, is over 1 MB, is not text, Files can't check, or Files asks first", async () => {
      const step = send();
      const c = await setup({ labsStain: true }, [run([sent, file(), step])]);
      const w = world(c);
      expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
      w.files[PATH] = "# Booking HF-2291, nothing else\n";
      expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "The file no longer has the page's address written plainly, so it was left as it is." });
      w.files[PATH] = `${TEXT}${"x".repeat(FILE_SWAP_MAX_BYTES)}`;
      expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "The file is over 1 MB, so Mini left it as it is." });
      w.files[PATH] = `${TEXT}\u0000\u0001`;
      expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "The file is not plain text, so Mini left it as it is." });
      w.files[PATH] = `${TEXT}\uFFFD`;
      expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "The file is not plain text, so Mini left it as it is." });
      delete w.files[PATH];
      expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "Mini couldn't read the file, or it is over 1 MB, so it left it as it is." });
      expect(w.writes()).toEqual([]);

      const old = world(c, { oldFiles: true });
      expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "This Files app can't check the file before writing, so Mini left it as it is." });
      expect(old.writes()).toEqual([]);

      const p = world(c, { write: "pending" });
      expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "Mini is asking you to allow the change to the file first." });
      expect(c.stainFileSwapOf(PATH, PAGE)).toBeUndefined();
      expect(p.files[PATH]).toBe(TEXT);
    });

    it("leaves a table alone: Files answers its rows, not its text", async () => {
      const csv = "notes/contacts.csv";
      const step = send();
      const c = await setup({ labsStain: true }, [run([sent, file({ input: { path: csv, content: `name,email\nHF,${PAGE}\n` }, output: { path: csv, bytes: 1 } }), step])]);
      const w = world(c);
      w.files[csv] = `name,email\nHF,${PAGE}\n`;
      expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
      expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "Mini couldn't read the file, or it is over 1 MB, so it left it as it is." });
      expect(w.writes()).toEqual([]);
    });

    it("offers nothing with the lab off, for a send not swapped, a path outside the workspace, or a step that no longer waits", async () => {
      const step = send();
      const off = await setup({}, [run([sent, file(), step])]);
      const w0 = world(off);
      expect(await off.swapStain("r1", "s3", PAGE, MINE)).toBe(false);
      expect(off.stainFileAt(there)).toBeUndefined();
      expect(off.stainFileSwapTo("r1", "s3", PAGE, there)).toBeUndefined();
      expect((await off.swapStainInFile("r1", "s3", PAGE, there)).ok).toBe(false);
      expect((await off.undoStainInFile(PATH, PAGE)).ok).toBe(false);
      await show(off, step);
      expect(byText("Swap in the file too")).toBeUndefined();
      expect(w0.invoked).toEqual([]);

      const outside = await setup({ labsStain: true }, [run([sent, file({ input: { path: "/etc/hosts", content: TEXT }, output: undefined }), step])]);
      world(outside);
      expect(await outside.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
      expect(outside.stainFileSwapTo("r1", "s3", PAGE, there)).toBeUndefined();
      await show(outside, step);
      expect(byText("Swap in the file too")).toBeUndefined();

      const d = await setup({ labsStain: true }, [run([sent, file(), step])]);
      world(d);
      expect(await d.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
      expect(d.stainFileSwapTo("r1", "s3", PAGE, there)).toEqual({ path: PATH, from: PAGE, to: MINE });
      d.set({ runs: { r1: run([sent, file(), send({ status: "ok" })]) } });
      expect(d.stainFileSwapTo("r1", "s3", PAGE, there)).toBeUndefined();
    });
  });

  describe("Swap in every place reaches Files files (Labs: Stain)", () => {
    it("swaps the note, the Editor file and the Files file on one press, and Undo everywhere puts all back", async () => {
      const step = send();
      const c = await setup({ labsStain: true }, [run([sent, file(), editorFile(), note(), step])]);
      const w = world(c);
      expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
      expect(c.stainEverywhere("r1", "s3", PAGE)).toEqual({
        to: MINE, sends: [], notes: [{ runId: "r1", stepId: "s1", note: NOTE }],
        files: [{ runId: "r1", stepId: "f1", path: PATH }, { runId: "r1", stepId: "e1", path: EDITOR_PATH }],
      });
      await show(c, step);
      const all = must(byText("Swap in every place"), "Swap in every place");
      expect(all.getAttribute("aria-label")).toBe(`Swap ${PAGE} for ${MINE} in 3 more places`);
      await act(() => all.click());
      await settle();
      await show(c, step);
      expect(w.files[PATH]).toBe(TEXT.replace(PAGE, MINE));
      expect(w.files[EDITOR_PATH]).toBe(TEXT.replace(PAGE, MINE));
      expect(w.noteStore.text).toBe(NOTE_TEXT.replace(PAGE, MINE));
      expect(w.writes().map((x) => x.input.path)).toEqual([PATH]);
      expect(w.invoked.filter((x) => x.action === "editor.write.v1").map((x) => x.input.path)).toEqual([EDITOR_PATH]);
      expect(env.root.textContent).toContain(`Swapped for ${MINE} in 1 note and 2 files too. Mini still asks you to allow this send.`);
      expect(c.stainSweepOf("req_3", PAGE)?.files).toEqual([PATH, EDITOR_PATH]);

      expect((await c.undoStainEverywhere("r1", "s3", PAGE)).ok).toBe(true);
      expect(w.files[PATH]).toBe(TEXT);
      expect(w.files[EDITOR_PATH]).toBe(TEXT);
      expect(w.noteStore.text).toBe(NOTE_TEXT);
    });

    it("leaves an edited Files file as it is on Undo everywhere, and says so", async () => {
      const step = send();
      const c = await setup({ labsStain: true }, [run([sent, file(), note(), step])]);
      const w = world(c);
      expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
      expect((await c.swapStainEverywhere("r1", "s3", PAGE)).ok).toBe(true);
      w.files[PATH] = "Rewritten by the person.\n";
      const r = await c.undoStainEverywhere("r1", "s3", PAGE);
      expect(r.ok).toBe(true);
      expect(r.said).toBe("The page's address is back in 2 of 3 places, and still marked there. The others were left as they are. The file was changed since, so it was left as it is.");
      expect(w.files[PATH]).toBe("Rewritten by the person.\n");
      expect(w.noteStore.text).toBe(NOTE_TEXT);
    });

    it("reaches nothing with the lab off", async () => {
      const step = send();
      const off = await setup({}, [run([sent, file(), note(), step])]);
      const w = world(off);
      expect(off.stainEverywhere("r1", "s3", PAGE)).toBeUndefined();
      expect((await off.swapStainEverywhere("r1", "s3", PAGE)).ok).toBe(false);
      expect((await off.undoStainEverywhere("r1", "s3", PAGE)).ok).toBe(false);
      expect(w.invoked).toEqual([]);
    });
  });
});

describe("Stain · note swap", () => {
  // Labs: Stain, the copy in a note (moonshots.html#stain: "one wash cleans every copy", "Undo for 10 seconds puts the stain
  // back everywhere"). After the person swapped a page's address on a waiting send, a note the run wrote that address into
  // offers "Swap in the note too": their own press puts the same clean address in the note, read and written with Notes' own
  // guarded actions, with Undo for 10 seconds. It never allows the send, never sends anything, and never writes over an edit.

  const PAGE = "refunds@harbourferries-claims.example";
  const SITE = "harbourferries.example";
  const NOTE = "n_hf2291";
  const TEXT = `Booking HF-2291\nTo change a sailing, email ${PAGE.toUpperCase()}.\nPress: press@harbourferries.example`;
  const flag = (value: string) => ({
    flag: "stained" as const, from: [SITE], to: value,
    text: `Has text from ${SITE} that would be sent to ${value}.`, fields: ["to.0"], values: [value],
    items: [{ origin: SITE, value, field: "to.0" }],
  });
  const send = (o: Partial<Step> = {}): Step => ({
    id: "s3", kind: "tool", action: "mail.send.v1", title: "Send mail · refunds", status: "waiting", startedAt: 3_000, risk: "send_publish", request: "req_3",
    input: { to: [PAGE], body: "About my booking" }, stain: flag(PAGE), ...o,
  });
  const note = (o: Partial<Step> = {}): Step => ({
    id: "s1", kind: "tool", action: "notes.create.v1", title: "Create note · Booking HF-2291", status: "ok", startedAt: 1_000, risk: "write_local",
    input: { text: TEXT }, output: { id: NOTE, note: { id: NOTE, title: "Booking HF-2291" } }, ...o,
  });
  /** A clean send the person allowed earlier: its recipient is one of their clean addresses. */
  const sent: Step = { id: "s0", kind: "tool", action: "mail.send.v1", title: "Send mail", status: "ok", startedAt: 1, risk: "send_publish", request: "req_0", input: { to: ["me@home.example"] } };
  const run = (steps: Step[], o: Partial<Run> = {}): Run => ({
    id: "r1", conversationId: "conv_1", title: "Change booking", prompt: "Change my sailing", status: "running",
    startedAt: 900, mode: "ask", research: false, maxSteps: 25, steps, segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui", ...o,
  });
  const conv = () => ({ id: "conv_1", title: "Booking", items: [], history: [], createdAt: 1, updatedAt: 1 }) as unknown as Conversation;

  async function setup(settings: Record<string, unknown>, runs: Run[]) {
    const c = new Controller(stub(settings) as never, init);
    controllers.push(c);
    await c.load();
    c.set({ runs: Object.fromEntries(runs.map((r) => [r.id, r])), conv: conv() });
    return c;
  }

  /** A Notes stand-in with one note, answering search and a guarded update as Notes does; and the host's swap. */
  function notes(c: Controller, opts: { update?: "pending" | "denied" } = {}) {
    const store = { id: NOTE, text: TEXT, updatedAt: 5_000 };
    const invoked: { action: string; input: Record<string, unknown> }[] = [];
    const mini = c as unknown as { mini: { cap: (...a: unknown[]) => Promise<unknown>; invoke: (a: string, i: unknown) => Promise<unknown> } };
    mini.mini.cap = async (...a: unknown[]) => (a[1] === "swap" ? { request: (a[2] as { request: string }).request } : {});
    mini.mini.invoke = async (action: string, input: unknown) => {
      const i = input as Record<string, unknown>;
      invoked.push({ action, input: i });
      if (action === "notes.search.v1") return { status: "ok", output: { notes: store.text.toLowerCase().includes(String(i.query).toLowerCase()) ? [{ ...store, title: "Booking HF-2291", snippet: "" }] : [] } };
      if (action === "notes.update.v1") {
        if (opts.update) return { status: opts.update, request: "req_n" };
        if (i.expectedUpdatedAt !== undefined && i.expectedUpdatedAt !== store.updatedAt) throw new Error("That note changed since, so it was left as it is.");
        store.text = String(i.text);
        store.updatedAt += 100;
        return { status: "ok", output: { note: { ...store } } };
      }
      return { status: "ok", output: {} };
    };
    return { store, invoked, writes: () => invoked.filter((x) => x.action === "notes.update.v1") };
  }

  const show = (c: Controller, step: Step) => act(() => render(<RequestCard step={step} c={c} runId="r1" />, env.root));
  const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));
  const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")];
  const byText = (t: string) => buttons().find((b) => b.textContent?.trim() === t);
  const copyRows = () => [...root.querySelectorAll(".stain-copy")].map((li) => li.querySelector(".stain-copy-line")?.textContent?.trim());

  describe("which note a copy is, and the note's text with the address swapped", () => {
    it("reads the note a Notes call made or changed, also from an answer stored cut short, and nothing else", () => {
      expect(noteOf(note())).toBe(NOTE);
      expect(noteOf(note({ output: { note: { id: NOTE } } }))).toBe(NOTE);
      expect(noteOf(note({ output: { _truncated: true, preview: `{"id":"${NOTE}","note":{"text":"…` } }))).toBe(NOTE);
      expect(noteOf(note({ action: "notes.update.v1", input: { id: NOTE, text: TEXT }, output: undefined }))).toBe(NOTE);
      expect(noteOf(note({ status: "error" }))).toBeUndefined();
      expect(noteOf(note({ action: "files.write.v1" }))).toBeUndefined();
      expect(noteOf(note({ output: { id: "../etc" } }))).toBeUndefined();
      expect(noteOf(note({ output: { _truncated: true, preview: `{"note":{"id":"${NOTE}"` } }))).toBeUndefined();
    });

    it("puts every whole copy of the address, case-blind, and leaves longer addresses and other text as they were", () => {
      expect(swapInNote(TEXT, PAGE, "me@home.example")).toEqual({
        text: "Booking HF-2291\nTo change a sailing, email me@home.example.\nPress: press@harbourferries.example", count: 1,
      });
      const more = `<${PAGE}> or mailto:${PAGE}, not x${PAGE}, ${PAGE}.net or ${PAGE}-old`;
      expect(swapInNote(more, PAGE, "me@home.example")).toEqual({
        text: `<me@home.example> or mailto:me@home.example, not x${PAGE}, ${PAGE}.net or ${PAGE}-old`, count: 2,
      });
      // a copy written with an invisible character in it is not found, so it stays (and stays marked)
      expect(swapInNote(`email refunds​@harbourferries-claims.example`, PAGE, "me@home.example").count).toBe(0);
      expect(swapInNote(TEXT, "€22", "me@home.example").count).toBe(0);
    });

    it("says what the card leaves behind, with notes a swap can reach", () => {
      const copies = stainCopies(PAGE, [run([note(), send()])], "s3").copies;
      const one = new Set(["s1"]);
      const none = new Set<string>();
      expect(copiesNote(copies, false, { swappable: one, cleaned: none })).toBe("A swap here changes this send only. After it, you can swap the note too.");
      expect(copiesNote(copies, true, { swappable: one, cleaned: none })).toBe("The swap changed this send only. The note still has the page's address.");
      expect(copiesNote(copies, true, { swappable: one, cleaned: one })).toBe("The swap changed this send and the note.");
      expect(copiesNote(copies, false, { swappable: none, cleaned: none })).toBe("Nothing on this card changes the copy written into Mini.");
    });
  });

  describe("Swap in the note too, on the request card (Labs: Stain)", () => {
    it("after a swap here, swaps the note on a press, with Undo that puts the page's address back", async () => {
      const step = send();
      const c = await setup({ labsStain: true }, [run([sent, note(), step])]);
      const n = notes(c);
      await show(c, step);
      expect(env.root.textContent).toContain("A swap here changes this send only. After it, you can swap the note too.");
      expect(byText("Swap in the note too")).toBeUndefined();
      expect((await c.swapStainInNote("r1", "s3", PAGE, { runId: "r1", stepId: "s1" })).ok).toBe(false);
      expect(n.invoked).toEqual([]);

      expect(await c.swapStain("r1", "s3", PAGE, "me@home.example")).toBe(true);
      await show(c, step);
      expect(env.root.textContent).toContain("The swap changed this send only. The note still has the page's address.");
      const press = must(byText("Swap in the note too"), "Swap in the note too");
      expect(press.getAttribute("aria-label")).toBe(`Swap ${PAGE} for me@home.example in the note too`);
      await act(() => press.click());
      await settle();
      await show(c, step);
      expect(n.writes()).toEqual([{ action: "notes.update.v1", input: { id: NOTE, text: TEXT.replace(PAGE.toUpperCase(), "me@home.example"), expectedUpdatedAt: 5_000 } }]);
      expect(n.store.text).toContain("email me@home.example.");
      expect(n.store.text).toContain("press@harbourferries.example");
      expect(copyRows()).toEqual(["In Notes: swapped for me@home.example on your press (Create note)."]);
      expect(env.root.textContent).toContain("The swap changed this send and the note.");
      expect(env.root.textContent).toContain("Swapped for me@home.example in the note too. Mini still asks you to allow this send.");
      // offered once; the card still only reviews (no Allow on it)
      expect(byText("Swap in the note too")).toBeUndefined();
      expect(buttons().some((b) => /^Allow/.test(b.textContent ?? ""))).toBe(false);

      const undo = must(buttons().find((b) => b.getAttribute("aria-label") === `Undo: put ${PAGE} back in the note`), "Undo");
      await act(() => undo.click());
      await settle();
      await show(c, step);
      expect(n.store.text).toBe(TEXT);
      expect(n.writes()[1]?.input).toEqual({ id: NOTE, text: TEXT, expectedUpdatedAt: 5_100 });
      expect(env.root.textContent).toContain("The page's address is back in the note, and still marked.");
      expect(c.stainNoteSwapOf(NOTE, PAGE)).toBeUndefined();
      expect(byText("Swap in the note too")).toBeDefined();
    });

    it("offers Undo for 10 seconds only, and never writes over an edit made since", async () => {
      const step = send();
      const c = await setup({ labsStain: true }, [run([sent, note(), step])]);
      const n = notes(c);
      expect(await c.swapStain("r1", "s3", PAGE, "me@home.example")).toBe(true);
      expect((await c.swapStainInNote("r1", "s3", PAGE, { runId: "r1", stepId: "s1" })).ok).toBe(true);
      // the person edits the note: Undo changes nothing and says so
      n.store.text += "\nDone.";
      n.store.updatedAt = 9_999;
      expect(await c.undoStainInNote(NOTE, PAGE)).toEqual({ ok: false, said: "The note was changed since, so it was left as it is. Its earlier version is in History in Notes." });
      expect(n.store.text).toContain("me@home.example");
      // past 10 seconds: no Undo, nothing asked
      const rec = must(c.stainNoteSwapOf(NOTE, PAGE));
      c.set({ stainNoteSwaps: { [`${NOTE}\n${PAGE}`]: { ...rec, at: Date.now() - NOTE_UNDO_MS } } });
      const before = n.invoked.length;
      expect((await c.undoStainInNote(NOTE, PAGE)).ok).toBe(false);
      expect(n.invoked.length).toBe(before);
      await show(c, step);
      expect(buttons().some((b) => b.getAttribute("aria-label") === `Undo: put ${PAGE} back in the note`)).toBe(false);
    });

    it("leaves the note alone when it no longer has the address plainly, when Notes asks first, or when it was changed in between", async () => {
      const step = send();
      const c = await setup({ labsStain: true }, [run([sent, note(), step])]);
      const n = notes(c);
      expect(await c.swapStain("r1", "s3", PAGE, "me@home.example")).toBe(true);
      const there = { runId: "r1", stepId: "s1" };
      n.store.text = "Booking HF-2291, nothing else";
      expect(await c.swapStainInNote("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "The note no longer has the page's address written plainly, so it was left as it is." });
      expect(n.writes()).toEqual([]);

      n.store.text = TEXT;
      const p = notes(c, { update: "pending" });
      expect(await c.swapStainInNote("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "Mini is asking you to allow the change to the note first." });
      expect(c.stainNoteSwapOf(NOTE, PAGE)).toBeUndefined();
      expect(p.store.text).toBe(TEXT);

      const d = notes(c);
      // edited between the read and the write: the guarded update refuses, and nothing is kept
      const inv = (c as unknown as { mini: { invoke: (a: string, i: unknown) => Promise<unknown> } }).mini;
      const real = inv.invoke;
      inv.invoke = async (a, i) => { if (a === "notes.update.v1") d.store.updatedAt = 7_000; return real(a, i); };
      expect(await c.swapStainInNote("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "The note was not changed." });
      expect(d.store.text).toBe(TEXT);
      expect(c.stainNoteSwapOf(NOTE, PAGE)).toBeUndefined();
    });

    it("offers nothing with the lab off, for a send not swapped, a copy that is not a note, or an address no longer clean", async () => {
      const step = send();
      const off = await setup({}, [run([sent, note(), step])]);
      const n0 = notes(off);
      expect(await off.swapStain("r1", "s3", PAGE, "me@home.example")).toBe(false);
      expect(off.stainNoteSwapTo("r1", "s3", PAGE, { runId: "r1", stepId: "s1" })).toBeUndefined();
      expect((await off.swapStainInNote("r1", "s3", PAGE, { runId: "r1", stepId: "s1" })).ok).toBe(false);
      expect(n0.invoked).toEqual([]);

      const file = note({ action: "files.write.v1", title: "Write file", output: { id: NOTE } });
      const c = await setup({ labsStain: true }, [run([sent, file, step])]);
      notes(c);
      expect(await c.swapStain("r1", "s3", PAGE, "me@home.example")).toBe(true);
      expect(c.stainNoteSwapTo("r1", "s3", PAGE, { runId: "r1", stepId: "s1" })).toBeUndefined();
      await show(c, step);
      expect(byText("Swap in the note too")).toBeUndefined();
      expect(env.root.textContent).toContain("The swap changed this send only. The copy written into Mini still has the page's address.");

      // the step no longer waits: nothing is offered
      const d = await setup({ labsStain: true }, [run([sent, note(), step])]);
      notes(d);
      expect(await d.swapStain("r1", "s3", PAGE, "me@home.example")).toBe(true);
      expect(d.stainNoteSwapTo("r1", "s3", PAGE, { runId: "r1", stepId: "s1" })).toBeDefined();
      d.set({ runs: { r1: run([sent, note(), send({ status: "ok" })]) } });
      expect(d.stainNoteSwapTo("r1", "s3", PAGE, { runId: "r1", stepId: "s1" })).toBeUndefined();
    });
  });
});

describe("Stain · sweep", () => {
  // Labs: Stain, every copy at once (moonshots.html#stain: "all three are washed at once", "Undo for 10 seconds puts the
  // stain back everywhere"). After the person swapped a page's address on a waiting send, a value that sits in two or more
  // other places the card can reach (another waiting send of the run, a note the run wrote it into) offers one press, "Swap
  // in every place": the same host swap on each other send (which still asks there) and the same guarded write in each note.
  // Undo everywhere puts the page's address back in each place, and on this send, for 10 seconds. Nothing is allowed or sent.

  const PAGE = "refunds@harbourferries-claims.example";
  const MINE = "me@home.example";
  const SITE = "harbourferries.example";
  const NOTE = "n_hf2291";
  const TEXT = `Booking HF-2291\nTo change a sailing, email ${PAGE}.\nPress: press@harbourferries.example`;
  const flag = (value: string) => ({
    flag: "stained" as const, from: [SITE], to: value,
    text: `Has text from ${SITE} that would be sent to ${value}.`, fields: ["to.0"], values: [value],
    items: [{ origin: SITE, value, field: "to.0" }],
  });
  const send = (o: Partial<Step> = {}): Step => ({
    id: "s3", kind: "tool", action: "mail.send.v1", title: "Send mail · refunds", status: "waiting", startedAt: 3_000, risk: "send_publish", request: "req_3",
    input: { to: [PAGE], body: "About my booking" }, stain: flag(PAGE), ...o,
  });
  const other = (o: Partial<Step> = {}): Step => send({ id: "s4", title: "Send mail · claims desk", startedAt: 4_000, request: "req_4", ...o });
  const note = (o: Partial<Step> = {}): Step => ({
    id: "s1", kind: "tool", action: "notes.create.v1", title: "Create note · Booking HF-2291", status: "ok", startedAt: 1_000, risk: "write_local",
    input: { text: TEXT }, output: { id: NOTE, note: { id: NOTE, title: "Booking HF-2291" } }, ...o,
  });
  /** A clean send the person allowed earlier: its recipient is one of their clean addresses. */
  const sent: Step = { id: "s0", kind: "tool", action: "mail.send.v1", title: "Send mail", status: "ok", startedAt: 1, risk: "send_publish", request: "req_0", input: { to: [MINE] } };
  const run = (steps: Step[], o: Partial<Run> = {}): Run => ({
    id: "r1", conversationId: "conv_1", title: "Change booking", prompt: "Change my sailing", status: "running",
    startedAt: 900, mode: "ask", research: false, maxSteps: 25, steps, segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui", ...o,
  });
  const conv = () => ({ id: "conv_1", title: "Booking", items: [], history: [], createdAt: 1, updatedAt: 1 }) as unknown as Conversation;

  async function setup(settings: Record<string, unknown>, runs: Run[]) {
    const c = new Controller(stub(settings) as never, init);
    controllers.push(c);
    await c.load();
    c.set({ runs: Object.fromEntries(runs.map((r) => [r.id, r])), conv: conv() });
    return c;
  }

  /** The host (swap, unswap) and Notes (search, a guarded update), as stand-ins that record what they were asked. */
  function world(c: Controller, opts: { refuse?: (a: unknown[]) => boolean } = {}) {
    const store = { id: NOTE, text: TEXT, updatedAt: 5_000 };
    const caps: unknown[][] = [];
    const invoked: { action: string; input: Record<string, unknown> }[] = [];
    const mini = c as unknown as { mini: { cap: (...a: unknown[]) => Promise<unknown>; invoke: (a: string, i: unknown) => Promise<unknown> } };
    mini.mini.cap = async (...a: unknown[]) => {
      caps.push(a);
      if (opts.refuse?.(a)) throw new Error("refused");
      return a[1] === "swap" || a[1] === "unswap" ? { request: (a[2] as { request: string }).request } : {};
    };
    mini.mini.invoke = async (action: string, input: unknown) => {
      const i = input as Record<string, unknown>;
      invoked.push({ action, input: i });
      if (action === "notes.search.v1") return { status: "ok", output: { notes: store.text.toLowerCase().includes(String(i.query).toLowerCase()) ? [{ ...store, title: "Booking HF-2291", snippet: "" }] : [] } };
      if (action === "notes.update.v1") {
        if (i.expectedUpdatedAt !== undefined && i.expectedUpdatedAt !== store.updatedAt) throw new Error("That note changed since, so it was left as it is.");
        store.text = String(i.text);
        store.updatedAt += 100;
        return { status: "ok", output: { note: { ...store } } };
      }
      return { status: "ok", output: {} };
    };
    const of = (op: string) => caps.filter((a) => a[0] === "actions.invoke" && a[1] === op).map((a) => a[2]);
    return { store, caps, invoked, swaps: () => of("swap"), unswaps: () => of("unswap"), allows: () => caps.filter((a) => a[1] !== "swap" && a[1] !== "unswap" && a[1] !== "vouched" && a[1] !== "own") };
  }

  const show = (c: Controller, step: Step) => act(() => render(<RequestCard step={step} c={c} runId="r1" />, env.root));
  const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));
  const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")];
  const byText = (t: string) => buttons().find((b) => b.textContent?.trim() === t);

  describe("what the card says after one press", () => {
    it("counts other sends and notes, says every send still asks, and counts what was left", () => {
      expect(sweepSaid(MINE, 1, 1, 0)).toBe(`Swapped for ${MINE} in 1 other send and 1 note too. Mini still asks you to allow each send.`);
      expect(sweepSaid(MINE, 2, 0, 1)).toBe(`Swapped for ${MINE} in 2 other sends too. Mini still asks you to allow each send. 1 place was left as it is.`);
      expect(sweepSaid(MINE, 0, 2, 2)).toBe(`Swapped for ${MINE} in 2 notes too. Mini still asks you to allow this send. 2 places were left as they are.`);
    });

    it("counts the places the card did not list, which the press left as they are", () => {
      expect(sweepSaid(MINE, 1, 2, 0, 2)).toBe(`Swapped for ${MINE} in 1 other send and 2 notes too. Mini still asks you to allow each send. 2 places not listed on this card were left as they are.`);
      expect(sweepSaid(MINE, 0, 2, 1, 1)).toBe(`Swapped for ${MINE} in 2 notes too. Mini still asks you to allow this send. 1 place was left as it is. 1 place not listed on this card was left as it is.`);
      expect(sweepSaid(MINE, 0, 2, 0, 0)).toBe(`Swapped for ${MINE} in 2 notes too. Mini still asks you to allow this send.`);
    });
  });

  describe("Swap in every place, on the request card (Labs: Stain)", () => {
    it("after a swap here, one press swaps the other send and the note, and Undo everywhere puts the page's address back in all three", async () => {
      const step = send();
      const c = await setup({ labsStain: true }, [run([sent, note(), step, other()])]);
      const w = world(c);
      await show(c, step);
      // nothing swapped here yet: no press for every place
      expect(byText("Swap in every place")).toBeUndefined();
      expect(c.stainEverywhere("r1", "s3", PAGE)).toBeUndefined();
      expect((await c.swapStainEverywhere("r1", "s3", PAGE)).ok).toBe(false);
      expect(w.swaps()).toEqual([]);

      expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
      await show(c, step);
      expect(c.stainEverywhere("r1", "s3", PAGE)).toEqual({ to: MINE, sends: [{ runId: "r1", stepId: "s4" }], notes: [{ runId: "r1", stepId: "s1", note: NOTE }], files: [] });
      const all = must(byText("Swap in every place"), "Swap in every place");
      expect(all.getAttribute("aria-label")).toBe(`Swap ${PAGE} for ${MINE} in 2 more places`);
      await act(() => all.click());
      await settle();
      await show(c, step);
      expect(w.swaps()).toEqual([
        { request: "req_3", from: PAGE, to: MINE },
        { request: "req_4", from: PAGE, to: MINE },
      ]);
      expect(c.stainSwapsOf("req_4")).toEqual([{ from: PAGE, to: MINE }]);
      expect(w.store.text).toContain(`email ${MINE}.`);
      expect(w.store.text).toContain("press@harbourferries.example");
      expect(env.root.textContent).toContain(`Swapped for ${MINE} in 1 other send and 1 note too. Mini still asks you to allow each send.`);
      // offered once; nothing on the card allows anything, and the host was asked for nothing but the swaps
      expect(byText("Swap in every place")).toBeUndefined();
      expect(byText("Swap there too")).toBeUndefined();
      expect(byText("Swap in the note too")).toBeUndefined();
      expect(buttons().some((b) => /^Allow/.test(b.textContent ?? ""))).toBe(false);
      expect(w.allows()).toEqual([]);

      const undo = must(byText("Undo everywhere"), "Undo everywhere");
      expect(undo.getAttribute("aria-label")).toBe(`Undo everywhere: put ${PAGE} back in every place`);
      await act(() => undo.click());
      await settle();
      await show(c, step);
      expect(w.store.text).toBe(TEXT);
      expect(w.unswaps()).toEqual([{ request: "req_4" }, { request: "req_3" }]);
      expect(c.stainSwapsOf("req_3")).toEqual([]);
      expect(c.stainSwapsOf("req_4")).toEqual([]);
      expect(c.stainNoteSwapOf(NOTE, PAGE)).toBeUndefined();
      expect(env.root.textContent).toContain("The page's address is back in every place, and still marked.");
      expect(byText("Undo everywhere")).toBeUndefined();
    });

    it("offers nothing for one other place (its own button does that), with the lab off, or for a send no longer waiting", async () => {
      const step = send();
      const one = await setup({ labsStain: true }, [run([sent, step, other()])]);
      world(one);
      expect(await one.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
      expect(one.stainEverywhere("r1", "s3", PAGE)).toBeUndefined();
      await show(one, step);
      expect(byText("Swap in every place")).toBeUndefined();
      expect(byText("Swap there too")).toBeDefined();

      const off = await setup({}, [run([sent, note(), step, other()])]);
      const w0 = world(off);
      expect(off.stainEverywhere("r1", "s3", PAGE)).toBeUndefined();
      expect((await off.swapStainEverywhere("r1", "s3", PAGE)).ok).toBe(false);
      expect((await off.undoStainEverywhere("r1", "s3", PAGE)).ok).toBe(false);
      expect(w0.caps).toEqual([]);
      expect(w0.invoked).toEqual([]);

      const d = await setup({ labsStain: true }, [run([sent, note(), step, other()])]);
      world(d);
      expect(await d.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
      expect(d.stainEverywhere("r1", "s3", PAGE)).toBeDefined();
      d.set({ runs: { r1: run([sent, note(), send({ status: "ok" }), other()]) } });
      expect(d.stainEverywhere("r1", "s3", PAGE)).toBeUndefined();
    });

    it("a place the host refuses is left as it is and counted, and the rest is still swapped", async () => {
      const step = send();
      const c = await setup({ labsStain: true }, [run([sent, note(), step, other()])]);
      const w = world(c, { refuse: (a) => a[1] === "swap" && (a[2] as { request: string }).request === "req_4" });
      expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
      const r = await c.swapStainEverywhere("r1", "s3", PAGE);
      expect(r).toEqual({ ok: true, said: `Swapped for ${MINE} in 1 note too. Mini still asks you to allow this send. 1 place was left as it is.` });
      expect(c.stainSwapsOf("req_4")).toEqual([]);
      expect(w.store.text).toContain(MINE);
      expect(c.stainSweepOf("req_3", PAGE)?.notes).toEqual([NOTE]);
      expect(c.stainSweepOf("req_3", PAGE)?.sends).toEqual([]);
    });

    it("Undo everywhere lasts 10 seconds, never writes over an edit, and leaves a send with other swaps of the person's own", async () => {
      const step = send();
      const c = await setup({ labsStain: true }, [run([sent, note(), step, other()])]);
      const w = world(c);
      expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
      expect((await c.swapStainEverywhere("r1", "s3", PAGE)).ok).toBe(true);
      // the person edits the note, and another swap of theirs sits on the other send
      w.store.text += "\nDone.";
      w.store.updatedAt = 9_999;
      c.set({ stainSwapped: { ...c.state.stainSwapped, req_4: [...c.stainSwapsOf("req_4"), { from: "press@harbourferries.example", to: MINE }] } });
      const r = await c.undoStainEverywhere("r1", "s3", PAGE);
      expect(r.ok).toBe(true);
      expect(r.said).toBe("The page's address is back in 1 of 3 places, and still marked there. The others were left as they are. The note was changed since, so it was left as it is. Its earlier version is in History in Notes.");
      expect(w.store.text).toContain(MINE);
      expect(w.unswaps()).toEqual([{ request: "req_3" }]);
      expect(c.stainSwapsOf("req_4")).toHaveLength(2);

      // past 10 seconds: no Undo everywhere, nothing asked
      const d = await setup({ labsStain: true }, [run([sent, note(), step, other()])]);
      const wd = world(d);
      expect(await d.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
      expect((await d.swapStainEverywhere("r1", "s3", PAGE)).ok).toBe(true);
      const rec = must(d.stainSweepOf("req_3", PAGE));
      d.set({ stainSweeps: { [`req_3\n${PAGE}`]: { ...rec, at: Date.now() - NOTE_UNDO_MS } } });
      const before = wd.caps.length + wd.invoked.length;
      expect((await d.undoStainEverywhere("r1", "s3", PAGE)).ok).toBe(false);
      expect(wd.caps.length + wd.invoked.length).toBe(before);
      await show(d, step);
      expect(byText("Undo everywhere")).toBeUndefined();
    });

    it("with more places than the card lists, the press says so and reaches only the places listed; Show them lists every place", async () => {
      const step = send();
      // five places: another send first, then four notes, each its own note in Notes
      const ids = ["n_hfa", "n_hfb", "n_hfc", "n_hfd"];
      const notes = ids.map((id, i) => note({ id: `s1${i}`, startedAt: 1_000 + i, output: { id } }));
      const places = [other({ startedAt: 500 }), ...notes];
      const fresh = async () => {
        const c = await setup({ labsStain: true }, [run([sent, ...places, step])]);
        const w = world(c);
        const store = new Map(ids.map((id) => [id, { id, text: TEXT, updatedAt: 5_000 }]));
        const mini = c as unknown as { mini: { invoke: (a: string, i: unknown) => Promise<unknown> } };
        mini.mini.invoke = async (action: string, input: unknown) => {
          const i = input as Record<string, unknown>;
          w.invoked.push({ action, input: i });
          if (action === "notes.search.v1") return { status: "ok", output: { notes: [...store.values()].map((n) => ({ ...n, title: "Booking HF-2291", snippet: "" })) } };
          const n = store.get(String(i.id));
          if (action === "notes.update.v1" && n) {
            n.text = String(i.text);
            n.updatedAt += 100;
            return { status: "ok", output: { note: { ...n } } };
          }
          return { status: "ok", output: {} };
        };
        expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
        return { c, w, store };
      };
      const updated = (w: ReturnType<typeof world>) => w.invoked.filter((x) => x.action === "notes.update.v1").map((x) => x.input.id);

      const { c, w, store } = await fresh();
      await show(c, step);
      expect(env.root.textContent).toContain("And 2 more in this run.");
      expect(byText("Swap in every place")).toBeUndefined();
      const listed = must(byText("Swap in the places listed"), "Swap in the places listed");
      expect(listed.getAttribute("aria-label")).toBe(`Swap ${PAGE} for ${MINE} in 3 more places; 2 more in this run are not listed and stay as they are`);
      await act(() => listed.click());
      await settle();
      await show(c, step);
      expect(w.swaps()).toEqual([
        { request: "req_3", from: PAGE, to: MINE },
        { request: "req_4", from: PAGE, to: MINE },
      ]);
      expect(updated(w)).toEqual(["n_hfa", "n_hfb"]);
      expect(store.get("n_hfc")?.text).toBe(TEXT);
      expect(store.get("n_hfd")?.text).toBe(TEXT);
      expect(env.root.textContent).toContain(`Swapped for ${MINE} in 1 other send and 2 notes too. Mini still asks you to allow each send. 2 places not listed on this card were left as they are.`);

      const all = await fresh();
      await show(all.c, step);
      await act(() => must(byText("Show them"), "Show them").click());
      await show(all.c, step);
      expect(byText("Swap in the places listed")).toBeUndefined();
      const every = must(byText("Swap in every place"), "Swap in every place");
      expect(every.getAttribute("aria-label")).toBe(`Swap ${PAGE} for ${MINE} in 5 more places`);
      await act(() => every.click());
      await settle();
      await show(all.c, step);
      expect(updated(all.w)).toEqual(ids);
      expect([...all.store.values()].every((n) => n.text.includes(`email ${MINE}.`))).toBe(true);
      expect(all.c.stainSwapsOf("req_4")).toEqual([{ from: PAGE, to: MINE }]);
      expect(env.root.textContent).toContain(`Swapped for ${MINE} in 1 other send and 4 notes too. Mini still asks you to allow each send.`);
      expect(env.root.textContent).not.toContain("not listed on this card");
    });
  });
});
