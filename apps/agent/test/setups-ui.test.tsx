// @vitest-environment happy-dom
// The Setups sheet (src/ui/Setups.tsx) and its row in the Mode menu: what each shows, and that nothing is saved before Save.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Setup } from "../src/core/setups";
import { Composer } from "../src/ui/parts";
import { SetupsSheet, setupWords } from "../src/ui/Setups";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

const DEEP: Setup = { id: "deep", name: "Deep work", model: "p::big", effort: "max", interactionMode: "plan", mode: "ask", maxSteps: 40, costBudgetUsd: 2, apps: ["notes.*"] };
const models = [{ id: "big", provider: "p", name: "Big" }];
const must = <T,>(el: T | null | undefined, what: string): T => {
  if (!el) throw new Error(`Not on screen: ${what}`);
  return el;
};
const button = (words: string) => must([...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === words), words);

function draw(state: object) {
  const setups = { choose: vi.fn(async () => true), open: vi.fn(async () => {}), close: vi.fn(), startNew: vi.fn(), edit: vi.fn(), cancelEdit: vi.fn(), takeNow: vi.fn(), makeInBuilder: vi.fn(), save: vi.fn(async () => {}), remove: vi.fn(async () => {}) };
  const s = { models, actions: [], setups: [DEEP], setupsSheet: { open: true }, session: { running: false, queue: [] }, ...state };
  const c = { setups, state: s, maxSteps: () => 25 };
  return { setups, c, s };
}

describe("the Setups sheet", () => {
  it("says what a setup sets, in the message box's words", () => {
    expect(setupWords(DEEP, { models, actions: [] } as never)).toContain("Big · Max effort · Plan · Ask first · up to 40 steps · up to $2 · changes only");
    expect(setupWords({ id: "a", name: "A", model: "p::gone" }, { models, actions: [] } as never)).toBe("gone (not available now)");
  });

  it("uses one in a press, and closes", async () => {
    const { setups, c, s } = draw({});
    await act(async () => { render(<SetupsSheet c={c as never} s={s as never} />, root); });
    await act(async () => { button("Use Deep work").click(); });
    expect(setups.choose).toHaveBeenCalledWith("deep");
    expect(setups.close).toHaveBeenCalled();
  });

  it("starts one in Builder in a press, only where Builder is", async () => {
    const without = draw({});
    await act(async () => { render(<SetupsSheet c={without.c as never} s={without.s as never} />, root); });
    expect(document.body.textContent).not.toContain("Builder");
    const { setups, c, s } = draw({ actions: [{ id: "builder.apps.list.v1" }] });
    await act(async () => { render(<SetupsSheet c={c as never} s={s as never} />, root); });
    await act(async () => { button("Make one in Builder…").click(); });
    expect(setups.makeInBuilder).toHaveBeenCalled();
  });

  it("still names a setup that was deleted while this chat uses it", async () => {
    const { c, s } = draw({ setups: [], setup: DEEP });
    await act(async () => { render(<SetupsSheet c={c as never} s={s as never} />, root); });
    expect(document.body.textContent).toContain("Deep work (deleted)");
    expect(button("Stop using Deep work")).toBeTruthy();
  });

  it("refuses a limit that is not a number, and passes on the ones that are", async () => {
    const { setups, c, s } = draw({ setupsSheet: { open: true, edit: DEEP, isNew: false } });
    await act(async () => { render(<SetupsSheet c={c as never} s={s as never} />, root); });
    const steps = must(document.querySelector<HTMLInputElement>('input[inputmode="numeric"]'), "the steps box");
    steps.value = "many";
    await act(async () => { button("Save").click(); });
    expect(setups.save).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Most steps is a whole number from 1 to 200.");
    // The box says that it is wrong, and why.
    expect(steps.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(steps.getAttribute("aria-describedby") ?? "")?.textContent).toContain("Most steps is a whole number");
    steps.value = "12";
    await act(async () => { button("Save").click(); });
    expect(setups.save).toHaveBeenCalledWith({ name: "Deep work", maxSteps: 12, costBudgetUsd: 2, apps: ["notes.*"] });
  });
});

describe("the Mode menu", () => {
  const composer = async (conv: object, setup?: Setup) => {
    const setups = { open: vi.fn(async () => {}) };
    const c = { followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null, loadSkills: async () => {}, draftOf: async () => "", saveDraft() {}, send: async () => true, setMode() {}, setModel() {}, setEffort() {}, setResearch() {}, setups };
    const s = { conv: { id: "x", ...conv }, session: { running: false, queue: [] }, skills: [], models, modelsLoaded: true, attachments: [], mode: "ask", thinking: "off", research: false, model: "", slots: { running: 0, limit: 2 }, setup };
    await act(async () => { render(<Composer c={c as never} s={s as never} />, root); });
    const mode = must(root.querySelector<HTMLButtonElement>('button[aria-label^="Mode:"]'), "the Mode button");
    await act(() => { mode.click(); });
    return { setups, mode, menu: must(root.querySelector('[role="menu"][aria-label="Mode"]'), "the Mode menu") };
  };

  it("names the chat's setup on the button and opens the sheet", async () => {
    const { setups, mode, menu } = await composer({}, DEEP);
    expect(mode.getAttribute("aria-label")).toBe("Mode: Work, Ask first, setup Deep work");
    const row = must([...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.includes("Setup: Deep work")), "the setup's row");
    await act(() => { row.click(); });
    expect(setups.open).toHaveBeenCalled();
  });

  it("has no setups row in a bot's chat", async () => {
    const { mode, menu } = await composer({ bot: true, title: "B" }, DEEP);
    expect(menu.textContent).not.toContain("Setup");
    expect(mode.getAttribute("aria-label")).not.toContain("setup");
  });
});
