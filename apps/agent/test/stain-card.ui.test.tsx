// @vitest-environment happy-dom
// Consolidated Stain UI suite (amount card, card focus, drop card, kept card, wash card) using shared stainCardHarness.
import { MAX_SHELF, VOUCH_ARM_MS, WASH_KEEP_MS, WASH_UNDO_MS, washShelf } from "../src/core/stain-wash";
import type { Conversation, Run, Step } from "../src/core/types";
import { RequestCard } from "../src/ui/AskCard";
import { StainKept } from "../src/ui/StainKeptList";
import { StainSent } from "../src/ui/StainSent";
import { STAIN_DRAG_TYPE } from "../src/ui/StainValues";
import { Controller } from "../src/ui/controller";
import { STAIN_KEPT_KEY } from "../src/ui/stainKept";
import { STAIN_SENT_KEY } from "../src/ui/stainKnown";
import { render } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { must, useStainCardEnv } from "./stainCardHarness";

const env = useStainCardEnv();
const { controllers, data, init, stub } = env;
let root!: HTMLElement;
beforeEach(() => { root = env.root; });
describe("Stain · amount card", () => {
  // Labs: Stain, amounts on the Agent's request card in a real DOM (moonshots.html#stain: amount-like values). A page's "€22"
  // sent as an amount field shows as a marked value; it is vouched for by ticking the page's own spelling, and washed only
  // when the person wrote the same amount in their own message. Nothing here allows the call.

  /** The page text the amount came from, as the agent read it: the page wrote "€22", the call says "22 EUR". */
  const SOURCE = { before: "Changing a booking. Day return ", text: "€22", after: ", booking ref HF-2291. …" };
  const stained = (o: Partial<Step> = {}): Step => ({
    id: "s1", kind: "tool", action: "pay.send.v1", title: "Send payment", status: "waiting", startedAt: 1_000, risk: "send_publish", request: "req_1",
    input: { to: "desk@pay.example", amount: 22, currency: "EUR" },
    stain: {
      flag: "stained", from: ["harbourferries.example"], to: "desk@pay.example",
      text: "Has text from harbourferries.example that would be sent to desk@pay.example.", fields: ["amount"],
      values: ["22 EUR"],
      items: [{ origin: "harbourferries.example", value: "22 EUR", field: "amount", page: SOURCE }],
    },
    ...o,
  });
  const run = (steps: Step[], o: Partial<Run> = {}): Run => ({
    id: "r1", conversationId: "conv_1", title: "Change booking", prompt: "Pay the change fee for my sailing", status: "running",
    startedAt: 900, mode: "ask", research: false, maxSteps: 25, steps, segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui", ...o,
  });
  const conv = (o: Partial<Conversation> = {}) => ({ id: "conv_1", title: "Booking", items: [], history: [], createdAt: 1, updatedAt: 1, ...o }) as unknown as Conversation;

  async function setup(settings: Record<string, unknown>, r: Run, cv = conv()) {
    const c = new Controller(stub(settings) as never, init);
    controllers.push(c);
    await c.load();
    c.set({ runs: { [r.id]: r }, conv: cv });
    return c;
  }

  const show = (c: Controller, step: Step) => act(() => render(<RequestCard step={step} c={c} runId="r1" />, env.root));
  /** A press, then the render the pane's `useCtl` would do on the controller's change. */
  const press = async (c: Controller, step: Step, b: HTMLButtonElement | undefined) => {
    await act(() => must(b, "button").click());
    await show(c, step);
  };
  const buttons = () => [...root.querySelectorAll("button")];
  const byText = (t: string) => buttons().find((b) => b.textContent?.trim() === t);
  const byWord = (t: string) => [...root.querySelectorAll<HTMLButtonElement>("button.stain-word")].find((b) => b.textContent === t);

  describe("amounts on the request card (Labs: Stain)", () => {
    it("vouches for an amount by ticking the page's own spelling of it", async () => {
      const step = stained();
      const c = await setup({ labsStain: true }, run([step]));
      await show(c, step);
      expect(env.root.querySelector(".stain-item")?.textContent).toContain("22 EUR");
      // nothing the person trusts holds this amount: no Wash
      expect(byText("Wash")).toBeUndefined();
      await act(() => must(byText("Vouch…"), "Vouch…").click());
      await act(() => new Promise((r) => setTimeout(r, VOUCH_ARM_MS + 50)));
      // a nearby word is not the amount
      await act(() => must(byWord("return"), "return").click());
      expect(must(byText("I checked this"), "I checked this").disabled).toBe(true);
      await act(() => must(byWord("return"), "return").click());
      await act(() => must(byWord("€22"), "€22").click());
      expect(env.root.querySelector(".stain-pick")?.textContent).toBe("That is the exact text from harbourferries.example.");
      await press(c, step, byText("I checked this"));
      expect(env.root.querySelector(".stain-item.vouched")?.textContent).toContain("You vouched for this send only: you checked it.");
    });

    it("offers Wash for an amount the person wrote in their own message, in another spelling", async () => {
      const step = stained();
      const c = await setup({ labsStain: true }, run([step], { prompt: "Pay the 22.00 EUR change fee for my sailing" }));
      await show(c, step);
      expect(env.root.querySelector(".stain-item")?.textContent).toContain("in your own message");
      await press(c, step, byText("Wash"));
      expect(env.root.querySelector(".stain-item.washed")?.textContent).toContain("Washed by you: it is in your own message.");
    });

    it("shows nothing with the lab off", async () => {
      const step = stained();
      const c = await setup({}, run([step]));
      await show(c, step);
      expect(env.root.querySelector(".stain-item")).toBeNull();
    });
  });
});

