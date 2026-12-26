// @vitest-environment happy-dom
// Compare answers from the message box to the kept answer, with the real controller, chat and run engine over a stub host: what is
// asked, what is shown, that nothing is changed until "Do it now", and what is there after the window was closed.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AnswerSide } from "../src/core/answer-compare";
import { loadEngine } from "../src/core/session";
import { K } from "../src/core/store";
import type { ModelMessage } from "../src/core/types";
import { badges, sideCost, totalEstimate } from "../src/ui/AnswerCompare";
import { Chat } from "../src/ui/Chat";
import { paletteCommands } from "../src/ui/CommandPalette";
import { Controller } from "../src/ui/controller";

type Call = { model?: string; messages: ModelMessage[] };
type Reply = (call: Call) => unknown[] | Promise<unknown[]>;
const said = (t: string, inputTokens = 1000, outputTokens = 100) => [{ type: "text", text: t }, { type: "done", stopReason: "end_turn", usage: { inputTokens, outputTokens } }];
const MODELS = [
  { id: "claude-sonnet-5-6", name: "Sonnet", provider: "a", default: true }, { id: "gpt-6", name: "GPT", provider: "a" }, { id: "odd", name: "Odd", provider: "a" },
  { id: "cc", name: "Claude Code", provider: "x", kind: "local_agent" },
];
const NOTE = { id: "notes.create.v1", appId: "dev.mini.notes", appName: "Notes", title: "Create a note", description: "Creates a note", input: { type: "object", properties: { text: { type: "string" } } }, sideEffect: "local", handler: "worker" };

function stub(reply: Reply, data = new Map<string, unknown>()) {
  const calls: Call[] = [], invoked: { action: string; mode: unknown }[] = [];
  const mini = {
    context: { workspace: "test" }, settings: { mode: "full" },
    on() { return () => {}; },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => MODELS },
    cap: async (cap: string, op: string, arg: Record<string, never> & { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      if (cap === "actions.invoke" && op === "invoke") { const a = arg as unknown as { action?: string; mode?: unknown }; invoked.push({ action: a.action ?? op, mode: a.mode }); return { status: "ok", output: { id: "n1" }, invocation: "i" }; }
      return { actions: [NOTE] };
    },
    capStream: async function* (_cap: string, _op: string, req: Call) {
      calls.push(structuredClone({ model: req.model, messages: req.messages }));
      for (const x of await reply(req)) yield x;
    },
    actions: { list: async () => [NOTE], invoke: async (action: string) => { invoked.push({ action, mode: undefined }); return { status: "ok", output: { id: "n1" }, invocation: "i" }; } },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, toastError() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, data, calls, invoked };
}
const init = { settings: { mode: "full" }, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeAll(async () => { await loadEngine(); await import("../src/ui/AnswerCompare"); await import("../src/ui/controllerAnswerCompare"); }, 120_000);
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) void c.dispose();
});
async function setup(reply: Reply, data?: Map<string, unknown>) {
  const s = stub(reply, data);
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  await act(() => render(<Chat c={c} />, root));
  return { c, ...s };
}
const until = async (what: string, f: () => unknown) => { for (let i = 0; i < 300; i++) { if (f()) return; await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); } throw new Error(`never: ${what}\n${document.body.textContent?.slice(0, 1500)}`); };
const words = () => document.body.textContent ?? "";
const button = (t: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === t || b.getAttribute("aria-label") === t);
const press = async (t: string) => { await until(`button ${t}`, () => button(t) && !button(t)?.disabled); await act(async () => { button(t)?.click(); }); };
const box = (name: string) => [...document.querySelectorAll<HTMLLabelElement>(".ac-model")].find((x) => x.querySelector("b")?.textContent === name)?.querySelector("input");
const last = (c: Call) => JSON.stringify(c.messages.at(-1));

async function compare(c: Controller, text: string, models = ["Sonnet", "GPT"]) {
  await act(async () => { c.saveDraft(undefined, text); await c.answers((a) => a.openPick()); });
  await until("the sheet", () => box("Sonnet"));
  for (const m of ["Sonnet", "GPT", "Odd"]) if (!!box(m)?.checked !== models.includes(m)) await act(async () => { box(m)?.click(); });
  await press("Compare");
}
/** A model that saves a note, then says it did. */
const writes = (call: Call) => (/NOT DONE|dryRun|"tool_result"/.test(last(call)) ? said("I saved the note.") : [{ type: "tool_use", id: `t${Math.random()}`, name: "notes__create__v1", input: { text: "milk" } }, { type: "done", stopReason: "tool_use", usage: { inputTokens: 10, outputTokens: 5 } }]);

