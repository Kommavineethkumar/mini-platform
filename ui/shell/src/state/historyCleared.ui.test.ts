// @vitest-environment happy-dom
// Look again (Labs): every browsing-data clear the shell makes tells the Browser frames the range it deleted, once the host
// answered and only while Look again is on, so a Browser in view forgets the kept text of those pages at once.
import { afterEach, describe, expect, it, vi } from "vitest";

const broadcast = vi.fn();
vi.mock("../frame/bridge", async (real) => ({ ...(await real<typeof import("../frame/bridge")>()), broadcast: (...a: unknown[]) => broadcast(...a) }));

const { api } = await import("../api/client");
const { BROWSER_APP } = await import("./labs");
const { HISTORY_CLEARED_COMMAND, clearBrowsingHistory, clearedArgs, tellBrowsersCleared } = await import("./historyCleared");

const lookAgain = (on: unknown) => vi.spyOn(api, "settings").mockImplementation(async (id: string) => (id === BROWSER_APP ? { labsLookAgain: on } : {}));

afterEach(() => { vi.restoreAllMocks(); broadcast.mockReset(); });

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
