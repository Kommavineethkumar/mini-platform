// @vitest-environment happy-dom
// Look again (Labs): every browsing-data clear the shell makes tells the Browser frames the range it deleted, once the host
// answered and only while Look again is on, so a Browser in view forgets the kept text of those pages at once.
import { afterEach, describe, expect, it, vi } from "vitest";

const broadcast = vi.fn();
const frames = vi.fn((_app: string): { appId: string; ready: boolean }[] => []);
vi.mock("../frame/bridge", async (real) => ({
  ...(await real<typeof import("../frame/bridge")>()),
  broadcast: (...a: unknown[]) => broadcast(...a),
  framesOf: (app: string) => frames(app),
}));

/** A stand-in BroadcastChannel: what each channel posted, and a way to deliver another window's message to listeners. */
const posted: { name: string; data: unknown }[] = [];
const open = new Set<FakeChannel>();
class FakeChannel {
  private readonly fns = new Set<(e: MessageEvent) => void>();
  constructor(readonly name: string) { open.add(this); }
  postMessage(data: unknown) { posted.push({ name: this.name, data }); }
  addEventListener(_t: string, fn: (e: MessageEvent) => void) { this.fns.add(fn); }
  removeEventListener(_t: string, fn: (e: MessageEvent) => void) { this.fns.delete(fn); }
  close() { open.delete(this); }
  deliver(data: unknown) { for (const fn of this.fns) fn({ data } as MessageEvent); }
}
vi.stubGlobal("BroadcastChannel", FakeChannel);

const { api } = await import("../api/client");
const { BROWSER_APP } = await import("./labs");
const { AGENT_STORAGE_CLEARED_COMMAND, HISTORY_CLEARED_CHANNEL, HISTORY_CLEARED_COMMAND, clearBrowsingHistory, clearedArgs, readClearedWord, relayClearedWord, startClearedRelay, tellBrowsersCleared } = await import("./historyCleared");

const lookAgain = (on: unknown) => vi.spyOn(api, "settings").mockImplementation(async (id: string) => (id === BROWSER_APP ? { labsLookAgain: on } : {}));

afterEach(() => { vi.restoreAllMocks(); broadcast.mockReset(); frames.mockReset(); frames.mockReturnValue([]); posted.length = 0; });

describe("clearedArgs", () => {
  it("is the range in times only, and nothing for an agent-only clear", () => {
    expect(clearedArgs({}, 50)).toEqual({ until: 50 });
    expect(clearedArgs({ since: 10 }, 50)).toEqual({ since: 10, until: 50 });
    expect(clearedArgs({ agentOnly: true }, 50)).toBeNull();
  });
});

describe("tellBrowsersCleared", () => {
  it("tells only Browser frames, while Look again is on", async () => {
    lookAgain(true);
    expect(await tellBrowsersCleared({ since: 10 }, 50)).toBe(true);
    expect(broadcast).toHaveBeenCalledTimes(1);
    const [msg, only] = broadcast.mock.calls[0] as [unknown, (c: { appId: string }) => boolean];
    expect(msg).toEqual({ type: "command", name: HISTORY_CLEARED_COMMAND, args: { since: 10, until: 50 } });
    expect(only({ appId: BROWSER_APP })).toBe(true);
    expect(only({ appId: "dev.mini.notes" })).toBe(false);
  });

  it("tells them too while only Find pages by what they said is on", async () => {
    vi.spyOn(api, "settings").mockResolvedValue({ labsLookAgain: false, labsPageWords: true } as never);
    expect(await tellBrowsersCleared({ since: 10 }, 50)).toBe(true);
    expect(broadcast).toHaveBeenCalledTimes(1);
  });

  it("says nothing with the switch off, for an agent-only clear, or when the switch can't be read", async () => {
    lookAgain(false);
    expect(await tellBrowsersCleared({}, 50)).toBe(false);
    vi.restoreAllMocks();
    lookAgain(true);
    expect(await tellBrowsersCleared({ agentOnly: true }, 50)).toBe(false);
    vi.restoreAllMocks();
    vi.spyOn(api, "settings").mockRejectedValue(new Error("locked"));
    expect(await tellBrowsersCleared({}, 50)).toBe(false);
    expect(broadcast).not.toHaveBeenCalled();
  });
});

