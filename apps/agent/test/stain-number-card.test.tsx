// @vitest-environment happy-dom
// Round two hundred and eighteen: the Agent's request card shows a card or routing number masked wherever it shows a value
// from the call or the page text: the What line and its input word, the preview of what it would send, the host's cells, a
// Stain row, the Vouch panel's "Find … in the text" line and the page text's words, in text, titles and names alike. What the
// call sends, what a vouch keeps and what the controller checks are unchanged. And `cardNumbersIn` finds a card number in
// free text with white space on either side of its separators ("4242 - 4242 - 4242 - 4242"), and nothing new besides.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cardNumbersIn, digitsHidden, numberMasked, numbersMasked } from "../src/core/stain-number";
import { VOUCH_ARM_MS, sourceWords } from "../src/core/stain-wash";
import type { Run, Step } from "../src/core/types";
import { RequestCard, inputHint, inputPreview } from "../src/ui/AskCard";
import { Controller } from "../src/ui/controller";
import { stainShown, stainSpoken, vouchWordsShown } from "../src/ui/StainValues";
import { threadCardOf } from "../src/ui/threadCard";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

/** The card numbers `cardNumbersIn` finds in a text, as written there. */
const spans = (text: string) => cardNumbersIn(text).map((s) => text.slice(s.index, s.end));

describe("a card number with white space around its separators, in free text (round two hundred and eighteen)", () => {
  it("is found however many spaces stand around one separator, with a reference before it and an expiry after it", () => {
    for (const v of ["4242 - 4242 - 4242 - 4242", "4242 / 4242 / 4242 / 4242", "4242 . 4242 . 4242 . 4242", "4242  4242  4242  4242",
      "4242 -4242- 4242 _ 4242", "3782 - 822463 - 10005", "４２４２ － ４２４２ － ４２４２ － ４２４２"]) {
      const text = `Pay with ${v} by Friday.`;
      expect(cardNumbersIn(text), v).toEqual([{ index: 9, end: 9 + v.length }]);
    }
    expect(spans("Ref 12 - 4242 - 4242 - 4242 - 4242 - 12/28")).toEqual(["4242 - 4242 - 4242 - 4242"]);
    expect(spans("4242 - 4242 - 4242 - 4242 and 5555 / 5555 / 5555 / 4444")).toEqual(["4242 - 4242 - 4242 - 4242", "5555 / 5555 / 5555 / 4444"]);
  });

  it("still leaves dates, times, phones, addresses, versions, amounts, failing numbers and two signs in a row alone", () => {
    for (const text of [
      "2026 - 12 - 10 to 2026 - 12 - 11", "10 / 12 / 2026 and 11 / 12 / 2026", "10:30 - 11:30 - 12:30", "+44 20 7946 0958", "415 - 555 - 0132",
      "192 . 168 . 1 . 1", "1 . 2 . 3 . 4", "version 10 . 0 . 19045 . 4291", "EUR 4242.42 - 4242.42 - 4242.42", "4242 - 4242 - 4242 - 4241",
      "4242 -- 4242 -- 4242 -- 4242", "4242 - - 4242 - - 4242 - - 4242", "4242 -\n4242 - 4242 - 4242",
    ]) {
      expect(cardNumbersIn(text), text).toEqual([]);
    }
  });
});

