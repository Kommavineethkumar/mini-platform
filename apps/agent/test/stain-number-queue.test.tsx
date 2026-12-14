// @vitest-environment happy-dom
// Round two hundred and eighty-four: a queued row names the message waiting behind the run. In a bot's chat the queue holds
// messages its events brought (a mail, a webhook), not the person's words, so each card or routing number in one is masked in
// the row's text, its title and every name that repeats it, and in the row a cancel leaves; in the person's own chat the
// message is shown as written. The queue, what a press acts on and what is sent are unchanged.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Queued } from "../src/core/loop";
import { Queue } from "../src/ui/Composer";
import { queuedShown, shownMasked } from "../src/ui/numbersShown";

const CARD = "Pay the ferry with card 4242 4242 4242 4242 today";
const ROUTING = "Wire the deposit to routing 021000021 for payroll";
const DIGITS = /4242 4242|021000021/;

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });

function fake(o: { bot: boolean; queue: Queued[]; running?: boolean; cancel?: { text: string } }) {
  const queue = o.queue.map((q) => ({ ...q }));
  const c = {
    stop: vi.fn(), updateQueuedMessage: vi.fn(), moveQueuedMessage: vi.fn(), removeQueuedMessage: vi.fn(), removeQueued: vi.fn(async () => "cancelled"),
    interruptAndSend: vi.fn(), session: { resume: vi.fn() },
    get state() { return s; },
  };
  const s = {
    conv: { id: "c1", ...(o.bot ? { bot: { id: "b1" } } : {}) },
    session: { running: o.running ?? true, waiting: false, pauseRequested: false, queue },
    slots: { running: 1, limit: 2 }, runs: {},
    ...(o.cancel ? { queueCancel: { convId: "c1", id: "q9", text: o.cancel.text, state: "cancelled" } } : {}),
  };
  return { c, s, queue };
}

const mount = (f: ReturnType<typeof fake>) => act(() => { render(<Queue c={f.c as never} s={f.s as never} />, root); });
/** Every word a person can meet in the tray: its text, titles and accessible names. */
const shownWords = (): string => [root.textContent ?? "", ...[...root.querySelectorAll("[title],[aria-label]")].flatMap((el) => [el.getAttribute("title") ?? "", el.getAttribute("aria-label") ?? ""])].join("\n");

describe("queuedShown", () => {
  it("masks a bot's message and keeps the person's own as written", () => {
    expect(queuedShown(CARD, false)).toBe("Pay the ferry with card •••• 4242 today");
    expect(queuedShown(ROUTING, false)).toBe("Wire the deposit to routing •••••• 021 for payroll");
    expect(queuedShown(CARD, false)).toBe(shownMasked(CARD));
    expect(queuedShown(CARD, true)).toBe(CARD);
    expect(queuedShown("Order 2026-12-10, version 1.2.3.4", false)).toBe("Order 2026-12-10, version 1.2.3.4");
  });
});

describe("the queued row", () => {
  it("in a bot's chat, masks the message in its text, title and the Cancel button's name", async () => {
    const queued: Queued[] = [{ id: "q1", text: CARD }, { id: "q2", text: ROUTING }];
    const f = fake({ bot: true, queue: queued });
    await mount(f);
    const words = shownWords();
    expect(words).not.toMatch(DIGITS);
    expect(words).toContain("Pay the ferry with card •••• 4242 today");
    expect(words).toContain("routing •••••• 021");
    const cancel = [...root.querySelectorAll("button")].find((b) => b.getAttribute("aria-label")?.startsWith("Cancel queued message"));
    expect(cancel?.getAttribute("aria-label")).toBe("Cancel queued message: Pay the ferry with card •••• 4242 today");
    // The press cancels the message by its id; the queue holds it as written.
    await act(() => { cancel?.click(); });
    expect(f.c.removeQueued).toHaveBeenCalledWith("q1");
    expect(f.queue).toEqual(queued);
  });

  it("in the person's own chat, shows their message as written, and Edit opens it as written", async () => {
    const f = fake({ bot: false, queue: [{ id: "q1", text: CARD }, { id: "q2", text: "Then file it" }] });
    await mount(f);
    expect(root.querySelector(".ag-queue-chip .t")?.textContent).toBe(CARD);
    expect(root.querySelector(".ag-queue-chip .t")?.getAttribute("title")).toBe(CARD);
    const edit = [...root.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === `Edit queued message: ${CARD}`);
    await act(() => { edit?.click(); });
    expect(root.querySelector<HTMLInputElement>('input[aria-label="Edit queued message"]')?.value).toBe(CARD);
  });

  it("the row a cancel leaves in a bot's chat names the message masked", async () => {
    const f = fake({ bot: true, queue: [], cancel: { text: CARD } });
    await mount(f);
    expect(root.textContent).toContain("Cancelled, never sent:");
    expect(root.textContent).toContain("Pay the ferry with card •••• 4242 today");
    expect(shownWords()).not.toMatch(DIGITS);
    expect((f.s as { queueCancel?: { text: string } }).queueCancel?.text).toBe(CARD);
  });
});
