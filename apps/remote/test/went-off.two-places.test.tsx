/** @vitest-environment happy-dom */
// A reminder that came is on the phone and on the computer at once, and is answered on either. The computer here keeps reminders by the
// real rules (apps/platform/src/reminders.ts) on a small stand-in for the host's timer and storage.
import { isDeepStrictEqual } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { WorkerCtx } from "@mini/sdk/worker";
import { doneOf, doneReminder, fireReminder, moveReminder, remindersOf, removeReminder, restoreReminder, setReminder, waitingOf } from "../../platform/src/reminders";
import { emptySnapshot } from "../src/model";
import type { RemoteCommandResult, RemoteLiveActivity } from "../src/protocol";
import type { RemoteCtl } from "../src/ui/state";
import { SetTimer } from "../src/ui/RunningNow";
import { WentOff, useWentOff } from "../src/ui/WentOff";

const T0 = Date.parse("2026-03-01T10:00:00Z"), MIN = 60_000, ABOUT = { app: "dev.mini.notes", params: { note: "n1" } };

function computer() {
  const kv = new Map<string, unknown>(), rows = new Map<string, Record<string, unknown>>();
  const cap = async (capability: string, op: string, a: Record<string, unknown>): Promise<unknown> => {
    if (capability === "notify") return {};
    if (capability === "storage.kv") {
      if (op === "get") return { value: structuredClone(kv.get(String(a.key)) ?? null) };
      if (op === "compareExchange") {
        const key = String(a.key), was = a.expected as { present: boolean; value?: unknown }, next = a.replacement as { present: boolean; value?: unknown };
        const swapped = was.present ? kv.has(key) && isDeepStrictEqual(kv.get(key), was.value) : !kv.has(key);
        if (swapped) { if (next.present) kv.set(key, structuredClone(next.value)); else kv.delete(key); }
        return { swapped };
      }
      if (op === "set") kv.set(String(a.key), structuredClone(a.value)); else kv.delete(String(a.key));
      return {};
    }
    if (op === "list") return { schedules: [...rows.values()] };
    if (op === "remove") return { removed: rows.delete(String(a.id)) };
    const schedule = { id: a.id, action: a.action, input: a.input, nextAt: null };
    rows.set(String(a.id), schedule);
    return { schedule };
  };
  const ctx = { actor: { kind: "user" }, cap } as unknown as WorkerCtx, own = { actor: { kind: "app", appId: "dev.mini.platform" }, cap } as unknown as WorkerCtx;
  const does: Record<string, (input: never) => Promise<unknown>> = {
    "platform.reminder.list.v1": async () => ({ reminders: await remindersOf(ctx), came: await waitingOf(ctx), done: await doneOf(ctx) }),
    "platform.reminder.set.v1": (i) => setReminder(ctx, i), "platform.reminder.move.v1": (i) => moveReminder(ctx, i),
    "platform.reminder.done.v1": (i) => doneReminder(ctx, i), "platform.reminder.restore.v1": (i) => restoreReminder(ctx, i),
    "platform.reminder.remove.v1": (i) => removeReminder(ctx, i),
  };
  const send = vi.fn(async (cmd: { action: string; input: never }): Promise<RemoteCommandResult> => {
    try { return { ok: true, status: "ok", output: await does[cmd.action]!(cmd.input) }; } catch (e) { return { ok: false, error: { code: String((e as { code?: unknown }).code), message: (e as Error).message } }; }
  });
  return { ctx, own, send, does };
}

const roots: HTMLElement[] = [];
beforeEach(() => { vi.useFakeTimers({ now: T0 }); });
afterEach(() => { for (const r of roots.splice(0)) { render(null, r); r.remove(); } vi.useRealTimers(); });

/** A paired phone that shows what came, or with `set` the list of what is set. */
function phone(c: ReturnType<typeof computer>, id: string, title: string, set = false) {
  const empty = emptySnapshot(), a: RemoteLiveActivity = { key: `core.timer/${id}`, appId: "core.timer", appName: "Timer", id, kind: "timer", title, endsAt: T0 + MIN };
  const apps = [{ id: "dev.mini.platform", name: "Platform tools", actions: Object.keys(c.does).map((x) => ({ id: x })) }], say = vi.fn();
  const ctl = { snapshot: { ...empty, apps, shell: { ...empty.shell, activities: [a] } }, settings: { showTopbarActivities: true }, feedback: {}, visible: true, conn: "live", haptic: vi.fn(), say, send: c.send } as unknown as RemoteCtl;
  const Card = () => (set ? <SetTimer ctl={ctl} onClose={() => {}} /> : <WentOff ctl={ctl} went={useWentOff(ctl, true)} />);
  const root = document.createElement("div");
  document.body.append(root); roots.push(root);
  act(() => { render(<Card />, root); });
  return { root, say, press: async (label: string) => { await act(async () => { [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)!.click(); await vi.advanceTimersByTimeAsync(5); }); } };
}
/** Its time comes, on the computer and on the phones that are open. */
async function comes(c: ReturnType<typeof computer>, id: string) {
  await act(async () => { await vi.advanceTimersByTimeAsync(MIN); });
  await fireReminder(c.own, { id });
}

