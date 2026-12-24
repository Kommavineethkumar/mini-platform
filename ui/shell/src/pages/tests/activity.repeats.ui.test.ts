// @vitest-environment happy-dom
// Activity: the same thing done again and again is one line that says how often, and an export still has each one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import type { ActivityEvent } from "@mini/types";
import { ActivityPage } from "../activity";
import { eventLine, foldRepeats, SAME_WITHIN_MS } from "../activity/logic";
import { invalidateLoadCache } from "../common/hooks";
import type { PageProps } from "../common/shell";

const now = Date.now();
const ev = (n: number, summary: string, over: Partial<ActivityEvent> = {}): ActivityEvent => ({
  id: `a${1000 - n}`, at: now - 60_000 - n * 1000, actor: { kind: "app", appId: "dev.mini.agent" }, appId: "dev.mini.agent", kind: "action.invoke", action: "agent.bot.work.v1", summary, result: "ok", detail: { sideEffect: "local" }, ...over } as ActivityEvent);
const line = (e: ActivityEvent) => e.summary ?? "";
const read = (l: ActivityEvent[]) => { const { rows, repeats } = foldRepeats(l, line); return rows.map((r) => `${line(r)}${repeats.has(r.id) ? ` x${repeats.get(r.id)?.times}` : ""}`); };

describe("foldRepeats", () => {
  it("makes one line of the same thing in a row, the newest, and keeps the order", () => {
    expect(read([ev(1, "Work"), ev(2, "Work"), ev(3, "Work"), ev(4, "Note"), ev(5, "Work")])).toEqual(["Work x3", "Note", "Work"]);
    const { rows, repeats } = foldRepeats([ev(1, "Work"), ev(2, "Work")], line);
    expect(rows[0]?.id).toBe("a999");
    expect(repeats.get("a999")).toEqual({ times: 2, since: now - 62_000, workspaces: [] });
  });
  it("leaves apart what differs in who or how it ended, and what did not work", () => {
    expect(read([ev(1, "Work"), ev(2, "Work", { actor: { kind: "user" } })])).toHaveLength(2);
    expect(read([ev(1, "Work", { result: "error" }), ev(2, "Work", { result: "error" }), ev(3, "Work", { result: "denied" })])).toHaveLength(3);
    expect(read([ev(1, "Work"), ev(2, "Work", { kind: "request.decided" }), ev(3, "Work", { kind: "request.decided" })])).toHaveLength(3);
  });
  it("counts the workspaces it was in", () => {
    const at = (workspace: string) => ({ context: { workspace } as never });
    expect(foldRepeats([ev(1, "Work", at("a")), ev(2, "Work", at("b")), ev(3, "Work", at("a"))], line).repeats.get("a999")).toMatchObject({ times: 3, workspaces: ["a", "b"] });
  });
  it("two occasions stay two lines, and a long run of close ones is one", () => {
    const gap = SAME_WITHIN_MS / 1000;
    expect(read([ev(0, "Work"), ev(gap + 1, "Work")])).toEqual(["Work", "Work"]);
    expect(read([ev(0, "Work"), ev(gap - 1, "Work"), ev(2 * gap - 2, "Work")])).toEqual(["Work x3"]);
  });
});

describe("the Activity page", () => {
  let root: HTMLElement;
  beforeEach(() => { invalidateLoadCache(); root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); });
  it("says how many times, in the list and in the details", async () => {
    vi.spyOn(api, "activity").mockImplementation(async (f) => (f?.before ? [] : [ev(1, "Run a bot's work"), ev(2, "Run a bot's work"), ev(3, "Run a bot's work"), ev(4, "Made a note", { action: "notes.create.v1", appId: "dev.mini.notes" })]));
    vi.spyOn(api, "activityStats").mockResolvedValue({ days: [], totals: {} } as never);
    vi.spyOn(api, "agents").mockResolvedValue([]);
    const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
    act(() => { render(h(ActivityPage, { navigate: vi.fn(), openApp: () => {}, toast: () => {}, params: {} } as unknown as PageProps), root); });
    await settle();
    const rows = [...root.querySelectorAll<HTMLElement>("tbody tr")];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain("3 times");
    expect(rows[1]?.textContent).not.toContain("times");
    act(() => { rows[0]?.click(); });
    await settle();
    expect(document.body.textContent).toMatch(/Times3, since \d/);
  });
});

describe("a reminder that came", () => {
  const line = (summary: string, action = "platform.reminder.fire.v1") => eventLine({ kind: "schedule.run", summary, action, actor: { kind: "app", appId: "dev.mini.platform" } } as never, {});
  it("says what it was, not how the host waited for it", () => {
    expect(line("Scheduled run of 5-minute timer is up (Every 6 minutes) finished")).toBe("5-minute timer is up");
    expect(line("Scheduled run of Call Sam (work) (Daily at 09:00) finished")).toBe("Reminder: Call Sam (work)");
  });
  it("leaves one that did not run, and any other routine, in the host's words", () => {
    expect(line("Scheduled run of Tea failed")).toBe("Scheduled run of Tea failed");
    expect(line("Scheduled run of Digest (Daily at 09:00) finished", "agent.digest.v1")).toContain("Scheduled run of Digest");
  });
});
