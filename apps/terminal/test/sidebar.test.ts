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
  });
});
