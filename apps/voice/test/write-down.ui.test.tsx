// @vitest-environment happy-dom
// Words that become a note, a task or an event from Voice: typed here, or said and kept. No microphone, speech model or Agent is needed.
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { emptyVoiceSession } from "@mini/sdk/voice-session";
import type { AskResult } from "../src/core/ownCalls";
import { make, UNTAUGHT } from "../src/words/made";

const h = vi.hoisted(() => ({ sent: [] as { intent: string; data: Record<string, unknown> }[], answer: { ok: true } as Record<string, unknown>, writes: true }));
vi.mock("@mini/sdk", async (real) => ({ ...(await real<typeof import("@mini/sdk")>()), mini: { collab: { teamScope: () => ({ capabilities: { canWrite: h.writes } }) }, intents: { send: async (r: never) => { h.sent.push(r); return h.answer; } } } }));
const { KeepAs, WriteDown } = await import("../src/ui/WriteDown");

let root: HTMLElement, asked: string[], result: AskResult | undefined;
const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("missing"); return v; };
const flush = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
function Typed({ agent = true }: { agent?: boolean }) {
  const [d, set] = useState({ text: "", last: "ask" as const } as Parameters<typeof WriteDown>[0]["draft"]);
  return <WriteDown draft={d} setDraft={set} agent={agent} who="the Agent" ask={async (t) => { asked.push(t); return result; }} />;
}
const show = async (el: preact.ComponentChild) => { await act(() => render(el, root)); await flush(); };
const box = () => must(root.querySelector("textarea"));
const type = async (t: string) => { await act(() => { box().value = t; box().dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
const key = async (k: string) => { await act(() => { box().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await flush(); };
const press = async (name: string) => { await act(() => { must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").startsWith(name))).click(); }); await flush(); };
const buttons = () => [...root.querySelectorAll("button")].map((b) => b.textContent);

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 9, 30) }); root = document.createElement("div"); document.body.append(root); h.sent = []; h.answer = { ok: true }; h.writes = true; asked = []; result = { sent: true }; });
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

it("asks for a question, makes an event of a day, and says beforehand what Enter does", async () => {
  await show(<Typed />);
  expect(buttons()).toEqual([]);
  await type("What did I say about the rota?");
  expect(root.querySelector(".wd-hint")?.textContent).toContain("Enter asks the Agent");
  await key("Enter");
  expect(asked).toEqual(["What did I say about the rota?"]);
  expect(box().value).toBe(""); expect(root.querySelector(".wd-said")?.textContent).toBe("");
  await type("Dentist tomorrow at 10");
  expect(root.querySelector(".wd-hint")?.textContent).toMatch(/Enter makes an event on .*25/);
  await key("Enter");
  expect(h.sent).toEqual([{ intent: "create.event", data: { title: "Dentist tomorrow at 10", start: "2026-12-25T10:00" } }]);
});

it("goes to the next place with the Down key, and any place on its button", async () => {
  await show(<Typed />); await type("Buy milk");
  box().setSelectionRange(8, 8); await key("ArrowDown"); await key("ArrowDown"); await key("Enter");
  expect(h.sent).toEqual([{ intent: "create.task", data: { title: "Buy milk" } }]);
  await type("The door code changed"); await press("Note");
  expect(h.sent[1]).toEqual({ intent: "create.note", data: { text: "The door code changed" } });
  // The last place is where the next plain line goes.
  await type("Bring the ladder");
  expect(root.querySelector(".wd-hint")?.textContent).toContain("Enter makes a note");
});

it("keeps the words when nothing took them, and does not offer that place again by itself", async () => {
  await show(<Typed agent={false} />); await type("Dentist tomorrow at 10");
  expect(buttons()).toEqual(["Note", "Task", "Event"]);
  h.answer = { ok: false, status: "none" }; await key("Enter");
  expect(root.querySelector(".wd-said")?.textContent).toBe("No app here takes events. Your words are still here.");
  expect(box().value).toBe("Dentist tomorrow at 10");
  expect(root.querySelector(".wd-hint")?.textContent).toMatch(/Enter makes a task, due/);
  h.answer = { ok: false, status: "cancelled" }; await key("Enter");
  expect(box().value).toBe("Dentist tomorrow at 10"); expect(root.querySelector(".wd-said")?.textContent).toBe("");
});

it("says why the Agent did not get it", async () => {
  result = { sent: false, reason: "busy" };
  await show(<Typed />); await type("What time is it?"); await key("Enter");
  expect(root.textContent).toContain("Voice is in the middle of something."); expect(box().value).toBe("What time is it?");
});

it("keeps something that was said, all of it, with what it reads like first", async () => {
  await show(<KeepAs text="Call the plumber on Monday" words={async () => "Call the plumber on Monday about the sink"} />);
  expect(buttons()[0]).toMatch(/^Event.*28/);
  await press("Keep as a task");
  expect(h.sent).toEqual([{ intent: "create.task", data: { title: "Call the plumber on Monday about the sink", due: "2026-12-28" } }]);
  expect(buttons()).toEqual([]); expect(root.textContent).toContain("Made a task from it.");
  await show(<KeepAs text="Something else" />);
  expect(buttons()).toEqual(["Note", "Task", "Event"]);
});

it("can be spoken into: the words are read and fixed first, and what is long goes to a note, a copy or another app", async () => {
  const long = `${"The window on the second floor is too low. ".repeat(5)}Send a new one before Wednesday.`;
  let state = emptyVoiceSession(), on: boolean[] = [];
  const calls: string[] = [], call = async (name: string) => { calls.push(name); return name === "dictate" ? { n: 1 } : name === "dictated" ? { text: long } : undefined; };
  function Spoken() {
    const [d, set] = useState({ text: "Hi Marta.", last: "ask" as const } as Parameters<typeof WriteDown>[0]["draft"]);
    return <WriteDown draft={d} setDraft={set} agent who="the Agent" ask={async () => result} speech={{ state, call }} onSpeaking={(x) => { on = [...on, x]; }} />;
  }
  await show(<Spoken />); await press("Speak more into this box");
  state = { ...state, n: 1, phase: "listening" }; await show(<Spoken />);
  expect(on.at(-1)).toBe(true); expect(buttons()).toEqual([]);
  // Nothing goes out while words are still coming.
  await key("Enter"); expect(h.sent).toEqual([]); expect(asked).toEqual([]);
  state = { ...state, phase: "off" }; await show(<Spoken />);
  expect(calls).toEqual(["dictate", "dictated"]); expect(box().value).toBe(`Hi Marta. ${long}`); expect(on.at(-1)).toBe(false);
  expect(root.querySelector(".wd-hint")?.textContent).toContain("Enter makes a note");
  await press("Send to…"); expect(h.sent.at(-1)).toMatchObject({ intent: "share.text", choose: true, data: { text: box().value } });
  expect(box().value).not.toBe("");
});

it("writes what was said in the style of the place it goes to, until the person changes it, and goes back to the exact words", async () => {
  const said = "um, tell pria about the leak.", made = make(said, { ...UNTAUGHT, fixes: [{ from: "Pria", to: "Priya" }], styles: { agent: "said", notes: "tidy", board: "short", messages: "tidy" } }, "en");
  let state = emptyVoiceSession();
  const call = async (name: string) => (name === "dictate" ? { n: 1 } : name === "dictated" ? { text: made.plain.text, made } : undefined);
  function Spoken() {
    const [d, set] = useState({ text: "", last: "ask" as const } as Parameters<typeof WriteDown>[0]["draft"]);
    return <WriteDown draft={d} setDraft={set} agent who="the Agent" ask={async (t) => { asked.push(t); return result; }} speech={{ state, call }} onSpeaking={() => {}} />;
  }
  const speak = async () => { state = emptyVoiceSession(); await show(<Spoken />); await press("Speak"); state = { ...state, n: 1, phase: "listening" }; await show(<Spoken />); state = { ...state, phase: "off" }; await show(<Spoken />); };
  await speak();
  expect(box().value).toBe("um, tell Priya about the leak.");
  await press("Task"); expect(h.sent.at(-1)).toMatchObject({ intent: "create.task", data: { title: "Tell Priya about the leak" } });
  await speak(); await press("Undo"); expect(box().value).toBe(said);
  await press("Note"); expect(JSON.stringify(h.sent.at(-1)?.data)).toContain("um, tell pria");
  await speak(); await type("Something else"); expect(root.querySelector(".wx-line")).toBeNull();
  await press("Task"); expect(h.sent.at(-1)).toMatchObject({ data: { title: "Something else" } });
});

it("offers no task to somebody who may only look at the team's place: a note and an event are their own", async () => {
  h.writes = false;
  await show(<Typed />);
  expect(box().placeholder).not.toContain("task");
  await type("Paint the fence");
  expect(buttons()).toEqual(["Ask", "Note", "Event"]);
  await show(<KeepAs text="Paint the fence" />);
  expect(buttons()).toEqual(["Note", "Event"]);
});
