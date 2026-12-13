// Kin (round ninety-three): a session another app's own screen started names that app's row, only as the host stamped the
// caller (src/kinStarted.ts), and its row publishes it as `opened` while it runs (src/sessions.ts sidebarEntries).
import { readFileSync } from "node:fs";
import { checkEntryKin } from "@mini/types/sidebar";
import { describe, expect, it } from "vitest";
import { KIN_STARTED_MAX, keepStarted, readStarted, startedLinkOf, starterOf, withStarted } from "../src/kinStarted";
import { orderSessions, sidebarEntries } from "../src/sessions";

const AGENT = "dev.mini.agent";

describe("starterOf", () => {
  it("names the row of another app's own screen, with the app the host stamped", () => {
    expect(starterOf("c1", { kind: "app", appId: AGENT })).toEqual({ appId: AGENT, id: "c1" });
    expect(starterOf(" c1 ", { kind: "app", appId: AGENT })).toEqual({ appId: AGENT, id: "c1" });
  });
  it("names the chat of an agent run, with the app the host stamped (round one hundred and forty-four)", () => {
    expect(starterOf("c1", { kind: "agent", runId: "r1", appId: AGENT })).toEqual({ appId: AGENT, id: "c1" });
    expect(starterOf(" c1 ", { kind: "agent", appId: AGENT })).toEqual({ appId: AGENT, id: "c1" });
  });
  it("names nothing for an agent run with no app, the Terminal's own run, no kinFrom or a bad id", () => {
    expect(starterOf("c1", { kind: "agent", runId: "r1" })).toBeUndefined();
    expect(starterOf("c1", { kind: "agent", runId: "r1", appId: 7 })).toBeUndefined();
    expect(starterOf("c1", { kind: "agent", runId: "r1", appId: "dev.mini.terminal" })).toBeUndefined();
    expect(starterOf(undefined, { kind: "agent", runId: "r1", appId: AGENT })).toBeUndefined();
    expect(starterOf({ id: "c1", appId: AGENT }, { kind: "agent", runId: "r1", appId: AGENT })).toBeUndefined();
    expect(starterOf("   ", { kind: "agent", runId: "r1", appId: AGENT })).toBeUndefined();
    expect(starterOf("x".repeat(500), { kind: "agent", runId: "r1", appId: AGENT })).toBeUndefined();
  });
  it("the Terminal's own manifest declares an optional kinFrom on terminal.start.v1", () => {
    const m = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { actions: { id: string; input?: { properties?: Record<string, { type?: string; maxLength?: number }>; required?: string[] } }[] };
    const start = m.actions.find((a) => a.id === "terminal.start.v1");
    expect(start?.input?.properties?.kinFrom).toMatchObject({ type: "string", maxLength: 200 });
    expect(start?.input?.required ?? []).not.toContain("kinFrom");
  });
  it("names nothing for a person, the Terminal itself, no actor or a bad id", () => {
    expect(starterOf("c1", { kind: "user" })).toBeUndefined();
    expect(starterOf("c1", { kind: "task" })).toBeUndefined();
    expect(starterOf("c1", { kind: "app", appId: "dev.mini.terminal" })).toBeUndefined();
    expect(starterOf("c1", undefined)).toBeUndefined();
    expect(starterOf("c1", { kind: "app" })).toBeUndefined();
    expect(starterOf(undefined, { kind: "app", appId: AGENT })).toBeUndefined();
    expect(starterOf({ id: "c1", appId: AGENT }, { kind: "app", appId: AGENT })).toBeUndefined();
    expect(starterOf("   ", { kind: "app", appId: AGENT })).toBeUndefined();
    expect(starterOf("a\u0007b", { kind: "app", appId: AGENT })).toBeUndefined();
    expect(starterOf("x".repeat(500), { kind: "app", appId: AGENT })).toBeUndefined();
  });
});

describe("the kept links", () => {
  it("are read back defensively", () => {
    expect(readStarted(undefined)).toEqual({});
    expect(readStarted([{ appId: AGENT, id: "c1" }])).toEqual({});
    expect(readStarted({
      p1: { appId: AGENT, id: "c1" },
      p2: { appId: AGENT },
      p3: { appId: AGENT, id: "c3", extra: 1 },
      p4: { appId: "dev.mini.terminal", id: "p1" },
      p5: "c5",
      ["x".repeat(300)]: { appId: AGENT, id: "c6" },
    })).toEqual({ p1: { appId: AGENT, id: "c1" } });
  });
  it("keep the newest, at most the bound", () => {
    let kept = {};
    for (let i = 0; i < KIN_STARTED_MAX + 5; i++) kept = withStarted(kept, `p${i}`, { appId: AGENT, id: `c${i}` });
    const ids = Object.keys(kept);
    expect(ids.length).toBe(KIN_STARTED_MAX);
    expect(ids[0]).toBe("p5");
    expect(ids.at(-1)).toBe(`p${KIN_STARTED_MAX + 4}`);
    expect(Object.keys(readStarted(kept)).length).toBe(KIN_STARTED_MAX);
  });
  it("a session started again moves to the end with its new row", () => {
    const kept = withStarted(withStarted({ p1: { appId: AGENT, id: "c1" } }, "p2", { appId: AGENT, id: "c2" }), "p1", { appId: AGENT, id: "c9" });
    expect(Object.entries(kept)).toEqual([["p2", { appId: AGENT, id: "c2" }], ["p1", { appId: AGENT, id: "c9" }]]);
  });
  it("go with their session, and stay the same object when nothing goes", () => {
    const kept = { p1: { appId: AGENT, id: "c1" }, p2: { appId: AGENT, id: "c2" } };
    expect(keepStarted(kept, ["p1", "p2", "p3"])).toBe(kept);
    expect(keepStarted(kept, ["p2"])).toEqual({ p2: { appId: AGENT, id: "c2" } });
    expect(keepStarted(kept, [])).toEqual({});
  });
});

describe("the session's row", () => {
  const list = orderSessions([
    { id: "p1", cwd: "/home/v/mini", shell: "/bin/zsh", status: "running", startedAt: 10 },
    { id: "p2", cwd: "/tmp", shell: "/bin/bash", status: "running", startedAt: 20 },
    { id: "p3", cwd: "/tmp", shell: "/bin/bash", status: "exited", exitCode: 0 },
  ]);
  const kept = { p1: { appId: AGENT, id: "c1" }, p3: { appId: AGENT, id: "c3" } };

  it("publishes `opened` from the row that started it, which the sidebar contract takes", () => {
    const rows = sidebarEntries(list, "p1", new Set(), (id) => startedLinkOf(kept, id));
    const p1 = rows.find((e) => e.id === "p1");
    expect(p1?.from).toEqual([{ rel: "opened", id: "c1", appId: AGENT }]);
    expect(p1 && checkEntryKin({ ...p1, appId: "dev.mini.terminal" })).toEqual({ ok: true, from: [{ rel: "opened", id: "c1", appId: AGENT }] });
    // A session nobody started from another app's screen has none, and an ended one has no row at all.
    expect(rows.find((e) => e.id === "p2")).not.toHaveProperty("from");
    expect(rows.map((e) => e.id)).not.toContain("p3");
  });
  it("is as before with nothing kept", () => {
    expect(sidebarEntries(list, "p1", new Set(), (id) => startedLinkOf({}, id))).toEqual(sidebarEntries(list, "p1"));
    expect(startedLinkOf({}, "__proto__")).toBeUndefined();
  });
});
