// @vitest-environment happy-dom
// Consolidated Agent Stain UI suite (sheet, card, diff, cut, routing, search, output) using stainCardHarness.
import { readStepOutput } from "../src/core/output-spill";
import { STAIN_CARRY_KEY, type CarriedStain } from "../src/core/stain-carry";
import { abaCheck, abaValid, asciiNumber, cardGroups, cardNumbersIn, digitsHidden, digitsMasked, luhn, numberDigits, numberKind, numberMasked, numbersMasked, routingNumbersIn } from "../src/core/stain-number";
import { VOUCH_ARM_MS, sourceWords } from "../src/core/stain-wash";
import { titleFrom } from "../src/core/store";
import type { KvStore, Run, Step, StepDiff } from "../src/core/types";
import { RequestCard, inputHint, inputPreview } from "../src/ui/AskCard";
import { ChangesPane } from "../src/ui/ChangesPane";
import { DiffView, diffRows, rowsMasked, unifiedLineMasked } from "../src/ui/DiffView";
import { RunView } from "../src/ui/RunView";
import { StainKept, keptKind, keptShown, keptSpoken } from "../src/ui/StainKeptList";
import { stainShown, stainSpoken, vouchWordsShown } from "../src/ui/StainValues";
import { StainWritten, writtenMatches, writtenShown } from "../src/ui/StainWritten";
import { Controller, type UiState } from "../src/ui/controller";
import { haltedSummary } from "../src/ui/halted";
import { NumbersMasked, cutNumberAt, linesMasked, piecesMasked, shownMasked, stepTitleMasked, titleMasked } from "../src/ui/numbersShown";
import { liveLine } from "../src/ui/panel/Thread";
import { StepRow, StepsBlock, SubagentCard, namedMasked } from "../src/ui/parts";
import { OUTPUT_PAGE_CHARS, OutputViewer } from "../src/ui/run/OutputViewer";
import type { StainKeptEntry } from "../src/ui/stainKept";
import { threadCardOf } from "../src/ui/threadCard";
import { Sheet } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useStainCardEnv, must, makeStainStub, everythingIn as everything } from "./stainCardHarness";

