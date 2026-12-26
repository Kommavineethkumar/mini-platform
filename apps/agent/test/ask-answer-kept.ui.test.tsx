// @vitest-environment happy-dom
// A question the agent asked: an answer half written is still there after a look at another chat.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Step } from "../src/core/types";
import type { Controller } from "../src/ui/controller";
import { AskCard } from "../src/ui/AskCard";
import { button, labelled, must, type } from "./chatView";

let root: HTMLElement;
let parent: PropertyDescriptor | undefined;
const shell = { postMessage: vi.fn() };
beforeAll(() => { parent = Object.getOwnPropertyDescriptor(window, "parent"); });
beforeEach(() => {
  shell.postMessage.mockClear();
  Object.defineProperty(window, "parent", { value: shell, configurable: true });
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  if (parent) Object.defineProperty(window, "parent", parent);
});

const question = (ask: NonNullable<Step["ask"]>, request = "req_1"): Step => ({
  id: "st1", kind: "tool", action: "agent.ask_user.v1", virtual: "ask", title: "Which day?", status: "waiting", request, ask, startedAt: 1,
});
const view = () => ({ mini: { context: { workspace: "test" }, ui: { openView() {} } }, state: { conv: { id: "conv_1" } } }) as unknown as Controller;
const show = (c: Controller, step: Step) => act(() => render(<AskCard c={c} step={step} />, root));
const leave = () => act(() => render(null, root));
const box = (label = "Your answer") => labelled<HTMLInputElement>(label, root);
const accept = () => act(async () => {
  const { id } = must(shell.postMessage.mock.calls[0]?.[0], "posted answer");
  window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "question.answer.result", re: id, ok: true }, source: shell as never }));
  await Promise.resolve();
});

it("has the words again when the card is back, for that question only, until they are sent", async () => {
  const c = view();
  const step = question({ prompt: "What should the title be?", allowText: true });
  await show(c, step);
  await type(box(), "The plan for Fri");
  await leave();
  await show(c, step);
  expect(box().value).toBe("The plan for Fri");
  expect(button("Send", root).hasAttribute("disabled")).toBe(false);

  await show(c, question({ prompt: "What should the title be?", allowText: true }, "req_2"));
  expect(box().value).toBe("");
  await show(view(), step);
  expect(box().value).toBe("");

  await leave();
  await show(c, step);
  await act(() => button("Send", root).click());
  expect(shell.postMessage.mock.calls[0]?.[0]).toMatchObject({ requestId: "req_1", decision: "answer", text: "The plan for Fri" });
  // The person moved on before the shell said that it took the answer.
  await leave();
  await accept();
  await show(c, step);
  expect(box().value).toBe("");
});

it("keeps the choices picked in several questions, and never words that look like a password", async () => {
  const c = view();
  const step = question({ prompt: "Two things", allowText: true, questions: [
    { id: "day", prompt: "Which day?", choices: [{ id: "tue", label: "Tuesday" }, { id: "wed", label: "Wednesday" }] },
    { id: "who", prompt: "Who comes?", allowText: true },
  ] });
  const chosen = () => [...root.querySelectorAll<HTMLElement>('[aria-pressed="true"], [aria-checked="true"], input:checked')].length;
  await show(c, step);
  await act(() => must([...root.querySelectorAll<HTMLElement>("button, input")].find((el) => el.textContent === "Wednesday" || el.closest("label")?.textContent === "Wednesday"), "Wednesday").click());
  await type(box("Your answer: Who comes?"), "Asha and Ravi");
  expect(chosen()).toBe(1);
  await leave();
  await show(c, step);
  expect(chosen()).toBe(1);
  expect(box("Your answer: Who comes?").value).toBe("Asha and Ravi");
  expect(root.textContent).toContain("2 of 2 answered");

  await type(box("Your answer: Who comes?"), "password: hunter2");
  await leave();
  await show(c, step);
  expect(box("Your answer: Who comes?").value).toBe("");
});