describe("from the message box", () => {
  it("starts a new chat, shows both, keeps one with its history, and swaps to the other", async () => {
    const { c, calls, data } = await setup((r) => said(r.model === "gpt-6" ? "Say Tuesday." : r.messages.length > 1 ? "Going on." : "Say Monday."));
    await act(async () => { c.saveDraft(undefined, "Which day?"); await c.answers((a) => a.openPick()); });
    await until("the sheet", () => box("Sonnet"));
    // An outside agent can't be held back, so it can't be picked, and says why. Its price is unknown and says so.
    expect(box("Claude Code")?.disabled).toBe(true);
    expect(words()).toContain("works with its own tools");
    await act(async () => { box("Odd")?.click(); });
    await until("an unknown price", () => words().includes("Price not known") && words().includes("1 model Mini has no price for"));
    await act(async () => { box("Odd")?.click(); });
    await until("back to two", () => !box("Odd")?.checked);
    await press("Compare");
    await until("both answers", () => words().includes("Say Monday.") && words().includes("Say Tuesday.") && words().includes("All answers are in"));
    expect(calls.map((x) => x.model).sort()).toEqual(["claude-sonnet-5-6", "gpt-6"]);
    expect(c.state.conv?.items).toEqual([]);
    expect(await c.draftOf(undefined)).toBe("");
    await press("Keep Sonnet's answer");
    await until("the chat's turn", () => c.state.conv?.items.length === 2 && button("Keep Sonnet's answer") === undefined);
    expect(c.state.model).toBe("a::claude-sonnet-5-6");
    await until("the quiet line", () => words().includes("1 other answer"));
    // Two runs were paid for: two runs are on record, each once.
    const runs = await c.store.listRuns();
    expect(runs.map((r) => r.model).sort()).toEqual(["claude-sonnet-5-6", "gpt-6"]);
    // The next message goes on from the kept one.
    await act(async () => { await c.send("Then?"); await c.session.idle(); });
    expect(JSON.stringify(calls.at(-1)?.messages)).toContain("Say Monday.");
    expect(calls.at(-1)?.model).toBe("claude-sonnet-5-6");
    const chat = c.state.conv?.id ?? "";
    await until("the turn after", () => c.state.conv?.items.length === 4 && !c.state.session.running);
    await act(async () => { button("1 other answer")?.click(); [...document.querySelectorAll<HTMLButtonElement>(".ac-line")][0]?.click(); });
    await press("Go on from GPT's answer instead");
    await until("the other version", () => c.state.conv?.items.length === 2 && JSON.stringify(c.state.conv.history).includes("Say Tuesday."));
    expect(c.state.model).toBe("a::gpt-6");

    // A restart reads all of it back.
    await act(() => render(null, root));
    await c.dispose();
    const again = await setup(() => said("x"), data);
    await act(async () => { await again.c.open(chat); });
    await until("the line after a restart", () => words().includes("1 other answer"));
  });

  it("changes nothing until Do it now, which goes out once", async () => {
    const { c, invoked, calls } = await setup((r) => (r.model === "gpt-6" ? said("Buy milk.") : writes(r)));
    await compare(c, "Note: buy milk");
    await until("what it would do", () => words().includes("Would do, not done") && words().includes("All answers are in"));
    await press("Keep Sonnet's answer");
    await until("the note", () => words().includes("Nothing has been changed yet"));
    expect(invoked.filter((x) => x.action.startsWith("notes."))).toEqual([]);
    const before = calls.length;
    await act(async () => { button("Do it now")?.click(); button("Do it now")?.click(); });
    await until("it was asked", () => calls.length > before && !c.state.session.running);
    expect(calls.slice(before).filter((x) => last(x).includes("None of this has been done yet"))).toHaveLength(1);
    // The model is told, in the history it goes on from, that the first time was not real.
    expect(JSON.stringify(calls[before]?.messages)).toContain("none of these changes have been made");
    expect(words()).not.toContain("Nothing has been changed yet");
  });

  it("lets one fail alone, stops one alone, and tries the failed one again", async () => {
    let broken = true;
    let release = () => {};
    const held = new Promise<void>((r) => { release = r; });
    const { c } = await setup(async (r) => {
      if (r.model === "gpt-6") return broken ? [{ type: "error", message: "No credit left on this key." }] : said("Now it works.");
      if (r.model === "odd") { await held; return said("late"); }
      return said("Fine here.");
    });
    await compare(c, "Hello", ["Sonnet", "GPT", "Odd"]);
    await until("one done, one failed", () => words().includes("Fine here.") && document.querySelector('.ac-side[data-status="error"]') && button("Stop Odd"));
    expect(words()).toContain("2 of 3 answers ready");
    await press("Stop Odd");
    await until("stopped", () => document.querySelector('.ac-side[data-status="stopped"]'));
    release();
    broken = false;
    await act(async () => { document.querySelector<HTMLElement>('.ac-side[data-status="error"] footer button')?.click(); });
    await until("the second try", () => words().includes("Now it works."));
    expect(words()).toContain("Fine here.");
  });

  it("shows what was finished after the window closed midway, with nothing still running", async () => {
    const { c, data } = await setup(async (r) => { if (r.model === "gpt-6") await new Promise(() => {}); return said("Done in time."); });
    await compare(c, "Hello");
    await until("one answer", () => words().includes("Done in time."));
    const chat = c.state.conv?.id ?? "";
    await act(() => render(null, root));
    await c.dispose();
    const key = K.answerCompares(chat);
    await until("it is stored", () => JSON.stringify(data.get(key)).includes("Done in time."));
    data.set(key, JSON.parse(JSON.stringify(data.get(key)).replace(/"beat":\d+/g, '"beat":1')));
    const again = await setup(() => said("x"), data);
    await act(async () => { await again.c.open(chat); });
    await until("both sides, none running", () => words().includes("Done in time.") && document.querySelector('.ac-side[data-status="stopped"]'));
    expect(document.querySelector('.ac-side[data-status="running"]')).toBeNull();
    await press("Keep Sonnet's answer");
    await until("kept", () => again.c.state.conv?.items.length === 2);
  });

  it("splits the spending limit and leaves the words where they were when it can't start", async () => {
    const { c, mini } = await setup(() => said("x"));
    (mini.settings as Record<string, unknown>).costBudgetUsd = 1;
    await act(async () => { c.saveDraft(undefined, "/compact"); await c.answers((a) => a.openPick()); });
    await until("the sheet", () => words().includes("up to $0.50 for each"));
    await press("Compare");
    await until("why not", () => words().includes("Commands and skills can't be compared"));
    expect(await c.draftOf(undefined)).toBe("/compact");
  });
});

