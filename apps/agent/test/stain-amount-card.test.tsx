// @vitest-environment happy-dom
// Labs: Stain, amounts on the Agent's request card in a real DOM (moonshots.html#stain: amount-like values). A page's "€22"
// sent as an amount field shows as a marked value; it is vouched for by ticking the page's own spelling, and washed only
// when the person wrote the same amount in their own message. Nothing here allows the call.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { VOUCH_ARM_MS } from "../src/core/stain-wash";
import type { Conversation, Run, Step } from "../src/core/types";
import { RequestCard } from "../src/ui/AskCard";
import { Controller } from "../src/ui/controller";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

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

const show = (c: Controller, step: Step) => act(() => render(<RequestCard step={step} c={c} runId="r1" />, root));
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
    expect(root.querySelector(".stain-item")?.textContent).toContain("22 EUR");
    // nothing the person trusts holds this amount: no Wash
    expect(byText("Wash")).toBeUndefined();
    await act(() => must(byText("Vouch…"), "Vouch…").click());
    await act(() => new Promise((r) => setTimeout(r, VOUCH_ARM_MS + 50)));
    // a nearby word is not the amount
    await act(() => must(byWord("return"), "return").click());
    expect(must(byText("I checked this"), "I checked this").disabled).toBe(true);
    await act(() => must(byWord("return"), "return").click());
    await act(() => must(byWord("€22"), "€22").click());
    expect(root.querySelector(".stain-pick")?.textContent).toBe("That is the exact text from harbourferries.example.");
    await press(c, step, byText("I checked this"));
    expect(root.querySelector(".stain-item.vouched")?.textContent).toContain("You vouched for this send only: you checked it.");
  });

  it("offers Wash for an amount the person wrote in their own message, in another spelling", async () => {
    const step = stained();
    const c = await setup({ labsStain: true }, run([step], { prompt: "Pay the 22.00 EUR change fee for my sailing" }));
    await show(c, step);
    expect(root.querySelector(".stain-item")?.textContent).toContain("in your own message");
    await press(c, step, byText("Wash"));
    expect(root.querySelector(".stain-item.washed")?.textContent).toContain("Washed by you: it is in your own message.");
  });

  it("shows nothing with the lab off", async () => {
    const step = stained();
    const c = await setup({}, run([step]));
    await show(c, step);
    expect(root.querySelector(".stain-item")).toBeNull();
  });
});
