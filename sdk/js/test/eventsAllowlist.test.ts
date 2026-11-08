// The host event allowlist (AK11, AK18): the TypeScript side of crates/mini-contract/src/events_allowlist.rs.
// The cases are shared: crates/mini-contract runs the same sdk/js/contract/events-allowlist.cases.json.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkEventOn, checkEventType, eventPayloadSchema, EVENT_REGISTRY, eventTriggerType, fromHostEvent, isAllowedEvent, payloadForApp, type WireEvent } from "@mini/types/eventsAllowlist";

const doc = JSON.parse(readFileSync(new URL("../contract/events-allowlist.cases.json", import.meta.url), "utf8"));

describe("event allowlist: the cases the Rust side is checked against too", () => {
  it("has the same registry", () => {
    expect(EVENT_REGISTRY.length).toBe(doc.registry.length);
    EVENT_REGISTRY.forEach((e, i) => {
      const w = doc.registry[i];
      expect({ id: e.id, scope: e.scope, privacy: e.privacy, emitted: e.emitted, source: e.source }).toEqual({ id: w.id, scope: w.scope, privacy: w.privacy, emitted: w.emitted, source: w.source });
      expect(e.fields.filter((f) => !f.optional).map((f) => f.name)).toEqual(w.required);
      expect(e.fields.filter((f) => f.optional).map((f) => f.name)).toEqual(w.optional);
    });
  });
  for (const c of doc.check) {
    it(`check: ${c.name}`, () => {
      expect(checkEventType(c.path, c.type)).toBe(c.error);
    });
  }
  for (const c of doc.deliver) {
    it(`deliver: ${c.name}`, () => {
      const i = fromHostEvent(c.event as WireEvent);
      expect((i && payloadForApp(i, c.to)) ?? null).toEqual(c.payload);
    });
  }
  it("knows event triggers and every entry has a privacy note and a payload schema", () => {
    expect(eventTriggerType("event:app.event")).toBe("app.event");
    expect(eventTriggerType("startup")).toBeUndefined();
    expect(checkEventOn("x", "startup")).toBeUndefined();
    expect(checkEventOn("x", "event:request.created")).toContain("is not an event");
    expect(isAllowedEvent("network.online")).toBe(true);
    for (const e of EVENT_REGISTRY) {
      expect(e.privacyNote.length).toBeGreaterThan(10);
      expect(Object.keys((eventPayloadSchema(e).properties as object)).length).toBe(e.fields.length);
      if (e.privacy !== "none") expect(e.review, e.id).not.toBe("");
    }
  });
});
