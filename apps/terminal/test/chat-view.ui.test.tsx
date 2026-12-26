// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { ChatView, claudeMissing } from "../src/ChatView";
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

it("offers the agent's own numbered choices, reads its own record when the host has one, and formats replies", async () => {
  vi.useFakeTimers();
  const type = vi.fn();
  const record = [
    { type: "user", message: { role: "user", content: "fix the tests" } },
    { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Two **changes**:\n\n- one\n- two" }, { type: "tool_use", id: "t1", name: "Bash", input: { command: "npm test" } }] } },
  ].map((l) => JSON.stringify(l)).join("\n");
  await act(async () => {
    render(<ChatView agent={agent} ended={false} style={{}} onTerminal={() => {}}
      source={{ read: () => "⏺ from the screen\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. Yes, and don't ask again\n   3. No, tell Claude what to do (esc)\n", type, transcript: async () => record }} />, document.body);
  });
  await act(async () => { await vi.advanceTimersByTimeAsync(50); });
  // The record wins over the screen, and the reply is formatted.
  expect(document.querySelector(".chat-bubble")?.textContent).toBe("fix the tests");
  expect(document.querySelector(".chat-text strong")?.textContent).toBe("changes");
  expect(document.querySelectorAll(".chat-text li").length).toBe(2);
  expect(document.body.textContent).not.toContain("from the screen");
  // A step with nothing to show is a plain row, not one that opens to nothing.
  expect(document.querySelector(".chat-tool summary")).toBeNull();
  expect(document.querySelector(".chat-tool .chat-toolname")?.textContent).toContain("Bash(npm test)");

  const buttons = [...document.querySelectorAll(".chat-ask button")] as HTMLButtonElement[];
  expect(buttons.map((b) => b.textContent)).toEqual(["Yes", "Yes, and don’t ask again".replace("’", "'"), "No, tell Claude what to do", "See it in the terminal"]);
  await act(async () => { buttons[1].click(); });
  expect(type).toHaveBeenCalledWith("2");
});

it("does not show the numbered choices as something the person said", async () => {
  await act(async () => {
    render(<ChatView agent={agent} ended={false} style={{}} onTerminal={() => {}}
      source={{ read: () => "> deploy it\n\n⏺ Bash(npm run deploy)\n\nDo you want to proceed?\n❯ 1. Yes\n  2. No\n", type: () => {} }} />, document.body);
  });
  expect([...document.querySelectorAll(".chat-bubble")].map((b) => b.textContent)).toEqual(["deploy it"]);
  expect([...document.querySelectorAll(".chat-ask button")].map((b) => b.textContent)).toEqual(["Yes", "No", "See it in the terminal"]);
});

it("copies a reply, and Up in an empty box brings back the last message", async () => {
  const writeText = vi.fn(async (_text: string) => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  await act(async () => {
    render(<ChatView agent={agent} ended={false} style={{}} onTerminal={() => {}} source={{ read: () => "> fix the tests\n\n⏺ Done, all green.\n", type: () => {} }} />, document.body);
  });
  await act(async () => { (document.querySelector('[aria-label="Copy this reply"]') as HTMLButtonElement).click(); });
  expect(writeText).toHaveBeenCalledWith("Done, all green.");
  const box = document.querySelector("textarea") as HTMLTextAreaElement;
  await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true })); });
  expect(box.value).toBe("fix the tests");
});

const startButton = () => [...document.querySelectorAll<HTMLButtonElement>(".chat-start button")].map((b) => b.textContent);
it("starts Claude Code from an empty chat, and says when it is not installed", async () => {
  vi.useFakeTimers();
  const type = vi.fn();
  let screen = "me@home:~$ ";
  const source = { read: () => screen, type };
  await act(async () => { render(<ChatView agent={null} ended={false} style={{}} onTerminal={() => {}} source={source} />, document.body); });
  expect(startButton()).toEqual(["Start Claude Code"]);
  await act(async () => { document.querySelector<HTMLButtonElement>(".chat-start button")?.click(); });
  expect(type).toHaveBeenCalledWith("claude\r");
  expect(startButton()).toEqual(["Starting Claude Code…"]);
  screen = "me@home:~$ claude\nbash: claude: command not found\nme@home:~$ ";
  await act(async () => { await vi.advanceTimersByTimeAsync(400); });
  expect(document.querySelector(".chat-empty p")?.textContent).toContain("not installed");
  expect(startButton()).toEqual(["Try again", "See it in the terminal"]);
});

it("does not type into a command that is still running", async () => {
  await act(async () => { render(<ChatView agent={null} ended={false} busy style={{}} onTerminal={() => {}} source={{ read: () => "", type: () => {} }} />, document.body); });
  expect(startButton()).toEqual([]);
  expect(document.querySelector(".chat-empty p")?.textContent).toContain("A command is running");
});

it.each([
  ["bash: claude: command not found", true], ["zsh: command not found: claude", true], ["fish: Unknown command: claude", true],
  ["'claude' is not recognized as an internal or external command,", true], ["claude : The term 'claude' is not recognized as the name of a cmdlet", true],
  ["npm: command not found", false], ["Welcome to Claude Code", false],
])("reads %j as missing: %s", (line, missing) => { expect(claudeMissing(`$ claude\n${line}\n$ `)).toBe(missing); });
