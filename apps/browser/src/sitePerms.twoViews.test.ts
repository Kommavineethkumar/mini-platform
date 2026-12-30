// The answers kept for sites (camera, location) with two Browser windows open: one window never writes its own older copy over
// what the other was told, and an answer taken back in one stops counting in the other.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { KV } from "./core/types";

const storage = new Map<string, unknown>();
const listeners: ((e: unknown) => void)[] = [];
let down = false;
const set = (key: string, value: unknown) => {
  if (down) throw new Error("storage unavailable");
  storage.set(key, structuredClone(value));
  for (const fn of listeners) fn({ appId: "dev.mini.browser", workspace: "desk", key });
};

async function view(name: string, cas: boolean) {
  vi.resetModules();
  vi.doMock("./mini", () => ({
    viewInstance: () => name, viewParams: () => ({}), standalone: false, ready: async () => ({ settings: {} }),
    mini: {
      app: { id: "dev.mini.browser" }, context: { workspace: "desk" }, ui: { toast: () => {}, toastError: () => {} },
      on: (event: string, fn: (e: unknown) => void) => { if (event === "storage.changed") listeners.push(fn); return () => {}; },
      cap: async () => ({}),
      kv: {
        get: async (key: string) => structuredClone(storage.get(key)),
        set: async (key: string, value: unknown) => set(key, value),
        delete: async (key: string) => { storage.delete(key); }, list: async () => [],
        ...(cas ? { compareExchange: async (key: string, was: unknown, next: unknown) => {
          if (JSON.stringify(storage.get(key)) !== JSON.stringify(was)) return false;
          set(key, next);
          return true;
        } } : {}),
      },
    },
  }));
  const [live, state] = [await import("./live"), await import("./state")];
  await state.boot({ wipePrivate: false });
  return live;
}

const A = "https://a.example", B = "https://b.example";
const stored = () => storage.get(KV.sitePerms);
beforeEach(() => { storage.clear(); listeners.length = 0; down = false; });
afterEach(() => { vi.doUnmock("./mini"); });

it.each([true, false])("keeps what both windows were told, and what was taken back stays gone (CAS: %s)", async (cas) => {
  const one = await view("one", cas), two = await view("two", cas);
  one.rememberAnswer(A, "camera", "allow");
  await vi.waitFor(() => expect(two.rememberedAnswer(A, "camera")).toBe("allow"));
  one.forgetSiteAnswers(A);
  await vi.waitFor(() => expect(two.rememberedAnswer(A, "camera")).toBeNull());
  two.rememberAnswer(B, "geolocation", "deny");
  await vi.waitFor(() => expect(stored()).toEqual({ [B]: { geolocation: "deny" } }));
  await vi.waitFor(() => expect(one.rememberedAnswer(B, "geolocation")).toBe("deny"));
});

it("keeps both when the two windows are answered at the same moment", async () => {
  const one = await view("one", true), two = await view("two", true);
  one.rememberAnswer(A, "camera", "allow");
  two.rememberAnswer(B, "camera", "deny");
  await vi.waitFor(() => expect(stored()).toEqual({ [A]: { camera: "allow" }, [B]: { camera: "deny" } }));
});

it("holds an answer that can't be stored, and stores it with the next one", async () => {
  const one = await view("one", true);
  down = true;
  one.rememberAnswer(A, "camera", "deny");
  await one.loadSitePerms();
  expect(one.rememberedAnswer(A, "camera")).toBe("deny");
  down = false;
  one.rememberAnswer(B, "camera", "deny");
  await vi.waitFor(() => expect(stored()).toEqual({ [A]: { camera: "deny" }, [B]: { camera: "deny" } }));
});
