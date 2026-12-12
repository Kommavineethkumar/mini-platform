// @vitest-environment happy-dom
// Labs: Stain, every copy at once (moonshots.html#stain: "all three are washed at once", "Undo for 10 seconds puts the
// stain back everywhere"). After the person swapped a page's address on a waiting send, a value that sits in two or more
// other places the card can reach (another waiting send of the run, a note the run wrote it into) offers one press, "Swap
// in every place": the same host swap on each other send (which still asks there) and the same guarded write in each note.
// Undo everywhere puts the page's address back in each place, and on this send, for 10 seconds. Nothing is allowed or sent.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NOTE_UNDO_MS, sweepSaid } from "../src/core/stain-copies";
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

const show = (c: Controller, step: Step) => act(() => render(<RequestCard step={step} c={c} runId="r1" />, root));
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
    expect(root.textContent).toContain(`Swapped for ${MINE} in 1 other send and 1 note too. Mini still asks you to allow each send.`);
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
    expect(root.textContent).toContain("The page's address is back in every place, and still marked.");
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
    expect(root.textContent).toContain("And 2 more in this run.");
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
    expect(root.textContent).toContain(`Swapped for ${MINE} in 1 other send and 2 notes too. Mini still asks you to allow each send. 2 places not listed on this card were left as they are.`);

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
    expect(root.textContent).toContain(`Swapped for ${MINE} in 1 other send and 4 notes too. Mini still asks you to allow each send.`);
    expect(root.textContent).not.toContain("not listed on this card");
  });
});