const env = useStainCardEnv();
describe("Stain · sheet", () => {
  /** One test card number (Luhn-valid) in every way a page or a person may separate its digits. */
  const CARDS = [
    "4242424242424242",
    "4242 4242 4242 4242",
    "4242-4242-4242-4242",
    "4242.4242.4242.4242",
    "4242/4242/4242/4242",
    "4242_4242_4242_4242",
    "4242 4242-4242.4242",
    "4242/4242 4242_4242",
    "4242 - 4242 - 4242 - 4242",
    "4242 4242 4242 4242",
    "4242–4242–4242–4242",
    "４２４２．４２４２．４２４２．４２４２",
    "４２４２／４２４２／４２４２／４２４２",
    "٤٢٤٢ ٤٢٤٢ ٤٢٤٢ ٤٢٤٢",
  ];

  describe("one rule for card and routing numbers (Labs: Stain)", () => {
    it("reads 13 to 19 digits that pass the Luhn check as a card number, however their digits are separated", () => {
      for (const v of CARDS) expect(numberKind(v), v).toBe("card");
      for (const v of ["3782.822463.10005", "3782/822463/10005", "4222222222222", "4000.0000.0000.0000.006", "  5555_5555_5555_4444  "]) {
        expect(numberKind(v), v).toBe("card");
      }
      expect(numberDigits("４２４２．４２４２．４２４２．４２４２")).toBe("4242424242424242");
      expect(numberDigits("٤٢٤٢ ٤٢٤٢")).toBe("42424242");
      expect(asciiNumber("4242 4242")).toBe("4242 4242");
      expect(luhn("4242424242424242")).toBe(true);
      expect(luhn("4242424242424241")).toBe(false);
    });

    it("reads nine digits that pass the ABA check, in one or in three groups of three, and a sort code, as a routing number", () => {
      for (const v of ["021000021", "021 000 021", "021-000-021", "021.000.021", "021/000/021", "021_000_021", "021.000-021", "０２１．０００．０２１", "12-34-56"]) {
        expect(numberKind(v), v).toBe("routing");
      }
      expect(abaCheck("021000021")).toBe(true);
      expect(abaCheck("021000022")).toBe(false);
      // the check fails, or nine digits in another grouping
      for (const v of ["021000022", "021.000.022", "0210-00021", "02.1000.021"]) expect(numberKind(v), v).toBeUndefined();
    });

    it("leaves dates, times, phone numbers, version strings, addresses, amounts and failing numbers as they are", () => {
      for (const v of [
        "4242.4242.4242.4241", "4242/4242/4242/4243", "4242_4242_4242_4241",
        "424242424242", "42424242424242424242",
        "1.2.3.4", "10.0.0.1", "192.168.1.1", "1.2.3.4.5.6.7.8.9.10", "v1.2.3", "2.0.0-rc1",
        "2026-12-10", "10/12/2026", "10.12.2026", "2026-12-10 10:12", "12/28",
        "+44 20 7946 0958", "(415) 555-0132", "415-555-0132", "+1 415 555 0132 4242",
        "refunds@harbourferries.example", "https://pay.example/4242424242424242", "EUR 4242.42", "€22",
        "HF-2291-ZQ81-PLM", "4242.4242.4242.4242abc", "x4242424242424242", "",
      ]) {
        expect(numberKind(v), v).toBeUndefined();
      }
    });

    it("keptKind still reads the host's masks, and keptShown shows a card or routing number by its kind and last digits only", () => {
      expect(keptKind("•••• 4242")).toBe("card");
      expect(keptKind("•••••• 021")).toBe("routing");
      expect(keptKind("••-34-56")).toBe("routing");
      for (const v of CARDS) {
        expect(keptKind(v), v).toBe("card");
        expect(keptShown(v), v).toBe("Card number ending 4242");
        expect(writtenShown(v), v).toBe("Card number ending 4242");
        expect(keptSpoken({ value: v, origin: "cards.example" })).toBe("a card number from cards.example");
        expect(stainSpoken({ value: v, origin: "cards.example" })).toBe("a card number from cards.example");
      }
      expect(keptShown("021/000/021")).toBe("Routing number ending 021");
      expect(keptShown("10.12.2026")).toBe("10.12.2026");
      expect(keptShown("refunds@harbourferries.example")).toBe("refunds@harbourferries.example");
    });

    it("never finds a card or routing number by a digit, however it was written; only by its site and kind", () => {
      for (const v of [...CARDS, "3782/822463/10005"]) {
        const row = { value: v, origin: "cards.example" };
        expect(writtenMatches(row, "card number"), v).toBe(true);
        expect(writtenMatches(row, "cards.example"), v).toBe(true);
        for (const w of ["4242", "4242.4242", "4242/4242", "4242_4242", "4242424242424242", "ending 4242", "10005", "42"]) {
          expect(writtenMatches(row, w), `${v} by ${w}`).toBe(false);
        }
      }
      const routing = { value: "021.000.021", origin: "bank.example" };
      expect(writtenMatches(routing, "routing numbers")).toBe(true);
      for (const w of ["021", "021.000", "000.021", "021000021"]) expect(writtenMatches(routing, w)).toBe(false);
      // a date is still found by its digits
      expect(writtenMatches({ value: "10.12.2026", origin: "ferries.example" }, "2026")).toBe(true);
    });
  });

  // ---------------------------------------------------------------- the two lists in the memory sheet

  const NOW = Date.now();
  const carried = (value: string, i: number, origin = "cards.example"): CarriedStain => ({ value, origin, via: "Notes", workspace: "test", at: NOW - (i + 1) * 60_000 });
  const settle = async () => { for (let i = 0; i < 5; i++) await act(() => new Promise<void>((r) => setTimeout(r, 0))); };

  async function written(kept: CarriedStain[], on = true) {
    const s = makeStainStub({ labsStain: on });
    s.data.set(STAIN_CARRY_KEY, kept);
    const c = new Controller(s as never, env.init);
    env.controllers.push(c);
    await c.load();
    await act(() => render(<Sheet title="Memory" onClose={() => undefined}><StainWritten c={c} /></Sheet>, env.root));
    await settle();
  }
  const type = async (words: string) => {
    const input = env.root.querySelector<HTMLInputElement>("[data-stain-written-find] input");
    if (!input) throw new Error("no find box");
    input.value = words;
    await act(() => { input.dispatchEvent(new Event("input", { bubbles: true })); });
    await settle();
  };
  const found = () => env.root.querySelector("[data-stain-written-found]")?.textContent?.trim() ?? "";
  /** Every word and name on the page: text, titles and accessible names. */
  const everything = () => [env.root.textContent ?? "", ...[...env.root.querySelectorAll("[title],[aria-label]")].flatMap((e) => [e.getAttribute("title") ?? "", e.getAttribute("aria-label") ?? ""])].join("\n");

  describe("a card number however written, in the memory sheet (Labs: Stain)", () => {
    // Nine values, so the find box shows: card numbers written five ways, a routing number with slashes, a date, a phone, an address.
    const KEPT = [
      carried("4242.4242.4242.4242", 0),
      carried("5555/5555/5555/4444", 1),
      carried("3782_822463_10005", 2),
      carried("4000 0000-0000.0002", 3),
      carried("6011111111111117", 4),
      carried("021/000/021", 5, "bank.example"),
      carried("10.12.2026", 6, "ferries.example"),
      carried("+44 20 7946 0958", 7, "ferries.example"),
      carried("refunds@harbourferries.example", 8, "harbourferries.example"),
    ];

    it("lists each card by its kind and last four, the routing number by its last three, never in full, and the rest as written", async () => {
      await written(KEPT);
      const toggle = [...env.root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Show them");
      if (toggle) await act(() => toggle.click());
      await settle();
      const rows = [...env.root.querySelectorAll("ul.mem-list > li .mem-text")].map((li) => li.firstChild?.textContent?.trim());
      expect(rows).toEqual([
        "Card number ending 4242", "Card number ending 4444", "Card number ending 0005", "Card number ending 0002", "Card number ending 1117",
        "Routing number ending 021", "10.12.2026", "+44 20 7946 0958", "refunds@harbourferries.example",
      ]);
      const all = everything();
      for (const full of ["4242.4242", "5555/5555", "3782_8224", "0000-0000", "6011111111111117", "021/000", "021000021"]) expect(all).not.toContain(full);
      const forgets = [...env.root.querySelectorAll<HTMLButtonElement>("ul.mem-list > li > button")].map((b) => b.getAttribute("aria-label"));
      expect(forgets.slice(0, 6)).toEqual([
        ...Array(5).fill("Forget a card number from cards.example"), "Forget a routing number from bank.example",
      ]);
    });

    it("finds no card by its digits however typed, finds the cards by their kind with only their masks, and a date still by its digits", async () => {
      await written(KEPT);
      for (const w of ["4242", "4242.4242", "5555/5555", "822463", "0002", "1117", "021/000"]) {
        await type(w);
        expect(found(), w).toBe(`No value here matches “${w}”. Clear the search to see all 9.`);
        expect(env.root.querySelectorAll("ul.mem-list > li")).toHaveLength(0);
      }
      await type("card number");
      expect(found()).toBe("5 of 9 match.");
      expect([...env.root.querySelectorAll("ul.mem-list > li .mem-text")].map((li) => li.firstChild?.textContent?.trim())).toEqual([
        "Card number ending 4242", "Card number ending 4444", "Card number ending 0005", "Card number ending 0002", "Card number ending 1117",
      ]);
      expect(everything()).not.toContain("4242.4242");
      await type("2026");
      expect(found()).toBe("1 of 9 match.");
    });

    it("shows nothing with the lab off", async () => {
      await written(KEPT, false);
      expect(env.root.querySelector("ul.mem-list")).toBeNull();
      expect(everything()).not.toContain("4242");
    });
  });

  describe("a card number however written, in Washes and vouches you pressed (Labs: Stain)", () => {
    const DAY = 86_400_000;
    const entry = (value: string, origin: string, at: number): StainKeptEntry => ({
      key: value.toLowerCase(), value, origin, how: "vouch", said: "checked", at: Date.now() - at, until: Date.now() - at + DAY,
      runId: "r1", conversationId: "conv_1", workspace: "ws",
    });
    const fake = (entries: StainKeptEntry[]) => ({
      mini: { settings: { labsStain: true }, context: { workspace: "ws" } },
      stainKeptList: () => entries,
      takeBackStain: () => false,
      takeBackAllStain: () => undefined,
    }) as unknown as Controller;

    it("shows a card or routing number by its kind and last digits, in its text and its title, and the rest as written", async () => {
      const list = [
        entry("4242.4242.4242.4242", "cards.example", 1_000),
        entry("4242/4242/4242/4242", "cards.example", 2_000),
        entry("021.000.021", "bank.example", 3_000),
        entry("refunds@ferries.example", "ferries.example", 4_000),
      ];
      await act(() => render(<StainKept c={fake(list)} />, env.root));
      const vals = [...env.root.querySelectorAll("code.stain-val")];
      expect(vals.map((v) => v.textContent)).toEqual(["Card number ending 4242", "Card number ending 4242", "Routing number ending 021", "refunds@ferries.example"]);
      expect(vals.map((v) => v.getAttribute("title"))).toEqual(["Card number ending 4242", "Card number ending 4242", "Routing number ending 021", "refunds@ferries.example"]);
      expect([...env.root.querySelectorAll("button.stain-take-back")].map((b) => b.getAttribute("aria-label"))).toEqual([
        "Take back: mark a card number from cards.example again",
        "Take back: mark a card number from cards.example again",
        "Take back: mark a routing number from bank.example again",
        "Take back: mark refunds@ferries.example from ferries.example again",
      ]);
      const all = everything();
      for (const full of ["4242.4242", "4242/4242", "021.000"]) expect(all).not.toContain(full);
    });
  });

  // ---------------------------------------------------------------- round two hundred and fifteen: the rule in free text

  /** The card numbers `cardNumbersIn` finds in a text, as written there. */
  const spans = (text: string) => cardNumbersIn(text).map((s) => text.slice(s.index, s.end));

  describe("the same rule in free text (round two hundred and fifteen)", () => {
    it("finds a card number however its digits are separated, inside a sentence, by its place in the text as given", () => {
      // One separator between two groups, as text writes them ("4242 - 4242 - …" is a whole value's spacing, not text's).
      for (const v of CARDS.filter((x) => !x.includes(" - "))) {
        const text = `Pay with ${v} by Friday.`;
        expect(cardNumbersIn(text), v).toEqual([{ index: 9, end: 9 + v.length }]);
      }
      expect(spans("Card 4242.4242.4242.4242 12/28, thanks")).toEqual(["4242.4242.4242.4242"]);
      expect(spans("Ref 12 4242/4242/4242/4242.")).toEqual(["4242/4242/4242/4242"]);
      expect(spans("3782.822463.10005 and 5555_5555_5555_4444")).toEqual(["3782.822463.10005", "5555_5555_5555_4444"]);
      expect(spans("pay\u00a04000.0000.0000.0000.006 now")).toEqual(["4000.0000.0000.0000.006"]);
      expect(cardGroups([4, 4, 4, 4])).toBe(true);
      expect(cardGroups([4, 6, 5])).toBe(true);
      expect(cardGroups([16])).toBe(true);
      expect(cardGroups([4, 2, 2])).toBe(false);
    });

    it("leaves dates, times, phone numbers, addresses, versions, amounts, failing numbers and longer runs alone", () => {
      for (const text of [
        "On 2026-12-10 and 2026-12-11 at 10:30.", "between 10/12/2026 11/12/2026 and 12/12/2026", "10.12.2026 11.12.2026 12.12.2026",
        "Call +44 20 7946 0958 or 415-555-0132 or (415) 555-0132.", "hosts 192.168.1.1 10.0.0.1 172.16.0.1", "version 10.0.19045.4291 and 1.2.3.4",
        "4242.4242.4242.4241", "4242/4242/4242/4243", "12.4242.4242.4242.4242", "EUR 4242.42 and 4242.43", "/files/2024/12/10/4242.pdf",
        "order 1234.5678 is not a card", "4242.4242\n4242.4242", "",
      ]) {
        expect(cardNumbersIn(text), text).toEqual([]);
      }
    });
  });

  describe("a card number however written, on the Agent's request card (Labs: Stain)", () => {
    const card = (value: string): Step => ({
      id: "s1", kind: "tool", action: "pay.send.v1", title: "Pay · cards", status: "waiting", startedAt: 1_000, risk: "send_publish", request: "req_1",
      input: { amount: "22" },
      stain: {
        flag: "stained", from: ["cards.example"], to: "pay.example", text: "Has text from cards.example that would be sent to pay.example.",
        fields: ["card", "to"], values: [value, "refunds@cards.example"],
        items: [
          { origin: "cards.example", value, field: "card" },
          { origin: "cards.example", value: "refunds@cards.example", field: "to" },
        ],
      },
    }) as Step;
    const run = (step: Step): Run => ({
      id: "r1", conversationId: "conv_1", title: "Pay", prompt: "Pay the ferry", status: "running", startedAt: 900, mode: "ask", research: false,
      maxSteps: 25, steps: [step], segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui",
    });
    const shown = async (value: string, on = true) => {
      const step = card(value);
      const c = new Controller(makeStainStub({ labsStain: on }) as never, env.init);
      env.controllers.push(c);
      await c.load();
      c.set({ runs: { r1: run(step) } });
      await act(() => render(<RequestCard step={step} c={c} runId="r1" />, env.root));
      await settle();
      return env.root.querySelector(".stain-values");
    };

    it("shows a card or routing number in a stained value by its kind and last digits, however the call separates them", async () => {
      for (const v of ["4242 4242 4242 4242", "4242.4242.4242.4242", "4242/4242/4242/4242", "4242_4242_4242_4242", "4242 4242-4242.4242", "４２４２．４２４２．４２４２．４２４２"]) {
        const box = await shown(v);
        const vals = [...(box?.querySelectorAll("code.stain-val") ?? [])];
        expect(vals.map((x) => x.textContent), v).toEqual(["Card number ending 4242", "refunds@cards.example"]);
        expect(vals.map((x) => x.getAttribute("title")), v).toEqual(["Card number ending 4242", "refunds@cards.example"]);
        const words = [box?.textContent ?? "", ...[...(box?.querySelectorAll("[title],[aria-label]") ?? [])].flatMap((e) => [e.getAttribute("title") ?? "", e.getAttribute("aria-label") ?? ""])].join("\n");
        expect(words, v).not.toContain(v);
        expect(words, v).not.toContain("4242424242424242");
        await act(() => render(null, env.root));
      }
      const routing = await shown("021/000/021");
      expect(routing?.querySelector("code.stain-val")?.textContent).toBe("Routing number ending 021");
    });

    it("shows any other value as the call carries it, and nothing with the lab off", async () => {
      expect((await shown("10.12.2026"))?.querySelector("code.stain-val")?.textContent).toBe("10.12.2026");
      await act(() => render(null, env.root));
      expect(await shown("4242.4242.4242.4242", false)).toBeNull();
    });
  });
});

describe("Stain · card", () => {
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

  const settle = async () => { for (let i = 0; i < 5; i++) await act(() => new Promise<void>((r) => setTimeout(r, 0))); };
  /** Every word and name on the card: text, titles and accessible names. */
  const everything = () => [env.root.textContent ?? "", ...[...env.root.querySelectorAll("[title],[aria-label]")].flatMap((e) => [e.getAttribute("title") ?? "", e.getAttribute("aria-label") ?? ""])].join("\n");
  const buttons = () => [...env.root.querySelectorAll<HTMLButtonElement>("button")];
  const byText = (t: string) => buttons().find((b) => b.textContent?.trim() === t);
  const run = (step: Step): Run => ({
    id: "r1", conversationId: "conv_1", title: "Pay", prompt: "Pay the ferry", status: "running", startedAt: 900, mode: "ask", research: false,
    maxSteps: 25, steps: [step], segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui",
  });
  async function shown(step: Step, on: boolean) {
    const c = new Controller(makeStainStub({ labsStain: on }) as never, env.init);
    env.controllers.push(c);
    await c.load();
    c.set({ runs: { r1: run(step) } });
    await act(() => render(<RequestCard step={step} c={c} runId="r1" />, env.root));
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
        const preview = [...must(env.root.querySelector("pre.req-preview"), "preview").querySelectorAll(".req-field")].map((f) => f.textContent).join("\n");
        expect(preview, String(on)).toBe("Text: Card •••• 4242 exp 12/28\nCard: •••• 4242\nNote: or •••• 4242\nRouting: •••••• 021\nDate: 10.12.2026");
        const all = everything();
        expect(all).toContain("Pay •••• 4242");
        for (const full of ["4242 4242", "4242.4242", "4242/4242", "4242 - 4242", "021_000", "4242424242424242"]) expect(all, `${on} ${full}`).not.toContain(full);
        // the step, and so the call, still carries what the model wrote
        expect(must(must(c.state.runs.r1, "run").steps[0], "step").input).toEqual(step().input);
        expect(must(must(c.state.runs.r1, "run").steps[0], "step").title).toBe("Pay 4242 4242 4242 4242 · cards");
        await act(() => render(null, env.root));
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
      const panel = must(env.root.querySelector(".stain-vouch"), "vouch panel");
      expect(panel.querySelector("span")?.textContent).toBe("Find the card number ending 4242 in the text from cards.example:");
      const words = [...env.root.querySelectorAll<HTMLButtonElement>("button.stain-word")];
      expect(words.map((w) => w.textContent)).toEqual(vouchWordsShown(sourceWords(PAGE), PAGE.text));
      expect(words.map((w) => w.getAttribute("aria-label")).filter(Boolean)).toEqual(["hidden digits 4242", "hidden digits", "hidden digits", "hidden digits"]);
      const all = everything();
      for (const full of ["4242.4242", "4000", "4242424242424242"]) expect(all, full).not.toContain(full);
      // the hidden word is still the value's: ticking it is the exact text, and the vouch keeps the value as the page wrote it
      await act(() => new Promise((r) => setTimeout(r, VOUCH_ARM_MS + 50)));
      await act(() => must(words[3], "the card's word").click());
      expect(env.root.querySelector(".stain-pick")?.textContent).toBe("That is the exact text from cards.example.");
      await act(() => must(byText("I checked this"), "I checked this").click());
      expect(c.stainRecord("r1")?.entries.map((e) => [e.how, e.value])).toEqual([["vouch", "4242.4242.4242.4242"]]);
      expect(must(must(c.state.runs.r1, "run").steps[0], "step").input).toEqual({ card: "4242.4242.4242.4242" });
    });

    it("takes a drag across the hidden words as the words it covers", async () => {
      const page = { before: "Pay with", text: "4242 4242 4242 4242", after: "today" };
      await shown(stained(page.text, page), true);
      await act(() => must(byText("Vouch…"), "Vouch…").click());
      const words = [...env.root.querySelectorAll<HTMLButtonElement>("button.stain-word")];
      expect(words.map((w) => w.textContent)).toEqual(["Pay", "with", "••••", "••••", "••••", "4242", "today"]);
      const sel = must(window.getSelection(), "selection");
      const range = document.createRange();
      range.setStart(must(words[2]?.firstChild, "first hidden word"), 0);
      range.setEnd(must(words[5]?.firstChild, "last word"), 4);
      sel.removeAllRanges();
      sel.addRange(range);
      expect(sel.toString()).toContain("••••");
      await act(() => { must(env.root.querySelector(".stain-src"), "page text").dispatchEvent(new MouseEvent("mouseup", { bubbles: true })); });
      expect(env.root.querySelector(".stain-pick")?.textContent).toBe("That is the exact text from cards.example.");
      expect(words.slice(2, 6).every((w) => w.getAttribute("aria-pressed") === "true")).toBe(true);
      // a drag that covers a word more is not the value
      range.setStart(must(words[1]?.firstChild, "with"), 0);
      sel.removeAllRanges();
      sel.addRange(range);
      await act(() => { must(env.root.querySelector(".stain-src"), "page text").dispatchEvent(new MouseEvent("mouseup", { bubbles: true })); });
      expect(env.root.querySelector(".stain-pick")?.textContent).toBe("That is not the exact text on the card yet.");
    });

    it("shows any other value's Find line and words as written", async () => {
      const page = { before: "booking ref", text: "HF-2291-ZQ81-PLM", after: "on 10.12.2026" };
      await shown(stained("HF-2291-ZQ81-PLM", page), true);
      await act(() => must(byText("Vouch…"), "Vouch…").click());
      expect(env.root.querySelector(".stain-vouch span")?.textContent).toBe("Find HF-2291-ZQ81-PLM in the text from cards.example:");
      expect([...env.root.querySelectorAll("button.stain-word")].map((w) => w.textContent).join(" ")).toBe("booking ref HF-2291-ZQ81-PLM on 10.12.2026");
      expect([...env.root.querySelectorAll("button.stain-word")].some((w) => w.hasAttribute("aria-label"))).toBe(false);
    });
  });
});

