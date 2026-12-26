// @vitest-environment happy-dom
// Bot Studio's recovery flows in a real DOM: an older version's dead letters are read only (no unusable actions) until
// the person imports them with an explicit "older versions stopped" acknowledgement; a held trigger key is inspected and
// recovered in place, and an unknown outcome waits for the person's decision; a deleted bot's entries are never shown.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_DEAD_LETTERS } from "../src/core/bot-engine";
import { K } from "../src/core/store";
import type { DeadLetterEntry, Run } from "../src/core/types";
import { BotStudioModal } from "../src/ui/BotStudio";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";

function stub() {
  const data = new Map<string, unknown>();
  const mini = {
    context: { workspace: "test" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: any) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      return { actions: [] };
    },
    capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, data };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  controllers.splice(0).forEach((c) => { c.dispose(); });
  vi.restoreAllMocks();
});

async function setup() {
  const s = stub();
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  await act(async () => { await c.createBot("Scout", "Researcher", "Be brief", { mode: "ask" }); });
  return { c, ...s, id: c.state.conv!.id };
}

function Host({ c }: { c: Controller }) {
  const s = useCtl(c);
  return <BotStudioModal c={c} s={s} />;
}
const settle = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const open = async (c: Controller, id: string) => {
  await act(() => { c.openBotStudio(id, "runs"); });
  await act(() => render(<Host c={c} />, root));
  await settle();
};
const btn = (text: string, within: ParentNode = root) => [...within.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const card = (label: string) => root.querySelector<HTMLElement>(`section[aria-label="${label}"]`)!;
const rows = (label: string) => [...card(label).querySelectorAll<HTMLElement>(".bs-dlq-row")];
const tick = async (box: HTMLInputElement) => { await act(() => { box.checked = true; box.dispatchEvent(new Event("change", { bubbles: true })); }); };
const click = async (b: HTMLButtonElement | undefined, ms = 60) => { expect(b, "button").toBeTruthy(); await act(async () => { b!.click(); await new Promise((r) => setTimeout(r, ms)); }); };

const dl = (id: string, conversationId: string, patch: Partial<DeadLetterEntry> = {}): DeadLetterEntry => ({ id, conversationId, source: "schedule", prompt: `Check ${id}`, error: "timed out", failedAt: 1, attempts: 1, status: "pending", ...patch });

it.each(["same attempt", "replacement attempt"] as const)("checks one exact undelivered retry before allowing another review (%s)", async mode => {
  const { c, id, data } = await setup();
  const a = dl("fixture-a", id, { status: "retrying", failedAt: 2, outcomeUnknown: { at: 12, runId: "run-a", error: "Fixture outcome unknown" } });
  const b = dl("fixture-b", id, { status: "retrying", failedAt: 1, outcomeUnknown: { at: 14, runId: "run-b", error: "Fixture outcome unknown" } });
  const run = (id: string) => ({ id, conversationId: a.conversationId, status: "done", startedAt: 20 }) as Run;
  data.set(K.botDlq, [a, b]);
  await open(c, id);
  const row = (entry: DeadLetterEntry) => {
    const found = rows("Undelivered runs").find(n => n.textContent?.includes(entry.prompt));
    if (!found) throw new Error("Missing fixture row");
    return found;
  };
  const review = (entry: DeadLetterEntry) => {
    const button = btn("Review retry outcome", row(entry));
    if (!button) throw new Error("Missing review control");
    return button;
  };
  let release = (_run: Run) => {};
  const held = new Promise<Run>(resolve => { release = resolve; });
  const inspect = vi.spyOn(c, "inspectDeadLetterRetry").mockReturnValueOnce(held).mockResolvedValue(run("run-b"));
  const reconcile = vi.spyOn(c, "reconcileDeadLetter").mockRejectedValue(new Error("This fixture must not record a decision"));
  const retry = vi.spyOn(c, "retryDeadLetter").mockRejectedValue(new Error("This fixture must not start a retry"));
  try {
    const first = review(a), second = review(b);
    await act(() => { first.click(); first.click(); second.click(); });
    expect(inspect).toHaveBeenCalledExactlyOnceWith(a.id, id, { runId: "run-a", unknownAt: 12 });
    expect(row(a).querySelector('[role="status"]')?.textContent).toContain("Checking this retry’s saved trace");
    expect(row(b).querySelector('[role="status"]')).toBeNull();
    expect(review(b).disabled).toBe(true);
    if (mode === "replacement attempt") {
      const replacement = { ...a, outcomeUnknown: { at: 16, runId: "run-next", error: "Replacement fixture attempt" } };
      await act(() => c.set({ deadLetters: [replacement, b] }));
    }
    await act(async () => { release(run("run-a")); await held; });
    expect(!!row(a).querySelector('[aria-label="Reviewed retry evidence"]')).toBe(mode === "same attempt");
    expect(row(a).querySelector('[role="status"]')).toBeNull();
    expect(row(b).querySelector('[aria-label="Reviewed retry evidence"]')).toBeNull();
    await click(review(b), 0);
    expect(inspect.mock.calls).toEqual([[a.id, id, { runId: "run-a", unknownAt: 12 }], [b.id, id, { runId: "run-b", unknownAt: 14 }]]);
    expect(row(b).querySelector('[aria-label="Reviewed retry evidence"]')).not.toBeNull();
    expect(row(a).querySelector('[aria-label="Reviewed retry evidence"]')).toBeNull();
    expect(reconcile).not.toHaveBeenCalled();
    expect(retry).not.toHaveBeenCalled();
  } finally { release(run("run-a")); }
});

describe("Bot Studio: older version's dead letters", () => {
  it("are read only (no Retry or Discard), and import only after the person confirms older versions stopped", async () => {
    const { c, data, id } = await setup();
    data.set("bot-dlq", [dl("dlq_old", id)]);
    await open(c, id);
    const [row] = rows("Undelivered runs");
    expect(row.dataset.legacy).toBe("true");
    expect(row.textContent).toContain("Older version");
    expect(row.textContent).toContain("Read only");
    expect(btn("Retry now", row)).toBeUndefined();
    expect(btn("Discard", row)).toBeUndefined();

    const group = root.querySelector<HTMLElement>('[role="group"][aria-label="Import older undelivered runs"]')!;
    expect(group.textContent).toContain("every older version of the agent has stopped");
    const importBtn = btn("Import older undelivered runs", group)!;
    expect(importBtn.disabled).toBe(true);
    const spy = vi.spyOn(c, "importLegacyDeadLetters");
    await tick(group.querySelector<HTMLInputElement>('input[type="checkbox"]')!);
    expect(btn("Import older undelivered runs", group)!.disabled).toBe(false);
    await click(btn("Import older undelivered runs", group));
    expect(spy).toHaveBeenCalledWith(true);
    expect(data.get("bot-dlq")).toEqual([]);
    expect((data.get(K.botDlq) as DeadLetterEntry[]).map((e) => e.id)).toEqual(["dlq_old"]);
    // Now it is this version's: actionable, and the import panel is gone.
    const [after] = rows("Undelivered runs");
    expect(after.dataset.legacy).toBeUndefined();
    expect(btn("Retry now", after)).toBeTruthy();
    expect(btn("Discard", after)).toBeTruthy();
    expect(card("Undelivered runs").textContent).toContain("Imported 1.");
    expect(root.querySelector('[aria-label="Import older undelivered runs"]')).toBeNull();
  });

  it("the controller refuses an import without the acknowledgement and writes nothing; a legacy retry is refused plainly", async () => {
    const { c, data, id } = await setup();
    data.set("bot-dlq", [dl("dlq_old", id)]);
    await expect(c.importLegacyDeadLetters(false)).rejects.toMatchObject({ code: "legacy_writers_unconfirmed" });
    expect(data.get("bot-dlq")).toEqual([dl("dlq_old", id)]);
    expect(data.get(K.botDlq)).toBeUndefined();
    await expect(c.retryDeadLetter("dlq_old")).rejects.toThrow("older version of the agent still owns");
  });

  it("a retry finds its entry directly, even past 200 entries kept for other bots", async () => {
    const { c, data, id } = await setup();
    // 200 settled entries of other bots ahead of it in the older value's listing order: the capped list never reaches it.
    data.set(K.botDlq, Array.from({ length: MAX_DEAD_LETTERS }, (_, i) => dl(`dlq_n${i}`, `other${i % 5}`, { status: "resolved" })));
    data.set("bot-dlq", [dl("dlq_old", id)]);
    await expect(c.retryDeadLetter("dlq_old")).rejects.toThrow("older version of the agent still owns"); // found, not "no longer kept"
  });

  it("never shows a deleted bot's entries, from either version", async () => {
    const { c, data, id } = await setup();
    data.set(K.botDlq, [dl("dlq_new", id)]);
    data.set("bot-dlq", [dl("dlq_old", id)]);
    await open(c, id);
    expect(rows("Undelivered runs")).toHaveLength(2);
    // The bot's deletion started (either version writes this tombstone first and never removes it once started).
    data.set(K.outbox(id), { deleted: true, id: "del", started: true });
    await act(async () => { await c.loadDeadLetters(id); });
    expect(root.querySelector('section[aria-label="Undelivered runs"]')).toBeNull();
    await expect(c.retryDeadLetter("dlq_new")).rejects.toThrow("no longer kept");
  });
});

describe("Bot Studio: held trigger keys", () => {
  const old = () => Date.now() - 60 * 60_000;

  it("lists pending keys, recovers one Mini can prove, and says when a firing may still be starting", async () => {
    const { c, data, id } = await setup();
    data.set(K.botIdem(id), [
      { key: "evt_fresh", at: Date.now(), fireId: "fire_f", source: "webhook" },
      { key: "evt_orphan", at: old(), fireId: "fire_o", source: "webhook" },
    ]);
    await open(c, id);
    expect(rows("Held trigger keys").map((r) => r.dataset.key)).toEqual(["evt_orphan", "evt_fresh"]);
    expect(rows("Held trigger keys")[0].textContent).toContain("its firing has not started a run");

    await click(btn("Recover", rows("Held trigger keys")[1]));
    expect(card("Held trigger keys").textContent).toContain("may still be starting");
    expect(rows("Held trigger keys")).toHaveLength(2);

    await click(btn("Recover", rows("Held trigger keys")[0]));
    expect(card("Held trigger keys").textContent).toContain("Given back: nothing ran");
    expect(rows("Held trigger keys").map((r) => r.dataset.key)).toEqual(["evt_fresh"]);
  });

  it("an unknown outcome waits for the person's decision, enabled only once they say they checked", async () => {
    const { c, data, id } = await setup();
    data.set(K.botIdem(id), [{ key: "evt_ran", at: old(), fireId: "fire_r", runId: "run_gone", source: "webhook" }]);
    await open(c, id);
    const spy = vi.spyOn(c, "recoverHeldKey");
    await click(btn("Recover", rows("Held trigger keys")[0]));
    expect(spy).toHaveBeenLastCalledWith(id, "evt_ran", undefined);
    expect(card("Held trigger keys").textContent).toContain("what it did is unknown");
    // Marked unknown in storage, and the row now asks for the decision.
    expect((data.get(K.botIdem(id)) as { unknownSince?: number }[])[0].unknownSince).toEqual(expect.any(Number));
    const row = rows("Held trigger keys")[0];
    expect(btn("Recover", row)).toBeUndefined();
    expect(btn("It ran", row)!.disabled).toBe(true);
    expect(btn("Let it run again", row)!.disabled).toBe(true);
    await tick(row.querySelector<HTMLInputElement>('input[type="checkbox"]')!);
    await click(btn("It ran", rows("Held trigger keys")[0]));
    expect(spy).toHaveBeenLastCalledWith(id, "evt_ran", "ran", expect.any(String));
    expect(card("Held trigger keys").textContent).toContain("Kept as fired");
    expect(rows("Held trigger keys")).toHaveLength(0);
    expect((data.get(K.botIdem(id)) as { key: string; result?: { reason?: string } }[])[0]).toMatchObject({ key: "evt_ran", result: { reason: "recovered", runId: "run_gone" } });
  });

  it.each(["It ran", "Let it run again"] as const)("refuses an earlier firing's %s decision for a replacement key", async action => {
    const { c, data, id } = await setup();
    const original = { key: "same-event", at: old(), fireId: "first-firing", runId: "first-run", source: "webhook", unknownSince: old() + 10 };
    data.set(K.botIdem(id), [original]);
    await open(c, id);
    const first = rows("Held trigger keys")[0];
    await tick(first.querySelector<HTMLInputElement>('input[type="checkbox"]')!);
    const decision = btn(action, first);
    expect(decision?.disabled).toBe(false);
    const replacement = { ...original, at: original.at + 100, fireId: "second-firing", runId: "second-run" };
    data.set(K.botIdem(id), [replacement]);
    await click(decision);
    expect(data.get(K.botIdem(id))).toEqual([replacement]);
    expect(card("Held trigger keys").textContent).toContain("This firing changed.");
    const refreshed = rows("Held trigger keys")[0];
    expect(refreshed.textContent).toContain("what its firing did is unknown");
    expect(refreshed.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(false);
    expect(btn(action, refreshed)?.disabled).toBe(true);
  });

  it("a key whose run still holds the bot is left alone, pointing to the bot's recovery", async () => {
    const { c, data, id } = await setup();
    data.set(K.botIdem(id), [{ key: "evt_held", at: old(), fireId: "fire_h", runId: "run_live", source: "webhook" }]);
    data.set(K.lock(id), { id: "run_live", at: Date.now() });
    await open(c, id);
    await click(btn("Recover", rows("Held trigger keys")[0]));
    expect(card("Held trigger keys").textContent).toContain("Recover the bot first");
    expect((data.get(K.botIdem(id)) as { unknownSince?: number }[])[0]).not.toHaveProperty("unknownSince");
  });
});
