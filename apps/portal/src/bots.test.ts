import { describe, expect, it, vi } from "vitest";
import { addToMyAgent, agentBotInput, agentChatView, blankBot, botInput, conversationIdOf, filterBots, formFromBot, openInAgent, sharingChoiceText, sharingOf, validateBot } from "./bots";
import { normBot } from "./portal";
import type { TeamBot } from "./types";

const bot: TeamBot = {
  id: "bot_1", orgId: "o", workspaceId: null, name: "Release bot", role: "Release manager", instructions: "Check the board every morning.",
  defaultMode: "read", recommendedModel: "claude-sonnet-5-5", scheduleHint: "Every weekday at 9:00", allowedActions: ["notes.*", "teamboard.*"],
  createdBy: "u", createdAt: 1, updatedAt: 1, tagline: "",
};

describe("bot sharing", () => {
  const org = { id: "o", slug: "o", name: "O" };
  it("reads the org's choice, or the portal's default, and is absent on an older portal", () => {
    expect(sharingOf({ ...org })).toBeUndefined();
    expect(sharingOf(undefined)).toBeUndefined();
    expect(sharingOf({ ...org, sharedBots: false, sharedBotsChoice: null })).toEqual({ on: false, choice: null });
    expect(sharingOf({ ...org, sharedBots: true, sharedBotsChoice: true })).toEqual({ on: true, choice: true });
    expect(sharingChoiceText({ on: false, choice: null })).toBe("Each person's own (the portal's default)");
    expect(sharingChoiceText({ on: true, choice: true })).toBe("Shared with colleagues");
  });
});

describe("agent hand-off", () => {
  it("maps a blueprint onto agent.bot.create.v1", () => {
    expect(agentBotInput(bot)).toEqual({ title: "Release bot", botRole: "Release manager", botInstructions: "Check the board every morning.", botMode: "read", botModel: "claude-sonnet-5-5", botAllowedActions: ["notes.*", "teamboard.*"], scheduleHint: "Every weekday at 9:00" });
  });
  it("leaves out what the blueprint does not set", () => {
    const i = agentBotInput({ ...bot, recommendedModel: null, allowedActions: [], scheduleHint: null });
    expect("botModel" in i).toBe(false);
    expect("botAllowedActions" in i).toBe(false);
    expect("scheduleHint" in i).toBe(false);
    expect("scheduleHint" in agentBotInput({ ...bot, scheduleHint: "" })).toBe(false);
  });
  it("passes the schedule hint to the agent", async () => {
    const invoke = vi.fn(async () => ({ status: "ok" }));
    await addToMyAgent(bot, invoke);
    expect(invoke).toHaveBeenCalledWith("agent.bot.create.v1", expect.objectContaining({ scheduleHint: "Every weekday at 9:00" }));
  });
  it("hands back the new bot's conversation so it can be opened", async () => {
    const out = await addToMyAgent(bot, async () => ({ status: "ok", output: { conversationId: "bot_123", title: "Release bot", bot: true } }));
    expect(out).toEqual({ ok: true, message: "“Release bot” was added to your agent.", conversationId: "bot_123" });
    expect(conversationIdOf({ status: "ok", conversationId: "c1" })).toBe("c1");
    expect(conversationIdOf({ status: "ok", output: { conversation: { id: "c2" } } })).toBe("c2");
    expect(conversationIdOf({ status: "ok", conversation: { id: "c3" } })).toBe("c3");
    expect(conversationIdOf({ status: "ok", output: {} })).toBeUndefined();
    expect(conversationIdOf(null)).toBeUndefined();
    // an older agent that does not say which chat it made still counts as added
    const plain = await addToMyAgent(bot, async () => ({ status: "ok" }));
    expect(plain).toEqual({ ok: true, message: "“Release bot” was added to your agent." });
  });
});