describe("Stain · diff", () => {
  describe("digitsMasked: a line with its numbers' digits hidden in place", () => {
    it("hides every digit of a card number but its last four, keeping the line's length", () => {
      for (const [line, want] of [
        ["card: 4242 4242 4242 4242", "card: •••• •••• •••• 4242"],
        ["card: 4242.4242.4242.4242, exp 12/28", "card: ••••.••••.••••.4242, exp 12/28"],
        ["  note = \"Pay 4242 - 4242 - 4242 - 4242 by 10.12.2026\"", "  note = \"Pay •••• - •••• - •••• - 4242 by 10.12.2026\""],
        ["4242/4242/4242/4242", "••••/••••/••••/4242"],
        ["3782 822463 10005", "•••• •••••• •0005"],
      ] as const) {
        expect(digitsMasked(line), line).toBe(want);
        expect(digitsMasked(line).length, line).toBe(line.length);
      }
    });

    it("hides a line that is a whole routing number but its last three, white space kept", () => {
      expect(digitsMasked("021000021")).toBe("••••••021");
      expect(digitsMasked("  021/000/021 ")).toBe("  •••/•••/021 ");
      // a whole line that is a card number in groups no card is printed in, which only the whole value's reading finds
      expect(digitsMasked("42424-24242-42424-242")).toBe("•••••-•••••-••••4-242");
    });

    it("leaves dates, phones, addresses, versions, amounts and failing numbers alone", () => {
      for (const line of ["date: 10.12.2026", "+44 20 7946 0958", "192.168.1.1", "version 10.0.19045.4291", "EUR 4242.42",
        "4242 4242 4242 4241", "const x = 1;", "", "   "]) {
        expect(digitsMasked(line), line).toBe(line);
      }
      // round two hundred and twenty-four: a labelled routing number inside other words is masked by its last three
      expect(digitsMasked("routing 021000021")).toBe("routing ••••••021");
    });
  });

  describe("the diff's rows as the request card shows them", () => {
    const unified = [
      "--- a/pay/4242424242424242.json", "+++ b/pay/4242424242424242.json",
      "@@ -1,3 +1,4 @@", " {", "-  \"card\": \"4242 4242 4242 4242\",", "+  \"card\": \"5555.5555.5555.4444\",", "+  \"routing\": \"x\",",
      "021000021", "\\ No newline at end of file",
    ].join("\n");

    it("masks the text of every row but a hunk header, and keeps the rows, their kinds and line numbers", () => {
      const rows = diffRows({ path: "pay.json", unified });
      const shown = rowsMasked(rows);
      expect(shown.length).toBe(rows.length);
      expect(shown.map((r) => [r.kind, r.oldNo, r.newNo])).toEqual(rows.map((r) => [r.kind, r.oldNo, r.newNo]));
      expect(shown.map((r) => r.text)).toEqual(["@@ -1,3 +1,4 @@", "{", "  \"card\": \"•••• •••• •••• 4242\",", "  \"card\": \"••••.••••.••••.4444\",", "  \"routing\": \"x\",", "••••••021", "No newline at end of file"]);
      expect(shown.map((r) => r.text.length)).toEqual(rows.map((r) => r.text.length));
      // the rows given are not changed
      expect(rows.map((r) => r.text)).toContain("  \"card\": \"4242 4242 4242 4242\",");
    });

    it("masks a copied line after its sign", () => {
      expect(unifiedLineMasked("+021000021")).toBe("+••••••021");
      expect(unifiedLineMasked("-card 4242424242424242")).toBe("-card ••••••••••••4242");
      expect(unifiedLineMasked(" 10.12.2026")).toBe(" 10.12.2026");
      expect(unifiedLineMasked("@@ -1,3 +1,4 @@")).toBe("@@ -1,3 +1,4 @@");
    });
  });

  // ---------------------------------------------------------------- in a real DOM

  let copied: string[] = [];
  beforeEach(() => {
    copied = [];
    vi.spyOn(navigator.clipboard, "writeText").mockImplementation(async (t: string) => { copied.push(t); });
  });
  const settle = async () => { for (let i = 0; i < 5; i++) await act(() => new Promise<void>((r) => setTimeout(r, 0))); };
  /** Every word and name shown: text, titles and accessible names. */
  const everything = () => [env.root.textContent ?? "", ...[...env.root.querySelectorAll("[title],[aria-label]")].flatMap((e) => [e.getAttribute("title") ?? "", e.getAttribute("aria-label") ?? ""])].join("\n");
  const FULL = ["4242 4242", "4242.4242", "4242424242424242", "5555/5555", "021000021", "021 000"];

  const DIFF: StepDiff = {
    path: "billing/4242424242424242/pay.json", title: "Card 4242.4242.4242.4242", additions: 3, deletions: 1,
    unified: [
      "@@ -1,3 +1,5 @@", " {", "-  \"card\": \"4242 4242 4242 4242\",", "+  \"card\": \"5555/5555/5555/4444\",", "+021 000 021",
      "+  \"note\": \"due 10.12.2026\",", "   \"name\": \"Ferry\"", " }",
    ].join("\n"),
  };
  const run = (step: Step): Run => ({
    id: "r1", conversationId: "conv_1", title: "Pay", prompt: "Pay the ferry", status: "running", startedAt: 900, mode: "ask", research: false,
    maxSteps: 25, steps: [step], segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui",
  });
  const writeStep = (): Step => ({
    id: "s1", kind: "tool", action: "files.write.v1", title: "Write pay.json", status: "waiting", startedAt: 1_000, risk: "write_local", request: "req_1",
    input: { path: DIFF.path, content: "{}" }, diff: structuredClone(DIFF),
  }) as Step;

  describe("the request card's diff (round two hundred and twenty-one)", () => {
    it("shows every line, name, title and accessible name masked, with the lab off as on, rows aligned, and the call unchanged", async () => {
      for (const on of [false, true]) {
        const c = new Controller(makeStainStub({ labsStain: on }) as never, env.init);
        env.controllers.push(c);
        await c.load();
        const step = writeStep();
        c.set({ runs: { r1: run(step) } });
        await act(() => render(<RequestCard step={step} c={c} runId="r1" />, env.root));
        await settle();
        const diff = must(env.root.querySelector(".diff"), "diff");
        const rows = [...diff.querySelectorAll("tr.diff-row")];
        // the same rows as the diff, each with its line numbers
        expect(rows.length, String(on)).toBe(diffRows(DIFF).length);
        const cells = rows.map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent));
        expect(cells[2], String(on)).toEqual(["2", "", "−removed   \"card\": \"•••• •••• •••• 4242\","]);
        expect(cells[3], String(on)).toEqual(["", "2", "+added   \"card\": \"••••/••••/••••/4444\","]);
        expect(cells[4], String(on)).toEqual(["", "3", "+added ••• ••• 021"]);
        expect(cells[5], String(on)).toEqual(["", "4", "+added   \"note\": \"due 10.12.2026\","]);
        expect(must(diff.querySelector(".diff-path"), "path").textContent).toBe("Card •••• 4242 · billing/•••• 4242/pay.json");
        expect(diff.getAttribute("aria-label")).toBe("Changes to Card •••• 4242: 3 added, 1 removed");
        const all = everything();
        for (const full of FULL) expect(all, `${on} ${full}`).not.toContain(full);
        // Copy copies what is shown
        await act(() => must(diff.querySelector<HTMLButtonElement>("button[aria-label='Copy diff']"), "Copy diff").click());
        await settle();
        expect(copied.length, String(on)).toBe(1);
        const text = must(copied[0], "copied");
        expect(text.split("\n").length).toBe(DIFF.unified.split("\n").length);
        expect(text).toContain("-  \"card\": \"•••• •••• •••• 4242\",");
        expect(text).toContain("\n+••• ••• 021\n");
        for (const full of FULL) expect(text, full).not.toContain(full);
        copied = [];
        // the step, and so the call, still carries what it would write
        const s = must(must(c.state.runs.r1, "run").steps[0], "step");
        expect(s.diff).toEqual(DIFF);
        expect(s.input).toEqual({ path: DIFF.path, content: "{}" });
        await act(() => render(null, env.root));
      }
    });

    it("opens the file in the Editor by its real path", async () => {
      const opened: [string, number | undefined][] = [];
      await act(() => render(<DiffView diff={DIFF} maskNumbers onOpenInEditor={(p, l) => opened.push([p, l])} />, env.root));
      const open = must(env.root.querySelector<HTMLButtonElement>("button[aria-label^='Open ']"), "Open in Editor");
      expect(open.getAttribute("aria-label")).toBe("Open Card •••• 4242 in Editor");
      await act(() => open.click());
      expect(opened).toEqual([[DIFF.path, 1]]);
    });

    it("is shown as written anywhere it is not asked to mask", async () => {
      await act(() => render(<DiffView diff={DIFF} />, env.root));
      expect(env.root.textContent).toContain("\"card\": \"4242 4242 4242 4242\"");
      expect(must(env.root.querySelector(".diff-path"), "path").getAttribute("title")).toBe(DIFF.path);
    });
  });
});

