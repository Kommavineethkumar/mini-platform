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
  const input = field<HTMLInputElement>('input[placeholder="my-agent"]');
  await act(() => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
};
const pick = async (value: string) => {
  const select = field<HTMLSelectElement>("select");
  await act(() => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
};

it("adds a pattern mapped to a known agent or to none, removes one, and saves the list", async () => {
  const onSave = vi.fn();
  const onClose = vi.fn();
  await act(() => render(<AgentCommandsDialog patterns={[{ pattern: "old", agent: null }]} onSave={onSave} onClose={onClose} />, root));
  await type("bot ");
  await pick("codex");
  await act(() => button("Add").click());
  await type("helper");
  await act(() => button("Add").click());
  expect([...document.querySelectorAll(".prow")].map((r) => r.textContent)).toEqual(["oldAnother agentRemove", "botCodexRemove", "helperAnother agentRemove"]);
  await act(() => button("Remove").click());
  await act(() => button("Save").click());
  expect(onSave).toHaveBeenCalledWith([{ pattern: "bot", agent: "codex" }, { pattern: "helper", agent: null }]);
  expect(onClose).toHaveBeenCalled();
});

it("says in plain words why a pattern cannot be used, and keeps it out of the list", async () => {
  const onSave = vi.fn();
  await act(() => render(<AgentCommandsDialog patterns={[{ pattern: "old", agent: null }]} onSave={onSave} onClose={() => {}} />, root));
  await type("[unclosed");
  await act(() => button("Add").click());
  expect(document.body.textContent).toContain("without a closing ]");
  expect(document.querySelectorAll(".prow")).toHaveLength(1);
  await type("old");
  expect(document.body.textContent).not.toContain("without a closing ]");
  await act(() => button("Add").click());
  expect(document.body.textContent).toContain("This pattern is already in the list.");
  await act(() => button("Cancel").click());
  expect(onSave).not.toHaveBeenCalled();
});

it("includes a just-added command and saves at most once", async () => {
  const onSave = vi.fn();
  const onClose = vi.fn();
  await act(() => render(<AgentCommandsDialog patterns={[]} onSave={onSave} onClose={onClose} />, root));
  await type("old draft");
  const input = field<HTMLInputElement>('input[placeholder="my-agent"]');
  const kind = field<HTMLSelectElement>("select");
  const save = button("Save");
  await act(() => {
    input.value = "new-agent";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    kind.value = "codex";
    kind.dispatchEvent(new Event("change", { bubbles: true }));
    button("Add").click();
    save.click();
    save.click();
  });
  expect(onSave).toHaveBeenCalledExactlyOnceWith([{ pattern: "new-agent", agent: "codex" }]);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("ignores an old Save after canceling agent command edits", async () => {
  const onSave = vi.fn();
  const onClose = vi.fn();
  await act(() => render(<AgentCommandsDialog patterns={[]} onSave={onSave} onClose={onClose} />, root));
  await type("new-agent");
  await act(() => button("Add").click());
  const save = button("Save");
  await act(() => { button("Cancel").click(); save.click(); });
  expect(onSave).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("waits for finished composition before adding or saving an agent command", async () => {
  const onSave = vi.fn();
  const onClose = vi.fn();
  await act(() => render(<AgentCommandsDialog patterns={[]} onSave={onSave} onClose={onClose} />, root));
  const input = field<HTMLInputElement>('input[placeholder="my-agent"]');
  const form = field<HTMLFormElement>(".agadd");
  const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  await pick("codex");
  await type("agent");
  const save = button("Save");
  await act(() => {
    input.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    input.value = "agent-par";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    submit();
    save.click();
  });
  expect(document.querySelectorAll(".prow")).toHaveLength(0);
  expect(onSave).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  await act(() => {
    input.value = "agent-finished";
    input.dispatchEvent(new Event("compositionend", { bubbles: true }));
    submit();
  });
  expect(document.querySelector(".prow")?.textContent).toContain("agent-finished");
  await act(() => button("Save").click());
  expect(onSave).toHaveBeenCalledExactlyOnceWith([{ pattern: "agent-finished", agent: "codex" }]);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("the title is Agent commands", async () => {
  await act(() => render(<AgentCommandsDialog patterns={[]} onSave={() => {}} onClose={() => {}} />, root));
  expect(document.body.textContent).toContain("Agent commands");
  expect(document.body.textContent).not.toContain("Also treat these commands as agents");
});

it("Matching rules is closed until the pattern contains * or ?", async () => {
  await act(() => render(<AgentCommandsDialog patterns={[]} onSave={() => {}} onClose={() => {}} />, root));
  const rules = button("Matching rules");
  const sentence = () => [...document.querySelectorAll("p.muted")].find((p) => p.textContent?.startsWith("Use * for any text"));
  expect(rules.getAttribute("aria-expanded")).toBe("false");
  expect(sentence()?.closest("[hidden]")).toBeTruthy();
  await type("my-agent");
  expect(rules.getAttribute("aria-expanded")).toBe("false");
  await type("my-agent*");
  expect(rules.getAttribute("aria-expanded")).toBe("true");
  expect(sentence()?.closest("[hidden]")).toBeNull();
  await act(() => rules.click());
  expect(rules.getAttribute("aria-expanded")).toBe("false");
  await type("my-agent*x");
  expect(rules.getAttribute("aria-expanded")).toBe("false");
  await act(() => rules.click());
  expect(sentence()?.textContent).toBe("Use * for any text and ? for any one character; the pattern then has to match the whole command.");
});

it("the field is labelled Command starts with", async () => {
  await act(() => render(<AgentCommandsDialog patterns={[]} onSave={() => {}} onClose={() => {}} />, root));
  const input = field<HTMLInputElement>('input[placeholder="my-agent"]');
  expect(input.closest("label")?.firstElementChild?.textContent).toBe("Command starts with");
});
