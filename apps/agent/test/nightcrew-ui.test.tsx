// @vitest-environment happy-dom
// Labs: The night crew in a real DOM, with the engine's real `runTurn` on a fake platform. Nothing runs until Run the night
// is pressed; the standup lists what needs you first; Stop ends every colleague at once; the board is kept on this device.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runTurn } from "../src/core/engine-entry";
import { BOARD_KEY, readBoard } from "../src/core/nightcrew";
import { paletteCommands } from "../src/ui/CommandPalette";
import { Controller } from "../src/ui/controller";
import { NightCrew } from "../src/ui/NightCrew";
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
    p.script = Array.from({ length: 4 }, () => (req) => (JSON.stringify(req.messages[0]).includes("Night crew · Wren")
      ? [text("Venue A is cheapest.\nQuestion: Hold A for the 12th?"), done()]
      : [text("Dear all, you are invited."), done()]));
    await act(() => render(<NightCrew host={hostFor(p)} view={view} />, root));
    await until(() => !!root.querySelector(".nc-page h2"), "the board");
    expect(button("Run the night")?.disabled).toBe(true);
    expect(root.textContent).toContain("The board is empty");
    await addTask("Compare three Lisbon venues");
    await addTask("Write the invite for 12 people");
    expect(root.querySelectorAll(".nc-col.queue .nc-card")).toHaveLength(2);
    expect(root.textContent).toContain("Wren · Wren will take it.");
    // Nothing ran while tasks were added.
    expect(p.requests).toHaveLength(0);
    expect(button("Run the night")?.disabled).toBe(false);
    await act(() => must(button("Run the night")).click());
    await until(() => !!button("Run the night") && root.querySelectorAll(".nc-col.done .nc-card").length === 2, "the night to end");
    const paper = must(root.querySelector(".nc-paper"));
    expect(paper.textContent).toContain("Overnight: 2 done, 2 need you.");
    const needs = [...paper.querySelectorAll(".nc-needs li")].map((li) => li.textContent);
    expect(needs[0]).toContain("Hold A for the 12th?");
    expect(needs[1]).toContain("Read the draft: Write the invite for 12 people");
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
    await until(() => root.querySelectorAll(".nc-col.working .nc-card").length === 2, "both to work");
    // While it runs, who is on duty and the budget cannot change.
    expect([...root.querySelectorAll<HTMLInputElement>(".nc-member input[type=checkbox]")].every((i) => i.disabled)).toBe(true);
    expect(must(root.querySelector<HTMLInputElement>("#nc-budget")).disabled).toBe(true);
    await act(() => must(button("Stop the night")).click());
    release();
    await until(() => !!button("Run the night"), "the night to stop");
    expect(root.querySelectorAll(".nc-col.queue .nc-card")).toHaveLength(2);
    expect(must(root.querySelector(".nc-paper")).textContent).toContain("You stopped the night early.");
  });

  it("taking a colleague off duty and setting the budget are saved; the meter shows the share in tokens", async () => {
    const p = new FakePlatform({ actions: CATALOG });
    await act(() => render(<NightCrew host={hostFor(p)} view={view} />, root));
    await until(() => !!root.querySelector(".nc-page h2"), "the board");
    const range = must(root.querySelector<HTMLInputElement>("#nc-budget"));
    await act(() => { range.value = "600000"; range.dispatchEvent(new Event("input", { bubbles: true })); });
    const ode = must(root.querySelector<HTMLInputElement>('[data-member="ode"] input[type=checkbox]'));
    await act(() => { ode.click(); });
    expect(must(root.querySelector('[data-member="wren"] .nc-spend')).textContent).toBe("0 of 300k tokens");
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

  it("offers Open the night crew in the palette only with the lab on", async () => {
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
