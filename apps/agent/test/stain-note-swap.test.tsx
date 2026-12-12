// @vitest-environment happy-dom
// Labs: Stain, the copy in a note (moonshots.html#stain: "one wash cleans every copy", "Undo for 10 seconds puts the stain
// back everywhere"). After the person swapped a page's address on a waiting send, a note the run wrote that address into
// offers "Swap in the note too": their own press puts the same clean address in the note, read and written with Notes' own
// guarded actions, with Undo for 10 seconds. It never allows the send, never sends anything, and never writes over an edit.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NOTE_UNDO_MS, copiesNote, noteOf, stainCopies, swapInNote } from "../src/core/stain-copies";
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

const show = (c: Controller, step: Step) => act(() => render(<RequestCard step={step} c={c} runId="r1" />, root));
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
    expect(root.textContent).toContain("A swap here changes this send only. After it, you can swap the note too.");
    expect(byText("Swap in the note too")).toBeUndefined();
    expect((await c.swapStainInNote("r1", "s3", PAGE, { runId: "r1", stepId: "s1" })).ok).toBe(false);
    expect(n.invoked).toEqual([]);

    expect(await c.swapStain("r1", "s3", PAGE, "me@home.example")).toBe(true);
    await show(c, step);
    expect(root.textContent).toContain("The swap changed this send only. The note still has the page's address.");
    const press = must(byText("Swap in the note too"), "Swap in the note too");
    expect(press.getAttribute("aria-label")).toBe(`Swap ${PAGE} for me@home.example in the note too`);
    await act(() => press.click());
    await settle();
    await show(c, step);
    expect(n.writes()).toEqual([{ action: "notes.update.v1", input: { id: NOTE, text: TEXT.replace(PAGE.toUpperCase(), "me@home.example"), expectedUpdatedAt: 5_000 } }]);
    expect(n.store.text).toContain("email me@home.example.");
    expect(n.store.text).toContain("press@harbourferries.example");
    expect(copyRows()).toEqual(["In Notes: swapped for me@home.example on your press (Create note)."]);
    expect(root.textContent).toContain("The swap changed this send and the note.");
    expect(root.textContent).toContain("Swapped for me@home.example in the note too. Mini still asks you to allow this send.");
    // offered once; the card still only reviews (no Allow on it)
    expect(byText("Swap in the note too")).toBeUndefined();
    expect(buttons().some((b) => /^Allow/.test(b.textContent ?? ""))).toBe(false);

    const undo = must(buttons().find((b) => b.getAttribute("aria-label") === `Undo: put ${PAGE} back in the note`), "Undo");
    await act(() => undo.click());
    await settle();
    await show(c, step);
    expect(n.store.text).toBe(TEXT);
    expect(n.writes()[1]?.input).toEqual({ id: NOTE, text: TEXT, expectedUpdatedAt: 5_100 });
    expect(root.textContent).toContain("The page's address is back in the note, and still marked.");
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
    expect(root.textContent).toContain("The swap changed this send only. The copy written into Mini still has the page's address.");

    // the step no longer waits: nothing is offered
    const d = await setup({ labsStain: true }, [run([sent, note(), step])]);
    notes(d);
    expect(await d.swapStain("r1", "s3", PAGE, "me@home.example")).toBe(true);
    expect(d.stainNoteSwapTo("r1", "s3", PAGE, { runId: "r1", stepId: "s1" })).toBeDefined();
    d.set({ runs: { r1: run([sent, note(), send({ status: "ok" })]) } });
    expect(d.stainNoteSwapTo("r1", "s3", PAGE, { runId: "r1", stepId: "s1" })).toBeUndefined();
  });
});
