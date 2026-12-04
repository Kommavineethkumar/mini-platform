// What a bot made from a template starts with: every blueprint and every archetype carries a tagline, the bot's
// first words and a few things to ask it, inside the limits, and the bot made from it keeps them. No template
// names a look: a bot's artwork comes from its own id, so two bots from one template never look the same.
import { describe, expect, it } from "vitest";
import { BOT_LIMITS, parseBotIdentity } from "../src/core/bot-limits";
import { archetypePack, BOT_ARCHETYPES, importBotPack } from "../src/core/bot-pack";
import type { BotIdentity } from "../src/core/types";
import { ALL_BLUEPRINTS, botExtras } from "../src/ui/bot";

const templates: { from: string; identity: BotIdentity | undefined }[] = [
  ...ALL_BLUEPRINTS.filter((b) => b.id !== "custom").map((b) => ({ from: `blueprint ${b.id}`, identity: b.identity })),
  ...BOT_ARCHETYPES.map((a) => ({ from: `archetype ${a.slug}`, identity: a.identity })),
];

function ids() {
  let n = 0;
  return (prefix: string) => `${prefix}_${++n}`;
}

describe("the identity a template gives its bot", () => {
  it("is there for every blueprint and every archetype, and absent for Custom", () => {
    expect(templates).toHaveLength(ALL_BLUEPRINTS.length - 1 + BOT_ARCHETYPES.length);
    for (const t of templates) {
      expect(t.identity?.tagline, t.from).toBeTruthy();
      expect(t.identity?.greeting, t.from).toBeTruthy();
      expect(t.identity?.starters?.length ?? 0, t.from).toBeGreaterThanOrEqual(2);
    }
    expect(ALL_BLUEPRINTS.find((b) => b.id === "custom")?.identity).toBeUndefined();
  });

  it("is inside the limits, so saving it changes nothing", () => {
    for (const t of templates) {
      const parsed = parseBotIdentity(t.identity);
      expect(parsed, t.from).toEqual({ ok: true, value: t.identity });
      expect(t.identity?.starters?.length ?? 0, t.from).toBeLessThanOrEqual(BOT_LIMITS.starters);
    }
  });

  it("names no look and no picture: the artwork comes from the bot's own id", () => {
    for (const t of templates) expect(t.identity?.look, t.from).toBeUndefined();
  });

  it("follows the house rules for copy: no exclamation marks, no emoji, no starter said twice", () => {
    for (const t of templates) {
      const lines = [t.identity?.tagline ?? "", t.identity?.about ?? "", t.identity?.greeting ?? "", ...(t.identity?.starters ?? [])];
      for (const line of lines) {
        expect(line, t.from).not.toContain("!");
        expect(/\p{Extended_Pictographic}/u.test(line), `${t.from}: ${line}`).toBe(false);
      }
      expect(new Set(t.identity?.starters).size, t.from).toBe(t.identity?.starters?.length);
      // A tagline is a line under the name, not a sentence.
      expect(t.identity?.tagline?.endsWith("."), t.from).toBe(false);
    }
  });

  it("differs from one template to the next", () => {
    const blueprints = ALL_BLUEPRINTS.filter((b) => b.id !== "custom").map((b) => b.identity?.tagline);
    expect(new Set(blueprints).size).toBe(blueprints.length);
    const archetypes = BOT_ARCHETYPES.map((a) => a.identity?.tagline);
    expect(new Set(archetypes).size).toBe(archetypes.length);
  });
});

describe("a bot made from a template", () => {
  it("keeps a blueprint's identity as its own", () => {
    for (const b of ALL_BLUEPRINTS) {
      const fields = botExtras({ mode: b.mode, scopes: b.scopes, ...(b.identity ? { identity: b.identity } : {}) });
      expect(fields.botIdentity, b.id).toEqual(b.identity);
    }
  });

  it("keeps an archetype's identity as its own", () => {
    for (const a of BOT_ARCHETYPES) {
      const r = importBotPack(archetypePack(a.slug, 1), { existing: [], newId: ids(), now: 1 });
      if (!r.ok) throw new Error(r.errors.join("; "));
      expect(r.plan[0]?.identity, a.slug).toBe(true);
      expect(r.conversations[0]?.botIdentity, a.slug).toEqual(a.identity);
    }
  });
});
