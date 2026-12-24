// AK18: Terminal's proactive alerts. The manifest's activities are valid, the right one starts for a failed or a clean end, and the
// app sends the event only for a shell that ran a while and ended while Terminal was not on screen.
import { describe, expect, it } from "vitest";
import { topbarActivities as ta } from "@mini/types";
import manifest from "../manifest.json";
import { commandAlert } from "../src/cmdStatus";
import { ALERT_MIN_RUN_MS, endedAlert, type SessionView } from "../src/sessions";

const view = (extra: Partial<SessionView> = {}): SessionView => ({ id: "p1", title: "zsh · work", cwd: "/home/v/work", ended: true, exitCode: 1, startedAt: 1_000, ...extra });
const T0 = 1_000 + ALERT_MIN_RUN_MS;

describe("the manifest's activities", () => {
  it("are valid and each trigger listens to the app's own session.ended", () => {
    expect(ta.validateActivities(manifest)).toBeUndefined();
    const acts = ta.activitiesOf(manifest).filter((a) => a.id.startsWith("session-"));
    expect(acts.map((a) => a.id)).toEqual(["session-failed", "session-ended"]);
    expect(acts.flatMap((a) => a.triggers.map((t) => [t.source, t.name]))).toEqual([["app", "session.ended"], ["app", "session.ended"]]);
  });
  it("a failed end starts the failed alert, a clean one the quiet one", () => {
    const [failed, ended] = ta.activitiesOf(manifest);
    const ev = (exit: number | string) => ({ source: "app" as const, name: "session.ended", data: { title: "zsh · work", exit, ran: 90 } });
    expect(ta.matches(failed!.triggers[0]!, ev(2))).toBe(true);
    expect(ta.matches(ended!.triggers[0]!, ev(2))).toBe(false);
    expect(ta.matches(failed!.triggers[0]!, ev(0))).toBe(false);
    expect(ta.matches(ended!.triggers[0]!, ev(0))).toBe(true);
    expect(ta.matches(failed!.triggers[0]!, ev("signal"))).toBe(true);
    const card = ta.render(failed!, failed!.triggers[0]!, ev(2).data, 10_000, "high") as Record<string, any>;
    expect(card.title).toBe("zsh · work ended");
    expect(card.subtitle).toBe("Exit code 2");
    expect(card.compact.text).toBe("Shell ended: 2");
    expect(card.actions).toEqual([{ id: "tab", label: "New tab", action: "terminal.start.v1" }]);
    expect(card.proactive).toMatchObject({ privacy: "private" });
  });
  it("a shell's title is private: locked or Presenting hides it and turns the button off", () => {
    const [failed] = ta.activitiesOf(manifest);
    const card = ta.render(failed!, failed!.triggers[0]!, { title: "ssh prod-db", exit: 1, ran: 90 }, 10_000, "high");
    const seen = ta.present(card, { locked: true, widgetsWhenLocked: "redact" }) as Record<string, any>;
    expect(seen.title).toBe("Details hidden");
    expect(seen.actions).toEqual([{ id: "tab", label: "New tab", disabled: true }]);
    expect(JSON.stringify(seen)).not.toContain("prod-db");
  });
});

describe("when Terminal tells the host", () => {
  it("a shell that ran a while and ended while Terminal was elsewhere", () => {
    expect(endedAlert(view(), 1, T0, false)).toMatchObject({ name: "session.ended", data: { title: "zsh · work", exit: 1, ran: 30 }, fallback: { title: "zsh · work ended", priority: "high" } });
    expect(endedAlert(view(), 0, T0, false)!.fallback.priority).toBe("normal");
    expect(endedAlert(view(), null, T0, false)!.data.exit).toBe("signal");
  });
  it("nothing when you were looking, when it was short, or when its start is unknown", () => {
    expect(endedAlert(view(), 1, T0, true)).toBeNull();
    expect(endedAlert(view(), 1, T0 - 1, false)).toBeNull();
    expect(endedAlert(view({ startedAt: undefined }), 1, T0, false)).toBeNull();
    expect(endedAlert(undefined, 1, T0, false)).toBeNull();
  });
});

describe("long command alerts", () => {
  it("a failed command starts the failed alert, a clean one the quiet one", () => {
    const acts = ta.activitiesOf(manifest);
    const done = acts.find((a) => a.id === "command-finished")!, failed = acts.find((a) => a.id === "command-failed")!;
    const ev = (exit: number) => ({ source: "app" as const, name: "command.finished", data: { title: "zsh", exit, took: "2m" } });
    expect(ta.matches(done.triggers[0]!, ev(0))).toBe(true);
    expect(ta.matches(failed.triggers[0]!, ev(0))).toBe(false);
    expect(ta.matches(failed.triggers[0]!, ev(2))).toBe(true);
  });
  it("both lead back to the session the command ran in", () => {
    const data = commandAlert({ since: 0 }, 2, 60_000, false, "zsh", "pty_7")?.data;
    for (const id of ["command-finished", "command-failed"]) {
      const a = ta.activitiesOf(manifest).find((x) => x.id === id), trigger = a?.triggers[0];
      if (!a || !trigger) throw new Error(`no ${id}`);
      const card = ta.render(a, trigger, data as Parameters<typeof ta.render>[2], 10_000, "high");
      expect(card.actions).toEqual([{ id: "show", label: "Show", action: "terminal.show.v1", input: { sessionId: "pty_7" } }]);
    }
  });
});

describe("a coding agent's alerts", () => {
  it("each has a way back to the session it is about", () => {
    const acts = ta.activitiesOf(manifest).filter((a) => a.id.startsWith("agent-"));
    expect(acts.map((a) => a.id)).toEqual(["agent-waiting", "agent-failed", "agent-done"]);
    for (const [a, t] of acts.flatMap((x) => x.triggers.map((y) => [x, y] as const))) {
      const card = ta.render(a, t, { agent: "Claude Code", session: "zsh · work", what: "Fix the build", sessionId: "p1" }, 10_000, "high") as Record<string, any>;
      expect(card.subtitle).toBe("zsh · work");
      expect(card.actions).toEqual([{ id: "show", label: "Show", action: "terminal.show.v1", input: { sessionId: "p1" } }]);
    }
  });
});
