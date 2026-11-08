import { describe, expect, it } from "vitest";
import { buildReport, safe } from "../src/core/report";
import { snapshot } from "./fixtures";

const PERSONAL = [/https?:/i, /:\/\//, /\/Users\//, /\/home\//, /[A-Z]:\\/, /@/, /\.(txt|pdf|docx?|xlsx?|png|jpe?g)\b/i];

describe("the diagnostics report", () => {
  const text = buildReport({ snapshot: snapshot(), appVersion: "1.0.0", now: Date.UTC(2026, 10, 8, 14, 2, 9) });

  it("holds versions, the system, the engine, the process table and the sizes", () => {
    expect(text).toContain("Mini diagnostics (System Monitor 1.0.0)");
    expect(text).toContain("Created 2026-11-08T14:02:09Z");
    expect(text).toContain("Mini 0.1.0 (desktop)");
    expect(text).toContain("Operating system: linux x86_64, Linux (Ubuntu 24.04), kernel 6.8.0");
    expect(text).toContain("Built-in web engine: WebKitGTK");
    expect(text).toContain("Engine packs running: Chromium engine");
    expect(text).toContain("8 processor cores, 16 GB of memory");
    expect(text).toMatch(/Total: 12% CPU, 640 MB memory, 7 processes/);
    expect(text).toMatch(/WebKitWebProcess\s+page/);
    expect(text).toMatch(/Caches\s+400 MB\s+3000/);
    expect(text).toContain("Caches Mini can clear: 380 MB");
    expect(text).toContain("Event loop lag: 0.12 ms now");
  });

  it("holds no address, path, file name, e-mail or personal name", () => {
    for (const re of PERSONAL) expect(text, String(re)).not.toMatch(re);
  });

  it("hides anything odd that reaches it, even a hostile process or service name", () => {
    const s = snapshot();
    s.groups[1]!.procs[0]!.name = "https://example.com/private?token=1";
    s.groups[1]!.procs[1]!.name = "/Users/vinny/secret-plans.docx";
    s.groups[3]!.procs[0]!.name = "C:\\Users\\vinny\\notes.txt";
    s.groups.push({ id: "service:dev.x/y", kind: "service", label: "me@example.com", appId: "dev.x", processes: 1, cpu: 0, rssBytes: 1, procs: [{ pid: 9, name: "ok-name", role: "main\nroot", cpu: 0, rssBytes: 1 }] });
    s.notes = ["see https://example.com"];
    s.host.osVersion = "/etc/passwd";
    const t = buildReport({ snapshot: s, appVersion: "1.0.0", now: 0 });
    for (const re of PERSONAL) expect(t, String(re)).not.toMatch(re);
    expect(t).not.toContain("vinny");
    expect(t).not.toContain("secret-plans");
    expect(t).not.toContain("passwd");
    expect(t).toContain("(hidden)");
    expect(t).toContain("ok-name");
  });

  it("says when the disk has not been measured, and when it was counted partly", () => {
    const s = snapshot();
    s.disk = { ...s.disk, scannedAt: null, categories: [], totalBytes: 0 };
    expect(buildReport({ snapshot: s, appVersion: "1", now: 0 })).toContain("Not measured yet.");
    const p = snapshot();
    p.disk = { ...p.disk, partial: true };
    expect(buildReport({ snapshot: p, appVersion: "1", now: 0 })).toContain("counted partly");
  });
});

describe("safe", () => {
  it("keeps plain names and cuts long ones", () => {
    expect(safe("WebKitWebProcess")).toBe("WebKitWebProcess");
    expect(safe("dev.mini.editor")).toBe("dev.mini.editor");
    expect(safe("Process (2)")).toBe("Process (2)");
    expect(safe("x".repeat(80))).toHaveLength(48);
  });
  it("replaces addresses, paths, e-mails and odd characters", () => {
    for (const bad of ["https://a.b", "a/b", "a\\b", "me@x.y", "~/x", "<script>", "", "   ", null, undefined]) expect(safe(bad)).toBe("(hidden)");
    expect(safe("", "-")).toBe("-");
  });
});
