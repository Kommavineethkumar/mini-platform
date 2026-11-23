import { describe, expect, it } from "vitest";
import { BOT_IDENTITY_LIMITS, firstGrapheme as sharedFirstGrapheme } from "@mini/types";
import { BOT_LIMITS, clampBotIdentity, firstGrapheme, parseBotIdentity } from "../src/core/bot-limits";

const value = (v: unknown) => {
  const r = parseBotIdentity(v);
  if (!r.ok) throw new Error(r.error);
  return r.value;
};
const error = (v: unknown) => {
  const r = parseBotIdentity(v);
  return r.ok ? undefined : r.error;
};

describe("parseBotIdentity", () => {
  it("reads nothing as no identity", () => {
    expect(value(undefined)).toBeUndefined();
    expect(value(null)).toBeUndefined();
    expect(value({})).toBeUndefined();
    expect(value({ tagline: "   ", starters: [], look: {} })).toBeUndefined();
  });

  it("refuses anything that is not an object", () => {
    expect(error("a tagline")).toMatch(/identity/);
    expect(error(["a"])).toMatch(/identity/);
  });

  it("trims every text and keeps only the fields it knows", () => {
    expect(value({
      tagline: "  Reads your pull requests  ",
      about: " Careful and blunt. ",
      greeting: " Paste a diff. ",
      starters: [" Review my last commit ", "", "Review my last commit", "What should I test?"],
      look: { seed: " s1 ", hue: 210, glyph: "R", picture: true, shape: "star" },
      mood: "sunny",
    })).toEqual({
      tagline: "Reads your pull requests",
      about: "Careful and blunt.",
      greeting: "Paste a diff.",
      starters: ["Review my last commit", "What should I test?"],
      look: { seed: "s1", hue: 210, glyph: "R", picture: true },
    });
  });

  it("names the field that is too long", () => {
    expect(error({ tagline: "x".repeat(BOT_LIMITS.tagline + 1) })).toMatch(/tagline/);
    expect(error({ about: "x".repeat(BOT_LIMITS.about + 1) })).toMatch(/about/);
    expect(error({ greeting: "x".repeat(BOT_LIMITS.greeting + 1) })).toMatch(/greeting/);
    expect(error({ look: { seed: "x".repeat(BOT_LIMITS.lookSeed + 1) } })).toMatch(/seed/);
    expect(value({ tagline: "x".repeat(BOT_LIMITS.tagline) })).toEqual({ tagline: "x".repeat(BOT_LIMITS.tagline) });
  });

  it("holds starters to a short list of short messages", () => {
    expect(error({ starters: "one" })).toMatch(/starters/);
    expect(error({ starters: ["a", "b", "c", "d", "e"] })).toMatch(/starters/);
    expect(error({ starters: ["x".repeat(BOT_LIMITS.starter + 1)] })).toMatch(/starters/);
    expect(error({ starters: [1] })).toMatch(/starters/);
    expect(value({ starters: ["a", "b", "c", "d"] })).toEqual({ starters: ["a", "b", "c", "d"] });
  });

  it("holds the hue to a whole number of degrees", () => {
    expect(value({ look: { hue: 0 } })).toEqual({ look: { hue: 0 } });
    expect(value({ look: { hue: 359 } })).toEqual({ look: { hue: 359 } });
    expect(error({ look: { hue: 360 } })).toMatch(/hue/);
    expect(error({ look: { hue: -1 } })).toMatch(/hue/);
    expect(error({ look: { hue: 12.5 } })).toMatch(/hue/);
    expect(error({ look: { hue: "200" } })).toMatch(/hue/);
  });

  it("takes one character or one emoji as the glyph, however many code points it is made of", () => {
    expect(value({ look: { glyph: "R" } })).toEqual({ look: { glyph: "R" } });
    expect(value({ look: { glyph: "🧑‍🚀" } })).toEqual({ look: { glyph: "🧑‍🚀" } });
    expect(value({ look: { glyph: " é " } })).toEqual({ look: { glyph: "é" } });
    expect(error({ look: { glyph: "RB" } })).toMatch(/glyph/);
    expect(error({ look: { glyph: "🧑‍🚀🧑‍🚀" } })).toMatch(/glyph/);
    expect(error({ look: { glyph: 7 } })).toMatch(/glyph/);
  });

  it("records a picture only when there is one", () => {
    expect(value({ look: { picture: false } })).toBeUndefined();
    expect(error({ look: { picture: "yes" } })).toMatch(/picture/);
    expect(error({ look: "round" })).toMatch(/look/);
  });
});

describe("clampBotIdentity", () => {
  it("cuts what is too long instead of refusing it", () => {
    const got = clampBotIdentity({
      tagline: "x".repeat(BOT_LIMITS.tagline + 40),
      about: 12,
      greeting: " hello ",
      starters: ["a", 2, "b", "c", "d", "e", "y".repeat(BOT_LIMITS.starter + 5)],
      look: { seed: "s".repeat(BOT_LIMITS.lookSeed + 9), hue: 400.7, glyph: "RB", picture: "yes" },
    });
    expect(got).toEqual({
      tagline: "x".repeat(BOT_LIMITS.tagline),
      greeting: "hello",
      starters: ["a", "b", "c", "d"],
      look: { seed: "s".repeat(BOT_LIMITS.lookSeed), hue: 40, glyph: "R" },
    });
  });

  it("reads anything else as no identity", () => {
    expect(clampBotIdentity(undefined)).toBeUndefined();
    expect(clampBotIdentity("x")).toBeUndefined();
    expect(clampBotIdentity({ look: { hue: Number.NaN } })).toBeUndefined();
  });

  it("agrees with the strict reader on what is already within the limits", () => {
    const identity = { tagline: "t", about: "a", greeting: "g", starters: ["s"], look: { seed: "k", hue: 12, glyph: "🦊", picture: true } };
    expect(clampBotIdentity(identity)).toEqual(value(identity));
  });
});

describe("firstGrapheme", () => {
  it("returns one whole character", () => {
    expect(firstGrapheme("")).toBe("");
    expect(firstGrapheme("abc")).toBe("a");
    expect(firstGrapheme("🧑‍🚀x")).toBe("🧑‍🚀");
    expect(firstGrapheme("🇮🇳🇮🇳")).toBe("🇮🇳");
  });
});

describe("the identity limits", () => {
  it("are the shared ones, not a copy", () => {
    const { tagline, about, greeting, starters, starter, lookSeed } = BOT_LIMITS;
    expect({ tagline, about, greeting, starters, starter, lookSeed }).toEqual(BOT_IDENTITY_LIMITS);
  });
  it("read one character the shared way", () => {
    expect(firstGrapheme).toBe(sharedFirstGrapheme);
  });
});
