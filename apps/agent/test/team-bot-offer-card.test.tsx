// @vitest-environment happy-dom
// Suggesting a team's published bot on the card that offers a bot: what is asked of the portal and when, what a failed or slow
// answer does (nothing), and that a bot exists only after the person's press. Real Controller, stub Mini.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation, Run } from "../src/core/types";
import { BotsHome } from "../src/ui/bots/Home";
import { SkillOfferCard } from "../src/ui/Composer";
import { Controller } from "../src/ui/controller";
import { TEAM_LOOK_MS } from "../src/ui/controllerTeamBots";

const root = document.createElement("div");
document.body.append(root);
const controllers: Controller[] = [];
beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); });
afterEach(async () => { await act(() => { render(null, root); }); for (const c of controllers.splice(0)) c.dispose(); vi.useRealTimers(); });

const PROMPT = "Summarize the new support mail";
const SECRET = "Read the support inbox and list what is new.";
const team = { id: "bot_1", name: "Support digest", role: "Summarize new support mail", instructions: SECRET, defaultMode: "ask", recommendedModel: null, scheduleHint: null, allowedActions: ["notes.create.v1"], createdByUser: { id: "u", name: "Aiko <b>Tanaka</b>" }, tagline: "" };

interface Portal { portals?: unknown[]; shared?: boolean; bots?: unknown; hold?: Promise<void>; context?: Record<string, string> }
/** A Mini whose host answers `portals` on `/status` and whose portal answers for one organisation. Every request is kept. */
function start(o: Portal = {}) {
  const asked: string[] = [], calls: [string, unknown][] = [], models: unknown[] = [], kv = new Map<string, unknown>();
  const mini = {
    context: o.context ?? { workspace: "local:w" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
    model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
    cap: async (cap: string, op: string, arg: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        if (JSON.stringify(kv.get(arg.key)) !== JSON.stringify(arg.expected.present ? arg.expected.value : undefined)) return { swapped: false };
        if (arg.replacement.present) kv.set(arg.key, structuredClone(arg.replacement.value)); else kv.delete(arg.key);
        return { swapped: true };
      }
      return cap === "skills.write" && op === "check" ? { ok: true } : { actions: [], skills: [] };
    },
    capStream: async function* (_c: string, _op: string, req: unknown) { models.push(structuredClone(req)); yield { type: "text", text: "Sure." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView: vi.fn() },
    invoke: async () => ({ status: "ok", output: {} }),
    request: vi.fn(async (_m: string, path: string) => { asked.push(path); return { portals: o.portals ?? [{ id: "acct_1", status: "online" }] }; }),
    portal: { request: async (account: string, method: string, path: string) => {
      asked.push(`${account} ${method} ${path}`);
      await o.hold;
      if (path === "/me") return { user: { id: "me" }, orgs: [{ id: "org_1", name: "Halcyon Works" }] };
      if (path === "/orgs/org_1") return { org: { id: "org_1", sharedBots: o.shared ?? true } };
      if (o.bots instanceof Error) throw o.bots;
      return { bots: o.bots ?? [team], canPublish: false };
    } },
    call: vi.fn(async (action: string, input: { title: string; botInstructions: string }): Promise<unknown> => {
      calls.push([action, input]);
      await c.store.saveConversation({ id: "bot_new", bot: true, title: input.title, titleSet: true, botInstructions: input.botInstructions, createdAt: 1, updatedAt: 1, items: [], history: [] });
      return { conversationId: "bot_new" };
    }),
  };
  const c: Controller = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: mini.context } as never);
  controllers.push(c);
  /** Three runs of the task on three mornings, and the offer the loop sends for them. */
  const offer = async () => {
    if (!c.state.conv) c.set({ conv: { id: "a", title: "x", createdAt: 1, updatedAt: 1, items: [], history: [] } as Conversation });
    const conv = c.state.conv?.id ?? "a";
    for (const [i, day] of [3, 2, 1].entries()) {
      await c.store.saveRun({ id: `r${i}`, conversationId: conv, title: PROMPT, prompt: PROMPT, status: "done", startedAt: new Date(2026, 5, day, 9, 5).getTime(), endedAt: 2, mode: "ask", research: false, maxSteps: 25, steps: [], segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui" } as unknown as Run);
    }
    (c as unknown as { onEvent(e: unknown): void }).onEvent({ type: "settled", conversationId: conv, runId: "r0", status: "done", skillOffer: { hintId: "h", title: PROMPT, count: 3, runIds: ["r0", "r1", "r2"] } });
    await vi.waitFor(() => expect(c.state.skillOffer).toBeDefined());
  };
  const found = () => vi.waitFor(() => expect(c.state.skillOffer?.team).toBeDefined());
  return { c, mini, asked, calls, models, offer, found };
}
/** Long enough for every answer that is coming to have come. */
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
const show = (c: Controller) => act(async () => { render(<SkillOfferCard c={c} s={c.state} />, root); });
const button = (t: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === t);
const press = (t: string) => act(async () => { const b = button(t); if (!b) throw new Error(`No button ${t}`); b.click(); });

describe("asking the portal", () => {
  it("asks nothing at the start, and nothing of a portal while nobody is signed in", async () => {
    const idle = start();
    await idle.c.load({ openLast: false });
    await settle();
    expect(idle.asked).toEqual([]);

    // Mini's own portal for personal workspaces is no team, and an account that is signed out or offline is not asked.
    const out = start({ portals: [{ id: "acct_personal", status: "online" }, { id: "acct_2", status: "signed_out" }] });
    await out.offer();
    await settle();
    expect(out.asked).toEqual(["/api/v1/status"]);
    expect(out.c.state.skillOffer?.bot?.kind).toBe("new");
  });

  it("asks once for an offer, and says nothing about the work", async () => {
    const t = start();
    await t.offer();
    await t.found();
    expect(t.asked).toEqual(["/api/v1/status", "acct_1 GET /me", "acct_1 GET /orgs/org_1", "acct_1 GET /orgs/org_1/bots"]);
    expect(t.calls).toEqual([]);
  });

  it("asks nothing when no new bot is on offer", async () => {
    const t = start();
    await t.c.store.saveConversation({ id: "own", bot: true, title: "Support mail", botRole: "Summarize new support mail", createdAt: 1, updatedAt: 1, items: [], history: [] } as Conversation);
    t.c.set({ convs: await t.c.store.listConversations() });
    await t.offer();
    await settle();
    expect(t.c.state.skillOffer?.bot).toMatchObject({ kind: "existing", id: "own" });
    expect(t.asked).toEqual([]);
  });

  it("never names a bot of an organisation that does not share bots, and does not read its list", async () => {
    const t = start({ shared: false });
    await t.offer();
    await settle();
    expect(t.asked).not.toContain("acct_1 GET /orgs/org_1/bots");
    expect(t.c.state.skillOffer?.team).toBeUndefined();
  });

  it("names only what the portal lists for this person", async () => {
    const t = start({ bots: [] });
    await t.offer();
    await settle();
    expect(t.c.state.skillOffer).toMatchObject({ phase: "offer", bot: { kind: "new" } });
    expect(t.c.state.skillOffer?.team).toBeUndefined();
  });
});

describe("an answer that does not come", () => {
  it("leaves today's offer when the portal refuses", async () => {
    const t = start({ bots: Object.assign(new Error("Not a member."), { code: "forbidden" }) });
    await t.offer();
    await settle();
    expect(t.c.state.skillOffer).toMatchObject({ phase: "offer", bot: { kind: "new" } });
    expect(t.c.state.skillOffer?.team).toBeUndefined();
  });

  it("never holds the card back, and is ignored when it is late", async () => {
    let answer = () => {};
    const t = start({ hold: new Promise((r) => { answer = r; }) });
    await t.offer(); // up, with the portal still silent
    await settle();
    expect(t.asked).toContain("acct_1 GET /me");
    vi.advanceTimersByTime(TEAM_LOOK_MS + 1);
    answer();
    await settle();
    expect(t.c.state.skillOffer?.team).toBeUndefined();
    expect(t.asked).toHaveLength(2); // and nothing more is asked
  });

  it("does not change a card the person already moved on from", async () => {
    let answer = () => {};
    const t = start({ hold: new Promise((r) => { answer = r; }) });
    await t.offer();
    t.c.meetBot();
    answer();
    await settle();
    expect(t.c.state.skillOffer).toMatchObject({ phase: "meet", bot: { kind: "new" } });
    expect(t.c.state.skillOffer?.team).toBeUndefined();
  });
});

describe("the introduction", () => {
  const met = async (o: Portal = {}) => {
    const t = start(o);
    await t.offer();
    await t.found();
    return t;
  };

  it("names the bot and its publisher as text, says what it may use, and adds nothing", async () => {
    const t = await met();
    await show(t.c);
    expect(root.textContent).toContain("Halcyon Works has one: Support digest.");
    await press("Meet the bot");
    await show(t.c);
    expect(root.textContent).toContain("Published by Aiko <b>Tanaka</b> for Halcyon Works.");
    expect(root.querySelector("b")).toBeNull();
    expect(root.textContent).toContain("What it is for: Summarize new support mail");
    expect(root.querySelector("details textarea")).toMatchObject({ value: SECRET, readOnly: true });
    expect(root.textContent).toContain("only after you turn that on in its chat");
    expect(t.calls).toEqual([]);
  });

  it("keeps the person's place on the button when the team's bot arrives", async () => {
    const t = start();
    await t.offer();
    await act(async () => { render(<SkillOfferCard c={t.c} s={{ ...t.c.state, skillOffer: t.c.state.skillOffer && { ...t.c.state.skillOffer, team: undefined } }} />, root); });
    const meet = button("Meet the bot");
    meet?.focus();
    await t.found();
    await show(t.c);
    expect(document.activeElement).toBe(meet);
  });

  it("adds it on the press, once, through the Portal's action, with its schedule only suggested", async () => {
    const t = await met();
    t.c.meetBot();
    await show(t.c);
    await press("Add this bot");
    await vi.waitFor(() => expect(t.c.state.conv?.id).toBe("bot_new"));
    expect(t.calls).toEqual([["agent.bot.create.v1", { title: "Support digest", botRole: team.role, botInstructions: SECRET, botMode: "ask", botAllowedActions: ["notes.create.v1"] }]]);
    expect(t.c.state.skillOffer).toBeUndefined();
    expect(t.c.state.botSuggestion).toEqual({ convId: "bot_new", when: "Every weekday at 09:00", prompt: PROMPT });
    expect(t.c.state.conv?.botTriggers).toBeUndefined();
  });

  it("keeps the card with the reason when it is refused", async () => {
    const t = await met();
    t.mini.call.mockRejectedValueOnce(new Error("A rule blocks this."));
    t.c.meetBot();
    await show(t.c);
    await press("Add this bot");
    await vi.waitFor(() => expect(t.c.state.skillOffer).toMatchObject({ phase: "meet", error: "Could not add this bot: A rule blocks this." }));
    await show(t.c);
    expect(root.querySelector("[role=alert]")?.textContent).toContain("A rule blocks this.");
  });

  it("lets the person make their own, go back, or say not now", async () => {
    const t = await met();
    t.c.meetBot();
    await show(t.c);
    await act(async () => { button("Add this bot")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(t.c.state.skillOffer).toMatchObject({ phase: "offer", team: { bot: { id: "bot_1" } } });
    t.c.meetBot();
    await show(t.c);
    button("Make my own instead")?.focus();
    await press("Make my own instead");
    await show(t.c);
    expect(root.textContent).toContain("Hello. I could do this for you every weekday at 09:00.");
    expect(document.activeElement).toBe(root.querySelector("input"));
    await press("Not now");
    expect(t.c.state.skillOffer).toBeUndefined();
    expect(t.calls).toEqual([]);
  });

  it("offers the copy they already have as theirs", async () => {
    const t = start();
    await t.c.store.saveConversation({ id: "mine", bot: true, title: "Mina", botInstructions: SECRET, createdAt: 1, updatedAt: 1, items: [], history: [] } as Conversation);
    t.c.set({ convs: await t.c.store.listConversations() });
    await t.offer();
    await vi.waitFor(() => expect(t.c.state.skillOffer?.bot).toMatchObject({ kind: "existing", id: "mine", name: "Mina" }));
    await show(t.c);
    expect(button("Ask Mina")).toBeTruthy();
    expect(button("Meet the bot")).toBeUndefined();
  });

  it("puts none of its text in a model prompt before it is added", async () => {
    const t = start();
    await t.c.load({ openLast: false });
    await t.c.send("Hello there", { literal: true });
    await t.c.session.idle();
    await t.offer();
    await t.found();
    t.models.length = 0;
    await t.c.acceptSkillOffer(); // writes the skill with a model, with the team's bot on the card
    await t.c.send("What should I do next?", { literal: true });
    await t.c.session.idle();
    expect(t.models.length).toBe(2);
    for (const word of [SECRET, "Support digest", "Halcyon", "Tanaka"]) expect(JSON.stringify(t.models)).not.toContain(word);
  });
});

describe("the Bots page", () => {
  const page = async (scope: unknown) => {
    const t = start();
    Object.assign(t.mini, { collab: { scope: () => scope } });
    await act(async () => { render(<BotsHome c={t.c} s={t.c.state} onOpen={() => {}} onNew={() => {}} />, root); });
    await act(settle);
    return t;
  };

  it("leads to the Portal's Team bots in a team workspace, and reads nothing itself", async () => {
    const t = await page({ kind: "workspace", account: "acct_1", orgId: "org_1", workspaceId: "acct_1/ws_1", self: { id: "me" } });
    await press("See the bots your team publishes");
    expect(t.mini.ui.openView).toHaveBeenCalledWith(expect.objectContaining({ app: "dev.mini.portal", params: { section: "teambots", account: "acct_1", org: "org_1", workspace: "ws_1" } }));
    expect(t.asked).toEqual([]);
  });

  it("shows no such way in a personal workspace", async () => {
    await page({ kind: "personal" });
    expect(root.textContent).toContain("Start from a template");
    expect(button("See the bots your team publishes")).toBeUndefined();
  });
});
