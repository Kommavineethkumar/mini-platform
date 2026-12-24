// @vitest-environment happy-dom
// What the agent was doing at a moment of its board's history, and another way from there (WayBar.tsx), with the Agent stood in for.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chatBoard } from "../src/chatBoard";
import { doingAt, FORK, MOMENTS, readDoing, WayBar, type WayHost } from "../src/WayBar";

const CHAT = "conv_44444444-aaaa-4bbb-8ccc-000000000004", NEW = "conv_55555555-aaaa-4bbb-8ccc-000000000005";
const ROWS = [{ id: "m1", task: "run_1", at: 10, text: "Drew the board", open: false }, { id: "m2", task: "run_1", at: 20, text: "Copy the orders", open: true }];
let root: HTMLElement, calls: [string, unknown][], went: string[], told: string[], fork: () => unknown;
const host = (o: Partial<WayHost> = {}): WayHost => ({ board: chatBoard(CHAT) as string, running: "run_1", go: (b) => { went.push(b); }, tell: (t) => { told.push(t); },
  call: async (a, i) => { calls.push([a, i]); return a === MOMENTS ? { moments: ROWS } : a === FORK ? fork() : { requested: true }; }, ...o });
const show = async (h: WayHost, at: number) => { await act(async () => { render(<WayBar host={h} at={at} />, root); }); };
const press = async (label: string) => { const b = [...root.querySelectorAll("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent) === label); if (!b) throw new Error(`no button ${label}`); await act(async () => { b.click(); }); };
const say = async (text: string) => { const el = root.querySelector("input"); if (!el) throw new Error("no box"); await act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); }); await act(async () => { el.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); };
beforeEach(() => { root = document.createElement("div"); document.body.append(root); calls = []; went = []; told = []; fork = () => ({ conversationId: NEW }); });
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); });

describe("another way from an earlier moment", () => {
  it("says what the agent was at when the board looked like this", async () => {
    expect(doingAt(readDoing({ moments: ROWS }), 15)?.id).toBe("m1");
    expect(readDoing({ moments: [{ id: 1 }, null] })).toEqual([]);
    await show(host(), 5);
    expect(root.textContent).toBe("");
    await show(host(), 25);
    expect(root.querySelector("p")?.textContent).toContain("Copy the orders");
  });
  it("one that it has summed up since cannot be started from, and says so", async () => {
    await show(host(), 12);
    expect(root.textContent).toContain("so it can't start again from here");
    expect(root.querySelector("button")).toBeNull();
  });
  it("starts a new chat from there with the person's words, pauses the first, and shows the new board", async () => {
    await show(host(), 25); await press("Try another way from here"); await say("Use one big export instead");
    expect(calls.slice(1)).toEqual([[FORK, { conversationId: CHAT, moment: { task: "run_1", id: "m2" } }], ["agent.run.pause.v1", { task: "run_1" }], ["agent.ask.v1", { prompt: "Use one big export instead", conversationId: NEW }]]);
    expect(went).toEqual([chatBoard(NEW)]);
    expect(told).toEqual(["This is a new chat, from that moment. The first one pauses after its step."]);
  });
  it("when it cannot start nothing is paused and the words stay", async () => {
    fork = () => { throw new Error("no"); };
    await show(host(), 25); await press("Try another way from here"); await say("Use one big export instead");
    expect(calls.map((c) => c[0])).toEqual([MOMENTS, FORK]);
    expect(went).toEqual([]);
    expect(root.querySelector("[role=alert]")?.textContent).toContain("I couldn't start from there");
    expect(root.querySelector("input")?.value).toBe("Use one big export instead");
  });
});
