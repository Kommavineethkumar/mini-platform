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