describe("masking what the card shows (round two hundred and eighteen)", () => {
  it("masks a whole card or routing number tight, a card number inside words in place, and leaves the rest", () => {
    expect(numberMasked("4242.4242.4242.4242")).toBe("•••• 4242");
    expect(numberMasked("021/000/021")).toBe("•••••• 021");
    expect(numberMasked("10.12.2026")).toBeUndefined();
    expect(numbersMasked("4242_4242_4242_4242")).toBe("•••• 4242");
    expect(numbersMasked("Pay 4242 - 4242 - 4242 - 4242 and 5555/5555/5555/4444 by 10.12.2026")).toBe("Pay •••• 4242 and •••• 4444 by 10.12.2026");
    for (const v of ["10.12.2026", "+44 20 7946 0958", "192.168.1.1", "EUR 4242.42", "refunds@cards.example", "order 021000021", ""]) {
      expect(numbersMasked(v), v).toBe(v);
    }
    // round two hundred and twenty-four: a labelled routing number inside other words is masked by its last three
    expect(numbersMasked("routing 021000021 is labelled")).toBe("routing •••••• 021 is labelled");
    expect(stainShown("4242/4242/4242/4242")).toBe("Card number ending 4242");
    expect(stainShown("Card 4242/4242/4242/4242 exp 12/28")).toBe("Card •••• 4242 exp 12/28");
    expect(stainSpoken({ value: "Card 4242/4242/4242/4242 exp 12/28", origin: "cards.example" })).toBe("Card •••• 4242 exp 12/28");
    expect(stainSpoken({ value: "refunds@cards.example", origin: "cards.example" })).toBe("refunds@cards.example");
  });

  it("hides a card number's digits in place but its last four, and a given stretch's but its last three", () => {
    const text = "card 4242 4242 4242 4242 and 021000021";
    const hide = digitsHidden(text, [{ index: 29, end: 38, keep: 3 }]);
    const shown = [...text].map((ch, i) => (hide.has(i) ? "•" : ch)).join("");
    expect(shown).toBe("card •••• •••• •••• 4242 and ••••••021");
    expect(digitsHidden("10.12.2026 and 192.168.1.1").size).toBe(0);
  });

  it("masks the input word and the preview before either is cut, and never changes the input", () => {
    const input = {
      text: `Pay ${"x".repeat(80)} 4242.4242.4242.4242`, card: "4242/4242/4242/4242", routing: "021_000_021",
      note: "Card 4242 - 4242 - 4242 - 4242, exp 12/28", cards: ["5555 5555 5555 4444"], amount: "EUR 4242.42", date: "10.12.2026",
    };
    const before = structuredClone(input);
    expect(inputHint({ text: "Card 4242.4242.4242.4242 exp 12/28" })).toBe("“Card •••• 4242 exp 12/28”");
    expect(inputHint({ id: "4242424242424242" })).toBe("“•••• 4242”");
    expect(inputPreview(input).split("\n")).toEqual([
      `Text: Pay ${"x".repeat(80)} •••• 4242`, "Card: •••• 4242", "Routing: •••••• 021", "Note: Card •••• 4242, exp 12/28",
      "Cards: •••• 4444", "Amount: EUR 4242.42", "Date: 10.12.2026",
    ]);
    expect(inputPreview("Card 4242/4242/4242/4242")).toBe("Card •••• 4242");
    expect(input).toEqual(before);
    // a number broken over two lines is still masked
    expect(inputPreview({ body: "Card 4242 4242\n4242 4242\nthanks" })).toBe("Text: Card •••• 4242 thanks");
    // a long line holding a card number past its cut is masked, not cut in the middle of the number
    const long = inputPreview({ body: `${"y".repeat(150)} 4242 4242 4242 4242` });
    expect(long).not.toMatch(/\d{4}[ .]\d{4}/);
  });

  it("masks the host's cells before they are cut", () => {
    const card = threadCardOf({
      id: "req_1", risk: "medium", detail: {
        card: {
          v: 1, risk: "medium", kind: "pay", title: "Pay 4242 4242 4242 4242 to ferries.example",
          what: { text: "Card 4242.4242.4242.4242 for the ferry", source: "agent" },
          where: { text: "Payments · 4242/4242/4242/4242", source: "mini" }, undo: { text: "Can't be undone", state: "no", source: "mini" },
        },
      },
    });
    expect(card?.title).toBe("Pay •••• 4242 to ferries.example");
    expect(card?.what.text).toBe("Card •••• 4242 for the ferry (as the agent says)");
    expect(card?.where.text).toBe("Payments · •••• 4242");
    // a cell long enough to be cut is masked first, so the cut never leaves digits of the number showing
    const long = threadCardOf({
      id: "req_1", risk: "medium", detail: {
        card: {
          v: 1, risk: "medium", title: "Pay", what: { text: "Change booking HF-2291-ZQ81 for two adults and a car and pay with 5555 5555 5555 4444", source: "mini" },
          where: { text: "Payments", source: "mini" }, undo: { text: "Can't be undone", state: "no", source: "mini" },
        },
      },
    });
    expect(long?.what.text).toContain("…");
    expect(long?.what.text).toMatch(/•••• 4444$/);
    expect(long?.what.text).not.toContain("5555");
  });
});

// ---------------------------------------------------------------- the card in a real DOM

