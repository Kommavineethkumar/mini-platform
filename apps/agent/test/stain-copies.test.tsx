// @vitest-environment happy-dom
// Labs: Stain, one value in several places (moonshots.html#stain: "One value, three places"). The request card says where
// else the run put a marked value: a note it wrote it into, another send that waits on it. A swap here changes only this
// send, so the card says what it leaves behind, and a waiting send of the run that carries the same address offers "Swap
// there too", the same host ask for that send, which still asks there. Nothing here allows or washes anything.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_COPIES, MAX_COPIES_ALL, copiesNote, copyLine, stainCopies } from "../src/core/stain-copies";
import type { Conversation, Run, Step } from "../src/core/types";
import { RequestCard } from "../src/ui/AskCard";
import { Controller } from "../src/ui/controller";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

let data = new Map<string, unknown>();

function stub(settings: Record<string, unknown>) {
  return {
    context: { workspace: "test" }, settings,
    on: () => () => undefined,
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async () => ({ actions: [] }),
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
    async updateSettings(patch: Record<string, unknown>) { Object.assign(settings, patch); return settings; },
  };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); localStorage.clear(); data = new Map(); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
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

const show = (c: Controller, step: Step) => act(() => render(<RequestCard step={step} c={c} runId="r1" />, root));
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
    expect(root.textContent).toContain("Nothing on this card changes the copy written into Mini.");
    // the card still only reviews: no Allow on it
    expect(buttons().some((b) => /^Allow/.test(b.textContent ?? ""))).toBe(false);

    const off = await setup({}, [run([note(), step])]);
    await show(off, step);
    expect(root.querySelector(".stain-copies")).toBeNull();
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
    expect(root.textContent).toContain("The swap changed this send only. The copy written into Mini still has the page's address.");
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
    expect(root.textContent).toContain("Swapped for me@home.example there too. Mini still asks you to allow that send.");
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
    expect(root.textContent).toContain("It was not swapped there. Nothing changed.");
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
    expect(root.textContent).toContain("And 2 more in this run.");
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
    expect(root.textContent).not.toContain("more in this run");
    const fewer = must(byText("Show fewer"), "Show fewer");
    expect(fewer).toBe(more);
    expect(document.activeElement).toBe(more);
    expect(fewer.getAttribute("aria-expanded")).toBe("true");
    expect(fewer.getAttribute("aria-label")).toBe(`Show fewer places with ${PAGE}`);
    expect(c.stainNoteSwapTo("r1", "s3", PAGE, { runId: "r1", stepId: "n4" })).toEqual({ note: "n_note4", from: PAGE, to: MINE_ADDR });

    await act(() => fewer.click());
    await show(c, step);
    expect(copyRows()).toHaveLength(3);
    expect(root.textContent).toContain("And 2 more in this run.");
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
    expect(root.textContent).toContain("And 2 more in this run, not listed.");
    expect(byText("Show fewer")).toBeDefined();

    const off = await setup({}, [run([...many, step])]);
    await show(off, step);
    expect(byText("Show them")).toBeUndefined();
    off.showAllStainCopies("r1", "s3", PAGE, true);
    expect(off.state.stainCopiesAll).toBeUndefined();
    expect(off.stainCopiesOf("r1", "s3", PAGE)).toEqual({ copies: [], more: 0 });
  });
});
