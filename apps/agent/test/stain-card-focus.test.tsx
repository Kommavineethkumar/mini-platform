// @vitest-environment happy-dom
// Labs: Stain, the Agent's own Stain card keeps the keyboard's place. Wash goes to its Undo, Undo back to Wash, the Vouch
// panel and the Swap menu back to what opened them (Escape too), a swap or a drop to Undo swap, Undo swap back to Swap
// for…; the row's own line takes the focus when nothing else is there, never the page or a button that allows. Undo's 10
// seconds wait while it has the focus. A polite status line says what changed, and a card number is named by its kind.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VOUCH_ARM_MS, WASH_UNDO_MS } from "../src/core/stain-wash";
import type { Conversation, Run, Step } from "../src/core/types";
import { RequestCard } from "../src/ui/AskCard";
import { Controller } from "../src/ui/controller";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

/** The Agent's host storage, as every view of it sees it (the host's, not the page's). */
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
  vi.useRealTimers();
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
});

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

const show = (c: Controller, step: Step) => act(() => render(<RequestCard step={step} c={c} runId="r1" />, root));
const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));
const buttons = () => [...root.querySelectorAll("button")];
const byText = (t: string) => buttons().find((b) => b.textContent?.trim() === t);
const byWord = (t: string) => [...root.querySelectorAll<HTMLButtonElement>("button.stain-word")].find((b) => b.textContent === t);
const rows = () => [...root.querySelectorAll<HTMLElement>(".stain-item")];
const said = () => root.querySelector(".stain-row-said")?.textContent ?? "";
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
    const vouch = () => must(root.querySelector<HTMLElement>(".stain-vouch-open"), "Vouch…");
    await press(c, step, vouch(), "Vouch…");
    expect(root.querySelector(".stain-vouch")).toBeTruthy();
    await press(c, step, byText("Cancel"), "Cancel");
    expect(root.querySelector(".stain-vouch")).toBeNull();
    expect(focused()).toBe(vouch());

    await press(c, step, vouch(), "Vouch…");
    const word = must(byWord("ref"), "a word");
    await act(() => { word.focus(); });
    let esc: KeyboardEvent | undefined;
    await act(() => { esc = pressEscape(word); });
    expect(esc?.defaultPrevented).toBe(true);
    expect(root.querySelector(".stain-vouch")).toBeNull();
    expect(focused()).toBe(vouch());

    await press(c, step, vouch(), "Vouch…");
    await act(() => new Promise((r) => setTimeout(r, VOUCH_ARM_MS + 50)));
    await act(() => must(byWord("HF-2291-ZQ81-PLM"), "the value").click());
    await press(c, step, byText("I checked this"), "I checked this");
    expect(root.querySelector(".stain-item.vouched")).toBeTruthy();
    expect(focused()?.classList.contains("stain-undo")).toBe(true);
    kept(rows()[1]);
    expect(said()).toBe("Vouched for HF-2291-ZQ81-PLM on this send only. Other copies stay marked, and Mini still asks you to allow it.");
  });
});

describe("Swap for… and drops keep the keyboard's place (Labs: Stain)", () => {
  const swapRun = (step: Step) => run([...CLEAN.map(sent), step], { prompt: "Change my sailing" });
  const opener = () => must(root.querySelector<HTMLElement>(".stain-swap-open"), "Swap for…");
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
    expect(root.querySelector(".stain-swap")).toBeNull();
    expect(focused()).toBe(opener());
    await settle();
    expect(focused()).toBe(opener());
    release?.();
    await settle();
    await show(c, step);
    expect(focused()?.classList.contains("stain-unswap")).toBe(true);
    kept(rows()[0]);
    expect(said()).toBe(`Swapped ${PAGE} for ${to} on this send. Mini still asks you to allow it.`);

    await press(c, step, root.querySelector<HTMLElement>(".stain-unswap"), "Undo swap");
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
    expect(root.querySelector(".stain-swap")).toBeNull();
    expect(focused()).toBe(opener());
  });

  it("a drop from the keyboard moves the focus to Undo swap", async () => {
    const step = stained();
    const c = await setup({ labsStain: true }, swapRun(step));
    const calls: unknown[][] = [];
    record(c, calls);
    await show(c, step);
    await press(c, step, [...root.querySelectorAll<HTMLElement>("button.stain-chip")][0], "a chip");
    await press(c, step, root.querySelector<HTMLElement>("button.stain-drop"), "the marked address");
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
    expect(root.querySelector(".stain-item code")?.textContent).toBe("[REDACTED-PAN]");
  });
});
