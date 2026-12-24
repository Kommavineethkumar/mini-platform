// @vitest-environment happy-dom
// The card where a bot introduces itself (`BotIntroduction` in the composer) and what admitting it does in the controller.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BotProposal } from "../src/core/bot-offer";
import { scheduleArgsFromHint } from "../src/ui/bot";
import { SkillOfferCard } from "../src/ui/Composer";
import { Controller } from "../src/ui/controller";
import type { SkillOfferUi } from "../src/ui/uiState";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

const bot: BotProposal = { kind: "new", name: "Support mail", role: "Support mail", instructions: "Do it", greeting: "Hello, I'm Support mail.", when: "Every weekday at 09:00", prompt: "Summarize the new support mail", mode: "ask", scopes: ["notes.create.v1"], uses: ["Create a note"], tokens: 12_000 };
const base: SkillOfferUi = { convId: "a", hintId: "h", title: "Summarize the new support mail", count: 3, runIds: ["r"], phase: "offer", bot };
const button = (t: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === t);
const card = async (skillOffer: SkillOfferUi) => {
  const c = { dismissSkillOffer: vi.fn(async () => {}), acceptSkillOffer: vi.fn(async () => {}), cancelSkillOffer: vi.fn(), meetBot: vi.fn(), admitBot: vi.fn(async (_n: string) => {}), askBotInstead: vi.fn(async () => {}) };
  await act(async () => { render(<SkillOfferCard c={c as never} s={{ conv: { id: "a" }, skillOffer } as never} />, root); });
  return c;
};

describe("the card", () => {
  it("offers the bot beside the skill, and adds nothing on Meet", async () => {
    const c = await card(base);
    expect(root.textContent).toContain("A bot could do it every weekday at 09:00.");
    expect(button("Make a skill")).toBeTruthy();
    await act(() => { button("Meet the bot")?.click(); });
    expect(c.meetBot).toHaveBeenCalled();
    expect(c.admitBot).not.toHaveBeenCalled();
  });

  it("says what the bot would do, use and cost before it is added, under a name the person can change", async () => {
    const c = await card({ ...base, phase: "meet" });
    expect(root.textContent).toContain("ask you before I use: Create a note.");
    expect(root.textContent).toContain("I'd start on my own only after you turn that on in my chat.");
    const name = root.querySelector("input");
    if (!name) throw new Error("No name box");
    name.value = "Mina";
    await act(() => { button("Add this bot")?.click(); });
    expect(c.admitBot).toHaveBeenCalledWith("Mina");
    await act(() => { button("Not now")?.click(); });
    expect(c.dismissSkillOffer).toHaveBeenCalled();
  });

  it("names a bot that already does it, and offers no second one", async () => {
    const c = await card({ ...base, canSkill: false, bot: { kind: "existing", id: "b", name: "Digest", prompt: "x" } });
    expect(button("Make a skill")).toBeUndefined();
    expect(button("Meet the bot")).toBeUndefined();
    await act(() => { button("Ask Digest")?.click(); });
    expect(c.askBotInstead).toHaveBeenCalled();
  });

  it("uses schedule words Mini can set", () => {
    for (const w of ["Every weekday at 09:00", "Every day at 18:00", "Every Monday at 09:00"]) expect(scheduleArgsFromHint(w), w).toBeDefined();
  });
});

describe("admitting it", () => {
  const controller = () => {
    const mini = { context: { workspace: "local:w" }, settings: {}, on: () => () => {}, kv: { get: async () => undefined, set: async () => {}, delete: async () => {} }, model: { models: async () => [] }, cap: async () => ({ actions: [], skills: [] }), actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }) };
    const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: mini.context } as never);
    const create = vi.spyOn(c, "createBot").mockResolvedValue("bot_1" as never);
    return { c, create };
  };

  it("makes it with the least it needs, its schedule only suggested", async () => {
    const { c, create } = controller();
    c.set({ skillOffer: base });
    await c.admitBot("Mina");
    expect(create).not.toHaveBeenCalled(); // it was not introduced yet
    c.meetBot();
    await c.admitBot("  Mina ");
    expect(create).toHaveBeenCalledWith("Mina", bot.role, bot.instructions, { mode: "ask", scopes: ["notes.create.v1"], identity: { greeting: "Hello, I'm Mina." }, suggest: { when: bot.when, prompt: bot.prompt } });
    expect(c.state.skillOffer).toBeUndefined();
    c.dispose();
  });

  it("keeps the card with the reason when it could not be made", async () => {
    const { c, create } = controller();
    create.mockRejectedValue(new Error("This host does not support safe bot runs."));
    c.set({ skillOffer: { ...base, phase: "meet" } });
    await c.admitBot("Mina");
    expect(c.state.skillOffer).toMatchObject({ phase: "meet", error: "Could not add this bot: This host does not support safe bot runs." });
    c.dispose();
  });
});
