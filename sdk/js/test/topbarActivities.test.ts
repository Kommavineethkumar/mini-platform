// Proactive top-bar activities (AK18): the TypeScript side of crates/mini-contract/src/topbar_activities.rs.
// The cases are shared: the Rust crate runs the same sdk/js/contract/activity-triggers.cases.json.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ALL_APPS_HOUR, COALESCE_AFTER, CONSENT_ID, EXPIRES_DEFAULT_SEC, EXPIRES_MAX_SEC, Ledger, MIN_INTERVAL_FLOOR_SEC, PER_APP_DAY, PER_APP_HOUR,
  activitiesOf, consentLine, decide, fnv8, matches, present, validateActivities, type ActivityDecl, type Gate, type TriggerEvent,
} from "@mini/types/topbarActivities";
import type { AudienceContext } from "@mini/types/redaction";

type Json = Record<string, unknown>;
type Step = { at: number; app?: string; event: { source: TriggerEvent["source"]; name: string; data?: Json }; gate?: Gate; expect: Json[]; dropped?: Json };
type Case = {
  name: string; kind: "install" | "decide" | "expiry" | "present"; activities?: unknown[]; error?: string | null; steps?: Step[];
  event?: { source: TriggerEvent["source"]; name: string; data?: Json }; startAt?: number; sweeps?: { at: number; expect: string[] }[];
  activity?: Json; ctx?: AudienceContext; expect?: unknown;
};
const doc = JSON.parse(readFileSync(new URL("../contract/activity-triggers.cases.json", import.meta.url), "utf8")) as { cases: Case[] };

/** The fixed app the cases are written against: dev.acme.tasks with two actions. */
const manifest = (activities: unknown[]) => ({
  id: "dev.acme.tasks",
  actions: [{ id: "tasks.snooze.v1" }, { id: "tasks.open.v1" }],
  topbar: { activities },
});
const gateOf = (g: Gate | undefined): Gate => ({ consent: true, ...g });
const eventOf = (e: NonNullable<Case["event"]>): TriggerEvent => ({ source: e.source, name: e.name, data: e.data ?? {} });

describe("activity triggers: the cases the Rust side is checked against too", () => {
  it("has the whole table", () => expect(doc.cases.length).toBeGreaterThanOrEqual(40));
  for (const c of doc.cases) {
    it(c.name, () => {
      if (c.kind === "install") {
        expect(validateActivities(manifest(c.activities!)) ?? null).toEqual(c.error ?? null);
      } else if (c.kind === "decide") {
        expect(validateActivities(manifest(c.activities!))).toBeUndefined();
        const acts = activitiesOf(manifest(c.activities!));
        const ledger = new Ledger();
        c.steps!.forEach((s, n) => {
          const app = s.app ?? "dev.acme.tasks";
          const ev = eventOf(s.event);
          const before = Object.values(ledger.dropped[app] ?? {}).reduce((x, y) => x + y, 0);
          const got = acts.flatMap((a) => a.triggers.filter((t) => matches(t, ev)).map((t) => decide(ledger, s.at, app, a, t, ev.data, gateOf(s.gate))));
          expect(got, `step ${n}`).toEqual(s.expect);
          const after = Object.values(ledger.dropped[app] ?? {}).reduce((x, y) => x + y, 0);
          expect(after > before ? ledger.dropped[app] : undefined, `step ${n} dropped`).toEqual(s.dropped);
        });
      } else if (c.kind === "expiry") {
        const acts = activitiesOf(manifest(c.activities!));
        const ledger = new Ledger();
        const ev = eventOf(c.event!);
        expect(decide(ledger, c.startAt!, "dev.acme.tasks", acts[0]!, acts[0]!.triggers[0]!, ev.data, { consent: true }).verdict).toBe("start");
        for (const s of c.sweeps!) expect(ledger.sweep(s.at), `at ${s.at}`).toEqual(s.expect);
      } else {
        expect(present(c.activity!, c.ctx ?? {})).toEqual(c.expect);
      }
    });
  }
});

describe("activity triggers: properties", () => {
  const decl = (over: Partial<ActivityDecl> = {}): ActivityDecl => ({
    id: "a", kind: "generic", title: "Hello {name}", priority: "normal", expiresSec: 600, actions: [], privacy: "private",
    triggers: [{ id: "t", source: "app", name: "x", minIntervalSec: 30 }], ...over,
  });

  it("uses the documented limits", () => {
    expect([PER_APP_HOUR, PER_APP_DAY, ALL_APPS_HOUR, COALESCE_AFTER, EXPIRES_DEFAULT_SEC, EXPIRES_MAX_SEC, MIN_INTERVAL_FLOOR_SEC]).toEqual([6, 30, 20, 3, 900, 28800, 30]);
  });

  it("hashes like the Rust side", () => {
    expect(fnv8("")).toBe("811c9dc5");
    expect(fnv8("a")).toBe("e40c292c");
  });

  it("never hands a presenter the action a button runs", () => {
    const a = decl({ actions: [{ id: "go", label: "Go", action: "x.y.v1", input: { secret: "s" } }] });
    const ledger = new Ledger();
    const v = decide(ledger, 1000, "app", a, a.triggers[0]!, { name: "Zed" }, { consent: true });
    if (v.verdict !== "start") throw new Error("expected a start");
    expect(v.activity.title).toBe("Hello Zed");
    expect(JSON.stringify(present(v.activity, {}))).not.toContain("x.y.v1");
    expect(JSON.stringify(present(v.activity, { locked: true }))).not.toContain("Zed");
  });

  it("a restart of the ledger forgets the limits but never a dismissed instance's key", () => {
    const a = decl();
    const l = new Ledger();
    const v = decide(l, 0, "app", a, a.triggers[0]!, { name: "A" }, { consent: true });
    const key = v.verdict === "start" ? `app/${v.activity.id}` : "";
    expect(l.liveKeys()).toEqual([key]);
    l.forget(key);
    expect(l.liveKeys()).toEqual([]);
  });

  it("the install review line names host events", () => {
    const m = { id: "x", actions: [], topbar: { activities: [{ id: "a", title: "A", triggers: [{ on: "host:session.unlocked" }, { on: "app:x" }] }] } };
    expect(consentLine(m)).toEqual({ id: CONSENT_ID, label: "Can show alerts in the top bar when something happens", reason: "Also starts when these host events happen: session.unlocked." });
    expect(consentLine({ id: "x", actions: [] })).toBeUndefined();
  });
});
