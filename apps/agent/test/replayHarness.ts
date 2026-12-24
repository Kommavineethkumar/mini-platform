// Shared fixture builders and DOM settle helpers for Agent Replay tests.
import { act } from "preact/test-utils";
import type { ConvItem, FileSnapshot, Run, Step } from "../src/core/types";

export { makeStainStub, must, STAIN_INIT, useStainCardEnv } from "./stainCardHarness";

export const replayUser = (id: string, text: string, at = 1): ConvItem => ({
  kind: "user",
  id,
  text,
  at,
});

export const replayRunItem = (id: string, runId: string, at = 1): ConvItem => ({
  kind: "run",
  id,
  runId,
  at,
});

export const replayTool = (id: string, action: string, o: Partial<Step> = {}): Step => ({
  id,
  kind: "tool",
  action,
  title: `Step ${id}`,
  status: "ok",
  startedAt: 1,
  endedAt: 2,
  ...o,
});

export const replayRun = (id: string, steps: Step[] = [], o: Partial<Run> = {}): Run => ({
  id,
  conversationId: "conv_1",
  title: id,
  prompt: id,
  status: "done",
  startedAt: 1,
  endedAt: 2,
  mode: "ask",
  research: false,
  maxSteps: 25,
  steps,
  segments: [],
  tokens: { inputTokens: 1, outputTokens: 1 },
  grantsUsed: [],
  sources: [],
  origin: "ui",
  ...o,
});

export const replaySnap = (
  path: string,
  before: string | undefined,
  after: string | undefined,
  at: number,
  o: Partial<FileSnapshot> = {},
): FileSnapshot => ({
  action: "editor.write.v1",
  app: "dev.mini.editor",
  path,
  existed: before !== undefined,
  ...(before !== undefined ? { beforeContent: before } : {}),
  ...(after !== undefined ? { afterContent: after } : {}),
  at,
  ...o,
});

export async function replaySettle(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i++) {
    await act(() => new Promise<void>((r) => setTimeout(r, 0)));
  }
}

export async function settleUntil(ready: () => boolean, limit = 60): Promise<void> {
  for (let i = 0; i < limit; i++) {
    if (ready()) return;
    await act(() => new Promise<void>((r) => setTimeout(r, 0)));
  }
}
