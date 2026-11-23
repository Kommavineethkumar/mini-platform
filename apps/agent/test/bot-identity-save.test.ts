// A bot's identity through every way a bot is saved and read back from this app: made, edited in Bot Studio, listed,
// reloaded in another view, and kept when a run holding an older copy of the bot is saved over it.
import { describe, expect, it } from "vitest";
import { BOT_CLEARABLE_FIELDS, BOT_LIST_FIELDS, BOT_STUDIO_FIELDS, BOT_TASK_FIELDS } from "../src/core/bot-fields";
import { BOT_LIMITS } from "../src/core/bot-limits";
import { convSummary } from "../src/core/store";
import type { BotIdentity, Conversation } from "../src/core/types";
import { botExtras, configOf } from "../src/ui/bot";
import { Controller } from "../src/ui/controller";

const IDENTITY: BotIdentity = {
  tagline: "Reads your pull requests",
  about: "Careful and blunt.",
  greeting: "Paste a diff.",
  starters: ["Review my last commit", "What should I test?"],
  look: { seed: "s1", hue: 210, glyph: "R" },
};

type Listener = (v: unknown) => void;
type CasArg = { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } };

function stub() {
  const kv = new Map<string, unknown>();
  const listeners = new Map<string, Set<Listener>>();
  const mini = {
    context: { workspace: "local:w" },
    settings: {},
    on(ev: string, cb: Listener) {
      const set = listeners.get(ev) ?? new Set<Listener>();
      listeners.set(ev, set);
      set.add(cb);
      return () => set.delete(cb);
    },
    kv: {
      get: async (k: string) => kv.get(k),
      set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)),
      delete: async (k: string) => void kv.delete(k),
    },
    model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
    cap: async (c: string, op: string, arg: CasArg) => {
      if (c === "storage.kv" && op === "compareExchange") {
        const old = kv.get(arg.key);
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(old) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) kv.set(arg.key, structuredClone(arg.replacement.value)); else kv.delete(arg.key);
        return { swapped: true };
      }
      return c === "actions.invoke" && op === "list" ? { actions: [] } : {};
    },
    capStream: async function* () {
      yield { type: "text", text: "Sure." };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    },
    actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, kv };
}

