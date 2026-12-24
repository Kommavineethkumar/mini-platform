// @vitest-environment happy-dom
// Flow AGT-04: steer or queue during a run, asked at the moment (ui/steerAsk.ts, ui/SteerAsk.tsx, the Composer).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readSettings } from "../src/core/settings";
import { Composer } from "../src/ui/parts";
import { runningPlaceholder } from "../src/ui/shadesModel";
import { STEER_ASK_OPTIONS, followUpChoiceOf, needsHow, quoteOf, runningWords, sendWhileRunning } from "../src/ui/steerAskModel";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));
/** The element, or the test fails here saying what was missing. */
function need<T>(v: T | null | undefined, what = "element"): T {
  if (v === null || v === undefined) throw new Error(`missing: ${what}`);
  return v;
}
const focused = () => need(document.activeElement, "focus");

describe("the steer-or-queue setting", () => {
  it("asks each time unless Queue or Steer was saved; a run's own default stays queue when it asks", () => {
    expect(readSettings({})).toMatchObject({ followUpChoice: "ask", followUp: "queue" });
    expect(readSettings({ followUp: "ask" })).toMatchObject({ followUpChoice: "ask", followUp: "queue" });
    expect(readSettings({ followUp: "queue" })).toMatchObject({ followUpChoice: "queue", followUp: "queue" });
    expect(readSettings({ followUp: "steer" })).toMatchObject({ followUpChoice: "steer", followUp: "steer" });
    expect(readSettings({ followUp: "sometimes" })).toMatchObject({ followUpChoice: "ask", followUp: "queue" });
  });

  it("is offered in the Agent's own settings as ask, queue or steer, defaulting to ask", () => {
    const manifest = JSON.parse(readFileSync(join(__dirname, "..", "manifest.json"), "utf8"));
    const row = manifest.settings.find((x: { key: string }) => x.key === "followUp");
    expect(row).toMatchObject({ type: "enum", options: ["ask", "queue", "steer"], default: "ask" });
    expect(row.description).toContain("Ask (ask each time, the default)");
    expect(row.description).toContain("always queue");
    expect(row.description).toContain("always steer");
  });
});

describe("the model", () => {
  it("reads the controller's answer, old doubles included", () => {
    expect(followUpChoiceOf("queue")).toBe("queue");
    expect(followUpChoiceOf("steer")).toBe("steer");
    expect(followUpChoiceOf("ask")).toBe("ask");
    expect(followUpChoiceOf(undefined)).toBe("ask");
  });

  it("asks with Enter, steers with Alt+Enter; with a set default Alt+Enter flips it", () => {
    expect(sendWhileRunning("ask", false)).toBe("ask");
    expect(sendWhileRunning("ask", true)).toBe("steer");
    expect(sendWhileRunning("queue", false)).toBe("queue");
    expect(sendWhileRunning("queue", true)).toBe("steer");
    expect(sendWhileRunning("steer", false)).toBe("steer");
    expect(sendWhileRunning("steer", true)).toBe("queue");
  });

  it("asks only about what would steer or queue: a message, a template or skill, /plan with words", () => {
    const ui = new Set(["plan", "act", "review", "model", "pin", "export", "goal", "resume", "clear", "tasks"]);
    const none = () => false;
    expect(needsHow("ignore the cab expenses", ui, none)).toBe(true);
    expect(needsHow("/triage today", ui, none)).toBe(true); // a template or skill, not a UI command
    expect(needsHow("/plan tidy the notes", ui, none)).toBe(true);
    expect(needsHow("/plan", ui, none)).toBe(false);
    expect(needsHow("/model m2", ui, none)).toBe(false);
    expect(needsHow("/pin keep this", ui, none)).toBe(false);
    expect(needsHow("/schedule every day at 9 check mail", ui, none)).toBe(false);
    expect(needsHow("/export", ui, (n) => n === "export")).toBe(true); // a skill of that name wins
  });

  it("has two answers with one line of help each, and words for each setting", () => {
    expect(STEER_ASK_OPTIONS.map((o) => [o.how, o.label])).toEqual([["steer", "Steer now"], ["queue", "Queue for next"]]);
    for (const o of STEER_ASK_OPTIONS) expect(o.help).not.toContain("\n");
    // The box says one thing; the choice and its shortcut are in the tooltip, and asked at the press of Send.
    expect(runningWords("ask").placeholder).toBe("Message while it works");
    expect(runningWords("ask").title).toContain("Alt+Enter");
    expect(runningWords("ask").sendLabel).toBe("Send: choose steer or queue");
    expect(runningWords("queue").sendLabel).toBe("Queue message");
    expect(runningWords("steer").sendLabel).toBe("Steer the run");
    // The box says plain words; how it is sent, and the shortcut, are in its tooltip and the send button's.
    expect(runningWords("ask").placeholder).toBe("Message while it works");
    for (const how of ["ask", "queue", "steer"] as const) {
      expect(runningWords(how).placeholder).not.toMatch(/Alt\+Enter/);
      expect(runningWords(how).sendTitle).toContain("Alt+Enter");
      expect(runningWords(how).title).toContain("Alt+Enter");
    }
    expect(runningPlaceholder("ask")).toBe("Message while it works");
    expect(quoteOf("  a\n  b  ")).toBe("a b");
    expect(quoteOf("x".repeat(200))).toHaveLength(140);
  });
});

