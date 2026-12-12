import { describe, expect, it } from "vitest";
import type { ApprovalRequest } from "@mini/types";
import {
  GLANCE_ACTIONS_MAX, GLANCE_ACTIVITIES_MAX, GLANCE_CELL_MAX, GLANCE_NO_AGENT_ID, GLANCE_REQUESTS_MAX, GLANCE_TEXT_MAX, GLANCE_WIDGETS_MAX,
  buildGlance, glanceAllows, parseGlance, parseGlanceAct, type GlanceInput,
} from "./glanceModel";
import type { ApprovalCard } from "./trustModel";

/** What card.rs sends for a low-risk note edit: What, Where and Undo all known and short. */
const card = (over: Partial<ApprovalCard> = {}): ApprovalCard => ({
  v: 1, kind: "edit", risk: "low", riskClass: "write_local", title: "Edit the note Q3 plan",
  who: { kind: "agent", name: "Agent" },
  what: { text: "Edit 3 lines in Q3 plan", source: "mini" },
  where: { text: "Notes · Finance notebook", source: "mini" },
  cost: { text: "Free", source: "mini" },
  undo: { text: "Rewind restores it", state: "undoable", source: "mini" },
  offers: [
    { id: "deny", decision: "deny", label: "Don't allow" },
    { id: "once", decision: "allow_once", label: "Allow once" },
    { id: "task", decision: "allow_task", label: "Allow for this task", primary: true },
  ],
  flags: [], routedTo: "user", expiresAt: 600_000, ...over,
});
const req = (id: string, over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id, kind: "action", actor: { kind: "app", appId: "dev.mini.notes" } as never, appId: "dev.mini.notes", summary: `Do ${id}`,
  detail: { card: card() }, risk: "low", status: "pending", limits: null, createdAt: 1000, expiresAt: 9000, routedTo: "user", ...over,
});
/** A request from before the host built cards: no `detail.card`. */
const legacy = (id: string, over: Partial<ApprovalRequest> = {}) => req(id, { detail: null, ...over });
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
    expect(m.requests[0]).toMatchObject({ appId: "dev.mini.notes", appName: "Notes", summary: "Edit the note Q3 plan", risk: "low", inPlace: true });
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
      requests: [legacy("a", { summary: long })],
      activities: [act("dev.mini.notes/a", { title: long, subtitle: long, progress: 0.5, actions: many(5, (i) => ({ id: `b${i}`, label: long, run: { action: "secret" } })) })],
    }));
    expect(m.requests[0].summary).toHaveLength(GLANCE_TEXT_MAX);
    expect(m.activities[0].title).toHaveLength(GLANCE_TEXT_MAX);
    expect(m.activities[0].progress).toBe(0.5);
    expect(m.activities[0].actions).toHaveLength(3);
    expect(Object.keys(m.activities[0].actions[0]).sort()).toEqual(["id", "label"]);
  });

  it("shows a host card in the Line form and allows it in place: What, Where and Undo shown, risk below high (spec 5.11)", () => {
    const m = buildGlance(input({ requests: [req("a")] }));
    expect(m.requests[0]).toMatchObject({ inPlace: true, line: { what: "Edit 3 lines in Q3 plan", where: "Notes · Finance notebook", cost: "Free", undo: "Rewind restores it", undoState: "undoable" } });
    expect(buildGlance(input({ requests: [req("b", { risk: "medium", detail: { card: card({ risk: "medium" }) } })] })).requests[0].inPlace).toBe(true);
  });

  it("never offers a high-risk request in place, and counts it as urgent", () => {
    const m = buildGlance(input({ requests: [req("a", { risk: "high" }), req("b", { risk: "medium" }), req("c", { detail: { card: card({ risk: "high" }) } })] }));
    expect(m.requests.find((r) => r.id === "a")!.inPlace).toBe(false);
    expect(m.requests.find((r) => r.id === "b")!.inPlace).toBe(true);
    // The card's risk counts when it is above the request's own.
    expect(m.requests.find((r) => r.id === "c")).toMatchObject({ inPlace: false, risk: "high" });
    expect(m.counts.urgent).toBe(2);
  });

  it("a legacy request (no card) shows its summary and Review only", () => {
    const m = buildGlance(input({ requests: [legacy("a"), legacy("b", { risk: "medium" })] }));
    for (const r of m.requests) {
      expect(r.inPlace).toBe(false);
      expect(r.line).toBeUndefined();
    }
    expect(m.requests.find((r) => r.id === "a")!.summary).toBe("Do a");
    // A card the shell would build itself is not the host's: still Review only.
    expect(buildGlance(input({ requests: [legacy("c", { action: "files.write.v1", detail: { input: { path: "~/a.txt" }, where: "~", whereKind: "path" } })] })).requests[0].inPlace).toBe(false);
  });

  it("offers Review only when What, Where or Undo is unknown or does not fit one line", () => {
    const cases: Partial<ApprovalCard>[] = [
      { undo: { text: "Can't be undone", sub: "Mini can't tell what this changes", state: "no", source: "mini", unknown: true } },
      { where: { text: "Not shown", source: "mini", unknown: true } },
      { what: { text: "", source: "mini" } },
      { what: { text: "x".repeat(41), source: "mini" } },
      { where: { text: "Notes ·\nFinance", source: "mini" } },
    ];
    for (const c of cases) {
      const r = buildGlance(input({ requests: [req("a", { detail: { card: card(c) } })] })).requests[0];
      expect(r.inPlace, JSON.stringify(c)).toBe(false);
      expect(r.line, JSON.stringify(c)).toBeUndefined();
    }
    // A Cost the host could not state keeps the line but not the yes (every cell must be known).
    const cost = buildGlance(input({ requests: [req("a", { detail: { card: card({ cost: { text: "Not stated", source: "mini", unknown: true } }) } })] })).requests[0];
    expect(cost).toMatchObject({ inPlace: false, line: { cost: "Not stated" } });
  });

  it("offers nothing in place for a flagged, blocked or once-less card", () => {
    for (const c of [card({ flags: ["stained"] }), card({ flags: ["injection"] }), card({ blocked: "Mini won't let anything spend without a stated amount." }),
      card({ offers: [{ id: "deny", decision: "deny", label: "Don't allow" }] })]) {
      expect(buildGlance(input({ requests: [req("a", { detail: { card: c } })] })).requests[0].inPlace).toBe(false);
    }
  });

  it("never offers a credential, install, update, question or agent connection in place", () => {
    for (const kind of ["credential", "install", "update", "question", "agent_connect"] as const) {
      expect(buildGlance(input({ requests: [req("a", { kind })] })).requests[0].inPlace).toBe(false);
    }
    expect(buildGlance(input({ requests: [req("a", { kind: "capability" })] })).requests[0].inPlace).toBe(true);
  });

  it("hides secrets on the line", () => {
    const m = buildGlance(input({ requests: [req("a", { detail: { card: card({ what: { text: "Post sk-abcdefghijklmnop1234", source: "mini" } }) } })] }));
    expect(m.requests[0].line?.what).toBe("(looks like a secret, hidden)");
    expect(JSON.stringify(m)).not.toContain("sk-abcdefghijklmnop1234");
  });

  it("narrows a row after the host refused a decision there: a refused Allow once leaves Review", () => {
    expect(buildGlance(input({ requests: [req("a")], refused: { a: ["deny"] } })).requests[0].inPlace).toBe(false);
    expect(buildGlance(input({ requests: [req("a")], refused: { a: ["deny", "once"] } })).requests[0].inPlace).toBe(true);
    expect(buildGlance(input({ requests: [req("a")], refused: { b: ["deny"] } })).requests[0].inPlace).toBe(true);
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

  it("hides everything of a request but \"Needs you\" while presenting, and offers none of them in place", () => {
    const m = buildGlance(input({ audience: "presenting", requests: [req("a"), legacy("b")], activities: [act("dev.mini.notes/a")] }));
    expect(m.requests[0]).toEqual({ id: "a", appId: "", appName: "Mini", summary: "Needs you", risk: "low", inPlace: false, hidden: true });
    expect(m.requests[1]).toMatchObject({ summary: "Needs you", inPlace: false, hidden: true });
    expect(JSON.stringify(m.requests)).not.toMatch(/Q3 plan|Finance|Notes|Do b/);
    expect(glanceAllows(m, { kind: "decide", id: "a", decision: "allow" })).toBe(false);
    expect(glanceAllows(m, { kind: "decide", id: "a", decision: "deny" })).toBe(false);
    expect(m.activities).toHaveLength(1);
  });

  it("changes nothing in the content for Do Not Disturb", () => {
    const m = buildGlance(input({ audience: "dnd", requests: [req("a")] }));
    expect(m.requests[0]).toMatchObject({ summary: "Edit the note Q3 plan", inPlace: true });
  });
});