describe("Stain · cut", () => {
  /** The titles as the engine writes them (core/loop.ts `execDelegate`, `execDelegateParallel`, the hand-off). */
  const delegated = (task: string, label = "Helper") => `${label} · ${task.replace(/\s+/g, " ").slice(0, 70)}`;
  const parallel = (task: string) => task.replace(/\s+/g, " ").slice(0, 70);
  const handedTo = (task: string) => `Handed to Ops bot · ${task.replace(/\s+/g, " ").slice(0, 60)}`;

  const CARD = "Book the ferry for the two of us on Saturday, paying by card 4242 4242 4242 4242 and send me the receipt";
  const DOTTED = "Book the ferry for the two of us on Saturday, paying by card 4242.4242.4242.4242 and send me the receipt";
  const ROUTING = "Wire the deposit for the cabin to the bank account at routing 021000021 today please";
  const DATE = "Book the ferry for the two of us on Saturday the 10th, order 2026-12-10-4471 and send me the receipt";
  const WHOLE = "Pay card 4242 4242 4242 4242 for the ferry on Saturday and then send me the receipt by mail";

  /** Every first part of a number the engine's cut left, none of which may be shown where numbers are masked. */
  const CUT = ["4242 4242", "4242.4242", "02100002", "021000021"];
  const noneShown = (text: string, what: string) => {
    for (const part of CUT) expect(text, `${what}: ${part}`).not.toContain(part);
  };

  const delegateStep = (task: string, o: Partial<Step> = {}): Step => ({
    id: "d1", kind: "tool", action: "agent.delegate.v1", virtual: "delegate", title: delegated(task), status: "ok", startedAt: 1, endedAt: 2,
    input: { task, mode: "read", maxSteps: 10 }, ...o,
  });

  describe("the engine's cut", () => {
    it("leaves the first part of a number the shared rule no longer finds", () => {
      expect(delegated(CARD)).toBe("Helper · Book the ferry for the two of us on Saturday, paying by card 4242 4242");
      expect(shownMasked(delegated(CARD))).toBe(delegated(CARD));
      expect(delegated(ROUTING)).toMatch(/routing 02100002$/);
    });
  });

  describe("cutNumberAt and titleMasked", () => {
    it("hide the digits a cut card number left and close the title", () => {
      const title = delegated(CARD);
      expect(cutNumberAt(title, CARD)).toBe(title.indexOf("4242"));
      expect(titleMasked(title, CARD)).toBe("Helper · Book the ferry for the two of us on Saturday, paying by card •••• ••••…");
      expect(titleMasked(delegated(DOTTED), DOTTED)).toBe("Helper · Book the ferry for the two of us on Saturday, paying by card ••••.••••…");
    });

    it("hide a labelled routing number the cut ran through", () => {
      expect(titleMasked(delegated(ROUTING), ROUTING)).toBe("Helper · Wire the deposit for the cabin to the bank account at routing ••••••••…");
    });

    it("read a role's label, a parallel task with no label and a hand-off the same way", () => {
      expect(titleMasked(delegated(CARD, "Explore"), CARD)).toBe("Explore · Book the ferry for the two of us on Saturday, paying by card •••• ••••…");
      expect(titleMasked(parallel(CARD), CARD)).toBe("Book the ferry for the two of us on Saturday, paying by card •••• ••••…");
      const pay = "Pay the ferry for Saturday with the company card 4242 4242 4242 4242 please";
      expect(handedTo(pay)).toMatch(/card 4242 4242 4$/);
      expect(titleMasked(handedTo(pay), pay)).toBe("Handed to Ops bot · Pay the ferry for Saturday with the company card •••• •••• •…");
    });

    it("hide the number in a sub-agent's run title cut on a word", () => {
      const task = "Pay the ferry for Saturday with the company card 4242 4242 4242 4242 and send the receipt.";
      expect(titleFrom(task)).toBe("Pay the ferry for Saturday with the company card 4242…");
      expect(titleMasked(titleFrom(task), task)).toBe("Pay the ferry for Saturday with the company card ••••…");
      // The task as the step's input keeps it, with white space the engine folds.
      expect(titleMasked(titleFrom(`  ${task.replace("ferry for", "ferry\nfor")}`), `  ${task.replace("ferry for", "ferry\nfor")}`)).toBe("Pay the ferry for Saturday with the company card ••••…");
    });

    it("leave a date, an order number, a title that was not cut and a number the cut left whole as before", () => {
      expect(cutNumberAt(delegated(DATE), DATE)).toBe(-1);
      expect(titleMasked(delegated(DATE), DATE)).toBe(delegated(DATE));
      expect(titleMasked(delegated(WHOLE), WHOLE)).toBe("Helper · Pay card •••• 4242 for the ferry on Saturday and then send m");
      const short = "Pay card 4242 4242 4242 4242";
      expect(titleMasked(delegated(short), short)).toBe("Helper · Pay card •••• 4242");
      // Cut right after a whole number: the rule finds it in the title, as before.
      const exact = "Book the ferry for us on Saturday and pay by card: 4242 4242 4242 4242 and send the receipt";
      expect(delegated(exact)).toMatch(/card: 4242 4242 4242 4242$/);
      expect(titleMasked(delegated(exact), exact)).toBe("Helper · Book the ferry for us on Saturday and pay by card: •••• 4242");
      expect(titleMasked("Pay card 4242 4242", undefined)).toBe("Pay card 4242 4242");
      expect(titleMasked("Read the notes", CARD)).toBe("Read the notes");
    });

    it("change nothing given", () => {
      const step = delegateStep(CARD);
      const before = structuredClone(step);
      expect(stepTitleMasked(step)).toMatch(/card •••• ••••…$/);
      expect(namedMasked(step).title).toMatch(/card •••• ••••…$/);
      expect(step).toEqual(before);
    });

    it("only for a sub-agent's or a hand-off's step", () => {
      const other: Step = { ...delegateStep(CARD), virtual: undefined, action: "tasks.add.v1" };
      expect(stepTitleMasked(other)).toBe(delegated(CARD));
      expect(stepTitleMasked({ ...other, subRunId: "sub_1" })).toMatch(/•••• ••••…$/);
      expect(stepTitleMasked({ ...other, virtual: "handoff" })).toMatch(/•••• ••••…$/);
      expect(stepTitleMasked(delegateStep(CARD), (t) => t.toUpperCase())).toBe("HELPER · BOOK THE FERRY FOR THE TWO OF US ON SATURDAY, PAYING BY CARD •••• ••••…");
    });
  });

  function stub() {
    const data = new Map<string, unknown>();
    return {
      context: { workspace: "test" }, settings: {}, on: () => () => {},
      kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
      model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
      cap: async (cap: string, op: string, arg: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
        if (cap === "storage.kv" && op === "compareExchange") {
          const expected = arg.expected.present ? arg.expected.value : undefined;
          if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
          if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
          return { swapped: true };
        }
        if (cap === "actions.invoke" && op === "skills") return { skills: [] };
        return { actions: [] };
      },
      capStream: async function* () { /* never asked */ },
      actions: { list: async () => [] },
      activity: { list: async () => [] },
      ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
      invoke: async () => ({ status: "ok", output: {} }),
    };
  }

  const lite = { state: { runs: {} }, mini: { ui: { openView() {} } } } as never;
  const runOf = (steps: Step[], status: Run["status"]) => ({ id: "run_1", steps, status, startedAt: 1 }) as unknown as Run;

  describe("the thread", () => {
    it("names a cut sub-agent's step with the digits hidden, in its row and the block's live line", async () => {
      const done = delegateStep(ROUTING, { id: "d0" });
      const going = delegateStep(CARD, { status: "running", endedAt: undefined });
      const steps = [structuredClone(done), structuredClone(going)];
      await act(() => render(<StepsBlock steps={steps} run={runOf(steps, "running")} c={lite} />, env.root));
      const text = everything(env.root);
      expect(text).toContain("card •••• ••••…");
      noneShown(text, "thread");
      expect(steps).toEqual([done, going]);
    });

    it("names the sub-agent's card by its run's title or its step's, digits hidden", async () => {
      const task = "Pay the ferry for Saturday with the company card 4242 4242 4242 4242 and send the receipt.";
      const step = delegateStep(task, { subRunId: "sub_1" });
      const sub = { id: "sub_1", title: titleFrom(task), steps: [], status: "done", startedAt: 1 } as unknown as Run;
      await act(() => render(<NumbersMasked.Provider value={true}><SubagentCard step={structuredClone(step)} sub={sub} /></NumbersMasked.Provider>, env.root));
      expect(must(env.root.querySelector(".sub-card")).getAttribute("aria-label")).toBe("Helper: Pay the ferry for Saturday with the company card ••••…");
      noneShown(everything(env.root), "card by its run");
      await act(() => render(null, env.root));
      await act(() => render(<NumbersMasked.Provider value={true}><SubagentCard step={delegateStep(CARD, { subRunId: "sub_2" })} /></NumbersMasked.Provider>, env.root));
      expect(must(env.root.querySelector(".sub-card")).getAttribute("aria-label")).toMatch(/card •••• ••••…$/);
      noneShown(everything(env.root), "card by its step");
      await act(() => render(null, env.root));
      await act(() => render(<SubagentCard step={structuredClone(step)} sub={sub} />, env.root));
      expect(must(env.root.querySelector(".sub-card")).getAttribute("aria-label")).toBe(`Helper: ${titleFrom(task)}`);
    });

    it("names it so in the side panel's live line", () => {
      expect(liveLine({ status: "running" }, [delegateStep(CARD, { status: "running" })])).toBe("Helper · Book the ferry for the two of us on Saturday, paying by card •••• ••••…");
      expect(liveLine({ status: "running" }, [{ status: "running", title: "Pay card 4242 4242 4242 4242" }])).toBe("Pay card •••• 4242");
    });
  });

  describe("the halted card", () => {
    it("quotes a cut sub-agent's step with the digits hidden, and as written with no mask", () => {
      const run = {
        id: "r_halt", conversationId: "c", title: "Ferry", prompt: "Ferry", status: "stopped", reason: "stopped", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
        steps: [delegateStep(ROUTING, { id: "a" }), delegateStep(CARD, { id: "b", status: "stopped" })], segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
      } as unknown as Run;
      const before = structuredClone(run);
      const h = must(haltedSummary(run, 3, shownMasked));
      // Each quote ends at the digits the cut left, all of them hidden.
      expect(h.where).toContain("at routing ••••••••…”");
      expect(h.where).toContain("paying by card •••• ••••…”");
      noneShown(h.where, "halted");
      expect(must(haltedSummary(run)).where).toContain("paying by card 4242 4242”");
      expect(run).toEqual(before);
    });
  });

  describe("the run inspector", () => {
    it("names a cut sub-agent's step in its trace and rows with the digits hidden, and keeps the run as it ran", async () => {
      const c = new Controller(stub() as never, env.init);
      env.controllers.push(c);
      await c.load();
      const run = {
        id: "r_cut", conversationId: "conv_cut", title: "Ferry", prompt: "Ferry", status: "done", startedAt: 1, endedAt: 3, mode: "ask", research: false, maxSteps: 25,
        steps: [delegateStep(CARD, { id: "a" }), delegateStep(ROUTING, { id: "b", startedAt: 2, endedAt: 3 })], segments: [{ type: "text", text: "Done." }],
        tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
      } as unknown as Run;
      await c.store.saveRun(run);
      await act(() => render(<RunView c={c} runId="r_cut" />, env.root));
      await vi.waitFor(() => expect(env.root.querySelector(".trace")).toBeTruthy(), { timeout: 5000, interval: 5 });
      const trace = must(env.root.querySelector(".trace")).textContent ?? "";
      expect(trace).toContain("card •••• ••••…");
      expect(trace).toContain("routing ••••••••…");
      noneShown(everything(env.root), "run inspector");
      expect((await c.store.getRun("r_cut"))?.steps).toEqual(run.steps);
    });
  });
});

