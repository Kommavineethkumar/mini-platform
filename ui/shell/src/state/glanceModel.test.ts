import { describe, expect, it } from "vitest";
import type { ApprovalRequest } from "@mini/types";
import {
  GLANCE_ACTIONS_MAX, GLANCE_ACTIVITIES_MAX, GLANCE_APPS_MAX, GLANCE_CELL_MAX, GLANCE_NO_AGENT_ID, GLANCE_REQUESTS_MAX, GLANCE_TEXT_MAX, GLANCE_WIDGETS_MAX,
  atWork, buildGlance, glanceAllows, glanceButton, menubarActivities, parseGlance, parseGlanceAct, type GlanceInput,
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

  it("names the app that asks, not the app it asks, and says what it wants once", () => {
    const asks = { actor: { kind: "app", appId: "dev.mini.checkin" } as never, appId: "dev.mini.teamboard", action: "teamboard.task.create.v1", summary: "dev.mini.checkin wants to create a team board task (Board)" };
    const title = "Create a team board task", input_ = { title: "Book the room" };
    const m = buildGlance(input({ requests: [
      req("a", { ...asks, createdAt: 2, detail: { input: input_, card: card({ title, what: { text: title, source: "mini" }, who: { kind: "app", name: "Board" } }) } }),
      legacy("b", { ...asks, createdAt: 1 }),
    ] }));
    expect(m.requests[0]).toMatchObject({ appId: "dev.mini.checkin", appName: "Check-ins", summary: "wants to add a task to your Board: “Book the room”" });
    expect(m.requests[1]).toMatchObject({ appName: "Check-ins", summary: "wants to add a task to your Board" });
  });

  it("says that something is at work to every audience, and never what", () => {
    for (const audience of ["open", "locked", "presenting", "dnd"] as const) {
      expect(buildGlance(input({ audience, busy: true })).busy).toBe(true);
      expect("busy" in buildGlance(input({ audience, busy: false }))).toBe(false);
    }
  });

  it("counts what is going as work, and not what is over, stands still or waits for the person", () => {
    const none = { activities: [], work: [] };
    const run = { key: "k", appId: "dev.mini.agent", appName: "Agent", title: "T", line: "L" };
    const chat = (state: "working" | "waiting") => ({ at: 1, busy: true, turns: [{ id: "a", who: "mini" as const, text: "", state }] });
    expect(atWork(none)).toBe(false);
    expect(atWork({ ...none, activities: [act("dev.mini.notes/a")] })).toBe(true);
    expect(atWork({ ...none, activities: [act("dev.mini.notes/a", { endedAt: 5 }), act("dev.mini.notes/b", { stale: true }), act("dev.mini.notes/c", { kind: "timer" })] })).toBe(false);
    // The Agent's old-style entry is the only sign of a run another app or program started; an organisation's notice is no work.
    expect(atWork({ ...none, activities: [act("dev.mini.agent/@island", { legacy: { state: "working" } })] })).toBe(true);
    expect(atWork({ ...none, activities: [act("core/@island", { kind: "generic", legacy: { state: "admin" } })] })).toBe(false);
    expect(atWork({ ...none, work: [run] })).toBe(true);
    expect(atWork({ ...none, work: [{ ...run, waiting: true }] })).toBe(false);
    expect(atWork({ ...none, chat: chat("working") })).toBe(true);
    expect(atWork({ ...none, chat: chat("waiting") })).toBe(false);
    expect(atWork({ ...none, chat: { at: 1, turns: [] } })).toBe(false);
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

  it("lists the pinned apps, a few of them, and none while locked", () => {
    const apps = Array.from({ length: 12 }, (_, i) => ({ appId: `a.${i}`, name: `App ${i}` }));
    expect(buildGlance(input({ apps })).apps).toHaveLength(GLANCE_APPS_MAX);
    expect(buildGlance(input({ apps, audience: "locked" })).apps).toBeUndefined();
    expect(buildGlance(input({})).apps).toBeUndefined();
    expect(parseGlanceAct({ kind: "open", target: "apps" })).toEqual({ kind: "open", target: "apps" });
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

describe("the menu bar's ask, see, start parts", () => {
  const work = [{ key: "k1", appId: "dev.mini.agent", appName: "Agent", title: "Tidy the handbook", line: "Chapter 3", canStop: true as const }];
  const recent = [{ key: "k2", appId: "dev.mini.agent", appName: "Agent", title: "Open day", at: 5 }];
  const chat = { at: 1, canOpen: true as const, turns: [{ id: "a", who: "you" as const, text: "Hi" }] };
  const made = { to: "notes" as const, title: "Milk", line: "Saved to Notes", canOpen: true as const };
  const full = (audience: GlanceInput["audience"]) => buildGlance(input({ audience, work, recent, ask: ["agent", "notes"], voice: true, chat, made, switches: { dnd: true, presenting: false, dndEnds: "until 6:00 PM" } }));

  it("carries them for the person, and nothing when there is nothing", () => {
    expect(full("open")).toMatchObject({ work, recent, ask: ["agent", "notes"], voice: true, chat, made, switches: { dnd: true, presenting: false, dndEnds: "until 6:00 PM" } });
    const empty = buildGlance(input());
    for (const k of ["work", "recent", "ask", "voice", "chat", "made", "switches"]) expect(k in empty).toBe(false);
  });

  it("carries when a session that is on ends, for the person alone", () => {
    const on = [{ key: "s", appId: "dev.mini.creative", appName: "Creative", title: "Retro", time: { start: 1, end: 9 } }];
    const m = buildGlance(input({ recent: on }));
    expect(parseGlance(JSON.parse(JSON.stringify(m)))?.recent).toEqual(on);
    expect(glanceAllows(m, { kind: "open", target: { recent: "s" } })).toBe(true);
    for (const audience of ["presenting", "locked"] as const) expect(buildGlance(input({ audience, recent: on })).recent).toBeUndefined();
  });

  it("while presenting names no chat, note or job, and keeps the switches so Presenting can be turned off", () => {
    const m = full("presenting");
    expect(JSON.stringify(m)).not.toMatch(/handbook|Chapter|Open day|Hi"|Milk/);
    expect(m.work).toEqual([{ ...work[0], title: "Agent", line: "Working" }]);
    expect(m.ask).toBeUndefined();
    expect(glanceAllows(m, { kind: "switch", name: "presenting", on: false })).toBe(true);
    expect(glanceAllows(m, { kind: "ask", to: "agent", text: "x" })).toBe(false);
  });

  it("while presenting an activity says only whose it is; one the shared redaction made keeps its words", () => {
    const m = buildGlance(input({ audience: "presenting", activities: [act("dev.mini.agent/@island", { appName: "Agent", title: "Make a note: buy oat milk", subtitle: "x", progress: 0.5, actions: [{ id: "stop", label: "Stop oat" }] }), act("dev.mini.ci/p", { proactive: {}, title: "Something needs you" })] }));
    expect(m.activities.map((a) => [a.title, a.subtitle, a.progress, a.actions])).toEqual([["Agent", undefined, 0.5, []], ["Something needs you", undefined, undefined, []]]);
  });

  it("carries when a countdown ends, not once it is over or out of date, and not while presenting", () => {
    const list = [act("a.a/x", { endsAt: 900 }), act("a.a/y", { endsAt: 900, endedAt: 5 }), act("a.a/z", { endsAt: 900, stale: true })];
    expect(buildGlance(input({ activities: list })).activities.map((a) => a.endsAt)).toEqual([900, undefined, undefined]);
    expect(buildGlance(input({ audience: "presenting", activities: list })).activities.map((a) => a.endsAt)).toEqual([undefined, undefined, undefined]);
  });

  it("the menu bar counts neither a finished activity nor the Agent's old-style entry, which its runs already say", () => {
    const m = buildGlance(input({ activities: [act("dev.mini.agent/@island"), act("dev.mini.notes/a"), act("dev.mini.notes/b", { endedAt: 5 })] }));
    expect(menubarActivities(m).going).toBe(1);
    expect(menubarActivities(m).shown.map((a) => a.key)).toEqual(["dev.mini.notes/a", "dev.mini.notes/b"]);
  });

  it("while locked carries counts only and allows none of it", () => {
    const m = full("locked");
    for (const k of ["work", "recent", "ask", "voice", "chat", "made", "switches"]) expect(k in m).toBe(false);
    for (const a of [{ kind: "ask", to: "agent", text: "x" }, { kind: "switch", name: "dnd", on: false }, { kind: "stop", key: "k1" }, { kind: "chat", op: "clear" }, { kind: "open", target: "chat" }] as const) expect(glanceAllows(m, a), a.kind).toBe(false);
  });

  it("allows only what is on screen", () => {
    const m = full("open");
    expect(glanceAllows(m, { kind: "ask", to: "agent", text: "x" })).toBe(true);
    expect(glanceAllows(m, { kind: "ask", to: "builder", text: "x" })).toBe(false);
    expect(glanceAllows({ ...m, chat: { ...chat, busy: true } }, { kind: "ask", to: "agent", text: "x" })).toBe(false);
    expect(glanceAllows({ ...m, chat: { ...chat, busy: true } }, { kind: "chat", op: "stop" })).toBe(true);
    expect(glanceAllows(m, { kind: "chat", op: "stop" })).toBe(false);
    expect(glanceAllows(m, { kind: "stop", key: "k1" })).toBe(true);
    expect(glanceAllows(m, { kind: "stop", key: "k2" })).toBe(false);
    expect(glanceAllows(m, { kind: "open", target: { recent: "k2" } })).toBe(true);
    expect(glanceAllows(m, { kind: "open", target: { work: "k2" } })).toBe(false);
    expect(glanceAllows(m, { kind: "open", target: "made" })).toBe(true);
    expect(glanceAllows(m, { kind: "resume", key: "k2" })).toBe(false);
    const here = { ...m, recent: [{ ...recent[0], here: true as const }] };
    expect(glanceAllows(here, { kind: "resume", key: "k2" })).toBe(true);
    expect(glanceAllows({ ...here, chat: { ...chat, busy: true } }, { kind: "resume", key: "k2" })).toBe(false);
    expect(glanceAllows(buildGlance(input()), { kind: "switch", name: "dnd", on: true })).toBe(false);
  });

  it("keeps what the window was left with, never the words while presenting, and nothing while locked", () => {
    const keep = { text: "Buy oat milk", to: "notes" as const, view: "panel" as const };
    expect(buildGlance(input({ keep })).keep).toEqual(keep);
    expect(buildGlance(input({ audience: "presenting", keep })).keep).toEqual({ view: "panel" });
    expect("keep" in buildGlance(input({ audience: "locked", keep }))).toBe(false);
    expect(parseGlanceAct({ kind: "keep", keep: { text: " a ", to: "shell", view: "x" } })).toEqual({ kind: "keep", keep: { text: "a" } });
    expect(parseGlanceAct({ kind: "keep", keep: { files: true, view: "panel" } })).toEqual({ kind: "keep", keep: { files: true, view: "panel" } });
    expect(parseGlanceAct({ kind: "keep", keep: { files: ["a"] } })).toEqual({ kind: "keep", keep: {} });
    expect(buildGlance(input({ keep: { files: true } })).keep).toEqual({ files: true });
    expect("keep" in buildGlance(input({ audience: "presenting", keep: { files: true } }))).toBe(false);
    expect(parseGlanceAct({ kind: "keep" })).toBeNull();
  });

  it("times Do Not Disturb only, and only a few days ahead", () => {
    const m = full("open"), dnd = (until: number) => glanceAllows(m, { kind: "switch", name: "dnd", on: true, until });
    expect(dnd(Date.now() + 3_600_000)).toBe(true);
    expect(dnd(Date.now() - 1)).toBe(false);
    expect(dnd(Date.now() + 9 * 86_400_000)).toBe(false);
    expect(parseGlanceAct({ kind: "switch", name: "presenting", on: true, until: 5 })).toBeNull();
    expect(parseGlanceAct({ kind: "switch", name: "dnd", on: false, until: 5 })).toBeNull();
  });

  it("lets a message go to a bot on the list or the one on screen, and names no bot while presenting", () => {
    const bot = { id: "b1", title: "Invoices", look: { seed: "b1" } };
    const m = buildGlance(input({ ask: ["agent", "notes"], bots: [bot] }));
    expect(m.bots).toEqual([bot]);
    expect(glanceAllows(m, { kind: "ask", to: "agent", text: "x", bot: "b1" })).toBe(true);
    expect(glanceAllows(m, { kind: "ask", to: "agent", text: "x", bot: "b2" })).toBe(false);
    expect(glanceAllows(m, { kind: "ask", to: "notes", text: "x", bot: "b1" })).toBe(false);
    expect(glanceAllows({ ...m, bots: undefined, chat: { ...chat, with: bot } }, { kind: "ask", to: "agent", text: "x", bot: "b1" })).toBe(true);
    expect("bots" in buildGlance(input({ audience: "presenting", ask: ["agent"], bots: [bot] }))).toBe(false);
    expect("bots" in buildGlance(input({ ask: ["notes"], bots: [bot] }))).toBe(false);
    expect(parseGlanceAct({ kind: "ask", to: "agent", text: "x", bot: "b1" })).toEqual({ kind: "ask", to: "agent", text: "x", bot: "b1" });
    expect(parseGlanceAct({ kind: "ask", to: "notes", text: "x", bot: "b1" })).toBeNull();
    expect(parseGlanceAct({ kind: "ask", to: "agent", text: "x", bot: 5 })).toBeNull();
  });

  it("reads its presses strictly", () => {
    expect(parseGlanceAct({ kind: "ask", to: "agent", text: "  hi " })).toEqual({ kind: "ask", to: "agent", text: "hi" });
    for (const bad of [{ kind: "ask", to: "shell", text: "x" }, { kind: "ask", to: "agent", text: " " }, { kind: "ask", to: "agent", text: "x".repeat(9000) }, { kind: "switch", name: "lock", on: true },
      { kind: "switch", name: "dnd", on: "yes" }, { kind: "chat", op: "send" }, { kind: "made", op: "open" }, { kind: "stop" }]) expect(parseGlanceAct(bad), JSON.stringify(bad)).toBeNull();
    expect(parseGlanceAct({ kind: "switch", name: "dnd", on: true, extra: 1 })).toEqual({ kind: "switch", name: "dnd", on: true });
  });
});

describe("a widget row's button", () => {
  const row = { appId: "dev.mini.focus", widget: "active", title: "Focus", text: "12 min left", button: { id: "focus.pause.v1", label: "Pause" } };
  const press = { kind: "widget", appId: "dev.mini.focus", widget: "active", id: "focus.pause.v1", label: "Pause" } as const;

  it("carries the label and the action's id, and nothing else of the button", () => {
    const m = buildGlance(input({ widgets: [{ ...row, button: { ...row.button, input: { note: "private words" }, done: "Paused" } as never }] }));
    expect(m.widgets).toEqual([row]);
    expect(JSON.stringify(m)).not.toContain("private words");
  });

  it("makes the label safe and cuts it as the widget's other words are", () => {
    expect(glanceButton({ id: "a.v1", label: "  Lock\u0007 now " })).toEqual({ id: "a.v1", label: "Lock now" });
    expect(glanceButton({ id: "a.v1", label: "x".repeat(60) })?.label).toBe(`${"x".repeat(23)}…`);
    for (const bad of [undefined, null, "Pause", { label: "Pause" }, { id: "", label: "Pause" }, { id: "a.v1" }, { id: "a.v1", label: "  " }, { id: "a.v1", label: 5 }]) expect(glanceButton(bad), JSON.stringify(bad)).toBeUndefined();
  });

  it("is offered to the person alone: not while presenting or locked, and not on a widget that stopped", () => {
    expect(buildGlance(input({ audience: "dnd", widgets: [row] })).widgets[0]?.button).toEqual(row.button);
    expect(buildGlance(input({ audience: "presenting", widgets: [row] })).widgets).toEqual([{ appId: row.appId, widget: row.widget, title: row.title, text: row.text }]);
    expect(buildGlance(input({ audience: "locked", widgets: [row] })).widgets).toEqual([]);
    expect(buildGlance(input({ widgets: [{ ...row, library: true }] })).widgets[0]).not.toHaveProperty("button");
  });

  it("takes only the press its row shows", () => {
    const m = buildGlance(input({ widgets: [row] }));
    expect(glanceAllows(m, press)).toBe(true);
    // The widget has changed since: what was Pause is Resume now, or the same words run something else.
    expect(glanceAllows(m, { ...press, label: "Resume" })).toBe(false);
    expect(glanceAllows(m, { ...press, id: "focus.cancel.v1" })).toBe(false);
    expect(glanceAllows(m, { ...press, appId: "dev.mini.notes" })).toBe(false);
    expect(glanceAllows(m, { ...press, widget: "other" })).toBe(false);
    for (const audience of ["presenting", "locked"] as const) expect(glanceAllows({ ...m, audience }, press)).toBe(false);
    expect(glanceAllows(buildGlance(input({ widgets: [{ ...row, button: undefined }] })), press)).toBe(false);
  });

  it("reads a press strictly, and drops an input a presenter adds to it", () => {
    expect(parseGlanceAct({ ...press, input: { all: true } })).toEqual(press);
    for (const k of ["appId", "widget", "id", "label"]) expect(parseGlanceAct({ ...press, [k]: k === "id" ? 1 : "" }), k).toBeNull();
  });
});

describe("sound from the menu bar window", () => {
  const mic = (said: unknown) => parseGlanceAct({ kind: "mic", id: "m1", said });
  it("is a level, a recording or a problem, each checked", () => {
    expect(mic({ op: "open", mime: "audio/webm;codecs=opus" })).toEqual({ kind: "mic", id: "m1", said: { op: "open", mime: "audio/webm;codecs=opus" } });
    expect(mic({ op: "level", v: 7 })).toMatchObject({ said: { v: 1 } });
    expect(mic({ op: "clip", mime: "audio/mp4", audio: "AAAA" })).toMatchObject({ said: { audio: "AAAA" } });
    expect(mic({ op: "error", name: "x".repeat(99) })).toMatchObject({ said: { op: "error", message: "" } });
    for (const bad of [null, { op: "open", mime: "text/html" }, { op: "level", v: "loud" }, { op: "clip", mime: "audio/webm", audio: "<script>" }, { op: "clip", mime: "audio/webm", audio: "A".repeat(1_900_001) }, { op: "more" }]) expect(mic(bad)).toBeNull();
  });
});

describe("a widget's row that opens in place", () => {
  const w = { appId: "dev.mini.teamboard", widget: "my-open" };
  const row = { ...w, title: "My open tasks", text: "3 open" };
  const unfolded = { ...w, appName: "Team board", rows: [{ key: "t1", title: "Send the invoice", button: { id: "t.done.v1", label: "Done", icon: "check" } }], actions: [{ id: "t.plan.v1", label: "Plan" }], add: { id: "t.add.v1", label: "Add a task" } };
  const over = { widgets: [row], unfolds: ["dev.mini.teamboard/my-open", "dev.mini.gone/w"], unfolded };
  const open = buildGlance(input(over));
  const tick = { kind: "widget", ...w, id: "t.done.v1", label: "Done", row: "t1" } as const;

  it("carries what is under the open one, and only for a row that is there and opens", () => {
    expect(open.unfolds).toEqual(["dev.mini.teamboard/my-open"]);
    expect(open.unfolded).toEqual(unfolded);
    expect(buildGlance(input({ ...over, audience: "dnd" })).unfolded).toEqual(unfolded);
    expect(buildGlance(input({ ...over, unfolds: [] }))).not.toHaveProperty("unfolded");
    expect(buildGlance(input({ ...over, widgets: [] }))).not.toHaveProperty("unfolded");
    expect(buildGlance(input({ ...over, widgets: [{ ...row, library: true }] }))).not.toHaveProperty("unfolded");
  });

  it("carries nothing of it while locked or presenting, and lets nothing in it be pressed", () => {
    for (const audience of ["locked", "presenting"] as const) {
      const m = buildGlance(input({ ...over, audience }));
      expect(m).not.toHaveProperty("unfolds");
      expect(JSON.stringify(m)).not.toMatch(/invoice|Plan|Add a task/);
      for (const act of [tick, { kind: "unfold", ...w, on: true }, { kind: "widgetAdd", ...w, id: "t.add.v1", text: "x" }] as const) expect(glanceAllows(m, act), act.kind).toBe(false);
    }
  });

  it("allows the presses it shows and no other", () => {
    expect(glanceAllows(open, tick)).toBe(true);
    expect(glanceAllows(open, { ...tick, row: "t2" })).toBe(false);
    expect(glanceAllows(open, { ...tick, label: "Delete" })).toBe(false);
    expect(glanceAllows(open, { kind: "widget", ...w, id: "t.done.v1", label: "Done" })).toBe(false);
    expect(glanceAllows(open, { kind: "widget", ...w, id: "t.plan.v1", label: "Plan" })).toBe(true);
    expect(glanceAllows(open, { kind: "widgetAdd", ...w, id: "t.add.v1", text: "Call Ana" })).toBe(true);
    // The words go to the box's own action, not to another one of the widget.
    expect(glanceAllows(open, { kind: "widgetAdd", ...w, id: "t.plan.v1", text: "Call Ana" })).toBe(false);
    // So with a time and a length, and only what says one is read.
    const when = { at: "2026-12-24T18:00:00.000Z" }, timed = buildGlance(input({ ...over, unfolded: { ...unfolded, add: { ...unfolded.add, when: true as const } } }));
    const add = { kind: "widgetAdd", ...w, id: "t.add.v1", text: "Call Ana" } as const;
    expect([glanceAllows(open, { ...add, when }), glanceAllows(timed, { ...add, when }), glanceAllows(timed, { ...add, minutes: 5 })]).toEqual([false, true, false]);
    expect([parseGlanceAct({ ...add, when: { ...when, junk: 1 } }), parseGlanceAct({ ...add, minutes: 9 }), parseGlanceAct({ ...add, when: "6 PM" }), parseGlanceAct({ ...add, minutes: 0 })]).toEqual([{ ...add, when }, { ...add, minutes: 9 }, null, null]);
    // A day only for a box that has a place for one.
    expect(glanceAllows(open, { kind: "widgetAdd", ...w, id: "t.add.v1", text: "Call Ana", day: "2026-12-25" })).toBe(false);
    const dated = buildGlance(input({ ...over, unfolded: { ...unfolded, add: { ...unfolded.add, day: true as const } } }));
    expect(glanceAllows(dated, { kind: "widgetAdd", ...w, id: "t.add.v1", text: "Call Ana", day: "2026-12-25" })).toBe(true);
    expect(glanceAllows(open, { kind: "widgetAdd", ...w, widget: "other", id: "t.add.v1", text: "Call Ana" })).toBe(false);
    expect(glanceAllows(open, { kind: "unfold", appId: "dev.mini.gone", widget: "w", on: true })).toBe(false);
    const folded = buildGlance(input({ ...over, unfolded: null }));
    expect(glanceAllows(folded, tick)).toBe(false);
    expect(glanceAllows(folded, { kind: "unfold", ...w, on: true })).toBe(true);
  });

  it("reads its presses strictly", () => {
    expect(parseGlanceAct({ ...tick, input: { x: 1 } })).toEqual(tick);
    expect(parseGlanceAct({ ...tick, row: 3 })).toBeNull();
    expect(parseGlanceAct({ kind: "unfold", ...w, on: "yes" })).toBeNull();
    expect(parseGlanceAct({ kind: "widgetAdd", ...w, id: "t.add.v1", text: " Call\nAna ", field: "other" })).toEqual({ kind: "widgetAdd", ...w, id: "t.add.v1", text: "Call Ana" });
    expect(parseGlanceAct({ kind: "widgetAdd", ...w, id: "t.add.v1", text: "x".repeat(501) })).toBeNull();
    expect(parseGlanceAct({ kind: "widgetAdd", ...w, id: "t.add.v1", text: "Pay rent", day: "2026-12-25" })).toEqual({ kind: "widgetAdd", ...w, id: "t.add.v1", text: "Pay rent", day: "2026-12-25" });
    expect(parseGlanceAct({ kind: "widgetAdd", ...w, id: "t.add.v1", text: "Pay rent", day: "tomorrow" })).toBeNull();
    expect(parseGlance(JSON.parse(JSON.stringify(open)))).not.toBeNull();
    expect(parseGlance({ ...open, unfolded: { rows: 3 } })).toBeNull();
  });
});
