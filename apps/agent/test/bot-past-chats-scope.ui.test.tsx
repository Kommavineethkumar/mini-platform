// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { BotPastChatSummary, Conversation } from "../src/core/types";
import { PastChats } from "../src/ui/bots/PastChats";
import type { Controller, UiState } from "../src/ui/controller";

it("does not carry a delete review across profiles with matching archived chat IDs", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const chat = (title: string): BotPastChatSummary => ({ id: "archived", title, filedAt: 1, startedAt: 1, endedAt: 2, messages: 1, runs: 0 });
  const s = { botPast: { first: [chat("First conversation")], second: [chat("Second conversation")] } } as unknown as UiState;
  const c = { loadBotPastChats: vi.fn(async () => {}), deleteBotPastChat: vi.fn(async () => {}) };
  const show = (id: string) => act(() => {
    const conv = { id, title: id } as Conversation;
    render(<PastChats c={c as unknown as Controller} s={s} conv={conv} />, root);
  });
  const deleteRow = (title: string) => {
    const button = root.querySelector<HTMLButtonElement>(`[aria-label="Delete ${title}"]`);
    if (!button) throw new Error(`Missing delete button for ${title}`);
    return button;
  };
  const confirm = () => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Delete chat");
  try {
    await show("first");
    await act(() => { deleteRow("First conversation").click(); });
    expect(confirm()).toBeDefined();
    await show("second");
    expect(confirm()).toBeUndefined();
    expect(c.deleteBotPastChat).not.toHaveBeenCalled();
    await act(() => { deleteRow("Second conversation").click(); });
    const confirmation = confirm();
    if (!confirmation) throw new Error("Missing delete confirmation for the second conversation");
    await act(async () => { confirmation.click(); });
    expect(c.deleteBotPastChat).toHaveBeenCalledExactlyOnceWith("second", "archived");
  } finally {
    render(null, root);
    root.remove();
  }
});
