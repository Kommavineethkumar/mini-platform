// @vitest-environment happy-dom
// Living seams, the Agent's message box (round thirty-nine): a quote from the pane beside it waits in the box as a draft
// and is never sent; a paste, a drop or a quote there gets a landing token, so the seam's ledger can take it back out
// (Undo) or swap in a change from where it came from (Take the change), only while it is still there exactly once and
// only in the chat it went into. Only tokens leave; the words stay in the Agent.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { makeSeam } from "@mini/sdk/seam";
import { SEAM_LANDING, SEAM_QUOTE, SEAM_UNDO, SEAM_UPDATE } from "@mini/types/seam";
import { createBoxLandings, landedEdit, quoteDraft, swapOnce } from "../src/core/seam-box";
import { parseLaunch } from "../src/core/launch";
import type { CompleteRequest } from "../src/core/types";
import { answerSeams, watchSeams } from "../src/seams";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";
import { Composer } from "../src/ui/parts";

describe("the pure part", () => {
  it("swaps a piece only where it stands exactly once", () => {
    expect(swapOnce("Mine and pasted words", "pasted words", "")).toBe("Mine and ");
    expect(swapOnce("Mine and pasted words", "pasted words", "the old ones")).toBe("Mine and the old ones");
    expect(swapOnce("x and x", "x", "")).toBeNull();
    expect(swapOnce("Mine", "gone", "")).toBeNull();
    expect(swapOnce("Mine", "", "")).toBeNull();
  });
  it("tidies the blank line the box put before a quote, or after it at the very start", () => {
    expect(swapOnce("Mine\n\n> q", "> q", "", true)).toBe("Mine");
    expect(swapOnce("> q\n\nMine", "> q", "", true)).toBe("Mine");
    expect(swapOnce("Mine\n\n> q", "> q", "", false)).toBe("Mine\n\n");
  });
  it("finds what a paste added and what it replaced", () => {
    expect(landedEdit("Ask about X please", "Ask about the Q3 numbers please")).toEqual({ inserted: "the Q3 numbers", replaced: "X" });
    expect(landedEdit("same", "same")).toBeNull();
    expect(landedEdit("abc", "ac")).toBeNull();
  });
  it("quotes each line with the source and its address in full", () => {
    expect(quoteDraft({ text: "Beans roasted daily.\n\n\nOpen at 7.", title: "Tideline Coffee", url: "https://tideline.example/about", from: "Browser" }))
      .toBe("> Beans roasted daily.\n>\n> Open at 7.\n>\n> Tideline Coffee · tideline.example (https://tideline.example/about)");
    expect(quoteDraft({ text: "Just words", from: "Notes" })).toBe("> Just words\n>\n> From Notes");
    expect(quoteDraft({ text: "Bare" })).toBe("> Bare");
  });
  it("hands out tokens a landing may be, and keeps at most its cap", () => {
    const l = createBoxLandings(2, "pg");
    const a = l.add({ convId: "c", inserted: "a", replaced: "", tidy: false });
    l.add({ convId: "c", inserted: "b", replaced: "", tidy: false });
    l.add({ convId: "c", inserted: "c", replaced: "", tidy: false });
    expect(SEAM_LANDING.test(a)).toBe(true);
    expect(l.get(a)).toBeUndefined();
    expect(l.size).toBe(2);
  });
  it("a quote is a draft only, whatever the hand-off says", () => {
    expect(parseLaunch({ prefill: "> q", source: "seam", send: true }).send).toBe(false);
  });
});

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

type CompareExchange = { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } };
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

