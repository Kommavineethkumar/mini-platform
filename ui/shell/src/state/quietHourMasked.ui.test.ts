// @vitest-environment happy-dom
// Round two hundred and twenty-seven: Quiet hour's entry for a request it sorts names the request by its summary masked
// (./summaryShown.ts), so its log, its account and anything that shows them never hold a card or routing number in full. The
// request itself, still waiting, is as written.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApprovalRequest } from "@mini/types";
import { api } from "../api/client";
import { labQuiet } from "./labSignals";
import { dismissedRequests, islands, pendingRequests, tide, toasts } from "./store";
import { applyProactiveSettings } from "./proactive";
import { quietLog, resetQuietForTest, startQuiet, wireQuiet } from "./quietHour";

const req = (id: string, over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id, kind: "action", actor: { kind: "agent", runId: "r1", appId: "dev.mini.agent" }, appId: "dev.mini.agent", summary: "Pay card 5555 5555 5555 4444 and routing 021000021", detail: {}, risk: "medium",
  status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 3_600_000, routedTo: "shell", ...over,
});
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(new Date(2026, 11, 9, 14, 0, 0).getTime());
  resetQuietForTest();
  applyProactiveSettings({});
  vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  vi.spyOn(api, "proactive").mockResolvedValue({ dnd: true, apps: [] } as never);
  vi.spyOn(api, "requests").mockResolvedValue([]);
  labQuiet.value = true;
  wireQuiet();
});
afterEach(() => {
  resetQuietForTest();
  labQuiet.value = false;
  toasts.value = []; tide.value = []; pendingRequests.value = []; islands.value = {}; dismissedRequests.value = new Set();
  applyProactiveSettings({});
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("quiet hour's entry for a request", () => {
  it("names it by its summary with card and routing numbers masked, and leaves the request as written", async () => {
    await startQuiet(60);
    pendingRequests.value = [req("a")];
    await flush();
    const e = quietLog.value.find((x) => x.requestId === "a");
    expect(e?.text).toBe("Pay card •••• 4444 and routing •••••• 021");
    expect(JSON.stringify(quietLog.value)).not.toMatch(/5555 5555|021000021/);
    expect(pendingRequests.value[0]?.summary).toBe("Pay card 5555 5555 5555 4444 and routing 021000021");
  });
});