describe("the choice at the composer", () => {
  const setup = async (choice: string, over: Record<string, unknown> = {}) => {
    const send = vi.fn(async (_text: string, _opts: unknown) => true);
    const drafts = new Map<string | undefined, string>();
    const c = {
      followUpDefault: () => choice, todoItems: () => [], attachSources: () => [], contextMeter: () => null,
      loadSkills: async () => {}, draftOf: async () => "", saveDraft: (id: string | undefined, t: string) => drafts.set(id, t), send,
      setModel: vi.fn(), set: vi.fn(), setInteractionMode: vi.fn(), draftRevision: () => 0,
    };
    const state = (running: boolean, extra: Record<string, unknown> = {}) => ({
      conv: { id: "a", items: [] }, session: { running, queue: [] }, skills: [], models: [{ id: "m1", name: "M1" }], modelsLoaded: true,
      attachments: [], mode: "ask", thinking: "off", convs: [], ...over, ...extra,
    });
    const show = async (running = true, extra: Record<string, unknown> = {}) => {
      await act(async () => { render(<Composer c={c as never} s={state(running, extra) as never} />, root); });
    };
    await show();
    const input = need(root.querySelector("textarea"), "textarea");
    const type = (v: string) => act(() => { input.value = v; input.dispatchEvent(new Event("input", { bubbles: true })); });
    const key = async (target: Element, k: string, init: KeyboardEventInit = {}) => {
      const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init });
      await act(async () => { target.dispatchEvent(e); await Promise.resolve(); });
      return e;
    };
    const choiceBox = () => root.querySelector<HTMLElement>(".ag-steer-ask");
    const pickButton = (label: string) => [...root.querySelectorAll<HTMLButtonElement>(".ag-steer-ask-pick")].find((b) => b.textContent === label);
    return { c, send, input, type, key, show, choiceBox, pickButton, drafts };
  };

  it("Enter during a run asks Steer now or Queue for next, with help under each, and sends nothing yet", async () => {
    const t = await setup("ask");
    await t.type("Ignore the cab expenses, they’re reimbursed");
    await t.key(t.input, "Enter");
    expect(t.send).not.toHaveBeenCalled();
    const box = need(t.choiceBox(), "choice");
    expect(box.tagName).toBe("FIELDSET");
    expect(box.querySelector("legend")?.textContent).toBe("The agent is still working. When should it read this?");
    expect(box.textContent).toContain("“Ignore the cab expenses, they’re reimbursed”");
    const steer = need(t.pickButton("Steer now"), "Steer now");
    const queue = need(t.pickButton("Queue for next"), "Queue for next");
    expect(steer.classList.contains("primary")).toBe(true);
    expect(document.getElementById(steer.getAttribute("aria-describedby") ?? "")?.textContent).toBe(STEER_ASK_OPTIONS[0]?.help);
    expect(document.getElementById(queue.getAttribute("aria-describedby") ?? "")?.textContent).toBe(STEER_ASK_OPTIONS[1]?.help);
    expect(document.activeElement).toBe(steer);
    expect(t.input.value).toBe("Ignore the cab expenses, they’re reimbursed");
  });

  for (const [label, how] of [["Steer now", "steer"], ["Queue for next", "queue"]] as const) {
    it(`${label} sends the words that way and empties the box`, async () => {
      const t = await setup("ask");
      await t.type("skip Brightside Cabs");
      await t.key(t.input, "Enter");
      await act(async () => { need(t.pickButton(label), label).click(); await Promise.resolve(); });
      expect(t.send).toHaveBeenCalledTimes(1);
      expect(t.send).toHaveBeenCalledWith("skip Brightside Cabs", { how, fromDraft: true });
      expect(t.choiceBox()).toBeNull();
      expect(t.input.value).toBe("");
      expect(t.drafts.get("a")).toBe("");
    });
  }

  it("the chips show the message afterwards, with its how still switchable", async () => {
    const t = await setup("ask", { conv: { id: "a", items: [] } });
    await t.type("then tag them");
    await t.key(t.input, "Enter");
    await act(async () => { need(t.pickButton("Queue for next"), "Queue for next").click(); await Promise.resolve(); });
    await t.show(true, { session: { running: true, queue: [{ id: "q1", text: "then tag them", how: "queue" }] } });
    expect(root.querySelector(".ag-queue-chip")?.textContent).toContain("Queued:");
    await t.show(true, { session: { running: true, queue: [{ id: "q1", text: "then tag them", how: "steer" }] } });
    expect(root.querySelector(".ag-queue-chip")?.textContent).toContain("Steers next:");
  });

  it("is reachable by keyboard: it opens on Steer now, arrows and Home/End move between the two, a held Enter never picks", async () => {
    const t = await setup("ask");
    await t.type("note");
    await t.key(t.input, "Enter");
    const box = need(t.choiceBox(), "choice");
    await t.key(focused(), "ArrowRight");
    expect(document.activeElement).toBe(t.pickButton("Queue for next"));
    await t.key(focused(), "ArrowRight");
    expect(document.activeElement).toBe(t.pickButton("Steer now"));
    await t.key(focused(), "End");
    expect(document.activeElement).toBe(t.pickButton("Queue for next"));
    const held = await t.key(focused(), "Enter", { repeat: true });
    expect(held.defaultPrevented).toBe(true);
    expect(t.send).not.toHaveBeenCalled();
    expect(box.isConnected).toBe(true);
  });

  it.each(["cancel", "queue"] as const)("ignores a stale Steer press after %s in the same turn", async (first) => {
    const t = await setup("ask");
    await t.type("Use a smaller example");
    await t.key(t.input, "Enter");
    const steer = need(t.pickButton("Steer now"));
    await act(async () => {
      if (first === "cancel") steer.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      else need(t.pickButton("Queue for next")).click();
      steer.click();
    });
    if (first === "cancel") expect(t.send).not.toHaveBeenCalled();
    else expect(t.send).toHaveBeenCalledExactlyOnceWith("Use a smaller example", { how: "queue", fromDraft: true });
  });

  it("Escape puts the words back in the box, with the keyboard there, and sends nothing", async () => {
    const t = await setup("ask");
    await t.type("hold on");
    await t.key(t.input, "Enter");
    await t.key(focused(), "Escape");
    expect(t.choiceBox()).toBeNull();
    expect(t.send).not.toHaveBeenCalled();
    expect(t.input.value).toBe("hold on");
    expect(document.activeElement).toBe(t.input);
  });

  it("Escape in the box, or an edit, also takes the choice down", async () => {
    const t = await setup("ask");
    await t.type("first");
    await t.key(t.input, "Enter");
    t.input.focus();
    await t.key(t.input, "Escape");
    expect(t.choiceBox()).toBeNull();
    await t.key(t.input, "Enter");
    expect(t.choiceBox()).not.toBeNull();
    await t.type("first, and more");
    expect(t.choiceBox()).toBeNull();
    expect(t.send).not.toHaveBeenCalled();
  });

  it("Alt+Enter steers without asking, from the box and from the choice", async () => {
    const t = await setup("ask");
    await t.type("now please");
    await t.key(t.input, "Enter", { altKey: true });
    expect(t.choiceBox()).toBeNull();
    expect(t.send).toHaveBeenLastCalledWith("now please", { how: "steer", fromDraft: true });
    await t.type("again");
    await t.key(t.input, "Enter");
    await t.key(need(t.pickButton("Queue for next"), "Queue for next"), "Enter", { altKey: true });
    expect(t.send).toHaveBeenLastCalledWith("again", { how: "steer", fromDraft: true });
  });

  it("the send button asks too, and says so", async () => {
    const t = await setup("ask");
    await t.type("via the button");
    const send = need(root.querySelector<HTMLButtonElement>("button.send:not(.stop)"), "send button");
    expect(send.getAttribute("aria-label")).toBe("Send: choose steer or queue");
    expect(send.getAttribute("aria-expanded")).toBe("false");
    await act(async () => { send.click(); await Promise.resolve(); });
    expect(t.choiceBox()).not.toBeNull();
    expect(send.getAttribute("aria-expanded")).toBe("true");
    expect(t.send).not.toHaveBeenCalled();
  });

  it("a run that ends while it asks takes the choice down and leaves the words", async () => {
    const t = await setup("ask");
    await t.type("late note");
    await t.key(t.input, "Enter");
    await t.show(false);
    expect(t.choiceBox()).toBeNull();
    expect(t.input.value).toBe("late note");
    expect(t.send).not.toHaveBeenCalled();
  });

  it.each(["before repaint", "after repaint"] as const)("keeps a follow-up draft when its run was replaced %s", async (when) => {
    const original = { running: true, runId: "first-run", queue: [] };
    const replacement = { running: true, runId: "next-run", queue: [] };
    const t = await setup("ask", { session: original });
    await t.type("Keep the follow-up private until I pick again");
    await t.key(t.input, "Enter");
    const oldSteer = need(t.pickButton("Steer now"), "old choice");
    // The controller already holds the replacement run, still in the same chat; only the repaint is late.
    if (when === "before repaint") Object.assign(t.c, { state: { conv: { id: "a", items: [] }, session: replacement } });
    else await t.show(true, { session: replacement });
    await act(async () => { oldSteer.click(); await Promise.resolve(); });
    expect(t.send).not.toHaveBeenCalled();
    expect(t.choiceBox()).toBeNull();
    expect(t.input.value).toBe("Keep the follow-up private until I pick again");
    expect(t.drafts.get("a")).toBe(t.input.value);
    await t.show(true, { session: replacement });
    await t.key(t.input, "Enter");
    const fresh = need(t.pickButton("Queue for next"), "new choice");
    await act(async () => { fresh.click(); await Promise.resolve(); });
    expect(t.send).toHaveBeenCalledExactlyOnceWith("Keep the follow-up private until I pick again", { how: "queue", fromDraft: true });
  });

  it("with no run going, Enter just sends", async () => {
    const t = await setup("ask");
    await t.show(false);
    await t.type("a new turn");
    await t.key(t.input, "Enter");
    expect(t.choiceBox()).toBeNull();
    expect(t.send).toHaveBeenCalledWith("a new turn", { fromDraft: true });
  });

  it("a command that changes something here is not held behind the question", async () => {
    const t = await setup("ask");
    await t.type("/model m1");
    await t.key(t.input, "Enter");
    expect(t.choiceBox()).toBeNull();
    expect(t.c.setModel).toHaveBeenCalled();
  });

  for (const [choice, plain, alt] of [["queue", "queue", "steer"], ["steer", "steer", "queue"]] as const) {
    it(`Always ${choice}: never asks; Enter does ${plain}, Alt+Enter ${alt}`, async () => {
      const t = await setup(choice);
      await t.type("one");
      await t.key(t.input, "Enter");
      expect(t.choiceBox()).toBeNull();
      expect(t.send).toHaveBeenLastCalledWith("one", { how: plain, fromDraft: true });
      await t.type("two");
      await t.key(t.input, "Enter", { altKey: true });
      expect(t.send).toHaveBeenLastCalledWith("two", { how: alt, fromDraft: true });
    });
  }
});
