// A pack is imported whole or not at all (audit P7): when one bot of it cannot be written, the bots written before it
// are put back as they were, and the person is told which bot stopped it.
import { describe, expect, it } from "vitest";
import { BotImportError, type BotImportWriter, writeBotImport } from "../src/core/bot-import";
import { importBotPack } from "../src/core/bot-pack";
import type { Conversation } from "../src/core/types";

const bot = (id: string, title: string, extra: Partial<Conversation> = {}): Conversation => ({
  id, title, createdAt: 1, updatedAt: 1, items: [], history: [], bot: true, titleSet: true, ...extra,
});

/** A pack of bots by title; a title that is already here plans an update, any other a new bot. */
function planned(titles: readonly string[], existing: Conversation[]) {
  let n = 0;
  const r = importBotPack(
    { schema: "mini.bot-pack/v2", exportedAt: 1, bots: titles.map((title) => ({ slug: title.toLowerCase(), title, role: `${title} from the pack`, identity: { tagline: `${title} tagline` } })) },
    { existing, newId: (prefix) => `${prefix}_new${++n}` },
  );
  if (!r.ok) throw new Error(r.errors.join(" "));
  return r;
}

/** Storage as a map, with the writes that are told to fail. */
function memory(seed: Conversation[], fail: { create?: string; update?: string; remove?: string; restore?: string } = {}) {
  const kv = new Map(seed.map((c) => [c.id, structuredClone(c)]));
  const updates = new Map<string, number>();
  const writer: BotImportWriter = {
    async create(conv) {
      if (conv.title === fail.create) throw new Error("storage is full");
      kv.set(conv.id, structuredClone(conv));
    },
    async update(id, fn) {
      const cur = kv.get(id);
      if (!cur) return undefined;
      const nth = (updates.get(id) ?? 0) + 1;
      updates.set(id, nth);
      if (cur.title === fail.update && nth === 1) throw new Error("This bot has an active or interrupted run.");
      if (id === fail.restore && nth === 2) throw new Error("storage went away");
      const next = structuredClone(cur);
      if (fn(next) === false) return undefined;
      kv.set(id, next);
      return next;
    },
    async remove(id) {
      if (id === fail.remove) throw new Error("storage cannot delete");
      kv.delete(id);
    },
  };
  return { kv, writer };
}

describe("writing a pack import", () => {
  it("writes every bot and says which were made and which were changed", async () => {
    const here = [bot("b_a", "Alpha", { botRole: "Old role" })];
    const { kv, writer } = memory(here);
    const out = await writeBotImport(writer, planned(["Alpha", "Beta"], here), 42);
    expect(out).toEqual({ created: ["bot_new1"], updated: ["b_a"] });
    expect(kv.get("b_a")).toMatchObject({ botRole: "Alpha from the pack", botIdentity: { tagline: "Alpha tagline" }, updatedAt: 42 });
    expect(kv.get("bot_new1")).toMatchObject({ title: "Beta", bot: true, botRole: "Beta from the pack" });
  });

  it("puts a changed bot back as it was when a later bot cannot be written", async () => {
    const alpha = bot("b_a", "Alpha", { botRole: "Old role", botInstructions: "Old words", botIdentity: { tagline: "Old line", look: { hue: 12, picture: true } }, updatedAt: 7 });
    const here = [alpha, bot("b_b", "Beta", { botRole: "Beta as it was" })];
    const { kv, writer } = memory(here, { update: "Beta" });
    const failure = await writeBotImport(writer, planned(["Alpha", "Beta"], here), 42).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(BotImportError);
    expect(failure).toMatchObject({ failed: "Beta", left: [] });
    expect((failure as Error).message).toBe("Nothing was imported. Beta could not be written: This bot has an active or interrupted run.");
    expect(kv.get("b_a")).toEqual(alpha);
    expect(kv.get("b_b")).toEqual(here[1]);
  });

  it("removes the bots it made when a later bot cannot be written", async () => {
    const { kv, writer } = memory([], { create: "Gamma" });
    const failure = await writeBotImport(writer, planned(["Alpha", "Beta", "Gamma"], [])).catch((e: unknown) => e);
    expect(failure).toMatchObject({ failed: "Gamma", left: [] });
    expect([...kv.keys()]).toEqual([]);
  });

  it("keeps what a run wrote to a bot between the import and its undo: only what the import changed goes back", async () => {
    const alpha = bot("b_a", "Alpha", { botRole: "Old role" });
    const here = [alpha, bot("b_b", "Beta")];
    const { kv, writer } = memory(here, { update: "Beta" });
    const base = writer.update;
    writer.update = async (id, fn) => {
      const r = await base(id, fn);
      // a run finishes on Alpha right after the import changed it
      const changed = kv.get("b_a");
      if (id === "b_a" && changed?.botRole === "Alpha from the pack") kv.set("b_a", { ...changed, lastStatus: "done", botHealth: { consecutiveFailures: 0, totalRuns: 1, successRuns: 1, failedRuns: 0 } });
      return r;
    };
    await expect(writeBotImport(writer, planned(["Alpha", "Beta"], here))).rejects.toBeInstanceOf(BotImportError);
    expect(kv.get("b_a")).toEqual({ ...alpha, lastStatus: "done", botHealth: { consecutiveFailures: 0, totalRuns: 1, successRuns: 1, failedRuns: 0 } });
  });

  it("stops when a bot the plan would change is no longer here, and changes nothing", async () => {
    const alpha = bot("b_a", "Alpha", { botRole: "Old role" });
    const plan = planned(["Alpha", "Beta"], [alpha, bot("b_b", "Beta")]);
    const { kv, writer } = memory([alpha]);
    const failure = await writeBotImport(writer, plan).catch((e: unknown) => e);
    expect((failure as Error).message).toBe("Nothing was imported. Beta could not be written: it is no longer here. Preview the pack again.");
    expect(kv.get("b_a")).toEqual(alpha);
  });

  it("names the bots it could not put back, instead of saying nothing was imported", async () => {
    const here = [bot("b_a", "Alpha", { botRole: "Old role" }), bot("b_b", "Beta")];
    const { kv, writer } = memory(here, { update: "Beta", restore: "b_a" });
    const failure = await writeBotImport(writer, planned(["Alpha", "Beta"], here)).catch((e: unknown) => e);
    expect(failure).toMatchObject({ failed: "Beta", left: ["Alpha"] });
    expect((failure as Error).message).toBe("The import stopped. Beta could not be written: This bot has an active or interrupted run. These bots were already imported and could not be put back: Alpha.");
    expect(kv.get("b_a")).toMatchObject({ botRole: "Alpha from the pack" });

    const made = memory([], { create: "Beta", remove: "bot_new1" });
    const second = await writeBotImport(made.writer, planned(["Alpha", "Beta"], [])).catch((e: unknown) => e);
    expect(second).toMatchObject({ failed: "Beta", left: ["Alpha"] });
    expect(made.kv.has("bot_new1")).toBe(true);
  });
});
