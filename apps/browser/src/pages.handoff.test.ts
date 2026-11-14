import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const storage = new Map<string, unknown>();
let onWrite: ((key: string, value: any) => Promise<void>) | undefined;
const cleanups: (() => void)[] = [];

async function frame(instance: string) {
  vi.resetModules();
  let listener: ((e: any) => void) | undefined;
  const wv = {
    create: vi.fn(async (): Promise<any> => ({ id: `${instance}-page`, loading: false, kind: "native" })),
    adopt: vi.fn(async (): Promise<any> => ({ adopted: false, reason: "cross_window" })),
    close: vi.fn(async (_id?: string) => ({})), setMuted: vi.fn(async (_id: string, muted: boolean) => ({ ok: true, muted })),
    setBounds: vi.fn(async () => ({})), show: vi.fn(async () => ({})), hide: vi.fn(async () => ({})),
    eval: vi.fn(async () => false), setStorePolicy: vi.fn(async () => ({})),
    onEvent: (fn: (e: any) => void) => { listener = fn; return () => {}; },
  };
  vi.doMock("./webview", () => ({ wv }));
  vi.doMock("./mini", () => ({
    standalone: false, isVisible: () => true, viewInstance: () => instance, viewId: () => "main", viewParams: () => ({}),
    hostRole: async () => "desktop", hostGet: async () => null, iframeRect: async () => null,
    mini: {
      app: { id: "dev.mini.browser" }, on: () => () => {}, cap: async () => ({}),
      ui: { toast: () => {} },
      kv: {
        get: async (k: string) => structuredClone(storage.get(k)),
        set: async (k: string, v: unknown) => { storage.set(k, structuredClone(v)); await onWrite?.(k, v); },
      },
    },
  }));
  const pages = await import("./pages"), state = await import("./state");
  return { pages, state, wv, emit: (e: any) => listener?.(e) };
}

beforeEach(() => { storage.clear(); onWrite = undefined; });
afterEach(() => { cleanups.splice(0).forEach((stop) => stop()); vi.unstubAllGlobals(); });

async function pair() {
  const source = await frame("source");
  await source.state.dispatch({ type: "open", id: "tab", url: "https://example.com", activate: false, now: Date.now() });
  await source.pages.ensurePage(source.state.tabs.value.tabs[0]);
  await source.pages.ownershipBeat();
  const destination = await frame("destination");
  await destination.state.refreshTabs();
  return { source, destination };
}

