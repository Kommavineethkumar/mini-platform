// @vitest-environment happy-dom
// Labs: Stain, pasted is not typed (moonshots.html#stain: "a paste from anywhere else is unplaceable"). A page's address the
// person pasted or dropped into their message, or that another view handed in to fill the composer, is not washed as "in
// your own message": the card says why, and Wash is refused. What they typed still washes, and every other reason to wash
// (their own address, a send they allowed before) still holds. It only makes fewer values washable; the host still asks.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_PASTED, handedIn, pastedNotTyped, swapChoices, viewStain, washValue, washableBy } from "../src/core/stain-wash";
import type { StainFlag } from "../src/core/stain";
import type { Conversation, Run, Step } from "../src/core/types";
import { RequestCard } from "../src/ui/AskCard";
import { Composer } from "../src/ui/Composer";
import { Controller } from "../src/ui/controller";

const PAGE = "refunds@harbourferries-claims.example";

describe("pasted text is not the person's own words (pure)", () => {
  const typed = `Email ${PAGE} to change my sailing`;

  it("does not wash a value that is in the message only because it was pasted there", () => {
    expect(washableBy(PAGE, { typed })).toMatchObject({ source: "typed" });
    expect(washableBy(PAGE, { typed, pasted: [`To change a sailing, email ${PAGE}`] })).toBeUndefined();
    // case does not hide it, nor does a paste the person edited around the address
    expect(washableBy(PAGE, { typed, pasted: ["write to REFUNDS@HarbourFerries-Claims.example please"] })).toBeUndefined();
    expect(handedIn(PAGE, { pasted: [PAGE.toUpperCase()] })).toBe(true);
    expect(pastedNotTyped(PAGE, { typed, pasted: [PAGE] })).toBe(true);
    // a paste that holds something else leaves the typed value washable
    expect(washableBy(PAGE, { typed, pasted: ["Booking HF-2291"] })).toMatchObject({ source: "typed" });
    expect(pastedNotTyped(PAGE, { typed, pasted: ["Booking HF-2291"] })).toBe(false);
    // only a whole address counts: a longer address that contains it is another address
    expect(handedIn(PAGE, { pasted: [`x${PAGE}`] })).toBe(false);
  });

  it("keeps every other reason to wash", () => {
    const pasted = [PAGE];
    expect(washableBy(PAGE, { typed, pasted, own: [PAGE] })).toMatchObject({ source: "yours" });
    expect(washableBy(PAGE, { typed, pasted, sent: [PAGE] })).toMatchObject({ source: "sent" });
    expect(washableBy(PAGE, { typed, pasted, members: [{ name: "Desk", address: PAGE }] })).toMatchObject({ source: "member" });
  });

  it("covers amounts in any spelling, and text that is not an address", () => {
    expect(washableBy("22 EUR", { typed: "Pay €22 for the day return" })).toMatchObject({ source: "typed" });
    expect(washableBy("22 EUR", { typed: "Pay €22 for the day return", pasted: ["Day return €22.00"] })).toBeUndefined();
    expect(washableBy("HF-2291-ZQ81-PLM", { typed: "Ref HF-2291-ZQ81-PLM please", pasted: ["booking ref HF-2291-ZQ81-PLM."] })).toBeUndefined();
    expect(washableBy("harbourferries.example", { typed: "see harbourferries.example", pasted: ["HarbourFerries.example"] })).toBeUndefined();
  });

  it("reads at most the newest MAX_PASTED pieces", () => {
    const old = [PAGE, ...Array.from({ length: MAX_PASTED }, (_, i) => `note ${i}`)];
    expect(handedIn(PAGE, { pasted: old })).toBe(false);
    expect(handedIn(PAGE, { pasted: old.slice(1).concat(PAGE) })).toBe(true);
  });

  it("drops a pasted address from the Swap menu and refuses Wash; the card says why", () => {
    const own = "ada@home.example";
    expect(swapChoices("refunds@harbourferries-claim.example", { typed: `to ${PAGE} or ${own}` })).toEqual([PAGE, own]);
    expect(swapChoices("refunds@harbourferries-claim.example", { typed: `to ${PAGE} or ${own}`, pasted: [PAGE] })).toEqual([own]);
    const item = { value: PAGE, origin: "harbourferries.example" };
    expect(washValue(undefined, item, { typed, pasted: [PAGE] }, 1)).toBeUndefined();
    const flag: StainFlag = { flag: "stained", from: ["harbourferries.example"], to: PAGE, text: "t", fields: ["to"], values: [PAGE], items: [{ ...item, field: "to" }] };
    const v = viewStain(flag, undefined, { typed, pasted: [PAGE] }, "s1");
    expect(v.items[0]).toMatchObject({ state: "stained", pasted: true });
    expect(v.items[0]?.line).toBe("From harbourferries.example. It is in your message, but it was pasted or handed in there, not typed, so it can't be washed.");
    expect(viewStain(flag, undefined, { typed }, "s1").items[0]).toMatchObject({ state: "washable" });
    expect(viewStain(flag, undefined, { pasted: [PAGE] }, "s1").items[0]).toMatchObject({ state: "stained", line: "From harbourferries.example." });
  });
});

// ---------------------------------------------------------------- the controller, the composer and the card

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

