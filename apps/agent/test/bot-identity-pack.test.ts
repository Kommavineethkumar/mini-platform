// A bot's identity in a `.bot.json` pack: it travels with the bot, the picture never does, a pack made before bots had
// an identity still imports and leaves a local identity alone, and one over its limits stops the import.
import { describe, expect, it } from "vitest";
import { BOT_LIMITS } from "../src/core/bot-limits";
import { applyImportedBot, exportBotPack, importBotPack } from "../src/core/bot-pack";
import type { BotIdentity, Conversation } from "../src/core/types";

const IDENTITY: BotIdentity = {
  tagline: "Reads your pull requests",
  about: "Careful and blunt.",
  greeting: "Paste a diff.",
  starters: ["Review my last commit", "What should I test?"],
  look: { seed: "s1", hue: 210, glyph: "R" },
};

const bot = (id: string, patch: Partial<Conversation> = {}): Conversation => ({ id, title: "Reviewer", bot: true, createdAt: 1, updatedAt: 1, items: [], history: [], ...patch });

function ids() {
  let n = 0;
  return (prefix: string) => `${prefix}_${++n}`;
}

function imported(raw: unknown, existing: Conversation[] = []) {
  const r = importBotPack(raw, { existing, newId: ids(), now: 9 });
  if (!r.ok) throw new Error(r.errors.join("; "));
  return r;
}

describe("a bot's identity when it is exported", () => {
  it("travels with the bot", () => {
    expect(exportBotPack([bot("bot_a", { botIdentity: IDENTITY })], { now: 1 }).bots[0]?.identity).toEqual(IDENTITY);
  });

  it("leaves the picture behind, and the look with it when the picture was all it held", () => {
    const withPicture = exportBotPack([bot("bot_a", { botIdentity: { ...IDENTITY, look: { ...IDENTITY.look, picture: true } } })], { now: 1 });
    expect(withPicture.bots[0]?.identity).toEqual(IDENTITY);
    const onlyPicture = exportBotPack([bot("bot_a", { botIdentity: { tagline: "Terse", look: { picture: true } } })], { now: 1 });
    expect(onlyPicture.bots[0]?.identity).toEqual({ tagline: "Terse" });
    const nothingElse = exportBotPack([bot("bot_a", { botIdentity: { look: { picture: true } } })], { now: 1 });
    expect("identity" in (nothingElse.bots[0] ?? {})).toBe(false);
  });

  it("is absent for a bot that has none", () => {
    expect("identity" in (exportBotPack([bot("bot_a")], { now: 1 }).bots[0] ?? {})).toBe(false);
  });

  it("does not hand the pack the stored object itself", () => {
    const stored = bot("bot_a", { botIdentity: IDENTITY });
    const pack = exportBotPack([stored], { now: 1 });
    expect(pack.bots[0]?.identity).not.toBe(stored.botIdentity);
    expect(pack.bots[0]?.identity?.starters).not.toBe(stored.botIdentity?.starters);
  });
});

describe("a bot's identity when a pack is imported", () => {
  const pack = (identity?: unknown) => ({ schema: "mini.bot-pack/v2", exportedAt: 1, bots: [{ slug: "reviewer", title: "Reviewer", ...(identity === undefined ? {} : { identity }) }] });

  it("is given to a new bot", () => {
    expect(imported(pack(IDENTITY)).conversations[0]?.botIdentity).toEqual(IDENTITY);
  });

  it("comes back the same from an export", () => {
    const out = exportBotPack([bot("bot_a", { botIdentity: IDENTITY })], { now: 1 });
    expect(imported(JSON.stringify(out)).conversations[0]?.botIdentity).toEqual(IDENTITY);
  });

  it("gives a new bot none when the pack was made before bots had one", () => {
    expect("botIdentity" in (imported(pack()).conversations[0] ?? {})).toBe(false);
  });

  it("never says a picture is stored because the pack said so", () => {
    const r = imported(pack({ ...IDENTITY, look: { ...IDENTITY.look, picture: true } }));
    expect(r.conversations[0]?.botIdentity).toEqual(IDENTITY);
  });

  it("replaces an existing bot's identity whole", () => {
    const local = bot("bot_old", { botIdentity: { tagline: "Old line", about: "Old about", look: { seed: "old" } } });
    const r = imported(pack({ tagline: "New line", look: { hue: 12 } }), [local]);
    expect(r.plan[0]).toMatchObject({ action: "update", botId: "bot_old" });
    expect(r.conversations[0]?.botIdentity).toEqual({ tagline: "New line", look: { hue: 12 } });
  });

  it("keeps the picture an existing bot already has", () => {
    const local = bot("bot_old", { botIdentity: { tagline: "Old line", look: { seed: "old", picture: true } } });
    expect(imported(pack({ tagline: "New line" }), [local]).conversations[0]?.botIdentity).toEqual({ tagline: "New line", look: { picture: true } });
    expect(imported(pack(IDENTITY), [local]).conversations[0]?.botIdentity).toEqual({ ...IDENTITY, look: { ...IDENTITY.look, picture: true } });
  });

  it("leaves an existing bot's identity alone when the pack carries none", () => {
    const local = bot("bot_old", { botIdentity: IDENTITY, botRole: "Old role" });
    const r = imported({ schema: "mini.bot-pack/v2", exportedAt: 1, bots: [{ slug: "reviewer", title: "Reviewer", role: "New role" }] }, [local]);
    expect(r.conversations[0]?.botRole).toBe("New role");
    expect(r.conversations[0]?.botIdentity).toEqual(IDENTITY);
  });

  it("leaves an existing bot's identity alone when the pack's is empty", () => {
    const local = bot("bot_old", { botIdentity: IDENTITY });
    expect(imported(pack({ tagline: "  ", starters: [] }), [local]).conversations[0]?.botIdentity).toEqual(IDENTITY);
  });

  it("stops the import when the identity is over its limits, naming the bot and the part", () => {
    const r = importBotPack(pack({ tagline: "x".repeat(BOT_LIMITS.tagline + 1) }), { existing: [], newId: ids() });
    expect(r).toMatchObject({ ok: false, errors: [expect.stringMatching(/Reviewer.*identity\.tagline/)] });
    const shape = importBotPack(pack(["Reads your pull requests"]), { existing: [], newId: ids() });
    expect(shape).toMatchObject({ ok: false, errors: [expect.stringMatching(/Reviewer.*identity must be an object/)] });
  });

  it("does not hand the bot the pack's own object", () => {
    const raw = pack(IDENTITY);
    const r = imported(raw);
    expect(r.conversations[0]?.botIdentity).not.toBe(raw.bots[0]?.identity);
  });
});