describe("a reminder answered on the phone", () => {
  it("put off, it still opens what it is about, and it does not wait on the computer as well", async () => {
    const c = computer();
    await setReminder(c.ctx, { id: "r1", text: "Call Ada", at: new Date(T0 + MIN).toISOString(), about: ABOUT, keep: true });
    const p = phone(c, "r1", "Call Ada");
    await comes(c, "r1");
    expect(await waitingOf(c.ctx)).toHaveLength(1);
    await p.press("Again in 10 min");
    expect(await waitingOf(c.ctx)).toEqual([]);
    expect(await remindersOf(c.ctx)).toEqual([expect.objectContaining({ id: "r1", text: "Call Ada", about: ABOUT, keep: true, nextAt: Date.now() - 5 + 10 * MIN })]);
    expect(p.root.textContent).toBe("");
  });

  it("put off after it was marked as done on the computer, it comes again with what it is about, and stands in Done no more", async () => {
    const c = computer();
    await setReminder(c.ctx, { id: "r1", text: "Call Ada", at: new Date(T0 + MIN).toISOString(), about: ABOUT });
    const p = phone(c, "r1", "Call Ada");
    await comes(c, "r1");
    await doneReminder(c.ctx, { id: "r1" });
    await p.press("In 1 hour");
    expect(await remindersOf(c.ctx)).toEqual([expect.objectContaining({ id: "r1", about: ABOUT })]);
    expect(await doneOf(c.ctx)).toEqual([]);
  });

  it("done on the phone is done on the computer", async () => {
    const c = computer();
    await setReminder(c.ctx, { id: "r1", text: "Call Ada", at: new Date(T0 + MIN).toISOString(), about: ABOUT, keep: true });
    const p = phone(c, "r1", "Call Ada");
    await comes(c, "r1");
    await p.press("Done");
    expect(await waitingOf(c.ctx)).toEqual([]);
    expect(await doneOf(c.ctx)).toEqual([expect.objectContaining({ id: "r1", text: "Call Ada" })]);
  });

  it("done on two phones and the computer, one that repeats does not miss its next time", async () => {
    const c = computer();
    await setReminder(c.ctx, { id: "r1", text: "Water plants", every: "1d", starts: new Date(T0 + MIN).toISOString() });
    const [one, two] = [phone(c, "r1", "Water plants"), phone(c, "r1", "Water plants")];
    await comes(c, "r1");
    await one.press("Done");
    const next = await remindersOf(c.ctx);
    await two.press("Done");
    expect(await remindersOf(c.ctx)).toEqual(next);
    expect(await doneOf(c.ctx)).toHaveLength(1);
  });

  it("done on the computer, its card is gone when the phone is looked at again; one that still waits stays", async () => {
    const c = computer(), when = new Date(T0 + MIN).toISOString();
    for (const [id, text] of [["r1", "Call Ada"], ["r2", "Buy milk"]] as const) await setReminder(c.ctx, { id, text, at: when });
    const one = phone(c, "r1", "Call Ada"), two = phone(c, "r2", "Buy milk");
    await comes(c, "r1");
    await fireReminder(c.own, { id: "r2" });
    await doneReminder(c.ctx, { id: "r1" });
    const look = () => act(async () => { document.dispatchEvent(new Event("visibilitychange")); await vi.advanceTimersByTimeAsync(5); });
    await look();
    expect(one.root.textContent).toContain("Call Ada"); // it came just now: the computer may not have written it down yet
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    await look();
    expect([one.root.textContent, two.root.querySelector(".went-t")?.textContent]).toEqual(["", "Buy milk"]);
  });

  it("says so when the computer cannot be reached, and leaves the card to be pressed again", async () => {
    const c = computer();
    await setReminder(c.ctx, { id: "r1", text: "Call Ada", at: new Date(T0 + MIN).toISOString(), about: ABOUT });
    const p = phone(c, "r1", "Call Ada");
    await comes(c, "r1");
    c.send.mockResolvedValueOnce({ ok: false, error: { code: "network_error", message: "Can't reach your computer." } });
    await p.press("Again in 10 min");
    expect(p.root.textContent).toContain("Call Ada");
    await p.press("Again in 10 min");
    expect(await remindersOf(c.ctx)).toEqual([expect.objectContaining({ id: "r1", about: ABOUT })]);
    expect(p.root.textContent).toBe("");
  });
});

describe("a reminder taken off on the phone", () => {
  it("is put back exactly as it was on the computer, one that was moved this once and is kept until done included", async () => {
    const c = computer();
    await setReminder(c.ctx, { id: "r1", text: "Water plants", every: "7d", starts: new Date(T0 + 60 * MIN).toISOString(), about: ABOUT, keep: true });
    await moveReminder(c.ctx, { id: "r1", to: "soon" });
    const was = await remindersOf(c.ctx), p = phone(c, "other", "Tea", true);
    await act(async () => { await vi.advanceTimersByTimeAsync(5); });
    await p.press("Take off");
    expect(await remindersOf(c.ctx)).toEqual([]);
    await p.press("Put back");
    expect(await remindersOf(c.ctx)).toEqual(was);
  });
});
