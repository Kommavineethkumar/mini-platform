// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { ChatView } from "../src/ChatView";
import { parseAgent } from "../src/agents";

afterEach(() => { render(null, document.body); vi.useRealTimers(); });

const agent = parseAgent({ id: "claude", status: "waiting", reason: "permission", rich: true });

it("draws the session as a conversation and types a reply into the same shell", async () => {
  vi.useFakeTimers();
  const type = vi.fn();
  const onTerminal = vi.fn();
  await act(async () => {
    render(<ChatView agent={agent} ended={false} style={{}} onTerminal={onTerminal}
      source={{ read: () => "> fix the tests\n\n⏺ I will run them first.\n\n⏺ Bash(npm test)\n  ⎿  2 passed\n", type }} />, document.body);
  });
  expect(document.querySelector(".chat-bubble")?.textContent).toBe("fix the tests");
  expect(document.querySelector(".chat-text")?.textContent).toContain("I will run them first.");
  expect(document.querySelector(".chat-tool summary")?.textContent).toContain("Bash(npm test)");

  const box = document.querySelector("textarea") as HTMLTextAreaElement;
  expect(box.getAttribute("aria-label")).toBe("Message Claude Code");
  await act(async () => { box.value = "go on"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); vi.advanceTimersByTime(100); });
  expect(type.mock.calls.map((c) => c[0])).toEqual(["go on", "\r"]);

  // A permission question can be answered here, or looked at in the terminal.
  const buttons = [...document.querySelectorAll(".chat-ask button")] as HTMLButtonElement[];
  expect(buttons.map((b) => b.textContent)).toEqual(["Allow", "Don’t allow", "See it in the terminal"]);
  await act(async () => { buttons[2].click(); });
  expect(onTerminal).toHaveBeenCalled();
});
