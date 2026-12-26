import { describe, expect, it } from "vitest";
import type { PtySession } from "@mini/sdk";
import { orderSessions, sidebarEntries } from "../src/sessions";

describe("sidebar entries", () => {
  it("publishes running sessions as `session` entries and marks the one in view", () => {
    const list = orderSessions([
      { id: "p1", cwd: "/home/v/mini", shell: "/bin/zsh", status: "running", startedAt: 10 } as any,
      { id: "p2", cwd: "/tmp", shell: "/bin/bash", status: "exited", exitCode: 0 } as unknown,
      { id: "p3", cwd: "/srv", shell: "/bin/zsh", status: "running", startedAt: 20 } as unknown,
    ]);
    const e = sidebarEntries(list, "p3");
    expect(e.map((x) => [x.id, x.kind, x.title, x.subtitle, x.openedAt, x.state?.active])).toEqual([
      ["p1", "session", "zsh · mini", "/home/v/mini", 10, false],
      ["p3", "session", "zsh · srv", "/srv", 20, true],
    ]);
  });

  it("names a session by its folder and program instead of the prompt, and counts names that are the same", () => {
    const titles = (list: Record<string, unknown>[]) => sidebarEntries(orderSessions(list.map((s, i) => ({ id: `p${i}`, cwd: "/home/v/site", shell: "/bin/zsh", status: "running", startedAt: i + 1, ...s })) as PtySession[]), null).map((e) => e.title);
    expect(titles([{ title: "ana@laptop: ~/work/site" }, { title: "ana@laptop:~" }, { title: "ana@laptop: /" }])).toEqual(["site", "~", "/"]);
    expect(titles([{ title: "ana@laptop: ~/work/site", foreground: { name: "node" } }, { title: "ana@laptop: ~/work/site" }])).toEqual(["site · node", "site"]);
    expect(titles([{ title: "ana@laptop: ~/site" }, { title: "vim notes.md" }, { title: "ana@laptop: ~/site/" }])).toEqual(["site 1", "vim notes.md", "site 2"]);
    // Words that only look alike, and a name the person gave, stay.
    expect(titles([{ title: "npm run build: done" }, { title: "ana@laptop: ~/site", customName: "ana@laptop: ~/site" }])).toEqual(["npm run build: done", "ana@laptop: ~/site"]);
  });

  it("reads as the tab does: its name and number, and the pane when the tab is split", () => {
    const list = orderSessions(["a", "b", "c", "d"].map((id, i) => ({ id, title: "ana@laptop: ~", cwd: "/home/ana", shell: "/bin/zsh", status: "running", startedAt: i + 1 })) as PtySession[]);
    const at: Record<string, { name: string; dup: number; pane?: number }> = { a: { name: "~", dup: 1 }, b: { name: "~", dup: 2, pane: 1 }, c: { name: "~", dup: 2, pane: 2 }, d: { name: "Server", dup: 0 } };
    expect(sidebarEntries(list, null, new Set(), undefined, (id) => at[id]).map((e) => e.title)).toEqual(["~ 1", "~ 2 · Pane 1", "~ 2 · Pane 2", "Server"]);
  });
});
