// @vitest-environment happy-dom
// A team bot's own tagline and look: read from the server's answer (an older server sends neither and the screen is
// unchanged), drawn on the card, edited in the form (only what was set or changed is sent), and handed to the agent.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addToMyAgent, agentBotInput, blankBot, botFace, botInput, formFromBot, TEAM_BOT_IDENTITY, validateBot } from "./bots";
import { normBot } from "./portal";
import type { TeamBot } from "./types";

const calls = vi.hoisted(() => ({ create: [] as unknown[], patch: [] as unknown[], fail: null as null | Error }));
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  createBot: async (_o: string, body: unknown) => {
    calls.create.push(body);
    if (calls.fail) throw calls.fail;
    return {};
  },
  patchBot: async (_o: string, _id: string, body: unknown) => {
    calls.patch.push(body);
    if (calls.fail) throw calls.fail;
    return {};
  },
}));

const old: TeamBot = {
  id: "bot_7", orgId: "o", workspaceId: null, name: "Release bot", role: "Release manager", instructions: "Check the board.", defaultMode: "read",
  recommendedModel: null, scheduleHint: null, allowedActions: [], createdBy: "u", createdAt: 1, updatedAt: 1, canEdit: true, tagline: "",
};
const styled: TeamBot = { ...old, tagline: "Ships on Fridays", look: { seed: "orb1", hue: 120, glyph: "R" } };

const root = document.createElement("div");
beforeEach(() => { document.body.append(root); calls.create.length = 0; calls.patch.length = 0; calls.fail = null; });
afterEach(() => { act(() => render(null, root)); root.remove(); });

describe("reading a team bot", () => {
  it("an older server's answer has an empty tagline and no look, and the face comes from the id", () => {
    const b = normBot({ id: "bot_7", name: "x", role: "y", instructions: "z" });
    expect(b.tagline).toBe("");
    expect(b.look).toBeUndefined();
    expect(botFace(b)).toEqual({ seed: "bot_7" });
  });
  it("keeps a stored tagline and look", () => {
    const b = normBot({ id: "bot_7", tagline: "Ships", look: { seed: "orb1", hue: 400, glyph: "R" } });
    expect(b.tagline).toBe("Ships");
    expect(botFace(b)).toEqual({ seed: "orb1", hue: 40, glyph: "R" });
  });
  it("a look without a seed falls back to the id", () => {
    expect(botFace(normBot({ id: "bot_9", look: { hue: 5 } }))).toEqual({ seed: "bot_9", hue: 5 });
  });
});

