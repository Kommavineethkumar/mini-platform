// @vitest-environment happy-dom
// Labs: The night crew in a real DOM, with the engine's real `runTurn` on a fake platform. Nothing runs until Run the night
// is pressed; the standup lists what needs you first; Stop ends every colleague at once; the board is kept on this device.
import { readFileSync } from "node:fs";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runTurn } from "../src/core/engine-entry";
import { BOARD_KEY, BUDGET_MAX, BUDGET_MIN, readBoard, type CrewBoard, type CrewCard } from "../src/core/nightcrew";
import { paletteCommands } from "../src/ui/CommandPalette";
import { Controller } from "../src/ui/controller";
import { kTokens } from "../src/ui/common";
import { NightCrew, budgetPercent, cardNeed, cardWhy, crewTokens, spendWords, standupHeadline, tokensTitle } from "../src/ui/NightCrew";
import type { NightCrewHost } from "../src/ui/nightCrewDesk";
import { FakePlatform, action, done, text } from "./fake";

const CATALOG = [action("web.search.v1"), action("notes.list.v1"), action("mail.send.v1", "external")];

/** The value, or a failed test saying what was missing. */
function must<T>(v: T | null | undefined, what = "a value"): T {
  if (v === null || v === undefined) throw new Error(`missing ${what}`);
  return v;
}
let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

const until = async (ok: () => boolean, what: string) => {
  for (let i = 0; i < 200 && !ok(); i++) await act(() => new Promise((r) => setTimeout(r, 5)));
  if (!ok()) throw new Error(`timed out waiting for ${what}`);
};

function hostFor(p: FakePlatform): NightCrewHost {
  return { platform: p, base: () => ({ mode: "ask", research: false, maxSteps: 25, model: "test-model" }), catalog: async () => p.listTools(), runTurn: async () => runTurn };
}

const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
const opened: string[] = [];
const view = { openChat: (id: string) => opened.push(id) };

