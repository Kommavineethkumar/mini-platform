// @vitest-environment happy-dom
// The card of a receipt in a real DOM (ui/ReceiptCard.tsx): what it shows, what a press sends, and that it says what was saved.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ReceiptReview } from "../src/core/receipt";
import { reviewOf } from "../src/core/receipt";
import { Controller } from "../src/ui/controller";
import { ReceiptCard, readNumber, rowLine } from "../src/ui/ReceiptCard";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
let sent: { action: string; input: Record<string, unknown>; opts?: Record<string, unknown> }[] = [];
let answer: (action: string) => unknown = () => ({});
function stub() {
  const data = new Map<string, unknown>();
  return {
    context: { workspace: "test" }, settings: {}, on: () => () => undefined,
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async () => { throw Object.assign(new Error("none"), { code: "not_found" }); },
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] }, activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView: (v: unknown) => void opened.push(v) },
    shared: { show() {}, linkable() {}, onOpen: () => () => undefined, openItem: (v: unknown) => { opened.push(v); return true; } },
    invoke: async (action: string, input: Record<string, unknown>, opts?: Record<string, unknown>) => { sent.push({ action, input, opts }); return { status: "ok", output: answer(action) }; },
    async updateSettings() { return {}; },
  };
}
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: {} } as never;

let made = 0;
const review = (o: Partial<ReceiptReview> = {}): ReceiptReview => ({
  id: `receipt_${++made}`, key: `receipt:2026-12-12:${made}`, shop: "IKEA", date: "2026-12-12", dateDoubt: "Hard to read", currency: { spending: "EUR", belongings: "EUR" }, categories: ["Home", "Food"],
  rows: [
    { id: "cost", app: "spending", on: true, fields: { what: "Bookcase", amount: 248.99, date: "2026-12-12", category: "Home" } },
    { id: "thing-1", app: "belongings", on: true, fields: { name: "Billy bookcase", price: 199, bought: "2026-12-12", warrantyMonths: 24 } },
  ], ...o,
});

let root: HTMLElement;
const controllers: Controller[] = [];
let opened: unknown[] = [];
beforeEach(() => { sent = []; opened = []; answer = (a) => ({ entry: { id: "e1", category: "Home" }, undo: { action: a.replace("add", "delete"), input: { id: "x" } } }); root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); for (const c of controllers.splice(0)) c.dispose(); });
const settle = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); });
async function draw(r: ReceiptReview) {
  const c = new Controller(stub() as never, init);
  controllers.push(c);
  await c.load();
  await act(() => render(<ReceiptCard review={r} c={c} />, root));
  await settle();
  sent = [];
  return c;
}
const button = (t: string) => must([...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === t), t);
const press = async (t: string) => { await act(() => button(t).click()); await settle(); };
const field = (label: string) => { const l = must([...root.querySelectorAll("label")].find((x) => x.textContent === label), label); return must(root.querySelector<HTMLInputElement>(`#${CSS.escape(must(l.getAttribute("for")))}`)); };
const type = (el: HTMLInputElement, v: string) => act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });

