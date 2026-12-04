// @vitest-environment happy-dom
// One bot, one face: the Team bots card and the Network tile and panel draw the same avatar from the same seed, and
// the name beside the avatar is spoken once, not twice.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { botLook } from "@mini/kit";
import { botSeed } from "./bots";
import type { NetBot } from "./network";
import type { TeamBot } from "./types";

const team = { id: "bot_7", orgId: "o", workspaceId: null, name: "Release bot", role: "Release manager", instructions: "", defaultMode: "read", recommendedModel: null, scheduleHint: null, allowedActions: [], createdBy: "u", createdAt: 1, updatedAt: 1, canEdit: false } as unknown as TeamBot;
const net = { address: "bot_7", name: "Release bot", role: "Release manager" } as unknown as NetBot;

const root = document.createElement("div");
afterEach(() => { act(() => render(null, root)); root.remove(); });

describe("bot seed", () => {
  it("is the same for one bot whether it comes from Team bots or from the Network", () => {
    expect(botSeed(team)).toBe("bot_7");
    expect(botSeed(net)).toBe(botSeed(team));
    expect(botLook(botSeed(net))).toEqual(botLook(botSeed(team)));
  });
  it("tells two bots apart", () => {
    expect(botSeed({ address: "bot_8" })).not.toBe(botSeed(net));
  });
});

describe("team bot card", () => {
  it("draws the bot's avatar once, hidden from assistive technology because the name is beside it", async () => {
    document.body.append(root);
    const { BotCard } = await import("./sections/TeamBots");
    act(() => render(h(BotCard, { bot: team, scope: "Whole organisation", onAdd: async () => undefined, onEdit: () => {}, onDelete: () => {} }), root));
    const faces = root.querySelectorAll(".mini-bot");
    expect(faces).toHaveLength(1);
    expect(faces[0]?.getAttribute("aria-hidden")).toBe("true");
    expect(faces[0]?.getAttribute("role")).toBeNull();
    expect(faces[0]?.getAttribute("data-state")).toBe("idle");
  });
});
