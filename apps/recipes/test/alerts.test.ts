// AK18: Recipes' proactive alert. A routine that fails on its schedule shows one alert in the top bar; a good run, or a routine
// of another kind of status, does not. The host starts it from its own `schedule.fired` event, so the app needs no code for it.
import { describe, expect, it } from "vitest";
import { topbarActivities as ta } from "@mini/types";
import manifest from "../manifest.json";

describe("the routine-failed alert", () => {
  const [a] = ta.activitiesOf(manifest);
  const fired = (status: string) => ({ source: "schedule" as const, name: "rt_1", data: { id: "rt_1", status, at: 5 } });
  it("is valid and listens to every schedule of the app", () => {
    expect(ta.validateActivities(manifest)).toBeUndefined();
    expect(a).toMatchObject({ id: "routine-failed", priority: "high", privacy: "private" });
    expect(a!.triggers[0]).toMatchObject({ source: "schedule", name: "*", minIntervalSec: 30 });
  });
  it("starts on an error, not on a good run or a run that waits for an answer", () => {
    const t = a!.triggers[0]!;
    expect(ta.matches(t, fired("error"))).toBe(true);
    expect(ta.matches(t, fired("ok"))).toBe(false);
    expect(ta.matches(t, fired("pending"))).toBe(false);
  });
  it("names nothing private: the words are generic, so a redacted card gives nothing away that the band did not show", () => {
    const card = ta.render(a!, a!.triggers[0]!, fired("error").data, 1000, "high") as Record<string, any>;
    expect(card).toMatchObject({ title: "A routine did not finish", priority: "high", expiresAt: 1000 + 900_000 });
    expect(card.compact.text).toBe("Routine failed");
  });
  it("a second failure seconds later does not start another alert", () => {
    const t = a!.triggers[0]!;
    const ledger = new ta.Ledger();
    const gate = { policyOff: false, dnd: false, muted: false, triggerOff: false, consent: true, urgentOk: true };
    const verdicts = [0, 5_000].map((at) => ta.decide(ledger, at, "dev.mini.recipes", a!, t, fired("error").data, gate).verdict);
    expect(verdicts[0]).toBe("start");
    expect(verdicts[1]).toBe("drop");
  });
});