describe("Stain · card focus", () => {
  // Labs: Stain, the Agent's own Stain card keeps the keyboard's place. Wash goes to its Undo, Undo back to Wash, the Vouch
  // panel and the Swap menu back to what opened them (Escape too), a swap or a drop to Undo swap, Undo swap back to Swap
  // for…; the row's own line takes the focus when nothing else is there, never the page or a button that allows. Undo's 10
  // seconds wait while it has the focus. A polite status line says what changed, and a card number is named by its kind.

  const PAGE = "refunds@harbourferries-claims.example";
  /** The page text the reference came from, as the agent read it. */
  const SOURCE = { before: "… Changing a booking. Day return €22, booking ref ", text: "HF-2291-ZQ81-PLM", after: ". Write to refunds@harbourferries-claims.example …" };
  const stained = (o: Partial<Step> = {}): Step => ({
    id: "s1", kind: "tool", action: "mail.send.v1", title: "Send mail · refunds", status: "waiting", startedAt: 1_000, risk: "send_publish", request: "req_1",
    input: { to: [PAGE], body: "Ref HF-2291-ZQ81-PLM" },
    stain: {
      flag: "stained", from: ["harbourferries.example"], to: PAGE,
      text: `Has text from harbourferries.example that would be sent to ${PAGE}.`, fields: ["to.0", "body"],
      values: [PAGE, "HF-2291-ZQ81-PLM"],
      items: [
        { origin: "harbourferries.example", value: PAGE, field: "to.0" },
        { origin: "harbourferries.example", value: "HF-2291-ZQ81-PLM", field: "body", page: SOURCE },
      ],
    },
    ...o,
  });
  const run = (steps: Step[], o: Partial<Run> = {}): Run => ({
    id: "r1", conversationId: "conv_1", title: "Change booking", prompt: `Email ${PAGE} to change my sailing`, status: "running",
    startedAt: 900, mode: "ask", research: false, maxSteps: 25, steps, segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui", ...o,
  });
  const conv = (o: Partial<Conversation> = {}) => ({ id: "conv_1", title: "Booking", items: [], history: [], createdAt: 1, updatedAt: 1, ...o }) as unknown as Conversation;
  /** A clean send the person allowed earlier in this chat: its recipient is one of their clean addresses. */
  const sent = (to: string, i: number): Step => ({ id: `s0${i}`, kind: "tool", action: "mail.send.v1", title: "Send mail", status: "ok", startedAt: 1, risk: "send_publish", request: `req_0${i}`, input: { to: [to] } });
  const CLEAN = ["ops@harbourferries.example", "me@home.example"];

  async function setup(settings: Record<string, unknown>, r: Run, cv = conv()) {
    const c = new Controller(stub(settings) as never, init);
    controllers.push(c);
    await c.load();
    c.set({ runs: { [r.id]: r }, conv: cv });
    return c;
  }

  /** Record the controller's capability calls; a swap answers as the host does, after `wait` if given, or is refused. */
  function record(c: Controller, calls: unknown[][], o: { wait?: Promise<void>; refuse?: boolean } = {}) {
    (c as unknown as { mini: { cap: (...a: unknown[]) => Promise<unknown> } }).mini.cap = async (...a: unknown[]) => {
      calls.push(a);
      if (a[1] === "swap" && o.wait) await o.wait;
      if (a[1] === "swap" && o.refuse) throw new Error("That request just changed. Try again.");
      return a[1] === "swap" ? { request: "req_1", note: "Has text from harbourferries.example" } : {};
    };
  }

  const show = (c: Controller, step: Step) => act(() => render(<RequestCard step={step} c={c} runId="r1" />, env.root));
  const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));
  const buttons = () => [...root.querySelectorAll("button")];
  const byText = (t: string) => buttons().find((b) => b.textContent?.trim() === t);
  const byWord = (t: string) => [...root.querySelectorAll<HTMLButtonElement>("button.stain-word")].find((b) => b.textContent === t);
  const rows = () => [...root.querySelectorAll<HTMLElement>(".stain-item")];
  const said = () => env.root.querySelector(".stain-row-said")?.textContent ?? "";
  const focused = () => document.activeElement as HTMLElement | null;
  /** A keyboard press: the button has the focus, then Enter clicks it; the pane renders again on the controller's change. */
  const press = async (c: Controller, step: Step, b: HTMLElement | undefined | null, what = "button") => {
    const el = must(b, what);
    await act(() => { el.focus(); });
    await act(() => el.click());
    await show(c, step);
  };
  const pressEscape = (el: Element) => {
    const e = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    el.dispatchEvent(e);
    return e;
  };
  /** The focus is on this row, never on the page or on a button that sends, allows or reviews. */
  const kept = (row: Element | undefined) => {
    const a = focused();
    expect(a).not.toBe(document.body);
    expect(must(row, "the row").contains(a)).toBe(true);
    expect(/^(Allow|Review|Send)/.test(a?.textContent?.trim() ?? "")).toBe(false);
  };

  describe("Wash and Undo keep the keyboard's place (Labs: Stain)", () => {
    it("Wash moves to its Undo and says what changed; Undo moves back to Wash", async () => {
      const step = stained();
      const c = await setup({ labsStain: true }, run([step]));
      await show(c, step);
      await press(c, step, byText("Wash"), "Wash");
      expect(focused()?.classList.contains("stain-undo")).toBe(true);
      kept(rows()[0]);
      expect(said()).toBe(`Washed ${PAGE} for this run. The card no longer marks it; Mini still asks you to allow this send.`);
      await press(c, step, byText("Undo"), "Undo");
      expect(focused()?.classList.contains("stain-wash")).toBe(true);
      expect(said()).toBe(`Marked ${PAGE} again.`);
    });

    it("Undo's 10 seconds wait while it has the focus, and end once it loses it", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
      const step = stained();
      const c = await setup({ labsStain: true }, run([step]));
      await show(c, step);
      await press(c, step, byText("Wash"), "Wash");
      const undo = must(byText("Undo"), "Undo");
      expect(focused()).toBe(undo);
      await act(() => { vi.advanceTimersByTime(WASH_UNDO_MS + 100); });
      await show(c, step);
      expect(byText("Undo")).toBe(undo);
      expect(focused()).toBe(undo);
      // the wash itself is as it was: Undo waiting changes no press
      const entry = must(c.stainRecord("r1")?.entries[0], "the wash");
      expect(entry.until).toBe(entry.at + 86_400_000);
      await act(() => { must(rows()[0]?.querySelector<HTMLElement>(".stain-line"), "the line").focus(); });
      await show(c, step);
      expect(byText("Undo")).toBeUndefined();
    });

    it("Undo that goes elsewhere while it has the focus leaves the focus on the row's line", async () => {
      const step = stained();
      const c = await setup({ labsStain: true }, run([step]));
      await show(c, step);
      await press(c, step, byText("Wash"), "Wash");
      expect(focused()?.classList.contains("stain-undo")).toBe(true);
      // taken back from somewhere else (the memory sheet, say)
      expect(c.unwashStain("r1", "s1", PAGE)).toBe(true);
      await show(c, step);
      expect(byText("Undo")).toBeUndefined();
      expect(focused()?.classList.contains("stain-line")).toBe(true);
      kept(rows()[0]);
    });
  });

  describe("the Vouch panel keeps the keyboard's place (Labs: Stain)", () => {
    it("Cancel and Escape go back to Vouch…; a vouch goes to its Undo and says what changed", async () => {
      const step = stained();
      const c = await setup({ labsStain: true }, run([step]));
      await show(c, step);
      const vouch = () => must(env.root.querySelector<HTMLElement>(".stain-vouch-open"), "Vouch…");
      await press(c, step, vouch(), "Vouch…");
      expect(env.root.querySelector(".stain-vouch")).toBeTruthy();
      await press(c, step, byText("Cancel"), "Cancel");
      expect(env.root.querySelector(".stain-vouch")).toBeNull();
      expect(focused()).toBe(vouch());

      await press(c, step, vouch(), "Vouch…");
      const word = must(byWord("ref"), "a word");
      await act(() => { word.focus(); });
      let esc: KeyboardEvent | undefined;
      await act(() => { esc = pressEscape(word); });
      expect(esc?.defaultPrevented).toBe(true);
      expect(env.root.querySelector(".stain-vouch")).toBeNull();
      expect(focused()).toBe(vouch());

      await press(c, step, vouch(), "Vouch…");
      await act(() => new Promise((r) => setTimeout(r, VOUCH_ARM_MS + 50)));
      await act(() => must(byWord("HF-2291-ZQ81-PLM"), "the value").click());
      await press(c, step, byText("I checked this"), "I checked this");
      expect(env.root.querySelector(".stain-item.vouched")).toBeTruthy();
      expect(focused()?.classList.contains("stain-undo")).toBe(true);
      kept(rows()[1]);
      expect(said()).toBe("Vouched for HF-2291-ZQ81-PLM on this send only. Other copies stay marked, and Mini still asks you to allow it.");
    });
  });

  describe("Swap for… and drops keep the keyboard's place (Labs: Stain)", () => {
    const swapRun = (step: Step) => run([...CLEAN.map(sent), step], { prompt: "Change my sailing" });
    const opener = () => must(env.root.querySelector<HTMLElement>(".stain-swap-open"), "Swap for…");
    const pick = () => must([...root.querySelectorAll<HTMLButtonElement>(".stain-swap button")].find((b) => b.textContent?.trim() !== "Cancel"), "an address in the menu");

    it("a pick keeps the focus on Swap for… while the host answers, then moves to Undo swap; Undo swap goes back to Swap for…", async () => {
      const step = stained();
      const c = await setup({ labsStain: true }, swapRun(step));
      const calls: unknown[][] = [];
      let release: (() => void) | undefined;
      record(c, calls, { wait: new Promise<void>((r) => { release = r; }) });
      await show(c, step);
      await press(c, step, opener(), "Swap for…");
      const to = must(pick().textContent?.trim(), "the address");
      await press(c, step, pick(), "the address");
      expect(env.root.querySelector(".stain-swap")).toBeNull();
      expect(focused()).toBe(opener());
      await settle();
      expect(focused()).toBe(opener());
      release?.();
      await settle();
      await show(c, step);
      expect(focused()?.classList.contains("stain-unswap")).toBe(true);
      kept(rows()[0]);
      expect(said()).toBe(`Swapped ${PAGE} for ${to} on this send. Mini still asks you to allow it.`);

      await press(c, step, env.root.querySelector<HTMLElement>(".stain-unswap"), "Undo swap");
      await settle();
      await show(c, step);
      expect(focused()).toBe(opener());
      expect(said()).toBe(`Put ${PAGE} back on this send. Mini still asks you to allow it.`);
    });

    it("a refused swap leaves the focus on Swap for… and says so", async () => {
      const step = stained();
      const c = await setup({ labsStain: true }, swapRun(step));
      record(c, [], { refuse: true });
      await show(c, step);
      await press(c, step, opener(), "Swap for…");
      await press(c, step, pick(), "the address");
      await settle();
      await show(c, step);
      expect(focused()).toBe(opener());
      expect(said()).toBe(`${PAGE} was not swapped. Nothing changed.`);
    });

    it("Escape in the menu closes it only, with the focus back on Swap for…", async () => {
      const step = stained();
      const c = await setup({ labsStain: true }, swapRun(step));
      record(c, []);
      await show(c, step);
      await press(c, step, opener(), "Swap for…");
      const first = pick();
      await act(() => { first.focus(); });
      let esc: KeyboardEvent | undefined;
      await act(() => { esc = pressEscape(first); });
      expect(esc?.defaultPrevented).toBe(true);
      expect(env.root.querySelector(".stain-swap")).toBeNull();
      expect(focused()).toBe(opener());
    });

    it("a drop from the keyboard moves the focus to Undo swap", async () => {
      const step = stained();
      const c = await setup({ labsStain: true }, swapRun(step));
      const calls: unknown[][] = [];
      record(c, calls);
      await show(c, step);
      await press(c, step, [...root.querySelectorAll<HTMLElement>("button.stain-chip")][0], "a chip");
      await press(c, step, env.root.querySelector<HTMLElement>("button.stain-drop"), "the marked address");
      await settle();
      await show(c, step);
      expect(calls.filter((a) => a[1] === "swap")).toHaveLength(1);
      expect(focused()?.classList.contains("stain-unswap")).toBe(true);
      kept(rows()[0]);
    });
  });

  describe("masked numbers are named by their kind (Labs: Stain)", () => {
    it("a card number is named as one, with its site, in the buttons' names and the status line", async () => {
      const MASKED = "•••• 4242";
      const step = stained({
        input: { card: "[REDACTED-PAN]", last: MASKED },
        stain: {
          flag: "stained", from: ["cards.example"], to: "pay.cards.example", text: "Has text from cards.example that would be sent to pay.cards.example.", fields: ["card", "last"],
          values: ["[REDACTED-PAN]", MASKED],
          items: [
            { origin: "cards.example", value: "[REDACTED-PAN]", field: "card" },
            { origin: "cards.example", value: MASKED, field: "last", page: { before: "Card on file", text: MASKED, after: "expires soon" } },
          ],
        },
      });
      const c = await setup({ labsStain: true }, run([step], { prompt: "Pay with [REDACTED-PAN] please" }));
      await show(c, step);
      const names = () => buttons().map((b) => b.getAttribute("aria-label") ?? "").filter((l) => /card number/.test(l));
      expect(names()).toEqual(["Wash a card number from cards.example", "Vouch for a card number from cards.example"]);
      await press(c, step, byText("Wash"), "Wash");
      expect(must(byText("Undo"), "Undo").getAttribute("aria-label")).toBe("Undo: mark a card number from cards.example again");
      expect(said()).toBe("Washed a card number from cards.example for this run. The card no longer marks it; Mini still asks you to allow this send.");
      for (const text of [...buttons().map((b) => b.getAttribute("aria-label") ?? ""), said()]) {
        expect(text).not.toContain("•");
        expect(text).not.toMatch(/\d{3,}/);
        expect(text).not.toContain("REDACTED");
      }
      // the card still shows the values as they are
      expect(env.root.querySelector(".stain-item code")?.textContent).toBe("[REDACTED-PAN]");
    });
  });
});

