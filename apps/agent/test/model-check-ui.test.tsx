// @vitest-environment happy-dom
// The "Move to another model" sheet (src/ui/ModelCheck.tsx): a step shows only when the one before it is done.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CheckSide } from "../src/core/chat-test";
import { ModelCheckSheet, sideFacts } from "../src/ui/ModelCheck";
import type { ModelCheckState } from "../src/ui/uiState";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

const side = (more: Partial<CheckSide> = {}): CheckSide => ({ status: "done", text: "Hello", problems: [], steps: 2, simulated: 0, tokens: { inputTokens: 1000, outputTokens: 200 }, usd: 0.02, durationMs: 4000, ...more });
const models = [{ id: "old", provider: "p", name: "Old" }, { id: "new", provider: "p", name: "New" }];

async function draw(m: Partial<ModelCheckState>) {
  const actions = { choose: vi.fn(), check: vi.fn(), stop: vi.fn(), toggle: vi.fn(), apply: vi.fn() };
  const c = { modelCheckAct: (f: (a: typeof actions) => void) => f(actions), closeModelCheck: vi.fn() };
  const s = { models, modelCheck: { convId: "c", now: { model: "p::old", effort: "medium" }, next: { model: "", effort: "medium" }, phase: "choose", rows: [], also: [], count: 3, ...m } };
  await act(async () => { render(<ModelCheckSheet c={c as never} s={s as never} />, root); });
  return { actions, words: () => document.body.textContent ?? "", button: (t: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === t) };
}

describe("the steps", () => {
  it("starts with the choice alone", async () => {
    const t = await draw({});
    expect(t.words()).toContain("1. Choose");
    expect(t.words()).not.toContain("2. ");
  });

  it("then offers a try with its cost, and a switch without one", async () => {
    const t = await draw({ next: { model: "p::new", effort: "medium" }, cost: { usd: 0.12, estimated: false } });
    expect(t.words()).toContain("Runs your last 3 messages on both, for about $0.12. Nothing is sent, saved or changed");
    await act(() => { t.button("Try it")?.click(); });
    expect(t.actions.check).toHaveBeenCalled();
    await act(() => { t.button("Switch to New")?.click(); });
    expect(t.actions.apply).toHaveBeenCalled();
  });

  it("says why there is no fair test, and still lets the person switch", async () => {
    const t = await draw({ next: { model: "p::new", effort: "medium" }, refused: "changes_files" });
    expect(t.words()).toContain("This chat changes files");
    expect(t.button("Try it")).toBeUndefined();
    expect(t.button("Switch to New")).toBeTruthy();
  });

  it("shows both answers with the counts, and the places that move only when ticked", async () => {
    const t = await draw({ next: { model: "p::new", effort: "medium" }, phase: "compared", rows: [{ itemId: "u", text: "Hi", now: side(), next: side({ text: "Hey", problems: ["empty_answer"] }), verdict: "worse" }], uses: [{ kind: "bot", id: "b", name: "Digest" }] });
    expect(t.words()).toContain("More problems");
    expect(t.words()).toContain("Hello");
    expect(t.words()).toContain("Hey");
    expect(document.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(false);
  });

  it("counts what was not really done", () => {
    expect(sideFacts(side({ simulated: 1 }))).toContain("1 change not made");
    // A call that failed before it said what it used is counted at the most it could have cost.
    expect(sideFacts(side({ tokens: { inputTokens: 0, outputTokens: 0 }, usd: 0.083 }))).toContain("0 tokens · up to $0.08");
  });
});