describe("Agent IDs on the Line form (Labs)", () => {
  const SIGNS_IN = "Signs in to tickets with its own agent ID (agent/dev.mini.agent)";
  const OUTSIDE = "Gets no agent ID for tickets in this workspace: it takes agents from workspace Work only";
  /** An MCP tool call to a `wag` server, as card.rs builds it, with or without `agentId`. */
  const mcp = (id: string, agentId?: unknown, over: Partial<ApprovalCard> = {}) => req(id, {
    appId: undefined, action: "mcp.tickets.create", risk: "medium",
    detail: { card: card({
      kind: "other", risk: "medium", title: "Create a ticket", what: { text: "Create a ticket", source: "mini" },
      where: { text: "MCP · tickets", source: "mini" }, undo: { text: "Can't be undone", state: "no", source: "mini" },
      offers: [{ id: "deny", decision: "deny", label: "Don't allow" }, { id: "once", decision: "allow_once", label: "Allow once", primary: true }],
      ...(agentId === undefined ? {} : { agentId: agentId as never }), ...over,
    }) },
  });
  const rowOf = (r: ApprovalRequest, over: Partial<GlanceInput> = {}) => buildGlance(input({ requests: [r], ...over })).requests[0];

  it("carries the agent on the line, with the host's whole sentence for a title", () => {
    const row = rowOf(mcp("a", { text: SIGNS_IN, server: "tickets", agent: "agent/dev.mini.agent", subject: "wimse://ids.example.com/agent/dev.mini.agent" }));
    expect(row.line?.agent).toEqual({ short: "agent/dev.mini.agent", text: SIGNS_IN });
  });

  it("has no agent when the card carries no agentId", () => {
    const row = rowOf(mcp("a"));
    expect(row.line).toBeDefined();
    expect(row.line && "agent" in row.line).toBe(false);
  });

  it("says no agent ID here for an agent outside the server's workspace fence", () => {
    const row = rowOf(mcp("a", { text: OUTSIDE, server: "tickets", agent: "agent/dev.mini.agent", workspaces: ["local:ws_work"], outside: true }));
    expect(row.line?.agent).toEqual({ short: GLANCE_NO_AGENT_ID, text: OUTSIDE, outside: true });
  });

  it("drops a malformed agentId", () => {
    for (const bad of [{ text: SIGNS_IN, server: "tickets" }, { text: 1, server: "tickets", agent: "agent/x" }, { text: SIGNS_IN, server: null, agent: "agent/x" }, "agent/x", [SIGNS_IN]]) {
      const row = rowOf(mcp("a", bad));
      expect(row.line).toBeDefined();
      expect(row.line && "agent" in row.line).toBe(false);
    }
  });

  it("cuts a long agent to one cell and hides one that looks like a secret", () => {
    const long = rowOf(mcp("a", { text: SIGNS_IN, server: "tickets", agent: `agent/${"x".repeat(80)}` }));
    expect(long.line?.agent?.short).toHaveLength(GLANCE_CELL_MAX);
    const secret = rowOf(mcp("a", { text: "Signs in with ghp_abcdefghijklmnopqrstuvwxyz0123", server: "tickets", agent: "ghp_abcdefghijklmnopqrstuvwxyz0123" }));
    expect(JSON.stringify(secret)).not.toContain("ghp_");
  });

  it("changes neither whether a row is decided in place nor what it offers", () => {
    const id = { text: SIGNS_IN, server: "tickets", agent: "agent/dev.mini.agent" };
    const without = rowOf(mcp("a")), withId = rowOf(mcp("a", id));
    expect(withId.inPlace).toBe(without.inPlace);
    expect(withId.inPlace).toBe(true);
    const m = buildGlance(input({ requests: [mcp("a", id)] }));
    expect(glanceAllows(m, { kind: "decide", id: "a", decision: "allow" })).toBe(true);
    // A row that needs Mini still needs Mini with an Agent ID on it.
    expect(rowOf(mcp("a", id, { risk: "high" })).inPlace).toBe(false);
    expect(rowOf(mcp("a", { ...id, outside: true }, { flags: ["injection"] })).inPlace).toBe(false);
    expect(rowOf(mcp("a", id), { refused: { a: ["deny"] } }).inPlace).toBe(false);
  });

  it("shows nothing of it while presenting", () => {
    const m = buildGlance(input({ audience: "presenting", requests: [mcp("a", { text: SIGNS_IN, server: "tickets", agent: "agent/dev.mini.agent" })] }));
    expect(m.requests[0]).toEqual({ id: "a", appId: "", appName: "Mini", summary: "Needs you", risk: "medium", inPlace: false, hidden: true });
    expect(JSON.stringify(m)).not.toMatch(/agent\/|tickets/);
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
    expect(glanceAllows(m, { kind: "decide", id: "low", decision: "deny" })).toBe(true);
    // A row that offers Review only takes no decision at all, Don't allow included (spec 5.11: "otherwise Review").
    expect(glanceAllows(m, { kind: "decide", id: "high", decision: "deny" })).toBe(false);
    expect(glanceAllows(m, { kind: "decide", id: "gone", decision: "deny" })).toBe(false);
    expect(glanceAllows(m, { kind: "open", target: { request: "high" } })).toBe(true);
    expect(glanceAllows(m, { kind: "open", target: { request: "gone" } })).toBe(false);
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
    expect(glanceAllows(locked, { kind: "open", target: { request: "low" } })).toBe(false);
    expect(glanceAllows(locked, { kind: "open", target: "mini" })).toBe(true);
  });

  it("parses the four kinds and rejects everything else", () => {
    expect(parseGlanceAct({ kind: "decide", id: "a", decision: "allow" })).toEqual({ kind: "decide", id: "a", decision: "allow" });
    expect(parseGlanceAct({ kind: "activity", key: "app/a", action: "stop" })).toEqual({ kind: "activity", key: "app/a", action: "stop" });
    expect(parseGlanceAct({ kind: "action", appId: "app", id: "new" })).toEqual({ kind: "action", appId: "app", id: "new" });
    expect(parseGlanceAct({ kind: "open", target: "customize" })).toEqual({ kind: "open", target: "customize" });
    expect(parseGlanceAct({ kind: "open", target: { appId: "app" } })).toEqual({ kind: "open", target: { appId: "app" } });
    expect(parseGlanceAct({ kind: "open", target: { request: "r1" } })).toEqual({ kind: "open", target: { request: "r1" } });
    for (const bad of [null, 1, "x", [], {}, { kind: "decide", id: "a", decision: "allow_always" }, { kind: "decide", id: "x".repeat(300), decision: "deny" },
      { kind: "open", target: "settings" }, { kind: "open", target: { appId: 3 } }, { kind: "open", target: { request: "" } }, { kind: "run", id: "a" }, { kind: "activity", key: "", action: "a" }]) {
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
