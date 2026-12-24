// @vitest-environment happy-dom
// Round two hundred and seventy-five: the Tasks page names a run a mail, a task or a hand-off started by its title, and shows a
// failed run's error, with each card or routing number masked; a title the store cut through one is read against the run's
// prompt where the view holds it, and with no prompt at hand the digits at a cut "…" are hidden (`closedCutAt`), so a cut like
// "4242 - 4242 - 4242 - 42…" no longer shows a last four the card may not have. The person's own run keeps its title as
// written. What is stored is unchanged, and every control still acts on the run by its id.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { numbersMasked } from "../src/core/stain-number";
import { runSummary, titleFrom } from "../src/core/store";
import type { Run } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import {
  RUN_ERROR_CHARS, closedCutAt, cutNumberAt, runErrorShown, runTitleOwn, runTitleShown, stepTitleMasked, titleMasked,
} from "../src/ui/numbersShown";
import { Tasks } from "../src/ui/Tasks";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

/** Four or more digits in a row, or a card's groups: anything a masked line must not show. */
const DIGIT_RUN = /\d{4}[\s.-]*\d{2}|\d{5,}/;

const MAIL_PROMPT = "Pay the ferry for Saturday with the card 4242 4242 4242 4242 and send me the receipt";
/** A nineteen-digit card the store's cut leaves sixteen digits of, which pass the Luhn check on their own. */
const CARD19 = "Pay the harbour ferry deposit, card 4242 4242 4242 4242 105 and file it";
/** A cut as round two hundred and sixty-nine's note writes it: fourteen digits the shared rule reads as a whole card. */
const CUT14 = "Pay the harbour ferry deposit, 4242 - 4242 - 4242 - 42…";

describe("titles cut by the store", () => {
  it("leaves digits the shared rule cannot read as a whole, or reads a cut as a 14-digit card", () => {
    const cut = titleFrom(MAIL_PROMPT);
    expect(cut).toBe("Pay the ferry for Saturday with the card 4242 4242 4242…");
    expect(numbersMasked(cut)).toBe(cut);
    // The shared rule reads what is left as a card, so masking it as a whole shows the cut's last four, not the card's.
    expect(numbersMasked(CARD19)).toBe("Pay the harbour ferry deposit, card •••• 2105 and file it");
    const cut19 = titleFrom(CARD19);
    expect(cut19).toBe("Pay the harbour ferry deposit, card 4242 4242 4242 4242…");
    expect(numbersMasked(cut19)).toBe("Pay the harbour ferry deposit, card •••• 4242…");
    expect(numbersMasked(CUT14)).toBe("Pay the harbour ferry deposit, •••• 4242…");
  });

  it("closedCutAt finds the stretch that ends right at a closing “…”, unless glued to a letter", () => {
    expect(closedCutAt(CUT14)).toBe(CUT14.indexOf("4242"));
    expect(closedCutAt("Pay card 4242 4242…")).toBe(9);
    expect(closedCutAt("Pay card 4242 4242")).toBe(-1);
    expect(closedCutAt("Pay the ferry…")).toBe(-1);
    expect(closedCutAt("Ship release v2…")).toBe(-1);
    expect(closedCutAt("…")).toBe(-1);
  });

  it("titleMasked with no whole text hides every digit at a cut “…”, not a last four the card may not have", () => {
    expect(titleMasked(CUT14, undefined)).toBe("Pay the harbour ferry deposit, •••• - •••• - •••• - ••…");
    expect(titleMasked(titleFrom(CARD19), undefined)).toBe("Pay the harbour ferry deposit, card •••• •••• •••• ••••…");
    expect(titleMasked(titleFrom(MAIL_PROMPT), undefined)).toBe("Pay the ferry for Saturday with the card •••• •••• ••••…");
    // An order number at the cut is hidden too: nothing says it is not a number cut in two.
    expect(titleMasked("Chase the refund for the ferry booking, order 12345678…", undefined)).toBe("Chase the refund for the ferry booking, order ••••••••…");
    // Not closed with "…", or glued to a letter, or nothing at the cut: masked as before.
    expect(titleMasked("Pay card 4242 4242 4242 4242", undefined)).toBe("Pay card •••• 4242");
    expect(titleMasked("Ship release v2…", undefined)).toBe("Ship release v2…");
    expect(titleMasked("Pay card 4242 4242 4242 4242 for the…", undefined)).toBe("Pay card •••• 4242 for the…");
  });

  it("read against its whole text, as before: the whole decides, so a date or an order number stays as written", () => {
    const cut19 = titleFrom(CARD19);
    expect(cutNumberAt(cut19, CARD19)).toBe(cut19.indexOf("4242"));
    expect(titleMasked(cut19, CARD19)).toBe("Pay the harbour ferry deposit, card •••• •••• •••• ••••…");
    // A card left whole before the cut is masked by its own last four.
    const whole = "Pay the ferry deposit, card 4242 4242 4242 4242 and then file the receipt with the bank";
    expect(titleMasked(titleFrom(whole), whole)).toBe("Pay the ferry deposit, card •••• 4242 and then…");
    const order = "Chase the refund for the ferry booking, order 12345678 9 which never arrived on time";
    expect(titleMasked(titleFrom(order), order)).toBe(titleFrom(order));
    // A sub-agent's step (cut at seventy, no "…") with no task: masked as a whole, as before.
    expect(stepTitleMasked({ title: "Sub-agent · Pay card 4242 4242 4242 4242", subRunId: "s1", input: {} })).toBe("Sub-agent · Pay card •••• 4242");
  });
});