describe("what the form sends", () => {
  it("on create, leaves both out when neither is set", () => {
    const body = botInput({ ...blankBot(), name: "n", role: "r", instructions: "i" });
    expect("tagline" in body).toBe(false);
    expect("look" in body).toBe(false);
  });
  it("on create, sends what is set", () => {
    const body = botInput({ ...blankBot(), name: "n", role: "r", instructions: "i", tagline: " Hi ", look: { seed: "s1", hue: 10, glyph: "" } });
    expect(body.tagline).toBe("Hi");
    expect(body.look).toEqual({ seed: "s1", hue: 10 });
  });
  it("on an unchanged save, sends neither", () => {
    for (const b of [old, styled]) {
      const body = botInput(formFromBot(b), b);
      expect("tagline" in body).toBe(false);
      expect("look" in body).toBe(false);
    }
  });
  it("on a changed save, sends only what changed", () => {
    const a = botInput({ ...formFromBot(styled), tagline: "New line" }, styled);
    expect(a.tagline).toBe("New line");
    expect("look" in a).toBe(false);
    const b = botInput({ ...formFromBot(styled), look: { seed: "orb2", glyph: "R" } }, styled);
    expect(b.look).toEqual({ seed: "orb2", glyph: "R" });
    expect("tagline" in b).toBe(false);
  });
  it("on a changed save, leaves out the fields a teammate may have changed meanwhile", () => {
    expect(botInput({ ...formFromBot(styled), tagline: "New line" }, styled)).toEqual({ tagline: "New line" });
    expect(botInput({ ...formFromBot(styled), actions: "notes.*", workspaceId: "ws_1" }, styled)).toEqual({ allowedActions: ["notes.*"], workspaceId: "ws_1" });
    expect(botInput(formFromBot(styled), styled)).toEqual({});
  });
  it("clears the tagline with an empty string and the look with null", () => {
    expect(botInput({ ...formFromBot(styled), tagline: "  " }, styled).tagline).toBe("");
    expect(botInput({ ...formFromBot(styled), look: null }, styled).look).toBeNull();
  });
  it("sends nothing for clearing what was never set", () => {
    const body = botInput({ ...formFromBot(old), tagline: "", look: null }, old);
    expect("tagline" in body).toBe(false);
    expect("look" in body).toBe(false);
  });
  it("refuses a tagline past the limit and a mark of more than one character", () => {
    const f = { ...blankBot(), name: "n", role: "r", instructions: "i" };
    expect(validateBot({ ...f, tagline: "x".repeat(TEAM_BOT_IDENTITY.tagline + 1) }).tagline).toBeTruthy();
    expect(validateBot({ ...f, tagline: "x".repeat(TEAM_BOT_IDENTITY.tagline) }).tagline).toBeUndefined();
    expect(validateBot({ ...f, look: { seed: "s", glyph: "ab" } }).glyph).toBeTruthy();
    expect(validateBot({ ...f, look: { seed: "s", glyph: "🙂" } }).glyph).toBeUndefined();
  });
});

describe("hand-off to the agent", () => {
  it("carries the stored tagline and look", async () => {
    expect(agentBotInput(styled).identity).toEqual({ tagline: "Ships on Fridays", look: { seed: "orb1", hue: 120, glyph: "R" } });
    const invoke = vi.fn(async () => ({ status: "ok" }));
    await addToMyAgent(styled, invoke);
    expect(invoke).toHaveBeenCalledWith("agent.bot.create.v1", expect.objectContaining({ identity: { tagline: "Ships on Fridays", look: { seed: "orb1", hue: 120, glyph: "R" } } }));
  });
  it("leaves identity out for a bot that has neither", () => {
    expect("identity" in agentBotInput(old)).toBe(false);
    expect(agentBotInput({ ...old, tagline: "Hi" }).identity).toEqual({ tagline: "Hi" });
  });
});

describe("team bot card", () => {
  const card = async (bot: TeamBot) => {
    const { BotCard } = await import("./sections/TeamBots");
    act(() => render(h(BotCard, { bot, scope: "Whole organisation", onAdd: async () => undefined, onEdit: () => {}, onDelete: () => {} }), root));
  };
  it("looks as it did for an old-shape bot: no tagline line, the face from the id", async () => {
    await card(old);
    expect(root.querySelector(".portal-tagline")).toBeNull();
    expect(root.querySelector(".mini-bot-glyph")).toBeNull();
    const plain = root.querySelector(".mini-bot")?.innerHTML;
    act(() => render(null, root));
    await card({ ...old, tagline: "", look: { seed: "bot_7" } });
    expect(root.querySelector(".mini-bot")?.innerHTML).toBe(plain);
  });
  it("draws the stored look and the tagline under the name", async () => {
    await card(styled);
    expect(root.querySelector(".mini-bot-glyph")?.textContent).toBe("R");
    expect(root.querySelector(".portal-tagline")?.textContent).toBe("Ships on Fridays");
    expect(root.querySelectorAll(".mini-bot")).toHaveLength(1);
    expect(root.querySelector(".mini-bot")?.getAttribute("aria-hidden")).toBe("true");
  });
  it("fills its grid row with its padding counted in, so stacked cards do not overlap", async () => {
    await card(styled);
    const box = root.querySelector<HTMLElement>(".card");
    expect(box?.style.height).toBe("100%");
    expect(box?.style.boxSizing).toBe("border-box");
  });
});