describe("Stain · routing", () => {
  const found = (t: string) => routingNumbersIn(t).map((s) => t.slice(s.index, s.end));

  describe("routingNumbersIn: a labelled routing number inside other words", () => {
    it("finds one a label introduces, in a key and value, after a few words, in one or in three groups", () => {
      for (const [text, want] of [
        ['"routing": "021000021"', "021000021"],
        ["routingNumber=021000021", "021000021"],
        ["bank_routing: 021 000 021", "021 000 021"],
        ["bankRouting 021/000/021", "021/000/021"],
        ["ABA 021-000-021", "021-000-021"],
        ['"abaNumber": "021000021"', "021000021"],
        ["RTN: 021000021", "021000021"],
        ["transit no. 021000021", "021000021"],
        ["Our routing number is 021.000.021.", "021.000.021"],
        ["Routing (for wires and ACH payments) 021000021", "021000021"],
        ["routing ０２１００００２１", "０２１００００２１"],
      ] as const) {
        expect(found(text), text).toEqual([want]);
      }
    });

    it("labels only the first number after a label, and finds a card and a routing number apart", () => {
      expect(found("Routing 021000021, account 123456789")).toEqual(["021000021"]);
      expect(found("card 4242 4242 4242 4242 and routing 021000021")).toEqual(["021000021"]);
    });

    it("leaves unlabelled, glued, longer and failing numbers alone", () => {
      for (const text of [
        "Order 021000021 shipped", // a nine-digit order number with no label
        "021000021", // a whole value: numberKind's to read, not free text's
        "Routing desk, ZIP 94105-1234", // a zip+4 after a label
        "Routing help: 415-555-0132", // a phone number after a label
        "routing +1 415 555 0132",
        "routing 021000022", // labelled, failing the check
        "routing 000000000", // all zero
        "routing 990000000", // passes the sum, no bank has that prefix
        "routing 0210000210", // ten digits
        "routing v021000021", "routing 021000021abc", "routing x/021000021", // glued
        "routing 021 000 021 5", // a fourth group
        "routing 021.000.021-rc1", "routing pkg.021.000.021", // a version
        "Routing changed on 2024-01-02, then 021000021", // a digit between the label and the number
        `routing ${"x".repeat(41)} 021000021`, // too far
        "database 021000021", "ABACUS 021000021", "subrouting 021000021", "transit notice 021000021", // not a label
      ]) {
        expect(found(text), text).toEqual([]);
      }
    });

    it("reads the check with the host's prefixes", () => {
      expect(abaValid("021000021")).toBe(true);
      expect(abaValid("011000015")).toBe(true);
      expect(abaValid("021000022")).toBe(false);
      expect(abaValid("000000000")).toBe(false);
      expect(abaCheck("990000000")).toBe(true);
      expect(abaValid("990000000")).toBe(false);
      expect(abaValid("02100002")).toBe(false);
    });
  });

  describe("masking a labelled routing number by its last three", () => {
    it("masks it tight in text the card shows, and leaves the false positives as written", () => {
      expect(numbersMasked("routing 021000021 is labelled")).toBe("routing •••••• 021 is labelled");
      expect(numbersMasked('"routing": "021-000-021"')).toBe('"routing": "•••••• 021"');
      expect(numbersMasked("Card 4242 4242 4242 4242, routing 021000021, account 123456789"))
        .toBe("Card •••• 4242, routing •••••• 021, account 123456789");
      for (const v of ["Order 021000021", "ZIP 94105-1234", "Routing help: 415-555-0132", "routing 021000022", "date: 10.12.2026"]) {
        expect(numbersMasked(v), v).toBe(v);
      }
    });

    it("hides its digits in place in a diff line, keeping the line's length", () => {
      for (const [line, want] of [
        ['  "routing": "021000021",', '  "routing": "••••••021",'],
        ["ABA 021-000-021", "ABA •••-•••-021"],
        ["routing ０２１００００２１", "routing ••••••０２１"],
      ] as const) {
        expect(digitsMasked(line), line).toBe(want);
        expect(digitsMasked(line).length, line).toBe(line.length);
      }
      for (const line of ['  "order": "021000021",', "ZIP 94105-1234", "Routing help: 415-555-0132", "routing 021000022"]) {
        expect(digitsMasked(line), line).toBe(line);
      }
      expect(digitsHidden("routing 021000021").size).toBe(6);
    });
  });

  // ---------------------------------------------------------------- in a real DOM

  let copied: string[] = [];
  beforeEach(() => {
    copied = [];
    vi.spyOn(navigator.clipboard, "writeText").mockImplementation(async (t: string) => { copied.push(t); });
  });

  const DIFF: StepDiff = {
    path: "bank/021000021/pay.json", additions: 2, deletions: 1,
    unified: ["@@ -1,3 +1,4 @@", " {", "-  \"routing\": \"021000021\",", "+  \"routing\": \"011000015\",", "+  \"order\": \"021000021\",", " }"].join("\n"),
  };

  describe("a masked diff with a labelled routing number", () => {
    it("shows and copies it masked, leaves an unlabelled number, and opens the real path", async () => {
      const opened: string[] = [];
      await act(() => render(<DiffView diff={DIFF} maskNumbers onOpenInEditor={(p) => opened.push(p)} />, env.root));
      const cells = [...env.root.querySelectorAll("tr.diff-row")].map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent));
      expect(cells[2]).toEqual(["2", "", "−removed   \"routing\": \"••••••021\","]);
      expect(cells[3]).toEqual(["", "2", "+added   \"routing\": \"••••••015\","]);
      expect(cells[4]).toEqual(["", "3", "+added   \"order\": \"021000021\","]);
      await act(() => must(env.root.querySelector<HTMLButtonElement>("button[aria-label='Copy diff']"), "Copy diff").click());
      expect(copied.length).toBe(1);
      expect(must(copied[0], "copied")).toContain("+  \"routing\": \"••••••015\",");
      expect(must(copied[0], "copied")).not.toContain("011000015");
      await act(() => must(env.root.querySelector<HTMLButtonElement>("button[aria-label^='Open ']"), "Open in Editor").click());
      expect(opened).toEqual([DIFF.path]);
    });
  });

  // A diff with a card number and a labelled routing number, as a step that ran or the Changes pane shows it.
  const PATCH = [
    "@@ -1,3 +1,4 @@", " {", "-  \"card\": \"4242 4242 4242 4242\",", "+  \"card\": \"5555/5555/5555/4444\",", "+  \"routing\": \"021000021\",", " }",
  ].join("\n");
  const FULL = ["4242 4242", "5555/5555", "021000021"];
  const shownCells = () => [...env.root.querySelectorAll("tr.diff-row")].map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent).join("|"));

  describe("a step's diff in the thread once it ran", () => {
    it("is masked, copies masked, and leaves the step as it ran", async () => {
      const diff: StepDiff = { path: "pay.json", unified: PATCH, additions: 2, deletions: 1 };
      const step = { id: "s1", kind: "tool", action: "files.write.v1", title: "Write pay.json", status: "ok", startedAt: 1, endedAt: 2,
        input: { path: "pay.json", content: "{}" }, diff: structuredClone(diff) } as Step;
      await act(() => render(<StepRow step={step} />, env.root));
      await act(() => must(env.root.querySelector<HTMLButtonElement>("button.step"), "step").click());
      const cells = shownCells();
      expect(cells).toContain("2||−removed   \"card\": \"•••• •••• •••• 4242\",");
      expect(cells).toContain("|3|+added   \"routing\": \"••••••021\",");
      const text = must(env.root.querySelector(".diff"), "diff").textContent ?? "";
      for (const full of FULL) expect(text, full).not.toContain(full);
      await act(() => must(env.root.querySelector<HTMLButtonElement>("button[aria-label='Copy diff']"), "Copy diff").click());
      for (const full of FULL) expect(must(copied[0], "copied"), full).not.toContain(full);
      expect(step.diff).toEqual(diff);
    });

    it("masks a write with no diff yet, shown from its new text", async () => {
      const step = { id: "s2", kind: "tool", action: "files.write.v1", title: "Write pay.json", status: "ok", startedAt: 1,
        input: { path: "pay.json", content: "routing: 021000021\norder: 021000021" } } as Step;
      await act(() => render(<StepRow step={step} />, env.root));
      await act(() => must(env.root.querySelector<HTMLButtonElement>("button.step"), "step").click());
      expect(shownCells()).toEqual(["|1|+added routing: ••••••021", "|2|+added order: 021000021"]);
    });
  });

  describe("the Changes pane's diff", () => {
    it("is masked, while Stage hunk names the real hunk", async () => {
      const repo = "/fixture-repo";
      const gitStageHunk = vi.fn(async () => ({}));
      const c = {
        gitRepo: () => ({ repo }),
        gitChanges: async () => ({ status: { repo, branch: "b", ahead: 0, behind: 0, files: [{ path: "pay.json", index: ".", worktree: "M", unstaged: true }] }, diff: { files: [], patch: null } }),
        gitPatch: async () => ({ patch: PATCH, additions: 2, deletions: 1, patchHash: "h1" }),
        gitStageHunk, gitStage: vi.fn(), gitDiscard: vi.fn(),
      } as unknown as Controller;
      const s = { conv: { id: "c1", lastRunId: "r1" }, sessions: { c1: { running: false, runId: "r1", queue: [] } }, runs: { r1: { id: "r1", steps: [] } as unknown as Run } } as unknown as UiState;
      await act(async () => render(<ChangesPane c={c} s={s} />, env.root));
      await vi.waitFor(() => expect(env.root.querySelector('button.ag-change-name[title="pay.json"]')).not.toBeNull());
      await act(async () => must(env.root.querySelector<HTMLButtonElement>('button.ag-change-name[title="pay.json"]'), "row").click());
      await vi.waitFor(() => expect(env.root.querySelector(".diff")).not.toBeNull());
      const cells = shownCells();
      expect(cells).toContain("|2|+added   \"card\": \"••••/••••/••••/4444\",");
      expect(cells).toContain("|3|+added   \"routing\": \"••••••021\",");
      const text = must(env.root.querySelector(".diff"), "diff").textContent ?? "";
      for (const full of FULL) expect(text, full).not.toContain(full);
      const stage = must([...env.root.querySelectorAll<HTMLButtonElement>(".diff button")].find((b) => b.textContent === "Stage hunk"), "Stage hunk");
      await act(async () => stage.click());
      expect(gitStageHunk).toHaveBeenCalledWith({ repo, path: "pay.json", hunkHeader: "@@ -1,3 +1,4 @@", patchHash: "h1" }, false);
    });
  });
});