const INIT = { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never;

async function controller(s = stub()) {
  const c = new Controller(s.mini as never, INIT);
  await c.load({ openLast: false });
  return { c, s };
}

/** The open chat, which the test has just made or opened. */
function openChat(c: Controller): Conversation {
  if (!c.state.conv) throw new Error("no chat is open");
  return c.state.conv;
}

/** The chat list's row for a chat. */
function row(c: Controller, id: string) {
  const found = c.state.convs.find((x) => x.id === id);
  if (!found) throw new Error(`no row for ${id}`);
  return found;
}

describe("where the field table sends a bot's identity", () => {
  it("is saved by Bot Studio, removed by an update that names it empty, and shown in the chat list", () => {
    expect(BOT_STUDIO_FIELDS).toContain("botIdentity");
    expect(BOT_CLEARABLE_FIELDS).toContain("botIdentity");
    expect(BOT_LIST_FIELDS).toContain("botIdentity");
  });

  it("stays with the bot: a mail thread's or a task's chat reads it from its bot instead of holding a copy", () => {
    expect(BOT_TASK_FIELDS).not.toContain("botIdentity");
  });
});

describe("botExtras and configOf", () => {
  it("stores a valid identity and reads the same one back", () => {
    const fields = botExtras({ identity: IDENTITY });
    expect(fields.botIdentity).toEqual(IDENTITY);
    expect(configOf({ id: "b", title: "B", createdAt: 1, updatedAt: 1, items: [], history: [], ...fields }).identity).toEqual(IDENTITY);
  });

  it("refuses an identity over its limits, naming the part", () => {
    expect(() => botExtras({ identity: { tagline: "x".repeat(BOT_LIMITS.tagline + 1) } })).toThrow(/tagline/);
    expect(() => botExtras({ identity: { look: { hue: 400 } } })).toThrow(/hue/);
  });

  it("leaves the identity alone when the config does not name it, and clears it when an edit names it empty", () => {
    expect("botIdentity" in botExtras({ mode: "read" }, true)).toBe(false);
    const cleared = botExtras({ identity: undefined }, true);
    expect("botIdentity" in cleared).toBe(true);
    expect(cleared.botIdentity).toBeUndefined();
    expect("botIdentity" in botExtras({ identity: {} }, true)).toBe(true);
    // making a bot writes no empty identity
    expect("botIdentity" in botExtras({ identity: {} })).toBe(false);
  });

  it("gives the Studio no identity for a bot that has none, and a cut one for a stored identity that is too long", () => {
    expect("identity" in configOf({ id: "b", title: "B", createdAt: 1, updatedAt: 1, items: [], history: [] })).toBe(false);
    const stored = { id: "b", title: "B", createdAt: 1, updatedAt: 1, items: [], history: [], botIdentity: { tagline: "x".repeat(BOT_LIMITS.tagline + 9), look: { hue: "blue" } } } as unknown as Conversation;
    expect(configOf(stored).identity).toEqual({ tagline: "x".repeat(BOT_LIMITS.tagline) });
  });
});

describe("the chat list's row for a bot", () => {
  it("carries the tagline and the look it draws, and leaves the long parts with the bot", () => {
    const summary = convSummary({ id: "b", bot: true, title: "B", createdAt: 1, updatedAt: 1, items: [], history: [], botIdentity: IDENTITY });
    expect(summary.botIdentity).toEqual({ tagline: IDENTITY.tagline, look: IDENTITY.look });
  });

  it("has no identity for a bot without one, or one with nothing the list draws", () => {
    const bare = { id: "b", bot: true, title: "B", createdAt: 1, updatedAt: 1, items: [], history: [] };
    expect("botIdentity" in convSummary(bare)).toBe(false);
    expect("botIdentity" in convSummary({ ...bare, botIdentity: { greeting: "Hello." } })).toBe(false);
  });
});

describe("a bot's identity through the controller", () => {
  it("is saved when the bot is made, shown in the list, and read back by another view", async () => {
    const { c, s } = await controller();
    await c.createBot("Scout", "Reviewer", "Review code.", { identity: IDENTITY });
    const id = openChat(c).id;
    expect(openChat(c).botIdentity).toEqual(IDENTITY);
    expect(row(c, id).botIdentity).toEqual({ tagline: IDENTITY.tagline, look: IDENTITY.look });

    const other = (await controller(s)).c;
    await other.open(id);
    expect(openChat(other).botIdentity).toEqual(IDENTITY);
    expect(row(other, id).botIdentity).toEqual({ tagline: IDENTITY.tagline, look: IDENTITY.look });
  });

  it("refuses to make a bot with an identity over its limits, and makes nothing", async () => {
    const { c } = await controller();
    await expect(c.createBot("Scout", "Reviewer", "", { identity: { greeting: "x".repeat(BOT_LIMITS.greeting + 1) } })).rejects.toThrow(/greeting/);
    expect(c.state.convs).toHaveLength(0);
  });

  it("is replaced whole by a Studio save that names it, kept by one that does not, and removed by an empty one", async () => {
    const { c, s } = await controller();
    await c.createBot("Scout", "Reviewer", "Review code.", { identity: IDENTITY });
    const id = openChat(c).id;
    const cfg = configOf(c.state.conv);

    const { identity: _identity, ...withoutIdentity } = cfg;
    await c.updateBot(id, { ...withoutIdentity, role: "Critic" });
    expect(openChat(c).botRole).toBe("Critic");
    expect(openChat(c).botIdentity).toEqual(IDENTITY);

    await c.updateBot(id, { ...cfg, identity: { tagline: "Now terse" } });
    expect(openChat(c).botIdentity).toEqual({ tagline: "Now terse" });
    expect(row(c, id).botIdentity).toEqual({ tagline: "Now terse" });

    await c.updateBot(id, { ...cfg, identity: undefined });
    expect(openChat(c).botIdentity).toBeUndefined();
    expect("botIdentity" in row(c, id)).toBe(false);
    // gone from storage, not stored as an empty value
    expect("botIdentity" in (s.kv.get(`conv:${id}`) as Conversation)).toBe(false);
  });

  it("is kept when a run that started before the edit saves its older copy of the bot", async () => {
    const { c } = await controller();
    await c.createBot("Scout", "Reviewer", "Review code.", { identity: { tagline: "Old line" } });
    const id = openChat(c).id;
    const before = structuredClone(openChat(c));
    const event = (conversation: Conversation) => (c as unknown as { onEvent(e: unknown): void }).onEvent({ type: "conversation", conversation });

    await c.updateBot(id, { ...configOf(c.state.conv), identity: IDENTITY });
    event({ ...before, updatedAt: before.updatedAt + 1 });
    expect(openChat(c).botIdentity).toEqual(IDENTITY);
    expect(row(c, id).botIdentity).toEqual({ tagline: IDENTITY.tagline, look: IDENTITY.look });

    // and an identity removed in the Studio is not brought back by that older copy
    await c.updateBot(id, { ...configOf(c.state.conv), identity: undefined });
    event({ ...before, updatedAt: before.updatedAt + 2 });
    expect(openChat(c).botIdentity).toBeUndefined();
    expect("botIdentity" in row(c, id)).toBe(false);
  });
});

describe("a bot's profile, saved from Bot Studio", () => {
  async function scout() {
    const made = await controller();
    await made.c.createBot("Scout", "Reviewer", "Review code.", { identity: IDENTITY, mode: "ask", persona: "skeptical" });
    return { ...made, id: openChat(made.c).id };
  }
  const NEXT: BotIdentity = { tagline: "Reads every diff", greeting: "Show me.", look: { seed: "s2" } };

  it("writes the name and the identity together, and nothing else about the bot", async () => {
    const { c, s, id } = await scout();
    await c.saveBotProfile(id, "  Hawk  ", NEXT);
    expect(openChat(c)).toMatchObject({ title: "Hawk", titleSet: true, botRole: "Reviewer", botInstructions: "Review code.", botMode: "ask", botPersona: "skeptical" });
    // a part that was left out is gone (the about text, the starters, the colour and the mark)
    expect(openChat(c).botIdentity).toEqual(NEXT);
    expect(row(c, id)).toMatchObject({ title: "Hawk", botIdentity: { tagline: NEXT.tagline, look: NEXT.look } });

    const other = (await controller(s)).c;
    await other.open(id);
    expect(openChat(other)).toMatchObject({ title: "Hawk", botIdentity: NEXT });
  });

  it("keeps whether the bot has a picture as its record says, whatever the edit carried", async () => {
    const { c, s, id } = await scout();
    await c.saveBotProfile(id, "Scout", { ...NEXT, look: { seed: "s2", picture: true } });
    expect(openChat(c).botIdentity?.look).toEqual({ seed: "s2" });

    // the record says it has one (as the picture's own action leaves it): an edit that does not mention it keeps it
    const stored = s.kv.get(`conv:${id}`) as Conversation;
    s.kv.set(`conv:${id}`, { ...stored, botIdentity: { ...stored.botIdentity, look: { seed: "s2", picture: true } } });
    await c.saveBotProfile(id, "Scout", { tagline: "Still here", look: { seed: "s3" } });
    expect(openChat(c).botIdentity).toEqual({ tagline: "Still here", look: { seed: "s3", picture: true } });
  });

  it("refuses a name that is empty or too long, and an identity over its limits, and changes nothing", async () => {
    const { c, id } = await scout();
    await expect(c.saveBotProfile(id, "   ", NEXT)).rejects.toThrow(/name/i);
    await expect(c.saveBotProfile(id, "x".repeat(81), NEXT)).rejects.toThrow(/name/i);
    await expect(c.saveBotProfile(id, "Hawk", { tagline: "x".repeat(BOT_LIMITS.tagline + 1) })).rejects.toThrow(/tagline/i);
    expect(openChat(c)).toMatchObject({ title: "Scout", botIdentity: IDENTITY });
  });

  it("is only for a bot", async () => {
    const { c } = await controller();
    const plain: Conversation = { id: "conv_plain", title: "Plain", createdAt: 1, updatedAt: 1, items: [], history: [] };
    await c.store.saveConversation(plain);
    await expect(c.saveBotProfile(plain.id, "Hawk", NEXT)).rejects.toThrow(/bot/i);
    await expect(c.saveBotProfile("conv_gone", "Hawk", NEXT)).rejects.toThrow(/bot/i);
    expect(await c.store.getConversation(plain.id)).toEqual(plain);
  });
});
