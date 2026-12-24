// @vitest-environment happy-dom
// The agent's memory and its helpers on the board (useTune.tsx, through useRun.tsx), with the Agent stood in for.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatBoard } from "../src/chatBoard";
import type { LiveFilm } from "../src/film";
import { keptEdit, keptRows, validNow, type RunNow } from "../src/run";
import { useRun, type RunHost, type RunView } from "../src/useRun";
import { KEYS_REST_MS, TUNE } from "../src/useTune";

const NOW: RunNow = { state: "working", memory: { full: 48.4, mark: 75, usual: true }, atOnce: 2 };
const film = (now: RunNow, more: Partial<LiveFilm> = {}): LiveFilm => ({ task: "run_1", title: "Move orders", active: true, scenes: [], said: [], frame: "f" as never, shapes: { reader: "s:1", orders: "s:2" }, now: { at: 10, now }, ...more });
let stage: HTMLElement, root: HTMLElement, view: RunView, asked: Record<string, unknown>[], answer: unknown, ids: number, away: number;
const host = (now: RunNow = NOW, o: Partial<RunHost> = {}): RunHost => ({
  film: film(now), board: chatBoard("conv_44444444-aaaa-4bbb-8ccc-000000000004"), blocked: false, stage: { current: stage }, vp: { x: 0, y: 0, zoom: 1 }, picked: null,
  bounds: (id) => (id === "s:1" ? { x: 100, y: 100, w: 200, h: 100 } : { x: 400, y: 100, w: 200, h: 100 }) as never, title: (id) => (id === "s:1" ? "Reader" : "Orders"),
  call: async (a, i) => { if (a === TUNE) { asked.push(i as Record<string, unknown>); return answer; } return {}; },
  shell: { answer: async () => ({ ok: true }), review: () => {} }, openChat: () => {}, leave: () => { away++; }, newId: () => `b.${++ids}`, path: () => undefined, now: () => 100, ...o,
});
function Probe(p: { host: RunHost }) { view = useRun(p.host); return <>{view.layer}<div id="tools">{view.tools}</div><div id="tray">{view.tray}</div></>; }
const show = async (h: RunHost) => { await act(async () => { render(<Probe host={h} />, root); }); };
const $ = <T extends HTMLElement = HTMLElement>(q: string) => root.querySelector<T>(q);
const button = (label: string | RegExp) => [...root.querySelectorAll("button")].find((b) => { const l = b.getAttribute("aria-label") ?? b.textContent ?? ""; return typeof label === "string" ? l === label : label.test(l); }) ?? null;
const press = async (label: string | RegExp) => { const b = button(label); if (!b) throw new Error(`no button ${label}`); await act(async () => { b.click(); }); };
const fire = async (el: EventTarget, type: string, at: { x: number; y: number }) => { await act(async () => { el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, button: 0, pointerId: 1 })); }); };
const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
const type = async (el: HTMLInputElement | null, text: string) => { if (!el) throw new Error("no box"); await act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); }); };

beforeEach(() => {
  asked = []; answer = { taken: true }; ids = 0; away = 0;
  stage = document.createElement("div"); root = document.createElement("div");
  stage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
  document.body.append(stage, root);
});
afterEach(async () => { vi.useRealTimers(); await act(async () => { render(null, root); }); stage.remove(); root.remove(); });

describe("what the Agent says of it", () => {
  it("is taken when it fits, and refused when it does not", () => {
    expect(validNow({ ...NOW, kept: { of: "c1", lines: ["a", ""] }, helpers: [{ id: "h", title: "Reader", state: "done" }], heard: ["a"], late: [] })).toBe(true);
    for (const bad of [{ memory: { full: 140, mark: 75 } }, { memory: { full: 40 } }, { kept: { of: "c1", lines: [1] } }, { atOnce: 9 }, { helpers: [{ id: "h", title: "R", state: "flying" }] }, { heard: "x" }]) expect(validNow({ ...NOW, ...bad })).toBe(false);
  });
  it("shows no controls for what this run does not have", async () => {
    await show(host({ state: "working" }));
    expect(button(/^Memory/)).toBeNull();
    expect(button("Helpers")).toBeNull();
    expect(view.memory).toBeNull();
    await show(host({ ...NOW, state: "done" }));
    expect(button(/^Memory/)).toBeNull();
  });
});

