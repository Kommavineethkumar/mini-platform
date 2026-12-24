// @vitest-environment happy-dom
// The message box toolbar keeps Research and Ensemble out of sight: both are checkbox rows in the Mode menu, and the
// Mode button's name says when either is on. The hero composer keeps its own buttons (tested in ui-wave2).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { Composer } from "../src/ui/parts";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); });

function setup() {
  const calls: string[] = [];
  let research = false;
  let ensemble = false;
  const c = {
    followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null, loadSkills: async () => {},
    draftOf: async () => "", saveDraft: () => {}, send: async () => true, setMode() {}, setModel() {}, setEffort() {},
    setResearch: (v: boolean) => { research = v; calls.push(`research:${v}`); },
    setEnsemble: (v: boolean) => { ensemble = v; calls.push(`ensemble:${v}`); },
  };
  const state = () => ({ conv: { id: "x" }, session: { running: false, queue: [] }, skills: [], models: [{ id: "m" }], modelsLoaded: true, attachments: [], mode: "ask", thinking: "off", research, ensemble, model: "", slots: { running: 0, limit: 2 } });
  const draw = async () => { await act(async () => { render(<Composer c={c as never} s={state() as never} />, root); }); };
  return { calls, draw };
}

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}
const modeButton = () => need(root.querySelector<HTMLButtonElement>('button[aria-label^="Mode:"]'), "Mode button");
const rows = () => [...root.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="Mode"] [role="menuitemcheckbox"]')];
const row = (word: string) => need(rows().find((b) => b.textContent?.includes(word)), `${word} row`);

describe("Composer: Research and Ensemble in the Mode menu", () => {
  it("shows no Research or Ensemble button in the toolbar at rest", async () => {
    const { draw } = setup();
    await draw();
    const picks = [...root.querySelectorAll<HTMLButtonElement>("button.pick")].map((b) => b.textContent ?? "");
    expect(picks.some((t) => t.includes("Research"))).toBe(false);
    expect(picks.some((t) => t.includes("Double-check"))).toBe(false);
    expect(modeButton().getAttribute("aria-label")).toBe("Mode: Work, Ask first");
  });

  it("toggles both from checkbox rows, keeps the menu open, and names them on the Mode button", async () => {
    const { calls, draw } = setup();
    await draw();
    await act(() => { modeButton().click(); });
    expect(rows().map((b) => b.getAttribute("aria-checked"))).toEqual(["false", "false"]);
    expect(row("Research").textContent).toContain("cite them");
    expect(row("Double-check").textContent).toContain("Two small teams");
    await act(() => { row("Research").click(); });
    await draw();
    expect(row("Research").getAttribute("aria-checked")).toBe("true");
    expect(modeButton().getAttribute("aria-label")).toBe("Mode: Work, Ask first, Research on");
    await act(() => { row("Double-check").click(); });
    await draw();
    expect(row("Double-check").getAttribute("aria-checked")).toBe("true");
    expect(modeButton().getAttribute("aria-label")).toBe("Mode: Work, Ask first, Research on, Double-check on");
    await act(() => { row("Research").click(); });
    expect(calls).toEqual(["research:true", "ensemble:true", "research:false"]);
  });
});