function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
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
beforeEach(() => { root = document.createElement("div"); document.body.append(root); localStorage.clear(); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
});
const settle = async () => { for (let i = 0; i < 5; i++) await act(() => new Promise<void>((r) => setTimeout(r, 0))); };
/** Every word and name on the card: text, titles and accessible names. */
const everything = () => [root.textContent ?? "", ...[...root.querySelectorAll("[title],[aria-label]")].flatMap((e) => [e.getAttribute("title") ?? "", e.getAttribute("aria-label") ?? ""])].join("\n");
const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")];
const byText = (t: string) => buttons().find((b) => b.textContent?.trim() === t);
const run = (step: Step): Run => ({
  id: "r1", conversationId: "conv_1", title: "Pay", prompt: "Pay the ferry", status: "running", startedAt: 900, mode: "ask", research: false,
  maxSteps: 25, steps: [step], segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui",
});
async function shown(step: Step, on: boolean) {
  const c = new Controller(stub({ labsStain: on }) as never, init);
  controllers.push(c);
  await c.load();
  c.set({ runs: { r1: run(step) } });
  await act(() => render(<RequestCard step={step} c={c} runId="r1" />, root));
  await settle();
  return c;
}

describe("the request card's own preview of the call (round two hundred and eighteen)", () => {
  const step = (): Step => ({
    id: "s1", kind: "tool", action: "pay.send.v1", title: "Pay 4242 4242 4242 4242 · cards", status: "waiting", startedAt: 1_000, risk: "send_publish", request: "req_1",
    input: { text: "Card 4242.4242.4242.4242 exp 12/28", card: "4242/4242/4242/4242", note: "or 4242 - 4242 - 4242 - 4242", routing: "021_000_021", date: "10.12.2026" },
  }) as Step;

  it("shows the What line, its input word and every input line masked, with the lab off as on, and sends the input unchanged", async () => {
    for (const on of [false, true]) {
      const s = step();
      const c = await shown(s, on);
      const preview = [...must(root.querySelector("pre.req-preview"), "preview").querySelectorAll(".req-field")].map((f) => f.textContent).join("\n");
      expect(preview, String(on)).toBe("Text: Card •••• 4242 exp 12/28\nCard: •••• 4242\nNote: or •••• 4242\nRouting: •••••• 021\nDate: 10.12.2026");
      const all = everything();
      expect(all).toContain("Pay •••• 4242");
      for (const full of ["4242 4242", "4242.4242", "4242/4242", "4242 - 4242", "021_000", "4242424242424242"]) expect(all, `${on} ${full}`).not.toContain(full);
      // the step, and so the call, still carries what the model wrote
      expect(must(must(c.state.runs.r1, "run").steps[0], "step").input).toEqual(step().input);
      expect(must(must(c.state.runs.r1, "run").steps[0], "step").title).toBe("Pay 4242 4242 4242 4242 · cards");
      await act(() => render(null, root));
    }
  });
});

