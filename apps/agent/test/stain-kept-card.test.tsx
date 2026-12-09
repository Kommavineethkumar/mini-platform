// @vitest-environment happy-dom
// Labs: Stain, washes and vouches kept across a reload, in a real DOM. A wash comes back on its own run's card after a new
// view, a vouch only on its own step; the memory sheet lists them with when they end and Take back; a press that ended, a
// deleted chat or the lab off brings nothing back. Nothing here allows the call: the card still sends the person to the
// shell's review, and the step's stain is untouched.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { VOUCH_ARM_MS, WASH_KEEP_MS } from "../src/core/stain-wash";
import type { Conversation, Run, Step } from "../src/core/types";
import { RequestCard } from "../src/ui/AskCard";
import { Controller } from "../src/ui/controller";
import { StainKept } from "../src/ui/StainKeptList";
import { StainSent } from "../src/ui/StainSent";
import { STAIN_KEPT_KEY } from "../src/ui/stainKept";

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
  c.set({ runs: { [r.id]: r }, conv: cv });
  return c;
}

const show = (c: Controller, step: Step) => act(() => render(<RequestCard step={step} c={c} runId="r1" />, root));
const press = async (c: Controller, step: Step, b: HTMLButtonElement | undefined) => {
  await act(() => b!.click());
  await show(c, step);
};
const buttons = () => [...root.querySelectorAll("button")];
const byText = (t: string) => buttons().find((b) => b.textContent?.trim() === t);
const kept = () => JSON.parse(localStorage.getItem(STAIN_KEPT_KEY) ?? "[]") as { how: string; runId: string; conversationId: string; workspace: string; until: number; at: number }[];

describe("washes and vouches kept across a reload (Labs: Stain)", () => {
  it("brings a wash back on its own run's card after a reload, lists it, and Take back marks it again", async () => {
    const step = stained();
    const a = await setup({ labsStain: true }, run([step]));
    await show(a, step);
    await press(a, step, byText("Wash"));
    expect(kept()).toMatchObject([{ how: "wash", runId: "r1", conversationId: "conv_1", workspace: "test" }]);
    expect(kept()[0]!.until - kept()[0]!.at).toBe(WASH_KEEP_MS);
    a.dispose();

    // a new view (a reload) of the same chat and run
    const b = await setup({ labsStain: true }, run([step]));
    await show(b, step);
    expect(root.querySelector(".stain-item.washed")?.textContent).toContain("Washed by you: it is in your own message.");
    // still only a one-time yes in the shell's review; the step's stain is what the host is told
    expect(root.querySelector(".stain-note.clean")).toBeNull();
    expect(byText("Review")).toBeTruthy();
    expect(buttons().some((x) => /^Allow/.test(x.textContent ?? ""))).toBe(false);
    expect(b.state.runs.r1!.steps[0]!.stain).toEqual(stained().stain);

    // the memory sheet lists it, with its end
    await act(() => render(<StainKept c={b} />, root));
    expect(root.textContent).toContain("Washes and vouches you pressed");
    expect(root.textContent).toContain(REFUNDS);
    expect(root.textContent).toContain("Washed in its chat: in your own message. From harbourferries.example.");
    expect(root.textContent).toContain("Ends in 23 h");
    await act(() => byText("Take back")!.click());
    expect(localStorage.getItem(STAIN_KEPT_KEY)).toBeNull();
    await show(b, step);
    expect(root.querySelector(".stain-item.washed")).toBeNull();
    expect(byText("Wash")).toBeTruthy();
  });

  it("a kept wash covers nothing in another run of another chat", async () => {
    const step = stained();
    const a = await setup({ labsStain: true }, run([step]));
    await show(a, step);
    await press(a, step, byText("Wash"));
    a.dispose();
    const b = await setup({ labsStain: true }, run([step], { id: "r2", conversationId: "conv_2", prompt: "Change my sailing" }), conv({ id: "conv_2" }));
    await act(() => render(<RequestCard step={step} c={b} runId="r2" />, root));
    expect(root.querySelector(".stain-item.washed")).toBeNull();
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
    a.dispose();

    const other = stained({ id: "s2" });
    const b = await setup({ labsStain: true }, run([step, other]));
    await show(b, step);
    expect(root.querySelector(".stain-item.vouched")?.textContent).toContain("You vouched for this send only: you checked it.");
    await show(b, other);
    expect(root.querySelector(".stain-item.vouched")).toBeNull();

    await act(() => render(<StainKept c={b} />, root));
    expect(root.textContent).toContain("Vouched for one send: you checked it. From harbourferries.example.");
    await act(() => byText("Take back all")!.click());
    expect(localStorage.getItem(STAIN_KEPT_KEY)).toBeNull();
  });

  it("brings back nothing that ended, nothing of a deleted chat, and nothing with the lab off", async () => {
    const step = stained();
    const a = await setup({ labsStain: true }, run([step]));
    await show(a, step);
    await press(a, step, byText("Wash"));
    a.dispose();
    const saved = localStorage.getItem(STAIN_KEPT_KEY)!;

    // ended: the press was made over a day ago
    localStorage.setItem(STAIN_KEPT_KEY, JSON.stringify(kept().map((e) => ({ ...e, at: e.at - WASH_KEEP_MS, until: e.until - WASH_KEEP_MS }))));
    const b = await setup({ labsStain: true }, run([step]));
    await show(b, step);
    expect(root.querySelector(".stain-item.washed")).toBeNull();
    b.dispose();

    // the lab off: nothing is read or shown
    localStorage.setItem(STAIN_KEPT_KEY, saved);
    const off = await setup({}, run([step]));
    expect(off.stainRecord("r1")).toBeUndefined();
    await act(() => render(<StainKept c={off} />, root));
    expect(root.textContent).toBe("");
    off.dispose();

    // a deleted chat takes its kept presses with it
    const d = await setup({ labsStain: true }, run([step]));
    expect(d.stainRecord("r1")?.entries).toHaveLength(1);
    (d as unknown as { forgetDeleted(id: string, runs: string[]): void }).forgetDeleted("conv_1", ["r1"]);
    expect(localStorage.getItem(STAIN_KEPT_KEY)).toBeNull();
  });

  it("forgetting an address the person allowed a send to takes back the wash it gave", async () => {
    localStorage.setItem("mini.agent.stainSent.v1", JSON.stringify([{ address: "priya@acme.example", workspace: "test", at: 1 }]));
    const step = stained({
      input: { to: ["priya@acme.example"] },
      stain: { flag: "stained", from: ["harbourferries.example"], to: "priya@acme.example", text: "Has text.", fields: ["to.0"], values: ["priya@acme.example"], items: [{ origin: "harbourferries.example", value: "priya@acme.example", field: "to.0" }] },
    });
    const c = await setup({ labsStain: true }, run([step], { prompt: "Change my sailing" }));
    await show(c, step);
    await press(c, step, byText("Wash"));
    expect(kept()).toHaveLength(1);
    await act(() => render(<StainSent c={c} />, root));
    await act(() => byText("Forget all")!.click());
    expect(localStorage.getItem(STAIN_KEPT_KEY)).toBeNull();
    await show(c, step);
    expect(root.querySelector(".stain-item.washed")).toBeNull();
  });
});