describe("Stain · search", () => {
  const OUTPUT = [
    "first line",
    "paid card 4242 4242 4242 4242 for the ferry",
    "routing 021000021 for payroll",
    "order 1234, version 1.2.3",
    "charged 5555-5555-5555-4444 twice",
  ].join("\n");
  const REF = "out:r1:s1";
  const kvOf = (text: string) => {
    const set = vi.fn(async () => {});
    const kv: KvStore = { get: async <T,>() => text as T, set, delete: async () => {} };
    return Object.assign(kv, { set });
  };
  const grep = async (text: string, q: string, shown?: (line: string) => string) =>
    must(await readStepOutput(kvOf(text), REF, { grep: q, literalGrep: true, ...(shown ? { alsoShown: shown } : {}) }), "result");

  describe("readStepOutput's alsoShown", () => {
    it("finds a line by the words the viewer shows, and returns it as stored", async () => {
      const r = await grep(OUTPUT, "card •••• •••• •••• 4242 for", linesMasked);
      expect(r.matches).toBe(1);
      expect(r.text).toBe("2: paid card 4242 4242 4242 4242 for the ferry");
      expect((await grep(OUTPUT, "ROUTING ••••••021", linesMasked)).text).toBe("3: routing 021000021 for payroll");
      expect((await grep(OUTPUT, "••••-••••-••••-4444", linesMasked)).text).toBe("5: charged 5555-5555-5555-4444 twice");
    });

    it("still finds a line by a number's full digits as stored, and every other word as before", async () => {
      expect((await grep(OUTPUT, "4242 4242 4242 4242", linesMasked)).text).toBe("2: paid card 4242 4242 4242 4242 for the ferry");
      expect((await grep(OUTPUT, "021000021", linesMasked)).text).toBe("3: routing 021000021 for payroll");
      expect((await grep(OUTPUT, "version 1.2.3", linesMasked)).text).toBe("4: order 1234, version 1.2.3");
      expect((await grep(OUTPUT, "4242", linesMasked)).matches).toBe(1);
      expect((await grep(OUTPUT, "nothing here", linesMasked)).matches).toBe(0);
    });

    it("without it, the masked words find nothing, as before", async () => {
      expect((await grep(OUTPUT, "card •••• •••• •••• 4242")).matches).toBe(0);
      expect((await grep(OUTPUT, "4242 4242 4242 4242")).matches).toBe(1);
    });

    it("places a long line's window on the match found as shown, look-alike digits included", async () => {
      const long = `${"a".repeat(1200)} card 4242 4242 4242 4242 end ${"b".repeat(1200)}`;
      const r = await grep(`x\n${long}`, "card •••• •••• •••• 4242 end", linesMasked);
      expect(r.matches).toBe(1);
      expect(r.text).toContain("card 4242 4242 4242 4242 end");
      expect(r.text.length).toBeLessThanOrEqual("2: ".length + 500);
      // Digits written with two code units each are hidden as one: the window still lands on the match.
      const wide = "𝟒𝟐𝟒𝟐 𝟒𝟐𝟒𝟐 𝟒𝟐𝟒𝟐 𝟒𝟐𝟒𝟐";
      const shown = digitsMasked(`pay ${wide} now`);
      expect(shown).toBe("pay •••• •••• •••• 𝟒𝟐𝟒𝟐 now");
      const astral = await grep(`x\n${"a".repeat(1200)} pay ${wide} now ${"b".repeat(1200)}`, "pay •••• •••• •••• 𝟒𝟐𝟒𝟐 now", linesMasked);
      expect(astral.matches).toBe(1);
      expect(astral.text).toContain(`pay ${wide} now`);
    });
  });

  // ---------------------------------------------------------------- the viewer

  const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  async function search(value: string) {
    const input = must(document.querySelector<HTMLInputElement>('input[type="search"]'), "search");
    await act(() => {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle(250);
  }
  const hits = () => [...document.querySelectorAll<HTMLElement>(".out-match .t")].map((h) => h.textContent ?? "");
  const marks = () => [...document.querySelectorAll<HTMLElement>(".out-match mark.out-hit")].map((m) => m.textContent ?? "");
  /** Every digit run a number above is written with, none of which may be shown. */
  const FULL = ["4242 4242", "021000021", "5555-5555"];
  const noneShown = (what: string) => {
    const all = [document.body.textContent ?? "", ...[...document.body.querySelectorAll("[title],[aria-label]")].flatMap((el) => [el.getAttribute("title") ?? "", el.getAttribute("aria-label") ?? ""])].join("\n");
    for (const full of FULL) if (!what.includes(full)) expect(all, `${what}: ${full}`).not.toContain(full);
  };

  describe("the full output viewer's search, masked", () => {
    it("finds a line by the words it shows and marks them", async () => {
      const kv = kvOf(OUTPUT);
      await act(() => render(<OutputViewer store={kv} outputRef={REF} title="Pay" masked onClose={() => {}} />, env.root));
      await vi.waitFor(() => expect(document.querySelector(".out-text")).not.toBeNull());
      await search("card •••• •••• •••• 4242");
      await vi.waitFor(() => expect(hits()).toEqual(["paid card •••• •••• •••• 4242 for the ferry"]));
      expect(marks()).toEqual(["card •••• •••• •••• 4242"]);
      noneShown("shown words");
      await search("routing ••••••021");
      await vi.waitFor(() => expect(hits()).toEqual(["routing ••••••021 for payroll"]));
      expect(kv.set).not.toHaveBeenCalled();
    });

    it("finds a line by a number's full digits, shows it masked and marks none of the digits it hides", async () => {
      await act(() => render(<OutputViewer store={kvOf(OUTPUT)} outputRef={REF} title="Pay" masked onClose={() => {}} />, env.root));
      await vi.waitFor(() => expect(document.querySelector(".out-text")).not.toBeNull());
      await search("4242 4242 4242 4242");
      await vi.waitFor(() => expect(hits()).toEqual(["paid card •••• •••• •••• 4242 for the ferry"]));
      expect(marks()).toEqual([]);
      noneShown("4242 4242");
      await search("4242");
      await vi.waitFor(() => expect(marks()).toEqual(["4242"]));
    });
  });

  describe("the full output viewer's search, not masked", () => {
    it("finds by the stored text only, as before", async () => {
      await act(() => render(<OutputViewer store={kvOf(OUTPUT)} outputRef={REF} title="Pay" onClose={() => {}} />, env.root));
      await vi.waitFor(() => expect(document.querySelector(".out-text")).not.toBeNull());
      await search("4242 4242 4242 4242");
      await vi.waitFor(() => expect(hits()).toEqual(["paid card 4242 4242 4242 4242 for the ferry"]));
      await search("card •••• •••• •••• 4242");
      await vi.waitFor(() => expect(document.body.textContent).toContain("No matches"));
      expect(hits()).toEqual([]);
    });
  });
});

describe("Stain · output", () => {
  /** Every digit run a card or routing number below is written with, none of which may be shown. */
  const FULL = ["4242 4242", "4242424242424242", "4242-4242", "5555 5555", "021000021", "4111111111111111", "4242 42", "4111 1111", "4111 11"];

  const noneShown = (el: ParentNode, what: string) => {
    const all = everything(el);
    for (const full of FULL) expect(all, `${what}: ${full}`).not.toContain(full);
  };

  let copied: string[] = [];
  beforeEach(() => {
    copied = [];
    vi.spyOn(navigator.clipboard, "writeText").mockImplementation(async (t: string) => { copied.push(t); });
  });
  const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  async function type(input: HTMLInputElement, value: string) {
    await act(() => {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  const sheetOf = () => must(document.querySelector<HTMLElement>(".out-viewer")?.closest<HTMLElement>("[role=dialog]") ?? document.querySelector<HTMLElement>(".out-viewer"), "viewer");
  const copyButton = () => must(document.querySelector<HTMLButtonElement>('button[aria-label="Copy output"], button[aria-label="Copy what is loaded"]'), "copy");

  const OUTPUT = "paid card 4242 4242 4242 4242\nrouting 021000021 for payroll\n4111111111111111\norder 1234, version 1.2.3";
  const MASKED = "paid card •••• •••• •••• 4242\nrouting ••••••021 for payroll\n••••••••••••1111\norder 1234, version 1.2.3";

  describe("piecesMasked", () => {
    it("masks line by line, keeping each line's length, as linesMasked does", () => {
      expect(piecesMasked(OUTPUT)).toBe(MASKED);
      expect(piecesMasked(OUTPUT).split("\n").map((l) => l.length)).toEqual(OUTPUT.split("\n").map((l) => l.length));
      expect(piecesMasked(undefined)).toBe("");
    });

    it("hides the digits of a number a cut leaves in two, at the end and at the start", () => {
      expect(piecesMasked("ok\ncard 4242 4242 42", { end: true })).toBe("ok\ncard •••• •••• ••");
      expect(piecesMasked("42 4242 4242 done\nok", { start: true })).toBe("•• •••• •••• done\nok");
      expect(piecesMasked("１２３４ ５６", { end: true })).toBe("•••• ••");
      // Only the run touching the cut: words before it, and a whole number further in, are as linesMasked shows them.
      expect(piecesMasked("card 4242 4242 4242 4242 then 12", { end: true })).toBe("card •••• •••• •••• 4242 then ••");
      expect(piecesMasked("version 1.2.3 ends here", { start: true, end: true })).toBe("version 1.2.3 ends here");
      // Without a cut nothing more is hidden.
      expect(piecesMasked("card 4242 4242 42")).toBe("card 4242 4242 42");
    });
  });

  describe("the full output viewer", () => {
    const store = (text: string) => ({ get: async <T,>() => text as T, set: vi.fn(async () => {}) });

    it("masked, shows the output and copies it masked; the stored output is unchanged", async () => {
      const kv = store(OUTPUT);
      await act(() => render(<OutputViewer store={kv} outputRef="out:r1:s1" title="Pay card •••• 4242" masked onClose={() => {}} />, env.root));
      await vi.waitFor(() => expect(document.querySelector(".out-text")?.textContent).toBe(MASKED));
      noneShown(document.body, "viewer");
      await act(() => copyButton().click());
      expect(copied).toEqual([MASKED]);
      expect(kv.set).not.toHaveBeenCalled();
    });

    it("not masked, shows and copies the output as stored, as before", async () => {
      await act(() => render(<OutputViewer store={store(OUTPUT)} outputRef="out:r1:s2" title="Pay" onClose={() => {}} />, env.root));
      await vi.waitFor(() => expect(document.querySelector(".out-text")?.textContent).toBe(OUTPUT));
      await act(() => copyButton().click());
      expect(copied).toEqual([OUTPUT]);
    });

    it("masks a card number a page cuts in two, and the whole number once the next page is read", async () => {
      const pad = "x".repeat(OUTPUT_PAGE_CHARS - "card 4242 4242 42".length);
      const text = `${pad}card 4242 4242 4242 4242 end\nnext line`;
      await act(() => render(<OutputViewer store={store(text)} outputRef="out:r1:s3" title="Long" masked onClose={() => {}} />, env.root));
      await vi.waitFor(() => expect(document.querySelector(".out-text")?.textContent?.length).toBe(OUTPUT_PAGE_CHARS));
      const first = must(document.querySelector(".out-text")?.textContent, "first page");
      expect(first.endsWith("card •••• •••• ••")).toBe(true);
      noneShown(document.body, "first page");
      await act(() => copyButton().click());
      expect(copied[0]?.endsWith("card •••• •••• ••")).toBe(true);
      const more = must([...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.startsWith("Load more")), "load more");
      await act(() => more.click());
      await vi.waitFor(() => expect(document.querySelector(".out-text")?.textContent).toBe(`${pad}card •••• •••• •••• 4242 end\nnext line`));
    });

    it("announces an unfinished output search and its retry until the saved read resolves", async () => {
      const output = "first line\nneedle in the saved output";
      let fail!: (why: Error) => void;
      let finish!: (text: string) => void;
      const first = new Promise<string>((_, reject) => { fail = reject; });
      const retryRead = new Promise<string>(resolve => { finish = resolve; });
      const read = vi.fn().mockResolvedValueOnce(output).mockReturnValueOnce(first).mockReturnValueOnce(retryRead);
      const kv = { get: async <T,>() => await read() as T, set: vi.fn(async () => {}) };
      await act(() => render(<OutputViewer store={kv} outputRef="out:r1:status" title="Status" onClose={() => {}} />, env.root));
      await vi.waitFor(() => expect(sheetOf().querySelector(".out-text")?.textContent).toBe(output));
      const search = must(sheetOf().querySelector<HTMLInputElement>('input[type="search"]'));
      const status = () => sheetOf().querySelector('.out-search [role="status"]')?.textContent;
      try {
        await type(search, "needle");
        await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
        expect(status()).toBe("Searching saved output…");
        await act(() => { fail(new Error("fixture read unavailable")); });
        await vi.waitFor(() => expect(sheetOf().textContent).toContain("Search failed."));
        expect(status()).toBe("");

        const retry = must(sheetOf().querySelector<HTMLButtonElement>('button[aria-label="Retry search"]'));
        await act(() => { retry.focus(); retry.click(); });
        expect(document.activeElement).toBe(search);
        expect(search.value).toBe("needle");
        expect(status()).toBe("Searching saved output…");
        expect(sheetOf().textContent).not.toContain("Search failed.");
        await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(3));
        expect(status()).toBe("Searching saved output…");
        await act(() => { finish(output); });
        await vi.waitFor(() => expect(status()).toBe("1 of 1"));
        expect(kv.set).not.toHaveBeenCalled();
      } finally {
        if (read.mock.calls.length > 1) { fail(new Error("fixture finished")); await first.catch(() => undefined); }
        finish(output);
      }
    });

    it("masks the matching lines of a search, also a long line's window cut at both ends; the search reads the stored output", async () => {
      const long = `${"a".repeat(300)} 4242 4242 4242 4242 needle ${"4111 1111 1111 1111 ".repeat(20)}`;
      const text = `first\npaid card 4242 4242 4242 4242 needle\n${long}\nrouting 021000021 needle here`;
      const kv = store(text);
      await act(() => render(<OutputViewer store={kv} outputRef="out:r1:s4" title="Search" masked onClose={() => {}} />, env.root));
      await vi.waitFor(() => expect(document.querySelector(".out-text")).not.toBeNull());
      await type(must(document.querySelector<HTMLInputElement>('input[type="search"]'), "search"), "needle");
      await settle(250);
      await vi.waitFor(() => expect(document.querySelectorAll(".out-match").length).toBe(3));
      const hits = [...document.querySelectorAll<HTMLElement>(".out-match .t")].map((h) => h.textContent ?? "");
      expect(hits[0]).toBe("paid card •••• •••• •••• 4242 needle");
      expect(hits[2]).toBe("routing ••••••021 needle here");
      expect(hits[1]).toContain("needle");
      expect(must(document.querySelector(".out-match mark.out-hit"), "highlight").textContent).toBe("needle");
      noneShown(document.body, "matches");
      expect(kv.set).not.toHaveBeenCalled();
    });
  });

  // ---------------------------------------------------------------- opened from a step row

  describe("View full output from a step row", () => {
    async function opened(masked: boolean) {
      const c = new Controller(makeStainStub() as never, env.init);
      env.controllers.push(c);
      await c.load();
      const stored = { v: 1, action: "terminal.run.v1", text: OUTPUT, chars: OUTPUT.length };
      await c.store.kv.set("out:r1:c1", stored);
      const step: Step = { id: "c1", kind: "tool", action: "terminal.run.v1", title: "Charge card 4242 4242 4242 4242", status: "ok", startedAt: 1, endedAt: 2,
        input: { command: "pay" }, output: { stdout: "paid" }, outputRef: "out:r1:c1", outputChars: OUTPUT.length };
      const before = structuredClone(step);
      const row = <StepRow step={step} c={c} />;
      await act(() => render(masked ? <NumbersMasked.Provider value={true}>{row}</NumbersMasked.Provider> : row, env.root));
      await act(() => must(env.root.querySelector<HTMLButtonElement>("button.step"), "step").click());
      const view = must([...env.root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "View full output"), "View full output");
      await act(() => view.click());
      await vi.waitFor(() => expect(document.querySelector(".out-text")).not.toBeNull(), { timeout: 5_000 });
      return { c, step, before, stored };
    }

    it("in the Inspector and the run inspector, the viewer, its title and its copy are masked", async () => {
      const { c, step, before, stored } = await opened(true);
      expect(document.querySelector(".out-text")?.textContent).toBe(MASKED);
      noneShown(document.body, "inspector viewer");
      await act(() => copyButton().click());
      expect(copied).toEqual([MASKED]);
      expect(step).toEqual(before);
      expect(await c.store.kv.get("out:r1:c1")).toEqual(stored);
    });

    it("from a row drawn on its own, the viewer shows and copies the output as stored, as the row does", async () => {
      await opened(false);
      expect(document.querySelector(".out-text")?.textContent).toBe(OUTPUT);
      expect(everything(document.body)).toContain("Charge card 4242 4242 4242 4242");
      await act(() => copyButton().click());
      expect(copied).toEqual([OUTPUT]);
    });
  });
});