describe("Open in Agent", () => {
  it("opens the agent's main view on the bot's conversation", () => {
    const open = vi.fn();
    expect(openInAgent("bot_123", open)).toBe(true);
    expect(open).toHaveBeenCalledWith({ app: "dev.mini.agent", view: "main", slot: "full-page", params: { conversationId: "bot_123" } });
    expect(agentChatView("x").params).toEqual({ conversationId: "x" });
  });
  it("does not throw when the shell cannot be asked", () => {
    expect(openInAgent("bot_123", () => { throw new Error("no shell"); })).toBe(false);
  });
  it("adds the bot and says so", async () => {
    const invoke = vi.fn(async () => ({ status: "ok" }));
    const r = await addToMyAgent(bot, invoke);
    expect(r).toEqual({ ok: true, message: "“Release bot” was added to your agent." });
    expect(invoke).toHaveBeenCalledWith("agent.bot.create.v1", agentBotInput(bot));
  });
  it("falls back to the blueprint text when the agent refuses, waits, or is not there", async () => {
    const denied = await addToMyAgent(bot, async () => ({ status: "denied", error: { message: "Bots are turned off by your organisation." } }));
    expect(denied).toMatchObject({ ok: false, reason: "denied", message: "Bots are turned off by your organisation." });
    const pending = await addToMyAgent(bot, async () => ({ status: "pending" }));
    expect(pending).toMatchObject({ ok: false, reason: "pending" });
    const no = await addToMyAgent(bot, async () => ({ status: "denied", error: { code: "request_denied", message: "The request was denied." } }));
    expect(no).toMatchObject({ ok: false, reason: "denied", message: `“${bot.name}” was not added. You did not allow it.` });
    const gone = await addToMyAgent(bot, async () => { throw Object.assign(new Error("No such action"), { code: "not_found" }); });
    expect(gone).toMatchObject({ ok: false, reason: "unavailable" });
    if (!gone.ok) {
      expect(JSON.parse(gone.fallback)).toEqual({ action: "agent.bot.create.v1", input: agentBotInput(bot) });
      expect(gone.message).toMatch(/not available/);
    }
    const other = await addToMyAgent(bot, async () => { throw new Error("boom"); });
    expect(other).toMatchObject({ ok: false, reason: "unavailable", message: "boom" });
  });
});

describe("the form", () => {
  const ok = { ...blankBot(), name: "Bot", role: "Triage", instructions: "Do it." };
  it("needs a name, role and instructions", () => {
    expect(Object.keys(validateBot(blankBot())).sort()).toEqual(["instructions", "name", "role"]);
    expect(validateBot(ok)).toEqual({});
  });
  it("checks lengths, model ids and action patterns", () => {
    expect(validateBot({ ...ok, name: "x".repeat(121) }).name).toBeTruthy();
    expect(validateBot({ ...ok, model: "has space" }).model).toBeTruthy();
    expect(validateBot({ ...ok, schedule: "x".repeat(201) }).schedule).toBeTruthy();
    expect(validateBot({ ...ok, actions: "notes.*\nbad action" }).actions).toMatch(/bad action/);
    expect(validateBot({ ...ok, actions: "notes.*, teamboard.task.create.v1\n*" }).actions).toBeUndefined();
  });
  it("round-trips a blueprint through the form", () => {
    const f = formFromBot(bot);
    expect(f.actions).toBe("notes.*\nteamboard.*");
    expect(botInput(f)).toEqual({ name: "Release bot", role: "Release manager", instructions: "Check the board every morning.", defaultMode: "read", recommendedModel: "claude-sonnet-5-5", scheduleHint: "Every weekday at 9:00", allowedActions: ["notes.*", "teamboard.*"], workspaceId: null });
    expect(botInput({ ...ok, model: " ", schedule: "", workspaceId: "ws_1" })).toMatchObject({ recommendedModel: null, scheduleHint: null, allowedActions: [], workspaceId: "ws_1", defaultMode: "ask" });
  });
});

describe("search and wire shape", () => {
  it("filters by name, role, schedule, model and actions", () => {
    const other = { ...bot, id: "b2", name: "Triage", role: "Support", scheduleHint: null, recommendedModel: null, allowedActions: ["inbox.*"] };
    expect(filterBots([bot, other], "").length).toBe(2);
    expect(filterBots([bot, other], "release").map((b) => b.id)).toEqual(["bot_1"]);
    expect(filterBots([bot, other], "INBOX").map((b) => b.id)).toEqual(["b2"]);
    expect(filterBots([bot, other], "weekday").map((b) => b.id)).toEqual(["bot_1"]);
    expect(filterBots([bot, other], "zzz")).toEqual([]);
  });
  it("normalises a sparse bot", () => {
    const b = normBot({ id: "x", name: "N" });
    expect(b).toMatchObject({ workspaceId: null, recommendedModel: null, scheduleHint: null, allowedActions: [], defaultMode: "ask" });
  });
});