describe("clearBrowsingHistory", () => {
  it("clears through the host, answers its count, then tells the Browser the range up to when it asked", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_000);
    lookAgain(true);
    const clear = vi.spyOn(api, "clearBrowsingHistory").mockResolvedValue({ cleared: 7 });
    expect(await clearBrowsingHistory({ since: 400 })).toEqual({ cleared: 7 });
    expect(clear).toHaveBeenCalledWith({ since: 400 });
    await vi.waitFor(() => expect(broadcast).toHaveBeenCalledTimes(1));
    expect(broadcast.mock.calls[0]?.[0]).toMatchObject({ args: { since: 400, until: 1_000 } });
  });

  it("tells nothing when the host refused the clear", async () => {
    lookAgain(true);
    vi.spyOn(api, "clearBrowsingHistory").mockRejectedValue(new Error("no"));
    await expect(clearBrowsingHistory({})).rejects.toThrow("no");
    await new Promise((r) => setTimeout(r, 0));
    expect(broadcast).not.toHaveBeenCalled();
  });
});

describe("agent storage cleared", () => {
  const agentWords = () => broadcast.mock.calls.filter((c) => (c[0] as { name?: string }).name === AGENT_STORAGE_CLEARED_COMMAND);

  it("tells the Browser frames once the host cleared it, without waiting for Look again", async () => {
    lookAgain(false);
    vi.spyOn(api, "clearBrowsingHistory").mockResolvedValue({ cleared: 3, agentStorage: 2 });
    expect(await clearBrowsingHistory({ agentStorage: true })).toEqual({ cleared: 3, agentStorage: 2 });
    expect(agentWords()).toHaveLength(1);
    expect(agentWords()[0]?.[0]).toEqual({ type: "command", name: AGENT_STORAGE_CLEARED_COMMAND, args: {} });
    // Only Browser frames are told.
    const only = agentWords()[0]?.[1] as (c: { appId: string }) => boolean;
    expect(only({ appId: BROWSER_APP })).toBe(true);
    expect(only({ appId: "dev.mini.files" })).toBe(false);
  });

  it("says nothing when agent storage was not part of the clear, or when the host refused it", async () => {
    lookAgain(true);
    vi.spyOn(api, "clearBrowsingHistory").mockResolvedValueOnce({ cleared: 1 });
    await clearBrowsingHistory({});
    vi.spyOn(api, "clearBrowsingHistory").mockRejectedValueOnce(new Error("no"));
    await expect(clearBrowsingHistory({ agentStorage: true })).rejects.toThrow("no");
    await new Promise((r) => setTimeout(r, 0));
    expect(agentWords()).toHaveLength(0);
  });
});

