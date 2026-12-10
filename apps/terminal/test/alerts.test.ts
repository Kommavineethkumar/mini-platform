// AK18: Terminal's proactive alerts. The manifest's activities are valid, the right one starts for a failed or a clean end, and the
// app sends the event only for a shell that ran a while and ended while Terminal was not on screen.
import { describe, expect, it } from "vitest";
import { topbarActivities as ta } from "@mini/types";
import manifest from "../manifest.json";
import { ALERT_MIN_RUN_MS, endedAlert, type SessionView } from "../src/sessions";

const view = (extra: Partial<SessionView> = {}): SessionView => ({ id: "p1", title: "zsh · work", cwd: "/home/v/work", ended: true, exitCode: 1, startedAt: 1_000, ...extra });
const T0 = 1_000 + ALERT_MIN_RUN_MS;

describe("the manifest's activities", () => {
  it("are valid and each trigger listens to one of the app's own two events", () => {
    expect(ta.validateActivities(manifest)).toBeUndefined();
    const acts = ta.activitiesOf(manifest);
    expect(acts.map((a) => a.id)).toEqual(["session-failed", "session-ended", "agent-needs-you", "agent-finished"]);
    expect(acts.flatMap((a) => a.triggers.map((t) => [t.source, t.name]))).toEqual([["app", "session.ended"], ["app", "session.ended"], ["app", "agent.attention"], ["app", "agent.attention"]]);
  });
  it("an agent waiting for you starts the needs-you alert, one that finished the quiet one, and nothing else starts either", () => {
    const [failed, ended, needs, finished] = ta.activitiesOf(manifest);
    if (!failed || !ended || !needs || !finished) throw new Error("Terminal declares four activities");
    const trigger = (a: typeof needs) => {
      const t = a.triggers[0];
      if (!t) throw new Error(`${a.id} has no trigger`);
      return t;
    };
    const ev = (what: string) => ({ source: "app" as const, name: "agent.attention", data: { title: "zsh · work", agent: "Claude", what, line: "Needs your approval" } });
    expect(ta.matches(trigger(needs), ev("needs-you"))).toBe(true);
    expect(ta.matches(trigger(finished), ev("needs-you"))).toBe(false);
    expect(ta.matches(trigger(needs), ev("done"))).toBe(false);
    expect(ta.matches(trigger(finished), ev("done"))).toBe(true);
    for (const a of [needs, finished]) expect(ta.matches(trigger(a), ev("error"))).toBe(false);
    for (const a of [failed, ended]) for (const what of ["needs-you", "done"]) expect(ta.matches(trigger(a), ev(what))).toBe(false);
    expect(ta.render(needs, trigger(needs), ev("needs-you").data, 10_000, "high")).toMatchObject({
      title: "Claude needs you", subtitle: "Needs your approval", compact: { text: "Claude needs you" }, proactive: { privacy: "private" },
    });
    expect(ta.render(finished, trigger(finished), ev("done").data, 10_000, "low")).toMatchObject({ title: "Claude finished", subtitle: "zsh · work", proactive: { privacy: "private" } });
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