describe("team bot form", () => {
  const open = async (bot: TeamBot | null) => {
    const { BotSheet } = await import("./sections/TeamBots");
    const { ToastHost } = await import("./kitx");
    act(() => render(h("div", null, h(BotSheet, { org: "o", bot, workspaces: [], onClose: () => {}, onSaved: async () => {} }), h(ToastHost, null)), root));
  };
  const field = (label: string) => {
    const l = [...document.querySelectorAll("label")].find((x) => x.textContent === label);
    return document.getElementById(l?.getAttribute("for") ?? "") as HTMLInputElement;
  };
  const type = (el: HTMLInputElement, v: string) => act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
  const press = (name: RegExp) => act(() => { ([...document.querySelectorAll("button")].find((b) => name.test(b.textContent ?? "")) as HTMLButtonElement).click(); });
  const save = async (name: RegExp) => { press(name); await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };
  const required = () => { type(field("Name"), "Bot"); type(field("Role"), "Role"); };
  const instructions = () => { const t = document.querySelector("textarea") as unknown as HTMLInputElement; type(t, "Do it."); };

  it("a new bot with nothing set sends neither field", async () => {
    await open(null);
    required(); instructions();
    await save(/Publish bot/);
    expect(calls.create).toHaveLength(1);
    expect("tagline" in (calls.create[0] as object)).toBe(false);
    expect("look" in (calls.create[0] as object)).toBe(false);
  });
  it("the tagline field stops at the limit and counts like the other limited fields", async () => {
    await open(null);
    type(field("Tagline"), "x".repeat(90));
    expect(field("Tagline").value).toHaveLength(TEAM_BOT_IDENTITY.tagline);
    expect(document.body.textContent).toContain(`${TEAM_BOT_IDENTITY.tagline} / ${TEAM_BOT_IDENTITY.tagline}`);
  });
  it("a new bot sends the tagline and a chosen look", async () => {
    await open(null);
    required(); instructions();
    type(field("Tagline"), "Ships on Fridays");
    press(/Shuffle/);
    type(field("Mark"), "R");
    await save(/Publish bot/);
    const body = calls.create[0] as { tagline: string; look: { seed: string; glyph: string } };
    expect(body.tagline).toBe("Ships on Fridays");
    expect(body.look.seed).toMatch(/^[a-z0-9]{1,64}$/);
    expect(body.look.glyph).toBe("R");
  });
  it("an unchanged save sends neither, a changed one sends only the change", async () => {
    await open(styled);
    await save(/Save bot/);
    expect("tagline" in (calls.patch[0] as object)).toBe(false);
    expect("look" in (calls.patch[0] as object)).toBe(false);
    type(field("Tagline"), "Changed");
    await save(/Save bot/);
    expect(calls.patch[1]).toMatchObject({ tagline: "Changed" });
    expect("look" in (calls.patch[1] as object)).toBe(false);
  });
  it("clearing the tagline sends an empty string and the default face sends null", async () => {
    await open(styled);
    type(field("Tagline"), "");
    press(/Use the default face/);
    await save(/Save bot/);
    expect(calls.patch[0]).toMatchObject({ tagline: "", look: null });
  });
  it("shows a refusal from the server", async () => {
    calls.fail = Object.assign(new Error("That tagline is not allowed."), { status: 400 });
    await open(styled);
    type(field("Tagline"), "Nope");
    await save(/Save bot/);
    expect(document.body.textContent).toContain("That tagline is not allowed.");
  });
  it("the preview face is hidden from assistive technology and the controls have visible labels", async () => {
    await open(styled);
    const faces = document.querySelectorAll(".mini-bot");
    expect(faces.length).toBeGreaterThan(0);
    for (const f of faces) expect(f.getAttribute("aria-hidden")).toBe("true");
    for (const l of ["Tagline", "Colour", "Mark"]) expect(field(l)).toBeTruthy();
  });
});
