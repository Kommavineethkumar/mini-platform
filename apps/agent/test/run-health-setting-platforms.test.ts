// @vitest-environment node
// The platform's reading of the person's run-health switch, on each platform: `false` is the only off, and seeing it off raises
// the clear floor in the platform's own store, so a run that ended while the switch was off is never stamped later.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { runTurn } from "../src/core/loop";
import { FLOOR_KEY, backfillStamps, runHealthSettingOf, runStampKey } from "../src/core/run-health-store";
import { AgentStore } from "../src/core/store";
import type { AgentPlatform, Run } from "../src/core/types";
import { createUiPlatform } from "../src/platform/ui";
import { createWorkerPlatform } from "../src/platform/worker";
import { FakePlatform, done, opts, text } from "./fake";

const NOW = 5_000_000;

type Harness = { platform: AgentPlatform; kv: Map<string, unknown>; setting: (value: unknown) => void; reportChats: (value: unknown) => void; failWrites: () => void };

/** The host's `storage.kv` capability over a map, the way both platforms reach their store. */
function hostKv() {
  const kv = new Map<string, unknown>();
  let broken = false;
  const copy = (v: unknown) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const cap = async (name: string, op: string, args: Record<string, unknown> = {}) => {
    if (name !== "storage.kv") throw Object.assign(new Error(`unexpected ${name}/${op}`), { code: "not_found" });
    if (op === "get") return { value: copy(kv.get(args.key as string)) };
    if (broken) throw new Error("disk full");
    if (op === "set") return void kv.set(args.key as string, copy(args.value));
    if (op === "delete") return void kv.delete(args.key as string);
    if (op === "compareExchange") {
      const exp = args.expected as { present: boolean; value?: unknown }, rep = args.replacement as { present: boolean; value?: unknown };
      if (JSON.stringify(kv.get(args.key as string)) !== JSON.stringify(exp.present ? exp.value : undefined)) return { swapped: false };
      if (rep.present) kv.set(args.key as string, copy(rep.value)); else kv.delete(args.key as string);
      return { swapped: true };
    }
    throw Object.assign(new Error(`unexpected ${name}/${op}`), { code: "not_found" });
  };
  return { kv, cap, break: () => { broken = true; } };
}

function workerHarness(): Harness {
  const host = hostKv();
  const settings: Record<string, unknown> = {};
  const ctx = { actor: { kind: "app", appId: "dev.mini.agent" }, context: { workspace: "local:ws_1" }, settings, log() {}, cap: host.cap };
  return {
    platform: createWorkerPlatform(ctx as never), kv: host.kv, failWrites: host.break,
    setting: (value) => { if (value === undefined) delete settings.runHealth; else settings.runHealth = value; },
    reportChats: (value) => { if (value === undefined) delete settings.reportIssueChats; else settings.reportIssueChats = value; },
  };
}

function uiHarness(): Harness {
  const host = hostKv();
  const settings: Record<string, unknown> = {};
  const mini = {
    context: { workspace: "local:ws_1" }, settings, cap: host.cap,
    kv: {
      get: async (key: string) => ((await host.cap("storage.kv", "get", { key })) as { value?: unknown }).value,
      set: (key: string, value: unknown) => host.cap("storage.kv", "set", { key, value }),
      delete: (key: string) => host.cap("storage.kv", "delete", { key }),
    },
  } as unknown as Mini;
  return {
    platform: createUiPlatform({ mini, token: "tok", hostUrl: "http://host/", onEvent: () => {}, onBudget: async () => "stop" }),
    kv: host.kv, failWrites: host.break,
    setting: (value) => { if (value === undefined) delete settings.runHealth; else settings.runHealth = value; },
    reportChats: (value) => { if (value === undefined) delete settings.reportIssueChats; else settings.reportIssueChats = value; },
  };
}

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); });
afterEach(() => { vi.useRealTimers(); });

describe.each([["worker", workerHarness], ["view", uiHarness]])("the %s platform's runHealthSetting", (_name, build) => {
  it("gives false for an off switch and records the floor at the clock", async () => {
    const h = build();
    h.setting(false);
    expect(await h.platform.runHealthSetting?.()).toBe(false);
    expect(h.kv.get(FLOOR_KEY)).toBe(NOW);
  });

  it.each([[true, true], [undefined, undefined]])("gives %s for %s and records no floor", async (value, expected) => {
    const h = build();
    h.setting(value);
    expect(await h.platform.runHealthSetting?.()).toBe(expected);
    expect(h.kv.has(FLOOR_KEY)).toBe(false);
  });

  it("still gives false when the store rejects the floor write", async () => {
    const h = build();
    h.setting(false);
    h.failWrites();
    expect(await h.platform.runHealthSetting?.()).toBe(false);
    expect(h.kv.has(FLOOR_KEY)).toBe(false);
  });
});

describe.each([["worker", workerHarness], ["view", uiHarness]])("the %s platform's selfReportScope", (_name, build) => {
  it.each([
    ["nothing set", undefined, undefined, "bots"],
    ["chats on", undefined, true, "all"],
    ["run health off", false, undefined, "off"],
    ["run health off, chats on", false, true, "off"],
    ["chats given as a string", undefined, "yes", "bots"],
  ])("resolves %s", async (_label, runHealth, chats, expected) => {
    const h = build();
    h.setting(runHealth);
    h.reportChats(chats);
    expect(await h.platform.selfReportScope?.()).toBe(expected);
  });

  it("reads the settings lazily, at each call", async () => {
    const h = build();
    expect(await h.platform.selfReportScope?.()).toBe("bots");
    h.reportChats(true);
    expect(await h.platform.selfReportScope?.()).toBe("all");
  });
});

describe("a run that ends while the switch is off", () => {
  const stampKeys = (p: FakePlatform) => [...p.store.data.keys()].filter((k) => k.startsWith("runstamp:") || k.startsWith("rh:") && k !== FLOOR_KEY);

  it("is not stamped at settle, and not stamped by a sweep after the switch is turned on; a later run is", async () => {
    let setting: boolean | undefined = false;
    const p: FakePlatform & Pick<AgentPlatform, "runHealthSetting"> = new FakePlatform({ script: [[text("ok"), done()]] });
    p.runHealthSetting = () => runHealthSettingOf(setting, p.store, () => p.now());
    const r = await runTurn(p, { text: "x", options: opts() });
    expect(stampKeys(p)).toEqual([]);
    const floor = p.store.data.get(FLOOR_KEY) as number;
    expect(floor).toBeGreaterThanOrEqual(r.run.startedAt);

    setting = true;
    const store = new AgentStore(p.store);
    const later: Run = { ...r.run, id: "later", startedAt: floor + 100, endedAt: floor + 200 };
    await store.saveRun(later);
    const out = await backfillStamps(store, p.store, { now: () => floor + 1_000 });
    expect(out.stamped).toBe(1);
    expect(p.store.data.has(runStampKey(r.run.id))).toBe(false);
    expect(p.store.data.has(runStampKey("later"))).toBe(true);
  });
});
