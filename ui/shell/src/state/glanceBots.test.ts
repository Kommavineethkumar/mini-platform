import { describe, expect, it } from "vitest";
import { botsFrom, GLANCE_BOTS_MAX, readBots } from "./glanceBots";

const bot = (id: string, over: Record<string, unknown> = {}) => ({ id, title: `Bot ${id}`, role: "Does things", enabled: true, paused: false, circuitState: "closed", look: { seed: id }, ...over });

describe("the bots the menu bar can talk to", () => {
  it("keeps the ones that can answer now, by name, line and avatar", () => {
    expect(botsFrom({ bots: [bot("a", { tagline: " Watches invoices ", look: { seed: "s", hue: 20, picture: true } }), bot("b", { paused: true }), bot("c", { enabled: false }), bot("d", { circuitState: "open" }), bot("e", { title: " " })] })).toEqual([
      { id: "a", title: "Bot a", line: "Watches invoices", look: { seed: "s", hue: 20 } }, { id: "e", title: "Untitled bot", line: "Does things", look: { seed: "e" } },
    ]);
  });
  it("is short, and empty for anything that is not a list", () => {
    expect(botsFrom({ bots: Array.from({ length: 40 }, (_, i) => bot(`${i}`)) }).length).toBe(GLANCE_BOTS_MAX);
    for (const x of [null, {}, { bots: "x" }, { bots: [null, 5, { title: "no id" }] }]) expect(botsFrom(x)).toEqual([]);
  });
  it("is empty when the Agent cannot say", async () => {
    expect(await readBots(async () => { throw new Error("off"); })).toEqual([]);
    expect(await readBots(async () => ({ status: "ok", output: { bots: [bot("a")] } }) as never)).toHaveLength(1);
  });
});
