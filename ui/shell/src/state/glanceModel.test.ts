import { describe, expect, it } from "vitest";
import type { ApprovalRequest } from "@mini/types";
import {
  GLANCE_ACTIONS_MAX, GLANCE_ACTIVITIES_MAX, GLANCE_REQUESTS_MAX, GLANCE_TEXT_MAX, GLANCE_WIDGETS_MAX,
  buildGlance, glanceAllows, parseGlance, parseGlanceAct, type GlanceInput,
} from "./glanceModel";

const req = (id: string, over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id, kind: "action", actor: { kind: "app", appId: "dev.mini.notes" } as never, appId: "dev.mini.notes", summary: `Do ${id}`,
  detail: null, risk: "low", status: "pending", limits: null, createdAt: 1000, expiresAt: 9000, routedTo: "user", ...over,
});
const act = (key: string, over: Record<string, unknown> = {}) => ({
  key, id: key.split("/")[1], appId: key.split("/")[0], appName: "Notes", kind: "progress", title: `Title ${key}`, ...over,
}) as never;
const input = (over: Partial<GlanceInput> = {}): GlanceInput => ({
  audience: "open", requests: [], activities: [], status: [], widgets: [], actions: [],
  nameOf: (id) => (id === "dev.mini.notes" ? "Notes" : id), ...over,
});
const many = <T,>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));

describe("the glance model", () => {
  it("lists pending requests newest first, with the app's name", () => {
    const m = buildGlance(input({ requests: [req("a", { createdAt: 1 }), req("b", { createdAt: 3 }), req("c", { createdAt: 2, status: "allowed" })] }));
    expect(m.v).toBe(1);
    expect(m.requests.map((r) => r.id)).toEqual(["b", "a"]);
    expect(m.requests[0]).toMatchObject({ appId: "dev.mini.notes", appName: "Notes", summary: "Do b", risk: "low", inPlace: true });
    expect(m.counts).toEqual({ requests: 2, urgent: 0, activities: 0 });
  });

  it("caps every list", () => {
    const m = buildGlance(input({
      requests: many(5, (i) => req(`r${i}`, { createdAt: i })),
      activities: many(6, (i) => act(`dev.mini.notes/a${i}`)),
      actions: many(9, (i) => ({ appId: "dev.mini.notes", id: `x${i}`, label: `X${i}` })),
      widgets: many(7, (i) => ({ appId: "dev.mini.notes", widget: `w${i}`, title: "W", text: "1" })),
      status: many(6, (i) => ({ appId: `app${i}`, icon: "mic" })),
    }));
    expect(m.requests).toHaveLength(GLANCE_REQUESTS_MAX);
    expect(m.requestsMore).toBe(2);
    expect(m.activities).toHaveLength(GLANCE_ACTIVITIES_MAX);
    expect(m.actions).toHaveLength(GLANCE_ACTIONS_MAX);
    expect(m.widgets).toHaveLength(GLANCE_WIDGETS_MAX);
    expect(m.status).toHaveLength(4);
    expect(m.counts).toEqual({ requests: 5, urgent: 0, activities: 6 });
  });

  it("trims long text and keeps at most three activity actions without their private fields", () => {
    const long = "x".repeat(400);
    const m = buildGlance(input({
      requests: [req("a", { summary: long })],
      activities: [act("dev.mini.notes/a", { title: long, subtitle: long, progress: 0.5, actions: many(5, (i) => ({ id: `b${i}`, label: long, run: { action: "secret" } })) })],
    }));
    expect(m.requests[0].summary).toHaveLength(GLANCE_TEXT_MAX);
    expect(m.activities[0].title).toHaveLength(GLANCE_TEXT_MAX);
    expect(m.activities[0].progress).toBe(0.5);
    expect(m.activities[0].actions).toHaveLength(3);
    expect(Object.keys(m.activities[0].actions[0]).sort()).toEqual(["id", "label"]);
  });

  it("never offers a high-risk request in place, and counts it as urgent", () => {
    const m = buildGlance(input({ requests: [req("a", { risk: "high" }), req("b", { risk: "medium" })] }));
    expect(m.requests.find((r) => r.id === "a")!.inPlace).toBe(false);
    expect(m.requests.find((r) => r.id === "b")!.inPlace).toBe(true);
    expect(m.counts.urgent).toBe(1);
  });

  it("never offers a credential, install, update, question or agent connection in place", () => {
    for (const kind of ["credential", "install", "update", "question", "agent_connect"] as const) {
      expect(buildGlance(input({ requests: [req("a", { kind })] })).requests[0].inPlace).toBe(false);
    }
    expect(buildGlance(input({ requests: [req("a", { kind: "capability" })] })).requests[0].inPlace).toBe(true);
  });

  it("carries counts only while locked", () => {
    const m = buildGlance(input({
      audience: "locked", requests: [req("a", { risk: "high" })], activities: [act("dev.mini.notes/a")],
      status: [{ appId: "dev.mini.notes", icon: "mic", text: "Rec" }], widgets: [{ appId: "dev.mini.notes", widget: "w", title: "W", text: "1" }],
      actions: [{ appId: "dev.mini.notes", id: "new", label: "New note" }],
    }));
    expect(m).toMatchObject({ audience: "locked", requests: [], requestsMore: 0, activities: [], status: [], widgets: [], actions: [] });
    expect(m.counts).toEqual({ requests: 1, urgent: 1, activities: 1 });
    expect(JSON.stringify(m)).not.toContain("Do a");
  });

  it("hides request summaries while presenting, and offers none of them in place", () => {
    const m = buildGlance(input({ audience: "presenting", requests: [req("a")], activities: [act("dev.mini.notes/a")] }));
    expect(m.requests[0]).toMatchObject({ id: "a", summary: "Details hidden", inPlace: false });
    expect(m.activities).toHaveLength(1);
  });

  it("changes nothing in the content for Do Not Disturb", () => {
    const m = buildGlance(input({ audience: "dnd", requests: [req("a")] }));
    expect(m.requests[0]).toMatchObject({ summary: "Do a", inPlace: true });
  });
});