function stubMini() {
  const kv = new Map<string, unknown>();
  const requests: CompleteRequest[] = [];
  const mini = {
    context: { workspace: "local:w" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
    model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
    cap: async (c: string, op: string, arg?: CompareExchange) => {
      if (c === "storage.kv" && op === "compareExchange" && arg) {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(kv.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) kv.set(arg.key, structuredClone(arg.replacement.value)); else kv.delete(arg.key);
        return { swapped: true };
      }
      return c === "actions.invoke" && op === "list" ? { actions: [] } : {};
    },
    capStream: async function* (_c: string, _op: string, req: CompleteRequest) {
      requests.push(structuredClone(req));
      yield { type: "text", text: "Sure." };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    },
    actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, requests };
}

/** The shell's side: the commands the Agent answers, by name. */
function handlers() {
  const by = new Map<string, (input: unknown) => unknown>();
  return { by, mini: { handle: (name: string, fn: (input: unknown) => unknown) => { by.set(name, fn); return () => by.delete(name); } } };
}

function View({ c }: { c: Controller }) {
  const s = useCtl(c);
  return <Composer key={s.conv?.id ?? "new"} c={c} s={s} />;
}
const settle = async (c: Controller) => { for (let i = 0; i < 5; i++) await act(async () => { await c.session.idle(); await new Promise((r) => setTimeout(r, 0)); }); };
const init = { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" };

async function setup() {
  const { mini, requests } = stubMini();
  const c = new Controller(mini as never, init as never);
  await c.load({ openLast: false });
  await act(async () => { render(<View c={c} />, root); });
  const h = handlers();
  const seams = answerSeams(h.mini, c);
  const box = () => must(root.querySelector("textarea"), "message box");
  const type = async (v: string) => { await act(() => { box().value = v; box().dispatchEvent(new Event("input", { bubbles: true })); }); };
  /** Run a command the shell sends, inside act, so the composer's effect answers it. */
  const send = async (name: string, input: unknown) => { let p!: unknown; await act(async () => { p = must(h.by.get(name), name)(input); }); return await p; };
  return { c, requests, seams, box, type, send, h };
}

describe("a quote into the Agent's message box", () => {

  it("adds a passive seam quote without moving delayed keyboard focus into the Agent", async () => {
    const { c, requests, box, type, send } = await setup();
    const outside = document.body.appendChild(document.createElement("button"));
    try {
      await type("My question");
      outside.focus();
      await send(SEAM_QUOTE, { text: "small pilot", from: "Creative" });
      await settle(c);
      expect(box().value).toBe("My question\n\n> small pilot\n>\n> From Creative");
      expect(document.activeElement).toBe(outside);
      expect(requests).toHaveLength(0);
      await act(async () => c.applyLaunch(parseLaunch({ prefill: "Ordinary launch", source: "browser", send: false })));
      await settle(c);
      expect(document.activeElement).toBe(box());
      expect(box().value).toContain("Ordinary launch");
      expect(requests).toHaveLength(0);
    } finally { outside.remove(); c.dispose(); }
  });

  it("preserves an active Agent draft selection when a passive seam quote is appended", async () => {
    const { c, box, type, send } = await setup();
    try {
      await type("This is my question");
      const field = box();
      field.focus();
      field.setSelectionRange(8, 10, "backward");
      await send(SEAM_QUOTE, { text: "new quote" });
      await settle(c);
      expect(box()).toBe(field);
      expect(field.value).toBe("This is my question\n\n> new quote");
      expect(document.activeElement).toBe(field);
      expect([field.selectionStart, field.selectionEnd, field.selectionDirection]).toEqual([8, 10, "backward"]);
    } finally { c.dispose(); }
  });
  it("waits after what is there, sends nothing, and Undo takes it back out", async () => {
    const { c, requests, box, type, send } = await setup();
    await type("My question");
    const out = await send(SEAM_QUOTE, { text: "Beans roasted daily.", title: "Tideline Coffee", url: "https://tideline.example/about?session=1#x", from: "Browser", send: true }) as { ok: boolean; landing: string };
    expect(out.ok).toBe(true);
    expect(SEAM_LANDING.test(out.landing)).toBe(true);
    await settle(c);
    expect(box().value).toBe("My question\n\n> Beans roasted daily.\n>\n> Tideline Coffee · tideline.example (https://tideline.example/about)");
    expect(requests).toHaveLength(0);
    expect(c.state.session.running).toBeFalsy();

    expect(await send(SEAM_UNDO, { landing: out.landing })).toEqual({ ok: true });
    expect(box().value).toBe("My question");
    expect(await send(SEAM_UNDO, { landing: out.landing })).toEqual({ ok: false, reason: "The Agent no longer knows where that went." });
    expect(requests).toHaveLength(0);
    c.dispose();
  });

  it("leaves a quote the person edited, and refuses one it cannot read", async () => {
    const { c, box, type, send } = await setup();
    const out = await send(SEAM_QUOTE, { text: "Open at 7." }) as { landing: string };
    await settle(c);
    expect(box().value).toBe("> Open at 7.");
    await type("> Open at 8.");
    expect(await send(SEAM_UNDO, { landing: out.landing })).toEqual({ ok: false, reason: "It was changed since, so the Agent left it as it is." });
    expect(box().value).toBe("> Open at 8.");
    expect(await send(SEAM_QUOTE, { text: "   " })).toEqual({ ok: false, reason: "The Agent could not read that quote." });
    c.dispose();
  });
});

describe("a paste into the Agent's message box", () => {
  it("gives a token only, Undo puts back what it replaced, and Take the change swaps in place", async () => {
    const { c, requests, seams, box, type, send } = await setup();
    const sent: Record<string, unknown>[] = [];
    const stop = watchSeams(makeSeam((p) => sent.push(p), () => 5000, () => document), seams.landing);
    await type("Ask about X please");
    box().setSelectionRange(10, 11);
    const e = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(e, "clipboardData", { value: { types: ["text/plain"], files: [], items: [], getData: (k: string) => (k === "text/plain" ? "the Q3 numbers" : "") } });
    // The browser puts the words in after the event's listeners ran; the watch asks for the token once it has.
    await act(async () => {
      box().dispatchEvent(e);
      box().value = "Ask about the Q3 numbers please";
      box().dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent)).not.toContain("Q3");
    const landing = must(sent[0], "seam token").landing as string;
    expect(SEAM_LANDING.test(landing)).toBe(true);

    expect(await send(SEAM_UPDATE, { landing, text: "the Q4 numbers" })).toEqual({ ok: true });
    expect(box().value).toBe("Ask about the Q4 numbers please");
    expect(await send(SEAM_UPDATE, { landing, text: "  " })).toEqual({ ok: false, reason: "The Agent could not take that change." });
    expect(await send(SEAM_UNDO, { landing })).toEqual({ ok: true });
    expect(box().value).toBe("Ask about X please");
    expect(requests).toHaveLength(0);
    stop();
    c.dispose();
  });
});

describe("the chat it went into", () => {
  it("refuses Undo and Take the change while another chat is on screen", async () => {
    const h = handlers();
    let swaps = 0;
    const c = {
      state: { conv: { id: "chat-1" } as { id: string } | undefined },
      seamQuoteIn() {},
      async seamSwapInBox() { swaps++; return { ok: true }; },
    };
    answerSeams(h.mini, c);
    const out = await must(h.by.get(SEAM_QUOTE))({ text: "q" }) as { landing: string };
    c.state.conv = { id: "chat-2" };
    const no = { ok: false, reason: "Open the chat it went into in this pane, then try again." };
    expect(await must(h.by.get(SEAM_UNDO))({ landing: out.landing })).toEqual(no);
    expect(await must(h.by.get(SEAM_UPDATE))({ landing: out.landing, text: "new" })).toEqual(no);
    expect(swaps).toBe(0);
    c.state.conv = { id: "chat-1" };
    expect(await must(h.by.get(SEAM_UNDO))({ landing: out.landing })).toEqual({ ok: true });
    expect(swaps).toBe(1);
  });
});
