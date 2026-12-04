// A team bot's identity limits are the shared ones every bot is held to (sdk/types/bot.ts), and the Portal server, which
// cannot import them, refuses at the same numbers.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BOT_HUES, BOT_IDENTITY_LIMITS } from "@mini/types";
import { TEAM_BOT_IDENTITY } from "./bots";

describe("the team bot identity limits", () => {
  it("are the shared ones, not a copy", () => {
    expect(TEAM_BOT_IDENTITY).toEqual({ tagline: BOT_IDENTITY_LIMITS.tagline, lookSeed: BOT_IDENTITY_LIMITS.lookSeed });
  });
  it("are the ones the Portal server refuses at", () => {
    const rust = readFileSync(new URL("../../../crates/mini-portal/src/service/bots.rs", import.meta.url), "utf8");
    const num = (name: string) => Number(new RegExp(`pub const ${name}: \\w+ = (\\d+);`).exec(rust)?.[1]);
    expect(num("MAX_TAGLINE")).toBe(BOT_IDENTITY_LIMITS.tagline);
    expect(num("MAX_LOOK_SEED")).toBe(BOT_IDENTITY_LIMITS.lookSeed);
    expect(num("HUES")).toBe(BOT_HUES);
  });
});
