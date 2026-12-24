import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asHostRead } from "./test-support/hostJson";

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

const storage = new Map<string, unknown>();
let onWrite: ((key: string, value: any) => Promise<void>) | undefined;
/** Runs after a frame's `kv.get` read its value and before the frame sees it (the read is then stale). */
let onRead: ((instance: string, key: string) => Promise<void>) | undefined;
/** Runs when a frame's write (set or compareExchange) reaches the host, before it is applied. */
let beforeWrite: ((instance: string, key: string) => Promise<void>) | undefined;
const cleanups: (() => void)[] = [];

/** Structural equality as the host's compareExchange (serde_json) has it. */
const canon = (v: unknown): unknown => Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, canon(x)])) : v;
async function hostCap(cap: string, op: string, args: any, instance = "") {
  if (cap !== "storage.kv" || op !== "compareExchange") return {};
  await beforeWrite?.(instance, args.key);
  const expected = args.expected.present ? args.expected.value : undefined;
  if (JSON.stringify(canon(storage.get(args.key))) !== JSON.stringify(canon(expected))) return { swapped: false };
  if (args.replacement.present) storage.set(args.key, structuredClone(args.replacement.value)); else storage.delete(args.key);
  await onWrite?.(args.key, args.replacement.value);
  return { swapped: true };
}

/** One Browser view's document. `cas: false`: a host without `storage.kv compareExchange` (unfenced). */
async function frame(instance: string, opts: { cas?: boolean } = {}) {
  vi.resetModules();
  let listener: ((e: unknown) => void) | undefined;
  const wv = {
    create: vi.fn(async (): Promise<unknown> => ({ id: `${instance}-page`, loading: false, kind: "native" })),
    adopt: vi.fn(async (_id: string, _o?: { fence?: number }): Promise<unknown> => ({ adopted: false, reason: "cross_window" })),
    probeAdoptFencing: vi.fn(async (_id: string): Promise<"yes" | "no" | "unknown"> => "yes"),
    close: vi.fn(async (_id?: string) => ({})), setMuted: vi.fn(async (_id: string, muted: boolean) => ({ ok: true, muted })),
    setBounds: vi.fn(async () => ({})), show: vi.fn(async () => ({})), hide: vi.fn(async () => ({})),
    eval: vi.fn(async () => false), setStorePolicy: vi.fn(async () => ({})),
    onEvent: (fn: (e: unknown) => void) => { listener = fn; return () => {}; },
  };
  vi.doMock("./webview", () => ({ wv }));
  vi.doMock("./mini", () => ({
    standalone: false, isVisible: () => true, viewInstance: () => instance, viewId: () => "main", viewParams: () => ({}),
    hostRole: async () => "desktop", hostGet: async () => null, iframeRect: async () => ({ x: 0, y: 0, w: 800, h: 600 }),
    mini: {
      app: { id: "dev.mini.browser" }, on: () => () => {}, cap: opts.cas === false ? async () => ({}) : (c: string, o: string, a: unknown) => hostCap(c, o, a, instance),
      ui: { toast: () => {} },
      kv: {
        get: async (k: string) => { const v = asHostRead(structuredClone(storage.get(k))); await onRead?.(instance, k); return v; },
        set: async (k: string, v: unknown) => { await beforeWrite?.(instance, k); storage.set(k, structuredClone(v)); await onWrite?.(k, v); },
      },
    },
  }));
  const pages = await import("./pages"), state = await import("./state"), claim = await import("./handoffClaim");
  return { pages, state, claim, wv, emit: (e: unknown) => listener?.(e) };
}

// The first frame() transforms and evaluates the whole pages module graph cold (~2s alone, several times that on a loaded
// machine): pay for it once here, with a timeout sized to it, instead of inside whichever test happens to run first.
beforeAll(async () => { await frame("warm-up"); }, 30_000);
beforeEach(() => { storage.clear(); onWrite = undefined; onRead = undefined; beforeWrite = undefined; });
afterEach(() => { cleanups.splice(0).forEach((stop) => stop()); vi.unstubAllGlobals(); });

async function pair(opts: { cas?: boolean } = {}) {
  const source = await frame("source", opts);
  await source.state.dispatch({ type: "open", id: "tab", url: "https://example.com", activate: false, now: Date.now() });
  await source.pages.ensurePage(source.state.tabs.value.tabs[0]);
  await source.pages.ownershipBeat();
  const destination = await frame("destination", opts);
  await destination.state.refreshTabs();
  return { source, destination };
}

describe("new tab ownership during creation", () => {
  async function fresh() {
    const view = await frame("here");
    await view.state.dispatch({ type: "open", id: "fresh", url: "https://new.example/", activate: false, now: Date.now() });
    return { ...view, open: () => view.pages.ensurePage(must(view.state.tabs.value.tabs[0])) };
  }

  it("preserves the provisional owner if a heartbeat runs before the page exists", async () => {
    const view = await fresh();
    let during: unknown;
    onWrite = async (key) => {
      if (key !== "browser.owners") return;
      onWrite = undefined;
      await view.pages.ownershipBeat();
      during = storage.get(key);
    };
    await view.open();
    expect(during).toMatchObject({ fresh: { instance: "here" } });
    expect(view.pages.pages.value.fresh?.elsewhere).toBeFalsy();
    expect(view.wv.create).toHaveBeenCalledTimes(1);
  });

  it("rechecks a claim dropped during confirmation without asking to move the tab", async () => {
    const view = await fresh();
    onWrite = async (key) => {
      if (key !== "browser.owners") return;
      onWrite = undefined;
      storage.delete(key);
    };
    await view.open();
    expect(view.pages.pages.value.fresh?.elsewhere).toBeFalsy();
    expect(view.wv.create).toHaveBeenCalledTimes(1);
  });

  it("stops retrying if neither claim can be confirmed", async () => {
    const view = await fresh();
    let claims = 0;
    onWrite = async (key) => {
      if (key !== "browser.owners") return;
      claims++;
      storage.delete(key);
    };
    await view.open();
    expect(claims).toBe(2);
    expect(view.pages.pages.value.fresh?.failed).toBeTruthy();
    expect(view.pages.pages.value.fresh?.elsewhere).toBeFalsy();
    expect(view.wv.create).not.toHaveBeenCalled();
  });

  it("does not overwrite another view that claims the tab between the read and write", async () => {
    const view = await fresh();
    beforeWrite = async (_, key) => {
      if (key !== "browser.owners") return;
      beforeWrite = undefined;
      storage.set(key, { fresh: { instance: "other", at: Date.now() } });
    };
    await view.open();
    expect(storage.get("browser.owners")).toMatchObject({ fresh: { instance: "other" } });
    expect(view.pages.pages.value.fresh?.elsewhere).toBe(true);
    expect(view.wv.create).not.toHaveBeenCalled();
  });

  it("offers a retry when storage cannot confirm ownership and opens once it recovers", async () => {
    const view = await fresh();
    onRead = async (_, key) => { if (key === "browser.owners") throw new Error("storage unavailable"); };
    await view.open();
    expect(view.pages.pages.value.fresh?.elsewhere).toBeFalsy();
    expect(view.pages.pages.value.fresh?.failed).toBeTruthy();
    expect(view.wv.create).not.toHaveBeenCalled();
    onRead = undefined;
    await view.pages.retryPage("fresh");
    expect(view.wv.create).toHaveBeenCalledTimes(1);
    expect(view.pages.pages.value.fresh?.failed).toBeUndefined();
  });
});