async function addTask(t: string) {
  const input = must(root.querySelector<HTMLInputElement>('input[aria-label="New task"]'));
  await act(() => { input.value = t; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(() => { must(root.querySelector("form.nc-add")).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
}

describe("Labs: The night crew view", () => {
  it("runs nothing until Run the night is pressed, then shows the standup with what needs you first", async () => {
    const p = new FakePlatform({ actions: CATALOG });
    p.script = Array.from({ length: 4 }, () => (req) => (JSON.stringify(req.messages[0]).includes("Overnight · Wren")
      ? [text("Venue A is cheapest.\nQuestion: Hold A for the 12th?"), done()]
      : [text("Dear all, you are invited."), done()]));
    await act(() => render(<NightCrew host={hostFor(p)} view={view} />, root));
    await until(() => !!root.querySelector(".nc-page h2"), "the board");
    expect(button("Run the night")?.disabled).toBe(true);
    // The empty board stands in the same four columns as every other state, so adding the first card moves nothing; it
    // says so once, quietly, under Queue.
    expect([...root.querySelectorAll(".nc-board > .nc-col")].map((c) => c.getAttribute("aria-label"))).toEqual(["Queue", "Working", "Done", "Needs you"]);
    expect([...root.querySelectorAll(".nc-board .nc-none")].map((n) => n.textContent)).toEqual(["Nothing queued yet."]);
    expect(must(root.querySelector(".nc-col.is-queue")).textContent).toContain("Nothing queued yet.");
    expect(root.textContent).not.toContain("The board is empty");
    // The budget slider is the kit's themed range, its track filled up to the value.
    const slider = must(root.querySelector<HTMLInputElement>("#nc-budget"));
    expect(slider.classList.contains("mini-range")).toBe(true);
    expect(slider.style.getPropertyValue("--p")).toBe(`${budgetPercent(Number(slider.value))}%`);
    await addTask("Compare three Lisbon venues");
    await addTask("Write the invite for 12 people");
    expect(root.querySelectorAll(".nc-col.is-queue .nc-card")).toHaveLength(2);
    // A queued card names its colleague in its picker only; the line under the title says what happens next.
    expect(root.textContent).toContain("Waits for the night to run.");
    expect(root.textContent).not.toContain("Wren will take it.");
    expect(root.textContent).not.toContain("Wren · Wren");
    // The four columns stand before the night too, Working included, so no track changes width when it runs.
    expect([...root.querySelectorAll(".nc-board > .nc-col")].map((c) => c.getAttribute("aria-label"))).toEqual(["Queue", "Working", "Done", "Needs you"]);
    // Nothing ran while tasks were added.
    expect(p.requests).toHaveLength(0);
    expect(button("Run the night")?.disabled).toBe(false);
    await act(() => must(button("Run the night")).click());
    // Wren's done card stands under Done; Ode's done draft stands once, under Needs you, as a draft to review.
    await until(() => !!button("Run the night") && root.querySelectorAll(".nc-col.is-done .nc-card").length === 1, "the night to end");
    const review = must(root.querySelector(".nc-col.is-need .nc-card.is-review"));
    expect(review.querySelector(".nc-ctitle")?.textContent).toBe("Review the draftWrite the invite for 12 people");
    expect(must(root.querySelector(".nc-col.is-done")).textContent).not.toContain("Write the invite for 12 people");
    // The review card shows the draft the task wrote.
    await act(() => [...review.querySelectorAll<HTMLButtonElement>(".nc-more")].find((b) => b.textContent === "Show the draft")?.click());
    expect(review.querySelector(".nc-result")?.textContent).toBe("Dear all, you are invited.");
    expect(review.querySelector<HTMLElement>('.nc-result[role="group"][aria-label="The draft"]')?.tabIndex).toBe(0); // it scrolls
    const paper = must(root.querySelector(".nc-paper"));
    // Both cards that need you came from the two done tasks: they are said as of them, not as two more.
    expect(paper.textContent).toContain("Overnight: 2 done · 2 of them need you.");
    const needs = [...paper.querySelectorAll(".nc-needs li")].map((li) => li.textContent);
    expect(needs[0]).toContain("Hold A for the 12th?");
    expect(needs[1]).toContain("Write the invite for 12 people");
    expect(needs[1]).toContain("Ode wrote a draft for you to review.");
    expect(needs[1]).not.toContain("Read the draft:");
    // No token counts as the main text: the budget is said in words, the figures sit behind them in a title.
    expect(paper.textContent).toMatch(/Used (none|under 1%|\d+%|all) of the budget\./);
    expect(paper.textContent).not.toMatch(/tokens/);
    expect(root.querySelector(".nc-note")?.textContent).not.toMatch(/tokens/);
    expect([...paper.querySelectorAll(".nc-lines li")].every((li) => /tokens$/.test(li.getAttribute("title") ?? "") || li.textContent?.endsWith("off duty."))).toBe(true);
    expect(paper.textContent).toContain("Tally (bookkeeper): finished 0");
    // Only reads; nothing was sent or asked.
    expect(p.invocations).toEqual([]);
    expect(p.modes).toEqual([]);
    // The board is on this device, in the Agent's own store.
    const saved = readBoard(await p.store.get(BOARD_KEY));
    expect(saved.cards.filter((c) => c.state === "done")).toHaveLength(2);
    // A card's chat opens beside the board.
    await act(() => (paper.querySelector(".nc-link") as HTMLButtonElement).click());
    expect(opened).toHaveLength(1);
    // Every secondary link is the one quiet link, on the cards and in the column header alike.
    const links = [...root.querySelectorAll<HTMLButtonElement>(".nc-board .nc-link")].map((b) => b.textContent);
    expect(links).toEqual(expect.arrayContaining(["Clear", "Open its chat", "Queue again"]));
    expect(root.querySelector(".nc-board .btn.ghost")).toBeNull();
    expect([...root.querySelectorAll(".nc-col")].map((c) => c.getAttribute("aria-label"))).toEqual(["Queue", "Working", "Done", "Needs you"]);
    expect(must(root.querySelector(".nc-col.is-working")).textContent).toContain("Nobody is on a card.");
  });

  it("Stop the night ends every colleague at once and puts their cards back in the queue", async () => {
    const p = new FakePlatform({ actions: CATALOG });
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    p.gate = () => held;
    p.script = Array.from({ length: 4 }, () => [text("done"), done()]);
    await act(() => render(<NightCrew host={hostFor(p)} view={view} />, root));
    await until(() => !!root.querySelector(".nc-page h2"), "the board");
    await addTask("Find train times");
    await addTask("Total the budget");
    await act(() => must(button("Run the night")).click());
    await until(() => root.querySelectorAll(".nc-col.is-working .nc-card").length === 2, "both to work");
    // The standup says it runs once, in its headline.
    const running = must(root.querySelector(".nc-paper")).textContent ?? "";
    expect(running).toContain("Running: 0 done so far, 0 need you.");
    expect(running).not.toContain("The night is still running.");
    // The headline already says nobody needs the person: the sentence that says it again is left out.
    expect(running).not.toContain("Nothing is waiting on you.");
    // While it runs, who is on duty and the budget cannot change.
    expect([...root.querySelectorAll<HTMLInputElement>(".nc-member input[type=checkbox]")].every((i) => i.disabled)).toBe(true);
    expect(must(root.querySelector<HTMLInputElement>("#nc-budget")).disabled).toBe(true);
    await act(() => must(button("Stop the night")).click());
    release();
    await until(() => !!button("Run the night"), "the night to stop");
    expect(root.querySelectorAll(".nc-col.is-queue .nc-card")).toHaveLength(2);
    expect(must(root.querySelector(".nc-paper")).textContent).toContain("You stopped the night early.");
    expect(must(root.querySelector(".nc-paper")).textContent).not.toContain("Nothing is waiting on you.");
  });

  it("the lab turned off while the night runs stops every colleague at once, and nothing can be started or changed until it is on again", async () => {
    const p = new FakePlatform({ actions: CATALOG });
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    p.gate = () => held;
    p.script = Array.from({ length: 4 }, () => [text("done"), done()]);
    let on = true;
    const watchers = new Set<() => void>();
    const host: NightCrewHost = { ...hostFor(p), on: () => on, watch: (fn) => { watchers.add(fn); return () => watchers.delete(fn); } };
    await act(() => render(<NightCrew host={host} view={view} />, root));
    await until(() => !!root.querySelector(".nc-page h2"), "the board");
    await addTask("Find train times");
    await act(() => must(button("Run the night")).click());
    await until(() => root.querySelectorAll(".nc-col.is-working .nc-card").length === 1, "the card to be worked on");
    const before = p.requests.length;
    on = false;
    await act(() => { for (const fn of watchers) fn(); });
    // The view says it is off: no board, no Run, no Stop.
    expect(root.querySelector(".nc-page")).toBeNull();
    expect(root.textContent).toContain("Overnight tasks are off");
    expect(button("Run the night")).toBeUndefined();
    release();
    await act(() => new Promise((r) => setTimeout(r, 30)));
    expect(p.requests.length).toBeLessThanOrEqual(before + 1);
    // On again: the card is back in the queue, stopped, and nothing started by itself.
    on = true;
    await act(() => { for (const fn of watchers) fn(); });
    await until(() => !!button("Run the night"), "the board again");
    expect(root.querySelectorAll(".nc-col.is-queue .nc-card")).toHaveLength(1);
    expect(root.querySelectorAll(".nc-col.is-working .nc-card")).toHaveLength(0);
    const after = p.requests.length;
    await act(() => new Promise((r) => setTimeout(r, 30)));
    expect(p.requests.length).toBe(after);
    // Leaving the view stops following the switch.
    await act(() => render(null, root));
    expect(watchers.size).toBe(0);
  });

  it("a press with the lab off starts nothing, and two quick presses start one night", async () => {
    const { NightCrewDesk } = await import("../src/ui/nightCrewDesk");
    const p = new FakePlatform({ actions: CATALOG });
    p.script = Array.from({ length: 4 }, () => [text("done"), done()]);
    let on = false;
    const desk = new NightCrewDesk({ ...hostFor(p), on: () => on });
    await desk.load();
    expect(desk.add("Find train times")).toMatch(/overnight tasks are off/i);
    await desk.run();
    expect(desk.error).toMatch(/overnight tasks are off/i);
    expect(p.requests).toHaveLength(0);
    expect(desk.board.cards).toHaveLength(0);
    on = true;
    expect(desk.add("Find train times")).toBeUndefined();
    await Promise.all([desk.run(), desk.run()]);
    expect(desk.error).toBeUndefined();
    expect(desk.board.night?.n).toBe(1);
    expect(desk.board.night?.stopped).toBeUndefined();
    expect(desk.board.cards.filter((c) => c.kind === "task").map((c) => c.state)).toEqual(["done"]);
  });

  it("does not start a night after its view closes during the preflight board read", async () => {
    const { NightCrewDesk } = await import("../src/ui/nightCrewDesk");
    const p = new FakePlatform({ actions: CATALOG });
    const runner = vi.fn(async () => runTurn);
    const desk = new NightCrewDesk({ ...hostFor(p), runTurn: runner });
    await desk.load();
    expect(desk.add("Read the fixture")).toBeUndefined();
    await desk.settled();
    const read = p.store.get.bind(p.store);
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const peek = vi.spyOn(p.store, "get").mockImplementationOnce(async key => {
      await held;
      return read(key);
    });
    const start = desk.run();
    try {
      await vi.waitFor(() => expect(peek).toHaveBeenCalledWith(BOARD_KEY));
      desk.dispose();
      release();
      await start;
      expect(runner).not.toHaveBeenCalled();
      expect(p.requests).toEqual([]);
      const saved = readBoard(await read(BOARD_KEY));
      expect(saved.night).toBeUndefined();
      expect(saved.cards.map(c => c.state)).toEqual(["queue"]);
    } finally { release(); await start; peek.mockRestore(); desk.dispose(); }
  });

  it("taking a colleague off duty and setting the budget are saved; the meter shows the share in tokens", async () => {
    const p = new FakePlatform({ actions: CATALOG });
    await act(() => render(<NightCrew host={hostFor(p)} view={view} />, root));
    await until(() => !!root.querySelector(".nc-page h2"), "the board");
    const range = must(root.querySelector<HTMLInputElement>("#nc-budget"));
    await act(() => { range.value = "600000"; range.dispatchEvent(new Event("input", { bubbles: true })); });
    const ode = must(root.querySelector<HTMLInputElement>('[data-member="ode"] input[type=checkbox]'));
    await act(() => { ode.click(); });
    const spend = must(root.querySelector('[data-member="wren"] .nc-spend'));
    expect(spend.textContent).toBe("Nothing used yet");
    expect(spend.getAttribute("title")).toBe("0 of 300k tokens");
    // The budget's lead is words; its figure is a muted detail beside them.
    expect(must(root.querySelector(".nc-budget")).textContent).toBe("Budget for the night 600k tokens");
    expect(root.querySelector(".nc-budget .muted.nc-budget-n")?.textContent).toBe("600k tokens");
    expect(must(root.querySelector('[data-member="ode"] .nc-spend')).textContent).toBe("Off duty");
    let saved = readBoard(undefined);
    await until(() => { void p.store.get(BOARD_KEY).then((v) => { saved = readBoard(v); }); return saved.offDuty.length > 0; }, "the board to be saved");
    expect(saved).toMatchObject({ budget: 600_000, offDuty: ["ode"] });
  });
});

describe("Labs: The night crew in the Agent", () => {
  function stub(settings: Record<string, unknown>) {
    const data = new Map<string, unknown>();
    return {
      context: { workspace: "test" }, settings,
      on: () => () => undefined,
      kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
      model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
      cap: async () => ({ actions: [] }),
      actions: { list: async () => [] },
      activity: { list: async () => [] },
      ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
      invoke: async () => ({ status: "ok", output: {} }),
      updateSettings: async () => settings,
    };
  }
  const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "nightcrew", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

  it("offers Open overnight tasks in the palette only with the lab on", async () => {
    const off = new Controller(stub({}) as never, init);
    const on = new Controller(stub({ labsNightCrew: true }) as never, init);
    try {
      expect(paletteCommands(off, off.state).some((x) => x.id === "nightcrew")).toBe(false);
      expect(paletteCommands(on, on.state).some((x) => x.id === "nightcrew")).toBe(true);
    } finally { off.dispose(); on.dispose(); }
  });

  it("builds crew runs from the person's own options for a new run, whatever chat is open", async () => {
    const c = new Controller(stub({ labsNightCrew: true }) as never, init);
    try {
      c.setMode("full");
      const host = c.nightCrewHost();
      const base = host.base();
      expect(base.mode).toBe("full");
      expect(base.origin).toBe("ui");
      expect(typeof (await host.runTurn())).toBe("function");
    } finally { c.dispose(); }
  });
});

describe("Labs: the night crew's words", () => {
  const card = (id: string, state: CrewCard["state"], more: Partial<CrewCard> = {}): CrewCard => ({ id, title: id, member: "wren", state, kind: "task", createdAt: 0, night: 1, ...more });
  const board = (cards: CrewCard[], endedAt?: number): CrewBoard => ({ v: 1, budget: 300_000, offDuty: [], cards, night: { n: 1, startedAt: 0, ...(endedAt ? { endedAt } : {}), budget: 300_000, share: 100_000, spent: {}, on: ["wren"] } });

  it("says a card's colleague once", () => {
    expect(cardWhy("Wren", undefined)).toBe("Wren will take it.");
    // Beside the picker that names who takes it, the line does not name them again.
    expect(cardWhy("Wren", undefined, true)).toBe("Waits for the night to run.");
    expect(cardWhy("Wren", "Back in the queue for the next night.", true)).toBe("Back in the queue for the next night.");
    expect(cardWhy("Wren", "Wren is on it.")).toBe("Wren is on it.");
    expect(cardWhy("Wren", "Stopped by you before it finished.")).toBe("Wren · Stopped by you before it finished.");
  });

  it("counts so far while the night runs, and a draft from a done task as one of them once it ended", () => {
    const cards = [card("a", "done"), card("b", "done"), card("c", "done"), card("r", "need", { kind: "review", from: "c" })];
    expect(standupHeadline(board(cards))).toBe("Running: 3 done so far, 1 needs you.");
    expect(standupHeadline(board(cards, 5))).toBe("Overnight: 3 done · 1 of them needs you.");
    expect(standupHeadline(board([...cards, card("q", "need")], 5))).toBe("Overnight: 3 done · 1 of them needs you · 1 more needs you.");
    expect(standupHeadline(board([card("a", "done")], 5))).toBe("Overnight: 1 done · nothing needs you.");
  });

  it("says a share in words, the tokens behind it, and what a card needs as its pill", () => {
    expect(spendWords(0, 100_000)).toBe("Nothing used yet");
    expect(spendWords(7_700, 100_000)).toBe("8% of its share used");
    expect(spendWords(300, 100_000)).toBe("Under 1% of its share used");
    expect(spendWords(100_000, 100_000)).toBe("Its share is used up");
    expect(tokensTitle(7_700, 100_000)).toBe("7.7k of 100k tokens");
    expect(cardNeed("review")).toBe("Review the draft");
    expect(cardNeed("question")).toBe("Question");
    expect(cardNeed("task")).toBeUndefined();
  });

  it("rounds tokens one way, so the crew's lines add up to the total", () => {
    expect(crewTokens(7_700)).toBe("7.7k");
    expect(crewTokens(23_100)).toBe("23k");
    expect(crewTokens(400)).toBe("400");
    // The Agent's one token format, so the board and every other count agree.
    for (const n of [0, 400, 999.4, 1_000, 7_700, 9_960, 23_100]) expect(crewTokens(n)).toBe(kTokens(n));
  });

  it("places the budget on its slider from the bottom of the range to the top", () => {
    expect(budgetPercent(BUDGET_MIN)).toBe(0);
    expect(budgetPercent(BUDGET_MAX)).toBe(100);
    expect(budgetPercent(BUDGET_MAX * 10)).toBe(100);
    expect(budgetPercent(0)).toBe(0);
  });
});

describe("Labs: the night crew's styles", () => {
  const css = readFileSync("src/ui/agent.css", "utf8");
  it("sizes every board and standup link one way, at the meta size", () => {
    const sizes = [...css.matchAll(/^([^{}\n]*\.nc-(?:link|more)[^{}\n]*)\{([^}]*)\}/gm)].flatMap((m) => [...m[2].matchAll(/font-size:\s*([^;]+);/g)].map((f) => `${m[1].trim()} ${f[1]}`));
    expect(sizes).toEqual([".nc-more, .nc-link var(--fs-meta)"]);
  });
  it("leaves the budget slider's track and thumb to the kit's themed range", () => {
    expect(css).toMatch(/\.nc-ctl \.mini-range \{/);
    expect(css).not.toMatch(/\.nc-ctl input\[type="range"\]/);
  });
  it("draws the slider while the night runs as a neutral at full opacity, not the kit's dimmed accent", () => {
    expect(css).toMatch(/\.nc-ctl \.mini-range:disabled \{ opacity: 1; \}/);
    expect(css).toMatch(/\.nc-ctl \.mini-range:disabled::-webkit-slider-thumb \{ background: var\(--muted\); \}/);
    expect(css).toMatch(/\.nc-ctl \.mini-range:disabled::-moz-range-thumb \{ background: var\(--muted\); \}/);
  });
  it("stands the standup's link on its own line at its text's edge, sized by the one link rule", () => {
    const rule = /^\.nc-needs \.nc-link \{([^}]*)\}/m.exec(css)?.[1] ?? "";
    expect(rule).toContain("display: block");
    expect(rule).not.toMatch(/font-size|padding|margin-left/);
  });
});

describe("the board, when it is read or changed at a bad moment", () => {
  const stored = async (p: FakePlatform) => readBoard(await p.store.get(BOARD_KEY)).cards.map((c) => c.title);
  async function seeded(...titles: string[]) {
    const { NightCrewDesk } = await import("../src/ui/nightCrewDesk");
    const p = new FakePlatform({ actions: CATALOG });
    const desk = () => new NightCrewDesk(hostFor(p));
    const first = desk();
    await first.load();
    for (const t of titles) first.add(t);
    await first.settled();
    first.dispose();
    return { p, desk };
  }

  it("never takes a board that could not be read for an empty one", async () => {
    const { p, desk } = await seeded("Compare venues", "Write the invite");
    const d = desk();
    const get = p.store.get.bind(p.store);
    const broken = vi.spyOn(p.store, "get").mockRejectedValue(new Error("storage went away"));
    await d.load();
    expect(d.loaded).toBe(false);
    expect(d.error).toContain("could not be read");
    expect(d.add("One more")).toContain("could not be read");
    broken.mockImplementation(get as never);
    await d.settled();
    expect(await stored(p)).toEqual(["Compare venues", "Write the invite"]);
    await d.load();
    expect(d.error).toBeUndefined();
    expect(d.board.cards).toHaveLength(2);
    // the same when it was read before, and the press of Run the night reads it again
    broken.mockRejectedValue(new Error("storage went away"));
    await d.run();
    broken.mockRestore();
    expect(d.board.night).toBeUndefined();
    expect(await stored(p)).toEqual(["Compare venues", "Write the invite"]);
    d.dispose();
  });

  it("says that it could not be read, with a way to try again", async () => {
    const { p } = await seeded("Compare venues");
    const broken = vi.spyOn(p.store, "get").mockRejectedValue(new Error("storage went away"));
    await act(() => render(<NightCrew host={hostFor(p)} view={view} />, root));
    await until(() => !!root.querySelector("[role=alert]"), "the reason");
    broken.mockRestore();
    await act(() => button("Try again")!.click());
    await until(() => root.textContent!.includes("Compare venues"), "the board");
    expect(root.querySelector("[role=alert]")).toBeNull();
  });

  it("keeps what two open windows each change", async () => {
    const { p, desk } = await seeded("Compare venues", "Write the invite");
    const a = desk(), b = desk();
    await Promise.all([a.load(), b.load()]);
    a.add("From the first window");
    await a.settled();
    b.add("From the second window");
    b.remove(b.board.cards[0].id);
    await b.settled();
    expect(await stored(p)).toEqual(["Write the invite", "From the first window", "From the second window"]);
    expect(b.board.cards.map((c) => c.title)).toEqual(await stored(p));
    a.setOnDuty("ode", false);
    await a.settled();
    expect(await stored(p)).toHaveLength(3);
    a.dispose(); b.dispose();
  });

  it("changes nothing under a night another window started since, and sees it end", async () => {
    const { p, desk } = await seeded("Compare venues");
    const b = desk();
    await b.load();
    const running = readBoard(await p.store.get(BOARD_KEY));
    running.night = { n: 1, startedAt: Date.now(), beatAt: Date.now(), budget: 300_000, share: 100_000, spent: {}, on: ["wren"] };
    running.cards[0].state = "working";
    await p.store.set(BOARD_KEY, running);
    b.add("Too late");
    await b.settled();
    expect(b.elsewhere).toBe(true);
    expect(b.error).toContain("another Agent window");
    expect(readBoard(await p.store.get(BOARD_KEY))).toMatchObject({ night: { n: 1 }, cards: [{ title: "Compare venues", state: "working" }] });
    b.dispose();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const c = desk();
      await c.load();
      expect(c.elsewhere).toBe(true);
      await p.store.set(BOARD_KEY, { ...running, night: { ...running.night, endedAt: Date.now() }, cards: [{ ...running.cards[0], state: "done" }] });
      await vi.advanceTimersByTimeAsync(25_000);
      expect(c.elsewhere).toBe(false);
      expect(c.board.cards[0].state).toBe("done");
      c.dispose();
    } finally { vi.useRealTimers(); }
  });

  it("keeps a change that could not be saved, and saves it with the next one", async () => {
    const { p, desk } = await seeded("Compare venues");
    const d = desk();
    await d.load();
    const full = vi.spyOn(p.store, "compareExchange").mockRejectedValue(new Error("disk full"));
    d.add("Second");
    await d.settled();
    expect(d.error).toContain("could not be saved");
    expect(d.board.cards).toHaveLength(2);
    full.mockRestore();
    d.add("Third");
    await d.settled();
    expect(await stored(p)).toEqual(["Compare venues", "Second", "Third"]);
    expect(d.error).toBeUndefined();
    d.dispose();
  });
});
