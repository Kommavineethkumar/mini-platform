// @vitest-environment happy-dom
// What the person gives a card, and the paper beside it (useRun.tsx), with the Agent stood in for.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatBoard } from "../src/chatBoard";
import type { LiveFilm } from "../src/film";
import type { RunNow } from "../src/run";
import { CANCEL, commandIn, GET, PAUSE, STEER, useRun, type RunHost, type RunView } from "../src/useRun";

const film = (now: RunNow | undefined, more: Partial<LiveFilm> = {}): LiveFilm => ({
  task: "run_1", title: "Move orders", active: true, scenes: [], said: [], frame: "f" as never, shapes: { reader: "s:1", orders: "s:2" },
  ...(now ? { now: { at: 10, now } } : {}), ...more,
});
let stage: HTMLElement, root: HTMLElement, view: RunView, calls: [string, Record<string, unknown>][], answer: (action: string) => unknown, ids: number, reviewed: string[];
const answers = vi.fn(async (_id: string, _r: unknown): Promise<{ ok: true } | { ok: false; error: string }> => ({ ok: true }));
const host = (o: Partial<RunHost> = {}): RunHost => ({
  film: film({ state: "working" }), board: chatBoard("conv_44444444-aaaa-4bbb-8ccc-000000000004"), blocked: false, stage: { current: stage }, vp: { x: 0, y: 0, zoom: 1 }, picked: null,
  bounds: (id) => (id === "s:1" ? { x: 100, y: 100, w: 200, h: 100 } : { x: 400, y: 100, w: 200, h: 100 }) as never, title: (id) => (id === "s:1" ? "Reader" : "Orders"),
  call: async (a, i) => { calls.push([a, i as Record<string, unknown>]); return answer(a); },
  shell: { answer: answers, review: (id) => { reviewed.push(id); } }, newId: () => `b.${++ids}`, now: () => 100, ...o,
});
function Probe(p: { host: RunHost }) { view = useRun(p.host); return <>{view.layer}<div id="tools">{view.tools}</div></>; }
const show = async (h: RunHost) => { await act(async () => { render(<Probe host={h} />, root); }); };
const $ = (q: string) => root.querySelector<HTMLElement>(q);
const press = async (el: HTMLElement | null) => { await act(async () => { el?.click(); }); };
const drop = async (at: { x: number; y: number }, data: Record<string, string>, files: File[] = []) => {
  const e = new Event("drop", { bubbles: true, cancelable: true });
  Object.assign(e, { clientX: at.x, clientY: at.y, dataTransfer: { types: [...Object.keys(data), ...(files.length ? ["Files"] : [])], files, getData: (t: string) => data[t] ?? "" } });
  await act(async () => { stage.dispatchEvent(e); await new Promise((r) => setTimeout(r, 5)); });
  return e;
};
const steers = () => calls.filter(([a]) => a === STEER).map(([, i]) => i);

beforeEach(() => {
  calls = []; ids = 0; reviewed = []; answers.mockClear();
  answer = (a) => (a === STEER ? { steered: true } : {});
  stage = document.createElement("div"); root = document.createElement("div");
  stage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
  document.body.append(stage, root);
});
afterEach(async () => { await act(async () => { render(null, root); }); stage.remove(); root.remove(); });

describe("paper beside a card", () => {
  it("waits, and is marked once the run has taken it", async () => {
    await show(host());
    await act(async () => { view.noted("b.7", "reader", "Use 4 instead"); });
    expect($(".run-note")?.textContent).toBe("Use 4 insteadTakes it at the next step");
    await show(host({ film: film({ state: "working", taken: ["b.7"] }) }));
    expect($(".run-note")?.textContent).toBe("Use 4 insteadTaken");
    expect($(".run-note")?.style.left).toBe("174px");
  });
  it("another task's paper goes with it", async () => {
    await show(host());
    await act(async () => { view.noted("b.7", "reader", "Use 4"); });
    await show(host({ film: film({ state: "working" }, { task: "run_2" }) }));
    expect($(".run-note")).toBeNull();
  });
});

