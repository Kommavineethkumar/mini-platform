// Moving, copying and removing steps: what one step takes from another goes on meaning the same step.
import { describe, expect, it } from "vitest";
import { orderAfter, reorder } from "../src/stepOrder";
import { render } from "../src/core";

const uses = (n: number | string) => JSON.stringify({ text: `{{steps.${n}.output.text}}` });
const STEPS = [{ input: "{}" }, { input: uses(0) }, { input: uses(1) }];
const PROMPT = "Use {{steps.2.output.text}} and {{steps.0.output.text}}.";
const moved = (kind: "up" | "down" | "copy" | "remove", at: number) => {
  const order = orderAfter(3, { kind, at });
  if (!order) throw new Error("nothing to do");
  const r = reorder(STEPS, PROMPT, order);
  return [...r.steps.map((s) => s.input), r.prompt];
};

describe("orderAfter", () => {
  it("does nothing past either end", () => {
    expect([orderAfter(3, { kind: "up", at: 0 }), orderAfter(3, { kind: "down", at: 2 }), orderAfter(3, { kind: "remove", at: 3 }), orderAfter(3, { kind: "copy", at: -1 })]).toEqual([undefined, undefined, undefined, undefined]);
  });
});

describe("reorder", () => {
  it("follows a step that moves, in the steps and the agent's text", () => {
    expect(moved("up", 2)).toEqual(["{}", uses(2), uses(0), "Use {{steps.1.output.text}} and {{steps.0.output.text}}."]);
  });
  it("comes back to where it was when the move is undone", () => {
    const there = reorder(STEPS, PROMPT, orderAfter(3, { kind: "down", at: 0 }) ?? []);
    expect(reorder(there.steps, there.prompt, orderAfter(3, { kind: "up", at: 1 }) ?? [])).toEqual({ steps: STEPS, prompt: PROMPT });
  });
  it("copies a step after itself; what used it goes on using the first", () => {
    expect(moved("copy", 1)).toEqual(["{}", uses(0), uses(0), uses(1), "Use {{steps.3.output.text}} and {{steps.0.output.text}}."]);
  });
  it("never lets a removed step's place be taken by another, and a run finds nothing there", () => {
    const [a, b, prompt] = moved("remove", 0);
    expect([a, b, prompt]).toEqual([uses("removed"), uses(0), "Use {{steps.1.output.text}} and {{steps.removed.output.text}}."]);
    expect(render(a ?? "", { steps: [{ output: { text: "x" } }] })).toBe('{"text":""}');
  });
  it("leaves the text of a step alone when nothing in it changes, readable or not", () => {
    const odd = '{ "a" :1,\n"b": "{{steps.0.output}}" ';
    expect(reorder([{ input: "{}" }, { input: odd }], "", [0, 1, 1]).steps[1]?.input).toBe(odd);
  });
  it("rewrites what a Bot is sent", () => {
    const bot = { botId: "b", extra: { note: "{{steps.0.output.text}}" } };
    expect(reorder([{ input: "{}" }, { input: "{}" }, { input: "{}", bot }], "", [1, 0, 2]).steps[2]?.bot).toEqual({ botId: "b", extra: { note: "{{steps.1.output.text}}" } });
  });

  it("keeps a step's list and its condition pointing at the same step", () => {
    const steps = [{ input: "{}" }, { input: "{}" }, { input: '{"t":"{{item.name}}"}', each: "{{steps.1.output.files}}", when: { value: "{{steps.1.output.count}}", is: "some" } }];
    const moved = reorder(steps, "", [1, 0, 2]).steps[2];
    expect(moved).toMatchObject({ each: "{{steps.0.output.files}}", when: { value: "{{steps.0.output.count}}", is: "some" }, input: '{"t":"{{item.name}}"}' });
  });
});
