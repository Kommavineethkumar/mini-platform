// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import {
  createLinkSource,
  type LinkEnv,
  type SourceListener,
} from "../src/client";
import { coerceForm, initialValues, schemaFields } from "../src/model";
import { snapshot } from "./fixtures";
afterEach(() => vi.useRealTimers());
function fixture(status = 200) {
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
it("polls real HTTP snapshots without EventSource and reports host offline", async () => {
  vi.useFakeTimers();
  const f = fixture();
  const stop = f.source.start(f.listener);
  await vi.advanceTimersByTimeAsync(0);
  expect(f.listener.state).toHaveBeenCalledWith(
    "offline",
    expect.stringContaining("desktop is offline"),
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