describe("Stain · drop card", () => {
  // Labs: Stain, wash by drop (moonshots.html#stain: "Pick up Ops desk from Contacts and drop it on any copy"). The Agent's
  // request card holds a shelf of the person's own clean addresses; picking one up (a press, Enter or a drag) and dropping it
  // on a marked address asks the host to put it in that address's place in the waiting call, the same ask as Swap for…. The
  // host still asks, with only Allow once and Don't allow; nothing here allows the call. With the lab off there is no shelf.

  const PAGE = "refunds@harbourferries-claims.example";
  const stained = (o: Partial<Step> = {}): Step => ({
    id: "s1", kind: "tool", action: "mail.send.v1", title: "Send mail · refunds", status: "waiting", startedAt: 1_000, risk: "send_publish", request: "req_1",
    input: { to: [PAGE], body: `Ref HF-2291-ZQ81-PLM, reply to ${PAGE}` },
    stain: {
      flag: "stained", from: ["harbourferries.example"], to: PAGE,
      text: `Has text from harbourferries.example that would be sent to ${PAGE}.`, fields: ["to.0", "body", "body"],
      values: [PAGE, "HF-2291-ZQ81-PLM", PAGE],
      items: [
        { origin: "harbourferries.example", value: PAGE, field: "to.0" },
        { origin: "harbourferries.example", value: "HF-2291-ZQ81-PLM", field: "body" },
        { origin: "harbourferries.example", value: PAGE, field: "body" },
      ],
    },
    ...o,
  });
  /** A clean send the person allowed earlier in this chat: its recipient is one of their clean addresses. */
  const sent = (to: string, i: number): Step => ({ id: `s0${i}`, kind: "tool", action: "mail.send.v1", title: "Send mail", status: "ok", startedAt: 1, risk: "send_publish", request: `req_0${i}`, input: { to: [to] } });
  const CLEAN = ["ops@harbourferries.example", "me@home.example"];
  const run = (steps: Step[], o: Partial<Run> = {}): Run => ({
    id: "r1", conversationId: "conv_1", title: "Change booking", prompt: "Change my sailing", status: "running",
    startedAt: 900, mode: "ask", research: false, maxSteps: 25, steps, segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui", ...o,
  });
  const conv = () => ({ id: "conv_1", title: "Booking", items: [], history: [], createdAt: 1, updatedAt: 1 }) as unknown as Conversation;

  async function setup(settings: Record<string, unknown>, r: Run) {
    const c = new Controller(stub(settings) as never, init);
    controllers.push(c);
    await c.load();
    c.set({ runs: { [r.id]: r }, conv: conv() });
    return c;
  }

  /** Record the controller's capability calls; a swap answers as the host does, after `wait` if given. */
  function record(c: Controller, calls: unknown[][], wait?: Promise<void>) {
    (c as unknown as { mini: { cap: (...a: unknown[]) => Promise<unknown> } }).mini.cap = async (...a: unknown[]) => {
      calls.push(a);
      if (a[1] === "swap" && wait) await wait;
      return a[1] === "swap" ? { request: "req_1", note: "Has text from harbourferries.example" } : {};
    };
  }
  const swapCalls = (calls: unknown[][]) => calls.filter((a) => a[0] === "actions.invoke" && a[1] === "swap");

  const show = (c: Controller, step: Step) => act(() => render(<RequestCard step={step} c={c} runId="r1" />, env.root));
  const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));
  const chips = () => [...root.querySelectorAll<HTMLButtonElement>("button.stain-chip")];
  const chip = (a: string) => must(chips().find((b) => b.querySelector(".stain-chip-addr")?.textContent === a), `the chip ${a}`);
  const targets = () => [...root.querySelectorAll<HTMLButtonElement>("button.stain-drop")];
  const buttons = () => [...root.querySelectorAll("button")];

  /**
   * A drag event carrying `types` (getData answers from `items`), as a browser's drag would. Preact listens under the lower-case
   * name only where the element has the `on…` property, which happy-dom lacks for drag events, so it listens as written there.
   */
  const DRAG_NAMES: Record<string, string> = { dragstart: "DragStart", dragover: "DragOver", drop: "Drop", dragleave: "DragLeave", dragend: "DragEnd" };
  function dragEvent(type: string, items: Record<string, string>): Event {
    const name = `on${type}` in document.createElement("button") ? type : (DRAG_NAMES[type] ?? type);
    const e = new Event(name, { bubbles: true, cancelable: true });
    const dt = { get types() { return Object.keys(items); }, getData: (t: string) => items[t] ?? "", setData: (t: string, v: string) => { items[t] = v; }, dropEffect: "none", effectAllowed: "all" };
    Object.defineProperty(e, "dataTransfer", { value: dt });
    return e;
  }

  describe("the shelf of clean addresses (Labs: Stain)", () => {
    it("lists the person's own addresses first, then contacts, members, earlier sends and typed ones, with why each is clean", () => {
      const shelf = washShelf({
        own: ["Me@Home.example"],
        contacts: [{ name: "Ops desk", address: "ops@harbourferries.example" }],
        members: [{ name: "Priya Shah", address: "priya@acme.example" }],
        membersOf: "Acme",
        sent: ["zed@else.example", "amy@else.example"],
        typed: "write to typed@mine.example please",
      });
      expect(shelf.map((a) => [a.address, a.source, a.label])).toEqual([
        ["me@home.example", "yours", "your own address"],
        ["ops@harbourferries.example", "contact", "in your contacts as Ops desk"],
        ["priya@acme.example", "member", "in your workspace Acme as Priya Shah"],
        ["amy@else.example", "sent", "you allowed a send to it before in this chat"],
        ["zed@else.example", "sent", "you allowed a send to it before in this chat"],
        ["typed@mine.example", "typed", "in your own message"],
      ]);
    });

    it("leaves out pasted addresses and anything that is not an address, and holds at most eight", () => {
      expect(washShelf({ typed: "send to pasted@else.example", pasted: ["pasted@else.example"] })).toEqual([]);
      expect(washShelf({ own: ["not an address", ""], typed: "HF-2291-ZQ81-PLM" })).toEqual([]);
      const many = Array.from({ length: 12 }, (_, i) => `p${String(i).padStart(2, "0")}@else.example`);
      expect(washShelf({ sent: many })).toHaveLength(MAX_SHELF);
    });
  });

  describe("Wash by drop on the request card (Labs: Stain)", () => {
    it("picks up a clean address with a press and drops it on a marked copy; the host is asked to swap every copy", async () => {
      const step = stained();
      const c = await setup({ labsStain: true }, run([...CLEAN.map(sent), step]));
      const calls: unknown[][] = [];
      record(c, calls);
      await show(c, step);
      expect(chips().map((b) => b.querySelector(".stain-chip-addr")?.textContent)).toEqual(["me@home.example", "ops@harbourferries.example"]);
      // both copies of the marked address take a drop; the reference, not an address, does not
      expect(targets().map((b) => b.textContent)).toEqual([PAGE, PAGE]);
      expect(targets().some((b) => b.classList.contains("armed"))).toBe(false);

      await act(() => chip("ops@harbourferries.example").click());
      expect(chip("ops@harbourferries.example").getAttribute("aria-pressed")).toBe("true");
      expect(targets().every((b) => b.classList.contains("armed"))).toBe(true);
      expect(targets()[1]?.getAttribute("aria-label")).toBe(`Drop ops@harbourferries.example on ${PAGE}`);
      expect(env.root.querySelector(".stain-shelf-say")?.textContent).toContain("Holding ops@harbourferries.example");
      expect(swapCalls(calls)).toEqual([]);

      // drop on the copy in the body: the host is asked once for the address, and every copy reads as swapped
      await act(() => must(targets()[1]).click());
      await settle();
      await show(c, step);
      expect(swapCalls(calls)).toEqual([["actions.invoke", "swap", { request: "req_1", from: PAGE, to: "ops@harbourferries.example" }]]);
      const rows = [...root.querySelectorAll(".stain-item")].map((r) => r.textContent ?? "");
      expect(rows.filter((t) => t.includes("Swapped for ops@harbourferries.example on this send. Mini still asks you to allow it."))).toHaveLength(2);
      expect(env.root.querySelector(".stain-values > .sr-only[role=status]")?.textContent).toBe(`Swapped ${PAGE} for ops@harbourferries.example on this send. Mini still asks you to allow it.`);
      // nothing left to drop on: no shelf, no targets; the step and its stain are as the run recorded them; still a review
      expect(chips()).toEqual([]);
      expect(targets()).toEqual([]);
      expect(c.state.runs.r1?.steps.at(-1)?.stain).toEqual(stained().stain);
      expect(buttons().some((b) => b.textContent?.trim() === "Review to allow or deny")).toBe(true);
      expect(buttons().some((b) => /^Allow/.test(b.textContent ?? ""))).toBe(false);
    });

    it("drops by dragging a chip onto a marked copy; a drag of anything else is not taken", async () => {
      const step = stained();
      const c = await setup({ labsStain: true }, run([...CLEAN.map(sent), step]));
      const calls: unknown[][] = [];
      record(c, calls);
      await show(c, step);
      // plain text dragged from elsewhere: the target does not take it, and nothing is asked
      const plain = dragEvent("dragover", { "text/plain": "evil@else.example" });
      await act(() => { must(targets()[0]).dispatchEvent(plain); });
      expect(plain.defaultPrevented).toBe(false);
      await act(() => { must(targets()[0]).dispatchEvent(dragEvent("drop", { "text/plain": "evil@else.example" })); });
      await settle();
      expect(swapCalls(calls)).toEqual([]);

      const items: Record<string, string> = {};
      await act(() => { chip("me@home.example").dispatchEvent(dragEvent("dragstart", items)); });
      expect(items).toEqual({ [STAIN_DRAG_TYPE]: "me@home.example" });
      const over = dragEvent("dragover", items);
      await act(() => { must(targets()[0]).dispatchEvent(over); });
      expect(over.defaultPrevented).toBe(true);
      expect(targets()[0]?.classList.contains("over")).toBe(true);
      await act(() => { must(targets()[0]).dispatchEvent(dragEvent("drop", items)); });
      await settle();
      expect(swapCalls(calls)).toEqual([["actions.invoke", "swap", { request: "req_1", from: PAGE, to: "me@home.example" }]]);
    });

    it("a forged drop of an address that is not on the shelf asks nothing", async () => {
      const step = stained();
      const c = await setup({ labsStain: true }, run([...CLEAN.map(sent), step]));
      const calls: unknown[][] = [];
      record(c, calls);
      await show(c, step);
      await act(() => { must(targets()[0]).dispatchEvent(dragEvent("drop", { [STAIN_DRAG_TYPE]: "evil@else.example" })); });
      await settle();
      expect(swapCalls(calls)).toEqual([]);
      expect(await c.dropStain("r1", "s1", PAGE, "evil@else.example")).toBe(false);
      expect(swapCalls(calls)).toEqual([]);
    });

    it("Escape puts the held address down without closing anything; W on a marked copy opens the Swap menu", async () => {
      const step = stained();
      const c = await setup({ labsStain: true }, run([...CLEAN.map(sent), step]));
      const calls: unknown[][] = [];
      record(c, calls);
      await show(c, step);
      await act(() => chip("me@home.example").click());
      const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      let reached = false;
      const outer = () => { reached = true; };
      env.root.addEventListener("keydown", outer);
      await act(() => { must(targets()[0]).dispatchEvent(esc); });
      env.root.removeEventListener("keydown", outer);
      expect(reached).toBe(false);
      expect(chip("me@home.example").getAttribute("aria-pressed")).toBe("false");
      expect(targets().some((b) => b.classList.contains("armed"))).toBe(false);
      // with nothing held, a press on a copy (or W) chooses instead of dropping
      await act(() => { must(targets()[0]).dispatchEvent(new KeyboardEvent("keydown", { key: "w", bubbles: true, cancelable: true })); });
      expect(env.root.querySelector(".stain-swap")).toBeTruthy();
      // Escape with the menu open closes the menu only, with the focus back on the copy that opened it
      const close = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      await act(() => { must(targets()[0]).dispatchEvent(close); });
      expect(close.defaultPrevented).toBe(true);
      expect(env.root.querySelector(".stain-swap")).toBeNull();
      expect(document.activeElement).toBe(targets()[0]);
      // Escape with nothing held and nothing open is left to the card
      const free = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      await act(() => { must(targets()[0]).dispatchEvent(free); });
      expect(free.defaultPrevented).toBe(false);
      expect(swapCalls(calls)).toEqual([]);
    });

    it("asks the host once while a drop is in flight", async () => {
      const step = stained();
      const c = await setup({ labsStain: true }, run([...CLEAN.map(sent), step]));
      const calls: unknown[][] = [];
      let release!: () => void;
      record(c, calls, new Promise<void>((r) => { release = r; }));
      const first = c.dropStain("r1", "s1", PAGE, "me@home.example");
      expect(await c.dropStain("r1", "s1", PAGE, "ops@harbourferries.example")).toBe(false);
      release();
      expect(await first).toBe(true);
      expect(swapCalls(calls)).toHaveLength(1);
      // once swapped, the address takes no further drop
      expect(c.stainCanDrop("r1", "s1", PAGE)).toBe(false);
      expect(await c.dropStain("r1", "s1", PAGE, "ops@harbourferries.example")).toBe(false);
      expect(swapCalls(calls)).toHaveLength(1);
    });

    it("Undo swap on a dropped address puts the marked address back, with its drop and Swap offers again", async () => {
      const step = stained();
      const c = await setup({ labsStain: true }, run([...CLEAN.map(sent), step]));
      const calls: unknown[][] = [];
      record(c, calls);
      await show(c, step);
      // before a swap the shelf says a swap can be undone, never that it can't
      expect(env.root.querySelector(".stain-shelf")?.textContent).toContain("You can undo a swap on its row while the send waits.");
      expect(env.root.textContent).not.toContain("can't be undone");
      await act(() => chip("me@home.example").click());
      await act(() => must(targets()[0]).click());
      await settle();
      await show(c, step);
      expect(swapCalls(calls)).toHaveLength(1);
      // each swapped copy offers Undo swap; one press asks the host once to put the request back
      const undos = () => buttons().filter((b) => b.textContent?.trim() === "Undo swap");
      expect(undos()).toHaveLength(2);
      expect(undos()[0]?.getAttribute("aria-label")).toBe(`Undo swap: put ${PAGE} back on this send`);
      await act(() => must(undos()[0]).click());
      await settle();
      await show(c, step);
      expect(calls.filter((a) => a[0] === "actions.invoke" && a[1] === "unswap")).toEqual([["actions.invoke", "unswap", { request: "req_1" }]]);
      expect(c.stainSwapsOf("req_1")).toEqual([]);
      expect(env.root.textContent).not.toContain("Swapped for");
      expect(undos()).toEqual([]);
      // the marked address takes a drop and a Swap again; the host still asks, the card still only reviews
      expect(targets().map((b) => b.textContent)).toEqual([PAGE, PAGE]);
      expect(chips().length).toBeGreaterThan(0);
      expect(c.stainCanDrop("r1", "s1", PAGE)).toBe(true);
      expect(buttons().some((b) => /^Allow/.test(b.textContent ?? ""))).toBe(false);
      // and a new drop swaps again
      expect(await c.dropStain("r1", "s1", PAGE, "ops@harbourferries.example")).toBe(true);
      expect(swapCalls(calls)).toHaveLength(2);
    });

    it("a refused undo changes nothing on the card and says so", async () => {
      const step = stained();
      const c = await setup({ labsStain: true }, run([...CLEAN.map(sent), step]));
      const calls: unknown[][] = [];
      (c as unknown as { mini: { cap: (...a: unknown[]) => Promise<unknown> } }).mini.cap = async (...a: unknown[]) => {
        calls.push(a);
        if (a[1] === "unswap") throw new Error("That request just changed. Try again.");
        return a[1] === "swap" ? { request: "req_1", note: "Has text from harbourferries.example" } : {};
      };
      expect(await c.dropStain("r1", "s1", PAGE, "me@home.example")).toBe(true);
      await show(c, step);
      await act(() => must(buttons().find((b) => b.textContent?.trim() === "Undo swap")).click());
      await settle();
      await show(c, step);
      expect(c.stainSwapsOf("req_1")).toEqual([{ from: PAGE, to: "me@home.example" }]);
      expect(env.root.textContent).toContain("Swapped for me@home.example on this send. Mini still asks you to allow it.");
      expect(env.root.textContent).toContain("The swap was not undone. Nothing changed.");
    });

    it("no shelf for a washable address, a step that is not waiting, or with the lab off", async () => {
      // the address is in the person's own message: Wash, not a drop
      const step = stained();
      const own = await setup({ labsStain: true }, run([...CLEAN.map(sent), step], { prompt: `Email ${PAGE} to change my sailing` }));
      await show(own, step);
      expect(chips()).toEqual([]);
      expect(targets()).toEqual([]);
      expect(own.stainShelf("r1", "s1")).toEqual([]);
      expect(await own.dropStain("r1", "s1", PAGE, "me@home.example")).toBe(false);

      const doneStep = stained({ status: "ok" });
      const done = await setup({ labsStain: true }, run([...CLEAN.map(sent), doneStep]));
      await show(done, doneStep);
      expect(chips()).toEqual([]);
      expect(done.stainShelf("r1", "s1")).toEqual([]);

      const off = await setup({}, run([...CLEAN.map(sent), step]));
      const calls: unknown[][] = [];
      record(off, calls);
      await show(off, step);
      expect(chips()).toEqual([]);
      expect(targets()).toEqual([]);
      expect(off.stainShelf("r1", "s1")).toEqual([]);
      expect(await off.dropStain("r1", "s1", PAGE, "me@home.example")).toBe(false);
      expect(swapCalls(calls)).toEqual([]);
    });

    it("no drop when the host holds no stain for the request (no origin is a site), so it is never asked to swap", async () => {
      // Text from a tool (not a site): the call asked the ordinary way and the host would answer "not_stained" to a swap.
      const tool = "mcp__harbourdesk__read_notice";
      const flag = must(stained().stain, "stain");
      const step = stained({ stain: { ...flag, from: [tool], items: must(flag.items, "items").map((i) => ({ ...i, origin: tool })) } });
      const c = await setup({ labsStain: true }, run([...CLEAN.map(sent), step]));
      const calls: unknown[][] = [];
      record(c, calls);
      await show(c, step);
      expect(chips()).toEqual([]);
      expect(targets()).toEqual([]);
      expect(c.stainShelf("r1", "s1")).toEqual([]);
      expect(await c.dropStain("r1", "s1", PAGE, "me@home.example")).toBe(false);
      expect(swapCalls(calls)).toEqual([]);
    });

    it("turning the lab off while an address is held puts it down; on again, nothing is held", async () => {
      const step = stained();
      const settings: Record<string, unknown> = { labsStain: true };
      const c = await setup(settings, run([...CLEAN.map(sent), step]));
      await show(c, step);
      await act(() => chip("ops@harbourferries.example").click());
      expect(targets().every((b) => b.classList.contains("armed"))).toBe(true);

      settings.labsStain = false;
      await show(c, step);
      expect(chips()).toEqual([]);
      expect(targets()).toEqual([]);

      settings.labsStain = true;
      await show(c, step);
      expect(chip("ops@harbourferries.example").getAttribute("aria-pressed")).toBe("false");
      expect(targets().some((b) => b.classList.contains("armed"))).toBe(false);
      expect(env.root.querySelector(".stain-shelf-say")?.textContent ?? "").not.toContain("Holding");
    });
  });
});