describe("another model for an answer", () => {
  it("sets it beside the one that is there, without running that one again", async () => {
    const { c, calls } = await setup((r) => said(r.model === "gpt-6" ? "GPT says hi." : "Sonnet says hi."));
    await act(async () => { await c.send("Hi"); await c.session.idle(); });
    await until("an answer", () => c.state.conv?.items.length === 2 && !c.state.session.running);
    const list = paletteCommands(c, c.state);
    expect(list.map((x) => x.id)).toContain("answers.compare");
    await act(async () => { await list.find((x) => x.id === "answers.another")?.run(); });
    await until("the sheet", () => words().includes("Try with another model") && box("GPT"));
    expect(box("Sonnet")).toBeUndefined();
    if (!box("GPT")?.checked) await act(async () => { box("GPT")?.click(); });
    if (box("Odd")?.checked) await act(async () => { box("Odd")?.click(); });
    await press("Compare");
    await until("both", () => words().includes("GPT says hi.") && words().includes("All answers are in"));
    expect(calls).toHaveLength(2);
    expect(calls[1]?.messages).toEqual(calls[0]?.messages);
    await press("Keep GPT's answer");
    await until("swapped", () => JSON.stringify(c.state.conv?.history).includes("GPT says hi."));
    expect(c.state.conv?.items).toHaveLength(2);
    expect(c.state.conv?.branches).toHaveLength(2);
  });
});

describe("the figures", () => {
  const side = (o: Partial<AnswerSide>): AnswerSide => ({ model: "a::m", name: "M", status: "done", startedAt: 0, ...o });
  it("never makes a price up", () => {
    expect(sideCost(side({ model: "a::odd", cost: { usd: 1, unpriced: true } }), [])).toBe("Not known");
    expect(sideCost(side({ model: "a::gpt-6", cost: { usd: 0.02, unpriced: true } }), [])).toBe("about $0.02");
    expect(sideCost(side({ model: "a::m", cost: { usd: 0.02, unpriced: false } }), [])).toBe("$0.02");
    expect(sideCost(side({ model: "a::m" }), [{ id: "m", provider: "a", local: true }])).toBe("No charge");
    expect(totalEstimate([{ model: "a" }, { model: "b" }])).toContain("no price");
  });
  it("names the fastest and the cheapest only when that is known", () => {
    const a = side({ model: "a", durationMs: 5, cost: { usd: 1, unpriced: false } }), b = side({ model: "b", durationMs: 9, cost: { usd: 0.5, unpriced: false } });
    expect([...badges([a, b])]).toEqual([["a", "Fastest"], ["b", "Lowest cost"]]);
    expect(badges([a, { ...b, status: "running" }]).size).toBe(0);
    expect([...badges([a, { ...b, cost: { usd: 0, unpriced: true } }])]).toEqual([["a", "Fastest"]]);
  });
});
