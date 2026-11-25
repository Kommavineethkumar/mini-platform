// @vitest-environment happy-dom
// The bot pack in the Builder: the identity it carries, the mode and schema it reads, and the simulator that plays it.
import { describe, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { botLook } from "@mini/kit";
import { draftOf } from "../src/core/blueprints";
import { BOT_HUES, BOT_IDENTITY_LIMITS } from "@mini/types";
import { IDENTITY_LIMITS, handoffCheck, parseBotPack } from "../src/core/bot";
import { setFile } from "../src/core/edit";
import { applyVisual, block, visualOf } from "../src/core/visual";
import { BotSimulator } from "../src/ui/BotSimulator";

const botOf = (text: string) => {
  const bot = parseBotPack(text).bots[0];
  if (!bot) throw new Error("the pack has no bot");
  return bot;
};
const template = () => JSON.parse(draftOf("botpack").files.bot);
const withBot = (change: (bot: Record<string, unknown>) => void) => {
  const pack = template();
  change(pack.bots[0]);
  return JSON.stringify(pack);
};

describe("the pack template and parser carry the bot's identity", () => {
  it("checks a pack against the shared identity limits, not a copy of them", () => {
    expect(IDENTITY_LIMITS).toEqual({ ...BOT_IDENTITY_LIMITS, hues: BOT_HUES });
  });
  it("the new-bot template has an identity in the Agent's shape", () => {
    const text = draftOf("botpack").files.bot;
    const bot = botOf(text);
    expect(parseBotPack(text).problems).toEqual([]);
    expect(bot.identity).toMatchObject({ tagline: expect.any(String), greeting: expect.any(String), look: { seed: expect.any(String) } });
    expect(bot.identity?.starters?.length).toBeGreaterThan(0);
  });

  it("a pack made from the visual editor has a schema and an identity too", () => {
    const d = draftOf("botpack");
    const pack = JSON.parse(applyVisual(d, visualOf(d)).files.bot);
    expect(pack.schema).toBe("mini.bot-pack/v1");
    expect(pack.bots[0].identity.look.seed).toBeTruthy();
    expect(parseBotPack(JSON.stringify(pack)).problems).toEqual([]);
  });

  it("keeps what is valid and says in words what is not, within the Agent's limits", () => {
    const { bots, problems } = parseBotPack(withBot((b) => {
      b.identity = { tagline: "x".repeat(81), about: "Fine.", greeting: "Hello", starters: ["a", "b", "c", "d", "e"], look: { seed: "orb", hue: 400, glyph: "ab" } };
    }));
    expect(bots[0]?.identity).toEqual({ about: "Fine.", greeting: "Hello", look: { seed: "orb" } });
    expect(problems).toEqual([
      "bots[0].identity.tagline is longer than 80 characters.",
      "bots[0].identity.starters can hold at most 4 messages.",
      "bots[0].identity.look.hue must be a whole number from 0 to 359.",
      "bots[0].identity.look.glyph must be one character or emoji.",
    ]);
  });

  it("says so when the identity is not an object, and leaves it out", () => {
    const { bots, problems } = parseBotPack(withBot((b) => { b.identity = "friendly"; }));
    expect(bots[0]?.identity).toBeUndefined();
    expect(problems).toEqual(["bots[0].identity must be an object."]);
  });
});

describe("X3: mode and schema", () => {
  it("keeps the bot's mode when it is one the Agent knows", () => {
    expect(botOf(draftOf("botpack").files.bot).mode).toBe("ask");
  });

  it("reports a mode the Agent does not know", () => {
    const { problems } = parseBotPack(withBot((b) => { b.mode = "root"; }));
    expect(problems).toEqual(["bots[0].mode must be read, ask or full."]);
  });

  it("reports a pack with no schema or an unknown one instead of silently reading it", () => {
    const pack = template();
    delete pack.schema;
    expect(parseBotPack(JSON.stringify(pack)).problems).toEqual(['The bot pack needs a "schema" of mini.bot-pack/v1 or mini.bot-pack/v2.']);
    expect(parseBotPack(JSON.stringify({ ...pack, schema: "other/v9" })).problems).toEqual(['The bot pack schema "other/v9" is not one this app knows: use mini.bot-pack/v1 or mini.bot-pack/v2.']);
    expect(parseBotPack(JSON.stringify({ ...pack, schema: "mini.bot-pack/v2" })).problems).toEqual([]);
  });
});

describe("X2: a handoff fires by its own rule, as in the Agent", () => {
  const rule = (on: string, keyword?: string) => ({ id: "r", on, target: "A person", ...(keyword ? { keyword } : {}) });

  it("always fires; explicit never does from a test message", () => {
    expect(handoffCheck(rule("always"), "hello").fires).toBe(true);
    expect(handoffCheck(rule("explicit"), "get me a human").fires).toBe(false);
  });

  it("a keyword rule fires only when the keyword is there, in any case", () => {
    expect(handoffCheck(rule("keyword", "refund"), "I want a human").fires).toBe(false);
    expect(handoffCheck(rule("keyword", "refund"), "Please REFUND me").fires).toBe(true);
  });

  it("an escalation rule fires when the message asks for a person", () => {
    expect(handoffCheck(rule("escalation"), "what are your hours").fires).toBe(false);
    expect(handoffCheck(rule("escalation"), "I need a human").fires).toBe(true);
  });

  it("says why in plain words", () => {
    expect(handoffCheck(rule("keyword", "refund"), "hi").why).toBe('Keyword "refund": not mentioned, so no handoff.');
    expect(handoffCheck(rule("explicit"), "hi").why).toBe("Explicit: only the bot itself decides to hand over, so a test message never does.");
  });
});

describe("the simulator", () => {
  let root: HTMLElement;
  const base = draftOf("botpack");
  const mount = async (pack: string) => {
    root = document.createElement("div");
    document.body.append(root);
    await act(async () => { render(h(BotSimulator, { draft: { ...setFile(draftOf("botpack"), "bot", pack), visual: { ...visualOf(base), blocks: [block("Handoff")] } } }), root); });
  };
  const el = (selector: string): HTMLElement => {
    const found = root.querySelector<HTMLElement>(selector);
    if (!found) throw new Error(`nothing matches ${selector}`);
    return found;
  };
  const say = async (text: string) => {
    const input = el("input") as HTMLInputElement;
    await act(async () => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { el("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    return el('[role="log"]').textContent ?? "";
  };

  it("shows the bot's avatar from its look, with its tagline", async () => {
    await mount(withBot((b) => { b.identity = { tagline: "Answers the queue", look: { seed: "orb-7", hue: 120 } }; }));
    const avatar = el('[role="img"]');
    expect(avatar.getAttribute("aria-label")).toBe("Support desk bot");
    expect(avatar.style.getPropertyValue("--bot-h")).toBe("120");
    expect(root.textContent).toContain("Answers the queue");
  });

  it("seeds the avatar from the bot's id when it has no look", async () => {
    await mount(withBot((b) => { delete b.identity; }));
    const avatar = el('[role="img"]');
    expect(avatar.style.getPropertyValue("--bot-h")).toBe(String(botLook("support-desk-bot").hue));
  });

  it("does not hand over on a keyword rule when the keyword is missing, even if the person asks for help", async () => {
    await mount(withBot((b) => { b.handoffs = [{ id: "bill", on: "keyword", keyword: "refund", targetBotTitle: "Billing bot" }]; }));
    const log = await say("I need a human to help");
    expect(log).not.toContain("I would hand this to");
  });

  it("hands over on a keyword rule when the keyword is there", async () => {
    await mount(withBot((b) => { b.handoffs = [{ id: "bill", on: "keyword", keyword: "refund", targetBotTitle: "Billing bot" }]; }));
    expect(await say("Can I get a refund")).toContain("I would hand this to Billing bot.");
  });
});
