// @vitest-environment happy-dom
// Labs: Stain, the wash and Vouch on the Agent's request card in a real DOM. A value the person typed can be washed with their
// press, any other value can be vouched for this one send after a short wait, and nothing here allows the call: the card
// still sends the person to the shell's review. With the lab off the card shows none of it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { VOUCH_ARM_MS } from "../src/core/stain-wash";
import type { Conversation, Run, Step } from "../src/core/types";
import { RequestCard } from "../src/ui/AskCard";
import { Controller } from "../src/ui/controller";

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
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
});

const stained = (o: Partial<Step> = {}): Step => ({
  id: "s1", kind: "tool", action: "mail.send.v1", title: "Send mail · refunds", status: "waiting", startedAt: 1_000, risk: "send_publish", request: "req_1",
  input: { to: ["refunds@harbourferries-claims.example"], body: "Ref HF-2291-ZQ81-PLM" },
  stain: {
    flag: "stained", from: ["harbourferries.example"], to: "refunds@harbourferries-claims.example",
    text: "Has text from harbourferries.example that would be sent to refunds@harbourferries-claims.example.", fields: ["to.0", "body"],
    values: ["refunds@harbourferries-claims.example", "HF-2291-ZQ81-PLM"],
    items: [
      { origin: "harbourferries.example", value: "refunds@harbourferries-claims.example", field: "to.0" },
      { origin: "harbourferries.example", value: "HF-2291-ZQ81-PLM", field: "body" },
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

const show = (c: Controller, step: Step) => act(() => render(<RequestCard step={step} c={c} runId="r1" />, root));
/** A press, then the render the pane's `useCtl` would do on the controller's change. */
const press = async (c: Controller, step: Step, b: HTMLButtonElement | undefined) => {
  await act(() => b!.click());
  await show(c, step);
};
const buttons = () => [...root.querySelectorAll("button")];
const byText = (t: string) => buttons().find((b) => b.textContent?.trim() === t);

describe("the wash and Vouch on the request card (Labs: Stain)", () => {
  it("shows nothing about stains with the lab off", async () => {
    const step = stained();
    const c = await setup({}, run([step]));
    await show(c, step);
    expect(root.querySelector(".stain-values")).toBeNull();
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
    expect(byText("Review")).toBeTruthy();
    expect(buttons().some((b) => /^Allow/.test(b.textContent ?? ""))).toBe(false);

    await press(c, step, byText("Wash"));
    expect(root.querySelector(".stain-item.washed")?.textContent).toContain("Washed by you: it is in your own message.");
    expect(byText("Undo")).toBeTruthy();
    // the step and its stain are untouched (the host is told the same stain)
    expect(c.state.runs.r1!.steps[0]!.stain).toEqual(stained().stain);

    // a later call in the same run carrying the washed value
    const later = stained({ id: "s2", input: { to: "refunds@harbourferries-claims.example" }, stain: { ...stained().stain!, items: [stained().stain!.items![0]!], values: ["refunds@harbourferries-claims.example"], fields: ["to"] } });
    c.set({ runs: { r1: run([{ ...step, status: "ok" }, later]) } });
    await show(c, later);
    expect(root.querySelector(".stain-item.washed")).toBeTruthy();
    expect(root.querySelector(".stain-note.clean")?.textContent).toContain("Mini still asks");

    await press(c, later, byText("Undo"));
    expect(root.querySelector(".stain-item.washed")).toBeNull();
    expect(byText("Wash")).toBeTruthy();
  });

  it("does not count a mail thread's words as the person's own", async () => {
    const step = stained();
    const c = await setup({ labsStain: true }, run([step]), conv({ mailOf: "bot_1" }));
    await show(c, step);
    expect(byText("Wash")).toBeUndefined();
    expect(c.washStain("r1", "s1", "refunds@harbourferries-claims.example")).toBe(false);
  });

  it("vouches for one value for this send only, after a short wait", async () => {
    const step = stained();
    const c = await setup({ labsStain: true }, run([step]));
    await show(c, step);
    await act(() => byText("Vouch…")!.click());
    const wrote = byText("I wrote this")!;
    expect(root.querySelector(".stain-vouch")?.textContent).toContain("This exact text came from harbourferries.example:");
    expect(wrote.disabled).toBe(true);
    await act(() => new Promise((r) => setTimeout(r, VOUCH_ARM_MS + 50)));
    await press(c, step, byText("I checked this"));
    expect(root.querySelector(".stain-item.vouched")?.textContent).toContain("You vouched for this send only: you checked it.");

    // another step with the same value is still marked
    const other = stained({ id: "s3" });
    c.set({ runs: { r1: run([{ ...step, status: "ok" }, other]) } });
    await show(c, other);
    expect(root.querySelector(".stain-item.vouched")).toBeNull();
    expect(byText("Vouch…")).toBeTruthy();
  });
});
