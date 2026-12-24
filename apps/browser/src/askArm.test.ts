// Ask from where it asked (Labs), the engine anchor: with the switch on, each page the engine draws in place is armed to remember
// the person's last press; each new document is armed again on load; off, every page is disarmed.
import { describe, expect, it, vi } from "vitest";
import type { signal } from "@preact/signals";

const h = vi.hoisted(() => ({ anchor: [] as [string, unknown][], listeners: [] as ((e: unknown) => void)[] }));
vi.mock("./state", async () => ({ settings: (await import("@preact/signals")).signal({ labsAskWhere: false }) }));
vi.mock("./pages", async () => ({ pages: (await import("@preact/signals")).signal({ t1: { wvId: "w1" }, t2: {}, t3: { wvId: "w3" } }) }));
vi.mock("./webview", () => ({
  wv: {
    anchor: async (id: string, a: unknown) => { h.anchor.push([id, a]); return {}; },
    onEvent: (fn: (e: unknown) => void) => { h.listeners.push(fn); return () => {}; },
  },
}));

const { startAskArm } = await import("./askArm");
const { settings } = (await import("./state")) as unknown as { settings: ReturnType<typeof signal<{ labsAskWhere: boolean }>> };
const emit = (e: unknown) => { for (const f of h.listeners) f(e); };

describe("Ask from where it asked, the engine anchor", () => {
  it("arms the open pages when the switch goes on, each page again on load, and disarms them when it goes off", () => {
    startAskArm();
    expect(h.anchor).toEqual([]);
    emit({ type: "webview.event", id: "w1", event: "loaded" });
    expect(h.anchor, "off: a load arms nothing").toEqual([]);
    settings.value = { labsAskWhere: true };
    expect(h.anchor).toEqual([["w1", { arm: true }], ["w3", { arm: true }]]);
    h.anchor.length = 0;
    emit({ type: "webview.event", id: "w3", event: "loaded" });
    emit({ type: "webview.event", id: "w3", event: "title" });
    emit({ type: "webview.event", id: "elsewhere", event: "loaded" });
    expect(h.anchor, "a new document of an open page, nothing else").toEqual([["w3", { arm: true }]]);
    h.anchor.length = 0;
    settings.value = { labsAskWhere: false };
    expect(h.anchor).toEqual([["w1", { arm: false }], ["w3", { arm: false }]]);
  });
});