describe("an import written onto a bot's record as it is stored now", () => {
  const pack = (identity?: unknown) => ({ schema: "mini.bot-pack/v2", exportedAt: 1, bots: [{ slug: "reviewer", title: "Reviewer v2", role: "New role", ...(identity === undefined ? {} : { identity }) }] });
  const planned = (raw: unknown, snapshot: Conversation) => {
    const r = imported(raw, [snapshot]);
    const conv = r.conversations[0];
    const entry = r.plan[0];
    if (!conv || !entry) throw new Error("nothing planned");
    return { conv, entry };
  };

  it("says in the plan whether the pack carries an identity", () => {
    const snapshot = bot("bot_old", { botIdentity: IDENTITY });
    expect(planned(pack(IDENTITY), snapshot).entry.identity).toBe(true);
    expect("identity" in planned(pack(), snapshot).entry).toBe(false);
    expect("identity" in planned(pack({ tagline: " " }), snapshot).entry).toBe(false);
    expect(imported(pack(IDENTITY)).plan[0]).toMatchObject({ action: "create", identity: true });
  });

  it("replaces what a pack carries, removes what it does not, and takes the pack's title", () => {
    const snapshot = bot("bot_old", { botRole: "Old role", botInstructions: "Old instructions", items: [{ kind: "user", id: "m", text: "hi", at: 1 }] });
    const { conv, entry } = planned(pack(), snapshot);
    const cur = structuredClone(snapshot);
    applyImportedBot(cur, conv, entry, 42);
    expect(cur).toMatchObject({ title: "Reviewer v2", botRole: "New role", updatedAt: 42 });
    expect("botInstructions" in cur).toBe(false);
    expect(cur.items).toHaveLength(1);
  });

  it("replaces the identity whole, keeping a picture the bot was given after the import was planned", () => {
    const snapshot = bot("bot_old", { botIdentity: { tagline: "Old line", about: "Old about" } });
    const { conv, entry } = planned(pack({ tagline: "New line" }), snapshot);
    const cur = bot("bot_old", { botIdentity: { tagline: "Old line", about: "Old about", look: { seed: "old", picture: true } } });
    applyImportedBot(cur, conv, entry, 42);
    expect(cur.botIdentity).toEqual({ tagline: "New line", look: { picture: true } });
  });

  it("does not say a picture is stored when the bot lost it after the import was planned", () => {
    const snapshot = bot("bot_old", { botIdentity: { look: { picture: true } } });
    const { conv, entry } = planned(pack({ tagline: "New line" }), snapshot);
    const cur = bot("bot_old", { botIdentity: { tagline: "Old line" } });
    applyImportedBot(cur, conv, entry, 42);
    expect(cur.botIdentity).toEqual({ tagline: "New line" });
  });

  it("leaves alone an identity edited after the import was planned, when the pack carries none", () => {
    const snapshot = bot("bot_old", { botIdentity: { tagline: "As planned against" } });
    const { conv, entry } = planned(pack(), snapshot);
    const cur = bot("bot_old", { botIdentity: { tagline: "Edited since" } });
    applyImportedBot(cur, conv, entry, 42);
    expect(cur.botIdentity).toEqual({ tagline: "Edited since" });
    const none = bot("bot_old");
    applyImportedBot(none, conv, entry, 42);
    expect("botIdentity" in none).toBe(false);
  });
});
