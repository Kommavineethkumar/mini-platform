// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { AgentCommandsDialog } from "../src/AgentCommandsDialog";

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => render(null, root));

const button = (label: string) => {
  const el = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
  if (!el) throw new Error(`Missing control: ${label}`);
  return el;
};
const field = <T extends Element>(selector: string): T => {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`Missing control: ${selector}`);
  return el;
};
const type = async (text: string) => {
  const input = field<HTMLInputElement>('input[placeholder="^my-agent( |$)"]');
  await act(() => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
};
const pick = async (value: string) => {
  const select = field<HTMLSelectElement>("select");
  await act(() => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
};

it("adds a pattern mapped to a known agent or to none, removes one, and saves the list", async () => {
  const onSave = vi.fn();
  const onClose = vi.fn();
  await act(() => render(<AgentCommandsDialog patterns={[{ pattern: "^old$", agent: null }]} onSave={onSave} onClose={onClose} />, root));
  await type("^bot ");
  await pick("codex");
  await act(() => button("Add").click());
  await type("^helper$");
  await act(() => button("Add").click());
  expect([...document.querySelectorAll(".prow")].map((r) => r.textContent)).toEqual(["^old$Another agentRemove", "^botCodexRemove", "^helper$Another agentRemove"]);
  await act(() => button("Remove").click());
  await act(() => button("Save").click());
  expect(onSave).toHaveBeenCalledWith([{ pattern: "^bot", agent: "codex" }, { pattern: "^helper$", agent: null }]);
  expect(onClose).toHaveBeenCalled();
});

it("says in plain words why a pattern cannot be used, and keeps it out of the list", async () => {
  const onSave = vi.fn();
  await act(() => render(<AgentCommandsDialog patterns={[{ pattern: "^old$", agent: null }]} onSave={onSave} onClose={() => {}} />, root));
  await type("(unclosed");
  await act(() => button("Add").click());
  expect(document.body.textContent).toContain("not a valid regular expression");
  expect(document.querySelectorAll(".prow")).toHaveLength(1);
  await type("^old$");
  expect(document.body.textContent).not.toContain("not a valid regular expression");
  await act(() => button("Add").click());
  expect(document.body.textContent).toContain("This pattern is already in the list.");
  await act(() => button("Cancel").click());
  expect(onSave).not.toHaveBeenCalled();
});