describe("its memory", () => {
  const open = async (now: RunNow = NOW) => { await show(host(now)); await press(/^Memory/); };
  const knob = () => $("[role=slider]") as HTMLElement;
  it("says how full it is, and the pill's ring has the mark", async () => {
    await open();
    expect(view.memory).toEqual({ full: 48.4, mark: 75 });
    expect($(".tune-tray")?.textContent).toContain("48% in use");
    expect($(".tune-tray")?.textContent).toContain("Compacts at 75%.");
    expect(button(/^Use Mini's own/)).toBeNull();
  });
  it("the mark is dragged, asked for once when it is let go, and stays there until the run has it", async () => {
    await open();
    ($(".tune-line") as HTMLElement).getBoundingClientRect = () => ({ left: 0, width: 400, top: 0, height: 10 }) as DOMRect;
    await fire($(".tune-bar") as HTMLElement, "pointerdown", { x: 300, y: 5 });
    await fire(window, "pointermove", { x: 260, y: 5 });
    await fire(window, "pointermove", { x: 240, y: 5 });
    expect(knob().getAttribute("aria-valuenow")).toBe("60");
    expect(asked).toEqual([]);
    await fire(window, "pointerup", { x: 240, y: 5 });
    expect(asked).toEqual([{ task: "run_1", id: "b.1", compactAt: 60 }]);
    expect(view.memory?.mark).toBe(60);
    await show(host({ ...NOW, memory: { full: 50, mark: 60 }, heard: ["b.1"] }));
    expect(knob().getAttribute("aria-valuenow")).toBe("60");
    await press(/^Use Mini's own/);
    expect(asked[1]).toMatchObject({ compactAt: null });
  });
  it("stays inside what the Agent takes, and says when it is soon", async () => {
    await open();
    ($(".tune-line") as HTMLElement).getBoundingClientRect = () => ({ left: 0, width: 400, top: 0, height: 10 }) as DOMRect;
    await fire($(".tune-bar") as HTMLElement, "pointerdown", { x: 5, y: 5 });
    expect(knob().getAttribute("aria-valuenow")).toBe("30");
    expect($(".tune-fine")?.textContent).toContain("It holds more than that now");
    await fire(window, "pointercancel", { x: 5, y: 5 });
    expect(asked).toEqual([]);
    expect(knob().getAttribute("aria-valuenow")).toBe("75");
  });
  it("moves with the arrow keys, and is asked for once they rest", async () => {
    await open();
    vi.useFakeTimers();
    await key(knob(), "ArrowLeft"); await key(knob(), "ArrowLeft"); await key(knob(), "ArrowLeft");
    expect(asked).toEqual([]);
    await act(async () => { vi.advanceTimersByTime(KEYS_REST_MS); });
    expect(asked).toEqual([{ task: "run_1", id: "b.1", compactAt: 60 }]);
  });
  it("goes back when the Agent does not take it", async () => {
    answer = { taken: false, reason: "already_finished" };
    await open();
    vi.useFakeTimers();
    await key(knob(), "ArrowLeft");
    await act(async () => { vi.advanceTimersByTime(KEYS_REST_MS); await Promise.resolve(); });
    expect(knob().getAttribute("aria-valuenow")).toBe("75");
    expect(view.line?.text).toMatch(/not working on this any more/);
  });
  it("compacts now, and says what came of it", async () => {
    await open();
    await press("Compact now");
    expect(asked).toEqual([{ task: "run_1", id: "b.1", compact: true }]);
    expect(button("Compacts at the next step")?.disabled).toBe(true);
    await show(host({ ...NOW, heard: ["b.1"], kept: { of: "c1", lines: ["Eight connections"] } }));
    expect(view.line?.text).toMatch(/^I've compacted/);
    expect(button("Compact now")?.disabled).toBe(false);
    await press("Compact now");
    await show(host({ ...NOW, heard: ["b.1", "b.2"], late: ["b.2"] }));
    expect(view.line?.text).toMatch(/isn't enough/);
  });
  it("closes with the pill, and with Escape, which hands the keyboard back to its button", async () => {
    await open();
    await key(knob(), "Escape");
    expect($(".tune-tray")).toBeNull();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Memory, 48% in use");
    await press(/^Memory/);
    await act(async () => { view.folded(); });
    expect($(".tune-tray")).toBeNull();
  });
});

describe("what it keeps", () => {
  const KEPT: RunNow = { ...NOW, kept: { of: "c1", lines: ["Eight connections at most", "Copy at night", "A long line, cut…"] } };
  const lines = () => [...root.querySelectorAll<HTMLInputElement>(".tune-kept li input")];
  it("only what was touched is sent", () => {
    const { lines: was } = KEPT.kept!, rows = keptRows(was);
    expect(keptEdit(was, rows)).toBeNull();
    expect(keptEdit(was, [{ ...rows[0], text: "Four" }, rows[2], { key: "n", was: "", text: " Never touch the shop " }])).toEqual({ drop: [1], change: [{ line: 0, text: "Four" }], add: ["Never touch the shop"] });
    expect(keptEdit(was, [{ ...rows[0], text: "  " }, rows[1], rows[2], { key: "n", was: "", text: "" }])).toEqual({ drop: [0] });
  });
  it("a line is changed, taken out and added, and stays as the person has it until the run has heard", async () => {
    await show(host(KEPT)); await press(/^Memory/);
    expect(button("Keep these")).toBeNull();
    await type(lines()[0], "Four connections at most");
    await press("Take out line 2");
    await press("Add a line");
    await type(lines().at(-1)!, "Never touch the shop's table");
    // The run goes on meanwhile: what is typed stays.
    await show(host({ ...KEPT, memory: { full: 52, mark: 75, usual: true } }));
    expect(lines().map((l) => l.value)).toEqual(["Four connections at most", "A long line, cut…", "Never touch the shop's table"]);
    await press("Keep these");
    expect(asked).toEqual([{ task: "run_1", id: "b.1", keep: { of: "c1", drop: [1], change: [{ line: 0, text: "Four connections at most" }], add: ["Never touch the shop's table"] } }]);
    await show(host({ ...KEPT, kept: { of: "c1", lines: ["Four connections at most (written by the person)", "A long line, cut…"] }, heard: ["b.1"] }));
    expect(lines()[0].value).toBe("Four connections at most (written by the person)");
    expect(view.line?.text).toBe("I'll keep it that way.");
  });
  it("says so when it had compacted again before", async () => {
    await show(host(KEPT)); await press(/^Memory/);
    await type(lines()[0], "Four"); await press("Keep these");
    await show(host({ ...KEPT, kept: { of: "c2", lines: ["New"] }, heard: ["b.1"], late: ["b.1"] }));
    expect(lines().map((l) => l.value)).toEqual(["New"]);
    expect(view.line?.text).toMatch(/compacted again/);
  });
});

describe("what goes on meanwhile", () => {
  it("lines that are being written come along when it compacts again, and the person hears of it", async () => {
    const kept = (of: string, lines: string[]): RunNow => ({ ...NOW, kept: { of, lines } });
    await show(host(kept("c1", ["Eight", "Copy at night"]))); await press(/^Memory/);
    await type($<HTMLInputElement>(".tune-kept li input"), "Four connections");
    await show(host(kept("c2", ["Something new"])));
    expect([...root.querySelectorAll<HTMLInputElement>(".tune-kept li input")].map((l) => l.value)).toEqual(["Something new", "Four connections"]);
    expect(view.line?.text).toMatch(/^I compacted again/);
    await press("Keep these");
    expect(asked.at(-1)).toMatchObject({ keep: { of: "c2", add: ["Four connections"] } });
  });
  it("a line taken out hands the keyboard to the next one", async () => {
    await show(host({ ...NOW, kept: { of: "c1", lines: ["One", "Two", "Three"] } })); await press(/^Memory/);
    await press("Take out line 2");
    expect((document.activeElement as HTMLInputElement).value).toBe("Three");
    await press("Take out line 2");
    expect((document.activeElement as HTMLInputElement).value).toBe("One");
    await press("Take out line 1");
    expect(document.activeElement?.textContent).toBe("Add a line");
  });
  it("a mark still on its way from the keys is dropped when the run ends", async () => {
    await show(host()); await press(/^Memory/);
    vi.useFakeTimers();
    await key($("[role=slider]") as HTMLElement, "ArrowLeft");
    await show(host({ state: "done" }));
    await act(async () => { vi.advanceTimersByTime(KEYS_REST_MS * 2); });
    expect(asked).toEqual([]);
  });
  it("a compaction that failed is not told as one that had too little to do", async () => {
    await show(host()); await press(/^Memory/); await press("Compact now");
    await show(host({ ...NOW, heard: ["b.1"], failed: ["b.1"] }));
    expect(view.line?.text).toMatch(/couldn't compact/);
  });
});

describe("helpers", () => {
  const open = async (o: Partial<RunHost> = {}, now: RunNow = NOW) => { await show(host(now, o)); await press("Helpers"); };
  it("one is dragged onto a card, and stands there until the run has it and after", async () => {
    await open();
    await type($<HTMLInputElement>(".tune-errand"), "Is eight too many?");
    const robot = button("Sky helper") as HTMLElement;
    await fire(robot, "pointerdown", { x: 20, y: 500 });
    await fire(window, "pointermove", { x: 150, y: 150 });
    expect($(".tune-held")).not.toBeNull();
    expect($(".run-drop")?.style.left).toBe("100px");
    await fire(window, "pointerup", { x: 150, y: 150 });
    expect(asked).toEqual([{ task: "run_1", id: "b.1", helper: { card: "reader", title: "Reader", text: "Is eight too many?" } }]);
    expect($(".tune-held")).toBeNull();
    expect($(".run-drop")).toBeNull();
    expect($(".tune-helper")?.dataset.state).toBe("waiting");
    expect(button("Sky helper, at work")?.disabled).toBe(true);
    await show(host({ ...NOW, heard: ["b.1"], helpers: [{ id: "b.1", card: "reader", title: "Reader", state: "done", line: "Use four." }] }));
    expect(root.querySelectorAll(".tune-helper")).toHaveLength(1);
    expect($(".tune-says p")?.textContent).toBe("Use four.");
    expect($(".tune-news")?.textContent).toBe("Helper on Reader: Use four.");
    expect(button("Sky helper")).not.toBeNull();
  });
  it("on a board that is seen whole a robot can still be pressed, and stands at its card's corner", async () => {
    await show(host({ ...NOW, helpers: [{ id: "h", card: "reader", title: "Reader", state: "working" }] }, { vp: { x: 0, y: 0, zoom: 0.3 } }));
    const h = $(".tune-helper") as HTMLElement;
    expect([h.style.left, h.style.top, h.style.scale]).toEqual(["90px", "30px", "0.65"]);
    expect(Number($(".tune-says")!.style.scale) * 0.65).toBeCloseTo(1);
  });
  it("let go beside every card, none is put", async () => {
    await open();
    await fire(button("Violet helper") as HTMLElement, "pointerdown", { x: 20, y: 500 });
    await fire(window, "pointermove", { x: 700, y: 500 });
    await fire(window, "pointerup", { x: 700, y: 500 });
    expect(asked).toEqual([]);
    expect(view.line?.text).toBe("Let it go on a card.");
  });
  it("let go over the pill, it goes back, though a card lies under it", async () => {
    await open();
    const robot = button("Violet helper") as HTMLElement, pill = document.createElement("div");
    pill.className = "board-dock"; pill.getBoundingClientRect = () => ({ left: 90, right: 320, top: 90, bottom: 220 }) as DOMRect;
    root.querySelector("#tray")!.replaceWith(pill); pill.append(robot);
    await fire(robot, "pointerdown", { x: 150, y: 150 });
    await fire(window, "pointermove", { x: 160, y: 158 });
    expect($(".run-drop")).toBeNull();
    await fire(window, "pointerup", { x: 160, y: 158 });
    expect(asked).toEqual([]);
  });
  it("the agent's own helpers take none of the person's four", async () => {
    await open({}, { ...NOW, helpers: ["a", "b", "c", "d"].map((id) => ({ id, title: id, own: true, state: "working" as const })) });
    expect([...root.querySelectorAll<HTMLButtonElement>(".tune-robot")].map((b) => b.disabled)).toEqual([false, false, false, false]);
  });
  it("pressed, it waits for a card, by keyboard too, and Escape puts it back", async () => {
    await open();
    await press("Violet helper");
    expect($(".tune-tray")).toBeNull();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Put it on Reader");
    await key(document.activeElement as Element, "Escape");
    expect($(".tune-aim")).toBeNull();
    expect(away).toBe(1);
    await press("Helpers"); await press("Violet helper"); await press("Put it on Orders");
    expect(asked).toEqual([{ task: "run_1", id: "b.1", helper: { card: "orders", title: "Orders" } }]);
    expect($(".tune-aim")).toBeNull();
  });
  it("with a card picked, one press puts it there", async () => {
    await open({ picked: "s:2" as never });
    expect($(".tune-tray")?.textContent).toContain("Press one for Orders");
    await press("Mint helper");
    expect(asked[0]).toMatchObject({ helper: { card: "orders" } });
  });
  it("how many work at once goes up and down inside its limits", async () => {
    await open();
    await press("More at once"); await press("More at once");
    expect(asked.map((a) => a.atOnce)).toEqual([3, 4]);
    expect(button("More at once")?.disabled).toBe(true);
    await show(host({ ...NOW, atOnce: 4, heard: ["b.1", "b.2"] }));
    expect($(".tune-once b")?.textContent).toBe("4");
  });
  it("one at work is sent away; one that is done is only cleared from the board", async () => {
    const now: RunNow = { ...NOW, helpers: [{ id: "h1", card: "reader", title: "Reader", state: "working", line: "Reads limits" }, { id: "h2", card: "orders", title: "Orders", state: "done" }] };
    await show(host(now));
    await press("Send it away");
    expect(asked).toEqual([{ task: "run_1", id: "b.1", away: "h1" }]);
    expect(root.querySelectorAll(".tune-helper")).toHaveLength(1);
    await press("Clear");
    expect(asked).toHaveLength(1);
    expect($(".tune-helper")).toBeNull();
  });
  it("the agent's own, on no card, are in the tray", async () => {
    await open({}, { ...NOW, helpers: [{ id: "s1:0", title: "Compare the two stores", state: "working", line: "Opens a page" }] });
    expect($(".tune-helper")).toBeNull();
    expect($(".tune-loose")?.textContent).toContain("Compare the two stores Opens a page");
    await press("Send away the helper on Compare the two stores");
    expect(asked[0]).toMatchObject({ away: "s1:0" });
  });
});
