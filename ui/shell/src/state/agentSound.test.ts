// @vitest-environment happy-dom
// The finished-agent chime: only when the person turned it on, once per run that ends, and never for a run that was already done.
import { beforeEach, expect, it, vi } from "vitest";
import type { ShellApp } from "../api/client";
import { apps, eventTaps, islands } from "./store";

const chime = vi.hoisted(() => vi.fn());
const settings = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock("./agentChime", () => ({ playChime: chime }));
vi.mock("../api/client", async (orig) => ({ ...(await orig<typeof import("../api/client")>()), api: { coreSettings: vi.fn(async () => settings.value) } }));

import { FINISHED_SOUND_KEY, finishedSound, wireAgentAttention } from "./agentAttention";

const agent = { id: "dev.mini.agent", enabled: true, manifest: { id: "dev.mini.agent", name: "Mini Agent", category: "agent", views: [] } } as unknown as ShellApp;
const island = (kind: string, at: number) => ({ "dev.mini.agent": { appId: "dev.mini.agent", kind, text: "", at } }) as never;
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => { chime.mockClear(); });

it("chimes once for a run that ends, only while the setting is on", async () => {
  settings.value = { [FINISHED_SOUND_KEY]: true };
  apps.value = [agent];
  islands.value = island("working", 1);
  wireAgentAttention();
  await settle();
  expect(finishedSound.value).toBe(true);

  islands.value = island("done", 2);
  expect(chime).toHaveBeenCalledTimes(1);
  islands.value = island("done", 3);
  expect(chime).toHaveBeenCalledTimes(1);

  // Turned off in Settings (the host says so with settings.changed): the next run is silent.
  settings.value = { [FINISHED_SOUND_KEY]: false };
  for (const tap of eventTaps) tap({ type: "settings.changed", keys: [FINISHED_SOUND_KEY] } as never);
  await settle();
  expect(finishedSound.value).toBe(false);
  islands.value = island("working", 4);
  islands.value = island("done", 5);
  expect(chime).toHaveBeenCalledTimes(1);
});
