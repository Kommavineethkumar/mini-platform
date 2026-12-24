// AGT-17: the inspector's Rules tab (which rules decide this run's recorded calls, checked again with the pure rules
// engine, nothing re-run) and Health tab (from state the view already holds, nothing probed).
import { describe, expect, it } from "vitest";
import type { PermissionRule, Step } from "../src/core/types";
import { healthOf, rulesThatMatched } from "../src/ui/inspectorTabs";

let seq = 0;
const step = (o: Partial<Step>): Step => ({ id: `s${++seq}`, kind: "tool", title: "t", status: "ok", startedAt: 1, ...o });
const rule = (id: string, actionPattern: string, decision: PermissionRule["decision"], o: Partial<PermissionRule> = {}): PermissionRule => ({ id, actionPattern, decision, scope: "chat", createdAt: 1, ...o });

describe("rulesThatMatched", () => {
  it("lists the rules that decide the run's calls, most used first, with their actions", () => {
    const steps = [
      step({ action: "notes.read.v1" }),
      step({ action: "notes.create.v1" }),
      step({ action: "mail.send.v1", status: "waiting" }),
      step({ action: "files.read.v1" }),
      step({ kind: "model", action: "fake" }),
      step({ action: "agent.ask.v1", virtual: "ask" }),
    ];
    const r = rulesThatMatched(steps, [rule("r1", "notes.*", "allow"), rule("r2", "mail.send.v1", "ask"), rule("r3", "calendar.*", "deny")]);
    expect(r.checked).toBe(4);
    expect(r.matched.map((m) => [m.rule.id, m.steps.length, m.actions, m.from])).toEqual([
      ["r1", 2, ["notes.read", "notes.create"], "chat"],
      ["r2", 1, ["mail.send"], "chat"],
    ]);
    expect(r.siteUnknown).toBe(0);
  });

  it("picks the rule the gate would (most specific wins), and tells workspace rules apart", () => {
    const steps = [step({ action: "files.delete.v1", input: { path: "/tmp/x" } })];
    const r = rulesThatMatched(steps, [rule("own", "files.*", "allow")], [rule("ws", "files.delete.v1", "deny", { scope: "workspace" })]);
    expect(r.matched.map((m) => [m.rule.id, m.from])).toEqual([["ws", "workspace"]]);
    const prefix = rulesThatMatched(steps, [rule("tmp", "files.delete.v1", "allow", { inputPrefix: "/tmp/" })], [rule("ws", "files.delete.v1", "deny", { scope: "workspace" })]);
    expect(prefix.matched.map((m) => m.rule.id)).toEqual(["tmp"]);
  });

  it("checks a site rule against the url in the input and counts calls whose site is not recorded", () => {
    const steps = [step({ action: "browser.click.v1", input: { url: "https://shop.example.com/cart" } }), step({ action: "browser.click.v1", input: { ref: "e1" } })];
    const r = rulesThatMatched(steps, [rule("site", "browser.*", "ask", { host: "example.com" })]);
    expect(r.matched.map((m) => [m.rule.id, m.steps.length])).toEqual([["site", 1]]);
    expect(r.siteUnknown).toBe(1);
  });

  it("keeps the denials the run recorded in its own words", () => {
    const steps = [step({ action: "mail.send.v1", status: "denied", error: "A permission rule (Deny mail.send.v1) blocks mail.send.v1." }), step({ action: "x.v1", status: "denied", error: "Denied by you" })];
    const r = rulesThatMatched(steps, []);
    expect(r.recordedDenials).toEqual([{ stepId: steps[0]?.id, action: "mail.send", text: "A permission rule (Deny mail.send.v1) blocks mail.send.v1." }]);
    expect(r.matched).toEqual([]);
  });
});

describe("healthOf", () => {
  const base = {
    model: "test::fake", models: [{ id: "fake", name: "Fake", provider: "test" }], providers: [{ id: "test", name: "Test", available: true }], modelsLoaded: true,
    slots: { limit: 2, running: 1, queued: 0 }, queuedHere: 0, running: false,
  };
  const value = (h: ReturnType<typeof healthOf>, label: string) => h.rows.find((r) => r.label === label)?.value;

  it("is healthy with a model offered by a usable provider and no error", () => {
    const h = healthOf(base);
    expect(h.ok).toBe(true);
    expect(h.rows.map((r) => [r.label, r.value])).toEqual([
      ["Model", "Fake"], ["Provider", "Test · set up"], ["Fallback", "None"], ["Last error", "None"], ["Running now", "1 of 2 at once"], ["This chat", "Idle"],
    ]);
    expect(JSON.stringify(h)).not.toMatch(/reachable/i);
  });

  it("needs a look when the provider can't be used, the model is gone, or the list failed", () => {
    expect(healthOf({ ...base, providers: [{ id: "test", name: "Test", available: false, reason: "Sign in again" }] })).toMatchObject({ ok: false });
    expect(value(healthOf({ ...base, providers: [{ id: "test", name: "Test", available: false, reason: "Sign in again" }] }), "Provider")).toBe("Test · Sign in again");
    expect(value(healthOf({ ...base, model: "test::gone" }), "Model")).toBe("gone · no longer offered");
    expect(healthOf({ ...base, modelsError: "offline" }).ok).toBe(false);
    expect(healthOf({ ...base, model: "", models: [] }).rows[0]).toMatchObject({ value: "No model set up", bad: true });
  });

  it("describes an unavailable model catalog without raw provider diagnostics", () => {
    const h = healthOf({ ...base, models:[], modelsError:"Fixture internal connection details" });
    expect(value(h,"Model")).toBe("Could not check available models. Retry the model check.");
    expect(JSON.stringify(h)).not.toContain("Fixture internal");
  });

  it("shows the last error, the queue and the slots it already knows", () => {
    const h = healthOf({ ...base, fallbackModel: "test::deep", run: { status: "error", error: "Rate limited", attempts: [] }, slots: { limit: 2, running: 2, queued: 3 }, queuedHere: 1, running: true });
    expect(h.ok).toBe(false);
    expect(value(h, "Last error")).toBe("Rate limited");
    expect(value(h, "Fallback")).toBe("deep");
    expect(value(h, "Running now")).toBe("2 of 2 at once · 3 waiting");
    expect(value(h, "This chat")).toBe("Running · 1 message queued");
    const recovered = healthOf({ ...base, run: { status: "done", attempts: [{ attempt: 1, startedAt: 1, error: "Timed out" }, { attempt: 2, startedAt: 2 }] } });
    expect(value(recovered, "Last error")).toBe("Timed out");
    expect(recovered.ok).toBe(true);
  });

  it("says when the model list is not loaded yet rather than guessing", () => {
    expect(value(healthOf({ ...base, modelsLoaded: false }), "Model")).toBe("fake · list not loaded yet");
  });
});