describe("native page handoff across frames", () => {
  it("adopts before publishing the new owner and detaches the source without closing", async () => {
    const { source, destination } = await pair();
    await source.pages.setTabMuted("tab", true); await destination.state.refreshTabs();
    destination.wv.adopt.mockImplementationOnce(async () => {
      expect(storage.get("browser.owners")).toMatchObject({ tab: { instance: "source", wvId: "source-page" } });
      await source.pages.ownershipBeat();
      return { adopted: true, kind: "native", muted: true };
    });
    await destination.pages.takePage("tab"); await source.pages.ownershipBeat();
    expect(source.pages.pages.value.tab.wvId).toBeUndefined();
    expect(source.wv.close).not.toHaveBeenCalled(); expect(destination.wv.create).not.toHaveBeenCalled();
    expect(destination.pages.pages.value.tab.wvId).toBe("source-page");
    expect(destination.wv.setMuted).toHaveBeenCalledWith("source-page", true);
    expect(destination.state.tabs.value.tabs[0].muted).toBe(true);
  });

  it("keeps the source during replacement creation then closes it using the source frame", async () => {
    const { source, destination } = await pair();
    let pendingBeats = 0;
    onWrite = async (k, v) => {
      if (k === "browser.owners" && v.tab?.instance === "destination" && v.tab?.transferring) {
        onWrite = undefined; pendingBeats++; await source.pages.ownershipBeat();
        expect(source.pages.pages.value.tab.wvId).toBe("source-page");
        expect(source.wv.close).not.toHaveBeenCalled();
      }
    };
    destination.wv.create.mockImplementationOnce(async () => {
      expect(storage.get("browser.owners")).toMatchObject({ tab: { instance: "destination", transferring: true } });
      expect((storage.get("browser.owners") as any).tab.wvId).toBeUndefined();
      await source.pages.ownershipBeat();
      return { id: "replacement", loading: false };
    });
    await destination.pages.takePage("tab"); await source.pages.ownershipBeat();
    expect(pendingBeats).toBe(1);
    expect(source.wv.close).toHaveBeenCalledWith("source-page");
    expect(destination.wv.close).not.toHaveBeenCalled();
    expect(destination.pages.pages.value.tab.wvId).toBe("replacement");
  });

  it("restores ownership if the cross-window replacement fails", async () => {
    const { source, destination } = await pair();
    destination.wv.create.mockImplementationOnce(async () => {
      await source.pages.ownershipBeat();
      throw new Error("Could not create replacement");
    });
    await destination.pages.takePage("tab"); await source.pages.ownershipBeat();
    expect(storage.get("browser.owners")).toMatchObject({ tab: { instance: "source", wvId: "source-page" } });
    expect(source.pages.pages.value.tab.wvId).toBe("source-page");
    expect(source.wv.close).not.toHaveBeenCalled(); expect(destination.wv.close).not.toHaveBeenCalled();
  });

  it("holds source alive during async initial navigation and rolls back on late loadError or commits on loaded", async () => {
    const { source, destination } = await pair();
    destination.wv.create.mockResolvedValueOnce({ id: "async-bad", loading: true, kind: "native" });
    await destination.pages.takePage("tab");
    await destination.pages.ownershipBeat();
    await source.pages.ownershipBeat();
    expect(storage.get("browser.owners")).toMatchObject({ tab: { instance: "destination", transferring: true } });
    expect(source.pages.pages.value.tab.wvId).toBe("source-page");
    expect(source.wv.close).not.toHaveBeenCalled();

    destination.emit({ id: "async-bad", event: "loadError", error: "ERR_NAME_NOT_RESOLVED" });
    await vi.waitFor(() => expect(storage.get("browser.owners")).toMatchObject({ tab: { instance: "source", wvId: "source-page" } }));
    await source.pages.ownershipBeat();
    expect(destination.wv.close).toHaveBeenCalledWith("async-bad");
    expect(source.wv.close).not.toHaveBeenCalled();
    expect(source.pages.pages.value.tab.wvId).toBe("source-page");
    expect(destination.pages.pages.value.tab).toMatchObject({ elsewhere: true, failed: "ERR_NAME_NOT_RESOLVED" });

    destination.wv.create.mockResolvedValueOnce({ id: "async-good", loading: true, kind: "native" });
    await destination.pages.takePage("tab");
    await source.pages.ownershipBeat();
    // Native WebKit PageLoadEvent::Started emits `navigated` without `loading: false` — must not commit early!
    destination.emit({ id: "async-good", event: "navigated", url: "https://example.com/" });
    await source.pages.ownershipBeat();
    expect(source.wv.close).not.toHaveBeenCalled();
    expect(storage.get("browser.owners")).toMatchObject({ tab: { instance: "destination", transferring: true } });

    destination.emit({ id: "async-good", event: "loaded" });
    await vi.waitFor(() => expect(storage.get("browser.owners")).toMatchObject({ tab: { instance: "destination", wvId: "async-good" } }));
    await source.pages.ownershipBeat();
    expect(source.wv.close).toHaveBeenCalledWith("source-page");
    expect(destination.pages.pages.value.tab.wvId).toBe("async-good");
  });

  it("handles overlapping reopenTab while a cross-window transfer is still uncommitted, even if heartbeats run during awaited close/create", async () => {
    const { source, destination } = await pair();
    destination.wv.create.mockResolvedValueOnce({ id: "transfer-1", loading: true, kind: "native" });
    await destination.pages.takePage("tab");
    expect(storage.get("browser.owners")).toMatchObject({ tab: { instance: "destination", transferring: true } });

    // Interleave destination + source heartbeats directly inside the awaited `wv.close("transfer-1")` and `wv.create("transfer-2")`!
    let closeBeatsRan = 0;
    destination.wv.close.mockImplementationOnce(async (closedId?: string) => {
      expect(closedId).toBe("transfer-1");
      await destination.pages.ownershipBeat();
      await source.pages.ownershipBeat();
      expect(storage.get("browser.owners")).toMatchObject({ tab: { instance: "destination", transferring: true } });
      expect((storage.get("browser.owners") as any).tab.wvId).toBeUndefined();
      expect(source.wv.close).not.toHaveBeenCalled();
      expect(source.pages.pages.value.tab.wvId).toBe("source-page");
      closeBeatsRan++;
      return {};
    });
    destination.wv.create.mockImplementationOnce(async () => {
      await destination.pages.ownershipBeat();
      await source.pages.ownershipBeat();
      expect(storage.get("browser.owners")).toMatchObject({ tab: { instance: "destination", transferring: true } });
      expect(source.wv.close).not.toHaveBeenCalled();
      return { id: "transfer-2", loading: true, kind: "offscreen" };
    });
    await destination.pages.reopenTab("tab", { engine: "chromium" });
    expect(closeBeatsRan).toBe(1);
    expect(destination.wv.close).toHaveBeenCalledWith("transfer-1");
    await destination.pages.ownershipBeat();
    await source.pages.ownershipBeat();
    expect(source.wv.close).not.toHaveBeenCalled();
    expect(storage.get("browser.owners")).toMatchObject({ tab: { instance: "destination", transferring: true } });

    destination.emit({ id: "transfer-2", event: "loadError", error: "ERR_CONNECTION_RESET" });
    await vi.waitFor(() => expect(storage.get("browser.owners")).toMatchObject({ tab: { instance: "source", wvId: "source-page" } }));
    await source.pages.ownershipBeat();
    expect(destination.wv.close).toHaveBeenCalledWith("transfer-2");
    expect(source.wv.close).not.toHaveBeenCalled();
    expect(source.pages.pages.value.tab.wvId).toBe("source-page");
    expect(destination.state.tabs.value.tabs[0].engine ?? null).toBeNull();

    // Now overlap again and let the second replacement succeed
    destination.wv.create.mockResolvedValueOnce({ id: "transfer-3", loading: true, kind: "native" });
    await destination.pages.takePage("tab");
    destination.wv.create.mockResolvedValueOnce({ id: "transfer-4", loading: true, kind: "native" });
    await destination.pages.reopenTab("tab", { engine: "system" });
    expect(destination.wv.close).toHaveBeenCalledWith("transfer-3");
    destination.emit({ id: "transfer-4", event: "loaded" });
    await vi.waitFor(() => expect(storage.get("browser.owners")).toMatchObject({ tab: { instance: "destination", wvId: "transfer-4" } }));
    await source.pages.ownershipBeat();
    expect(source.wv.close).toHaveBeenCalledWith("source-page");
    expect(destination.pages.pages.value.tab.wvId).toBe("transfer-4");
    expect(destination.state.tabs.value.tabs[0].engine).toBe("system");
  });

  it("broadcasts ownership changes and closes the channel on cleanup", async () => {
    const channels: any[] = [];
    vi.stubGlobal("BroadcastChannel", class {
      onmessage?: () => void;
      close = vi.fn();
      postMessage = vi.fn(() => { for (const c of channels) if (c !== this) c.onmessage?.(); });
      constructor(readonly name: string) { channels.push(this); }
    });
    const { source, destination } = await pair();
    cleanups.push(...source.pages.startPageEffects(), ...destination.pages.startPageEffects());
    destination.wv.adopt.mockResolvedValueOnce({ adopted: true });
    await destination.pages.takePage("tab");
    await vi.waitFor(() => expect(source.pages.pages.value.tab.wvId).toBeUndefined());
    expect(source.wv.close).not.toHaveBeenCalled();
    expect(channels.every((c) => c.name === "mini.browser.owners")).toBe(true);
    expect(channels[1].postMessage).toHaveBeenCalled();
    cleanups.splice(0).forEach((stop) => stop());
    expect(channels.every((c) => c.close.mock.calls.length === 1)).toBe(true);
  });
});
