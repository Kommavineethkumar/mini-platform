// @vitest-environment happy-dom
// Where the agent stops and asks, on its board (useStops.tsx, through useRun.tsx), with the Agent stood in for.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatBoard } from "../src/chatBoard";
import type { ConnectorPath } from "../src/connector";
import type { LiveFilm } from "../src/film";
import { validNow, type RunNow } from "../src/run";
import { cableAt, dollars, nextAmount, readAmount, spotOn } from "../src/stops";
import { GET, useRun, type RunHost, type RunView } from "../src/useRun";
import { AMOUNT_REST_MS } from "../src/useStops";
import { TUNE } from "../src/useTune";

const NOW: RunNow = { state: "working", gates: [], spend: { usd: 0.12, about: true } };
const flat = (y: number) => ({ points: [{ x: 300, y }, { x: 400, y }] }) as ConnectorPath;
const film = (now: RunNow, more: Partial<LiveFilm> = {}): LiveFilm => ({
  task: "run_1", title: "Move orders", active: true, scenes: [], said: [], frame: "f" as never, shapes: { orders: "s:1", reader: "s:2", house: "s:3" } as never,
  cables: [{ from: "orders", to: "reader", shape: "c:1" as never }, { from: "reader", to: "house", shape: "c:2" as never }], now: { at: 1, now }, ...more,
});
let stage: HTMLElement, root: HTMLElement, view: RunView, asked: Record<string, unknown>[], answer: unknown, get: unknown, ids: number, back: number;
const host = (now: RunNow = NOW, o: Partial<RunHost> = {}): RunHost => ({
  film: film(now), board: chatBoard("conv_44444444-aaaa-4bbb-8ccc-000000000004"), blocked: false, stage: { current: stage }, vp: { x: 0, y: 0, zoom: 1 }, picked: null,
  bounds: () => ({ x: 100, y: 100, w: 200, h: 100 }) as never, title: (id) => ({ "s:1": "Orders", "s:2": "Reader", "s:3": "ClickHouse" })[id as string], path: (id) => flat(id === ("c:1" as never) ? 100 : 300),
  call: async (a, i) => { if (a === TUNE) { asked.push(i as Record<string, unknown>); return answer; } return a === GET ? get : {}; },
  shell: { answer: async () => ({ ok: true }), review: () => {} }, openChat: () => {}, leave: () => {}, newId: () => `b.${++ids}`, now: () => 100, lookBack: () => { back++; }, ...o,
});
function Probe(p: { host: RunHost }) { view = useRun(p.host); return <>{view.layer}<div id="tools">{view.tools}</div><div id="tray">{view.tray}</div></>; }
const show = async (h: RunHost) => { await act(async () => { render(<Probe host={h} />, root); }); };
const $ = <T extends HTMLElement = HTMLElement>(q: string) => root.querySelector<T>(q);
const button = (label: string) => [...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label) ?? null;
const press = async (label: string) => { const b = button(label); if (!b) throw new Error(`no button ${label}`); await act(async () => { b.click(); }); };
const point = async (x: number, y: number) => { await act(async () => { stage.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: x, clientY: y, pointerType: "mouse" })); }); };
const type = async (text: string) => { const el = $<HTMLInputElement>(".stop-amount input"); if (!el) throw new Error("no box"); await act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const enter = async () => { await act(async () => { $(".stop-amount")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); };
const TRAY = "Where it stops and asks you";
const gate = (state: "shut" | "asking" | "open") => [{ from: "reader", to: "house", title: "ClickHouse", state }];

beforeEach(() => {
  asked = []; answer = { taken: true }; get = {}; ids = 0; back = 0;
  stage = document.createElement("div"); root = document.createElement("div");
  stage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
  document.body.append(stage, root);
});
afterEach(async () => { vi.useRealTimers(); await act(async () => { render(null, root); }); stage.remove(); root.remove(); });

describe("places and amounts", () => {
  it("a stop point stands clear of the cable's words and of the one before it", () => {
    const points = [{ x: 0, y: 0 }, { x: 200, y: 0 }];
    expect(spotOn({ points })).toEqual({ x: 100, y: 0 });
    const beside = spotOn({ points, label: { x: 70, y: -10, w: 60, h: 20, lines: ["as they happen"] } });
    expect(beside.x < 44 || beside.x > 156).toBe(true);
    expect(Math.abs(spotOn({ points }, [{ x: 100, y: 0 }]).x - 100)).toBeGreaterThanOrEqual(39);
  });
  it("the nearest cable within reach is the one that is meant", () => {
    const cables = [{ n: 1, path: flat(100) }, { n: 2, path: flat(120) }];
    expect(cableAt(cables, { x: 350, y: 112 }, 16)?.n).toBe(2);
    expect(cableAt(cables, { x: 350, y: 200 }, 16)).toBeUndefined();
  });
  it("reads an amount the way people type it, and refuses what cannot be set", () => {
    expect(["2", "$2.50", " 2,5 ", "1,000", "0.05"].map(readAmount)).toEqual([2, 2.5, 2.5, 1000, 0.05]);
    expect(["", "0", "0.01", "-3", "2.555", "five", "5000", "1e3"].map(readAmount)).toEqual(Array(8).fill(null));
    expect([dollars(0), dollars(0.004), dollars(1.5), dollars(1000)]).toEqual(["$0.00", "under $0.01", "$1.50", "$1,000.00"]);
    expect([nextAmount(undefined, 1, 0.12), nextAmount(undefined, 1, 3), nextAmount(1, 1, 0), nextAmount(1, -1, 0), nextAmount(0.7, 1, 0)]).toEqual([0.5, 5, 2, 0.5, 1]);
  });
  it("the Agent's word is taken when it fits, and refused when it does not", () => {
    expect(validNow({ ...NOW, gates: gate("asking"), spend: { usd: 0, at: 2 } })).toBe(true);
    for (const bad of [{ gates: [{ from: "a" }] }, { gates: [{ ...gate("shut")[0], state: "ajar" }] }, { gates: Array(13).fill(gate("shut")[0]) }, { spend: { usd: -1 } }, { spend: { usd: 1, at: "2" } }]) expect(validNow({ ...NOW, ...bad })).toBe(false);
  });
});

describe("stop points", () => {
  it("nothing shows until the pointer is at a cable; a press puts one there, and another takes it off", async () => {
    await show(host());
    expect($(".stop-point")).toBeNull();
    await point(350, 310);
    await press("Stop before ClickHouse");
    expect(asked).toEqual([{ task: "run_1", id: "b.1", gate: { from: "reader", to: "house", title: "ClickHouse", on: true } }]);
    expect(view.line?.text).toBe("I'll stop before ClickHouse and ask you.");
    // It stays with the pointer gone, before the run has taken it and after.
    await point(10, 10);
    expect($(".stop-point")?.dataset.state).toBe("shut");
    await show(host({ ...NOW, gates: gate("shut"), heard: ["b.1"] }));
    await press("Take off the stop point before ClickHouse");
    expect(asked[1]).toMatchObject({ gate: { on: false } });
    expect($(".stop-point")).toBeNull();
  });
  it("shows none on a run that cannot be held", async () => {
    await show(host({ state: "working" }));
    await point(350, 310);
    expect($(".stop-point")).toBeNull();
    expect(button(TRAY)).toBeNull();
  });
  it("the tray lists every cable for the keyboard, and says how each one stands", async () => {
    await show(host({ ...NOW, gates: gate("open") }));
    await press(TRAY);
    expect([...root.querySelectorAll(".stop-row")].map((r) => [r.getAttribute("aria-label"), r.getAttribute("aria-pressed"), r.querySelector("small")?.textContent])).toEqual([
      ["Stop between Orders and Reader", "false", "Runs through"], ["Stop between Reader and ClickHouse", "true", "Let past"]]);
    await press("Stop between Orders and Reader");
    expect(asked[0]).toMatchObject({ gate: { from: "orders", to: "reader", on: true } });
    expect(root.querySelectorAll(".stop-row small")[0].textContent).toBe("Stops here");
  });
  it("one that waits opens its question and is not taken off", async () => {
    const ask = { request: "q1", prompt: "May I go on to ClickHouse?", choices: [{ id: "go", label: "Go on" }], words: true };
    await show(host({ ...NOW, state: "asking", ask, gates: gate("asking") }));
    await press("Answer later");
    expect($(".run-ask")).toBeNull();
    await press("It waits for you before ClickHouse. See its question");
    expect($(".run-ask")).not.toBeNull();
    expect(asked).toEqual([]);
  });
  it("after the run has ended one can be set for the next, and the board asks for its word again", async () => {
    answer = { taken: true, next: true };
    const ended = host({ ...NOW, state: "done" });
    await show({ ...ended, film: film({ ...NOW, state: "done" }, { active: false }) });
    await press(TRAY);
    get = { now: { ...NOW, state: "done", gates: gate("shut") } };
    await press("Stop between Reader and ClickHouse");
    expect(view.line?.text).toBe("In the next task I'll stop before ClickHouse and ask you.");
    expect($(".stop-point[data-state=shut]")).not.toBeNull();
    expect(button("Pause the agent")).toBeNull();
    await press("Look back");
    expect(back).toBe(1);
  });
  it("one whose card is not on this board can still be seen in the tray, and taken off", async () => {
    await show(host({ ...NOW, gates: [{ from: "old", to: "gone", title: "Kafka", state: "shut" }] }));
    expect($(".stop-point")).toBeNull();
    await press(TRAY);
    expect(root.querySelectorAll(".stop-row")).toHaveLength(3);
    expect($(".stop-row")?.textContent).toBe("KafkaNot on this board. Take it off");
    await press("Stop before Kafka, which is not on this board");
    expect(asked).toEqual([{ task: "run_1", id: "b.1", gate: { from: "old", to: "gone", title: "Kafka", on: false } }]);
    expect(view.line?.text).toBe("I won't stop before Kafka.");
    expect(root.querySelectorAll(".stop-row")).toHaveLength(2);
  });
  it("one that did not get through is not shown as set", async () => {
    answer = { taken: false };
    await show(host());
    await point(350, 310); await press("Stop before ClickHouse"); await point(10, 10);
    expect($(".stop-point")).toBeNull();
    expect(view.line?.text).toContain("I'm not working on this any more.");
  });
});

describe("spending", () => {
  it("says what the task has cost, and takes an amount", async () => {
    await show(host()); await press(TRAY);
    expect($(".stop-spend")?.textContent).toContain("About $0.12 so far");
    await type("2,5"); await enter();
    expect(asked).toEqual([{ task: "run_1", id: "b.1", spendAt: 2.5 }]);
    expect($<HTMLInputElement>(".stop-amount input")?.value).toBe("$2.50");
    await show(host({ ...NOW, spend: { usd: 0.2, at: 2.5 }, heard: ["b.1"] }));
    await press("No limit");
    expect(asked[1]).toMatchObject({ spendAt: null });
  });
  it("the buttons go by round amounts, and only where they rest is asked for", async () => {
    vi.useFakeTimers();
    await show(host()); await press(TRAY);
    await press("A higher amount"); await press("A higher amount"); await press("A higher amount"); await press("A lower amount");
    expect($<HTMLInputElement>(".stop-amount input")?.value).toBe("$1.00");
    expect(asked).toEqual([]);
    await act(async () => { vi.advanceTimersByTime(AMOUNT_REST_MS + 1); });
    expect(asked).toEqual([{ task: "run_1", id: "b.1", spendAt: 1 }]);
  });
  it("what is no amount is said, and nothing is asked for", async () => {
    await show(host()); await press(TRAY);
    await type("lots"); await enter();
    expect(asked).toEqual([]);
    expect(view.line?.text).toBe("I can stop at any amount from $0.05 to $1,000.00.");
    expect($<HTMLInputElement>(".stop-amount input")?.value).toBe("");
  });
  it("without a known price there is no amount, and stop points still work", async () => {
    await show(host({ state: "working", gates: [] })); await press(TRAY);
    expect($(".stop-spend")).toBeNull();
    expect(root.querySelectorAll(".stop-row")).toHaveLength(2);
  });
});
