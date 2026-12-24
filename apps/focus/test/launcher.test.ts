// "Start a focus block" and "Show my focus timer" in Mini's launcher: the manifest's commands, and what the screen offers.
import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { checkLauncherScreen, launcherActionAllowed, launcherCommandsOf, type LauncherAction, type LauncherDetailScreen, type LauncherItem } from "@mini/types/launcher";
import manifest from "../manifest.json";
import worker from "../src/worker";

function fake(kind = "user", store = new Map<string, unknown>()) {
  const ctx = { actor: { kind }, context: { workspace: "local:one" }, settings: {}, log() {}, async cap(cap: string, op: string, a: { key: string; value?: unknown; expected?: { value?: unknown }; replacement?: { value: unknown } }) {
    if (cap !== "storage.kv") return {};
    if (op === "get") return { value: store.get(a.key) ?? null };
    if (op === "compareExchange") { store.set(a.key, a.replacement?.value); return { swapped: true }; }
    store.set(a.key, a.value);
    return {};
  } } as unknown as WorkerCtx;
  return { ctx, store };
}
const screen = async (ctx: WorkerCtx) => {
  const s = await worker["focus.launcher.timer.v1"]({}, ctx) as LauncherDetailScreen & { items?: LauncherItem[] };
  expect(checkLauncherScreen(s)).toBeNull();
  const actions: LauncherAction[] = [...(s.actions ?? []), ...(s.items ?? []).flatMap((i) => i.actions ?? [])];
  for (const a of actions) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
  return s;
};
const words = (s: LauncherDetailScreen) => s.actions?.map((a) => a.title);

describe("Focus in the launcher", () => {
  it("declares a start and the timer, and every length it offers is one Focus takes", () => {
    const commands = launcherCommandsOf(manifest);
    expect(commands.map((c) => [c.id, c.mode, c.action])).toEqual([["start", "run", "focus.session.start.v1"], ["timer", "screen", "focus.launcher.timer.v1"]]);
    const { minimum, maximum } = manifest.actions.find((a) => a.id === "focus.session.start.v1")!.input.properties.minutes as { minimum: number; maximum: number };
    const lengths = commands[0]?.arguments?.[1]?.options ?? [];
    expect(lengths.length).toBeGreaterThan(0);
    for (const o of lengths) expect(Number(o.value) >= minimum && Number(o.value) <= maximum, o.value).toBe(true);
  });

  it("offers the saved lengths, then pause, resume and finish while a block is on", async () => {
    const { ctx } = fake();
    const idle = await screen(ctx);
    expect(idle.items?.map((i) => i.title)).toEqual(["15 minutes", "25 minutes", "50 minutes", "60 minutes"]);
    const start = idle.items?.[1]?.actions?.[0];
    if (start?.do !== "run") throw new Error("the first action must start a block");
    await worker["focus.session.start.v1"](start.input ?? {}, ctx);
    const on = await screen(ctx);
    expect(on).toMatchObject({ screen: "detail", refreshEvery: 30, heading: "25 min left", facts: [{ label: "Working on", value: "Deep block" }, { label: "Length", value: "25 min" }, { label: "Finished today", value: "0" }] });
    expect(words(on)).toEqual(["Pause focus block", "Add 5 minutes", "Finish now", "Open Focus", "Stop without keeping it"]);
    await worker["focus.session.pause.v1"]({}, ctx);
    const paused = await screen(ctx);
    expect(words(paused)?.[0]).toBe("Resume focus block");
    expect(paused.refreshEvery).toBeUndefined();
    await worker["focus.session.complete.v1"]({}, ctx);
    expect((await screen(ctx)).items).toHaveLength(4);
  });

  it("changes nothing by looking, and tells no agent what the block is about", async () => {
    const { ctx, store } = fake();
    await worker["focus.session.start.v1"]({ title: "Secret plan", minutes: 15 }, ctx);
    const before = JSON.stringify([...store]);
    expect(JSON.stringify(await screen(ctx))).toContain("Secret plan");
    expect(JSON.stringify(await screen(fake("agent", store).ctx))).not.toContain("Secret plan");
    expect(JSON.stringify([...store])).toBe(before);
  });
});