describe("native page handoff across frames", () => {
  it("transfers an iframe-only owner to another iframe view", async () => {
    const source = await frame("source");
    source.pages.mode.value = "iframe";
    await source.state.dispatch({ type: "open", id: "tab", url: "https://example.com", activate: false, now: Date.now() });
    await source.pages.ensurePage(source.state.tabs.value.tabs[0]);
    await source.pages.ownershipBeat();
    const destination = await frame("destination");
    destination.pages.mode.value = "iframe";
    await destination.state.refreshTabs();
    await destination.pages.takePage("tab");
    await source.pages.ownershipBeat();
    expect(destination.pages.iframeSrc.value.tab).toBe("https://example.com");
    expect(source.pages.iframeSrc.value.tab).toBeUndefined();
    expect(storage.get("browser.owners")).toMatchObject({ tab: { instance: "destination" } });
  });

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
    expect(destination.wv.setMuted).toHaveBeenCalledWith("source-page", true, expect.any(String));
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

  it("takePageCommitted rejects, with the creation error, when the replacement could not be created", async () => {
    const { source, destination } = await pair();
    destination.wv.create.mockImplementationOnce(async () => { throw new Error("Could not create replacement"); });
    await expect(destination.pages.takePageCommitted("tab")).rejects.toThrow();
    await source.pages.ownershipBeat();
    expect(storage.get("browser.owners")).toMatchObject({ tab: { instance: "source", wvId: "source-page" } });
    expect(source.pages.pages.value.tab.wvId).toBe("source-page");
  });

  it("takePageCommitted settles only when the deferred replacement commits, and rejects when it rolls back", async () => {
    const { source, destination } = await pair();
    destination.wv.create.mockResolvedValueOnce({ id: "slow-bad", loading: true, kind: "native" });
    let outcome: string | undefined;
    const bad = destination.pages.takePageCommitted("tab").then(() => { outcome = "resolved"; }, (e: Error) => { outcome = e.message; });
    await vi.waitFor(() => expect(storage.get("browser.owners")).toMatchObject({ tab: { instance: "destination", transferring: true } }));
    await new Promise((r) => setTimeout(r, 20));
    expect(outcome).toBeUndefined(); // takePage itself has returned; the transaction has not
    destination.emit({ id: "slow-bad", event: "loadError", error: "ERR_CONNECTION_REFUSED" });
    await bad;
    expect(outcome).toBe("ERR_CONNECTION_REFUSED");
    await source.pages.ownershipBeat();
    expect(source.pages.pages.value.tab.wvId).toBe("source-page");

    destination.wv.create.mockResolvedValueOnce({ id: "slow-good", loading: true, kind: "native" });
    outcome = undefined;
    const good = destination.pages.takePageCommitted("tab").then(() => { outcome = "resolved"; }, (e: Error) => { outcome = e.message; });
    await vi.waitFor(() => expect(storage.get("browser.owners")).toMatchObject({ tab: { instance: "destination", transferring: true } }));
    await new Promise((r) => setTimeout(r, 20));
    expect(outcome).toBeUndefined();
    destination.emit({ id: "slow-good", event: "loaded" });
    await good;
    expect(outcome).toBe("resolved");
    expect(destination.pages.pages.value.tab.wvId).toBe("slow-good");
  });

  it("keeps the source when a create response omits loading until a completion event", async () => {
    const { source, destination } = await pair();
    destination.wv.create.mockResolvedValueOnce({ id: "chromium", kind: "offscreen" });
    await destination.pages.takePage("tab");
    await source.pages.ownershipBeat();
    expect(source.wv.close).not.toHaveBeenCalled();
    expect(storage.get("browser.owners")).toMatchObject({ tab: { instance: "destination", transferring: true } });
    destination.emit({ id: "chromium", event: "loadError", error: "navigation failed" });
    await vi.waitFor(() => expect(storage.get("browser.owners")).toMatchObject({ tab: { instance: "source", wvId: "source-page" } }));
    expect(source.wv.close).not.toHaveBeenCalled();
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

describe("owner record fencing (every take is a transaction on browser.handoff.tab.<id>)", () => {
  const record = () => storage.get("browser.handoff.tab.tab") as any;

  it("records the first placement and every take as the record's holder", async () => {
    const { source, destination } = await pair();
    expect(record()).toMatchObject({ v: 2, holder: "source" });
    await destination.pages.takePageCommitted("tab");
    expect(record()).toMatchObject({ holder: "destination" });
    expect(record().txn).toBeUndefined();
    await source.pages.takePage("tab"); // "Show it here" back in the source: the same transaction, no bypass
    expect(record()).toMatchObject({ holder: "source" });
    expect(source.pages.pages.value.tab.wvId).toBeDefined();
  });

  for (const competitor of ["another view's hand-off, once the mover's transaction is old", "an explicit take (Show it here), at once"] as const) {
    it(`a paused mover is fenced by ${competitor}: its late commit fails and it gives the page back`, async () => {
      const { source, destination } = await pair();
      const other = await frame("other");
      let resume!: (made: unknown) => void;
      destination.wv.create.mockImplementationOnce(() => new Promise((r) => { resume = r; }));
      const begun = await destination.claim.beginTransition(destination.claim.hostKv, "tab", "destination", { op: "h1" });
      if (begun.kind !== "leased") throw new Error(begun.kind);
      const moving = destination.pages.takePageCommitted("tab", { txn: begun }).then(() => "applied", (e: Error) => e.name);
      await vi.waitFor(() => expect(resume).toBeDefined()); // the mover is paused inside its page creation
      // Only the record changes hands (the competitor's owners-map write is late or lost): the fence alone must decide.
      if (competitor.startsWith("another")) {
        const later = Date.now() + other.claim.HANDOFF_LEASE_MS;
        expect(await other.claim.claimHolder(other.claim.hostKv, "tab", "other", { allow: () => true, now: () => later })).toBe(true);
      } else {
        const take = await other.claim.beginTransition(other.claim.hostKv, "tab", "other", { preemptAfterMs: 0 });
        if (take.kind !== "leased") throw new Error(take.kind);
        expect(await take.commit()).toBe(true);
      }
      expect(destination.pages.owners.value.tab?.instance).toBe("destination"); // its cached owners still say it won
      resume({ id: "late-page", loading: false, kind: "native" });
      expect(await moving).toBe("FencedError");
      expect(record()).toMatchObject({ holder: "other" });
      expect(record().applied).not.toContain("h1");
      expect(destination.wv.close).toHaveBeenCalledWith("late-page");
      expect(destination.pages.pages.value.tab?.wvId).toBeUndefined();
      expect((storage.get("browser.owners") as any).tab?.instance).not.toBe("destination");
      // The previous holder is fenced the same way: its next heartbeat lets the page go and stops claiming it.
      await source.pages.ownershipBeat();
      expect(source.pages.pages.value.tab?.wvId).toBeUndefined();
      expect((storage.get("browser.owners") as any).tab?.instance).not.toBe("source");
    });
  }

  it("a holder presumed gone (heartbeat stale) that was only paused stops claiming the tab once it runs again", async () => {
    const { source, destination } = await pair();
    const o = storage.get("browser.owners") as any;
    storage.set("browser.owners", { ...o, tab: { ...o.tab, at: Date.now() - 60_000 } }); // source stopped beating
    await destination.pages.ensurePage(destination.state.tabs.value.tabs[0]);
    expect(record()).toMatchObject({ holder: "destination" });
    expect(destination.pages.pages.value.tab.wvId).toBe("destination-page");
    await source.pages.ownershipBeat(); // the paused source resumes
    expect(source.pages.pages.value.tab.wvId).toBeUndefined();
    expect(source.pages.pages.value.tab.elsewhere).toBe(true);
    expect(source.wv.close).toHaveBeenCalledWith("source-page");
    expect((storage.get("browser.owners") as any).tab.instance).toBe("destination");
  });

  it("unfenced host: a take is acknowledged only by the stored owners map, never this view's cached copy", async () => {
    const { destination } = await pair({ cas: false });
    onWrite = async (k, v) => {
      if (k === "browser.owners" && v.tab?.instance === "destination" && !v.tab.transferring) {
        onWrite = undefined;
        storage.set("browser.owners", { ...v, tab: { instance: "intruder", at: Date.now() } }); // a last-writer-wins race
      }
    };
    await expect(destination.pages.takePageCommitted("tab")).rejects.toThrow(/could not be opened/);
    expect(destination.pages.owners.value.tab.instance).toBe("destination"); // the stale cache that used to acknowledge it
    expect(record()).toBeUndefined(); // no record without compareExchange
  });
});

/**
 * The host's page table as both engines keep it (mini-desktop `Registry::adopt`, mini-host `Chromium::adopt`): which
 * view instance a page is bound to, and the highest fencing token it was adopted with. `fencing: false`: an older host
 * that ignores the token. `before`/`after`: the request is delayed before the host handles it, or its answer never
 * comes back (the document went away) after the host handled it.
 */
function pageHost(opts: { fencing?: boolean } = {}) {
  const pages = new Map<string, { instance: string; fence: number }>();
  const adopter = (instance: string, gate: { before?: () => Promise<void>; after?: () => Promise<void> } = {}) =>
    async (id: string, o: { fence?: number } = {}): Promise<any> => {
      await gate.before?.();
      const p = pages.get(id);
      if (!p) throw new Error("That page is not open.");
      const fenced = opts.fencing !== false && o.fence !== undefined;
      if (fenced && o.fence! <= p.fence) return { id, adopted: false, reason: "fenced", fence: p.fence };
      // Once fencing took part, a tokenless caller cannot rebind the page to another view.
      if (opts.fencing !== false && o.fence === undefined && p.fence > 0 && p.instance !== instance) return { id, adopted: false, reason: "fenced", fence: p.fence };
      if (fenced) p.fence = o.fence!;
      p.instance = instance;
      await gate.after?.();
      return { id, adopted: true, kind: "native", ...(fenced ? { fence: o.fence } : {}) };
    };
  /** `wv.probeAdoptFencing` as this host answers it; `gate` delays the answer. */
  const probe = (gate?: () => Promise<void>) => async (): Promise<"yes" | "no"> => { await gate?.(); return opts.fencing === false ? "no" : "yes"; };
  return { pages, adopter, probe, bind: (id: string, instance: string, fence = 0) => pages.set(id, { instance, fence }) };
}

describe("host-enforced adoption fencing", () => {
  const record = () => storage.get("browser.handoff.tab.tab") as any;
  const ownersMap = () => storage.get("browser.owners") as any;

  it("a mover paused before its adoption reaches the host cannot take the page from a later winner", async () => {
    const { source, destination } = await pair();
    const other = await frame("other");
    await other.state.refreshTabs();
    const host = pageHost();
    host.bind("source-page", "source");
    let reached = false, release!: () => void;
    const paused = new Promise<void>((r) => { release = r; });
    destination.wv.adopt.mockImplementation(host.adopter("destination", { before: async () => { reached = true; await paused; } }));
    other.wv.adopt.mockImplementation(host.adopter("other"));
    const begun = await destination.claim.beginTransition(destination.claim.hostKv, "tab", "destination", { op: "h1" });
    if (begun.kind !== "leased") throw new Error(begun.kind);
    const moving = destination.pages.takePageCommitted("tab", { txn: begun }).then(() => "applied", (e: Error) => e.name);
    await vi.waitFor(() => expect(reached).toBe(true));
    // A person takes the tab in a third view meanwhile: it preempts the mover, adopts with a higher token and commits.
    await other.pages.takePageCommitted("tab");
    expect(host.pages.get("source-page")).toMatchObject({ instance: "other" });
    release(); // the mover's adoption reaches the host now, with its older token
    expect(await moving).toBe("FencedError");
    expect(host.pages.get("source-page")).toMatchObject({ instance: "other" }); // the winner keeps its page
    expect(other.pages.pages.value.tab.wvId).toBe("source-page");
    expect(destination.pages.pages.value.tab?.wvId).toBeUndefined();
    expect(destination.wv.create).not.toHaveBeenCalled(); // fenced is final: no replacement either
    expect(record()).toMatchObject({ holder: "other" });
    expect(record().applied).not.toContain("h1");
    expect(ownersMap().tab).toMatchObject({ instance: "other", wvId: "source-page" });
    await source.pages.ownershipBeat();
    expect(source.pages.pages.value.tab?.wvId).toBeUndefined();
    expect(source.wv.close).not.toHaveBeenCalled(); // detached, not closed: the page lives on in the winner
  });

  it("a mover that adopted and was preempted before its commit gives the page back without closing it", async () => {
    const { source, destination } = await pair();
    const other = await frame("other");
    await other.state.refreshTabs();
    const host = pageHost();
    host.bind("source-page", "source");
    destination.wv.adopt.mockImplementation(host.adopter("destination"));
    other.wv.adopt.mockImplementation(host.adopter("other"));
    let preempted = false;
    beforeWrite = async (instance, key) => {
      // The mover adopted and is about to commit; another view takes the tab first.
      if (preempted || instance !== "destination" || key !== "browser.handoff.tab.tab" || host.pages.get("source-page")!.instance !== "destination") return;
      preempted = true;
      await other.pages.takePageCommitted("tab");
    };
    await expect(destination.pages.takePageCommitted("tab")).rejects.toThrow(/Another window took this tab/);
    expect(preempted).toBe(true);
    expect(host.pages.get("source-page")).toMatchObject({ instance: "other" });
    expect(other.pages.pages.value.tab.wvId).toBe("source-page");
    expect(destination.pages.pages.value.tab?.wvId).toBeUndefined();
    expect(destination.wv.close).not.toHaveBeenCalled();
    expect(record()).toMatchObject({ holder: "other" });
    await source.pages.ownershipBeat();
    expect(source.pages.pages.value.tab?.wvId).toBeUndefined();
    expect(source.wv.close).not.toHaveBeenCalled();
  });

  it("a mover that crashes after its adoption does not strand the source: the source takes its page back after the lease", async () => {
    const { source, destination } = await pair();
    const host = pageHost();
    host.bind("source-page", "source");
    // The host binds the page to the mover, and the mover's document dies before the answer reaches it (no commit, ever).
    destination.wv.adopt.mockImplementation(host.adopter("destination", { after: () => new Promise<void>(() => {}) }));
    source.wv.adopt.mockImplementation(host.adopter("source"));
    void destination.pages.takePageCommitted("tab");
    await vi.waitFor(() => expect(host.pages.get("source-page")).toMatchObject({ instance: "destination" }));
    const moverFence = host.pages.get("source-page")!.fence;
    expect(record()).toMatchObject({ holder: "source", txn: { by: "destination" } });

    // While the mover's transaction is young, the source keeps the tab (the record names it) and does not preempt.
    await source.pages.ownershipBeat();
    expect(source.pages.pages.value.tab.wvId).toBe("source-page");
    expect(source.wv.adopt).not.toHaveBeenCalled();

    // The transaction goes stale: the source preempts it and adopts its page back with a higher token.
    storage.set("browser.handoff.tab.tab", { ...record(), txn: { ...record().txn, at: Date.now() - source.claim.HANDOFF_LEASE_MS - 1 } });
    await source.pages.ownershipBeat();
    await vi.waitFor(() => expect(record().txn).toBeUndefined());
    expect(record()).toMatchObject({ holder: "source" });
    expect(host.pages.get("source-page")!.instance).toBe("source");
    expect(host.pages.get("source-page")!.fence).toBeGreaterThan(moverFence);
    expect(source.pages.pages.value.tab.wvId).toBe("source-page");
    expect(ownersMap().tab).toMatchObject({ instance: "source", wvId: "source-page" });
    expect(source.wv.close).not.toHaveBeenCalled();
  });

  it("a heartbeat whose reads went stale never writes its owners map over a take that committed meanwhile", async () => {
    const { source, destination } = await pair();
    const host = pageHost();
    host.bind("source-page", "source");
    destination.wv.adopt.mockImplementation(host.adopter("destination"));
    let raced = false;
    beforeWrite = async (instance, key) => {
      // The source's beat checked the record and built its map; the move commits and publishes before that map lands.
      if (raced || instance !== "source" || key !== "browser.owners") return;
      raced = true;
      await destination.pages.takePageCommitted("tab");
    };
    await source.pages.ownershipBeat();
    expect(raced).toBe(true);
    expect(record()).toMatchObject({ holder: "destination" });
    expect(ownersMap().tab).toMatchObject({ instance: "destination", wvId: "source-page" });
    expect(source.pages.pages.value.tab.wvId).toBeUndefined(); // it looked again and let the page go
    expect(source.wv.close).not.toHaveBeenCalled();
    await destination.pages.ownershipBeat();
    expect(ownersMap().tab).toMatchObject({ instance: "destination" });
  });

  it("on a host that does not fence adoption, no take under a transaction adopts the live page, not even the first", async () => {
    const { destination } = await pair();
    const host = pageHost({ fencing: false });
    host.bind("source-page", "source");
    destination.wv.adopt.mockImplementation(host.adopter("destination"));
    destination.wv.probeAdoptFencing.mockImplementation(host.probe());
    destination.wv.create.mockResolvedValueOnce({ id: "replacement", loading: false, kind: "native" });
    await destination.pages.takePageCommitted("tab");
    expect(destination.wv.probeAdoptFencing).toHaveBeenCalledTimes(1); // negotiated before any adoption
    expect(destination.wv.adopt).not.toHaveBeenCalled();
    expect(host.pages.get("source-page")).toMatchObject({ instance: "source" }); // the live page was never rebound
    expect(destination.pages.pages.value.tab.wvId).toBe("replacement");
    expect(record()).toMatchObject({ holder: "destination" });
  });

  it("old host: a mover delayed before its first adoption cannot take the page from a later winner", async () => {
    const { destination } = await pair();
    const other = await frame("other");
    await other.state.refreshTabs();
    const host = pageHost({ fencing: false });
    host.bind("source-page", "source");
    let reached = false, release!: () => void;
    const paused = new Promise<void>((r) => { release = r; });
    destination.wv.adopt.mockImplementation(host.adopter("destination"));
    destination.wv.probeAdoptFencing.mockImplementation(host.probe(async () => { reached = true; await paused; }));
    other.wv.adopt.mockImplementation(host.adopter("other"));
    other.wv.probeAdoptFencing.mockImplementation(host.probe());
    other.wv.create.mockResolvedValueOnce({ id: "other-page", loading: false, kind: "native" });
    const moving = destination.pages.takePageCommitted("tab").then(() => "applied", (e: Error) => e.name);
    await vi.waitFor(() => expect(reached).toBe(true));
    await other.pages.takePageCommitted("tab"); // the later winner (a replacement: this host does not fence)
    release();
    expect(await moving).toBe("FencedError");
    expect(destination.wv.adopt).not.toHaveBeenCalled(); // the delayed mover never sent an unfenced adoption
    expect(host.pages.get("source-page")).toMatchObject({ instance: "source" });
    expect(destination.wv.create).not.toHaveBeenCalled(); // and made no replacement behind the winner's back
    expect(record()).toMatchObject({ holder: "other" });
    expect(ownersMap().tab).toMatchObject({ instance: "other", wvId: "other-page" });
    expect(other.pages.pages.value.tab.wvId).toBe("other-page");
  });

  it("an inconclusive capability probe makes a replacement for that take and is asked again next time", async () => {
    const { destination } = await pair();
    const host = pageHost();
    host.bind("source-page", "source");
    destination.wv.adopt.mockImplementation(host.adopter("destination"));
    destination.wv.probeAdoptFencing.mockResolvedValueOnce("unknown").mockImplementation(host.probe());
    destination.wv.create.mockResolvedValueOnce({ id: "replacement", loading: false, kind: "native" });
    await destination.pages.takePageCommitted("tab");
    expect(destination.wv.adopt).not.toHaveBeenCalled();
    expect(destination.pages.pages.value.tab.wvId).toBe("replacement");
    expect(host.pages.get("source-page")).toMatchObject({ instance: "source" });
  });

  it("a tokenless (older or stale) caller cannot rebind a page from its fenced holder: it makes a replacement", async () => {
    const { source, destination } = await pair();
    const host = pageHost();
    host.bind("source-page", "source");
    destination.wv.adopt.mockImplementation(host.adopter("destination"));
    await destination.pages.takePageCommitted("tab"); // fenced adoption
    await destination.pages.ownershipBeat();
    expect(host.pages.get("source-page")).toMatchObject({ instance: "destination" });
    // A document of an older Browser (no compareExchange, so no token) takes the tab after the holder went quiet.
    const legacy = await frame("legacy", { cas: false });
    await legacy.state.refreshTabs();
    legacy.wv.adopt.mockImplementation(host.adopter("legacy"));
    legacy.wv.create.mockResolvedValueOnce({ id: "legacy-page", loading: false, kind: "native" });
    await legacy.pages.takePage("tab");
    expect(legacy.wv.adopt).toHaveBeenCalledWith("source-page"); // asked without a token
    expect(host.pages.get("source-page")).toMatchObject({ instance: "destination" }); // refused: the winner keeps it
    expect(legacy.pages.pages.value.tab.wvId).toBe("legacy-page");
    expect(source.wv.close).not.toHaveBeenCalled();
  });

  /** The destination's commit exchange goes through but its answer is lost, and its next `reads` record reads fail. */
  function loseCommitAnswer(reads: number) {
    let lost = false, failing = 0;
    onWrite = async (key, value) => {
      if (lost || key !== "browser.handoff.tab.tab" || value?.holder !== "destination" || value?.txn) return;
      lost = true; failing = reads;
      throw new Error("connection reset"); // after the write was applied: the commit happened, its answer did not arrive
    };
    onRead = async (instance, key) => {
      if (instance === "destination" && key === "browser.handoff.tab.tab" && failing > 0) { failing--; throw new Error("storage offline"); }
    };
  }

  it("a commit whose answer was lost and whose readbacks failed is settled as committed, never given back", async () => {
    const { source, destination } = await pair();
    const host = pageHost();
    host.bind("source-page", "source");
    destination.wv.adopt.mockImplementation(host.adopter("destination"));
    destination.pages.setSettleDelaysForTests({ waiting: [1, 1, 1], background: [] });
    // The commit's own readbacks fail (it ends uncertain); the first settle while the take waits reads the record.
    loseCommitAnswer(3);
    await destination.pages.takePageCommitted("tab");
    expect(record()).toMatchObject({ holder: "destination" });
    expect(record().txn).toBeUndefined();
    expect(host.pages.get("source-page")!.instance).toBe("destination");
    expect(destination.pages.pages.value.tab.wvId).toBe("source-page"); // kept: not given back as a lost race
    expect(destination.wv.close).not.toHaveBeenCalled();
    expect(ownersMap().tab).toMatchObject({ instance: "destination", wvId: "source-page", epoch: record().epoch });
    await source.pages.ownershipBeat();
    expect(source.pages.pages.value.tab?.wvId).toBeUndefined();
    expect(source.wv.close).not.toHaveBeenCalled();
  });

  it("a commit that stays uncertain while the take waits rejects without rolling anything back, and settles later", async () => {
    const { source, destination } = await pair();
    const host = pageHost();
    host.bind("source-page", "source");
    destination.wv.adopt.mockImplementation(host.adopter("destination"));
    destination.pages.setSettleDelaysForTests({ waiting: [1], background: [1, 1] });
    // Unreadable through the commit (3 reads) and the one settle while the take waits (4 reads); readable after.
    loseCommitAnswer(7);
    await expect(destination.pages.takePageCommitted("tab")).rejects.toMatchObject({ name: "CommitUncertainError" });
    // Nothing was rolled back: the page stays bound here and the owners entry still names this view.
    expect(destination.pages.pages.value.tab.wvId).toBe("source-page");
    expect(destination.wv.close).not.toHaveBeenCalled();
    expect(host.pages.get("source-page")!.instance).toBe("destination");
    expect(ownersMap().tab).toMatchObject({ instance: "destination" });
    expect(record()).toMatchObject({ holder: "destination" }); // the commit had gone through
    // The background settle finds the committed record and publishes this view's page and epoch.
    await vi.waitFor(() => expect(ownersMap().tab).toMatchObject({ instance: "destination", wvId: "source-page", epoch: record().epoch }));
    await source.pages.ownershipBeat();
    expect(source.pages.pages.value.tab?.wvId).toBeUndefined();
    expect(source.wv.close).not.toHaveBeenCalled();
  });

  it("an uncertain commit keeps settling past its back-off while storage does not answer, then settles and frees the tab", async () => {
    const { destination } = await pair();
    const host = pageHost();
    host.bind("source-page", "source");
    destination.wv.adopt.mockImplementation(host.adopter("destination"));
    destination.pages.setSettleDelaysForTests({ waiting: [1], background: [1, 1] });
    loseCommitAnswer(Number.MAX_SAFE_INTEGER); // the destination's record reads keep failing
    await expect(destination.pages.takePageCommitted("tab")).rejects.toMatchObject({ name: "CommitUncertainError" });
    // Well past the two background delays: the transaction is still running (not dropped), so this document starts
    // no overlapping take of the tab, and the settling is still scheduled.
    await new Promise((r) => setTimeout(r, 50));
    expect(destination.pages.settlingTabsForTests()).toEqual(["tab"]);
    expect(ownersMap().tab).toMatchObject({ instance: "destination" });
    onRead = undefined; // storage answers again
    await vi.waitFor(() => expect(destination.pages.settlingTabsForTests()).toEqual([]));
    await vi.waitFor(() => expect(ownersMap().tab).toMatchObject({ instance: "destination", wvId: "source-page", epoch: record().epoch }));
    expect(record()).toMatchObject({ holder: "destination" });
    expect(record().txn).toBeUndefined();
    expect(destination.wv.close).not.toHaveBeenCalled();
  });

  it("an uncertain commit the tab moved on from is abandoned: the running id is released and the same document can take the tab again", async () => {
    const { source, destination } = await pair();
    const host = pageHost();
    host.bind("source-page", "source");
    destination.wv.adopt.mockImplementation(host.adopter("destination"));
    source.wv.adopt.mockImplementation(host.adopter("source"));
    destination.pages.setSettleDelaysForTests({ waiting: [1], background: [1, 1] });
    loseCommitAnswer(Number.MAX_SAFE_INTEGER);
    await expect(destination.pages.takePageCommitted("tab")).rejects.toMatchObject({ name: "CommitUncertainError" });
    const committed = record();
    expect(committed).toMatchObject({ holder: "destination" }); // the commit went through; its answer did not arrive
    // Meanwhile the source takes the tab back (it moves the record on past the destination's commit).
    await source.state.refreshTabs();
    await source.pages.takePageCommitted("tab");
    expect(record()).toMatchObject({ holder: "source" });
    expect(record().epoch).toBe(committed.epoch + 2);
    onRead = undefined;
    // The background settle finds the record moved on: final (abandoned), never rolled back or published.
    await vi.waitFor(() => expect(destination.pages.settlingTabsForTests()).toEqual([]));
    expect(ownersMap().tab).toMatchObject({ instance: "source" });
    await destination.pages.ownershipBeat(); // the record decides: the source holds it, so the page goes from here
    expect(destination.pages.pages.value.tab?.wvId).toBeUndefined();
    // The same document takes the tab again without waiting out a transaction it no longer runs.
    const started = Date.now();
    await destination.state.refreshTabs();
    await destination.pages.takePageCommitted("tab");
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(record()).toMatchObject({ holder: "destination" });
    expect(destination.pages.pages.value.tab.wvId).toBe("source-page");
    expect(host.pages.get("source-page")!.instance).toBe("destination");
  });

  it("an adoption back whose frame stream did not restart re-shows the page (retrying a failed show) instead of leaving it blank", async () => {
    const { source, destination } = await pair();
    await source.state.dispatch({ type: "activate", id: "tab", now: Date.now() });
    const el = document.createElement("div");
    el.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600);
    source.pages.setContainer(el);
    source.pages.scheduleSync();
    await vi.waitFor(() => expect(source.wv.show).toHaveBeenCalledWith("source-page"));
    const host = pageHost();
    host.bind("source-page", "source");
    destination.wv.adopt.mockImplementation(host.adopter("destination", { after: () => new Promise<void>(() => {}) }));
    const adoptBack = host.adopter("source");
    source.wv.adopt.mockImplementation(async (id: string, o?: { fence?: number }) => ({ ...(await adoptBack(id, o)), streamError: "The engine refused Page.startScreencast: Target closed" }));
    void destination.pages.takePageCommitted("tab");
    await vi.waitFor(() => expect(host.pages.get("source-page")).toMatchObject({ instance: "destination" }));
    storage.set("browser.handoff.tab.tab", { ...record(), txn: { ...record().txn, at: Date.now() - source.claim.HANDOFF_LEASE_MS - 1 } });
    source.wv.show.mockClear();
    source.wv.show.mockRejectedValueOnce(new Error("The engine refused Page.startScreencast: Target closed"));
    await source.pages.ownershipBeat(); // reclaims the stranded page: adopted back, but its stream did not restart
    await vi.waitFor(() => expect(record().txn).toBeUndefined());
    expect(host.pages.get("source-page")!.instance).toBe("source");
    // The cached "already shown" is dropped, so the page is shown again; the first show fails and is retried.
    await vi.waitFor(() => expect(source.wv.show).toHaveBeenCalledTimes(2), { timeout: 2_000 });
    expect(source.wv.show.mock.calls.every(([id]: any) => id === "source-page")).toBe(true);
    expect(source.pages.pages.value.tab.wvId).toBe("source-page");
  });

  it("a reclaim whose adoption fails keeps the tab stranded and takes the page back on a later beat", async () => {
    const { source, destination } = await pair();
    const host = pageHost();
    host.bind("source-page", "source");
    destination.wv.adopt.mockImplementation(host.adopter("destination", { after: () => new Promise<void>(() => {}) }));
    const adoptBack = host.adopter("source");
    let failures = 1;
    source.wv.adopt.mockImplementation(async (id: string, o?: { fence?: number }) => {
      if (failures-- > 0) throw new Error("the host is busy");
      return adoptBack(id, o);
    });
    void destination.pages.takePageCommitted("tab");
    await vi.waitFor(() => expect(host.pages.get("source-page")).toMatchObject({ instance: "destination" }));
    const moverTxn = { ...record().txn, at: Date.now() - source.claim.HANDOFF_LEASE_MS - 1 };
    storage.set("browser.handoff.tab.tab", { ...record(), txn: moverTxn });
    const epoch = record().epoch;
    await source.pages.ownershipBeat();
    await vi.waitFor(() => expect(record().epoch).toBe(epoch + 2)); // preempted, then ended
    expect(source.wv.adopt).toHaveBeenCalledTimes(1);
    expect(record()).toMatchObject({ holder: "source", txn: moverTxn }); // the stranded marker is back
    expect(host.pages.get("source-page")!.instance).toBe("destination");
    // A beat right away is held back; one after the back-off tries again and settles it.
    await source.pages.ownershipBeat();
    expect(source.wv.adopt).toHaveBeenCalledTimes(1);
    const later = Date.now() + 1_500;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => later);
    try {
      await source.pages.ownershipBeat();
      await vi.waitFor(() => expect(record().txn).toBeUndefined());
    } finally { clock.mockRestore(); }
    expect(record()).toMatchObject({ holder: "source" });
    expect(host.pages.get("source-page")!.instance).toBe("source");
    expect(source.pages.pages.value.tab.wvId).toBe("source-page");
    expect(source.wv.close).not.toHaveBeenCalled();
  });

  it("a wiped owner record restarts its epochs: the take raises its token past the host's and still adopts", async () => {
    const { destination } = await pair();
    const host = pageHost();
    host.bind("source-page", "source", 40); // adopted with token 40 before the record was lost
    destination.wv.adopt.mockImplementation(host.adopter("destination"));
    storage.delete("browser.handoff.tab.tab");
    await destination.pages.takePageCommitted("tab");
    expect(host.pages.get("source-page")).toMatchObject({ instance: "destination", fence: 41 });
    expect(record()).toMatchObject({ holder: "destination", epoch: 42 });
    expect(destination.pages.pages.value.tab.wvId).toBe("source-page");
  });
});

describe("shared owners map", () => {
  it("concurrent writers never drop another view's owner (every write is an exchange against what was read)", async () => {
    const a = await frame("a");
    await a.state.dispatch({ type: "open", id: "one", url: "https://one.example", activate: false, now: Date.now() });
    await a.state.dispatch({ type: "open", id: "two", url: "https://two.example", activate: false, now: Date.now() });
    const b = await frame("b");
    await b.state.refreshTabs();
    let raced = false;
    beforeWrite = async (instance, key) => {
      // `a` read the map and is writing its claim of "one"; `b` claims "two" in between.
      if (raced || instance !== "a" || key !== "browser.owners") return;
      raced = true;
      await b.pages.ensurePage(b.state.tabs.value.tabs.find((t) => t.id === "two")!);
    };
    await a.pages.ensurePage(a.state.tabs.value.tabs.find((t) => t.id === "one")!);
    expect(raced).toBe(true);
    expect(storage.get("browser.owners")).toMatchObject({ one: { instance: "a" }, two: { instance: "b" } });
  });

  it("a take that gives the tab back restores its owner without dropping one written meanwhile", async () => {
    const { source, destination } = await pair();
    await source.state.dispatch({ type: "open", id: "other", url: "https://other.example", activate: false, now: Date.now() });
    await destination.state.refreshTabs();
    destination.wv.create.mockRejectedValueOnce(new Error("no engine"));
    let raced = false;
    beforeWrite = async (instance, key) => {
      if (raced || instance !== "destination" || key !== "browser.owners") return;
      raced = true;
      await source.pages.ensurePage(source.state.tabs.value.tabs.find((t) => t.id === "other")!);
    };
    await expect(destination.pages.takePageCommitted("tab")).rejects.toThrow();
    expect(raced).toBe(true);
    expect(storage.get("browser.owners")).toMatchObject({ tab: { instance: "source" }, other: { instance: "source" } });
  });
});

describe("wv.probeAdoptFencing (the host capability probe)", () => {
  async function probeWith(answer: (args: unknown) => Promise<unknown>) {
    vi.resetModules();
    vi.doUnmock("./webview");
    const cap = vi.fn(async (_c: string, _o: string, args: unknown) => answer(args));
    vi.doMock("./mini", () => ({ mini: { cap, webview: { attach: (id: string) => ({ call: (op: string, a: Record<string, unknown> = {}) => cap("host.webview", op, { ...a, id }) }) } }, viewInstance: () => "v" }));
    const { wv } = await import("./webview");
    return { result: await wv.probeAdoptFencing("cr_wv_1"), cap };
  }
  const err = (code: string, message: string) => Object.assign(new Error(message), { code });

  it("adopts nothing that exists: an unknown id with an invalid token", async () => {
    const { cap } = await probeWith(async () => { throw err("invalid_input", "fence must be a non-negative integer."); });
    expect(cap).toHaveBeenCalledWith("host.webview", "adopt", { id: "cr_wv_1_fenceprobe", fence: -1 });
  });
  it("reads a token check as fencing, a missing page as an older host, anything else as inconclusive", async () => {
    expect((await probeWith(async () => { throw err("invalid_input", "fence must be a non-negative integer."); })).result).toBe("yes");
    expect((await probeWith(async () => { throw err("not_found", "That page is not open."); })).result).toBe("no");
    expect((await probeWith(async () => ({ id: "x", adopted: false }))).result).toBe("no");
    expect((await probeWith(async () => { throw err("timeout", "slow"); })).result).toBe("unknown");
  });
});

describe("adoption, the owners map and the record stay consistent under interleavings", () => {
  const record = () => storage.get("browser.handoff.tab.tab") as any;
  const ownersMap = () => storage.get("browser.owners") as any;

  it("a take that adopted the live page and then failed its owners write leaves a recoverable marker; the source takes the page back", async () => {
    const { source, destination } = await pair();
    const host = pageHost();
    host.bind("source-page", "source");
    // The host adopts the page for the mover; right after, storage refuses the read of its strict owners claim.
    destination.wv.adopt.mockImplementation(host.adopter("destination", {
      after: async () => { onRead = async (instance, key) => { if (instance === "destination" && key === "browser.owners") throw new Error("storage offline"); }; },
    }));
    source.wv.adopt.mockImplementation(host.adopter("source"));
    await expect(destination.pages.takePageCommitted("tab")).rejects.toThrow("storage offline");
    onRead = undefined;
    expect(host.pages.get("source-page")!.instance).toBe("destination"); // bound to the mover that did not commit
    expect(destination.pages.pages.value.tab?.wvId).toBeUndefined();
    // The record still names the source, with the mover's marker kept (already stale, under a retired document id).
    const txn = record().txn;
    expect(record()).toMatchObject({ holder: "source" });
    expect(txn).toMatchObject({ by: "destination" });
    expect(txn.doc.endsWith("~")).toBe(true);
    expect(Date.now() - txn.at).toBeGreaterThanOrEqual(source.claim.HANDOFF_LEASE_MS);
    // The source's next beat sees the tab stranded and adopts the page back with a higher token.
    await source.pages.ownershipBeat();
    await vi.waitFor(() => expect(record().txn).toBeUndefined());
    expect(record()).toMatchObject({ holder: "source" });
    expect(host.pages.get("source-page")!.instance).toBe("source");
    expect(source.pages.pages.value.tab.wvId).toBe("source-page");
    expect(source.wv.close).not.toHaveBeenCalled();
  });

  it("a take that failed before adopting clears its marker (nothing to recover)", async () => {
    const { destination } = await pair();
    destination.wv.create.mockImplementationOnce(async () => { throw new Error("Could not create replacement"); });
    await expect(destination.pages.takePageCommitted("tab")).rejects.toThrow();
    expect(record()).toMatchObject({ holder: "source" });
    expect(record().txn).toBeUndefined();
  });

  it("a mover preempted after its adoption cannot publish (or restore) an owners entry over the winner", async () => {
    const { source, destination } = await pair();
    const other = await frame("other");
    await other.state.refreshTabs();
    const host = pageHost();
    host.bind("source-page", "source");
    let resume: (() => void) | undefined;
    destination.wv.adopt.mockImplementation(host.adopter("destination", { after: () => new Promise<void>((r) => { resume = r; }) }));
    other.wv.adopt.mockImplementation(host.adopter("other"));
    const moving = destination.pages.takePageCommitted("tab").then(() => "applied", (e: Error) => e.name);
    await vi.waitFor(() => expect(resume).toBeDefined()); // the mover's adoption went through; it is paused after it
    expect(host.pages.get("source-page")!.instance).toBe("destination");
    // An explicit take preempts it, adopts with a higher token, commits and publishes, all while the mover is paused.
    await other.pages.takePageCommitted("tab");
    const won = ownersMap().tab;
    expect(won).toMatchObject({ instance: "other", wvId: "source-page", epoch: record().epoch });
    resume!();
    expect(await moving).toBe("FencedError");
    expect(ownersMap().tab).toMatchObject({ instance: "other", wvId: "source-page", epoch: won.epoch });
    expect(record()).toMatchObject({ holder: "other" });
    expect(record().txn).toBeUndefined(); // the preempted mover's abort did not restore anything over the winner
    expect(destination.pages.pages.value.tab?.wvId).toBeUndefined();
    expect(host.pages.get("source-page")!.instance).toBe("other");
    await source.pages.ownershipBeat();
    expect(source.pages.pages.value.tab?.wvId).toBeUndefined();
    expect(source.wv.close).not.toHaveBeenCalled();
    expect(ownersMap().tab.instance).toBe("other");
  });

  it("an adoption the host applied but did not answer (failed after the rebinding) leaves a recoverable marker, not a replacement", async () => {
    const { source, destination } = await pair();
    const host = pageHost();
    host.bind("source-page", "source");
    // The host rebinds the page to the mover, then the call fails (a stream that would not restart, a lost answer).
    destination.wv.adopt.mockImplementation(host.adopter("destination", { after: async () => { throw new Error("upstream: Target closed"); } }));
    source.wv.adopt.mockImplementation(host.adopter("source"));
    await expect(destination.pages.takePageCommitted("tab")).rejects.toThrow(/could not be moved/);
    expect(host.pages.get("source-page")!.instance).toBe("destination"); // bound to the mover, which does not know it
    expect(destination.wv.create).not.toHaveBeenCalled(); // no replacement that would strand the live page
    expect(destination.pages.pages.value.tab?.wvId).toBeUndefined();
    expect(ownersMap().tab).toMatchObject({ instance: "source", wvId: "source-page" });
    const txn = record().txn;
    expect(record()).toMatchObject({ holder: "source" });
    expect(txn).toMatchObject({ by: "destination" });
    expect(txn.doc.endsWith("~")).toBe(true); // the stranded marker, already stale
    // The source's next beat takes its page back with a higher token.
    await source.pages.ownershipBeat();
    await vi.waitFor(() => expect(record().txn).toBeUndefined());
    expect(record()).toMatchObject({ holder: "source" });
    expect(host.pages.get("source-page")!.instance).toBe("source");
    expect(source.pages.pages.value.tab.wvId).toBe("source-page");
    expect(source.wv.close).not.toHaveBeenCalled();
  });

  it("an adoption the host refused for a definite reason clears its marker (nothing was bound here)", async () => {
    const { destination } = await pair();
    destination.wv.adopt.mockResolvedValue({ id: "source-page", adopted: false, reason: "cross_window" });
    destination.wv.create.mockResolvedValueOnce({ id: "replacement", loading: false, kind: "native" });
    await destination.pages.takePageCommitted("tab");
    expect(destination.pages.pages.value.tab.wvId).toBe("replacement");
    expect(record()).toMatchObject({ holder: "destination" });
    expect(record().txn).toBeUndefined();
  });

  it("a delayed rollback of an older take never restores its owner over a newer take by the same view", async () => {
    const { source, destination } = await pair();
    destination.wv.create.mockResolvedValueOnce({ id: "slow", loading: true, kind: "native" });
    await destination.pages.takePage("tab"); // a replacement still loading: its rollback is deferred
    const older = ownersMap().tab;
    expect(older).toMatchObject({ instance: "destination", transferring: true });
    expect(typeof older.epoch).toBe("number");
    // A newer take by this same view replaces the entry (a higher epoch) before the older take's rollback runs.
    const newer = { instance: "destination", at: Date.now(), wvId: "newer-page", epoch: older.epoch + 3 };
    storage.set("browser.owners", { ...ownersMap(), tab: newer });
    destination.emit({ id: "slow", event: "loadError", error: "ERR_NAME_NOT_RESOLVED" });
    await vi.waitFor(() => expect(destination.wv.close).toHaveBeenCalledWith("slow"));
    await new Promise((r) => setTimeout(r, 20)); // let the queued restore run
    expect(ownersMap().tab).toMatchObject(newer); // the stale rollback left the newer entry alone
    expect(source.wv.close).not.toHaveBeenCalled();
    // The same rollback over its own entry still restores the previous owner.
    storage.set("browser.owners", { ...ownersMap(), tab: { instance: "source", at: Date.now(), wvId: "source-page" } });
    destination.wv.create.mockResolvedValueOnce({ id: "slow2", loading: true, kind: "native" });
    await source.pages.ownershipBeat();
    await destination.pages.takePage("tab");
    expect(ownersMap().tab).toMatchObject({ instance: "destination", transferring: true });
    destination.emit({ id: "slow2", event: "loadError", error: "ERR_NAME_NOT_RESOLVED" });
    await vi.waitFor(() => expect(ownersMap().tab).toMatchObject({ instance: "source", wvId: "source-page" }));
  });

  it("the holder the record names repairs an older or unstamped owners entry, and leaves a newer one to its take", async () => {
    const { destination } = await pair();
    const host = pageHost();
    host.bind("source-page", "source");
    destination.wv.adopt.mockImplementation(host.adopter("destination"));
    await destination.pages.takePageCommitted("tab");
    const epoch = record().epoch;
    expect(ownersMap().tab).toMatchObject({ instance: "destination", wvId: "source-page", epoch });
    for (const stale of [{ instance: "ghost", at: Date.now(), wvId: "source-page", epoch: epoch - 1 }, { instance: "ghost", at: Date.now() }]) {
      storage.set("browser.owners", { ...ownersMap(), tab: stale });
      await destination.pages.ownershipBeat();
      expect(ownersMap().tab).toMatchObject({ instance: "destination", wvId: "source-page", epoch });
      expect(destination.pages.pages.value.tab.wvId).toBe("source-page");
    }
    storage.set("browser.owners", { ...ownersMap(), tab: { instance: "newer", at: Date.now(), epoch: epoch + 1 } });
    await destination.pages.ownershipBeat();
    expect(ownersMap().tab.instance).toBe("newer");
    expect(destination.pages.pages.value.tab.wvId).toBe("source-page"); // the record still says it holds the page
  });
});
