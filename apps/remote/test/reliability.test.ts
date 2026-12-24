// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import {
  createLinkSource,
  type LinkEnv,
  type SourceListener,
} from "../src/client";
import { coerceForm, initialValues, schemaFields } from "../src/model";
import { snapshot } from "./fixtures";
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
function fixture(status = 200, extra: Partial<LinkEnv> = {}) {
  const storage = new Map([
    [
      "mini.remote.client.session",
      JSON.stringify({ clientToken: "token", deviceId: "phone" }),
    ],
  ]);
  const fetch = vi.fn(
    async () =>
      new Response(
        JSON.stringify(
          status === 200
            ? {
                snapshot: snapshot({ hostOnline: false, snapshotAgeMs: 60000 }),
              }
            : { error: { message: "Session ended" } },
        ),
        { status },
      ),
  );
  const env = {
    fetch,
    location: { pathname: "/remote/session", hash: "", search: "" },
    ...extra,
    storage: [
      {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => {
          storage.set(key, value);
        },
        removeItem: (key: string) => {
          storage.delete(key);
        },
      },
    ],
  } satisfies LinkEnv;
  const source = createLinkSource(
    { apiBase: "/session", sessionId: "session", via: "relay" },
    env,
  );
  const listener = {
    snapshot: vi.fn(),
    state: vi.fn(),
  } satisfies SourceListener;
  return { fetch, source, listener, storage };
}
class FakeEvents {
  static instances: FakeEvents[] = [];
  readyState = 0;
  onopen: ((e: unknown) => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  listeners = new Map<string, (e: { data: string }) => void>();
  constructor(_url: string) { FakeEvents.instances.push(this); }
  addEventListener(type: string, cb: (e: { data: string }) => void) { this.listeners.set(type, cb); }
  close() { this.readyState = 2; }
  open() { this.readyState = 1; this.onopen?.({}); }
  emit(type: string, data: unknown) { this.listeners.get(type)?.({ data: JSON.stringify(data) }); }
  fail() { this.onerror?.({}); }
}
it("limits healthy stream polling while recovering missed snapshots", async () => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0.5);
  FakeEvents.instances = [];
  const f = fixture(200, { EventSource: FakeEvents, document });
  const stop = f.source.start(f.listener);
  await vi.advanceTimersByTimeAsync(0);
  FakeEvents.instances[0]!.open();
  await vi.advanceTimersByTimeAsync(0);
  const initial = f.fetch.mock.calls.length;
  const missed = snapshot({}, { activeAppId: "missed-update" });
  f.fetch.mockImplementation(async () => new Response(JSON.stringify({ snapshot: missed })));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(f.fetch.mock.calls.length - initial).toBe(2);
  expect(f.listener.snapshot).toHaveBeenLastCalledWith(expect.objectContaining({ shell: expect.objectContaining({ activeAppId: "missed-update" }) }));
  stop();
});
it("suspends in the background and resyncs and reconnects on return", async () => {
  vi.useFakeTimers();
  let visibility: DocumentVisibilityState = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  FakeEvents.instances = [];
  const f = fixture(200, { EventSource: FakeEvents, document });
  const stop = f.source.start(f.listener);
  await vi.advanceTimersByTimeAsync(0);
  const first = FakeEvents.instances[0]!;
  first.open();
  await vi.advanceTimersByTimeAsync(0);
  visibility = "hidden";
  document.dispatchEvent(new Event("visibilitychange"));
  expect(first.readyState).toBe(2);
  const count = f.fetch.mock.calls.length;
  await vi.advanceTimersByTimeAsync(120_000);
  expect(f.fetch).toHaveBeenCalledTimes(count);
  const fresh = snapshot({}, { activeAppId: "after-resume" });
  f.fetch.mockImplementation(async () => new Response(JSON.stringify({ snapshot: fresh })));
  visibility = "visible";
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(0);
  expect(FakeEvents.instances).toHaveLength(2);
  expect(f.listener.snapshot).toHaveBeenLastCalledWith(expect.objectContaining({ shell: expect.objectContaining({ activeAppId: "after-resume" }) }));
  stop();
  visibility = "hidden";
  document.dispatchEvent(new Event("visibilitychange"));
  visibility = "visible";
  document.dispatchEvent(new Event("visibilitychange"));
  expect(FakeEvents.instances).toHaveLength(2);
});
it("reconnects after stream errors and ignores stale HTTP snapshots", async () => {
  vi.useFakeTimers();
  FakeEvents.instances = [];
  const f = fixture(200, { EventSource: FakeEvents, document });
  const stop = f.source.start(f.listener);
  await vi.advanceTimersByTimeAsync(0);
  const first = FakeEvents.instances[0]!;
  let resolveOld!: (response: Response) => void;
  f.fetch.mockImplementationOnce(() => new Promise<Response>((resolve) => { resolveOld = resolve; }));
  first.open();
  const fresh = snapshot({}, { activeAppId: "stream-update" });
  first.emit("snapshot", fresh);
  resolveOld(new Response(JSON.stringify({ snapshot: snapshot({}, { activeAppId: "old" }) })));
  await vi.advanceTimersByTimeAsync(0);
  expect(f.listener.snapshot).toHaveBeenLastCalledWith(expect.objectContaining({ shell: expect.objectContaining({ activeAppId: "stream-update" }) }));
  first.fail();
  await vi.advanceTimersByTimeAsync(1300);
  expect(FakeEvents.instances).toHaveLength(2);
  expect(first.readyState).toBe(2);
  stop();
});
it("reconnects when reconciliation detects a failed connection", async () => {
  vi.useFakeTimers();
  FakeEvents.instances = [];
  const f = fixture(200, { EventSource: FakeEvents, document });
  const stop = f.source.start(f.listener);
  await vi.advanceTimersByTimeAsync(0);
  const first = FakeEvents.instances[0]!;
  first.open();
  await vi.advanceTimersByTimeAsync(0);
  f.fetch.mockRejectedValueOnce(new Error("network down"));
  await vi.advanceTimersByTimeAsync(30_000);
  expect(first.readyState).toBe(2);
  await vi.advanceTimersByTimeAsync(1300);
  expect(FakeEvents.instances).toHaveLength(2);
  stop();
});
it("polls real HTTP snapshots without EventSource and reports host offline", async () => {
  vi.useFakeTimers();
  const f = fixture();
  const stop = f.source.start(f.listener);
  await vi.advanceTimersByTimeAsync(0);
  expect(f.listener.state).toHaveBeenCalledWith(
    "offline",
    expect.stringContaining("computer cannot be reached"),
  );
  const count = f.fetch.mock.calls.length;
  await vi.advanceTimersByTimeAsync(4100);
  expect(f.fetch.mock.calls.length).toBeGreaterThan(count);
  stop();
  const last = f.fetch.mock.calls.length;
  await vi.advanceTimersByTimeAsync(10000);
  expect(f.fetch).toHaveBeenCalledTimes(last);
});
it("forgets ended sessions and stops polling", async () => {
  vi.useFakeTimers();
  const f = fixture(404);
  const stop = f.source.start(f.listener);
  await vi.advanceTimersByTimeAsync(0);
  expect(f.listener.state).toHaveBeenCalledWith("unpaired", "Session ended");
  expect(f.storage.size).toBe(0);
  const count = f.fetch.mock.calls.length;
  await vi.advanceTimersByTimeAsync(60000);
  expect(f.fetch).toHaveBeenCalledTimes(count);
  stop();
});
it("builds nested input fields and typed lists without raw JSON", () => {
  const fields = schemaFields({
    type: "object",
    properties: {
      profile: {
        type: "object",
        properties: { name: { type: "string" }, age: { type: "integer" } },
        required: ["name"],
      },
      tags: { type: "array", items: { type: "string" } },
    },
    required: ["profile"],
  });
  expect(
    initialValues(fields, { profile: { name: "Asha", age: 30 } }),
  ).toMatchObject({ "profile.name": "Asha", "profile.age": "30" });
  expect(
    coerceForm(fields, {
      "profile.name": "Asha",
      "profile.age": "30",
      tags: "design\nmini",
    }),
  ).toEqual({
    ok: true,
    input: { profile: { name: "Asha", age: 30 }, tags: ["design", "mini"] },
  });
});
