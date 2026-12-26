// @vitest-environment happy-dom
// Pressing Ask more takes its own button away: the keyboard goes to the microphone it started, not to the top of the page.
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { emptyVoiceSession, type VoiceSessionState } from "@mini/sdk/voice-session";
import { readSettings } from "../src/core/settings";
import { createHost } from "../src/platform/host";
import { Main } from "../src/ui/Main";

const row = { id: "h1", text: "When is the launch", at: 1, agent: "done", reply: "Tuesday." };
const voice = vi.hoisted(() => ({ phase: "off", call: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: {
  on: () => () => {}, activities: { onOpen: () => () => {} }, context: { workspace: "local:mine" }, ui: {},
  app: async () => null, cap: async () => [], kv: { get: async () => undefined }, invoke: async () => ({ status: "error" }), actions: { list: async () => [] },
} }));
vi.mock("../src/ui/useVoice", () => ({
  useVoice: () => ({ state: { ...emptyVoiceSession(), engineLabel: "Test", phase: voice.phase, face: voice.phase, history: [row] } as VoiceSessionState, status: { state: "up" }, level: { current: 0 }, call: voice.call }),
}));

it("goes to the microphone", async () => {
  document.hasFocus = () => true;
  voice.call.mockImplementation(async (name: string) => (name === "chats" ? { h1: "c1" } : { sent: true }));
  const current = readSettings({}), host = createHost(mini, () => current);
  vi.spyOn(host, "refreshAgent").mockResolvedValue(true);
  const root = document.createElement("div");
  document.body.append(root);
  const show = () => act(async () => { render(<Main host={host} settings={{ current }} />, root); await new Promise((r) => setTimeout(r, 5)); });
  try {
    await show();
    const button = await vi.waitFor(() => { const b = root.querySelector<HTMLButtonElement>(".ask-more"); if (!b) throw new Error("no button"); return b; });
    await act(async () => { button.focus(); button.click(); });
    expect(voice.call).toHaveBeenCalledWith("more", { id: "h1" });
    voice.phase = "listening";
    await show();
    expect(root.querySelector(".ask-more")).toBeNull();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Stop listening and send");
  } finally { await act(() => render(null, root)); root.remove(); }
});
