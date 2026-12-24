// @vitest-environment happy-dom
// Flow SET-29: Settings › Diagnostics shows a live Host and Shell summary from what the shell already reads, and Copy
// diagnostics puts a report on the clipboard that holds versions, counts and settings only: no portal address, profile,
// path, linked app's id or anything else personal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, type HostStatus } from "../../api/client";
import { apps, layout } from "../../state/store";
import { HostShellSummary, LIVE_MS } from "../settings/DiagnosticsSummary";
import { diagnosticsReport, diagnosticsSummary, engineFamily, plain, uptimeText } from "../settings/diagnosticsReport";
/** The value, or a failed test naming what was missing. */
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const ST: HostStatus = { version: "1.4.2", role: "desktop", profile: "vinny-personal", uptimeMs: 2 * 3600_000 + 5 * 60_000, relaySession: "rs_123", portals: [{ id: "p1", url: "https://acme.example/portal", status: "connected" }], api: "v1", dev: false };
const app = (id: string, o: Record<string, unknown> = {}) => ({ id, version: "1.0.0", enabled: true, source: "local", scope: { kind: "user" }, manifest: { name: id, category: "x", capabilities: [], views: [] }, ...o }) as never;

describe("the words", () => {
  const input = {
    status: ST,
    apps: [{ id: "dev.mini.notes", version: "2.6.0", enabled: true }, { id: "dev.mini.sysmon", version: "1.0.0", enabled: false }, { id: "com.vinny.secret-project", version: "0.0.1", enabled: true, source: "dev" }],
    shell: { panes: 2, frames: 3, heapBytes: 52 * 1024 * 1024, engine: "WebKit", platform: "macos" },
    settings: { theme: "system", motion: "full" },
  };
  it("summarises the host and the shell", () => {
    const s = diagnosticsSummary(input);
    expect(s.host).toEqual([
      { label: "Version", value: "Mini 1.4.2" }, { label: "Runs as", value: "Desktop app" }, { label: "Running for", value: "2 h 5 min" },
      { label: "Relay", value: "A paired session is open" }, { label: "Portals", value: "1 portal (connected)" },
    ]);
    expect(s.shell).toEqual([
      { label: "This window", value: "2 panes · 3 app frames" }, { label: "Apps", value: "2 on of 3 installed · 1 linked for development" },
      { label: "Shell memory", value: "52 MB (script heap)" }, { label: "Engine", value: "WebKit on macOS" },
    ]);
    expect(diagnosticsSummary({ ...input, status: null }).host).toEqual([{ label: "Host", value: "Not answering" }]);
  });
  it("copies nothing personal", () => {
    const r = diagnosticsReport(input, Date.UTC(2026, 11, 11, 9, 30));
    expect(r).toContain("Created 2026-12-11T09:30:00Z");
    expect(r).toContain("Version: Mini 1.4.2");
    expect(r).toContain("dev.mini.notes 2.6.0");
    expect(r).toContain("dev.mini.sysmon 1.0.0 (off)");
    expect(r).toContain("a linked development app 0.0.1");
    expect(r).toContain("theme: system");
    for (const never of ["acme.example", "https://", "vinny", "secret-project", "rs_123"]) expect(r).not.toContain(never);
  });
  it("hides a word that looks like a path or an address", () => {
    expect(plain("/Users/vinny/x")).toBe("(hidden)");
    expect(plain("me@example.com")).toBe("(hidden)");
    expect(plain("C:\\Users")).toBe("(hidden)");
    expect(plain("connected")).toBe("connected");
    expect(uptimeText(90_000)).toBe("1 min");
    expect(engineFamily("Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko)")).toBe("WebKit");
    expect(engineFamily("Mozilla/5.0 AppleWebKit/537.36 Chrome/131.0 Safari/537.36")).toBe("Chromium");
  });
});

describe("the page part", () => {
  let root: HTMLDivElement;
  const toast = vi.fn();
  beforeEach(() => {
    vi.useFakeTimers();
    root = document.createElement("div"); document.body.appendChild(root);
    apps.value = [app("dev.mini.notes"), app("dev.mini.browser", { enabled: false })];
    layout.value = { mode: 1, items: [{ id: "a", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] } as never;
    toast.mockClear();
  });
  afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.useRealTimers(); apps.value = []; });

  it("reads the host again while it is open and copies the report", async () => {
    const status = vi.spyOn(api, "status").mockResolvedValue(ST);
    const write = vi.fn(async (_t: string) => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText: write }, configurable: true });
    await act(async () => { render(h(HostShellSummary, { toast }), root); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const box = must(root.querySelector<HTMLElement>('[data-testid="diagnostics-summary"]'), "summary");
    expect(box.textContent).toContain("Mini 1.4.2");
    expect(box.textContent).toContain("1 pane · 0 app frames");
    expect(box.textContent).toContain("1 on of 2 installed");
    expect(box.textContent).not.toContain("acme.example");
    const calls = status.mock.calls.length;
    await act(async () => { vi.advanceTimersByTime(LIVE_MS + 10); await Promise.resolve(); });
    expect(status.mock.calls.length).toBeGreaterThan(calls);
    const copy = must([...root.querySelectorAll("button")].find((b) => b.textContent?.includes("Copy diagnostics")), "Copy diagnostics");
    await act(async () => { copy.click(); await Promise.resolve(); });
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0]?.[0]).toContain("Mini diagnostics");
    expect(write.mock.calls[0]?.[0]).not.toContain("vinny-personal");
    expect(toast).toHaveBeenCalledWith(expect.stringContaining("Diagnostics copied"));
  });
  it("says so in the failure tone when the clipboard refuses", async () => {
    vi.spyOn(api, "status").mockRejectedValue(new Error("down"));
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => { throw new Error("no"); } }, configurable: true });
    await act(async () => { render(h(HostShellSummary, { toast }), root); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(root.textContent).toContain("Not answering");
    const copy = must([...root.querySelectorAll("button")].find((b) => b.textContent?.includes("Copy diagnostics")), "Copy diagnostics");
    await act(async () => { copy.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(toast).toHaveBeenCalledWith(expect.stringContaining("could not copy"), undefined, "error");
  });
});
