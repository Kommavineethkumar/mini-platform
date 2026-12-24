import { describe, expect, it, vi } from "vitest";
import { LOCK_TITLE, PHONE_DECISIONS, STAIN_HINT_MAX, agentIdOf, needsPresence, phoneForm, presenceReason, stainHintOf } from "../src/approval";
import { presenceCheck } from "../src/presence";
import type { RemotePendingRequest } from "../src/protocol";

const req = (over: Partial<RemotePendingRequest> = {}): RemotePendingRequest => ({
  id: "r1", kind: "action", summary: "Delete 3 notes", risk: "high", actor: { kind: "agent" }, createdAt: 1, expiresAt: 2, ...over,
});

describe("the phone form (TRUST-SPEC.md 5.11)", () => {
  it("offers Don't allow and Allow once only, the safest first, whatever the risk", () => {
    for (const risk of ["low", "medium", "high"] as const) expect(phoneForm(req({ risk })).offers).toEqual(["deny", "once"]);
  });

  it("says which app asks, in the host's words, when the card only repeats the action's title", () => {
    const card = { title: "Add an event", what: { text: "Add an event", source: "mini" as const } };
    const asked = { summary: "Board wants to add an event (Schedule)", actor: { kind: "app", appId: "dev.mini.teamboard", name: "Board" }, card };
    expect(phoneForm(req(asked)).title).toBe("Board wants to add an event (Schedule)");
    expect(presenceReason(req(asked))).toBe("Allow once: Board wants to add an event (Schedule)");
    // A title the host worded itself says more, and an agent's request keeps its own.
    expect(phoneForm(req({ ...asked, card: { ...card, title: "Send an email to a@b.example" } })).title).toBe("Send an email to a@b.example");
    expect(phoneForm(req({ ...asked, actor: { kind: "agent" } })).title).toBe("Add an event");
  });

  it("never lets a phone send a task or lasting yes", () => {
    expect(PHONE_DECISIONS).toEqual(["allow_once", "deny", "answer"]);
  });

  it("uses the host's cells, in order, and keeps every cell", () => {
    const f = phoneForm(req({ card: { title: "Delete 3 notes in Groceries", what: { text: "Delete 3 notes", source: "mini" }, where: { text: "Groceries", source: "mini" }, cost: { text: "Free", source: "mini" }, undo: { text: "Can be undone for 30 days", source: "mini", state: "undoable" } } }));
    expect(f.form).toBe("stacked");
    expect(f.title).toBe("Delete 3 notes in Groceries");
    expect(f.cells.map((c) => [c.label, c.text])).toEqual([["What", "Delete 3 notes"], ["Where", "Groceries"], ["Cost", "Free"], ["Undo", "Can be undone for 30 days"]]);
  });

  it("is pessimistic without a card: Undo can't be undone, the rest not known", () => {
    const f = phoneForm(req());
    expect(f.cells.map((c) => c.text)).toEqual(["Delete 3 notes", "Not known", "Not known", "Can't be undone"]);
    expect(phoneForm(req({ card: { undo: { text: "", unknown: true } } })).cells[3]?.text).toBe("Can't be undone");
  });

  it("marks a cell the agent wrote", () => {
    expect(phoneForm(req({ card: { what: { text: "Run the tool", source: "agent" } } })).cells[0]?.fromAgent).toBe(true);
  });

  it("leaves only Don't allow on a blocked card", () => {
    expect(phoneForm(req({ card: { blocked: "Mini won't let anything spend without a stated amount." } })).offers).toEqual(["deny"]);
  });

  it("with details off says only that something needs you, and the button is Review", () => {
    expect(phoneForm(req(), { details: false })).toEqual({ form: "lock", title: LOCK_TITLE, cells: [], offers: ["review"] });
  });
});

