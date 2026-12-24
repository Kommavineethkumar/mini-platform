// @vitest-environment happy-dom
// A finished agent run raises one notice, except on a call: there the answer is spoken, and the notice would lie over Hang up.
import { afterEach, expect, it } from "vitest";
import { finishedRuns, wireAgentAttention } from "./agentAttention";
import { apps, islands, toasts } from "./store";
import { VOICE_OFF } from "./talkPoint";
import { voiceLive } from "./talkPointLive";

const AGENT = "dev.mini.agent";
const run = (kind: "working" | "done", text: string, at: number) => { islands.value = { [AGENT]: { appId: AGENT, kind, text, at } } as never; };
afterEach(() => { islands.value = {}; toasts.value = []; voiceLive.value = VOICE_OFF; finishedRuns.value = []; });

it("says a run finished, and stays quiet on a call while the inbox keeps it", () => {
  apps.value = [{ id: AGENT, enabled: true, scope: { kind: "local" }, manifest: { name: "Agent", category: "agent", capabilities: [], views: [] } }] as never;
  wireAgentAttention();
  run("working", "Sum up", 1);
  run("done", "Sum up · done", 2);
  expect(toasts.value.map((t) => t.text)).toEqual(["Agent finished: Sum up · done"]);
  toasts.value = [];
  voiceLive.value = { listening: false, open: true, n: 1, call: true };
  run("working", "What is next?", 3);
  run("done", "What is next? · done", 4);
  expect(toasts.value).toEqual([]);
  expect(finishedRuns.value[0]?.text).toBe("What is next? · done");
});
