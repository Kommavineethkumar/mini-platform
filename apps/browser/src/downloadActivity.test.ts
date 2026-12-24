// A long download in the island: nothing for a quick one, then how far it is, Cancel, and how it ended; no file or site is named.
import { parseActivityCall } from "@mini/sdk/activities";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Download } from "./core/downloads";
import { SHOW_AFTER_MS, endedWords, followDownloads } from "./downloadActivity";

const row = (id: string, o: Partial<Download> = {}): Download => ({ id, name: "divorce-papers.pdf", url: "https://lawyer.example/x", state: "started", startedAt: Date.now(), wvId: "w1", downloadId: `e-${id}`, ...o });

function setup() {
  const calls: Record<string, unknown>[] = [], on: Record<string, (e: { id: string; action: string }) => void> = {};
  const hook = (name: string) => (fn: (e: never) => unknown) => { on[name] = fn as never; return () => { delete on[name]; }; };
  const host = {
    activities: {
      start: vi.fn(async (s: object) => { calls.push({ op: "start", ...s }); return {} as never; }),
      update: vi.fn(async (id: string, p: object) => { calls.push({ op: "update", id, ...p }); }),
      end: vi.fn(async (id: string, o?: object) => { calls.push({ op: "end", id, ...o }); }),
      onAction: hook("action"), onOpen: hook("open"), onDismiss: hook("dismiss"),
    },
    cancel: vi.fn(), open: vi.fn(), shown: vi.fn(),
  };
  const f = followDownloads(host as never, "downloads.a");
  return { calls, host, f, press: (name: string, action = "", id = "downloads.a") => on[name]?.({ id, action }) };
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("downloads in the island", () => {
  it("says nothing of a download that is over in five seconds", async () => {
    const t = setup(), d = row("a");
    t.f.see([d]);
    await pass(SHOW_AFTER_MS - 1);
    t.f.see([{ ...d, state: "completed" }]);
    await pass(20_000);
    expect(t.calls).toEqual([]);
    expect(t.host.shown).not.toHaveBeenCalled();
  });

  it("shows how far a longer one is, at most once a second, and that it finished", async () => {
    const t = setup(), d = row("a", { totalBytes: 200_000_000, receivedBytes: 20_000_000 });
    t.f.see([d]);
    await pass(SHOW_AFTER_MS);
    expect(t.calls).toMatchObject([{ op: "start", id: "downloads.a", kind: "download", title: "Downloading a file", subtitle: "20 MB of 200 MB", progress: 0.1, actions: [{ id: "cancel", label: "Cancel" }] }]);
    expect(t.host.shown).toHaveBeenLastCalledWith(true);
    for (let n = 1; n <= 50; n++) { t.f.see([{ ...d, receivedBytes: 20_000_000 + n * 1_000_000 }]); await pass(20); }
    expect(t.calls).toHaveLength(2);
    expect(t.calls[1]).toMatchObject({ op: "update", progress: expect.closeTo(0.34, 1) });
    t.f.see([{ ...d, state: "completed" }]);
    await pass(5_000);
    expect(t.calls).toHaveLength(3);
    expect(t.calls[2]).toEqual({ op: "end", id: "downloads.a", final: { title: "Download finished", icon: "check", tint: "ok" } });
    expect(t.host.shown).toHaveBeenLastCalledWith(false);
    // PRIVACY: neither the file nor where it is from. And the host takes every call.
    expect(JSON.stringify(t.calls)).not.toMatch(/divorce|lawyer/);
    for (const c of t.calls) expect(parseActivityCall(c)).toMatchObject({ ok: true, ignored: [] });
  });

  it("counts several as one entry without Cancel, and says how many did not finish", async () => {
    const t = setup(), a = row("a"), b = row("b", { receivedBytes: 3_000_000 });
    t.f.see([a, b]);
    await pass(SHOW_AFTER_MS);
    expect(t.calls[0]).toMatchObject({ title: "Downloading 2 files", subtitle: "3 MB so far" });
    expect(t.calls[0]).not.toHaveProperty("actions");
    expect(t.calls[0]).not.toHaveProperty("progress");
    t.press("action", "cancel");
    expect(t.host.cancel).not.toHaveBeenCalled();
    t.f.see([{ ...a, state: "failed" }, b]);
    await pass(1_000);
    expect(t.calls.at(-1)).toMatchObject({ op: "update", title: "Downloading a file", actions: [{ id: "cancel" }] });
    t.f.see([{ ...a, state: "failed" }, { ...b, state: "completed" }]);
    await pass(0);
    expect(t.calls.at(-1)).toMatchObject({ op: "end", final: { title: "1 of 2 downloads did not finish", subtitle: "Open Browser to see why", tint: "warn" }, dismissAfterMs: 15_000 });
  });

  it("Cancel stops the one download, a press opens the list, and a closed entry stays closed", async () => {
    const t = setup(), d = row("a");
    t.f.see([d]);
    await pass(SHOW_AFTER_MS);
    t.press("action", "cancel", "downloads.other");
    expect(t.host.cancel).not.toHaveBeenCalled();
    t.press("action", "cancel");
    expect(t.host.cancel).toHaveBeenCalledWith("a");
    t.press("open");
    expect(t.host.open).toHaveBeenCalledTimes(1);
    t.press("dismiss");
    await pass(120_000);
    expect(t.calls).toHaveLength(1);
    t.f.see([{ ...d, state: "cancelled" }]);
    await pass(0);
    expect(t.calls.slice(1)).toEqual([{ op: "end", id: "downloads.a", dismissAfterMs: 0 }]);
    expect(endedWords([{ ...d, state: "cancelled" }]).title).toBe("Download cancelled");
  });

  it("keeps an entry with no numbers from looking out of date while it runs, and takes it away with the view", async () => {
    const t = setup();
    t.f.see([row("a")]);
    await pass(SHOW_AFTER_MS + 120_000);
    const last = t.calls.at(-1) as { staleAt: number };
    expect(t.calls.length).toBeLessThan(8);
    expect(last.staleAt).toBeGreaterThan(Date.now());
    t.f.stop();
    await pass(0);
    expect(t.calls.at(-1)).toEqual({ op: "end", id: "downloads.a", dismissAfterMs: 0 });
  });
});