describe("given to a card", () => {
  it("a text file dropped on a card goes to the run as a file, about that card", async () => {
    await show(host());
    await drop({ x: 150, y: 150 }, {}, [new File(["id,price\n1,20"], "prices.csv")]);
    expect(steers()).toEqual([{ task: "run_1", id: "b.1", text: 'To the board, about "Reader" (reader): Use the file "prices.csv", given on the board.', file: { name: "prices.csv", text: "id,price\n1,20" } }]);
    expect($(".run-note[data-file]")?.textContent).toContain("Reads it at the next step");
  });
  it("a link, and one that is not for the web", async () => {
    await show(host());
    await drop({ x: 450, y: 150 }, { "text/uri-list": "https://example.com/docs", "text/plain": "https://example.com/docs" });
    expect(steers()[0]).toMatchObject({ text: 'To the board, about "Orders" (orders): Use this link: https://example.com/docs' });
    expect(steers()[0].file).toBeUndefined();
    await drop({ x: 450, y: 150 }, { "text/uri-list": "file:///etc/passwd", "text/plain": "file:///etc/passwd" });
    expect(steers()[1]).toMatchObject({ file: { text: "file:///etc/passwd" } }); // only words, and never opened
  });
  it("beside every card, it goes to the whole task, and says so", async () => {
    await show(host());
    await drop({ x: 5, y: 5 }, {}, [new File(["a"], "a.txt")]);
    expect(steers()[0].text).toBe('To the board: Use the file "a.txt", given on the board.');
    expect($(".run-note")).toBeNull();
    expect(view.line?.text).toBe("I'll read a.txt at my next step.");
  });
  it("a picture is refused in words, and nothing is sent", async () => {
    await show(host());
    await drop({ x: 150, y: 150 }, {}, [new File([new Uint8Array([0x89, 0xff, 0xfe])], "a.png")]);
    expect(steers()).toEqual([]);
    expect(view.line?.text).toContain("isn't a text file");
  });
  it("after the run has ended, nothing is taken from a drop", async () => {
    await show(host({ film: film({ state: "done" }) }));
    expect((await drop({ x: 150, y: 150 }, { "text/plain": "x" })).defaultPrevented).toBe(false);
    expect(steers()).toEqual([]);
  });
  it("says so when the run had ended before the file reached it", async () => {
    answer = () => ({ steered: false });
    await show(host());
    await drop({ x: 150, y: 150 }, { "text/plain": "Mind the empty dates" });
    expect(view.line?.text).toContain("already finished");
    expect($(".run-note")).toBeNull();
  });
});

describe("who may run it", () => {
  it("nobody on a shared board, or while the board is not in view", async () => {
    for (const o of [{ board: null }, { blocked: true }]) {
      await show(host({ ...o, film: film({ state: "asking", ask: { request: "r", prompt: "Which?", choices: [{ id: "a", label: "A" }] } }) }));
      expect($(".run-ask")).toBeNull();
      expect($("#tools")?.childElementCount).toBe(0);
      expect(view.mood).toBe("work");
    }
    expect(calls).toEqual([]);
  });
  it("an approval is only opened, and never decided here", async () => {
    await show(host({ film: film({ state: "approval", review: { request: "req_9", title: "Switch the reports" } }) }));
    expect($(".run-ask")?.textContent).toContain("I need your OK: Switch the reports");
    await press($(".run-key"));
    expect(reviewed).toEqual(["req_9"]);
    expect(answers).not.toHaveBeenCalled();
  });
  it("an answer that Mini refuses stays open, with a way to Mini's own", async () => {
    answers.mockResolvedValueOnce({ ok: false, error: "This question has already been answered or has expired." });
    await show(host({ film: film({ state: "asking", ask: { request: "r1", prompt: "Which?", choices: [{ id: "a", label: "A" }] } }) }));
    await press($(".run-key"));
    expect($(".run-trouble")?.textContent).toContain("has expired");
    await press($(".run-trouble button"));
    expect(reviewed).toEqual(["r1"]);
  });
  it("one press is one answer", async () => {
    let done: (v: { ok: true }) => void = () => {};
    answers.mockImplementationOnce(() => new Promise((r) => { done = r; }));
    await show(host({ film: film({ state: "asking", ask: { request: "r1", prompt: "Which?", choices: [{ id: "a", label: "A" }, { id: "b", label: "B" }] } }) }));
    const [a, b] = [...root.querySelectorAll<HTMLElement>(".run-key")];
    await press(a); await press(b);
    expect(answers).toHaveBeenCalledTimes(1);
    await act(async () => { done({ ok: true }); });
    expect($(".run-ask")).toBeNull();
  });
});

describe("the run and the film", () => {
  it("a command names the run, and anything else is left to the film", () => {
    expect(["Pause the agent", "stop working.", "please stop the task", "Let it go on"].map(commandIn)).toEqual(["pause", "stop", "stop", "go"]);
    expect(["pause", "stop", "stop at 5 pm and tell me why", "play"].map(commandIn)).toEqual([null, null, null, null]);
  });
  it("words typed while it asks are the answer, when it takes words", async () => {
    await show(host({ film: film({ state: "asking", ask: { request: "r1", prompt: "Which?", choices: [], words: true } }) }));
    await act(async () => { expect(view.hear("Every ten minutes")).toBe(true); });
    expect(answers).toHaveBeenCalledWith("r1", { text: "Every ten minutes" });
  });
  it("asks the Agent once when the board is opened late, and goes by the newer word", async () => {
    answer = (a) => (a === GET ? { now: { state: "paused" } } : {});
    await show(host());
    expect(view.paused).toBe(true);
    expect(calls.filter(([a]) => a === GET)).toHaveLength(1);
    await show(host({ film: film({ state: "working" }, { now: { at: 200, now: { state: "working" } } }) }));
    expect(view.paused).toBe(false);
  });
  it("a pause that cannot be sent is taken back", async () => {
    answer = (a) => { if (a === PAUSE) throw new Error("gone"); return {}; };
    await show(host());
    await press($('[aria-label="Pause the agent"]'));
    expect(view.line?.text).toContain("couldn't reach the agent");
    expect($('[aria-label="Pause the agent"]')).not.toBeNull();
    expect(calls.some(([a]) => a === CANCEL)).toBe(false);
  });
});
