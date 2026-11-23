// Duplicate a bot: a second bot with the first one's settings and face under a name of its own. It starts with an empty
// chat and no memory, and its triggers come switched off under new ids, so nothing fires twice until someone says so.
import { describe, expect, it } from "vitest";
import { duplicateBotPack, exportBotPack, importBotPack } from "../src/core/bot-pack";
import { K } from "../src/core/store";
import type { BotTrigger, Conversation } from "../src/core/types";
import { botAvatarOf } from "../src/ui/bot";
import { duplicateBot } from "../src/ui/bots/actions";
import { Controller } from "../src/ui/controller";

type CasArg = { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } };

function stub() {
  const kv = new Map<string, unknown>();
  const mini = {
    context: { workspace: "local:w" },
    settings: {},
    on: () => () => undefined,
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

const TRIGGER: BotTrigger = { id: "trg_daily", kind: "schedule", label: "Daily digest", enabled: true, scheduleHint: "every day at 9", lastFiredAt: 5, lastStatus: "done", fireCount: 3, lastFireId: "fire_1" };

const bot = (extra: Partial<Conversation> = {}): Conversation => ({
  id: "conv_orig", title: "Inbox Helper", titleSet: true, bot: true, createdAt: 1, updatedAt: 1, items: [], history: [],
  botRole: "Triage", botInstructions: "Sort the mail.", botTriggers: [TRIGGER], ...extra,
});

const fresh = (p: string) => `${p}_new`;
const only = (c: Conversation, taken: string[] = [c.title]) => duplicateBotPack(c, taken, fresh).bots[0];

describe("duplicateBotPack", () => {
  it("names the copy after the bot, and counts up past names already taken", () => {
    expect(only(bot())?.title).toBe("Inbox Helper copy");
    expect(only(bot(), ["Inbox Helper", "inbox helper COPY"])?.title).toBe("Inbox Helper copy 2");
    expect(only(bot(), ["Inbox Helper", "Inbox Helper copy", "Inbox Helper copy 2"])?.title).toBe("Inbox Helper copy 3");
  });

  it("keeps a long name inside the length a bot's name may have", () => {
    const title = only(bot({ title: "x".repeat(80) }))?.title ?? "";
    expect(title.length).toBeLessThanOrEqual(80);
    expect(title.endsWith(" copy")).toBe(true);
  });

  it("carries the settings, with every trigger switched off under an id of its own and without its counters", () => {
    const spec = only(bot());
    expect(spec).toMatchObject({ role: "Triage", instructions: "Sort the mail." });
    expect(spec?.triggers).toEqual([{ id: "trg_new", kind: "schedule", label: "Daily digest", enabled: false, scheduleHint: "every day at 9" }]);
  });

  it("an exported pack carries none of a trigger's run history either", () => {
    expect(exportBotPack([bot()]).bots[0]?.triggers).toEqual([{ id: "trg_daily", kind: "schedule", label: "Daily digest", enabled: true, scheduleHint: "every day at 9" }]);
  });

  it("keeps the face: the look the bot had, and its id as the seed when it never chose one", () => {
    expect(only(bot({ botIdentity: { tagline: "Reads mail", look: { seed: "s1", hue: 210 } } }))?.identity).toEqual({ tagline: "Reads mail", look: { seed: "s1", hue: 210 } });
    expect(only(bot())?.identity).toEqual({ look: { seed: "conv_orig" } });
    expect(only(bot({ botIdentity: { tagline: "Reads mail" } }))?.identity).toEqual({ tagline: "Reads mail", look: { seed: "conv_orig" } });
  });

  it("is a pack the import takes as a new bot", () => {
    const original = bot();
    const result = importBotPack(duplicateBotPack(original, [original.title], fresh), { existing: [original], newId: fresh });
    expect(result.ok && result.plan.map((p) => p.action)).toEqual(["create"]);
  });

  it("refuses a chat that is not a bot", () => {
    expect(() => duplicateBotPack({ ...bot(), bot: false }, [], fresh)).toThrow("Only a bot can be duplicated.");
  });
});

describe("duplicateBot", () => {
  async function withBot(extra: Partial<Conversation> = {}) {
    const { c, s } = await controller();
    const original = bot({ items: [{ kind: "user", id: "u1", text: "hello" }] as Conversation["items"], ...extra });
    await c.store.saveConversation(original);
    c.set({ convs: await c.store.listConversations() });
    return { c, s, original };
  }

  it("makes a second bot with the same settings, an empty chat, and its triggers off under new ids", async () => {
    const { c, original } = await withBot({ botIdentity: { tagline: "Reads mail", look: { seed: "s1", hue: 210 } } });
    const id = await duplicateBot(c, original.id);
    expect(id).not.toBe(original.id);
    const copy = await c.store.getConversation(id);
    expect(copy).toMatchObject({ bot: true, title: "Inbox Helper copy", botRole: "Triage", botInstructions: "Sort the mail.", items: [], history: [] });
    expect(copy?.botIdentity).toEqual({ tagline: "Reads mail", look: { seed: "s1", hue: 210 } });
    expect(copy?.botTriggers).toHaveLength(1);
    expect(copy?.botTriggers?.[0]).toMatchObject({ kind: "schedule", label: "Daily digest", enabled: false });
    expect(copy?.botTriggers?.[0]?.id).not.toBe("trg_daily");
    expect(copy?.botTriggers?.[0]?.fireCount).toBeUndefined();
    // the original is as it was, and the list shows both
    expect((await c.store.getConversation(original.id))?.botTriggers).toEqual([TRIGGER]);
    expect(c.state.convs.filter((x) => x.bot).map((x) => x.title).sort()).toEqual(["Inbox Helper", "Inbox Helper copy"]);
  });

  it("draws the copy with the face the original had before it chose one", async () => {
    const { c, original } = await withBot();
    const id = await duplicateBot(c, original.id);
    const view = { sessions: {}, runs: {}, botPictures: {} };
    const face = (convId: string) => botAvatarOf(view, c.state.convs.find((x) => x.id === convId) as never);
    expect(face(id).seed).toBe(face(original.id).seed);
  });

  it("gives the copy the original's picture, under the copy's own key", async () => {
    const { c, s, original } = await withBot({ botIdentity: { look: { seed: "s1", picture: true } } });
    const src = "data:image/webp;base64,AAAA";
    s.kv.set(K.botPicture(original.id), src);
    const id = await duplicateBot(c, original.id);
    expect(s.kv.get(K.botPicture(id))).toBe(src);
    expect((await c.store.getConversation(id))?.botIdentity?.look?.picture).toBe(true);
    expect(c.state.botPictures[id]).toEqual({ src });
    // deleting the copy later cannot touch the original's picture
    expect(s.kv.get(K.botPicture(original.id))).toBe(src);
  });

  it("does not say the copy has a picture when the original's is missing or is not one", async () => {
    const { c, s, original } = await withBot({ botIdentity: { look: { seed: "s1", picture: true } } });
    s.kv.set(K.botPicture(original.id), "javascript:alert(1)");
    const id = await duplicateBot(c, original.id);
    expect(s.kv.has(K.botPicture(id))).toBe(false);
    expect((await c.store.getConversation(id))?.botIdentity?.look?.picture).toBeUndefined();
  });

  it("carries none of the original's memory", async () => {
    const { c, s, original } = await withBot();
    s.kv.set(K.botMem(original.id), { keys: { seen: { value: 3, updatedAt: 1 } } });
    s.kv.set(K.botState(original.id), { seen: 3 });
    const id = await duplicateBot(c, original.id);
    expect(s.kv.has(K.botMem(id))).toBe(false);
    expect(s.kv.has(K.botState(id))).toBe(false);
  });

  it("refuses a chat that is not a bot, and one that is gone", async () => {
    const { c } = await controller();
    await c.store.saveConversation({ ...bot(), id: "conv_plain", bot: false });
    await expect(duplicateBot(c, "conv_plain")).rejects.toThrow("Only a bot can be duplicated.");
    await expect(duplicateBot(c, "conv_missing")).rejects.toThrow("Only a bot can be duplicated.");
  });
});