describe("Agent IDs on the phone form (Labs)", () => {
  const SIGNS_IN = "Signs in to tickets with its own agent ID (agent/dev.mini.agent)";
  const OUTSIDE = "Gets no agent ID for tickets in this workspace: it takes agents from workspace Work only";
  const mcp = (agentId?: unknown, over: Record<string, unknown> = {}) => req({ risk: "medium", card: { title: "Create a ticket", what: { text: "Create a ticket", source: "mini" }, ...(agentId === undefined ? {} : { agentId }), ...over } });

  it("carries the host's sentence and the agent when the card has an Agent ID, and nothing when it has none", () => {
    expect(phoneForm(mcp({ text: SIGNS_IN, server: "tickets", agent: "agent/dev.mini.agent", subject: "wimse://i/agent/dev.mini.agent" })).agentId).toEqual({ text: SIGNS_IN, agent: "agent/dev.mini.agent" });
    expect(phoneForm(mcp())).not.toHaveProperty("agentId");
  });

  it("marks an agent outside the server's workspace fence", () => {
    expect(phoneForm(mcp({ text: OUTSIDE, server: "tickets", agent: "agent/dev.mini.agent", outside: true })).agentId).toEqual({ text: OUTSIDE, agent: "agent/dev.mini.agent", outside: true });
  });

  it("drops a malformed Agent ID", () => {
    for (const bad of ["agent/x", [SIGNS_IN], { text: SIGNS_IN, server: "tickets" }, { text: SIGNS_IN, server: 2, agent: "agent/x" }, { text: " ", server: "tickets", agent: "agent/x" }]) {
      expect(agentIdOf(bad)).toBeUndefined();
      expect(phoneForm(mcp(bad))).not.toHaveProperty("agentId");
    }
  });

  it("never changes the offers, and is not on the lock form", () => {
    const id = { text: SIGNS_IN, server: "tickets", agent: "agent/dev.mini.agent" };
    expect(phoneForm(mcp(id)).offers).toEqual(phoneForm(mcp()).offers);
    expect(phoneForm(mcp(id)).offers).toEqual(["deny", "once"]);
    expect(phoneForm(mcp(id, { blocked: "Blocked." })).offers).toEqual(["deny"]);
    expect(phoneForm(mcp(id), { details: false })).toEqual({ form: "lock", title: LOCK_TITLE, cells: [], offers: ["review"] });
  });
});

describe("Face ID or a fingerprint", () => {
  it("is needed for a yes and never for Don't allow or an answer", () => {
    expect(needsPresence("allow_once")).toBe(true);
    expect(needsPresence("deny")).toBe(false);
    expect(needsPresence("answer")).toBe(false);
  });

  it("uses the Companion's sheet, and anything but true is a no", async () => {
    const authenticate = vi.fn(async () => true);
    expect(await presenceCheck({ miniCompanion: { authenticate } } as never)("Allow once: x")).toBe(true);
    expect(authenticate).toHaveBeenCalledWith("Allow once: x");
    expect(await presenceCheck({ miniCompanion: { authenticate: async () => "yes" } } as never)("x")).toBe(false);
    expect(await presenceCheck({ miniCompanion: { authenticate: async () => { throw new Error("cancelled"); } } } as never)("x")).toBe(false);
  });

  it("falls back to a plain confirm, and to no without one", async () => {
    expect(await presenceCheck({ confirm: () => true } as never)("x")).toBe(true);
    expect(await presenceCheck({ confirm: () => false } as never)("x")).toBe(false);
    expect(await presenceCheck({} as never)("x")).toBe(false);
  });
});

describe("the Stain hint on the phone (Labs Stain)", () => {
  const HINT = "Carries a value from harbourferries.example";

  it("carries the host's hint on the stacked form, never on the lock form, and changes no offer", () => {
    const f = phoneForm(req({ risk: "medium", stainHint: HINT }));
    expect(f.stain).toBe(HINT);
    expect(f.offers).toEqual(phoneForm(req({ risk: "medium" })).offers);
    expect(phoneForm(req({ stainHint: HINT, card: { blocked: "Only Don't allow." } })).stain).toBe(HINT);
    expect(phoneForm(req({ stainHint: HINT, card: { blocked: "Only Don't allow." } })).offers).toEqual(["deny"]);
    expect(phoneForm(req({ stainHint: HINT }), { details: false }).stain).toBeUndefined();
    expect(phoneForm(req()).stain).toBeUndefined();
  });

  it("reads the hint defensively: one line, bounded, a string or nothing", () => {
    expect(stainHintOf(`  ${HINT}\n `)).toBe(HINT);
    expect(stainHintOf(42)).toBeUndefined();
    expect(stainHintOf("   ")).toBeUndefined();
    expect([...(stainHintOf("x".repeat(500)) ?? "")].length).toBe(STAIN_HINT_MAX);
  });
});
