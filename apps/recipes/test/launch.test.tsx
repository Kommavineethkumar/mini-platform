// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { App } from "../src/ui/App";

vi.mock("../src/ui/parts", async (load) => {
  const actual = await load<typeof import("../src/ui/parts")>();
  return { ...actual, useData: () => ({ recipes: [], routines: [], actions: [], installed: new Set(), error: null, routineError: null, refresh: async () => {} }) };
});

afterEach(() => vi.restoreAllMocks());
it("opens the blueprint from initial view parameters", async () => {
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "test", slot: "full-page", params: { conversationId: "scout", label: "Release", prompt: "Check release", schedule: "Daily 08:30" } });
  vi.spyOn(mini, "on").mockReturnValue(() => {});
  vi.spyOn(mini.kv, "set").mockResolvedValue();
  const oldUi = Object.getOwnPropertyDescriptor(mini, "ui")!;
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {} } });
  vi.spyOn(mini, "call").mockResolvedValue({ conversations: [{ id: "scout", title: "Scout", bot: true }] });
  const root = document.createElement("div"); document.body.append(root);
  await act(() => render(<App />, root));
  expect(root.querySelector<HTMLSelectElement>('select[aria-label="Bot / Chat selector"]')?.value).toBe("scout");
  expect(root.querySelector("textarea")?.value).toBe("Check release");
  expect([...root.querySelectorAll("input")].map((i) => i.value)).toEqual(expect.arrayContaining(["Release", "08:30"]));
  await act(() => render(null, root)); root.remove();
  Object.defineProperty(mini, "ui", oldUi);
});
