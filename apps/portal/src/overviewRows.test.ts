// PTL-24: the Admin overview's waiting row and health row.
import { describe, expect, it } from "vitest";
import { healthRow, waitedFor, waitingRow } from "./overviewRows";
import type { HealthComponent } from "./portal";

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const comp = (id: string, label: string, status: HealthComponent["status"] = "healthy") =>
  ({ id, label, status, affectedWorkflow: "", observedAt: NOW, ageMs: 0, detail: "", nextCheck: "" }) as HealthComponent;

describe("waitedFor", () => {
  it("says the largest whole unit", () => {
    expect(waitedFor(2 * DAY + 5)).toBe("2 days");
    expect(waitedFor(DAY)).toBe("1 day");
    expect(waitedFor(3 * 3_600_000)).toBe("3 hours");
    expect(waitedFor(60_000)).toBe("1 minute");
    expect(waitedFor(10_000)).toBe("under a minute");
  });
});

describe("waitingRow", () => {
  it("counts what waits and how long the oldest has waited", () => {
    const r = waitingRow([{ createdAt: NOW - DAY }], [{ requestedAt: NOW - 2 * DAY - 1 }, { requestedAt: NOW - 60_000 }], NOW);
    expect(r).toEqual({ total: 3, line: "2 listings, 1 agent request", oldest: "Oldest waiting 2 days" });
  });
  it("is null when nothing waits", () => {
    expect(waitingRow([], [], NOW)).toBeNull();
  });
  it("leaves the age out when no row says when it was asked", () => {
    expect(waitingRow([], [{ requestedAt: undefined as unknown as number }], NOW)).toEqual({ total: 1, line: "1 listing", oldest: null });
  });
});

describe("healthRow", () => {
  it("names the components and says all report healthy", () => {
    expect(healthRow({ overall: "healthy", components: [comp("gw", "Gateway"), comp("sso", "SSO"), comp("siem", "SIEM")] }))
      .toEqual({ healthy: true, title: "Gateway, SSO and SIEM", line: "All reporting", pill: "Healthy" });
  });
  it("names only the components that need attention", () => {
    expect(healthRow({ overall: "attention", components: [comp("gw", "Gateway"), comp("b", "Backups", "stale")] }))
      .toEqual({ healthy: false, title: "Server health", line: "Backups: out of date", pill: "Needs attention" });
  });
  it("trusts the server's overall word even when every component reads healthy", () => {
    expect(healthRow({ overall: "attention", components: [comp("gw", "Gateway")] })?.pill).toBe("Needs attention");
  });
  it("shows nothing for a report with no components", () => {
    expect(healthRow({ overall: "healthy", components: [] })).toBeNull();
  });
});
