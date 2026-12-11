// @vitest-environment happy-dom
// PTL-16: each team bot says who owns it and who may use it, and that the person reading it can.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { botAccessLine } from "./bots";
import type { TeamBot } from "./types";

const bot = (o: Partial<TeamBot> = {}) => ({ id: "bot_1", orgId: "o", workspaceId: null, name: "Standup bot", role: "Runs the standup", instructions: "", defaultMode: "read",
  recommendedModel: null, scheduleHint: null, allowedActions: [], createdBy: "u", createdByUser: { id: "u", name: "Aiko Tanaka" }, createdAt: 1, updatedAt: 1, tagline: "", ...o }) as unknown as TeamBot;

describe("botAccessLine", () => {
  it("names the owner and the workspace that can use it", () => {
    expect(botAccessLine(bot(), "Platform", "Halcyon Works")).toBe("Owner Aiko Tanaka · Platform can use");
  });
  it("names the whole organisation for an org-wide bot", () => {
    expect(botAccessLine(bot(), null, "Halcyon Works")).toBe("Owner Aiko Tanaka · Everyone in Halcyon Works can use");
  });
  it("leaves the owner out when the portal does not say who it is", () => {
    expect(botAccessLine(bot({ createdByUser: null }), null, "Halcyon Works")).toBe("Everyone in Halcyon Works can use");
    expect(botAccessLine(bot({ createdByUser: { id: "u", name: "  " } as TeamBot["createdByUser"] }), "Platform", "Halcyon Works")).toBe("Platform can use");
  });
});

describe("team bot card", () => {
  const root = document.createElement("div");
  afterEach(() => { act(() => render(null, root)); root.remove(); });

  it("shows the owner line and a You can use pill", async () => {
    document.body.append(root);
    const { BotCard } = await import("./sections/TeamBots");
    act(() => render(h(BotCard, { bot: bot(), scope: "Platform", access: "Owner Aiko Tanaka · Platform can use", onAdd: async () => undefined, onEdit: () => {}, onDelete: () => {} }), root));
    expect(root.querySelector("[data-testid=bot-access]")?.textContent).toBe("Owner Aiko Tanaka · Platform can use");
    expect(root.textContent).toContain("You can use");
  });

  it("shows neither without an access line", async () => {
    document.body.append(root);
    const { BotCard } = await import("./sections/TeamBots");
    act(() => render(h(BotCard, { bot: bot(), scope: "Platform", onAdd: async () => undefined, onEdit: () => {}, onDelete: () => {} }), root));
    expect(root.querySelector("[data-testid=bot-access]")).toBeNull();
    expect(root.textContent).not.toContain("You can use");
  });
});
