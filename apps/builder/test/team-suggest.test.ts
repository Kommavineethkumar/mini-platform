// @vitest-environment happy-dom
// The way from a shared app to Builder, where a change to it is suggested: what the page sends, and what Builder reads of it.
import { expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { SUGGEST_INTENT, suggestParam } from "../src/core/handoff";
import { installedHost } from "../src/core/installedRuntime";

it("reads the app from Mini's word alone", () => {
  const from = "dev.asha.habits-1a2b3c";
  expect(suggestParam({ intent: SUGGEST_INTENT, data: { from: "dev.other.app" }, from })).toBe(from);
  for (const bad of [null, {}, { intent: SUGGEST_INTENT }, { intent: SUGGEST_INTENT, from: "../x" }, { intent: "share.text", from }, { from }]) expect(suggestParam(bad)).toBeNull();
  expect(manifest.intents).toContainEqual({ intent: SUGGEST_INTENT, title: "Suggest a change in Builder", view: "main" });
});

it("asks Mini to open Builder, with nothing of the app in it, and says in words why it did not", async () => {
  const shell = { postMessage: vi.fn() };
  vi.stubGlobal("parent", shell);
  const host = installedHost();
  const tell = (data: Record<string, unknown>) => window.dispatchEvent(new MessageEvent("message", { source: shell as never, data: { mini: 1, ...data } }));
  tell({ type: "init", hostUrl: "http://127.0.0.1:7561", token: "app-token-1", context: { workspace: "ws_1" }, app: { id: "dev.asha.habits-1a2b3c" } });
  const bridge = await host.bridge();
  const sent = () => shell.postMessage.mock.calls.map((c) => c[0] as Record<string, unknown>).filter((m) => m.type === "intent.send");
  const answered = async (r: Record<string, unknown>) => {
    const before = sent().length, asked = bridge?.suggest?.();
    await vi.waitFor(() => expect(sent()).toHaveLength(before + 1));
    tell({ type: "intent.result", re: sent().at(-1)?.id, ...r });
    return asked;
  };
  await answered({ ok: true, status: "opened" });
  expect(sent()[0]).toEqual({ mini: 1, type: "intent.send", id: expect.any(String), intent: SUGGEST_INTENT, data: {}, choose: false });
  await answered({ ok: false, status: "cancelled" });
  await expect(answered({ ok: false, status: "none", error: { message: "No installed app handles this." } })).rejects.toThrow("Builder is not on in this Mini");
  await expect(answered({ ok: false, status: "error" })).rejects.toThrow("Builder did not open. Try again.");
  vi.unstubAllGlobals();
});
