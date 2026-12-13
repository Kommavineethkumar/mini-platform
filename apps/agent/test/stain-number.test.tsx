// @vitest-environment happy-dom
// Labs: Stain, round two hundred and twelve: one rule for whether a value is a card or routing number (core/stain-number.ts
// `numberKind`, read by ui/StainKeptList.tsx `keptKind` and `keptShown`). A card number written with dots, slashes,
// underscores, no separators or mixed ones is masked in the memory sheet's "Values from web pages the agent put into Mini"
// and in "Washes and vouches you pressed", spoken by its kind, and never found by a digit; dates, phone numbers, addresses
// and version strings stay as written.
import { render } from "preact";
import { act } from "preact/test-utils";
import { Sheet } from "@mini/kit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { abaCheck, asciiNumber, cardGroups, cardNumbersIn, luhn, numberDigits, numberKind } from "../src/core/stain-number";
import { STAIN_CARRY_KEY, type CarriedStain } from "../src/core/stain-carry";
import type { Run, Step } from "../src/core/types";
import { RequestCard } from "../src/ui/AskCard";
import { Controller } from "../src/ui/controller";
import { StainKept, keptKind, keptShown, keptSpoken } from "../src/ui/StainKeptList";
import type { StainKeptEntry } from "../src/ui/stainKept";
import { stainSpoken } from "../src/ui/StainValues";
import { StainWritten, writtenMatches, writtenShown } from "../src/ui/StainWritten";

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

function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  return {
    data,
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

const NOW = Date.now();
const carried = (value: string, i: number, origin = "cards.example"): CarriedStain => ({ value, origin, via: "Notes", workspace: "test", at: NOW - (i + 1) * 60_000 });
const settle = async () => { for (let i = 0; i < 5; i++) await act(() => new Promise<void>((r) => setTimeout(r, 0))); };

async function written(kept: CarriedStain[], on = true) {
  const s = stub({ labsStain: on });
  s.data.set(STAIN_CARRY_KEY, kept);
  const c = new Controller(s as never, init);
  controllers.push(c);
  await c.load();
  await act(() => render(<Sheet title="Memory" onClose={() => undefined}><StainWritten c={c} /></Sheet>, root));
  await settle();
}
const type = async (words: string) => {
  const input = root.querySelector<HTMLInputElement>("[data-stain-written-find] input");
  if (!input) throw new Error("no find box");
  input.value = words;
  await act(() => { input.dispatchEvent(new Event("input", { bubbles: true })); });
  await settle();
};
const found = () => root.querySelector("[data-stain-written-found]")?.textContent?.trim() ?? "";
/** Every word and name on the page: text, titles and accessible names. */
const everything = () => [root.textContent ?? "", ...[...root.querySelectorAll("[title],[aria-label]")].flatMap((e) => [e.getAttribute("title") ?? "", e.getAttribute("aria-label") ?? ""])].join("\n");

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
    const toggle = [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Show them");
    if (toggle) await act(() => toggle.click());
    await settle();
    const rows = [...root.querySelectorAll("ul.mem-list > li .mem-text")].map((li) => li.firstChild?.textContent?.trim());
    expect(rows).toEqual([
      "Card number ending 4242", "Card number ending 4444", "Card number ending 0005", "Card number ending 0002", "Card number ending 1117",
      "Routing number ending 021", "10.12.2026", "+44 20 7946 0958", "refunds@harbourferries.example",
    ]);
    const all = everything();
    for (const full of ["4242.4242", "5555/5555", "3782_8224", "0000-0000", "6011111111111117", "021/000", "021000021"]) expect(all).not.toContain(full);
    const forgets = [...root.querySelectorAll<HTMLButtonElement>("ul.mem-list > li > button")].map((b) => b.getAttribute("aria-label"));
    expect(forgets.slice(0, 6)).toEqual([
      ...Array(5).fill("Forget a card number from cards.example"), "Forget a routing number from bank.example",
    ]);
  });

  it("finds no card by its digits however typed, finds the cards by their kind with only their masks, and a date still by its digits", async () => {
    await written(KEPT);
    for (const w of ["4242", "4242.4242", "5555/5555", "822463", "0002", "1117", "021/000"]) {
      await type(w);
      expect(found(), w).toBe(`No value here matches “${w}”. Clear the search to see all 9.`);
      expect(root.querySelectorAll("ul.mem-list > li")).toHaveLength(0);
    }
    await type("card number");
    expect(found()).toBe("5 of 9 match.");
    expect([...root.querySelectorAll("ul.mem-list > li .mem-text")].map((li) => li.firstChild?.textContent?.trim())).toEqual([
      "Card number ending 4242", "Card number ending 4444", "Card number ending 0005", "Card number ending 0002", "Card number ending 1117",
    ]);
    expect(everything()).not.toContain("4242.4242");
    await type("2026");
    expect(found()).toBe("1 of 9 match.");
  });

  it("shows nothing with the lab off", async () => {
    await written(KEPT, false);
    expect(root.querySelector("ul.mem-list")).toBeNull();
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
    await act(() => render(<StainKept c={fake(list)} />, root));
    const vals = [...root.querySelectorAll("code.stain-val")];
    expect(vals.map((v) => v.textContent)).toEqual(["Card number ending 4242", "Card number ending 4242", "Routing number ending 021", "refunds@ferries.example"]);
    expect(vals.map((v) => v.getAttribute("title"))).toEqual(["Card number ending 4242", "Card number ending 4242", "Routing number ending 021", "refunds@ferries.example"]);
    expect([...root.querySelectorAll("button.stain-take-back")].map((b) => b.getAttribute("aria-label"))).toEqual([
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
    const c = new Controller(stub({ labsStain: on }) as never, init);
    controllers.push(c);
    await c.load();
    c.set({ runs: { r1: run(step) } });
    await act(() => render(<RequestCard step={step} c={c} runId="r1" />, root));
    await settle();
    return root.querySelector(".stain-values");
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
      await act(() => render(null, root));
    }
    const routing = await shown("021/000/021");
    expect(routing?.querySelector("code.stain-val")?.textContent).toBe("Routing number ending 021");
  });

  it("shows any other value as the call carries it, and nothing with the lab off", async () => {
    expect((await shown("10.12.2026"))?.querySelector("code.stain-val")?.textContent).toBe("10.12.2026");
    await act(() => render(null, root));
    expect(await shown("4242.4242.4242.4242", false)).toBeNull();
  });
});
