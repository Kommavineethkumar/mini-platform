// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { HeartbeatSheet } from "../src/ui/Heartbeat";

it("starts a bot responsibility in read-only mode with its chat selected", async () => {
  vi.spyOn(mini, "call").mockResolvedValue({ conversations: [{ id: "conv_scout", title: "Scout", bot: true }, { id: "conv_chat", title: "Chat", bot: false }] });
  const root = document.createElement("div");
  document.body.append(root);
  await act(() => render(<HeartbeatSheet bot presetChat="conv_scout" onClose={() => {}} onSaved={() => {}} />, root));
  const picker = root.querySelector<HTMLSelectElement>('select[aria-label="Bot / Chat selector"]');
  expect(picker?.value).toBe("conv_scout");
  expect([...picker!.querySelectorAll("optgroup")].map((g) => g.label)).toEqual(["Bots", "Chats"]);
  const mode = [...document.querySelectorAll("select")].find((s) => [...s.options].some((o) => o.value === "read"));
  expect(mode?.value).toBe("read");
  await act(() => render(null, root));
  root.remove();
  vi.restoreAllMocks();
});

it.each([
  { conversationId: "new_bot", title: "Scout", bot: true },
  { conversation: { id: "new_bot", title: "Scout" } },
])("selects a bot created with response %o", async (response) => {
  let created = false;
  vi.spyOn(mini, "call").mockImplementation(async (name) => {
    if (name === "agent.bot.create.v1") { created = true; return response; }
    return { conversations: created ? [{ id: "new_bot", title: "Scout", bot: true }] : [] };
  });
  const root = document.createElement("div"); document.body.append(root);
  await act(() => render(<HeartbeatSheet onClose={() => {}} onSaved={() => {}} />, root));
  const picker = root.querySelector<HTMLSelectElement>('select[aria-label="Bot / Chat selector"]')!;
  await act(() => { picker.value = "+create"; picker.dispatchEvent(new Event("change", { bubbles: true })); });
  const title = [...root.querySelectorAll("input")][1]!;
  await act(() => { title.value = "Scout"; title.dispatchEvent(new Event("input", { bubbles: true })); });
  const create = [...root.querySelectorAll("button")].find((b) => b.textContent === "Create Bot")!;
  await act(async () => { create.click(); await Promise.resolve(); });
  expect(picker.value).toBe("new_bot");
  expect(mini.call).toHaveBeenCalledWith("agent.bot.create.v1", expect.objectContaining({ title: "Scout" }));
  await act(() => render(null, root)); root.remove(); vi.restoreAllMocks();
});

it("prefills a heartbeat from a blueprint", async () => {
  vi.spyOn(mini, "call").mockResolvedValue({ conversations: [{ id: "scout", title: "Scout", bot: true }] });
  const root = document.createElement("div"); document.body.append(root);
  await act(() => render(<HeartbeatSheet presetChat="scout" initialLabel="Daily report" initialPrompt="Check the build" initialSchedule="Every 30m" onClose={() => {}} onSaved={() => {}} />, root));
  expect(root.querySelector<HTMLSelectElement>('select[aria-label="Bot / Chat selector"]')?.value).toBe("scout");
  expect([...root.querySelectorAll("input")].map((e) => e.value)).toContain("Daily report");
  expect(root.querySelector("textarea")?.value).toBe("Check the build");
  expect(root.querySelector<HTMLInputElement>('input[type="number"]')?.value).toBe("30");
  await act(() => render(null, root)); root.remove(); vi.restoreAllMocks();
});
