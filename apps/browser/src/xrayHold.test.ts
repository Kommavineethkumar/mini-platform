// X-ray, hold to see (Labs): with the switch on, each page the engine draws in place is armed so holding Option (Alt) on
// it shows the outlines; each new document is armed again on load; off, every page is disarmed.
import { describe, expect, it, vi } from "vitest";
import type { signal } from "@preact/signals";

const h = vi.hoisted(() => ({ overlay: [] as [string, unknown][], listeners: [] as ((e: unknown) => void)[] }));
vi.mock("./state", async () => ({ settings: (await import("@preact/signals")).signal({ labsXray: false }) }));
vi.mock("./pages", async () => ({ pages: (await import("@preact/signals")).signal({ t1: { wvId: "w1" }, t2: {}, t3: { wvId: "w3" } }) }));
vi.mock("./webview", () => ({
  wv: {
    overlay: async (id: string, a: unknown) => { h.overlay.push([id, a]); return {}; },
    onEvent: (fn: (e: unknown) => void) => { h.listeners.push(fn); return () => {}; },
  },
}));

const { startXrayHold } = await import("./xrayHold");
const { settings } = (await import("./state")) as unknown as { settings: ReturnType<typeof signal<{ labsXray: boolean }>> };
const emit = (e: unknown) => { for (const f of h.listeners) f(e); };

describe("X-ray hold to see", () => {
  it("arms the open pages when the switch goes on, each page again on load, and disarms them when it goes off", () => {
    startXrayHold();
    expect(h.overlay).toEqual([]);
    emit({ type: "webview.event", id: "w1", event: "loaded" });
    expect(h.overlay, "off: a load arms nothing").toEqual([]);
    settings.value = { labsXray: true };
    expect(h.overlay).toEqual([["w1", { xrayHold: true }], ["w3", { xrayHold: true }]]);
    h.overlay.length = 0;
    emit({ type: "webview.event", id: "w3", event: "loaded" });
    emit({ type: "webview.event", id: "w3", event: "title" });
    emit({ type: "webview.event", id: "elsewhere", event: "loaded" });
    expect(h.overlay, "a new document of an open page, nothing else").toEqual([["w3", { xrayHold: true }]]);
    h.overlay.length = 0;
    settings.value = { labsXray: false };
    expect(h.overlay).toEqual([["w1", { xrayHold: false }], ["w3", { xrayHold: false }]]);
  });
});
