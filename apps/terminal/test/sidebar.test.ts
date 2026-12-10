import type { PtySession } from "@mini/sdk";
import { describe, expect, it } from "vitest";
import { orderSessions, sidebarEntries } from "../src/sessions";

describe("sidebar entries", () => {
  it("publishes running sessions as `session` entries and marks the one in view", () => {
    const list = orderSessions([
      { id: "p1", cwd: "/home/v/mini", shell: "/bin/zsh", status: "running", startedAt: 10 } as any,
      { id: "p2", cwd: "/tmp", shell: "/bin/bash", status: "exited", exitCode: 0 } as any,
      { id: "p3", cwd: "/srv", shell: "/bin/zsh", status: "running", startedAt: 20 } as any,
    ]);
    const e = sidebarEntries(list, "p3");
    expect(e.map((x) => [x.id, x.kind, x.title, x.subtitle, x.openedAt, x.state?.active])).toEqual([
      ["p1", "session", "zsh · mini", "/home/v/mini", 10, false],
      ["p3", "session", "zsh · srv", "/srv", 20, true],
    ]);
    // Without an agent an entry is exactly what it was before Labs: Agent status.
    expect(e[0]).toEqual({ id: "p1", kind: "session", title: "zsh · mini", subtitle: "/home/v/mini", openedAt: 10, state: { active: false } });
  });
  it("names the agent a session runs and says whether it works or waits for you (Labs: Agent status)", () => {
    const session = (id: string, program: Record<string, unknown> | null, extra: Record<string, unknown> = {}) => ({ id, cwd: "/home/v/mini", shell: "/bin/zsh", status: "running", startedAt: 10, program, ...extra }) as PtySession;
    const list = [
      session("p1", { state: "working", app: "claude", at: 900 }),
      session("p2", { state: "blocked", kind: "permission", app: "codex", at: 900 }),
      session("p3", { state: "working", app: "something-else", at: 900 }, { lastOutputAt: 1 }),
      session("p4", null),
    ];
    const e = sidebarEntries(orderSessions(list, 1_000_000), "p1");
    expect(e.map((x) => [x.id, x.badge, x.subtitle, x.state])).toEqual([
      ["p1", "Claude", "/home/v/mini", { active: true, agent: true, loading: true, unread: false }],
      ["p2", "Codex", "/home/v/mini", { active: false, agent: true, loading: false, unread: true }],
      // Said working long ago and printed nothing since: no spinner. An unknown program is only "Agent".
      ["p3", "Agent", "/home/v/mini", { active: false, agent: true, loading: false, unread: false }],
      ["p4", undefined, "/home/v/mini", { active: false }],
    ]);
    // With the Lab off the same sessions publish no agent at all.
    expect(sidebarEntries(orderSessions(list), "p1").every((x) => x.badge === undefined && x.state?.agent === undefined)).toBe(true);
  });
});