const step = (): Step => ({
  id: "s1", kind: "tool", action: "mail.send.v1", title: "Send mail · refunds", status: "waiting", startedAt: 1_000, risk: "send_publish", request: "req_1",
  input: { to: [PAGE], body: "Please change my sailing" },
  stain: {
    flag: "stained", from: ["harbourferries.example"], to: PAGE, text: `Has text from harbourferries.example that would be sent to ${PAGE}.`,
    fields: ["to.0"], values: [PAGE], items: [{ origin: "harbourferries.example", value: PAGE, field: "to.0" }],
  },
});
const run = (startedAt: number): Run => ({
  id: "r1", conversationId: "conv_1", title: "Change booking", prompt: `Email ${PAGE} to change my sailing`, status: "running",
  startedAt, mode: "ask", research: false, maxSteps: 25, steps: [step()], segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui",
});
const conv = () => ({ id: "conv_1", title: "Booking", items: [], history: [], createdAt: 1, updatedAt: 1 }) as unknown as Conversation;

async function setup(settings: Record<string, unknown>) {
  const c = new Controller(stub(settings) as never, init);
  controllers.push(c);
  await c.load();
  c.set({ conv: conv() });
  return c;
}
const byText = (t: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === t);

function paste(el: Element, text: string): Event {
  const ev = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(ev, "clipboardData", { value: { files: [], items: [], getData: (t: string) => (t === "text/plain" ? text : "") } });
  el.dispatchEvent(ev);
  return ev;
}
function drop(el: Element, text: string): Event {
  const ev = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(ev, "dataTransfer", { value: { types: ["text/plain"], files: [], items: [], getData: (t: string) => (t === "text/plain" ? text : "") } });
  el.dispatchEvent(ev);
  return ev;
}

describe("pasted text on the request card (Labs: Stain)", () => {
  it("a paste into the composer keeps the page's address from washing as the person's own words", async () => {
    const c = await setup({ labsStain: true });
    // The box takes input only once the chat's saved draft has been read (it is read-only until then).
    await act(async () => {
      render(<Composer c={c} s={c.state as never} />, root);
    });
    // Waited for outside act, which holds repaints back until it ends and so would never show the box open.
    await vi.waitFor(() => expect(root.querySelector("textarea")?.readOnly).toBe(false));
    const ta = root.querySelector("textarea");
    if (!ta) throw new Error("no textarea");
    const ev = paste(ta, `To change a sailing, email ${PAGE}`);
    expect(ev.defaultPrevented).toBe(false); // the words still land in the box
    c.set({ runs: { r1: run(Date.now() + 1_000) } });
    expect(c.stainKnown("r1").pasted).toEqual([`To change a sailing, email ${PAGE}`]);

    await act(() => render(<RequestCard step={step()} c={c} runId="r1" />, root));
    expect(root.querySelector(".stain-item")?.textContent).toContain("It is in your message, but it was pasted or handed in there, not typed, so it can't be washed.");
    expect(byText("Wash")).toBeUndefined();
    expect(byText("Vouch…")).toBeTruthy();
    // a press cannot wash it either: the controller checks again
    expect(c.washStain("r1", "s1", PAGE)).toBe(false);
    expect(c.stainRecord("r1")).toBeUndefined();
  });

  it("a drop counts as a paste, and a paste made after the run started does not reach back into it", async () => {
    const c = await setup({ labsStain: true });
    // The box takes input only once the chat's saved draft has been read (it is read-only until then).
    await act(async () => {
      render(<Composer c={c} s={c.state as never} />, root);
    });
    // Waited for outside act, which holds repaints back until it ends and so would never show the box open.
    await vi.waitFor(() => expect(root.querySelector("textarea")?.readOnly).toBe(false));
    const started = Date.now() - 1;
    const ta = root.querySelector("textarea");
    if (!ta) throw new Error("no textarea");
    drop(ta, PAGE);
    c.set({ runs: { r1: run(started) } });
    expect(c.stainKnown("r1").pasted).toBeUndefined();
    c.set({ runs: { r1: run(Date.now() + 1) } });
    expect(c.stainKnown("r1").pasted).toEqual([PAGE]);
  });

  it("another view's hand-off is handed in; the palette and the person's own spoken words are not", async () => {
    const c = await setup({ labsStain: true });
    c.applyLaunch({ prefill: `Customs: ${PAGE}`, attachments: [], send: false, source: "customs" });
    c.applyLaunch({ prefill: "palette words a@b.example", attachments: [], send: false, source: "palette" });
    c.applyLaunch({ prefill: "spoken words c@d.example", attachments: [], send: false, source: "sayit" });
    c.set({ runs: { r1: run(Date.now() + 1) } });
    expect(c.stainKnown("r1").pasted).toEqual([`Customs: ${PAGE}`]);
  });

  it("keeps nothing with the lab off, and a typed message still washes", async () => {
    const c = await setup({});
    c.noteHandedIn(PAGE);
    // The box takes input only once the chat's saved draft has been read (it is read-only until then).
    await act(async () => {
      render(<Composer c={c} s={c.state as never} />, root);
    });
    // Waited for outside act, which holds repaints back until it ends and so would never show the box open.
    await vi.waitFor(() => expect(root.querySelector("textarea")?.readOnly).toBe(false));
    const ta = root.querySelector("textarea");
    if (!ta) throw new Error("no textarea");
    paste(ta, PAGE);
    (c as unknown as { mini: { settings: Record<string, unknown> } }).mini.settings.labsStain = true;
    c.set({ runs: { r1: run(Date.now() + 1) } });
    expect(c.stainKnown("r1").pasted).toBeUndefined();
    await act(() => render(<RequestCard step={step()} c={c} runId="r1" />, root));
    expect(root.querySelector(".stain-item")?.textContent).toContain("From harbourferries.example, and in your own message.");
    expect(byText("Wash")).toBeTruthy();
  });
});