describe("the Vouch panel with a card or routing number (round two hundred and eighteen)", () => {
  const PAGE = { before: "Pay with card", text: "4242.4242.4242.4242", after: "exp 12/28 or 4000 0000 0000 0002 by 10.12.2026" };
  const stained = (value: string, page: { before: string; text: string; after: string }): Step => ({
    id: "s1", kind: "tool", action: "pay.send.v1", title: "Pay · cards", status: "waiting", startedAt: 1_000, risk: "send_publish", request: "req_1",
    input: { card: value },
    stain: {
      flag: "stained", from: ["cards.example"], to: "pay.example", text: "Has text from cards.example that would be sent to pay.example.",
      fields: ["card"], values: [value], items: [{ origin: "cards.example", value, field: "card", page }],
    },
  }) as Step;

  it("shows the page text's words with their digits hidden in place, the value's and any other card's alike", () => {
    expect(vouchWordsShown(sourceWords(PAGE), PAGE.text)).toEqual(
      ["Pay", "with", "card", "••••.••••.••••.4242", "exp", "12/28", "or", "••••", "••••", "••••", "0002", "by", "10.12.2026"],
    );
    const routing = { before: "Routing", text: "021 000 021", after: "for 10.12.2026" };
    expect(vouchWordsShown(sourceWords(routing), routing.text)).toEqual(["Routing", "•••", "•••", "021", "for", "10.12.2026"]);
    const plain = { before: "Ref", text: "HF-2291-ZQ81-PLM", after: "on 10.12.2026" };
    expect(vouchWordsShown(sourceWords(plain), plain.text)).toEqual(["Ref", "HF-2291-ZQ81-PLM", "on", "10.12.2026"]);
  });

  it("asks to find the card number by its last four, masks every word and name, and vouches for the value as written", async () => {
    const s = stained(PAGE.text, PAGE);
    const c = await shown(s, true);
    await act(() => must(byText("Vouch…"), "Vouch…").click());
    const panel = must(root.querySelector(".stain-vouch"), "vouch panel");
    expect(panel.querySelector("span")?.textContent).toBe("Find the card number ending 4242 in the text from cards.example:");
    const words = [...root.querySelectorAll<HTMLButtonElement>("button.stain-word")];
    expect(words.map((w) => w.textContent)).toEqual(vouchWordsShown(sourceWords(PAGE), PAGE.text));
    expect(words.map((w) => w.getAttribute("aria-label")).filter(Boolean)).toEqual(["hidden digits 4242", "hidden digits", "hidden digits", "hidden digits"]);
    const all = everything();
    for (const full of ["4242.4242", "4000", "4242424242424242"]) expect(all, full).not.toContain(full);
    // the hidden word is still the value's: ticking it is the exact text, and the vouch keeps the value as the page wrote it
    await act(() => new Promise((r) => setTimeout(r, VOUCH_ARM_MS + 50)));
    await act(() => must(words[3], "the card's word").click());
    expect(root.querySelector(".stain-pick")?.textContent).toBe("That is the exact text from cards.example.");
    await act(() => must(byText("I checked this"), "I checked this").click());
    expect(c.stainRecord("r1")?.entries.map((e) => [e.how, e.value])).toEqual([["vouch", "4242.4242.4242.4242"]]);
    expect(must(must(c.state.runs.r1, "run").steps[0], "step").input).toEqual({ card: "4242.4242.4242.4242" });
  });

  it("takes a drag across the hidden words as the words it covers", async () => {
    const page = { before: "Pay with", text: "4242 4242 4242 4242", after: "today" };
    await shown(stained(page.text, page), true);
    await act(() => must(byText("Vouch…"), "Vouch…").click());
    const words = [...root.querySelectorAll<HTMLButtonElement>("button.stain-word")];
    expect(words.map((w) => w.textContent)).toEqual(["Pay", "with", "••••", "••••", "••••", "4242", "today"]);
    const sel = must(window.getSelection(), "selection");
    const range = document.createRange();
    range.setStart(must(words[2]?.firstChild, "first hidden word"), 0);
    range.setEnd(must(words[5]?.firstChild, "last word"), 4);
    sel.removeAllRanges();
    sel.addRange(range);
    expect(sel.toString()).toContain("••••");
    await act(() => { must(root.querySelector(".stain-src"), "page text").dispatchEvent(new MouseEvent("mouseup", { bubbles: true })); });
    expect(root.querySelector(".stain-pick")?.textContent).toBe("That is the exact text from cards.example.");
    expect(words.slice(2, 6).every((w) => w.getAttribute("aria-pressed") === "true")).toBe(true);
    // a drag that covers a word more is not the value
    range.setStart(must(words[1]?.firstChild, "with"), 0);
    sel.removeAllRanges();
    sel.addRange(range);
    await act(() => { must(root.querySelector(".stain-src"), "page text").dispatchEvent(new MouseEvent("mouseup", { bubbles: true })); });
    expect(root.querySelector(".stain-pick")?.textContent).toBe("That is not the exact text on the card yet.");
  });

  it("shows any other value's Find line and words as written", async () => {
    const page = { before: "booking ref", text: "HF-2291-ZQ81-PLM", after: "on 10.12.2026" };
    await shown(stained("HF-2291-ZQ81-PLM", page), true);
    await act(() => must(byText("Vouch…"), "Vouch…").click());
    expect(root.querySelector(".stain-vouch span")?.textContent).toBe("Find HF-2291-ZQ81-PLM in the text from cards.example:");
    expect([...root.querySelectorAll("button.stain-word")].map((w) => w.textContent).join(" ")).toBe("booking ref HF-2291-ZQ81-PLM on 10.12.2026");
    expect([...root.querySelectorAll("button.stain-word")].some((w) => w.hasAttribute("aria-label"))).toBe(false);
  });
});