describe("runTitleOwn, runTitleShown and runErrorShown", () => {
  it("only a run the person started keeps its title as written", () => {
    expect(runTitleOwn({ origin: "ui" })).toBe(true);
    expect(runTitleOwn({ origin: "ui", triggerSource: " " })).toBe(true);
    expect(runTitleOwn({ origin: "worker" })).toBe(false);
    for (const triggerSource of ["mail:m1", "task:t1", "handoff:conv_9", "trigger:tr1", "deadletter:d1"]) expect(runTitleOwn({ origin: "ui", triggerSource })).toBe(false);
    const own = { title: "Pay card 4242 4242 4242 4242", origin: "ui" as const };
    expect(runTitleShown(own)).toBe(own.title);
    expect(runTitleShown({ ...own, triggerSource: "mail:m1" })).toBe("Pay card •••• 4242");
    expect(runTitleShown({ ...own, origin: "worker" })).toBe("Pay card •••• 4242");
  });

  it("a cut title is read against the run's prompt where it is held, else hidden at its cut", () => {
    const r = { title: titleFrom(MAIL_PROMPT), origin: "worker" as const, triggerSource: "mail:m1" };
    expect(runTitleShown(r, MAIL_PROMPT)).toBe("Pay the ferry for Saturday with the card •••• •••• ••••…");
    expect(runTitleShown(r)).toBe("Pay the ferry for Saturday with the card •••• •••• ••••…");
    // A routing number the cut left whole is masked by its last three where the prompt shows it whole; else all hidden.
    const routing = "Wire the harbour ferry deposit to routing 021 000 021 before Friday please";
    expect(titleFrom(routing)).toBe("Wire the harbour ferry deposit to routing 021 000 021…");
    expect(runTitleShown({ title: titleFrom(routing), origin: "worker" }, routing)).toBe("Wire the harbour ferry deposit to routing •••••• 021…");
    expect(runTitleShown({ title: titleFrom(routing), origin: "worker" })).toBe("Wire the harbour ferry deposit to routing ••• ••• •••…");
  });

  it("an error is masked; one the summary cut through a number hides what is left of it", () => {
    expect(runErrorShown("Declined: card 4242 4242 4242 4242 was refused")).toBe("Declined: card •••• 4242 was refused");
    expect(runErrorShown("Timed out on 2026-12-14")).toBe("Timed out on 2026-12-14");
    const pad = "x".repeat(RUN_ERROR_CHARS - "The bank said: card 4242 4242".length);
    const whole = `${pad}The bank said: card 4242 4242 4242 4242 was refused`;
    const saved = run("r", { status: "error", error: whole });
    const cut = must(runSummary(saved).error);
    expect(cut.length).toBe(RUN_ERROR_CHARS);
    expect(cut.endsWith("card 4242 4242")).toBe(true);
    expect(numbersMasked(cut)).toBe(cut);
    expect(runErrorShown(cut, whole)).toBe(`${pad}The bank said: card •••• ••••…`);
    expect(runErrorShown(cut)).toBe(`${pad}The bank said: card •••• ••••…`);
    // Read against the whole error, a date at the cut stays as written; the whole error itself is masked as any.
    const dated = `${"y".repeat(RUN_ERROR_CHARS - "Failed on 2026-12".length)}Failed on 2026-12-14 at the bank`;
    expect(runErrorShown(dated.slice(0, RUN_ERROR_CHARS), dated)).toBe(dated.slice(0, RUN_ERROR_CHARS));
    const exact = `${"z".repeat(RUN_ERROR_CHARS - 19)}4242 4242 4242 4242`;
    expect(runErrorShown(exact, exact)).toBe(`${"z".repeat(RUN_ERROR_CHARS - 19)}•••• 4242`);
  });
});

// ---------------------------------------------------------------- the page

type KvCapArg = { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } };

function stub() {
  const data = new Map<string, unknown>();
  const views: unknown[] = [];
  const mini = {
    context: { workspace: "test" }, settings: {},
    on() { return () => {}; },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: KvCapArg): Promise<unknown> => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      return cap === "actions.invoke" && op === "skills" ? { skills: [] } : { actions: [] };
    },
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView(v: unknown) { views.push(v); } },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, views };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  vi.restoreAllMocks();
});

