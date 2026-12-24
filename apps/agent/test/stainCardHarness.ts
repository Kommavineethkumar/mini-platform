// Shared DOM + mock-host harness for Agent Stain card and swap UI tests.
// Replaces per-file copies of `must`, `data`, `stub`, `init`, `root`, `controllers`, and lifecycle hooks.
import { must } from "@mini/kit/src/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, vi } from "vitest";
import type { Controller } from "../src/ui/controller";

export { must };

export const STAIN_INIT = {
  settings: {},
  token: "fake",
  hostUrl: "http://invalid",
  app: { id: "dev.mini.agent", version: "1" },
  view: { id: "main", instance: "i", slot: "pane" },
  context: { workspace: "test" },
  theme: "light",
} as never;

export interface KvCompareExchangeArg {
  key: string;
  expected: { present: boolean; value?: unknown };
  replacement: { present: boolean; value?: unknown };
}

/** Standard in-memory `storage.kv` `compareExchange` capability handler used across Stain tests. */
export function compareExchangeCap(data: Map<string, unknown>) {
  return async (cap: string, op: string, arg?: unknown): Promise<unknown> => {
    if (cap !== "storage.kv" || op !== "compareExchange") return { actions: [] };
    const a = arg as KvCompareExchangeArg;
    const expected = a.expected.present ? a.expected.value : undefined;
    if (JSON.stringify(data.get(a.key)) !== JSON.stringify(expected)) return { swapped: false };
    if (a.replacement.present) data.set(a.key, structuredClone(a.replacement.value));
    else data.delete(a.key);
    return { swapped: true };
  };
}

/** Collect visible text plus `title`, `aria-label`, `aria-valuetext`, and `placeholder` attributes under `el`. */
export function everythingIn(el: ParentNode): string {
  const parts = [(el as HTMLElement).textContent ?? ""];
  for (const n of el.querySelectorAll<HTMLElement>("*")) {
    for (const a of ["title", "aria-label", "aria-valuetext", "placeholder"]) {
      const v = n.getAttribute(a);
      if (v) parts.push(v);
    }
  }
  return parts.join("\n");
}

function makeStub(
  data: Map<string, unknown>,
  settings: Record<string, unknown>,
  cas = false,
) {
  return {
    data,
    context: { workspace: "test" },
    settings,
    on: () => () => undefined,
    kv: {
      get: async (k: string) => data.get(k),
      set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)),
      delete: async (k: string) => void data.delete(k),
    },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: cas
      ? compareExchangeCap(data)
      : async (..._args: unknown[]): Promise<unknown> => ({ actions: [] }),
    capStream: async function* () {
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    },
    actions: { list: async (): Promise<unknown[]> => [] },
    activity: { list: async (): Promise<unknown[]> => [] },
    ui: {
      setTitle(..._args: unknown[]) {},
      island(..._args: unknown[]) {},
      toast(..._args: unknown[]) {},
      openView(..._args: unknown[]) {},
    },
    invoke: async (..._args: unknown[]): Promise<unknown> => ({ status: "ok", output: {} }),
    async updateSettings(patch: Record<string, unknown>) {
      Object.assign(settings, patch);
      return settings;
    },
  };
}

export type StainHostStub = ReturnType<typeof makeStub>;

/** Create a standalone Stain mock host with an isolated `data` map and optional `storage.kv` compare-and-swap. */
export function makeStainStub(
  settings: Record<string, unknown> = {},
  data = new Map<string, unknown>(),
  cas = true,
): StainHostStub {
  return makeStub(data, settings, cas);
}

export interface StainCardEnv {
  readonly root: HTMLElement;
  readonly data: Map<string, unknown>;
  readonly controllers: Controller[];
  readonly init: typeof STAIN_INIT;
  stub: (settings: Record<string, unknown>) => StainHostStub;
}

/** Registers `beforeEach`/`afterEach` for Stain UI tests and returns mutable handles for the active test. */
export function useStainCardEnv(): StainCardEnv {
  let root!: HTMLElement;
  const data = new Map<string, unknown>();
  const controllers: Controller[] = [];

  beforeEach(() => {
    root = document.createElement("div");
    document.body.append(root);
    localStorage.clear();
    data.clear();
  });

  afterEach(async () => {
    vi.useRealTimers();
    await act(() => render(null, root));
    root.remove();
    for (const c of controllers.splice(0)) c.dispose();
    vi.restoreAllMocks();
  });

  return {
    get root() {
      return root;
    },
    get data() {
      return data;
    },
    controllers,
    init: STAIN_INIT,
    stub: (settings) => makeStub(data, settings),
  };
}