describe("a receipt's card", () => {
  it("shows a row for each entry, the doubtful value open with its reason, and one main button", async () => {
    await draw(review());
    expect(root.textContent).toMatch(/Receipt from IKEA/);
    expect(root.textContent).toMatch(/Nothing is saved yet/);
    expect(root.textContent).toMatch(/Belongings · .*199.* · 2-year warranty/);
    expect(field("Day on the receipt").value).toBe("2026-12-12");
    expect(root.querySelector(".receipt-doubt")?.textContent).toBe("Hard to read");
    expect(root.querySelectorAll(".btn.primary").length).toBe(1);
    expect([...root.querySelectorAll("label.lbl")].map((l) => l.textContent)).toEqual(["Day on the receipt"]);
  });

  it("asks the day once, and a corrected one holds for every entry", async () => {
    await draw(review());
    await type(field("Day on the receipt"), "2026-12-11");
    await press("Save 2 entries");
    expect(sent.filter((s) => /\.add\./.test(s.action)).map((s) => s.input.date ?? s.input.bought)).toEqual(["2026-12-11", "2026-12-11"]);
  });

  it("saves the ticked rows as changed, as the person's own change, then says so and takes them back", async () => {
    const r = review();
    await draw(r);
    await act(() => button("Change").click());
    await type(field("Amount (EUR)"), "250,50");
    await act(() => must(root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1]).click());
    await press("Save 1 entry");
    const adds = sent.filter((s) => s.action === "spending.add.v1");
    expect(adds).toMatchObject([{ input: { what: "Bookcase", amount: 250.5, date: "2026-12-12", category: "Home", currency: "EUR" } }]);
    // No task: the host takes it for the person's press, not for the agent's work.
    expect(adds[0].opts?.task).toBeUndefined();
    expect(sent.some((s) => s.action.startsWith("belongings"))).toBe(false);
    expect(root.textContent).toMatch(/Saved 1 entry\./);
    await press("Undo");
    expect(sent.at(-1)!.action).toBe("spending.delete.v1");
    expect(root.textContent).toMatch(/Nothing is saved yet/);
    button("Save 1 entry");
  });

  it("stops at a value that can't be saved and points at it", async () => {
    await draw(review({ rows: [{ id: "cost", app: "spending", on: true, fields: { what: "Tea", date: "2026-12-12" }, doubts: { amount: "The receipt says 4 GBP. Spending counts in EUR" } }] }));
    await press("Save 1 entry");
    expect(sent).toEqual([]);
    expect(root.textContent).toMatch(/Type the amount/);
    await type(field("Amount (EUR)"), "4.70");
    await press("Save 1 entry");
    expect(sent[0]).toMatchObject({ input: { amount: 4.7 } });
  });

  it("leaves what is there already unticked and says where", async () => {
    await draw(review({ savedBefore: Date.UTC(2026, 11, 13, 12), rows: [{ id: "cost", app: "spending", on: false, fields: { what: "Tea", amount: 4, date: "2026-12-12" }, there: "Tea, 2026-12-12" }] }));
    expect(root.textContent).toMatch(/You saved this receipt on/);
    expect(root.textContent).toMatch(/Already in Spending: Tea, .*2026/);
    expect(button("Save").disabled).toBe(true);
  });

  it("opens the thing it saved, and the app when there are several or the app gave no id", async () => {
    answer = (a) => (a.startsWith("belongings") ? { thing: { id: "b1" } } : { entry: { id: "e1", category: "Home" } });
    await draw(review());
    await press("Save 2 entries");
    await press("Open Belongings");
    await press("Open Spending");
    expect(opened).toEqual([{ app: "dev.mini.belongings", key: "mine:b1" }, { app: "dev.mini.spending", key: "mine:e1" }]);
    answer = () => ({});
    await draw(review());
    await press("Save 2 entries");
    opened = [];
    await press("Open Belongings");
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ app: "dev.mini.belongings", view: "main" });
  });

  it("says the day it was saved by the person's own clock", async () => {
    const zone = process.env.TZ;
    process.env.TZ = "America/New_York";
    try {
      await draw(review({ savedBefore: Date.parse("2026-12-25T02:00:00Z"), rows: [{ id: "cost", app: "spending", on: false, fields: { what: "Tea", amount: 4, date: "2026-12-12" }, there: "Tea, 2026-12-12" }] }));
      expect(root.textContent).toMatch(/You saved this receipt on [^.]*24[^.]*\./);
    } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
  });

  it("shows why a row was not saved and keeps the others", async () => {
    answer = (a) => { if (a.startsWith("belongings")) throw new Error("Belongings is busy."); return { entry: { id: "e1", category: "Home" } }; };
    await draw(review());
    await press("Save 2 entries");
    expect(root.querySelector('[role="alert"]')?.textContent).toBe("Belongings is busy.");
    button("Save 1 entry");
    button("Open Spending");
  });

  it("remembers what was saved when the chat is opened again", async () => {
    const r = review(), c = await draw(r);
    await press("Save 2 entries");
    await act(() => render(null, root));
    await act(() => render(<ReceiptCard review={r} c={c} />, root));
    await settle();
    expect(root.textContent).toMatch(/Saved 2 entries\./);
    expect(root.querySelector(".btn.primary")).toBeNull();
  });
});

describe("its words and numbers", () => {
  it("reads amounts as people type them", () => {
    expect(["1 299,50", "1,299.50", "€ 12", "12.5", "1.299", "0.125", "1,299", "12,50 €", "abc", ""].map(readNumber)).toEqual([1299.5, 1299.5, 12, 12.5, 1299, 0.125, 1299, 12.5, undefined, undefined]);
  });
  it("says a bill and a refund in a line", () => {
    expect(rowLine({ app: "bills", fields: { name: "x", amount: 9.99, howOften: "1 month", next: "2027-01-20" } }, { currency: { bills: "EUR" } })).toMatch(/^Bills · .*9\.99.* · every month · next /);
    expect(rowLine({ app: "spending", fields: { amount: 5, moneyBack: true } }, { currency: {} })).toMatch(/5\.00 back/);
    expect(rowLine({ app: "belongings", fields: { name: "x", warrantyMonths: 18 } }, { currency: {} })).toBe("Belongings · 18-month warranty");
  });
  it("is drawn only from a step that has a whole review", () => {
    const step = { action: "agent.receipt.review.v1", status: "ok", output: { review: review(), message: "" } };
    expect(reviewOf(step)).toBeTruthy();
    expect([reviewOf({ ...step, status: "error" }), reviewOf({ ...step, action: "notes.get.v1" }), reviewOf({ ...step, output: { _truncated: true, preview: "" } })]).toEqual([undefined, undefined, undefined]);
  });
});