const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const until = async (check: () => void) => { await vi.waitFor(check, { timeout: 5000, interval: 5 }); await settle(); };
const run = (id: string, o: Partial<Run> = {}): Run => ({ id, conversationId: `conv_${id}`, title: "Tidy Downloads", prompt: "Tidy Downloads", status: "done", startedAt: Date.now(), endedAt: Date.now() + 1, mode: "ask", research: false, maxSteps: 25, steps: [], tokens: { inputTokens: 1, outputTokens: 1 }, ...o } as Run);
const rowWith = (text: string) => must([...root.querySelectorAll<HTMLElement>(".trow")].find((r) => r.textContent?.includes(text)), `row with ${text}`);
const shown = (el: ParentNode) => [
  el.textContent ?? "",
  ...[...el.querySelectorAll("[title], [aria-label]")].flatMap((n) => [n.getAttribute("title") ?? "", n.getAttribute("aria-label") ?? ""]),
].join("\n");

describe("the Tasks page", () => {
  it("masks a mail's, a task's and a hand-off's run title and a failed run's error; the person's own run is as written", async () => {
    const { mini, views } = stub();
    const c = new Controller(mini as never, init);
    controllers.push(c);
    await c.load();
    const mail = run("r_mail", { title: "Pay card 4242 4242 4242 4242 for the ferry", prompt: "Pay card 4242 4242 4242 4242 for the ferry", origin: "worker", triggerSource: "mail:m1" });
    const task = run("r_task", { title: titleFrom(CARD19), prompt: CARD19, origin: "worker", triggerSource: "task:t1", status: "error", error: "Declined: routing 021000021 was refused" });
    const handoff = run("r_hand", { title: titleFrom(MAIL_PROMPT), prompt: MAIL_PROMPT, origin: "ui", triggerSource: "handoff:conv_9" });
    const going = run("r_going", { title: "Send 4111 1111 1111 1111 the invoice", prompt: "Send 4111 1111 1111 1111 the invoice", origin: "worker", triggerSource: "trigger:tr1", status: "running", endedAt: undefined });
    const own = run("r_own", { title: "Keep card 5555 5555 5555 4444 on file", prompt: "Keep card 5555 5555 5555 4444 on file", origin: "ui" });
    for (const r of [mail, task, handoff, going, own]) await c.store.saveRun(r);
    const before = await Promise.all([mail, task, handoff, going, own].map((r) => c.store.getRun(r.id)));

    await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, root));
    await until(() => expect(c.state.tasks.runs.length).toBe(5));

    const mailRow = rowWith("Pay card •••• 4242 for the ferry");
    expect(shown(mailRow)).not.toMatch(DIGIT_RUN);
    expect(mailRow.querySelector(".t")?.getAttribute("title")).toBe("Pay card •••• 4242 for the ferry");
    // The task's run: its prompt is not held by this view (no run event), so its title is hidden at its cut.
    const taskRow = rowWith("card •••• •••• •••• ••••…");
    expect(shown(taskRow)).not.toMatch(DIGIT_RUN);
    expect(taskRow.textContent).toContain("Declined: routing •••••• 021 was refused");
    expect(shown(rowWith("with the card •••• •••• ••••…"))).not.toMatch(DIGIT_RUN);
    const goingRow = rowWith("Send •••• 1111 the invoice");
    expect(shown(goingRow)).not.toMatch(DIGIT_RUN);
    expect(goingRow.querySelector('[aria-label="Stop Send •••• 1111 the invoice"]')).not.toBeNull();
    expect(goingRow.querySelector('[aria-label="Control Send •••• 1111 the invoice"]')).not.toBeNull();
    // The person's own run keeps its words.
    expect(rowWith("Keep card 5555 5555 5555 4444 on file")).toBeTruthy();

    // Trace opens the run by its id, and the shell's "Opened … in a pane" names it masked.
    const trace = must([...mailRow.querySelectorAll("button")].find((b) => b.textContent?.trim() === "See steps"));
    await act(async () => { trace.click(); });
    expect(views.at(-1)).toEqual({ view: "run", params: { runId: "r_mail" }, slot: "pane", undoName: "Pay card •••• 4242 for the ferry" });

    // Nothing stored changed.
    const after = await Promise.all([mail, task, handoff, going, own].map((r) => c.store.getRun(r.id)));
    expect(after).toEqual(before);
    expect(after[1]?.error).toBe("Declined: routing 021000021 was refused");
    expect(c.state.tasks.runs.find((r) => r.id === "r_mail")?.title).toBe(mail.title);
  });

  it("reads a cut title against the run's prompt where the view holds the run", async () => {
    const { mini } = stub();
    const c = new Controller(mini as never, init);
    controllers.push(c);
    await c.load();
    const order = "Chase the refund for the ferry booking, order 12345678 9 which never arrived on time";
    const r = run("r_order", { title: titleFrom(order), prompt: order, origin: "worker", triggerSource: "mail:m2" });
    await c.store.saveRun(r);
    await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, root));
    await until(() => expect(c.state.tasks.runs.length).toBe(1));
    // Not held: hidden at its cut.
    expect(titleFrom(order)).toBe("Chase the refund for the ferry booking, order 12345678 9…");
    expect(rowWith("order •••••••• •…")).toBeTruthy();
    // Held (as a run event brings it): read against its prompt, so the order number stays as written.
    await act(async () => { c.set({ runs: { ...c.state.runs, [r.id]: r } }); });
    expect(rowWith(titleFrom(order))).toBeTruthy();
  });
});