describe("Stain · kept card", () => {
  // Labs: Stain, washes and vouches kept across a reload, in a real DOM. A wash comes back on its own run's card after a new
  // view, a vouch only on its own step; the memory sheet lists them with when they end and Take back; a press that ended, a
  // deleted chat or the lab off brings nothing back. They are kept in the Agent's own host storage (the SDK's `kv`, shared by
  // every view here, as the host's is), so a new view on the same storage is a reload. Nothing here allows the call: the card
  // still sends the person to the shell's review, and the step's stain is untouched.

  const REFUNDS = "refunds@harbourferries-claims.example";
  const stained = (o: Partial<Step> = {}): Step => ({
    id: "s1", kind: "tool", action: "mail.send.v1", title: "Send mail · refunds", status: "waiting", startedAt: 1_000, risk: "send_publish", request: "req_1",
    input: { to: [REFUNDS], body: "Ref HF-2291-ZQ81-PLM" },
    stain: {
      flag: "stained", from: ["harbourferries.example"], to: REFUNDS,
      text: `Has text from harbourferries.example that would be sent to ${REFUNDS}.`, fields: ["to.0", "body"],
      values: [REFUNDS, "HF-2291-ZQ81-PLM"],
      items: [
        { origin: "harbourferries.example", value: REFUNDS, field: "to.0" },
        { origin: "harbourferries.example", value: "HF-2291-ZQ81-PLM", field: "body", page: { before: "Day return €22, booking ref ", text: "HF-2291-ZQ81-PLM", after: ". To change a sailing, email" } },
      ],
    },
    ...o,
  });
  const run = (steps: Step[], o: Partial<Run> = {}): Run => ({
    id: "r1", conversationId: "conv_1", title: "Change booking", prompt: `Email ${REFUNDS} to change my sailing`, status: "waiting",
    startedAt: 900, mode: "ask", research: false, maxSteps: 25, steps, segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui", ...o,
  });
  const conv = (o: Partial<Conversation> = {}) => ({ id: "conv_1", title: "Booking", items: [], history: [], createdAt: 1, updatedAt: 1, ...o }) as unknown as Conversation;

  async function setup(settings: Record<string, unknown>, r: Run, cv = conv()) {
    const c = new Controller(stub(settings) as never, init);
    controllers.push(c);
    await c.load();
    await c.stainStored();
    c.set({ runs: { [r.id]: r }, conv: cv });
    return c;
  }

  const show = (c: Controller, step: Step) => act(() => render(<RequestCard step={step} c={c} runId="r1" />, env.root));
  const press = async (c: Controller, step: Step, b: HTMLButtonElement | undefined) => {
    await act(() => b!.click());
    await show(c, step);
  };
  const buttons = () => [...root.querySelectorAll("button")];
  const byText = (t: string) => buttons().find((b) => b.textContent?.trim() === t);
  type Kept = { how: string; runId: string; conversationId: string; workspace: string; until: number; at: number };
  const kept = () => (data.get(STAIN_KEPT_KEY) ?? []) as Kept[];
  /** Every change written through to storage. */
  const stored = (c: Controller) => act(() => c.stainStored());

  describe("washes and vouches kept across a reload (Labs: Stain)", () => {
    it("brings a wash back on its own run's card after a reload, lists it, and Take back marks it again", async () => {
      const step = stained();
      const a = await setup({ labsStain: true }, run([step]));
      await show(a, step);
      await press(a, step, byText("Wash"));
      await stored(a);
      expect(kept()).toMatchObject([{ how: "wash", runId: "r1", conversationId: "conv_1", workspace: "test" }]);
      // in host storage, not the page's
      expect(localStorage.getItem(STAIN_KEPT_KEY)).toBeNull();
      expect(kept()[0]!.until - kept()[0]!.at).toBe(WASH_KEEP_MS);
      a.dispose();

      // a new view (a reload) of the same chat and run
      const b = await setup({ labsStain: true }, run([step]));
      await show(b, step);
      expect(env.root.querySelector(".stain-item.washed")?.textContent).toContain("Washed by you: it is in your own message.");
      // still only a one-time yes in the shell's review; the step's stain is what the host is told
      expect(env.root.querySelector(".stain-note.clean")).toBeNull();
      expect(byText("Review to allow or deny")).toBeTruthy();
      expect(buttons().some((x) => /^Allow/.test(x.textContent ?? ""))).toBe(false);
      expect(b.state.runs.r1!.steps[0]!.stain).toEqual(stained().stain);

      // the memory sheet lists it, with its end
      await act(() => render(<StainKept c={b} />, env.root));
      expect(env.root.textContent).toContain("Washes and vouches you pressed");
      expect(env.root.textContent).toContain(REFUNDS);
      expect(env.root.textContent).toContain("Washed in its chat: in your own message. From harbourferries.example.");
      expect(env.root.textContent).toContain("Ends in 23 h");
      await act(() => byText("Take back")!.click());
      await stored(b);
      expect(data.has(STAIN_KEPT_KEY)).toBe(false);
      await show(b, step);
      expect(env.root.querySelector(".stain-item.washed")).toBeNull();
      expect(byText("Wash")).toBeTruthy();
    });

    it("a kept wash covers nothing in another run of another chat", async () => {
      const step = stained();
      const a = await setup({ labsStain: true }, run([step]));
      await show(a, step);
      await press(a, step, byText("Wash"));
      await stored(a);
      a.dispose();
      expect(kept()).toHaveLength(1);
      const b = await setup({ labsStain: true }, run([step], { id: "r2", conversationId: "conv_2", prompt: "Change my sailing" }), conv({ id: "conv_2" }));
      await act(() => render(<RequestCard step={step} c={b} runId="r2" />, env.root));
      expect(env.root.querySelector(".stain-item.washed")).toBeNull();
      expect(byText("Wash")).toBeUndefined();
    });

    it("brings a vouch back only on its own step after a reload", async () => {
      const step = stained();
      const a = await setup({ labsStain: true }, run([step]));
      await show(a, step);
      const vouchFor = buttons().filter((x) => x.textContent?.trim() === "Vouch…")[0]!;
      await act(() => vouchFor.click());
      // the vouch needs the exact text ticked in its page text
      await act(() => must([...root.querySelectorAll<HTMLButtonElement>("button.stain-word")].find((b) => b.textContent === "HF-2291-ZQ81-PLM"), "word button").click());
      await act(() => new Promise((r) => setTimeout(r, VOUCH_ARM_MS + 50)));
      await press(a, step, byText("I checked this"));
      await stored(a);
      a.dispose();

      const other = stained({ id: "s2" });
      const b = await setup({ labsStain: true }, run([step, other]));
      await show(b, step);
      expect(env.root.querySelector(".stain-item.vouched")?.textContent).toContain("You vouched for this send only: you checked it.");
      await show(b, other);
      expect(env.root.querySelector(".stain-item.vouched")).toBeNull();

      await act(() => render(<StainKept c={b} />, env.root));
      expect(env.root.textContent).toContain("Vouched for one send: you checked it. From harbourferries.example.");
      await act(() => byText("Take back all")!.click());
      await stored(b);
      expect(data.has(STAIN_KEPT_KEY)).toBe(false);
    });

    it("brings back nothing that ended, nothing of a deleted chat, and nothing with the lab off", async () => {
      const step = stained();
      const a = await setup({ labsStain: true }, run([step]));
      await show(a, step);
      await press(a, step, byText("Wash"));
      await stored(a);
      a.dispose();
      const saved = kept();

      // ended: the press was made over a day ago
      data.set(STAIN_KEPT_KEY, saved.map((e) => ({ ...e, at: e.at - WASH_KEEP_MS, until: e.until - WASH_KEEP_MS })));
      const b = await setup({ labsStain: true }, run([step]));
      await show(b, step);
      expect(env.root.querySelector(".stain-item.washed")).toBeNull();
      b.dispose();

      // edited in storage to last two days, or to cover another value: not believed
      data.set(STAIN_KEPT_KEY, saved.map((e) => ({ ...e, until: e.at + 2 * WASH_KEEP_MS })));
      const e1 = await setup({ labsStain: true }, run([step]));
      await show(e1, step);
      expect(env.root.querySelector(".stain-item.washed")).toBeNull();
      e1.dispose();
      data.set(STAIN_KEPT_KEY, saved.map((e) => ({ ...e, key: "hf-2291-zq81-plm" })));
      const e2 = await setup({ labsStain: true }, run([step]));
      expect(e2.stainRecord("r1")).toBeUndefined();
      e2.dispose();

      // the lab off: nothing is read or shown
      data.set(STAIN_KEPT_KEY, saved);
      const off = await setup({}, run([step]));
      expect(off.stainRecord("r1")).toBeUndefined();
      await act(() => render(<StainKept c={off} />, env.root));
      expect(env.root.textContent).toBe("");
      off.dispose();

      // a deleted chat takes its kept presses with it
      const d = await setup({ labsStain: true }, run([step]));
      expect(d.stainRecord("r1")?.entries).toHaveLength(1);
      (d as unknown as { forgetDeleted(id: string, runs: string[]): void }).forgetDeleted("conv_1", ["r1"]);
      await stored(d);
      expect(data.has(STAIN_KEPT_KEY)).toBe(false);
    });

    it("moves presses kept in localStorage by an older version into host storage once", async () => {
      const step = stained();
      const a = await setup({ labsStain: true }, run([step]));
      await show(a, step);
      await press(a, step, byText("Wash"));
      await stored(a);
      a.dispose();
      const saved = kept();
      data.clear();
      localStorage.setItem(STAIN_KEPT_KEY, JSON.stringify(saved));
      const b = await setup({ labsStain: true }, run([step]));
      await show(b, step);
      expect(env.root.querySelector(".stain-item.washed")?.textContent).toContain("Washed by you: it is in your own message.");
      expect(kept()).toEqual(saved);
      expect(localStorage.getItem(STAIN_KEPT_KEY)).toBeNull();
    });

    it("two views of the Agent pressing at once keep both presses", async () => {
      const step = stained();
      const other = stained({ id: "s2", request: "req_2" });
      const a = await setup({ labsStain: true }, run([step]));
      const b = await setup({ labsStain: true }, run([other], { id: "r2", conversationId: "conv_2", prompt: `Email ${REFUNDS} please` }), conv({ id: "conv_2" }));
      await show(a, step);
      await press(a, step, byText("Wash"));
      await act(() => render(<RequestCard step={other} c={b} runId="r2" />, env.root));
      await act(() => must(byText("Wash"), "Wash").click());
      await stored(a);
      await stored(b);
      expect(kept().map((e) => e.runId).sort()).toEqual(["r1", "r2"]);
    });

    it("forgetting an address the person allowed a send to takes back the wash it gave", async () => {
      data.set(STAIN_SENT_KEY, [{ address: "priya@acme.example", workspace: "test", at: 1 }]);
      const step = stained({
        input: { to: ["priya@acme.example"] },
        stain: { flag: "stained", from: ["harbourferries.example"], to: "priya@acme.example", text: "Has text.", fields: ["to.0"], values: ["priya@acme.example"], items: [{ origin: "harbourferries.example", value: "priya@acme.example", field: "to.0" }] },
      });
      const c = await setup({ labsStain: true }, run([step], { prompt: "Change my sailing" }));
      await show(c, step);
      await press(c, step, byText("Wash"));
      await stored(c);
      expect(kept()).toHaveLength(1);
      await act(() => render(<StainSent c={c} />, env.root));
      await act(() => byText("Forget all")!.click());
      await stored(c);
      expect(data.has(STAIN_KEPT_KEY)).toBe(false);
      expect(data.has(STAIN_SENT_KEY)).toBe(false);
      await show(c, step);
      expect(env.root.querySelector(".stain-item.washed")).toBeNull();
    });
  });
});

