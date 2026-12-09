// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { createHost } from "../src/platform/host";
import { DEFAULTS } from "../src/core/settings";
import type { Mini } from "@mini/sdk";

it("stops a run by its id only (without one the Agent would stop whichever run is newest)", async () => {
  const invoke = vi.fn().mockResolvedValue({ status: "ok", output: { cancelled: true } });
  const host = createHost({ invoke } as unknown as Mini, () => DEFAULTS);
  await host.platform.cancelRun!("run_7");
  expect(invoke).toHaveBeenCalledWith("agent.run.cancel.v1", { task: "run_7" });
  await host.platform.cancelRun!("");
  expect(invoke).toHaveBeenCalledTimes(1);
  invoke.mockResolvedValueOnce({ status: "denied", error: { code: "denied", message: "no" } });
  await expect(host.platform.cancelRun!("run_8")).rejects.toThrow("could not be stopped");
});

it("lists bots with the look the Agent gives each, and reads an older list without one", async () => {
  const invoke = vi.fn().mockResolvedValue({ status: "ok", output: { bots: [
    { id: "a", title: "Scout", tagline: "Reads mail", look: { seed: "s1", hue: 210, glyph: "S", picture: true } },
    { id: "b", title: "Old" },
  ] } });
  const host = createHost({ invoke } as unknown as Mini, () => DEFAULTS);
  expect(await host.platform.bots?.()).toEqual([
    { id: "a", title: "Scout", look: { seed: "s1", hue: 210, glyph: "S", picture: true } },
    { id: "b", title: "Old" },
  ]);
  expect(invoke).toHaveBeenCalledWith("agent.bots.list.v1", { limit: 100 });
});

it("discovers only active bot conversations from an Agent without the bot list", async () => {
  const invoke = vi.fn().mockImplementation(async (action: string) => action === "agent.bots.list.v1"
    ? { status: "error", error: { code: "not_found", message: "no" } }
    : { status: "ok", output: { conversations: [
    { id: "active", title: "Scout", bot: true },
    { id: "archived", title: "Old", bot: true, archived: true },
    { id: "chat", title: "Chat", bot: false },
  ] } });
  const host = createHost({ invoke } as unknown as Mini, () => DEFAULTS);
  expect(await host.platform.bots!()).toEqual([{ id: "active", title: "Scout" }]);
  expect(invoke).toHaveBeenCalledWith("agent.conversations.list.v1", { limit: 100 });
});

it("does not ask a missing Agent for bots (the host would answer 404)", async () => {
  const invoke = vi.fn();
  const list = vi.fn().mockResolvedValue([{ id: "voice.speak.v1" }]);
  const host = createHost({ invoke, actions: { list } } as unknown as Mini, () => DEFAULTS);
  await expect(host.platform.bots!()).rejects.toThrow("not installed");
  expect(invoke).not.toHaveBeenCalled();
  list.mockResolvedValue([{ id: "agent.ask.v1" }]); // installed later: the next look finds it
  invoke.mockResolvedValue({ status: "ok", output: { conversations: [{ id: "a", title: "Scout", bot: true }] } });
  expect(await host.platform.bots!()).toEqual([{ id: "a", title: "Scout" }]);
});

const PNG = "data:image/png;base64,iVBORw0KGgo=";

it("reads a picture only for bots that have one, asking the Agent with the bot's id", async () => {
  const invoke = vi.fn().mockImplementation(async (action: string) =>
    action === "agent.bot.picture.v1" ? { status: "ok", output: { picture: PNG } } : { status: "ok", output: { bots: [] } });
  const host = createHost({ invoke } as unknown as Mini, () => DEFAULTS);
  const bots = [
    { id: "a", title: "Scout", look: { seed: "s1", picture: true as const } },
    { id: "b", title: "Plain", look: { seed: "s2" } },
    { id: "c", title: "Old" },
  ];
  expect(await host.platform.botPictures?.(bots)).toEqual({ a: PNG });
  expect(invoke).toHaveBeenCalledWith("agent.bot.picture.v1", { botId: "a" });
  expect(invoke.mock.calls.filter((c) => c[0] === "agent.bot.picture.v1")).toHaveLength(1);
  // Already read: not asked for again.
  invoke.mockClear();
  expect(await host.platform.botPictures?.(bots, { a: PNG })).toEqual({ a: PNG });
  expect(invoke).not.toHaveBeenCalled();
});

it("leaves a bot out when its picture cannot be read or is not a picture", async () => {
  const answers: Record<string, unknown> = { a: { status: "error", error: { code: "x", message: "no" } }, b: { status: "ok", output: { picture: "https://example.com/x.png" } } };
  const invoke = vi.fn().mockImplementation(async (_a: string, input: { botId: string }) => {
    if (input.botId === "c") throw new Error("down");
    return answers[input.botId];
  });
  const host = createHost({ invoke } as unknown as Mini, () => DEFAULTS);
  const bots = ["a", "b", "c"].map((id) => ({ id, title: id, look: { seed: id, picture: true as const } }));
  expect(await host.platform.botPictures?.(bots)).toEqual({});
});

it("hands marked words to the Agent pane the shell named, through the same panel open (Talk and point)", () => {
  const openView = vi.fn();
  const host = createHost({ invoke: vi.fn(), ui: { openView } } as unknown as Mini, () => DEFAULTS);
  host.platform.handOff({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel", instance: "ag1", params: { prompt: "this [1]", send: true, source: "voice" } });
  expect(openView).toHaveBeenLastCalledWith({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel", instance: "ag1", params: { prompt: "this [1]", send: true, source: "voice" } });
  host.platform.handOff({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel", params: { prompt: "hi", send: true, source: "voice" } });
  expect(openView.mock.lastCall?.[0]).not.toHaveProperty("instance");
});