describe("what a presenter may ask for", () => {
  const m = buildGlance(input({
    requests: [req("low"), req("high", { risk: "high" })],
    activities: [act("dev.mini.notes/a", { actions: [{ id: "stop", label: "Stop" }] })],
    actions: [{ appId: "dev.mini.notes", id: "new", label: "New note" }],
  }));

  it("accepts only what the model shows", () => {
    expect(glanceAllows(m, { kind: "decide", id: "low", decision: "allow" })).toBe(true);
    expect(glanceAllows(m, { kind: "decide", id: "high", decision: "allow" })).toBe(false);
    expect(glanceAllows(m, { kind: "decide", id: "high", decision: "deny" })).toBe(true);
    expect(glanceAllows(m, { kind: "decide", id: "gone", decision: "deny" })).toBe(false);
    expect(glanceAllows(m, { kind: "activity", key: "dev.mini.notes/a", action: "stop" })).toBe(true);
    expect(glanceAllows(m, { kind: "activity", key: "dev.mini.notes/a", action: "other" })).toBe(false);
    expect(glanceAllows(m, { kind: "action", appId: "dev.mini.notes", id: "new" })).toBe(true);
    expect(glanceAllows(m, { kind: "action", appId: "dev.mini.notes", id: "delete" })).toBe(false);
    expect(glanceAllows(m, { kind: "open", target: "mini" })).toBe(true);
    expect(glanceAllows(m, { kind: "open", target: { appId: "dev.mini.notes" } })).toBe(true);
  });

  it("allows nothing but opening Mini while locked", () => {
    const locked = buildGlance(input({ audience: "locked", requests: [req("low")] }));
    expect(glanceAllows(locked, { kind: "decide", id: "low", decision: "deny" })).toBe(false);
    expect(glanceAllows(locked, { kind: "open", target: "requests" })).toBe(false);
    expect(glanceAllows(locked, { kind: "open", target: "mini" })).toBe(true);
  });

  it("parses the four kinds and rejects everything else", () => {
    expect(parseGlanceAct({ kind: "decide", id: "a", decision: "allow" })).toEqual({ kind: "decide", id: "a", decision: "allow" });
    expect(parseGlanceAct({ kind: "activity", key: "app/a", action: "stop" })).toEqual({ kind: "activity", key: "app/a", action: "stop" });
    expect(parseGlanceAct({ kind: "action", appId: "app", id: "new" })).toEqual({ kind: "action", appId: "app", id: "new" });
    expect(parseGlanceAct({ kind: "open", target: "customize" })).toEqual({ kind: "open", target: "customize" });
    expect(parseGlanceAct({ kind: "open", target: { appId: "app" } })).toEqual({ kind: "open", target: { appId: "app" } });
    for (const bad of [null, 1, "x", [], {}, { kind: "decide", id: "a", decision: "allow_always" }, { kind: "decide", id: "x".repeat(300), decision: "deny" },
      { kind: "open", target: "settings" }, { kind: "open", target: { appId: 3 } }, { kind: "run", id: "a" }, { kind: "activity", key: "", action: "a" }]) {
      expect(parseGlanceAct(bad)).toBeNull();
    }
  });
});

describe("a model arriving in a presenter", () => {
  it("round-trips through JSON and refuses other shapes", () => {
    const m = buildGlance(input({ requests: [req("a")] }));
    expect(parseGlance(JSON.parse(JSON.stringify(m)))).toEqual(m);
    for (const bad of [null, {}, { ...m, v: 2 }, { ...m, requests: "no" }, { ...m, counts: null }, { ...m, audience: "everyone" }]) expect(parseGlance(bad)).toBeNull();
  });
});