describe("Stain · wash card", () => {
  // Labs: Stain, the wash and Vouch on the Agent's request card in a real DOM. A value the person typed can be washed with their
  // press, any other value can be vouched for this one send after a short wait, and nothing here allows the call: the card
  // still sends the person to the shell's review. With the lab off the card shows none of it.

  /** The page text the reference came from, as the agent read it. */
  const SOURCE = { before: "… Changing a booking. Day return €22, booking ref ", text: "HF-2291-ZQ81-PLM", after: ". Write to refunds@harbourferries-claims.example …" };
  const stained = (o: Partial<Step> = {}): Step => ({
    id: "s1", kind: "tool", action: "mail.send.v1", title: "Send mail · refunds", status: "waiting", startedAt: 1_000, risk: "send_publish", request: "req_1",
    input: { to: ["refunds@harbourferries-claims.example"], body: "Ref HF-2291-ZQ81-PLM" },
    stain: {
      flag: "stained", from: ["harbourferries.example"], to: "refunds@harbourferries-claims.example",
      text: "Has text from harbourferries.example that would be sent to refunds@harbourferries-claims.example.", fields: ["to.0", "body"],
      values: ["refunds@harbourferries-claims.example", "HF-2291-ZQ81-PLM"],
      items: [
        { origin: "harbourferries.example", value: "refunds@harbourferries-claims.example", field: "to.0" },
        { origin: "harbourferries.example", value: "HF-2291-ZQ81-PLM", field: "body", page: SOURCE },
      ],
    },
    ...o,
  });
  const run = (steps: Step[], o: Partial<Run> = {}): Run => ({
    id: "r1", conversationId: "conv_1", title: "Change booking", prompt: "Email refunds@harbourferries-claims.example to change my sailing", status: "running",
    startedAt: 900, mode: "ask", research: false, maxSteps: 25, steps, segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui", ...o,
  });
  const conv = (o: Partial<Conversation> = {}) => ({ id: "conv_1", title: "Booking", items: [], history: [], createdAt: 1, updatedAt: 1, ...o }) as unknown as Conversation;

  async function setup(settings: Record<string, unknown>, r: Run, cv = conv()) {
    const c = new Controller(stub(settings) as never, init);
    controllers.push(c);
    await c.load();
    c.set({ runs: { [r.id]: r }, conv: cv });
    return c;
  }

  const show = (c: Controller, step: Step) => act(() => render(<RequestCard step={step} c={c} runId="r1" />, env.root));
  /** A press, then the render the pane's `useCtl` would do on the controller's change. */
  const press = async (c: Controller, step: Step, b: HTMLButtonElement | undefined) => {
    await act(() => b!.click());
    await show(c, step);
  };
  const buttons = () => [...root.querySelectorAll("button")];
  const byText = (t: string) => buttons().find((b) => b.textContent?.trim() === t);
  const byWord = (t: string) => [...root.querySelectorAll<HTMLButtonElement>("button.stain-word")].find((b) => b.textContent === t);

  describe("the wash and Vouch on the request card (Labs: Stain)", () => {
    it("tells the host what was washed and vouched for on a waiting step, and nothing once the step is done", async () => {
      const step = stained();
      const c = await setup({ labsStain: true }, run([step]));
      const calls: unknown[][] = [];
      (c as unknown as { mini: { cap: (...a: unknown[]) => Promise<unknown> } }).mini.cap = async (...a: unknown[]) => { calls.push(a); return {}; };
      const key = "HF-2291-ZQ81-PLM";
      expect(c.vouchStain("r1", "s1", key, "checked", key)).toBe(true);
      expect(calls).toEqual([["actions.invoke", "vouched", { request: "req_1", washed: null, vouched: { count: 1, of: 2 } }]]);
      expect(c.unwashStain("r1", "s1", key)).toBe(true);
      expect(calls[1]).toEqual(["actions.invoke", "vouched", { request: "req_1", washed: null, vouched: null }]);
      // a wash pressed on the waiting card is told the same way (a value the person typed: their own message)
      expect(c.washStain("r1", "s1", "refunds@harbourferries-claims.example")).toBe(true);
      expect(calls[2]).toEqual(["actions.invoke", "vouched", { request: "req_1", washed: { count: 1, of: 2 }, vouched: null }]);

      const done = stained({ status: "ok" });
      const d = await setup({ labsStain: true }, run([done]));
      const after: unknown[][] = [];
      (d as unknown as { mini: { cap: (...a: unknown[]) => Promise<unknown> } }).mini.cap = async (...a: unknown[]) => { after.push(a); return {}; };
      d.vouchStain("r1", "s1", key, "checked", key);
      expect(after).toEqual([]);
    });

    it("shows nothing about stains with the lab off", async () => {
      const step = stained();
      const c = await setup({}, run([step]));
      await show(c, step);
      expect(env.root.querySelector(".stain-values")).toBeNull();
      expect(byText("Wash")).toBeUndefined();
    });

    it("washes a value the person typed with their press; the next call with it shows washed; Undo marks it again", async () => {
      const step = stained();
      const c = await setup({ labsStain: true }, run([step]));
      await show(c, step);
      const rows = [...root.querySelectorAll(".stain-item")];
      expect(rows).toHaveLength(2);
      expect(rows[0]!.textContent).toContain("From harbourferries.example, and in your own message.");
      expect(rows[1]!.textContent).toContain("From harbourferries.example.");
      // the card still sends the person to the shell's review to allow it; nothing here allows
      expect(byText("Review to allow or deny")).toBeTruthy();
      expect(buttons().some((b) => /^Allow/.test(b.textContent ?? ""))).toBe(false);

      await press(c, step, byText("Wash"));
      expect(env.root.querySelector(".stain-item.washed")?.textContent).toContain("Washed by you: it is in your own message.");
      expect(byText("Undo")).toBeTruthy();
      // the step and its stain are untouched (the host is told the same stain)
      expect(c.state.runs.r1!.steps[0]!.stain).toEqual(stained().stain);

      // a later call in the same run carrying the washed value
      const later = stained({ id: "s2", input: { to: "refunds@harbourferries-claims.example" }, stain: { ...stained().stain!, items: [stained().stain!.items![0]!], values: ["refunds@harbourferries-claims.example"], fields: ["to"] } });
      c.set({ runs: { r1: run([{ ...step, status: "ok" }, later]) } });
      await show(c, later);
      expect(env.root.querySelector(".stain-item.washed")).toBeTruthy();
      expect(env.root.querySelector(".stain-note.clean")?.textContent).toContain("Mini still asks");

      await press(c, later, byText("Undo"));
      expect(env.root.querySelector(".stain-item.washed")).toBeNull();
      expect(byText("Wash")).toBeTruthy();
    });

    it("does not count a mail thread's words as the person's own", async () => {
      const step = stained();
      const c = await setup({ labsStain: true }, run([step]), conv({ mailOf: "bot_1" }));
      await show(c, step);
      expect(byText("Wash")).toBeUndefined();
      expect(c.washStain("r1", "s1", "refunds@harbourferries-claims.example")).toBe(false);
    });

    it("vouches for one value for this send only, once its exact text is ticked in the page text and after a short wait", async () => {
      const step = stained();
      const c = await setup({ labsStain: true }, run([step]));
      await show(c, step);
      await act(() => byText("Vouch…")!.click());
      expect(env.root.querySelector(".stain-vouch")?.textContent).toContain("in the text from harbourferries.example:");
      // the page text, word by word, with nothing ticked or marked for the person
      const words = [...root.querySelectorAll<HTMLButtonElement>("button.stain-word")];
      expect(words.map((w) => w.textContent).join(" ")).toBe("… Changing a booking. Day return €22, booking ref HF-2291-ZQ81-PLM . Write to refunds@harbourferries-claims.example …");
      expect(words.every((w) => w.getAttribute("aria-pressed") === "false")).toBe(true);
      await act(() => new Promise((r) => setTimeout(r, VOUCH_ARM_MS + 50)));
      // armed by time, but nothing ticked: still off
      expect(must(byText("I wrote this"), "I wrote this").disabled).toBe(true);
      expect(env.root.querySelector(".stain-pick")?.textContent).toBe("Tick its words in the page text, or drag across them.");
      // a wrong word is not the value
      await act(() => must(byWord("ref"), "ref").click());
      expect(must(byText("I checked this"), "I checked this").disabled).toBe(true);
      expect(env.root.querySelector(".stain-pick")?.textContent).toBe("That is not the exact text on the card yet.");
      // the value and one word more is not the value either
      await act(() => must(byWord("HF-2291-ZQ81-PLM"), "HF-2291-ZQ81-PLM").click());
      expect(must(byText("I checked this"), "I checked this").disabled).toBe(true);
      await act(() => must(byWord("ref"), "ref").click());
      expect(env.root.querySelector(".stain-pick")?.textContent).toBe("That is the exact text from harbourferries.example.");
      expect(must(byWord("HF-2291-ZQ81-PLM"), "HF-2291-ZQ81-PLM").getAttribute("aria-pressed")).toBe("true");
      await press(c, step, byText("I checked this"));
      expect(env.root.querySelector(".stain-item.vouched")?.textContent).toContain("You vouched for this send only: you checked it.");

      // another step with the same value is still marked
      const other = stained({ id: "s3" });
      c.set({ runs: { r1: run([{ ...step, status: "ok" }, other]) } });
      await show(c, other);
      expect(env.root.querySelector(".stain-item.vouched")).toBeNull();
      expect(byText("Vouch…")).toBeTruthy();
    });
  });

  describe("Vouch from the source (Labs: Stain)", () => {
    it("moves between the words with the arrow keys as one tab stop", async () => {
      const step = stained();
      const c = await setup({ labsStain: true }, run([step]));
      await show(c, step);
      await act(() => must(byText("Vouch…"), "Vouch…").click());
      const words = () => [...root.querySelectorAll<HTMLButtonElement>("button.stain-word")];
      expect(words().filter((w) => w.tabIndex === 0)).toHaveLength(1);
      must(words()[0], "first word").focus();
      const key = (k: string) => act(() => { must(document.activeElement, "focused element").dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });
      await key("End");
      expect(document.activeElement).toBe(words().at(-1));
      await key("ArrowLeft");
      expect(document.activeElement).toBe(words().at(-2));
      await key("Home");
      expect(document.activeElement).toBe(words()[0]);
      expect(words().filter((w) => w.tabIndex === 0)).toEqual([words()[0]]);
    });

    it("offers no vouch when Mini no longer has the page text; the card still sends the person to the review", async () => {
      const old = stained();
      must(must(old.stain, "stain").items, "stain items")[1] = { origin: "harbourferries.example", value: "HF-2291-ZQ81-PLM", field: "body" };
      const c = await setup({ labsStain: true }, run([old]));
      await show(c, old);
      await act(() => must(byText("Vouch…"), "Vouch…").click());
      expect(env.root.querySelector(".stain-vouch")?.textContent).toContain("Mini no longer has the page text this came from");
      expect(byText("I wrote this")).toBeUndefined();
      expect(byText("I checked this")).toBeUndefined();
      expect(byText("Review to allow or deny")).toBeTruthy();
      // and the controller keeps nothing, whatever text it is handed
      expect(c.vouchStain("r1", "s1", "HF-2291-ZQ81-PLM", "checked", "HF-2291-ZQ81-PLM")).toBe(false);
      await act(() => must(byText("Close"), "Close").click());
      expect(env.root.querySelector(".stain-vouch")).toBeNull();
    });

    it("keeps a vouch only for the exact text, checked again by the controller", async () => {
      const step = stained();
      const c = await setup({ labsStain: true }, run([step]));
      expect(c.vouchStain("r1", "s1", "HF-2291-ZQ81-PLM", "checked", "HF-2291-ZQ81-PLX")).toBe(false);
      expect(c.vouchStain("r1", "s1", "HF-2291-ZQ81-PLM", "checked", "")).toBe(false);
      expect(c.stainRecord("r1")).toBeUndefined();
      expect(c.vouchStain("r1", "s1", "HF-2291-ZQ81-PLM", "checked", "HF-2291-ZQ81-PLM.")).toBe(true);
      // the step, its stain and what the host is told are untouched
      expect(must(must(c.state.runs.r1, "run r1").steps[0], "step").stain).toEqual(stained().stain);
    });
  });

  describe("what feeds the wash (Labs: Stain)", () => {
    const PORTAL_ME = { user: { id: "u1", email: "me@acme.example", name: "Me" } };
    const MEMBERS = { members: [{ userId: "u1", email: "me@acme.example", name: "Me" }, { userId: "u2", email: "priya@acme.example", name: "Priya Shah", role: "member" }] };
    const team = (settings: Record<string, unknown>, asked: string[]) => {
      const st = stub(settings) as ReturnType<typeof stub> & { portal?: unknown };
      st.context = { account: "acc", org: "acc/o1", workspace: "acc/o1/ws1" } as never;
      st.portal = {
        request: async (account: string, method: string, path: string) => {
          asked.push(`${account} ${method} ${path}`);
          return path === "/me" ? PORTAL_ME : MEMBERS;
        },
      };
      return st;
    };
    const toPriya = (o: Partial<Step> = {}) => stained({
      input: { to: ["priya@acme.example"], body: "Ref HF-2291-ZQ81-PLM" },
      stain: {
        flag: "stained", from: ["harbourferries.example"], to: "priya@acme.example", text: "Has text from harbourferries.example that would be sent to acme.example.",
        fields: ["to.0", "body"], values: ["priya@acme.example", "HF-2291-ZQ81-PLM"],
        items: [{ origin: "harbourferries.example", value: "priya@acme.example", field: "to.0" }, { origin: "harbourferries.example", value: "HF-2291-ZQ81-PLM", field: "body" }],
      },
      ...o,
    });
    const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));

    it("in a team workspace, a member's address from the person's own portal can be washed; the host still asks", async () => {
      const asked: string[] = [];
      const c = new Controller(team({ labsStain: true }, asked) as never, init);
      controllers.push(c);
      await c.load();
      const step = toPriya();
      c.set({ runs: { r1: run([step], { prompt: "Change my sailing" }) }, conv: conv(), workspaceName: "Acme" });
      await show(c, step);
      await settle();
      await show(c, step);
      expect(asked).toEqual(["acc GET /me", "acc GET /workspaces/ws1/members"]);
      expect(env.root.querySelector(".stain-item.washable")?.textContent).toContain("From harbourferries.example, and in your workspace Acme as Priya Shah.");
      await press(c, step, byText("Wash"));
      expect(env.root.querySelector(".stain-item.washed")?.textContent).toContain("Washed by you: it is a member of your team workspace.");
      expect(c.state.runs.r1!.steps[0]!.stain).toEqual(toPriya().stain);
      expect(byText("Review to allow or deny")).toBeTruthy();
      expect(buttons().some((b) => /^Allow/.test(b.textContent ?? ""))).toBe(false);
      // read once, not on every render
      await show(c, step);
      await settle();
      expect(asked).toHaveLength(2);
    });

    it("asks the portal nothing with the lab off", async () => {
      const asked: string[] = [];
      const c = new Controller(team({}, asked) as never, init);
      controllers.push(c);
      await c.load();
      const step = toPriya();
      c.set({ runs: { r1: run([step]) }, conv: conv() });
      await show(c, step);
      await settle();
      expect(asked).toEqual([]);
      expect(c.stainKnown("r1").members).toBeUndefined();
    });

    describe("the person's own address in a personal workspace, from the host", () => {
      const toMe = (o: Partial<Step> = {}) => stained({
        input: { to: ["Me <me@home.example>", "stranger@else.example"], body: "Ref HF-2291-ZQ81-PLM" },
        stain: {
          flag: "stained", from: ["harbourferries.example"], to: "me@home.example", text: "Has text from harbourferries.example that would be sent to home.example.",
          fields: ["to.0", "to.1", "body"], values: ["me@home.example", "stranger@else.example", "HF-2291-ZQ81-PLM"],
          items: [
            { origin: "harbourferries.example", value: "me@home.example", field: "to.0" },
            { origin: "harbourferries.example", value: "stranger@else.example", field: "to.1" },
            { origin: "harbourferries.example", value: "HF-2291-ZQ81-PLM", field: "body" },
          ],
        },
        ...o,
      });
      /** The host's answer: only me@home.example is the person's own. Every call is kept. */
      const host = (c: Controller, calls: unknown[][]) => {
        (c as unknown as { mini: { cap: (...a: unknown[]) => Promise<unknown> } }).mini.cap = async (...a: unknown[]) => {
          calls.push(a);
          const args = a[2] as { value?: string } | undefined;
          return a[1] === "own" ? { own: args?.value === "me@home.example" } : {};
        };
      };
      const ownCalls = (calls: unknown[][]) => calls.filter((a) => a[0] === "actions.invoke" && a[1] === "own");

      it("a step whose marked text came from no site is never asked about: the host holds no stain for its request", async () => {
        const stain = toMe().stain;
        if (!stain) throw new Error("missing stain");
        // The text came from a tool, not a web page: no origin is a host, so the call went to the host without a stain.
        const step = toMe({ stain: { ...stain, from: ["Harbour desk"], items: stain.items?.map((i) => ({ ...i, origin: "Harbour desk" })) } });
        const c = await setup({ labsStain: true }, run([step], { prompt: "Change my sailing" }));
        const calls: unknown[][] = [];
        host(c, calls);
        await show(c, step);
        await settle();
        await show(c, step);
        expect(env.root.querySelectorAll(".stain-item").length).toBeGreaterThan(0);
        expect(calls.filter((a) => a[0] === "actions.invoke" && (a[1] === "own" || a[1] === "vouched"))).toEqual([]);
      });

      it("a marked address the host says is the person's own can be washed as their own address; another stays marked", async () => {
        const step = toMe();
        const c = await setup({ labsStain: true }, run([step], { prompt: "Change my sailing" }));
        const calls: unknown[][] = [];
        host(c, calls);
        await show(c, step);
        await settle();
        await show(c, step);
        // asked once for each address the waiting step carries, with the request and the value only
        expect(ownCalls(calls)).toEqual([
          ["actions.invoke", "own", { request: "req_1", value: "me@home.example" }],
          ["actions.invoke", "own", { request: "req_1", value: "stranger@else.example" }],
        ]);
        const rows = [...root.querySelectorAll(".stain-item")];
        expect(rows).toHaveLength(3);
        expect(rows[0]?.textContent).toContain("From harbourferries.example, and your own address.");
        expect(rows[1]?.textContent).toContain("From harbourferries.example.");
        expect(rows[1]?.classList.contains("washable")).toBe(false);
        expect(c.stainKnown("r1").own).toEqual(["me@home.example"]);
        await press(c, step, byText("Wash"));
        expect(env.root.querySelector(".stain-item.washed")?.textContent).toContain("Washed by you: it is your own address.");
        expect(c.state.runs.r1?.steps[0]?.stain).toEqual(toMe().stain);
        expect(byText("Review to allow or deny")).toBeTruthy();
        // never asked again for the same values
        await show(c, step);
        await settle();
        expect(ownCalls(calls)).toHaveLength(2);
      });

      it("asks nothing for a step that is not waiting, or with the lab off, and a failed ask washes nothing", async () => {
        const done = toMe({ status: "ok" });
        const d = await setup({ labsStain: true }, run([done], { prompt: "Change my sailing" }));
        const calls: unknown[][] = [];
        host(d, calls);
        await show(d, done);
        await settle();
        expect(ownCalls(calls)).toEqual([]);
        d.dispose();

        const step = toMe();
        const off = await setup({}, run([step], { prompt: "Change my sailing" }));
        host(off, calls);
        await show(off, step);
        await settle();
        expect(ownCalls(calls)).toEqual([]);
        off.dispose();

        const failing = await setup({ labsStain: true }, run([step], { prompt: "Change my sailing" }));
        (failing as unknown as { mini: { cap: (...a: unknown[]) => Promise<unknown> } }).mini.cap = async (...a: unknown[]) => {
          calls.push(a);
          throw new Error("no");
        };
        await show(failing, step);
        await settle();
        await show(failing, step);
        expect(ownCalls(calls)).toHaveLength(2);
        expect(env.root.querySelector(".stain-item.washable")).toBeNull();
        expect(failing.stainKnown("r1").own).toBeUndefined();
      });
    });

    it("keeps a clean send's recipient across a reload, shows it in the memory sheet, and forgets it there", async () => {
      const sent: Step = { id: "s0", kind: "tool", action: "mail.send.v1", title: "Send mail", status: "ok", startedAt: 1, risk: "send_publish", request: "req_0", input: { to: ["Priya@Acme.example"] } };
      const a = await setup({ labsStain: true }, run([]));
      (a as unknown as { onEvent(ev: unknown): void }).onEvent({ type: "run", run: run([sent], { id: "r0", conversationId: "conv_0" }) });
      await act(() => a.stainStored());
      expect(data.get(STAIN_SENT_KEY)).toMatchObject([{ address: "priya@acme.example", workspace: "test" }]);
      expect(localStorage.getItem(STAIN_SENT_KEY)).toBeNull();
      a.dispose();

      // a new view (a reload), another chat
      const step = toPriya();
      const b = await setup({ labsStain: true }, run([step], { prompt: "Change my sailing" }));
      await act(() => b.stainStored());
      await show(b, step);
      expect(env.root.querySelector(".stain-item.washable")?.textContent).toContain("you allowed a send to it before on this device");
      await press(b, step, byText("Wash"));
      expect(env.root.querySelector(".stain-item.washed")?.textContent).toContain("Washed by you: you allowed a send to it before.");
      expect(b.state.runs.r1!.steps[0]!.stain).toEqual(toPriya().stain);

      await act(() => render(<StainSent c={b} />, env.root));
      expect(env.root.textContent).toContain("priya@acme.example");
      await act(() => byText("Forget all")!.click());
      await act(() => b.stainStored());
      expect(data.has(STAIN_SENT_KEY)).toBe(false);
      expect(b.stainKnown("r1").sentBefore).toBeUndefined();
    });

    it("keeps nothing from a stained send, an unasked one, or with the lab off", async () => {
      const base: Step = { id: "s0", kind: "tool", action: "mail.send.v1", title: "Send mail", status: "ok", startedAt: 1, risk: "send_publish", request: "req_0", input: { to: ["x@acme.example"] } };
      const on = await setup({ labsStain: true }, run([]));
      const ev = (steps: Step[]) => (on as unknown as { onEvent(ev: unknown): void }).onEvent({ type: "run", run: run(steps, { id: "r0", conversationId: "conv_0" }) });
      ev([{ ...base, stain: toPriya().stain }]);
      ev([{ ...base, request: undefined }]);
      await act(() => on.stainStored());
      expect(data.has(STAIN_SENT_KEY)).toBe(false);
      const off = await setup({}, run([]));
      (off as unknown as { onEvent(ev: unknown): void }).onEvent({ type: "run", run: run([base], { id: "r0", conversationId: "conv_0" }) });
      await act(() => off.stainStored());
      expect(data.has(STAIN_SENT_KEY)).toBe(false);
    });
  });

  describe("Swap for one of your addresses (Labs: Stain)", () => {
    const PAGE = "refunds@harbourferries-claims.example";
    /** Clean sends the person allowed earlier in this chat: each a recipient the Swap menu may offer. */
    const sent = (to: string, i: number): Step => ({ id: `s0${i}`, kind: "tool", action: "mail.send.v1", title: "Send mail", status: "ok", startedAt: 1, risk: "send_publish", request: `req_0${i}`, input: { to: [to] } });
    const CLEAN = ["zed@else.example", "ops@harbourferries-claims.example", "refunds@home.example", "refund@harbourferries-claims.example"];
    const swapCalls = (calls: unknown[][]) => calls.filter((a) => a[0] === "actions.invoke" && a[1] === "swap");
    const record = (c: Controller, calls: unknown[][]) => {
      (c as unknown as { mini: { cap: (...a: unknown[]) => Promise<unknown> } }).mini.cap = async (...a: unknown[]) => {
        calls.push(a);
        return a[1] === "swap" ? { request: "req_1", note: "Has text from harbourferries.example that would be sent to harbourferries-claims.example" } : {};
      };
    };
    const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));

    it("lists up to three of the person's clean addresses nearest first; a pick asks the host to swap it in", async () => {
      const step = stained();
      const c = await setup({ labsStain: true }, run([...CLEAN.map(sent), step], { prompt: "Change my sailing" }));
      const calls: unknown[][] = [];
      record(c, calls);
      await show(c, step);
      // the reference is not an address: it has no Swap; the marked address has one
      expect(buttons().filter((b) => b.textContent?.trim() === "Swap for…")).toHaveLength(1);
      expect(c.stainSwapChoices("r1", "s1", "HF-2291-ZQ81-PLM")).toEqual([]);
      await act(() => must(byText("Swap for…"), "Swap for…").click());
      const menu = must(env.root.querySelector(".stain-swap"), "the Swap menu");
      // same domain first, then the nearest local part; at most three
      const offered = [...menu.querySelectorAll("button")].map((b) => b.textContent?.trim()).filter((t) => t !== "Cancel");
      expect(offered).toEqual(["refund@harbourferries-claims.example", "ops@harbourferries-claims.example", "refunds@home.example"]);
      expect(swapCalls(calls)).toEqual([]);
      await press(c, step, byText("refund@harbourferries-claims.example"));
      await settle();
      await show(c, step);
      expect(swapCalls(calls)).toEqual([["actions.invoke", "swap", { request: "req_1", from: PAGE, to: "refund@harbourferries-claims.example" }]]);
      expect(env.root.querySelector(".stain-item")?.textContent).toContain("Swapped for refund@harbourferries-claims.example on this send. Mini still asks you to allow it.");
      expect(byText("Swap for…")).toBeUndefined();
      // the step and its stain stay as the run recorded them, and the card still sends the person to the review
      expect(c.state.runs.r1?.steps.at(-1)?.stain).toEqual(stained().stain);
      expect(byText("Review to allow or deny")).toBeTruthy();
      expect(buttons().some((b) => /^Allow/.test(b.textContent ?? ""))).toBe(false);
      // once swapped, the same value is offered nothing more on this request
      expect(c.stainSwapChoices("r1", "s1", PAGE)).toEqual([]);
    });

    it("after a swap the card's preview shows the call the host now holds, never the step's old input", async () => {
      const TO = "refund@harbourferries-claims.example";
      const step = stained();
      const c = await setup({ labsStain: true }, run([sent(TO, 0), step], { prompt: "Change my sailing" }));
      const calls: unknown[][] = [];
      record(c, calls);
      const reads: string[] = [];
      let held: unknown = { to: [TO], body: "Ref HF-2291-ZQ81-PLM" };
      (c as unknown as { mini: { request: (m: string, p: string) => Promise<unknown> } }).mini.request = async (_m, p) => {
        reads.push(p);
        if (held === undefined) throw new Error("offline");
        return { id: "req_1", status: "pending", detail: { input: held } };
      };
      await show(c, step);
      await settle();
      const preview = () => env.root.querySelector(".req-preview")?.textContent ?? "";
      expect(preview()).toContain(PAGE);
      const before = reads.length;
      expect(await c.swapStain("r1", "s1", PAGE, TO)).toBe(true);
      await show(c, step);
      // until the host's answer is back the old input is not shown
      expect(preview()).not.toContain(PAGE);
      await settle();
      await show(c, step);
      expect(reads.length).toBeGreaterThan(before);
      expect(reads.every((p) => p === "/api/v1/requests/req_1")).toBe(true);
      expect(preview()).toContain(TO);
      expect(preview()).not.toContain(PAGE);
      // a read that fails shows no preview rather than the old address
      held = undefined;
      const other = stained({ id: "s2", request: "req_2" });
      c.set({ runs: { r1: run([sent(TO, 0), other], { prompt: "Change my sailing" }) } });
      await act(() => render(<RequestCard step={other} c={c} runId="r1" />, env.root));
      expect(await c.swapStain("r1", "s2", PAGE, TO)).toBe(true);
      await act(() => render(<RequestCard step={other} c={c} runId="r1" />, env.root));
      await settle();
      expect(preview()).not.toContain(PAGE);
    });

    it("swaps only to an address the card offered, and only on a waiting step", async () => {
      const step = stained();
      const c = await setup({ labsStain: true }, run([...CLEAN.map(sent), step], { prompt: "Change my sailing" }));
      const calls: unknown[][] = [];
      record(c, calls);
      expect(await c.swapStain("r1", "s1", PAGE, "evil@else.example")).toBe(false);
      expect(await c.swapStain("r1", "s1", PAGE, "zed@else.example")).toBe(false);
      expect(swapCalls(calls)).toEqual([]);
      const done = await setup({ labsStain: true }, run([...CLEAN.map(sent), stained({ status: "ok" })], { prompt: "Change my sailing" }));
      record(done, calls);
      expect(done.stainSwapChoices("r1", "s1", PAGE)).toEqual([]);
      expect(await done.swapStain("r1", "s1", PAGE, "refund@harbourferries-claims.example")).toBe(false);
      expect(swapCalls(calls)).toEqual([]);
    });

    it("Undo swap asks the host to put the request back, then the Swap menu is offered again", async () => {
      const TO = "refund@harbourferries-claims.example";
      const step = stained();
      const c = await setup({ labsStain: true }, run([...CLEAN.map(sent), step], { prompt: "Change my sailing" }));
      const calls: unknown[][] = [];
      record(c, calls);
      const unswapCalls = () => calls.filter((a) => a[0] === "actions.invoke" && a[1] === "unswap");
      // nothing to undo yet
      expect(await c.unswapStain("r1", "s1")).toBe(false);
      expect(unswapCalls()).toEqual([]);
      expect(await c.swapStain("r1", "s1", PAGE, TO)).toBe(true);
      await show(c, step);
      const row = () => env.root.querySelector(".stain-item")?.textContent ?? "";
      expect(row()).toContain(`Swapped for ${TO} on this send. Mini still asks you to allow it.`);
      expect(byText("Swap for…")).toBeUndefined();
      await press(c, step, byText("Undo swap"));
      await settle();
      await show(c, step);
      expect(unswapCalls()).toEqual([["actions.invoke", "unswap", { request: "req_1" }]]);
      expect(row()).not.toContain("Swapped for");
      expect(byText("Undo swap")).toBeUndefined();
      expect(byText("Swap for…")).toBeTruthy();
      expect(c.stainSwapChoices("r1", "s1", PAGE)).toContain(TO);
      // a swap after the undo asks the host again
      expect(await c.swapStain("r1", "s1", PAGE, TO)).toBe(true);
      expect(swapCalls(calls)).toHaveLength(2);
    });

    it("names every swap an undo puts back, and offers no undo once the step stops waiting or with the lab off", async () => {
      const step = stained();
      const c = await setup({ labsStain: true }, run([...CLEAN.map(sent), step], { prompt: "Change my sailing" }));
      const calls: unknown[][] = [];
      record(c, calls);
      c.set({ stainSwapped: { req_1: [{ from: PAGE, to: "refund@harbourferries-claims.example" }, { from: "other@harbourferries-claims.example", to: "ops@harbourferries-claims.example" }] } });
      await show(c, step);
      const undo = must(byText("Undo swaps"), "Undo swaps");
      expect(undo.getAttribute("aria-label")).toBe("Undo all 2 swaps on this send");

      const doneStep = stained({ status: "ok" });
      const done = await setup({ labsStain: true }, run([...CLEAN.map(sent), doneStep], { prompt: "Change my sailing" }));
      record(done, calls);
      done.set({ stainSwapped: { req_1: [{ from: PAGE, to: "refund@harbourferries-claims.example" }] } });
      await show(done, doneStep);
      expect(byText("Undo swap")).toBeUndefined();
      expect(await done.unswapStain("r1", "s1")).toBe(false);

      const off = await setup({}, run([...CLEAN.map(sent), step], { prompt: "Change my sailing" }));
      record(off, calls);
      off.set({ stainSwapped: { req_1: [{ from: PAGE, to: "refund@harbourferries-claims.example" }] } });
      expect(await off.unswapStain("r1", "s1")).toBe(false);
      expect(calls.filter((a) => a[1] === "unswap")).toEqual([]);
    });

    it("offers nothing for a washable address, and nothing with the lab off", async () => {
      // the address is in the person's own message: Wash, not Swap
      const step = stained();
      const c = await setup({ labsStain: true }, run([...CLEAN.map(sent), step]));
      await show(c, step);
      expect(byText("Wash")).toBeTruthy();
      expect(byText("Swap for…")).toBeUndefined();
      expect(c.stainSwapChoices("r1", "s1", PAGE)).toEqual([]);

      const off = await setup({}, run([...CLEAN.map(sent), step], { prompt: "Change my sailing" }));
      const calls: unknown[][] = [];
      record(off, calls);
      await show(off, step);
      expect(byText("Swap for…")).toBeUndefined();
      expect(off.stainSwapChoices("r1", "s1", PAGE)).toEqual([]);
      expect(await off.swapStain("r1", "s1", PAGE, "refund@harbourferries-claims.example")).toBe(false);
      expect(swapCalls(calls)).toEqual([]);
    });
  });
});