describe("other windows (a clear made where no Browser frame is open)", () => {
  const word = (o: Record<string, unknown> = {}) => ({ kind: "cleared", id: "other-window", until: 50, ...o });
  const readyBrowser = () => frames.mockImplementation((app: string) => (app === BROWSER_APP ? [{ appId: BROWSER_APP, ready: true }] : []));

  it("reads another window's word as a range of times only, and nothing else", () => {
    expect(readClearedWord(word({ since: 10, url: "https://example.com/" }), "me")).toEqual({ since: 10, until: 50 });
    expect(readClearedWord(word(), "me")).toEqual({ until: 50 });
    expect(readClearedWord(word(), "other-window")).toBeNull();
    expect(readClearedWord(word({ since: 60 }), "me")).toBeNull();
    expect(readClearedWord(word({ until: Number.NaN }), "me")).toBeNull();
    expect(readClearedWord(word({ since: "10" }), "me")).toBeNull();
    expect(readClearedWord(word({ kind: "used" }), "me")).toBeNull();
    expect(readClearedWord(word({ id: "" }), "me")).toBeNull();
    expect(readClearedWord(null, "me")).toBeNull();
    expect(readClearedWord("cleared", "me")).toBeNull();
  });

  it("posts the range to the other windows when the clear is told, only while Look again is on", async () => {
    lookAgain(true);
    expect(await tellBrowsersCleared({ since: 10 }, 50)).toBe(true);
    expect(posted).toHaveLength(1);
    expect(posted[0]?.name).toBe(HISTORY_CLEARED_CHANNEL);
    const sent = posted[0]?.data as Record<string, unknown>;
    expect(Object.keys(sent).sort()).toEqual(["id", "kind", "since", "until"]);
    expect(sent).toMatchObject({ kind: "cleared", since: 10, until: 50 });
    expect(open.size).toBe(0);
    vi.restoreAllMocks();
    lookAgain(false);
    expect(await tellBrowsersCleared({}, 60)).toBe(false);
    expect(await tellBrowsersCleared({ agentOnly: true }, 60)).toBe(false);
    expect(posted).toHaveLength(1);
  });

  it("tells this window's Browser frames on another window's word, and never passes it on", async () => {
    lookAgain(true);
    readyBrowser();
    expect(await relayClearedWord(word({ since: 10 }))).toBe(true);
    expect(broadcast).toHaveBeenCalledTimes(1);
    const [msg, only] = broadcast.mock.calls[0] as [unknown, (c: { appId: string }) => boolean];
    expect(msg).toEqual({ type: "command", name: HISTORY_CLEARED_COMMAND, args: { since: 10, until: 50 } });
    expect(only({ appId: BROWSER_APP })).toBe(true);
    expect(only({ appId: "dev.mini.notes" })).toBe(false);
    expect(posted).toHaveLength(0);
  });

  it("does nothing with no ready Browser frame (without asking the host), with the switch off, or for a stray message", async () => {
    const settings = lookAgain(true);
    frames.mockReturnValue([{ appId: BROWSER_APP, ready: false }]);
    expect(await relayClearedWord(word())).toBe(false);
    expect(settings).not.toHaveBeenCalled();
    readyBrowser();
    expect(await relayClearedWord({ kind: "cleared", until: 50 })).toBe(false);
    vi.restoreAllMocks();
    lookAgain(false);
    expect(await relayClearedWord(word())).toBe(false);
    vi.restoreAllMocks();
    vi.spyOn(api, "settings").mockRejectedValue(new Error("locked"));
    expect(await relayClearedWord(word())).toBe(false);
    expect(broadcast).not.toHaveBeenCalled();
  });

  it("listens on the shared channel for the life of the window, ignores its own word, and stops", async () => {
    lookAgain(true);
    readyBrowser();
    const stop = startClearedRelay();
    expect(startClearedRelay()).toBeTypeOf("function");
    expect(open.size).toBe(1);
    const ch = [...open][0] as FakeChannel;
    expect(ch.name).toBe(HISTORY_CLEARED_CHANNEL);
    ch.deliver(word({ since: 5 }));
    await vi.waitFor(() => expect(broadcast).toHaveBeenCalledTimes(1));
    // This window's own clear goes out on the same channel, and its own word coming back is not taken for another's.
    expect(await tellBrowsersCleared({ since: 7 }, 70)).toBe(true);
    expect(broadcast).toHaveBeenCalledTimes(2);
    expect(posted).toHaveLength(1);
    ch.deliver(posted[0]?.data);
    await new Promise((r) => setTimeout(r, 0));
    expect(broadcast).toHaveBeenCalledTimes(2);
    stop();
    expect(open.size).toBe(0);
    ch.deliver(word());
    await new Promise((r) => setTimeout(r, 0));
    expect(broadcast).toHaveBeenCalledTimes(2);
  });
});
