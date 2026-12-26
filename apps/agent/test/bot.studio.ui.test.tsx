// @vitest-environment happy-dom
// Consolidated Agent Bot test suite (create, entry, face-sites, header, health-vocabulary-ui, hero, history-studio, home, mail-ui).
import type { BotRuntimeState } from "../src/core/bot-engine";
import type { BotVersion } from "../src/core/bot-history";
import { BOT_LIMITS } from "../src/core/bot-limits";
import { BOT_ARCHETYPES } from "../src/core/bot-pack";
import type { BotMailRecord } from "../src/core/mail";
import { K, convKeys } from "../src/core/store";
import type { BotHealth, BotTrigger, CompleteRequest, Conversation, ConversationSummary, ModelChunk, Step } from "../src/core/types";
import { createMailPort } from "../src/platform/mail";
import { BotFaceOf } from "../src/ui/BotFace";
import { BotStudioModal, botHealthTone } from "../src/ui/BotStudio";
import { Chat } from "../src/ui/Chat";
import { CommandPalette, paletteCommands } from "../src/ui/CommandPalette";
import { MentionMenu, mentionItems } from "../src/ui/Composer";
import { CrewCard } from "../src/ui/CrewCard";
import { DeleteConfirm } from "../src/ui/DeleteConfirm";
import { Inspector } from "../src/ui/Inspector";
import { MailView } from "../src/ui/MailView";
import { PanelSwitcher } from "../src/ui/Panel";
import { WorkView } from "../src/ui/WorkView";
import { AgentFaceStack } from "../src/ui/agents/AgentFace";
import { ALL_BLUEPRINTS, STANDING_TONES, TILE_WORDS, botHealth, botStanding, runtimeStanding, type BotStandingWhy } from "../src/ui/bot";
import { BotCreate, BotCreateSheet } from "../src/ui/bots/Create";
import { fleetStats, fleetTone } from "../src/ui/bots/Fleet";
import { BotHeader } from "../src/ui/bots/Header";
import { BotHistory } from "../src/ui/bots/History";
import { HERO_BOTS_MAX } from "../src/ui/bots/Home";
import { BotWelcome } from "../src/ui/bots/Thread";
import { BOT_TEMPLATES, templateChoices, templateSeed } from "../src/ui/bots/draft";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";
import { SubagentCard } from "../src/ui/parts";
import type { UiState } from "../src/ui/uiState";
import { KETTLE } from "./drawings";
import { action, done, text, tool } from "./fake";
import { closeMore, makeFromList, moreOn, moreRow, pickMore } from "./headerMore";
import { studioHarness } from "./studioHarness";
import { Pill, botLook } from "@mini/kit";
import type { MailItem, Message } from "@mini/types";
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { useStainCardEnv, STAIN_INIT as init } from "./stainCardHarness";

const env = useStainCardEnv();
describe("Bot · create", () => {
  type CasArg = { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } };

  function stub(models: { id: string; provider: string; default?: boolean }[] = [{ id: "m1", provider: "p", default: true }]) {
    const kv = new Map<string, unknown>();
    const asked: { cap: string; op: string; req: CompleteRequest }[] = [];
    const reply: { chunks: ModelChunk[] } = { chunks: [] };
    const mini = {
      context: { workspace: "local:w" },
      settings: {},
      on: () => () => undefined,
      kv: {
        get: async (k: string) => kv.get(k),
        set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)),
        delete: async (k: string) => void kv.delete(k),
      },
      model: { models: async () => models },
      cap: async (c: string, op: string, arg: CasArg) => {
        if (c === "storage.kv" && op === "compareExchange") {
          const old = kv.get(arg.key);
          const expected = arg.expected.present ? arg.expected.value : undefined;
          if (JSON.stringify(old) !== JSON.stringify(expected)) return { swapped: false };
          if (arg.replacement.present) kv.set(arg.key, structuredClone(arg.replacement.value)); else kv.delete(arg.key);
          return { swapped: true };
        }
        return c === "actions.invoke" && op === "list" ? { actions: [] } : {};
      },
      capStream: (cap: string, op: string, req: CompleteRequest) => {
        asked.push({ cap, op, req });
        return (async function* () { for (const c of reply.chunks) yield c; })();
      },
      actions: { list: async () => [] },
      ui: { setTitle() {}, island() {}, openView() {}, toast() {} },
      invoke: async () => ({ status: "ok", output: {} }),
    };
    return { mini, kv, asked, reply };
  }

  const INIT = { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never;

  const settle = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  /** Wait for a condition, not a fixed time: reading a picture finishes on a timer whose length depends on machine load. */
  // Poll outside act: preact holds renders back while an act scope is open, so a wait inside it can never see the update.
  const until = async (check: () => void) => { await vi.waitFor(check, { timeout: 4000, interval: 10 }); await act(async () => {}); };
  const all = <T extends Element = HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)];
  const one = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
  const button = (text: string) => all<HTMLButtonElement>("button").find((b) => b.textContent?.trim() === text);
  const click = async (el: Element | null | undefined) => {
    if (!el) throw new Error("Nothing to click");
    await act(async () => { (el as HTMLElement).click(); });
  };
  /** A control by its accessible name: an aria-label, or the label that points at it. */
  function ctl<T extends HTMLElement = HTMLInputElement>(name: string): T {
    const direct = one<T>(`[aria-label="${name}"]`);
    if (direct) return direct;
    const label = all<HTMLLabelElement>("label").find((l) => l.textContent?.trim() === name);
    const el = label?.htmlFor ? (document.getElementById(label.htmlFor) as T | null) : null;
    if (!el) throw new Error(`No control named ${name}`);
    return el;
  }
  const type = async (name: string, value: string) => {
    const el = ctl<HTMLInputElement | HTMLTextAreaElement>(name);
    await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
  };
  const step = async (name: string) => click(all<HTMLButtonElement>('[role="tablist"][aria-label="Steps"] [role="tab"]').find((b) => b.textContent?.trim() === name));
  const text = (t: string): ModelChunk[] => [{ type: "text", text: t }, { type: "done", stopReason: "end_turn" }];
  const preview = () => one('[aria-label="Preview"]');
  const bots = (c: Controller) => c.state.convs.filter((x) => x.bot);

  /** The flow on its own, over a live controller. `made` collects the ids it reports. */
  async function flow(s = stub(), template?: string) {
    const c = new Controller(s.mini as never, INIT);
    env.controllers.push(c);
    await c.load();
    const made: string[] = [];
    let cancelled = 0;
    const Host = () => { const st = useCtl(c); return <BotCreate c={c} s={st} template={template} onCreated={(id) => made.push(id)} onCancel={() => { cancelled++; }} />; };
    await act(() => render(<Host />, env.root));
    await settle();
    return { c, made, cancelled: () => cancelled, ...s };
  }

  describe("the create flow", () => {
    it("opens on Start: a description to draft from, every template with a face of its own, and the preview", async () => {
      await flow();
      expect(all('[role="tablist"][aria-label="Steps"] [role="tab"]').map((b) => b.textContent?.trim())).toEqual(["Start", "Identity", "Behaviour", "First words"]);
      expect(ctl<HTMLTextAreaElement>("Describe your bot").tagName).toBe("TEXTAREA");
      const radios = all('[role="radiogroup"][aria-label="Start from"] [role="radio"]');
      expect(radios).toHaveLength(templateChoices().length);
      expect(radios.every((r) => r.querySelector(".mini-bot"))).toBe(true);
      expect(radios.filter((r) => r.getAttribute("aria-checked") === "true")).toHaveLength(1);
      expect(radios[0].getAttribute("aria-checked")).toBe("true"); // blank
      expect(preview()?.querySelector(".bot-welcome")).not.toBeNull();
      expect(button("Create bot")).toBeUndefined(); // nothing to make a bot of yet
      expect(button("Next")).toBeDefined();
    });

    it("makes a bot from a template in one press, from the first step", async () => {
      const { c } = await flow();
      const template = one<HTMLElement>('[role="radio"][aria-checked="false"]');
      await click(template);
      await click(button("Create bot"));
      await vi.waitFor(() => expect(bots(c)).toHaveLength(1));
      expect(bots(c)[0].title).toBe(template?.querySelector("b")?.textContent);
    });

    it("shows what is typed in the preview as it is typed", async () => {
      await flow();
      await step("Identity");
      await type("Bot name", "Scout");
      await type("Tagline", "Finds things out");
      expect(preview()?.querySelector(".bot-welcome-name")?.textContent).toBe("Scout");
      expect(preview()?.querySelector(".bot-welcome-tagline")?.textContent).toBe("Finds things out");
      await step("First words");
      await type("Greeting", "Hello. What should I look into?");
      await type("Starter 1", "Find the latest release notes");
      await type("Starter 3", "Summarize my inbox");
      expect(preview()?.querySelector(".bot-greeting")?.textContent).toBe("Hello. What should I look into?");
      const starters = [...(preview()?.querySelectorAll<HTMLButtonElement>(".bot-starters button") ?? [])];
      expect(starters.map((b) => b.textContent?.trim())).toEqual(["Find the latest release notes", "Summarize my inbox"]);
      expect(starters.every((b) => b.disabled)).toBe(true); // a preview sends nothing
    });

    it("moves with Next and Back, and offers Create from the second step on", async () => {
      const { cancelled } = await flow();
      await click(button("Next"));
      expect(one('[role="tablist"][aria-label="Steps"] [aria-selected="true"]')?.textContent?.trim()).toBe("Identity");
      expect(button("Create bot")).toBeDefined();
      await click(button("Next"));
      await click(button("Next"));
      expect(one('[role="tablist"][aria-label="Steps"] [aria-selected="true"]')?.textContent?.trim()).toBe("First words");
      expect(button("Next")).toBeUndefined();
      await click(button("Back"));
      expect(one('[role="tablist"][aria-label="Steps"] [aria-selected="true"]')?.textContent?.trim()).toBe("Behaviour");
      await step("Start");
      await click(button("Cancel"));
      expect(cancelled()).toBe(1);
    });

    it("submits only one bot creation before repaint and retries after refusal", async () => {
      const { c, made } = await flow();
      let decline!: (error: Error) => void;
      const create = vi.spyOn(c, "createBot").mockImplementationOnce(
        () => new Promise((_resolve, reject) => { decline = reject; }),
      );
      await step("Identity");
      await type("Bot name", "Scout");
      const submit = button("Create bot") as HTMLButtonElement;
      const form = submit.closest("form") as HTMLFormElement;
      await act(() => {
        submit.click();
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      expect(create).toHaveBeenCalledTimes(1);
      await act(async () => { decline(new Error("Fixture write refused")); });
      await until(() => expect(one('[role="alert"]')?.textContent ?? "").toContain("Fixture write refused"));
      expect(bots(c)).toHaveLength(0);
      await click(button("Create bot"));
      await until(() => expect(made).toHaveLength(1));
      expect(create).toHaveBeenCalledTimes(2);
      expect(bots(c).map(b => b.title)).toEqual(["Scout"]);
    });

    it("needs a name and nothing else", async () => {
      const { c, made } = await flow();
      await step("Identity");
      await click(button("Create bot"));
      expect(one('[role="alert"]')?.textContent).toContain("Give your bot a name");
      expect(bots(c)).toHaveLength(0);
      await type("Bot name", "Scout");
      await click(button("Create bot"));
      await settle(60);
      expect(bots(c).map((b) => b.title)).toEqual(["Scout"]);
      expect(made).toEqual([bots(c)[0].id]);
      const bot = await c.store.getConversation(made[0]);
      expect(bot).toMatchObject({ bot: true, title: "Scout", botRole: "Assistant", botMode: "ask" });
      expect(c.state.conv?.id).toBe(made[0]); // you land in its chat
    });

    it("takes a short about text for the bot's profile, within its limit", async () => {
      const { c, made } = await flow();
      await step("Identity");
      await type("Bot name", "Scout");
      expect(ctl<HTMLTextAreaElement>("About").maxLength).toBe(BOT_LIMITS.about);
      await type("About", "Reads the release notes every morning.");
      await click(button("Create bot"));
      await settle(60);
      expect((await c.store.getConversation(made[0]))?.botIdentity?.about).toBe("Reads the release notes every morning.");
    });

    it("saves the face the preview showed", async () => {
      const { c, made } = await flow();
      await step("Identity");
      await type("Bot name", "Scout");
      await click(button("Shuffle"));
      await type("Avatar mark", "S");
      const shown = preview()?.querySelector<HTMLElement>(".bot-welcome .mini-bot")?.getAttribute("style");
      await click(button("Create bot"));
      await settle(60);
      const bot = await c.store.getConversation(made[0]);
      expect(bot?.botIdentity?.look).toMatchObject({ glyph: "S" });
      expect(bot?.botIdentity?.look?.seed).toBeTruthy();
      if (!bot) throw new Error("no bot");
      // the bot's real empty chat draws the same face
      await act(() => render(<BotWelcome s={c.state} conv={bot} onSend={() => undefined} />, env.root));
      expect(shown).toBeTruthy();
      expect(one(".bot-welcome .mini-bot")?.getAttribute("style")).toBe(shown);
    });

    it("starts from a template, and keeps what was typed when the template changes", async () => {
      const { c, made } = await flow();
      const reviewer = ALL_BLUEPRINTS.find((b) => b.id === "reviewer");
      if (!reviewer) throw new Error("no reviewer blueprint");
      await step("Identity");
      await type("Bot name", "Hawk");
      await step("Start");
      await click(one('[role="radio"][data-template="reviewer"]'));
      expect(one('[role="radio"][data-template="reviewer"]')?.getAttribute("aria-checked")).toBe("true");
      await step("Behaviour");
      expect(ctl("Role").value).toBe(reviewer.role);
      expect(ctl<HTMLTextAreaElement>("Instructions").value).toBe(reviewer.instructions);
      expect(preview()?.querySelector(".bot-welcome-name")?.textContent).toBe("Hawk");
      await click(button("Create bot"));
      await settle(60);
      expect(await c.store.getConversation(made[0])).toMatchObject({ title: "Hawk", botRole: reviewer.role, botMode: reviewer.mode, botPersona: reviewer.persona, botAllowedActions: reviewer.scopes });
    });

    it("gives the bot the face its template's row showed, and two bots from it stay two bots", async () => {
      const { c, made } = await flow();
      const hueOf = (el: Element | null | undefined) => (el as HTMLElement | null | undefined)?.style.getPropertyValue("--bot-h");
      await click(one('[role="radio"][data-template="reviewer"]'));
      const row = hueOf(one('[role="radio"][data-template="reviewer"] .mini-bot'));
      expect(row).toBeTruthy();
      expect(hueOf(preview()?.querySelector(".bot-welcome .mini-bot"))).toBe(row);
      await step("Identity");
      await click(button("Create bot"));
      await settle(60);
      const first = await c.store.getConversation(made[0] ?? "");
      expect(first?.botIdentity?.look).toEqual({ seed: templateSeed("reviewer") });
      if (!first) throw new Error("no bot");
      await act(() => render(<BotWelcome s={c.state} conv={first} onSend={() => undefined} />, env.root));
      expect(hueOf(one(".bot-welcome .mini-bot"))).toBe(row);
      await act(() => render(null, env.root));
      await flow(stub(), "reviewer").then(async (second) => {
        await step("Identity");
        await type("Bot name", "Second reviewer");
        await click(button("Create bot"));
        await settle(60);
        const other = await second.c.store.getConversation(second.made[0] ?? "");
        expect(other?.botIdentity?.look).toEqual({ seed: templateSeed("reviewer") });
        expect(other?.id).toBeTruthy();
        expect(other?.id).not.toBe(first.id);
      });
    });

    it("keeps a face the person chose when the template changes, and blank keeps a random one", async () => {
      const { c, made } = await flow();
      const blank = preview()?.querySelector<HTMLElement>(".bot-welcome .mini-bot")?.style.getPropertyValue("--bot-h");
      expect(blank).toBeTruthy();
      await click(one('[role="radio"][data-template="reviewer"]'));
      await step("Identity");
      await type("Bot name", "Hawk");
      await type("Avatar mark", "H");
      await click(button("Shuffle"));
      const chosen = preview()?.querySelector<HTMLElement>(".bot-welcome .mini-bot")?.getAttribute("style");
      await step("Start");
      await click(one('[role="radio"][data-template="morning"]'));
      expect(preview()?.querySelector<HTMLElement>(".bot-welcome .mini-bot")?.getAttribute("style")).toBe(chosen);
      await step("Identity");
      await click(button("Create bot"));
      await settle(60);
      const look = (await c.store.getConversation(made[0] ?? ""))?.botIdentity?.look;
      expect(look?.glyph).toBe("H");
      expect(look?.seed).toBeTruthy();
      expect(look?.seed?.startsWith("tpl:")).toBe(false);
    });

    it("draws a blank bot from a seed of its own, not the Blank row's", async () => {
      const { c, made } = await flow();
      await step("Identity");
      await type("Bot name", "Scout");
      await click(button("Create bot"));
      await settle(60);
      const seed = (await c.store.getConversation(made[0] ?? ""))?.botIdentity?.look?.seed;
      expect(seed).toBeTruthy();
      expect(seed).not.toBe(templateSeed(BOT_TEMPLATES[0]?.id ?? ""));
    });

    it("draws a new bot an icon of its own once it exists, and it wears the one for its job until then", async () => {
      const st = stub();
      st.reply.chunks = text(KETTLE);
      const { c, made, kv } = await flow(st);
      await step("Identity");
      await type("Bot name", "Meal planner");
      expect(preview()?.querySelector<HTMLElement>(".mini-bot")?.dataset.icon).toBe("kitchen");
      await click(button("Create bot"));
      await until(() => expect(String(kv.get(K.botPicture(made[0] ?? "")))).toMatch(/^data:image\/png;/));
      await until(async () => expect((await c.store.getConversation(made[0] ?? ""))?.botIdentity?.look).toMatchObject({ picture: true, drawn: true }));
      expect(st.asked.filter((a) => a.op === "complete").length).toBeLessThanOrEqual(4);
    });

    it("asks for no drawing when a template, the person or the Classic icons already gave it a face", async () => {
      const drew = async (name: string, how: () => Promise<void>, template?: string) => {
        const st = stub();
        st.reply.chunks = text(KETTLE);
        const { made } = await flow(st, template);
        await step("Identity");
        await type("Bot name", name);
        await how();
        await click(button("Create bot"));
        await until(() => expect(made).toHaveLength(1));
        await settle(80);
        return st.asked.filter((a) => a.op === "complete").length;
      };
      const nothing = async () => {};
      expect(await drew("From a template", nothing, "research")).toBe(0);
      expect(await drew("With a mark", () => type("Avatar mark", "R"))).toBe(0);
      expect(await drew("With an icon", () => click(one('[data-bot-icon="music"]')))).toBe(0);
      document.documentElement.dataset.iconPack = "classic";
      try { expect(await drew("On Classic", nothing)).toBe(0); } finally { delete document.documentElement.dataset.iconPack; }
    });

    it("opens on the template it was asked for", async () => {
      await flow(stub(), "reviewer");
      expect(one('[role="radio"][data-template="reviewer"]')?.getAttribute("aria-checked")).toBe("true");
      expect(preview()?.querySelector(".bot-welcome-name")?.textContent).toBe("Code reviewer");
    });

    it("puts a chosen picture in the preview and on the bot", async () => {
      vi.stubGlobal("createImageBitmap", async () => ({ width: 400, height: 400, close: () => undefined }));
      class FakeCanvas {
        constructor(public width: number, public height: number) {}
        getContext() { return { fillStyle: "", fillRect() {}, drawImage() {} }; }
        async convertToBlob(o: { type: string }) { return new Blob([new Uint8Array(900)], { type: o.type }); }
      }
      vi.stubGlobal("OffscreenCanvas", FakeCanvas);
      const { c, made, kv } = await flow();
      await step("Identity");
      await type("Bot name", "Scout");
      const input = one(`input[type="file"][accept="image/*"]`) as HTMLInputElement;
      Object.defineProperty(input, "files", { configurable: true, value: [new File([new Uint8Array(2000)], "face.png", { type: "image/png" })] });
      await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
      await until(() => expect(preview()?.querySelector(".bot-welcome .mini-bot .mini-bot-pic")).not.toBeNull());
      await click(button("Create bot"));
      await until(() => expect(String(kv.get(K.botPicture(made[0])))).toMatch(/^data:image\//));
      expect((await c.store.getConversation(made[0]))?.botIdentity?.look?.picture).toBe(true);
    });

    it("says why a picture cannot be used, and keeps the drawn face", async () => {
      await flow();
      await step("Identity");
      const input = one(`input[type="file"][accept="image/*"]`) as HTMLInputElement;
      Object.defineProperty(input, "files", { configurable: true, value: [new File(["x"], "notes.txt", { type: "text/plain" })] });
      await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
      await until(() => expect(one('[role="alert"]')?.textContent).toMatch(/picture/i));
      expect(preview()?.querySelector(".bot-welcome .mini-bot .mini-bot-pic")).toBeNull();
    });
  });

  describe("describe your bot", () => {
    const DRAFT = { name: "Release Scout", tagline: "Finds what changed", role: "Release researcher", instructions: "Read the release notes.", greeting: "Which release?", starters: ["Summarize the latest release"] };

    it("fills the form and the preview from one model call, and saves nothing", async () => {
      const { c, asked, reply } = await flow();
      reply.chunks = text(JSON.stringify(DRAFT));
      await type("Describe your bot", "A bot that reads release notes");
      await click(button("Draft it"));
      await settle(60);
      expect(asked.filter((a) => a.op === "complete")).toHaveLength(1);
      expect(preview()?.querySelector(".bot-welcome-name")?.textContent).toBe("Release Scout");
      expect(preview()?.querySelector(".bot-greeting")?.textContent).toBe("Which release?");
      expect(one(".bot-create-note")?.textContent).toMatch(/Drafted/);
      expect(bots(c)).toHaveLength(0);
      await step("Behaviour");
      expect(ctl("Role").value).toBe("Release researcher");
      expect(ctl<HTMLTextAreaElement>("Instructions").value).toBe("Read the release notes.");
      await type("Role", "Release editor"); // every drafted field stays editable
      expect(ctl("Role").value).toBe("Release editor");
    });

    it("Next drafts from a description that was written and not used yet, and goes on once it is there", async () => {
      const { asked, reply } = await flow();
      reply.chunks = text(JSON.stringify(DRAFT));
      expect(button("Draft it")?.disabled).toBe(true); // nothing to draft from yet
      await type("Describe your bot", "A bot that reads release notes");
      expect(button("Next")).toBeUndefined();
      await click(button("Draft and go on"));
      await settle(60);
      expect(asked.filter((a) => a.op === "complete")).toHaveLength(1);
      expect(one('[role="tablist"][aria-label="Steps"] [aria-selected="true"]')?.textContent?.trim()).toBe("Identity");
      expect(ctl("Bot name").value).toBe("Release Scout");
      expect(one(".bot-create-note")?.textContent).toMatch(/Drafted/);
    });

    it("lets the person go on without a draft once one has failed", async () => {
      const { reply } = await flow();
      reply.chunks = [{ type: "error", message: "rate limited" }];
      await type("Describe your bot", "A bot that reads release notes");
      await click(button("Draft and go on"));
      await settle(60);
      expect(one('[role="alert"]')?.textContent).toContain("rate limited");
      await click(button("Next"));
      expect(one('[role="tablist"][aria-label="Steps"] [aria-selected="true"]')?.textContent?.trim()).toBe("Identity");
    });

    it("can be made from the first step once a draft has filled it in", async () => {
      const { c, reply } = await flow();
      reply.chunks = text(JSON.stringify(DRAFT));
      await type("Describe your bot", "A bot that reads release notes");
      await click(button("Draft it"));
      await settle(60);
      await click(button("Create bot"));
      await settle(60);
      expect(bots(c).map((b) => b.title)).toEqual(["Release Scout"]);
    });

    it("leaves the form as it was when the call fails, and says why", async () => {
      const { reply } = await flow();
      await step("Identity");
      await type("Bot name", "Hawk");
      await step("Start");
      reply.chunks = [{ type: "error", message: "rate limited" }];
      await type("Describe your bot", "A bot that reads release notes");
      await click(button("Draft it"));
      await settle(60);
      expect(one('[role="alert"]')?.textContent).toBe("The draft did not arrive: rate limited. Nothing was changed.");
      expect(preview()?.querySelector(".bot-welcome-name")?.textContent).toBe("Hawk");
      expect(ctl<HTMLTextAreaElement>("Describe your bot").value).toBe("A bot that reads release notes"); // still there to try again
    });

    it("says a reply it cannot read is unusable", async () => {
      const { reply } = await flow();
      reply.chunks = text("Sure, happy to help!");
      await type("Describe your bot", "A bot that reads release notes");
      await click(button("Draft it"));
      await settle(60);
      expect(one('[role="alert"]')?.textContent).toContain("could not be read as a draft");
    });

    it("says there is no model when none is set up, and the manual path still works", async () => {
      const { c, asked, made } = await flow(stub([]));
      await type("Describe your bot", "A bot that reads release notes");
      await click(button("Draft it"));
      await settle(40);
      expect(one('[role="alert"]')?.textContent).toContain("no model");
      expect(asked).toHaveLength(0);
      await step("Identity");
      await type("Bot name", "Scout");
      await click(button("Create bot"));
      await settle(60);
      expect(bots(c).map((b) => b.title)).toEqual(["Scout"]);
      expect(made).toHaveLength(1);
    });

    it("names the parts of a reply it left out", async () => {
      const { reply } = await flow();
      reply.chunks = text(JSON.stringify({ ...DRAFT, tagline: "t".repeat(500) }));
      await type("Describe your bot", "A bot that reads release notes");
      await click(button("Draft it"));
      await settle(60);
      expect(one(".bot-create-note")?.textContent).toContain("the tagline");
      expect(preview()?.querySelector(".bot-welcome-name")?.textContent).toBe("Release Scout");
    });

    it("keeps what the person typed on a second draft, and replaces it only when asked", async () => {
      const { reply } = await flow();
      await step("Identity");
      await type("Bot name", "Hawk");
      await step("Start");
      reply.chunks = text(JSON.stringify(DRAFT));
      await type("Describe your bot", "A bot that reads release notes");
      await click(button("Draft it"));
      await settle(60);
      expect(preview()?.querySelector(".bot-welcome-name")?.textContent).toBe("Hawk");
      expect(preview()?.querySelector(".bot-welcome-tagline")?.textContent).toBe("Finds what changed");
      expect(one(".bot-create-note")?.textContent).toContain("name");
      await click(button("Replace what I typed too"));
      expect(preview()?.querySelector(".bot-welcome-name")?.textContent).toBe("Release Scout");
      expect(button("Replace what I typed too")).toBeUndefined();
    });
  });

  describe("write the instructions for me", () => {
    it("shows what the model wrote and changes the field only on Keep", async () => {
      const { reply, asked } = await flow();
      await step("Behaviour");
      await type("Role", "Release researcher");
      await type("Instructions", "Mine.");
      reply.chunks = text("Read the notes. Report what changed.");
      await click(button("Write the instructions for me"));
      await settle(60);
      expect(asked.filter((a) => a.op === "complete")).toHaveLength(1);
      expect(one(".bot-create-proposal")?.textContent).toContain("Read the notes. Report what changed.");
      expect(document.querySelector<HTMLElement>('.bot-create-proposal-text[role="group"][aria-label="The proposed text"]')?.tabIndex).toBe(0); // it scrolls
      expect(ctl<HTMLTextAreaElement>("Instructions").value).toBe("Mine.");
      await click(button("Discard"));
      expect(one(".bot-create-proposal")).toBeNull();
      expect(ctl<HTMLTextAreaElement>("Instructions").value).toBe("Mine.");
      await click(button("Write the instructions for me"));
      await settle(60);
      await click(button("Keep"));
      expect(ctl<HTMLTextAreaElement>("Instructions").value).toBe("Read the notes. Report what changed.");
      expect(one(".bot-create-proposal")).toBeNull();
    });

    it("says why nothing was written", async () => {
      const { reply } = await flow();
      await step("Behaviour");
      await click(button("Write the instructions for me"));
      await settle(40);
      expect(one('[role="alert"]')?.textContent).toContain("Give the bot a role");
      await type("Role", "Release researcher");
      reply.chunks = [{ type: "error", message: "offline" }];
      await click(button("Write the instructions for me"));
      await settle(60);
      expect(one('[role="alert"]')?.textContent).toBe("The draft did not arrive: offline. Nothing was changed.");
      expect(one(".bot-create-proposal")).toBeNull();
    });
  });

  describe("a ready-made bot", () => {
    // The first archetype the template list offers under its own name (Morning briefing's name is the blueprint's there).
    const listed = BOT_ARCHETYPES.find((a) => templateChoices().some((t) => t.id === `archetype:${a.slug}`));
    if (!listed) throw new Error("no archetype listed under its own name");
    const first = listed;
    const pick = () => click(one(`[role="radio"][data-template="archetype:${first.slug}"]`));

    it("comes with its triggers and test cases", async () => {
      const { c, made } = await flow();
      await pick();
      await step("Identity");
      await click(button("Create bot"));
      await settle(120);
      const bot = await c.store.getConversation(made[0]);
      expect(bot).toMatchObject({ bot: true, title: first.title });
      expect(bot?.botTriggers ?? []).toHaveLength(first.triggers?.length ?? 0);
      expect(c.state.conv?.id).toBe(made[0]);
    });

    it.each(["Replace it", "Keep both"])("rejects an old %s action after Cancel in a bot name conflict", async (action) => {
      const { c, made } = await flow();
      await act(async () => { await c.createBot(first.title, "Mine", "My own instructions"); });
      const mine = bots(c)[0].id;
      await pick();
      await step("Identity");
      await click(button("Create bot"));
      await settle(60);
      const ask = one('[role="alertdialog"]');
      expect(ask?.textContent).toContain(first.title);
      expect([...(ask?.querySelectorAll("button") ?? [])].map((b) => b.textContent?.trim()).filter(Boolean)).toEqual(["Cancel", "Keep both", "Replace it"]);
      const stale = button(action);
      const cancel = button("Cancel");
      if (!stale || !cancel) throw new Error("Missing bot conflict controls");
      await act(() => { cancel.click(); stale.click(); });
      await settle(60);
      expect(one('[role="alertdialog"]')).toBeNull();
      expect(made).toEqual([]);
      expect(await c.store.getConversation(mine)).toMatchObject({ botRole: "Mine", botInstructions: "My own instructions" });
      expect(bots(c)).toHaveLength(1);
    });

    it("keeps both under a name of its own", async () => {
      const { c, made } = await flow();
      await act(async () => { await c.createBot(first.title, "Mine", "My own instructions"); });
      const mine = bots(c)[0].id;
      await pick();
      await step("Identity");
      await click(button("Create bot"));
      await settle(60);
      await click(button("Keep both"));
      await settle(120);
      expect(bots(c).map((b) => b.title).sort()).toEqual([first.title, `${first.title} 2`].sort());
      expect(made).toHaveLength(1);
      expect(made[0]).not.toBe(mine);
      expect(await c.store.getConversation(mine)).toMatchObject({ botRole: "Mine" });
    });

    it("replaces the bot it names when told to", async () => {
      const { c, made } = await flow();
      await act(async () => { await c.createBot(first.title, "Mine", "My own instructions"); });
      const mine = bots(c)[0].id;
      await pick();
      await step("Identity");
      await click(button("Create bot"));
      await settle(60);
      await click(button("Replace it"));
      await settle(120);
      expect(made).toEqual([mine]);
      expect(bots(c)).toHaveLength(1);
      expect(await c.store.getConversation(mine)).toMatchObject({ botRole: first.role });
    });
  });

  describe("the create sheet", () => {
    it("is a modal named New bot that closes once the bot is made", async () => {
      const s = stub();
      const c = new Controller(s.mini as never, INIT);
      env.controllers.push(c);
      await c.load();
      let closed = 0;
      const Host = () => { const st = useCtl(c); return <BotCreateSheet c={c} s={st} onClose={() => { closed++; }} />; };
      await act(() => render(<Host />, env.root));
      await settle();
      const sheet = one('.mini-sheet[aria-label="New bot"]');
      expect(sheet?.getAttribute("role")).toBe("dialog");
      expect(sheet?.getAttribute("aria-modal")).toBe("true");
      await step("Identity");
      await type("Bot name", "Scout");
      await click(button("Create bot"));
      await settle(60);
      expect(closed).toBe(1);
      expect(c.state.conv?.title).toBe("Scout");
    });
  });

  it("asks before a new bot that was begun is lost to a stray Escape, and not when nothing was written", async () => {
    const c = new Controller(stub().mini as never, INIT);
    env.controllers.push(c);
    await c.load();
    let closed = 0;
    const Host = () => { const st = useCtl(c); return <BotCreateSheet c={c} s={st} onClose={() => { closed++; }} />; };
    await act(() => render(<Host />, env.root));
    await settle();
    const pressEscape = async () => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await settle(); };
    await pressEscape();
    expect(closed).toBe(1);
    await step("Identity");
    await type("Bot name", "Scout");
    one<HTMLElement>(".mini-sheet input")?.focus();
    await pressEscape();
    expect([closed, document.querySelector(".mini-dialog")?.textContent]).toEqual([1, expect.stringContaining("What you wrote for this bot will be lost.")]);
    await act(async () => { [...document.querySelectorAll<HTMLButtonElement>(".mini-dialog button")].find((b) => b.textContent === "Discard")?.click(); });
    await settle(60);
    expect(closed).toBe(2);
  });

  describe("where a bot is made", () => {
    const start = async () => {
      const s = stub();
      const c = new Controller(s.mini as never, INIT);
      env.controllers.push(c);
      await c.load();
      return { c, ...s };
    };
    const studio = async (c: Controller) => {
      const Host = () => { const st = useCtl(c); return <BotStudioModal c={c} s={st} />; };
      await act(() => { c.openBotStudio(); });
      await act(() => render(<Host />, env.root));
      await settle();
    };
    const chosen = () => one('[role="radio"][aria-checked="true"]')?.getAttribute("data-template");

    it("is the same flow from the chat list's New bot", async () => {
      const { c } = await start();
      await act(() => render(<Chat c={c} />, env.root));
      await settle();
      await makeFromList("New bot");
      const sheet = one('.mini-sheet[aria-label="New bot"]');
      expect(sheet?.querySelector(".bot-create")).toBeTruthy();
      expect(sheet?.querySelector('[role="tablist"][aria-label="Steps"]')).toBeTruthy();
      expect(preview()).toBeTruthy();
      await click(button("Cancel"));
      expect(one(".mini-sheet")).toBeNull();
      expect(bots(c)).toHaveLength(0);
    });

    it("made from the chat list, the bot's chat opens with the keyboard in its message box", async () => {
      const { c } = await start();
      await act(() => render(<Chat c={c} />, env.root));
      await settle();
      await click(button("New bot"));
      await click(one('[role="radio"][data-template="reviewer"]'));
      await click(button("Create bot"));
      await vi.waitFor(() => expect(bots(c).map((b) => b.title)).toEqual(["Code reviewer"]));
      await settle(60);
      expect(one(".mini-sheet")).toBeNull();
      expect(c.state.conv?.id).toBe(bots(c)[0]?.id);
      expect((document.activeElement as HTMLElement | null)?.id).toBe("ag-input");
    });

    it("is the same flow from a Studio template, on that template, and the Studio opens the bot it made", async () => {
      const { c } = await start();
      await studio(c);
      await click(one('.bs-tpl[data-tpl="reviewer"]'));
      expect(one(".bs-main .bot-create")).toBeTruthy();
      expect(chosen()).toBe("reviewer");
      await step("Identity");
      expect(ctl("Bot name").value).toBe("Code reviewer");
      await click(button("Create bot"));
      await settle(60);
      expect(bots(c).map((b) => b.title)).toEqual(["Code reviewer"]);
      expect(c.state.studioBotId).toBe(bots(c)[0]?.id);
      expect(all('.bs-tabs [role="tab"]')).toHaveLength(6);
    });

    it("goes back to the fleet when a Studio draft is cancelled", async () => {
      const { c } = await start();
      await studio(c);
      await click(button("New bot"));
      expect(chosen()).toBe("custom");
      await click(button("Cancel"));
      expect(one(".bot-create")).toBeNull();
      expect(one(".bsx-fleet")).toBeTruthy();
      expect(bots(c)).toHaveLength(0);
    });

    it("opens a ready-made bot from the fleet in the flow, and makes nothing until Create", async () => {
      const { c } = await start();
      await studio(c);
      const a = BOT_ARCHETYPES[0];
      if (!a) throw new Error("no archetype");
      await click(one(`[data-archetype="${a.slug}"] button`));
      await settle();
      expect(chosen()).toBe(`archetype:${a.slug}`);
      expect(bots(c)).toHaveLength(0);
      await step("Identity");
      await click(button("Create bot"));
      await settle(120);
      const made = await c.store.getConversation(c.state.studioBotId ?? "");
      expect(made).toMatchObject({ bot: true, title: a.title });
      expect(made?.botTriggers ?? []).toHaveLength(a.triggers?.length ?? 0);
    });
  });

  describe("the templates to start from", () => {
    it("draws each as the bot it makes: the orb drawn from the template's seed, adding no text", async () => {
      await flow();
      const radios = all('[role="radiogroup"][aria-label="Start from"] [role="radio"]');
      expect(radios).toHaveLength(templateChoices().length);
      radios.forEach((r, i) => {
        const t = templateChoices()[i];
        const face = r.querySelector<HTMLElement>(".mini-bot");
        expect(face?.className).toBe("mini-bot ag-orb");
        expect(face?.hasAttribute("data-plain")).toBe(false);
        expect(face?.style.getPropertyValue("--bot-h")).toBe(String(botLook(templateSeed(t?.id ?? "")).hue));
        expect(face?.textContent ?? "").toBe("");
        expect(r.querySelector("b")?.textContent).toBe(t?.title);
      });
    });

    it("lists each template name once (Morning briefing is a blueprint and an archetype), and the one the draft is on in its place", async () => {
      await flow();
      const titles = () => all('[role="radiogroup"][aria-label="Start from"] [role="radio"] b').map((b) => b.textContent?.trim().toLowerCase());
      expect(titles().filter((t) => t === "morning briefing")).toHaveLength(1);
      expect(new Set(titles()).size).toBe(titles().length);
      await act(() => render(null, env.root));
      await flow(stub(), "archetype:morning-briefing");
      const row = all('[role="radiogroup"][aria-label="Start from"] [role="radio"]').filter((r) => r.querySelector("b")?.textContent === "Morning briefing");
      expect(row.map((r) => [r.getAttribute("data-template"), r.getAttribute("aria-checked")])).toEqual([["archetype:morning-briefing", "true"]]);
    });

    it("gives the live preview the template's orb, kept while the name is typed, until a new look is chosen", async () => {
      await flow(stub(), "reviewer");
      const orb = () => preview()?.querySelector<HTMLElement>(".bot-welcome .mini-bot");
      const hue = () => orb()?.style.getPropertyValue("--bot-h");
      const row = one<HTMLElement>('[role="radio"][data-template="reviewer"] .mini-bot')?.style.getPropertyValue("--bot-h");
      expect(orb()?.className).toBe("mini-bot ag-orb");
      expect(hue()).toBe(row);
      expect(hue()).toBe(String(botLook(templateSeed("reviewer")).hue));
      await step("Identity");
      await type("Bot name", "hawkeye");
      expect(hue()).toBe(row);
      expect(orb()?.style.getPropertyValue("--ag-bot-letter")).toBe("");
      await type("Bot name", "");
      expect(hue()).toBe(row);
    });
  });
});

describe("Bot · entry", () => {
  function stub() {
    const data = new Map<string, unknown>();
    const mini = {
      context: { workspace: "test" }, settings: {}, on: () => () => {},
      kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
      model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
      cap: async (cap: string, op: string, arg: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
        if (cap === "storage.kv" && op === "compareExchange") {
          const expected = arg.expected.present ? arg.expected.value : undefined;
          if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
          if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
          return { swapped: true };
        }
        return { actions: [] };
      },
      capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
      actions: { list: async () => [] },
      activity: { list: async () => [] },
      ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
      invoke: async () => ({ status: "ok", output: {} }),
    };
    return { mini, data };
  }

  const settle = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const one = <T extends Element = HTMLElement>(sel: string) => env.root.querySelector<T>(sel);
  const sheet = (label: string) => document.querySelector<HTMLElement>(`.mini-sheet[aria-label="${label}"]`);
  const click = async (el: Element | null | undefined) => {
    if (!el) throw new Error("Nothing to click");
    await act(async () => { (el as HTMLElement).click(); });
    await settle();
  };

  const pageButton = (name: string) => [...env.root.querySelectorAll<HTMLButtonElement>(".mini-empty button")].find((b) => b.textContent?.trim() === name);
  const filter = (name: string) => [...env.root.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")].find((b) => b.textContent?.trim() === name && !b.closest("header"));
  const listNote = () => one(".ag-list .mini-empty-panel");

  async function start() {
    const c = new Controller(stub().mini as never, init);
    env.controllers.push(c);
    await c.load();
    await act(() => render(<Chat c={c} />, env.root));
    await settle();
    return c;
  }

  describe("Mail and Work before a bot exists", () => {
    it("are rows of the header's More menu from the start", async () => {
      await start();
      expect(await moreRow("Bot mail")).toBeTruthy();
      expect(await moreRow("Bot work")).toBeTruthy();
      await closeMore();
    });

    it("Mail says what it is for and offers to make a bot", async () => {
      await start();
      await pickMore("Bot mail");
      await settle();
      await vi.waitFor(() => { expect(one(".mini-empty .et")?.textContent?.trim()).toBe("No bots yet"); });
      expect(one(".mini-empty")?.textContent).toContain("mail");
      await click(pageButton("New bot"));
      expect(sheet("New bot")).not.toBeNull();
    });

    it("Work says what it is for and offers to make a bot", async () => {
      await start();
      await pickMore("Bot work");
      await settle();
      await vi.waitFor(() => { expect(one(".mini-empty .et")?.textContent?.trim() ?? "").toMatch(/^(No bots yet|Team work only)$/); });
      await click(pageButton("New bot"));
      expect(sheet("New bot")).not.toBeNull();
    });

    it("stay in the header's More menu once a bot exists", async () => {
      const c = await start();
      await act(async () => { await c.createBot("Scout", "Researcher", "Be brief", { mode: "ask" }); });
      await settle();
      expect(await moreRow("Bot mail")).toBeTruthy();
      expect(await moreRow("Bot work")).toBeTruthy();
      await closeMore();
    });
  });

  describe("the chat list's Bots filter with no bot", () => {
    it("offers to make one, beside the way back to all chats", async () => {
      const c = await start();
      await act(async () => { await c.newChat(); await c.send("Hello"); });
      await vi.waitFor(() => expect(c.state.convs.length).toBeGreaterThan(0));
      await settle(60);
      await click(filter("Bots"));
      expect(listNote()?.textContent).toContain("No bots yet");
      const actions = [...(listNote()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].map((b) => b.textContent?.trim());
      expect(actions).toEqual(["New bot", "Show all chats"]);
      await click(listNote()?.querySelector<HTMLButtonElement>("button"));
      expect(sheet("New bot")).not.toBeNull();
    });

    it("offers nothing to make when the filter that is empty is not Bots", async () => {
      const c = await start();
      await act(async () => { await c.newChat(); await c.send("Hello"); });
      await vi.waitFor(() => expect(c.state.convs.length).toBeGreaterThan(0));
      await settle(60);
      const first = c.state.conv?.id;
      await act(async () => { await c.newChat(); await c.send("Hello again"); });
      await vi.waitFor(() => expect(c.state.convs.length).toBeGreaterThan(1));
      await settle(60);
      // Unread is there to choose while a chat is unread, and stays chosen once the last one has been read.
      expect(filter("Unread")).toBeUndefined();
      const mark = (unread: boolean) => act(() => { c.set({ convs: c.state.convs.map((x) => (x.id === first ? { ...x, unread } : x)) }); });
      await mark(true);
      await click([...env.root.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")].find((b) => b.textContent?.trim().startsWith("Unread")));
      await mark(false);
      expect([...(listNote()?.querySelectorAll("button") ?? [])].map((b) => b.textContent?.trim())).toEqual(["Show all chats"]);
    });
  });
});

describe("Bot · face-sites", () => {
  type Listener = (v: unknown) => void;
  type CasArg = { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } };

  function stub() {
    const kv = new Map<string, unknown>();
    const listeners = new Map<string, Set<Listener>>();
    const mini = {
      context: { workspace: "local:w" },
      settings: {},
      on(ev: string, cb: Listener) {
        const set = listeners.get(ev) ?? new Set<Listener>();
        listeners.set(ev, set);
        set.add(cb);
        return () => set.delete(cb);
      },
      kv: {
        get: async (k: string) => kv.get(k),
        set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)),
        delete: async (k: string) => void kv.delete(k),
      },
      model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
      cap: async (c: string, op: string, arg: CasArg) => {
        if (c === "storage.kv" && op === "compareExchange") {
          const old = kv.get(arg.key);
          const expected = arg.expected.present ? arg.expected.value : undefined;
          if (JSON.stringify(old) !== JSON.stringify(expected)) return { swapped: false };
          if (arg.replacement.present) kv.set(arg.key, structuredClone(arg.replacement.value)); else kv.delete(arg.key);
          return { swapped: true };
        }
        return c === "actions.invoke" && op === "list" ? { actions: [] } : {};
      },
      capStream: async function* () {
        yield { type: "text", text: "Sure." };
        yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
      },
      actions: { list: async () => [] },
      ui: { setTitle() {}, island() {}, openView() {} },
      invoke: async () => ({ status: "ok", output: {} }),
    };
    return { mini, kv };
  }

  const INIT = { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never;

  async function controller(s = stub()) {
    const c = new Controller(s.mini as never, INIT);
    await c.load({ openLast: false });
    return { c, s };
  }

  /** A workspace with the bot Scout, a plain chat, and a new chat open (so neither is the one being looked at). */
  async function workspace() {
    const { c } = await controller();
    await c.createBot("Scout", "Reviewer", "Review code.");
    const scout = c.state.conv?.id ?? "";
    c.newChat();
    return { c, scout };
  }

  const hue = (id: string) => String(botLook(id).hue);
  const drawnHue = (el: Element | null | undefined) => el?.querySelector<HTMLElement>(".mini-bot")?.style.getPropertyValue("--bot-h");

  describe("a bot's avatar where the app names it", () => {
    it("is in the command palette's row for the bot, and a command keeps its icon", async () => {
      const { c, scout } = await workspace();
      const cmds = paletteCommands(c, c.state);
      expect(cmds.find((x) => x.id === `open.${scout}`)?.botId).toBe(scout);
      expect(cmds.find((x) => x.id === "chat.new")?.botId).toBeUndefined();
      await act(() => c.togglePalette(true));
      await act(() => render(<CommandPalette c={c} s={c.state} />, env.root));
      const rows = [...env.root.querySelectorAll(".ag-palette-item")];
      const row = rows.find((r) => r.textContent?.includes("Scout"));
      expect(drawnHue(row)).toBe(hue(scout));
      expect(row?.querySelector(".mini-bot")?.getAttribute("data-state")).toBe("idle");
      expect(rows.find((r) => r.textContent?.includes("New chat"))?.querySelector(".mini-bot")).toBeNull();
    });

    it("is in the @ mention menu beside the bot, and a skill keeps its icon", async () => {
      const { c, scout } = await workspace();
      const s = { ...c.state, skills: [{ id: "profile:bug-hunt", name: "bug-hunt", description: "Find a bug", source: "profile" }] };
      const items = mentionItems(s, "@", { kind: "bot", query: "", start: 0, end: 1 } as never);
      expect(items.map((x) => x.kind)).toContain("bot");
      await act(() => render(<MentionMenu s={s} items={items} active={0} onPick={() => undefined} />, env.root));
      const rows = [...env.root.querySelectorAll(".mrow")];
      expect(drawnHue(rows.find((r) => r.textContent?.includes("Scout")))).toBe(hue(scout));
      const others = rows.filter((x) => !x.textContent?.includes("Scout"));
      expect(others.length).toBeGreaterThan(0);
      for (const r of others) expect(r.querySelector(".mini-bot")).toBeNull();
    });

    it("heads the bot's mail", async () => {
      const { c, scout } = await workspace();
      const s = { ...c.state, mail: { loading: false, bots: [{ id: scout, title: "Scout", records: [], unread: 0 }] } };
      await act(() => render(<MailView c={c} s={s} />, env.root));
      expect(drawnHue(env.root.querySelector(".ag-mail-bot header"))).toBe(hue(scout));
    });

    it("heads the bot's work", async () => {
      const { c, scout } = await workspace();
      const s = { ...c.state, work: { loading: false, team: true, bots: [{ id: scout, title: "Scout", tasks: [] }] } };
      await act(() => render(<WorkView c={c} s={s} />, env.root));
      // The page opens with its "Scheduled runs waiting for you" section (shown whenever there are bots), so look in the bot's own.
      expect(drawnHue(env.root.querySelector('.ag-mail-bot[aria-label="Scout: work"] header'))).toBe(hue(scout));
    });

    it("is on the card of a hand-off to the bot, and a sub-task gets a role tile rather than a bot's round face", async () => {
      const { c, scout } = await workspace();
      const step = { id: "st", kind: "tool", title: "Hand off", status: "ok", startedAt: 1, virtual: "handoff", subBotId: scout, subBotTitle: "Scout" } as unknown as Step;
      await act(() => render(<SubagentCard step={step} c={c} />, env.root));
      expect(drawnHue(env.root.querySelector(".sub-card"))).toBe(hue(scout));
      await act(() => render(<SubagentCard step={{ ...step, virtual: "delegate", subBotId: undefined, subBotTitle: undefined } as unknown as Step} c={c} />, env.root));
      // A sub-agent that is no bot is drawn as a tile (AgentFace): the kit's avatar inside `.ag-face`, never a bare bot face.
      expect(env.root.querySelector(".sub-card .ag-face")).not.toBeNull();
      expect([...env.root.querySelectorAll(".sub-card .mini-bot")].every((el) => el.closest(".ag-face"))).toBe(true);
    });

    it("heads the Inspector's Bot tab, beside the bot's name", async () => {
      const { c, scout } = await workspace();
      await act(async () => { await c.open(scout); c.toggleInspector(true, "bot"); });
      await act(() => render(<Inspector c={c} s={c.state} />, env.root));
      const body = env.root.querySelector(".ag-inspector-body");
      expect(body?.textContent).toContain("Scout");
      expect(drawnHue(body)).toBe(hue(scout));
      expect(body?.querySelector(".mini-bot")?.getAttribute("data-state")).toBe("idle");
    });

    // Mail and Work now list only the current roster, so an unknown bot never reaches their headers; the fallback lives
    // in BotFaceOf, which every site uses, so it is checked there.
    it("falls back to the icon for a bot this view does not know", async () => {
      const { c } = await workspace();
      await act(() => render(<h3><BotFaceOf s={c.state} id="gone" size="sm" otherwise={<svg data-fallback="" />} /> Gone</h3>, env.root));
      expect(env.root.querySelector(".mini-bot")).toBeNull();
      expect(env.root.querySelector("svg[data-fallback]")).not.toBeNull();
    });

    it("leaves a bot that is no longer on the roster out of Mail", async () => {
      const { c } = await workspace();
      const s = { ...c.state, mail: { loading: false, bots: [{ id: "gone", title: "Gone", records: [], unread: 0 }] } };
      await act(() => render(<MailView c={c} s={s} />, env.root));
      expect(env.root.querySelector('[aria-label="Gone: mail"]')).toBeNull();
    });
  });

  /** Every bot face in `el` is the bot's orb; a sub-agent's tile (`.ag-face[data-shape="tile"]`) is the only other avatar. */
  function orbsIn(el: ParentNode | null | undefined): HTMLElement[] {
    const faces = [...(el?.querySelectorAll<HTMLElement>(".mini-bot") ?? [])];
    for (const f of faces) {
      if (f.closest('.ag-face[data-shape="tile"]')) expect(f.classList.contains("ag-orb")).toBe(false);
      else expect(f.className).toBe("mini-bot ag-orb");
      expect(f.style.getPropertyValue("--ag-bot-letter")).toBe("");
    }
    return faces.filter((f) => f.classList.contains("ag-orb"));
  }

  describe("a bot is its orb on every surface", () => {
    it("in the chat list, beside the bot's name", async () => {
      const { c, scout } = await workspace();
      await act(() => render(<Chat c={c} />, env.root));
      const orbs = orbsIn(env.root);
      expect(orbs.some((f) => f.style.getPropertyValue("--bot-h") === hue(scout))).toBe(true);
    });

    it("in the side panel's switcher, on its button and in its menu", async () => {
      const { c, scout } = await workspace();
      await act(async () => { await c.open(scout); });
      await act(() => render(<PanelSwitcher c={c} s={c.state} />, env.root));
      const button = env.root.querySelector(".ag-switch-btn");
      expect(orbsIn(button).map((f) => f.style.getPropertyValue("--bot-h"))).toEqual([hue(scout)]);
      await act(() => (button as HTMLButtonElement).click());
      const item = [...env.root.querySelectorAll('[role="menuitemradio"]')].find((r) => r.textContent?.includes("Scout"));
      expect(orbsIn(item).map((f) => f.style.getPropertyValue("--bot-h"))).toEqual([hue(scout)]);
    });

    it("on a delegate's card and a hand-off's, round, where a role is a square tile", async () => {
      const { c, scout } = await workspace();
      for (const virtual of ["delegate", "handoff"]) {
        const step = { id: `st_${virtual}`, kind: "tool", title: "Ask Scout", status: "ok", startedAt: 1, virtual, subBotId: scout, subBotTitle: "Scout", subRole: `bot:${scout}` } as unknown as Step;
        await act(() => render(<SubagentCard step={step} c={c} />, env.root));
        expect(orbsIn(env.root.querySelector(".sub-card")).map((f) => f.style.getPropertyValue("--bot-h"))).toEqual([hue(scout)]);
      }
    });

    it("in a crew card's member row", async () => {
      const { c, scout } = await workspace();
      const step = { id: "crew", kind: "tool", title: "Crew", status: "running", startedAt: 1, virtualKind: "fanout", children: [
        { id: "k1", task: "Ask Scout", role: `bot:${scout}`, status: "running", startedAt: 1 },
        { id: "k2", task: "Look around", role: "explore", status: "done", startedAt: 1, endedAt: 2 },
      ] } as unknown as Step;
      await act(() => render(<CrewCard step={step} c={c} />, env.root));
      const [bot, role] = [...env.root.querySelectorAll(".crew-mhead")];
      expect(orbsIn(bot).map((f) => f.style.getPropertyValue("--bot-h"))).toEqual([hue(scout)]);
      expect(orbsIn(role)).toEqual([]);
      expect(role?.querySelector('.ag-face[data-shape="tile"]')).not.toBeNull();
    });

    it("in a stack of faces (the agents strip and the panel's results), a bot round among the tiles", async () => {
      const { c, scout } = await workspace();
      await act(() => render(<AgentFaceStack s={c.state} agents={[{ id: "a", role: "explore", state: "running" }, { id: "b", role: `bot:${scout}`, state: "done" }]} />, env.root));
      expect(orbsIn(env.root).map((f) => f.style.getPropertyValue("--bot-h"))).toEqual([hue(scout)]);
      expect(env.root.querySelectorAll('.ag-face[data-shape="tile"]')).toHaveLength(1);
    });
  });
});

describe("Bot · header", () => {
  function stub() {
    const data = new Map<string, unknown>();
    const toasts: string[] = [];
    const mini = {
      context: { workspace: "test" }, settings: {}, on: () => () => {},
      kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
      model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
      cap: async (cap: string, op: string, arg: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
        if (cap === "storage.kv" && op === "compareExchange") {
          const expected = arg.expected.present ? arg.expected.value : undefined;
          if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
          if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
          return { swapped: true };
        }
        return { actions: [] };
      },
      capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
      actions: { list: async () => [] },
      activity: { list: async () => [] },
      ui: { setTitle() {}, island() {}, toast(t: string) { toasts.push(t); }, openView() {} },
      invoke: async () => ({ status: "ok", output: {} }),
    };
    return { mini, data, toasts };
  }

  describe("calling a bot", () => {
    it("offers Call beside the name only with a Voice that can, and rings that bot", async () => {
      const calls: unknown[][] = [];
      const { c, mini, id } = await setup();
      await act(() => render(<BotHeader c={c} s={c.state} conv={c.state.conv!} onEdit={() => {}} />, env.root));
      expect(env.root.querySelector('button[aria-label="Call Scout"]')).toBeNull();
      await act(() => render(null, env.root));
      (mini as { link?: unknown }).link = { consume: () => ({ status: { state: "up", peer: { features: ["calls"] } }, on: () => () => {}, call: async (...a: unknown[]) => { calls.push(a); }, close() {} }) };
      await act(() => render(<BotHeader c={c} s={c.state} conv={c.state.conv!} onEdit={() => {}} />, env.root));
      await act(async () => { env.root.querySelector<HTMLButtonElement>('button[aria-label="Call Scout"]')!.click(); });
      expect(calls).toEqual([["start", { source: "agent", call: { id, title: "Scout", kind: "bot" } }]]);
    });
  });

  /** A controller with two bots: Relay, then Scout (the open chat). */
  async function setup() {
    const s = stub();
    const c = new Controller(s.mini as never, init);
    env.controllers.push(c);
    await c.load();
    await act(async () => { await c.createBot("Relay", "Escalations"); });
    await act(async () => { await c.createBot("Scout", "Researcher", "Be brief", { mode: "ask" }); });
    return { c, ...s, id: c.state.conv?.id ?? "" };
  }

  const settle = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const all = <T extends Element = HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)];
  const button = (text: string) => all<HTMLButtonElement>("button").find((b) => b.textContent?.trim() === text);
  const items = () => all<HTMLButtonElement>('[role="menu"][aria-label="More for Scout"] [role="menuitem"]');
  const item = (text: string) => items().find((b) => b.textContent?.trim() === text);
  const click = async (el: HTMLElement | undefined) => {
    if (!el) throw new Error("Nothing to click");
    await act(() => { el.click(); });
  };

  /** The header alone, over a live controller. `edits` counts the times "Edit profile" was chosen. */
  async function header(c: Controller) {
    const edits = { n: 0 };
    const Head = () => {
      const s = useCtl(c);
      return s.conv?.bot ? <BotHeader c={c} s={s} conv={s.conv} onEdit={() => { edits.n++; }} /> : null;
    };
    await act(() => render(<Head />, env.root));
    return edits;
  }
  const openMenu = () => click(env.root.querySelector<HTMLButtonElement>('.bot-presence button[aria-label="More for Scout"]') ?? undefined);

  describe("The bot's header: who it is and what it is doing", () => {
    it("shows the avatar, the name, the role while there is no tagline, and the state in words", async () => {
      const { c } = await setup();
      await header(c);
      const head = env.root.querySelector<HTMLElement>(".bot-presence");
      expect(head?.querySelector(".mini-bot")?.getAttribute("data-state")).toBe("idle");
      expect(head?.querySelector(".bot-presence-name")?.textContent).toBe("Scout");
      expect(head?.querySelector(".bot-presence-tagline")?.textContent).toBe("Researcher");
      expect(head?.querySelector(".bot-presence-state")?.textContent).toBe("New");
    });

    it("shows the bot's own tagline once it has one", async () => {
      const { c, id } = await setup();
      await c.store.updateConversation(id, { botIdentity: { tagline: "Finds things out" } });
      await act(async () => { await c.open(id); });
      await header(c);
      expect(env.root.querySelector(".bot-presence-tagline")?.textContent).toBe("Finds things out");
    });

    it("says a failed last run in words, and draws the avatar in trouble", async () => {
      const { c, id } = await setup();
      await c.store.modifyConversation(id, (cur) => { cur.lastStatus = "error"; });
      await act(async () => { await c.open(id); });
      await header(c);
      expect(env.root.querySelector(".bot-presence-state")?.textContent).toBe("Last run failed");
      expect(env.root.querySelector(".bot-presence .mini-bot")?.getAttribute("data-state")).toBe("trouble");
    });
  });

  describe("The bot's header: one menu", () => {
    it("has the bot itself (which opens its profile), one menu button and no other header buttons", async () => {
      const { c } = await setup();
      await header(c);
      const buttons = [...env.root.querySelectorAll<HTMLButtonElement>(".bot-presence > button, .bot-presence > .ib")];
      expect(buttons.map((b) => b.getAttribute("aria-label") ?? b.getAttribute("title"))).toEqual(["Scout's profile", "More for Scout"]);
      expect(buttons[0]?.getAttribute("aria-haspopup")).toBe("dialog");
      expect(buttons[1]?.getAttribute("aria-haspopup")).toBe("menu");
      expect(buttons[1]?.getAttribute("aria-expanded")).toBe("false");
      expect(button("Task controls")).toBeUndefined();
      expect(button("Open bot settings")).toBeUndefined();
    });

    it("lists Start fresh, Edit profile, Open bot settings, Duplicate, Export and Delete, in that order", async () => {
      const { c } = await setup();
      await header(c);
      await openMenu();
      expect(items().map((b) => b.textContent?.trim())).toEqual(["Start fresh", "Edit profile", "Open bot settings", "Duplicate", "Export", "Delete"]);
      expect(env.root.querySelector('button[aria-label="More for Scout"]')?.getAttribute("aria-expanded")).toBe("true");
    });

    it("Edit profile asks the chat for the bot's settings, and closes the menu", async () => {
      const { c } = await setup();
      const edits = await header(c);
      await openMenu();
      await click(item("Edit profile"));
      expect(edits.n).toBe(1);
      expect(items()).toHaveLength(0);
    });

    it("Open bot settings opens the Studio on this bot", async () => {
      const { c, id } = await setup();
      await header(c);
      await openMenu();
      await click(item("Open bot settings"));
      expect(c.state).toMatchObject({ studioOpen: true, studioBotId: id, studioTab: "overview" });
      expect(document.querySelector('.mini-sheet[aria-label="Bot settings"] .bs-studio')).not.toBeNull();
    });

    it("Duplicate makes a copy under its own name and opens it", async () => {
      const { c, id } = await setup();
      await header(c);
      await openMenu();
      await click(item("Duplicate"));
      await settle(60);
      expect(c.state.convs.filter((x) => x.bot).map((x) => x.title).sort()).toEqual(["Relay", "Scout", "Scout copy"]);
      expect(c.state.conv).toMatchObject({ bot: true, title: "Scout copy", botRole: "Researcher" });
      expect(c.state.conv?.id).not.toBe(id);
    });

    it("says why when a copy cannot be made", async () => {
      const { c, id, toasts } = await setup();
      await header(c);
      await openMenu();
      vi.spyOn(c.store, "getConversation").mockImplementation(async (cid) => (cid === id ? undefined : undefined) as never);
      await click(item("Duplicate"));
      await settle(60);
      expect(toasts.at(-1)).toBe("Could not duplicate Scout: Only a bot can be duplicated.");
    });

    it("Export opens the pack export for this bot alone", async () => {
      const { c } = await setup();
      await header(c);
      await openMenu();
      await click(item("Export"));
      const dialog = document.querySelector<HTMLElement>('[role="dialog"][aria-label="Export Scout"]');
      expect(dialog).not.toBeNull();
      await click([...(dialog?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === "Export pack"));
      await settle();
      const pack = JSON.parse(dialog?.querySelector<HTMLTextAreaElement>('textarea[aria-label="Exported pack"]')?.value ?? "{}");
      expect(pack.bots.map((b: { title: string }) => b.title)).toEqual(["Scout"]);
    });

    it("Delete asks about the bot by name, says what goes with it, and deletes it", async () => {
      const { c, id } = await setup();
      await header(c);
      await openMenu();
      await click(item("Delete"));
      const dialog = document.querySelector<HTMLElement>('[role="alertdialog"][aria-label="Delete Scout"]');
      expect(dialog?.textContent).toContain("Delete Scout?");
      expect(dialog?.textContent).not.toContain("Delete this chat?");
      expect(dialog?.textContent).toContain("its picture, memory, triggers");
      expect(button("Delete chat")).toBeUndefined();
      await vi.waitFor(() => expect(button("Delete bot")?.disabled).toBe(false));
      await click(button("Delete bot"));
      await vi.waitFor(() => { expect(c.state.convs.some((x) => x.id === id)).toBe(false); });
      expect(await c.store.getConversation(id).catch(() => undefined)).toBeFalsy();
    });

    it("Cancel leaves the bot as it was", async () => {
      const { c, id } = await setup();
      await header(c);
      await openMenu();
      await click(item("Delete"));
      await click(button("Cancel"));
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      expect(c.state.convs.some((x) => x.id === id)).toBe(true);
    });
  });

  describe("Deleting from the chat list", () => {
    it("names the bot there too", async () => {
      const { c } = await setup();
      await act(() => render(<Chat c={c} />, env.root));
      await click(env.root.querySelector<HTMLButtonElement>('button[aria-label="Actions for chat Scout"]') ?? undefined);
      await click(all<HTMLButtonElement>('[role="menuitem"]').find((b) => b.textContent?.trim().startsWith("Delete")));
      await settle();
      const dialog = document.querySelector<HTMLElement>('[role="alertdialog"][aria-label="Delete Scout"]');
      expect(dialog?.textContent).toContain("Delete Scout?");
      expect([...(dialog?.querySelectorAll("button") ?? [])].map((b) => b.textContent?.trim())).toEqual(["Delete bot", "Archive instead", "Cancel"]);
    });

    it("still asks about a plain chat as a chat", async () => {
      const { c } = await setup();
      const cv: ConversationSummary = { id: "conv_plain", title: "Notes", updatedAt: 1 };
      await act(() => render(<DeleteConfirm c={c} cv={cv} running={false} onClose={() => {}} />, env.root));
      await settle();
      const dialog = env.root.querySelector<HTMLElement>('[role="alertdialog"][aria-label="Delete chat"]');
      expect(dialog?.textContent).toContain("Delete this chat?");
      expect(dialog?.textContent).not.toContain("picture");
      expect([...(dialog?.querySelectorAll("button") ?? [])].map((b) => b.textContent?.trim())).toEqual(["Delete chat", "Cancel"]);
    });

    it("runs one explicit chat deletion for two confirm clicks in the same tick", async () => {
      const { c } = await setup();
      const cv: ConversationSummary = { id:"conv_fixture", title:"Synthetic chat", updatedAt:1 };
      const remove = vi.spyOn(c, "remove").mockResolvedValue({ forgotten:0, filesDeleted:0, filesAsked:0, filesKept:0 });
      const close = vi.fn();
      await act(() => render(<DeleteConfirm c={c} cv={cv} running={false} onClose={close} />, env.root));
      await settle();
      const confirm = button("Delete chat")!;
      await act(() => { confirm.click(); confirm.click(); });
      expect(remove).toHaveBeenCalledExactlyOnceWith(cv.id, expect.any(Object));
      expect(close).toHaveBeenCalledTimes(1);
    });

    it("keeps Agent-created files when optional cleanup is unchecked immediately before confirmation", async () => {
      const { c } = await setup();
      const cv: ConversationSummary = { id: "conv_fixture", title: "Synthetic chat", updatedAt: 1 };
      vi.spyOn(c, "deletePreview").mockResolvedValue({ learned: [], removable: [{ title: "Synthetic file", app: "fixture" }], kept: [] });
      const remove = vi.spyOn(c, "remove").mockResolvedValue({ forgotten: 0, filesDeleted: 0, filesAsked: 0, filesKept: 0 });
      await act(() => render(<DeleteConfirm c={c} cv={cv} running={false} onClose={() => {}} />, env.root));
      await settle();
      const checkbox = env.root.querySelector<HTMLInputElement>('input[type="checkbox"]');
      const confirm = button("Delete chat");
      if (!checkbox || !confirm) throw new Error("Expected a reviewed chat deletion");
      const check = (checked: boolean) => {
        checkbox.checked = checked;
        checkbox.dispatchEvent(new Event("change", { bubbles: true }));
      };
      await act(() => check(true));
      expect(checkbox.checked).toBe(true);
      await act(() => { check(false); confirm.click(); });
      expect(remove).toHaveBeenCalledExactlyOnceWith(cv.id, { forgetMemory: false, deleteFiles: false });
    });

    it("waits for the cleanup preview and never selects optional cleanup after an unreadable preview", async () => {
      const { c } = await setup();
      const cv: ConversationSummary = { id:"conv_fixture", title:"Synthetic chat", updatedAt:1 };
      let fail!: (error: Error) => void;
      vi.spyOn(c, "deletePreview").mockReturnValue(new Promise((_resolve, reject) => { fail = reject; }));
      const remove = vi.spyOn(c, "remove").mockResolvedValue({ forgotten:0, filesDeleted:0, filesAsked:0, filesKept:0 });
      await act(() => render(<DeleteConfirm c={c} cv={cv} running={false} onClose={() => {}} />, env.root));
      expect(button("Delete chat")?.disabled).toBe(true);
      expect(remove).not.toHaveBeenCalled();
      await act(() => { fail(new Error("Preview unavailable")); });
      await vi.waitFor(() => expect(button("Delete chat")?.disabled).toBe(false));
      expect(env.root.textContent).toContain("couldn’t check related notes or files");
      await click(button("Delete chat"));
      expect(remove).toHaveBeenCalledExactlyOnceWith(cv.id, { forgetMemory:false, deleteFiles:false });
    });

    it("says a run is stopped first while one is going", async () => {
      const { c } = await setup();
      const cv: ConversationSummary = { id: "conv_plain", title: "Notes", updatedAt: 1 };
      await act(() => render(<DeleteConfirm c={c} cv={cv} running onClose={() => {}} />, env.root));
      expect(env.root.textContent).toContain("The run going in it stops first.");
    });
  });

  it.each([false, true])("cancels an Agent deletion before its old button can act (bare: %s)", async (bare) => {
    const { c } = await setup();
    const cv: ConversationSummary = { id: "conv_fixture", title: "Synthetic chat", updatedAt: 1 };
    vi.spyOn(c, "deletePreview").mockResolvedValue({ learned: [], removable: [], kept: [] });
    const remove = vi.spyOn(c, "remove").mockResolvedValue({ forgotten: 0, filesDeleted: 0, filesAsked: 0, filesKept: 0 });
    const close = vi.fn();
    const draw = (key: string) => render(<DeleteConfirm key={key} bare={bare} c={c} cv={cv} running={false} onClose={close} />, env.root);
    await act(() => draw("old-review"));
    await settle();
    const cancel = button("Cancel"), old = button("Delete chat");
    if (!cancel || !old) throw new Error("Missing deletion confirmation");
    expect(old.disabled).toBe(false);
    await act(() => { cancel.click(); old.click(); });
    expect(remove).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
    await act(() => draw("new-review"));
    await settle();
    const fresh = button("Delete chat");
    if (!fresh) throw new Error("Missing fresh deletion confirmation");
    await act(() => { fresh.click(); fresh.click(); });
    expect(remove).toHaveBeenCalledExactlyOnceWith(cv.id, { forgetMemory: false, deleteFiles: false });
    expect(close).toHaveBeenCalledTimes(2);
  });

  it("cannot delete a chat through a confirmation retained after switching targets", async () => {
    const { c } = await setup();
    const first: ConversationSummary = { id: "fixture-first", title: "First synthetic chat", updatedAt: 1 };
    const second: ConversationSummary = { id: "fixture-second", title: "Second synthetic chat", updatedAt: 1 };
    const close = vi.fn();
    vi.spyOn(c, "deletePreview").mockResolvedValue({ learned: [], removable: [], kept: [] });
    const remove = vi.spyOn(c, "remove").mockResolvedValue({ forgotten: 0, filesDeleted: 0, filesAsked: 0, filesKept: 0 });
    const draw = (cv: ConversationSummary) => render(<DeleteConfirm c={c} cv={cv} running={false} onClose={close} />, env.root);
    await act(() => draw(first));
    await settle();
    const stale = button("Delete chat");
    if (!stale || stale.disabled) throw new Error("Missing initial deletion confirmation");
    await act(() => {
      draw(second);
      stale.click();
    });
    expect(remove).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    await settle();
    await click(button("Delete chat"));
    expect(remove).toHaveBeenCalledExactlyOnceWith(second.id, { forgetMemory: false, deleteFiles: false });
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe("Bot · health-vocabulary-ui", () => {
  const rt = (o: Partial<BotRuntimeState> = {}): BotRuntimeState => ({
    id: "b1", title: "Scout", role: "", mode: "ask", enabled: true, paused: false, circuitState: "closed", consecutiveFailures: 0,
    deadLetterCount: 0, triggerCount: 1, lastStatus: "done", updatedAt: 1, ...o,
  }) as BotRuntimeState;
  const HEALTH = { circuitOpen: true, consecutiveFailures: 3, totalRuns: 3, successRuns: 0, failedRuns: 3 };
  const pending = (n: number) => Array.from({ length: n }, () => ({ conversationId: "b1", status: "pending" as const }));
  /** The same bot as a chat row and the view around it, for `botStanding`. */
  const row = (o: Record<string, unknown> = {}) => ({ id: "b1", lastStatus: "done", ...o });
  const view = (deadLetters: ReturnType<typeof pending> = []) => ({ sessions: {}, runs: {}, deadLetters }) as never;

  /** Each state, as Fleet's runtime state says it and as a chat row says it, with the words and colour every surface must use. */
  const STATES = [
    { name: "circuit open", runtime: rt({ circuitState: "open", paused: true }), source: row({ botHealth: HEALTH }), dead: 0, tone: "danger", label: "Stopped after repeated failures" },
    { name: "failed runs wait", runtime: rt({ deadLetterCount: 2 }), source: row(), dead: 2, tone: "danger", label: "2 failed runs wait for a retry" },
    { name: "last run failed", runtime: rt({ lastStatus: "error" }), source: row({ lastStatus: "error" }), dead: 0, tone: "danger", label: "Last run failed" },
    { name: "failing in a row", runtime: rt({ circuitState: "half_open", consecutiveFailures: 1 }), source: row({ lastStatus: "error" }), dead: 0, tone: "danger", label: "Last run failed" },
    { name: "triggers off", runtime: rt({ paused: true }), source: row({ botTriggersOff: true }), dead: 0, tone: "warn", label: "Paused: its triggers are off" },
    { name: "ready", runtime: rt(), source: row(), dead: 0, tone: "ok", label: "Ready" },
    { name: "archived", runtime: rt({ enabled: false }), source: row({ archived: true }), dead: 0, tone: "", label: "Archived" },
  ] as const;

  /** Renders the Inspector's Bot tab for one bot row and view, and hands back its pill's text and inline paint plus a reference Pill's paint per kind. */
  const inspectorPill = async (source: Record<string, unknown>, deadLetters: unknown, kinds: readonly ("ok" | "warn" | "danger" | "neutral")[] = []) => {
    const root = document.createElement("div");
    document.body.append(root);
    const conv = { title: "Scout", createdAt: 1, updatedAt: 1, history: [], items: [], bot: true, ...source };
    const s = { inspectorOpen: true, inspectorTab: "bot", conv, session: { running: false }, sessions: {}, runs: {}, deadLetters } as unknown as UiState;
    const c = { mini: { context: {} }, todoItems: () => [], canPreviewTaskGraphProgress: () => false } as unknown as Controller;
    try {
      await act(() => render(<Inspector c={c} s={s} />, root));
      const pill = root.querySelector("b")?.nextElementSibling;
      const refs: Record<string, string | null | undefined> = {};
      for (const k of kinds) {
        const ref = document.createElement("div");
        await act(() => render(<Pill kind={k}>x</Pill>, ref));
        refs[k] = ref.firstElementChild?.getAttribute("style");
        await act(() => render(null, ref));
      }
      return { text: pill?.textContent, style: pill?.getAttribute("style"), refs, all: root.textContent };
    } finally {
      await act(() => render(null, root));
      root.remove();
    }
  };

  describe("one health vocabulary", () => {
    it.each(STATES)("$name reads the same from Fleet's runtime state and from a chat row", (st) => {
      expect(botHealth(runtimeStanding(st.runtime))).toEqual({ tone: st.tone, label: st.label });
      expect(botHealth(botStanding(view(pending(st.dead)), st.source as never))).toEqual({ tone: st.tone, label: st.label });
    });
    it("Fleet's row says the same words and colour (except On demand, which says how a bot starts)", () => {
      for (const st of STATES) expect(fleetTone(st.runtime)).toEqual({ tone: st.tone, label: st.label });
      expect(fleetTone(rt({ triggerCount: 0 }))).toEqual({ tone: "", label: "On demand" });
      expect(fleetTone(rt({ triggerCount: 0, lastStatus: "error" })).label).toBe("Last run failed"); // trouble comes before how it starts
    });
    it("has a colour for every standing, and only trouble is danger", () => {
      const whys = Object.keys(STANDING_TONES) as BotStandingWhy[];
      expect(whys).toHaveLength(18);
      expect(whys.filter((w) => STANDING_TONES[w] === "danger").sort()).toEqual(["circuit", "failed", "retry"]);
      expect(STANDING_TONES.ready).toBe("ok");
    });
    it("the fleet's tiles use the shared words", () => {
      const labels = fleetStats([rt()]).map((t) => t[0]);
      expect(labels).toEqual(["Bots", "Running by themselves", TILE_WORDS.onDemand, TILE_WORDS["triggers-off"], TILE_WORDS.circuit, TILE_WORDS.retry]);
      expect(TILE_WORDS).toEqual({ circuit: "Stopped after failures", retry: "Failed runs waiting", "triggers-off": "Paused", onDemand: "On demand" });
    });
  });

  describe("Bot Studio and the Inspector say the same words", () => {
    it.each(STATES)("Studio's bot list says $name in the shared words", (st) => {
      expect(botHealthTone(view(pending(st.dead)), st.source as never)).toEqual({ tone: st.tone, label: st.label });
    });
    it("Studio says what a bot that is working or waiting is doing, as the chat header does", () => {
      const s = { sessions: {}, runs: {}, deadLetters: [] } as never;
      expect(botHealthTone(s, row({ lastStatus: "running" }) as never)).toEqual({ tone: "warn", label: "Working" });
      expect(botHealthTone(s, row({ lastStatus: "waiting" }) as never)).toEqual({ tone: "warn", label: "Needs you" });
      expect(botHealthTone(s, row({ lastStatus: undefined, freshAt: undefined }) as never)).toEqual({ tone: "", label: "New" });
    });
    it.each(STATES)("the Inspector's Bot tab pill says $name in the shared words and colour", async (st) => {
      const got = await inspectorPill(st.source, pending(st.dead), ["ok", "warn", "danger", "neutral"]);
      expect(got.text).toBe(st.label);
      expect(got.all).not.toContain("Stopped itself");
      const kind = st.tone || "neutral";
      expect(got.style).toBe(got.refs[kind]);
      // The check has teeth: no other kind paints the same.
      for (const other of ["ok", "warn", "danger", "neutral"]) if (other !== kind) expect(got.style).not.toBe(got.refs[other]);
    });
  });

  describe("the retry standing is view-scoped in Studio and the Inspector, host-wide in Fleet", () => {
    const RETRY = "2 failed runs wait for a retry";
    const READY = { tone: "ok", label: "Ready" };
    const elsewhere = Array.from({ length: 2 }, () => ({ conversationId: "other", status: "pending" as const }));

    it("Fleet reads the host-wide count: the retry words", () => {
      expect(fleetTone(rt({ deadLetterCount: 2 }))).toEqual({ tone: "danger", label: RETRY });
    });
    it("(a) with the dead-letter list not loaded, Studio and the Inspector say Ready", async () => {
      expect(botHealthTone({ sessions: {}, runs: {}, deadLetters: undefined } as never, row() as never)).toEqual(READY);
      expect((await inspectorPill(row(), undefined)).text).toBe("Ready");
    });
    it("(b) with the list holding another bot's entries, Studio and the Inspector say Ready", async () => {
      expect(botHealthTone(view(elsewhere as never), row() as never)).toEqual(READY);
      expect((await inspectorPill(row(), elsewhere)).text).toBe("Ready");
    });
    it("(c) with the list covering the bot, Studio and the Inspector say the retry words", async () => {
      expect(botHealthTone(view(pending(2)), row() as never)).toEqual({ tone: "danger", label: RETRY });
      expect((await inspectorPill(row(), pending(2))).text).toBe(RETRY);
    });
  });
});

describe("Bot · hero", () => {
  function stub() {
    const data = new Map<string, unknown>();
    const mini = {
      context: { workspace: "test" }, settings: {}, on: () => () => {},
      kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
      model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
      cap: async (cap: string, op: string, arg: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
        if (cap === "storage.kv" && op === "compareExchange") {
          const expected = arg.expected.present ? arg.expected.value : undefined;
          if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
          if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
          return { swapped: true };
        }
        return { actions: [] };
      },
      capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
      actions: { list: async () => [] },
      activity: { list: async () => [] },
      ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
      invoke: async () => ({ status: "ok", output: {} }),
    };
    return { mini, data };
  }

  const settle = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const one = <T extends Element = HTMLElement>(sel: string) => env.root.querySelector<T>(sel);
  const click = async (el: Element | null | undefined) => {
    if (!el) throw new Error("Nothing to click");
    await act(async () => { (el as HTMLElement).click(); });
    await settle();
  };

  const all = <T extends Element = HTMLElement>(sel: string) => [...env.root.querySelectorAll<T>(sel)];

  /** A controller with the whole chat drawn, and no bot yet. */
  async function start() {
    const c = new Controller(stub().mini as never, init);
    env.controllers.push(c);
    await c.load();
    await act(() => render(<Chat c={c} />, env.root));
    await settle();
    return c;
  }

  /** Makes a bot; returns its id. The chat it opens is left open. */
  async function make(c: Controller, name: string, role = "Researcher") {
    await act(async () => { await c.createBot(name, role, "Be brief", { mode: "ask" }); });
    return c.state.conv?.id ?? "";
  }

  const row = () => one('.hero-bots[aria-label="Your bots"]');
  const picks = () => all<HTMLButtonElement>(".hero-bots .hero-bot");
  const names = () => picks().map((b) => b.querySelector(".hero-bot-name")?.textContent?.trim());

  /** Says when a bot last ran, so the order has something to go on. */
  const ranAt = (c: Controller, id: string, at: number) =>
    act(async () => { await c.store.modifyConversation(id, (cur) => { cur.botHealth = { ...cur.botHealth, lastRunAt: at } as BotHealth; }); });

  /** Leaves the open chat for the screen with no chat open. */
  const leave = async (c: Controller) => { await act(async () => { c.newChat(); }); await settle(60); };

  describe("the empty chat screen's bots", () => {
    it("has no row when there is no bot", async () => {
      await start();
      expect(one(".ag-hero")).not.toBeNull();
      expect(row()).toBeNull();
    });

    it("offers each bot by avatar and name, the one active most recently first", async () => {
      const c = await start();
      const scout = await make(c, "Scout");
      const relay = await make(c, "Relay", "Escalations");
      const hawk = await make(c, "Hawk");
      await ranAt(c, scout, Date.now() - 60_000);
      await ranAt(c, relay, Date.now() - 5_000);
      await ranAt(c, hawk, Date.now() - 3_600_000);
      await leave(c);
      expect(one(".ag-hero")).not.toBeNull();
      expect(row()).not.toBeNull();
      expect(names()).toEqual(["Relay", "Scout", "Hawk"]);
      expect(picks().every((b) => b.querySelector(".mini-bot"))).toBe(true);
      expect(picks()[0]?.querySelector(".mini-bot")?.getAttribute("data-state")).toBe("idle");
    });

    it("says in words what each bot is doing, for someone who cannot see the avatar", async () => {
      const c = await start();
      await make(c, "Scout");
      await leave(c);
      expect(picks()[0]?.textContent).toContain("New");
      expect(picks()[0]?.getAttribute("title")).toBe("New");
    });

    it("opens the chosen bot's chat", async () => {
      const c = await start();
      const scout = await make(c, "Scout");
      await make(c, "Relay");
      await leave(c);
      expect(c.state.conv).toBeUndefined();
      await click(picks().find((b) => b.textContent?.includes("Scout")));
      await settle(60);
      expect(c.state.conv?.id).toBe(scout);
      expect(one(".ag-hero")).toBeNull();
      expect(one(".bot-presence-name")?.textContent).toBe("Scout");
    });

    it("leaves out a bot that was put away", async () => {
      const c = await start();
      const scout = await make(c, "Scout");
      await make(c, "Relay");
      await act(async () => { await c.store.modifyConversation(scout, (cur) => { cur.archived = true; }); });
      await leave(c);
      expect(names()).toEqual(["Relay"]);
    });

    it("shows a handful, and points at the Bots page for the rest", async () => {
      const c = await start();
      for (let i = 0; i <= HERO_BOTS_MAX; i++) await make(c, `Bot ${i + 1}`);
      await leave(c);
      expect(picks()).toHaveLength(HERO_BOTS_MAX);
      const more = all<HTMLButtonElement>(".hero-bots button").find((b) => b.textContent?.trim() === `All ${HERO_BOTS_MAX + 1} bots`);
      expect(more).toBeDefined();
      await click(more);
      expect(one(".bots-home")).not.toBeNull();
      expect(await moreOn("Bots")).toBe(true);
    });

    it("has no pointer to the rest when every bot fits", async () => {
      const c = await start();
      await make(c, "Scout");
      await leave(c);
      expect(all(".hero-bots button")).toHaveLength(1);
    });
  });
});

describe("Bot · history-studio", () => {
  const need = <T,>(value: T | null | undefined, what: string): T => {
    if (value == null) throw new Error(`missing ${what}`);
    return value;
  };

  const h = studioHarness();

  const profile = () => h.panel("overview");
  const history = () => {
    const el = h.section("overview", "History");
    if (!el) throw new Error("No History section");
    return el;
  };
  const rows = () => [...history().querySelectorAll<HTMLElement>(".bs-history > li")];
  /** What each row says changed, newest first. */
  const lines = () => rows().map((r) => r.querySelector(".bs-history-what")?.textContent?.trim() ?? "");
  const restoreIn = (row: HTMLElement | undefined) => (row ? h.button("Restore", row) : undefined);
  const kept = (data: Map<string, unknown>, id: string) => (data.get(K.botHistory(id)) ?? []) as BotVersion[];
  const named = <T extends HTMLElement = HTMLInputElement>(label: string) => h.field<T>(label, profile());
  const saveProfile = async () => { await h.click(h.button("Save profile", profile())); };

  describe("what keeps a version", () => {
    it("saving the profile: history starts with the bot as it was, then the save", async () => {
      const { c, data, scout } = await h.setup();
      await h.open(c, scout);
      await h.type(named("Tagline"), "Finds things out");
      await saveProfile();
      const list = kept(data, scout);
      expect(list).toHaveLength(2);
      expect(list[0]?.settings.botIdentity?.tagline).toBe("Finds things out");
      expect(list[1]?.settings.botIdentity?.tagline).toBeUndefined();
      expect(list[1]?.title).toBe("Scout");
    });

    it("saving how it behaves", async () => {
      const { c, data, scout } = await h.setup();
      await act(async () => { await c.configureBot(scout, "Editor", "Be brief"); });
      expect(kept(data, scout).map((v) => v.settings.botRole)).toEqual(["Editor", "Researcher"]);
    });

    it("not a save that changed nothing", async () => {
      const { c, data, scout } = await h.setup();
      await act(async () => { await c.configureBot(scout, "Researcher", "Be brief"); });
      expect(kept(data, scout)).toHaveLength(1);
    });

    it("not its triggers: they are not part of a version", async () => {
      const { c, data, scout } = await h.setup();
      await act(async () => { await c.saveBotTriggers(scout, [{ id: "t1", kind: "event", label: "Deploys", enabled: true, eventTopic: "deploy.finished" }]); });
      expect(kept(data, scout)).toHaveLength(0);
    });

    it("the save stands when history cannot be read or written, and nothing is said to have failed", async () => {
      let broken = "";
      const { c, data, scout } = await h.setup({ kvGet: (key, stored) => { if (key === broken) throw new Error("storage is away"); return stored; } });
      broken = K.botHistory(scout);
      await h.open(c, scout);
      await h.type(named("Tagline"), "Finds things out");
      await saveProfile();
      expect((h.stored(data, scout)?.botIdentity as { tagline?: string } | undefined)?.tagline).toBe("Finds things out");
      expect([...profile().querySelectorAll(".bs-savebar [role='alert']")]).toHaveLength(0);
    });

    it("is deleted with the bot", () => {
      expect(convKeys("b1")).toContain(K.botHistory("b1"));
    });
  });

  describe("the Profile tab's history", () => {
    it("sits between the preview and the export, and says there is none yet for a bot never saved", async () => {
      const { c, scout } = await h.setup();
      await h.open(c, scout);
      expect(h.sections("overview")).toEqual(["Identity", "First words", "Preview", "History", "Export this bot"]);
      expect(rows()).toHaveLength(0);
      expect(history().textContent).toContain("No earlier versions yet");
    });

    it("lists the saves newest first, each with what changed, and marks the one the bot is on", async () => {
      const { c, scout } = await h.setup();
      await h.open(c, scout);
      await h.type(named("Tagline"), "Finds things out");
      await saveProfile();
      await h.type(named("Name"), "Hawk");
      await h.type(named<HTMLTextAreaElement>("About"), "Reads the release notes.");
      await saveProfile();
      expect(lines()).toEqual(["Changed the name and about text", "Changed the tagline", "The earliest version kept"]);
      expect(rows()[0]?.textContent).toContain("Current");
      expect(restoreIn(rows()[0])).toBeUndefined();
      expect(restoreIn(rows()[1])).toBeTruthy();
      expect(restoreIn(rows()[2])).toBeTruthy();
    });

    it("ties each Restore to the version it puts back", async () => {
      const { c, scout } = await h.setup();
      await h.open(c, scout);
      await h.type(named("Tagline"), "Finds things out");
      await saveProfile();
      const b = restoreIn(rows()[1]);
      const described = b?.getAttribute("aria-describedby");
      expect(described).toBeTruthy();
      expect(document.getElementById(described ?? "")?.textContent).toContain("The earliest version kept");
    });

    it("marks none as current when the bot was changed some other way since", async () => {
      const { c, data, scout } = await h.setup();
      await h.open(c, scout);
      await h.type(named("Tagline"), "Finds things out");
      await saveProfile();
      await h.patchBot(c, data, scout, { botRole: "Imported" });
      await h.settle();
      expect(history().textContent).not.toContain("Current");
      expect(rows().every((r) => !!restoreIn(r))).toBe(true);
    });

    it("checks unavailable Bot History once per Retry and keeps the recorded versions intact", async () => {
      let broken = "";
      const { c, data, scout } = await h.setup({ kvGet: (key, stored) => { if (key === broken) throw new Error("unavailable"); return stored; } });
      await act(async () => { await c.configureBot(scout, "Editor", "Be brief"); });
      broken = K.botHistory(scout);
      await h.open(c, scout);
      const retry = need(h.button("Retry", history()), "Retry button");
      const load = c.loadBotHistory.bind(c);
      let release = () => {};
      const held = new Promise<void>(resolve => { release = resolve; });
      const read = vi.spyOn(c, "loadBotHistory").mockImplementation(async id => { await held; await load(id); });
      broken = "";
      retry.focus();
      try {
        await act(() => { retry.click(); retry.click(); });
        expect(read.mock.calls).toEqual([[scout]]);
        expect(history().querySelector("[role='status']")?.textContent).toBe("Checking saved history…");
        expect(history().querySelector("[role='alert']")).toBeNull();
        expect(retry.getAttribute("aria-busy")).toBe("true");
        expect(document.activeElement).toBe(retry);
      } finally { await act(async () => { release(); await held; }); }
      await vi.waitFor(() => expect(lines()).toEqual(["Changed the role", "The earliest version kept"]));
      expect(kept(data, scout)).toHaveLength(2);
    });

    it("says it could not load, with a Retry, when the read fails; never that there is none", async () => {
      let broken = "";
      const { c, data, scout } = await h.setup({ kvGet: (key, stored) => { if (key === broken) throw new Error("storage is away"); return stored; } });
      await act(async () => { await c.configureBot(scout, "Editor", "Be brief"); });
      broken = K.botHistory(scout);
      await h.open(c, scout);
      expect(history().querySelector("[role='alert']")?.textContent).toContain("Could not load its history");
      expect(history().textContent).not.toContain("No earlier versions yet");
      broken = "";
      await h.click(h.button("Retry", history()));
      expect(lines()).toEqual(["Changed the role", "The earliest version kept"]);
      expect(kept(data, scout)).toHaveLength(2);
    });
  });

  describe("restoring a version", () => {
    it("puts the bot back, shows it in the fields, and is itself a new version that names the one restored", async () => {
      const { c, data, scout } = await h.setup();
      await h.open(c, scout);
      await h.type(named("Name"), "Hawk");
      await h.type(named("Tagline"), "Finds things out");
      await saveProfile();
      await h.click(restoreIn(rows()[1]));
      expect(h.stored(data, scout)?.title).toBe("Scout");
      expect((h.stored(data, scout)?.botIdentity as { tagline?: string } | undefined)?.tagline).toBeUndefined();
      expect(named("Name").value).toBe("Scout");
      expect(named("Tagline").value).toBe("");
      expect(rows()).toHaveLength(3);
      expect(lines()[0]).toMatch(/^Restored the version from /);
      expect(rows()[0]?.textContent).toContain("Current");
      expect([...history().querySelectorAll("[role='status']")].map((x) => x.textContent?.trim())).toContain("Restored as a new version, so it can be undone.");
    });

    it("can be undone by restoring the version before it", async () => {
      const { c, data, scout } = await h.setup();
      await h.open(c, scout);
      await h.type(named("Tagline"), "Finds things out");
      await saveProfile();
      await h.click(restoreIn(rows()[1]));
      await h.click(restoreIn(rows()[1]));
      expect((h.stored(data, scout)?.botIdentity as { tagline?: string } | undefined)?.tagline).toBe("Finds things out");
      expect(rows()).toHaveLength(4);
    });

    it("clears a setting the bot did not have then", async () => {
      const { c, data, scout } = await h.setup();
      await act(async () => { await c.configureBot(scout, "Researcher", "Be brief", { persona: "friendly", maxSteps: 7 }); });
      expect(h.stored(data, scout)?.botPersona).toBe("friendly");
      await h.open(c, scout);
      await h.click(restoreIn(rows()[1]));
      expect(h.stored(data, scout)?.botPersona).toBeUndefined();
      expect(h.stored(data, scout)?.botMaxSteps).toBeUndefined();
    });

    it("leaves its triggers as they are now", async () => {
      const { c, data, scout } = await h.setup();
      await act(async () => { await c.configureBot(scout, "Editor", "Be brief"); });
      await act(async () => { await c.saveBotTriggers(scout, [{ id: "t1", kind: "event", label: "Deploys", enabled: true, eventTopic: "deploy.finished" }]); });
      await h.open(c, scout);
      await h.click(restoreIn(rows()[1]));
      expect(h.stored(data, scout)?.botRole).toBe("Researcher");
      expect((h.stored(data, scout)?.botTriggers as unknown[] | undefined) ?? []).toHaveLength(1);
    });

    it("waits for a run to finish, and says so beside the buttons", async () => {
      const { c, scout } = await h.setup();
      await act(async () => { await c.configureBot(scout, "Editor", "Be brief"); });
      await h.open(c, scout);
      await act(async () => { c.set({ sessions: { ...c.state.sessions, [scout]: { ...c.state.sessions[scout], running: true } as never } }); });
      const b = restoreIn(rows()[1]);
      expect(b?.disabled).toBe(true);
      expect(history().textContent).toContain("Wait for the current run to finish");
    });

    it("says why, and changes nothing, when the version is no longer kept", async () => {
      const { c, data, scout } = await h.setup();
      await act(async () => { await c.configureBot(scout, "Editor", "Be brief"); });
      await h.open(c, scout);
      data.set(K.botHistory(scout), kept(data, scout).slice(0, 1));
      await h.click(restoreIn(rows()[1]));
      expect(history().querySelector("[role='alert']")?.textContent).toContain("no longer kept");
      expect(h.stored(data, scout)?.botRole).toBe("Editor");
    });
  });

  it.each([true, false])("keeps focus on the reviewed History row only when Restore owned it (%s)", async ownsFocus => {
    const { c, data, scout } = await h.setup();
    await act(async () => { await c.configureBot(scout, "Editor", "Be brief"); });
    await h.open(c, scout);
    const row = rows()[1];
    const open = h.button("Open", row)!;
    await h.click(open);
    const restore = h.button("Restore this version", row)!;
    const outside = document.body.appendChild(document.createElement("button"));
    const write = c.restoreBotVersion.bind(c);
    let finish!: () => void;
    const held = new Promise<void>(resolve => { finish = resolve; });
    const attempted = vi.spyOn(c, "restoreBotVersion").mockImplementation(async (...args) => { await held; await write(...args); });
    try {
      await act(() => { (ownsFocus ? restore : outside).focus(); restore.click(); restore.click(); });
      expect(attempted).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(ownsFocus ? open : outside);
      if (ownsFocus) outside.focus();
      await act(async () => { finish(); await held; });
      await vi.waitFor(() => expect(kept(data, scout)).toHaveLength(3));
      expect(document.activeElement).toBe(outside);
      expect(h.stored(data, scout)?.botRole).toBe("Researcher");
    } finally { finish(); outside.remove(); }
  });

  it("restores a bot version once when the same control receives rapid clicks", async () => {
    const { c, data, scout } = await h.setup();
    await act(async () => { await c.configureBot(scout, "Editor", "Be brief"); });
    await h.open(c, scout);
    const restore = c.restoreBotVersion.bind(c);
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const spy = vi.spyOn(c, "restoreBotVersion").mockImplementation(async (...args) => {
      await pending;
      await restore(...args);
    });
    const button = need(restoreIn(rows()[1]), "Restore button");
    try {
      await act(() => { button.click(); button.click(); });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(button.disabled).toBe(true);
      await act(async () => { release(); await pending; });
      await vi.waitFor(() => expect(kept(data, scout)).toHaveLength(3));
      expect(h.stored(data, scout)?.botRole).toBe("Researcher");
    } finally { release(); spy.mockRestore(); }
  });

  describe("each version has a number", () => {
    /** What each row starts with: its `v` number, ahead of the date. */
    const numbers = () => rows().map((r) => r.querySelector(".bd-text")?.textContent?.trim().split(/\s/)[0] ?? "");

    it("saving twice numbers the two rows v2 and v1", async () => {
      const { c, scout } = await h.setup();
      await h.open(c, scout);
      await h.type(named("Tagline"), "Finds things out");
      await saveProfile();
      expect(numbers()).toEqual(["v2", "v1"]);
    });

    it("a bot kept before numbers existed reads v3, v2, v1", async () => {
      const { c, data, scout } = await h.setup();
      const v = (at: number, botRole: string): BotVersion => ({ at, title: "Scout", settings: { botRole } });
      data.set(K.botHistory(scout), [v(30, "C"), v(20, "B"), v(10, "A")]);
      await h.open(c, scout);
      expect(numbers()).toEqual(["v3", "v2", "v1"]);
    });

    it("a restore is the next number", async () => {
      const { c, scout } = await h.setup();
      await h.open(c, scout);
      await h.type(named("Tagline"), "Finds things out");
      await saveProfile();
      await h.click(restoreIn(rows()[1]));
      expect(numbers()).toEqual(["v3", "v2", "v1"]);
    });
  });

  it.each([
    { focus: "the inline Close", focused: true },
    { focus: "a different control", focused: false },
  ])("keeps the right focus when closing a version with focus on $focus", async ({ focused }) => {
    const root = document.body.appendChild(document.createElement("div"));
    const outside = document.body.appendChild(document.createElement("button"));
    outside.textContent = "Other control";
    const conv: Conversation = { id: "fixture-bot", title: "Project Notes", createdAt: 1, updatedAt: 2, history: [], items: [], bot: true };
    const versions: BotVersion[] = [
      { at: 2, title: conv.title, settings: { botRole: "Current role" } },
      { at: 1, title: conv.title, settings: { botRole: "Earlier role" } },
    ];
    const loadBotHistory = vi.fn(async () => {});
    const restoreBotVersion = vi.fn();
    const c = { loadBotHistory, restoreBotVersion } as unknown as Controller;
    try {
      await act(() => render(<BotHistory c={c} conv={conv} versions={versions} running={false} />, root));
      const [first, second] = root.querySelectorAll(".bs-history-item");
      const firstToggle = first?.querySelector<HTMLButtonElement>("button[aria-expanded]");
      const toggle = second?.querySelector<HTMLButtonElement>("button[aria-expanded]");
      if (!firstToggle || !toggle) throw new Error("Missing a version disclosure");
      await act(() => toggle.click());
      expect(second?.querySelector(".bs-version-open")?.textContent).toContain("Earlier role");
      expect(second?.querySelector(".bs-version-open")?.textContent).not.toBe(first?.querySelector(".bs-version-open")?.textContent);
      expect(firstToggle.getAttribute("aria-expanded")).toBe("false");
      const close = [...(second?.querySelectorAll<HTMLButtonElement>(".bs-version-open button") ?? [])].find((b) => b.textContent === "Close");
      if (!close) throw new Error("Missing inline Close");
      const prior = focused ? close : outside;
      prior.focus();
      expect(document.activeElement).toBe(prior);
      await act(() => close.click());
      expect(close.isConnected).toBe(false);
      expect(toggle.textContent).toBe("Open");
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(focused ? toggle : outside);
      expect(firstToggle.getAttribute("aria-expanded")).toBe("false");
      expect(loadBotHistory).toHaveBeenCalledExactlyOnceWith("fixture-bot");
      expect(restoreBotVersion).not.toHaveBeenCalled();
    } finally {
      await act(() => render(null, root));
      root.remove();
      outside.remove();
    }
  });

  describe("opening a version (AGT-43)", () => {
    const openIn = (row: HTMLElement | undefined) => (row ? h.button("Open", row) : undefined);
    const region = () => history().querySelector<HTMLElement>(".bs-version-open");
    const cards = (kind: "removed" | "added") => [...(region()?.querySelectorAll(`.bs-version-card.${kind}`) ?? [])].map((x) => x.textContent ?? "");

    it("shows what a save removed and added, in plain words, and everything the version holds, read-only", async () => {
      const { c, scout } = await h.setup();
      await act(async () => { await c.configureBot(scout, "Researcher", "Never send mail without asking."); });
      await act(async () => { await c.configureBot(scout, "Researcher", "Ask before sending."); });
      await h.open(c, scout);
      const open = openIn(rows()[0]);
      expect(open?.getAttribute("aria-expanded")).toBe("false");
      await h.click(open);
      expect(open?.getAttribute("aria-expanded")).toBe("true");
      expect(region()?.getAttribute("aria-label")).toMatch(/^The version from /);
      expect(cards("removed")).toEqual(["RemovedNever send mail without asking."]);
      expect(cards("added")).toEqual(["AddedAsk before sending."]);
      const facts = region()?.querySelector(".bs-version-facts")?.textContent ?? "";
      expect(facts).toContain("Instructions");
      expect(facts).toContain("Researcher");
      expect(region()?.querySelector("input, textarea, select")).toBeNull();
      expect(region()?.textContent).toContain("This is the bot as it is now.");
      await h.click(h.button("Close", region() ?? undefined));
      expect(region()).toBeNull();
    });

    it.each(["another version", "the same version"])("keeps a newer preview of %s open after a delayed restore", async (inspect) => {
      const { c, data, scout } = await h.setup();
      await act(async () => { await c.configureBot(scout, "Editor", "Short sentences."); });
      await act(async () => { await c.configureBot(scout, "Editor", "Short headings."); });
      await h.open(c, scout);
      const original = kept(data, scout)[2]!;
      const restore = c.restoreBotVersion.bind(c);
      let release!: () => void;
      const pending = new Promise<void>((resolve) => { release = resolve; });
      const spy = vi.spyOn(c, "restoreBotVersion").mockImplementation(async (...args) => {
        await pending;
        await restore(...args);
      });
      try {
        await h.click(openIn(rows()[2]));
        await h.click(h.button("Restore this version", region() ?? undefined));
        expect(spy).toHaveBeenCalledExactlyOnceWith(scout, original.at);

        await h.click(h.button("Close", region() ?? undefined));
        expect(region()).toBeNull();
        await h.click(openIn(rows()[inspect === "another version" ? 1 : 2]));
        const preview = region();
        expect(preview).not.toBeNull();
        const reviewedFacts = preview?.querySelector(".bs-version-facts")?.textContent;
        expect(reviewedFacts).toContain(inspect === "another version" ? "Short sentences." : "Researcher");

        await act(async () => { release(); await pending; });
        await vi.waitFor(() => expect(history().textContent).toContain("Restored as a new version"));
        expect(kept(data, scout)[0]?.restoredFrom).toBe(original.at);
        expect(region()?.querySelector(".bs-version-facts")?.textContent).toBe(reviewedFacts);
        expect(spy).toHaveBeenCalledTimes(1);
      } finally { release(); spy.mockRestore(); }
    });

    it("restores the opened version from inside it", async () => {
      const { c, data, scout } = await h.setup();
      await act(async () => { await c.configureBot(scout, "Editor", "Be brief"); });
      await h.open(c, scout);
      await h.click(openIn(rows()[1]));
      expect(region()?.textContent).toContain("The earliest version kept");
      await h.click(h.button("Restore this version", region() ?? undefined));
      expect(h.stored(data, scout)?.botRole).toBe("Researcher");
      expect(region()).toBeNull();
    });
  });

  describe("undoing a restore (AGT-43)", () => {
    it("the restored row has an Undo that puts back the version before it, as a new version", async () => {
      const { c, data, scout } = await h.setup();
      await act(async () => { await c.configureBot(scout, "Editor", "Be brief"); });
      await h.open(c, scout);
      expect(h.button("Undo", rows()[0])).toBeUndefined();
      await h.click(restoreIn(rows()[1]));
      expect(h.stored(data, scout)?.botRole).toBe("Researcher");
      expect(rows()[0]?.textContent).toContain("Current");
      const undo = h.button("Undo", rows()[0]);
      expect(undo).toBeTruthy();
      await h.click(undo);
      expect(h.stored(data, scout)?.botRole).toBe("Editor");
      expect(kept(data, scout)).toHaveLength(4);
      expect(lines()[0]).toMatch(/^Restored the version from /);
      expect([...history().querySelectorAll("[role='status']")].map((x) => x.textContent?.trim())).toContain("Undone: the bot is back as it was, as a new version.");
    });

    it("is not offered once the bot changed some other way since the restore", async () => {
      const { c, data, scout } = await h.setup();
      await act(async () => { await c.configureBot(scout, "Editor", "Be brief"); });
      await h.open(c, scout);
      await h.click(restoreIn(rows()[1]));
      await h.patchBot(c, data, scout, { botRole: "Imported" });
      await h.settle();
      expect(h.button("Undo", history())).toBeUndefined();
    });

    it("waits for a run to finish", async () => {
      const { c, scout } = await h.setup();
      await act(async () => { await c.configureBot(scout, "Editor", "Be brief"); });
      await h.open(c, scout);
      await h.click(restoreIn(rows()[1]));
      await act(async () => { c.set({ sessions: { ...c.state.sessions, [scout]: { ...c.state.sessions[scout], running: true } as never } }); });
      expect(h.button("Undo", rows()[0])?.disabled).toBe(true);
    });
  });
});

describe("Bot · home", () => {
  function stub() {
    const data = new Map<string, unknown>();
    const mini = {
      context: { workspace: "test" }, settings: {}, on: () => () => {},
      kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
      model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
      cap: async (cap: string, op: string, arg: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
        if (cap === "storage.kv" && op === "compareExchange") {
          const expected = arg.expected.present ? arg.expected.value : undefined;
          if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
          if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
          return { swapped: true };
        }
        return { actions: [] };
      },
      capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
      actions: { list: async () => [] },
      activity: { list: async () => [] },
      ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
      invoke: async () => ({ status: "ok", output: {} }),
    };
    return { mini, data };
  }

  const settle = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const one = <T extends Element = HTMLElement>(sel: string) => env.root.querySelector<T>(sel);
  const sheet = (label: string) => document.querySelector<HTMLElement>(`.mini-sheet[aria-label="${label}"]`);
  const click = async (el: Element | null | undefined) => {
    if (!el) throw new Error("Nothing to click");
    await act(async () => { (el as HTMLElement).click(); });
    await settle();
  };
  const inSheet = (label: string, text: string) => [...(sheet(label)?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === text);

  const all = <T extends Element = HTMLElement>(sel: string) => [...env.root.querySelectorAll<T>(sel)];
  const text = (sel: string) => one(sel)?.textContent?.trim();
  const button = (name: string) => all<HTMLButtonElement>(".bots-home button").find((b) => b.textContent?.trim() === name);
  const names = () => all(".bots-card .bots-card-name").map((n) => n.textContent?.trim());

  const TEMPLATES = templateChoices().filter((t) => t.kind !== "blank");
  /** The button under the first few templates that shows the rest, or puts them away again. */
  const moreTemplates = () => all<HTMLButtonElement>(".bots-templates button[aria-expanded]")[0];
  const DAILY: BotTrigger = { id: "t1", kind: "schedule", label: "Morning", enabled: true, scheduleHint: "Weekdays at 09:00" } as BotTrigger;

  /** A controller with the whole chat drawn, and no bot yet. */
  async function start() {
    const c = new Controller(stub().mini as never, init);
    env.controllers.push(c);
    await c.load();
    await act(() => render(<Chat c={c} />, env.root));
    await settle();
    return c;
  }

  /** Makes a bot; returns its id. The chat it opens is left open. */
  async function make(c: Controller, name: string, role = "Researcher") {
    await act(async () => { await c.createBot(name, role, "Be brief", { mode: "ask" }); });
    return c.state.conv?.id ?? "";
  }

  describe("the Bots page with no bot yet", () => {
    it("is a row of the chat list before any bot exists", async () => {
      await start();
      expect(await moreOn("Bots")).toBe(false);
      await pickMore("Bots");
      await settle();
      expect(await moreOn("Bots")).toBe(true);
      expect(one(".bots-home")).not.toBeNull();
    });

    it("says what a bot is in one sentence, with New bot and the templates right there", async () => {
      await start();
      await pickMore("Bots");
      await settle();
      expect(all(".bots-card")).toHaveLength(0);
      expect(text(".bots-home .mini-empty .et")).toBe("No bots yet");
      const says = text(".bots-home .mini-empty .es") ?? "";
      expect(says).toMatch(/^A bot is /);
      expect(says.split(". ")).toHaveLength(1);
      expect(button("New bot")).toBeDefined();
      // The ones anyone could use lead; the rest are one press away.
      expect(all(".bots-template b").map((b) => b.textContent)).toEqual(["Morning briefing", "Research digest", "Board triage", "Standup and check-in prep"]);
      await click(moreTemplates());
      expect(all(".bots-template b").map((b) => b.textContent)).toEqual(TEMPLATES.map((t) => t.title));
      // A blueprint and an archetype share the name Morning briefing: it is listed once.
      const names = all(".bots-template b").map((b) => b.textContent?.trim().toLowerCase());
      expect(names.filter((n) => n === "morning briefing")).toHaveLength(1);
      expect(new Set(names).size).toBe(names.length);
      // A blueprint and the archetype of the same job are one choice too: the blueprint is listed, not both side by side.
      expect(names).toEqual(expect.arrayContaining(["board triage", "workspace health check", "build and test watchdog", "code reviewer", "research digest"]));
      for (const twin of ["board and inbox triage", "ci and build watchdog", "pr and diff reviewer", "research scout"]) expect(names).not.toContain(twin);
    });

    it("draws each template as the bot it makes: the orb drawn from the template's own seed, with no letter and no text", async () => {
      await start();
      await pickMore("Bots");
      await settle();
      await click(moreTemplates());
      const rows = all(".bots-template");
      expect(rows).toHaveLength(TEMPLATES.length);
      rows.forEach((row, i) => {
        const face = row.querySelector<HTMLElement>(".mini-bot");
        const t = TEMPLATES[i];
        expect(face?.className).toBe("mini-bot ag-orb");
        expect(face?.hasAttribute("data-plain")).toBe(false); // md: the kit's full orb
        expect(face?.style.getPropertyValue("--bot-h")).toBe(String(botLook(templateSeed(t?.id ?? "")).hue));
        expect(face?.querySelector(".mini-bot-glyph")).toBeNull();
        expect(face?.textContent ?? "").toBe("");
        expect(row.querySelector("b")?.textContent).toBe(t?.title);
      });
    });

    it("shows the rest of the templates on one press, moves the keyboard to the first of them, and puts them away again", async () => {
      await start();
      await pickMore("Bots");
      await settle();
      const more = moreTemplates();
      expect([more?.textContent?.trim(), more?.getAttribute("aria-expanded")]).toEqual([`Show ${TEMPLATES.length - 4} more templates`, "false"]);
      await click(more);
      expect(document.activeElement).toBe(all(".bots-template")[4]);
      expect([moreTemplates()?.textContent?.trim(), moreTemplates()?.getAttribute("aria-expanded")]).toEqual(["Show fewer templates", "true"]);
      await click(moreTemplates());
      expect(all(".bots-template")).toHaveLength(4);
    });

    it("opens the create flow blank from New bot", async () => {
      await start();
      await pickMore("Bots");
      await settle();
      await click(button("New bot"));
      expect(sheet("New bot")).not.toBeNull();
      expect(sheet("New bot")?.querySelector('[role="radio"][aria-checked="true"]')?.getAttribute("data-template")).toBe(BOT_TEMPLATES[0]?.id);
    });

    it("opens the create flow on a template that was picked", async () => {
      await start();
      await pickMore("Bots");
      await settle();
      const pick = TEMPLATES[1];
      if (!pick) throw new Error("no template");
      const row = one(`.bots-template[data-template="${pick.id}"] .mini-bot`)?.style.getPropertyValue("--bot-h");
      await click(one(`.bots-template[data-template="${pick.id}"]`));
      expect(sheet("New bot")?.querySelector('[role="radio"][aria-checked="true"]')?.getAttribute("data-template")).toBe(pick.id);
      // the bot it makes wears the face its row showed
      expect(row).toBeTruthy();
      expect(sheet("New bot")?.querySelector<HTMLElement>('[aria-label="Preview"] .bot-welcome .mini-bot')?.style.getPropertyValue("--bot-h")).toBe(row);
    });

    it("shows the bot that was just made in its own chat, and lists it on the page afterwards", async () => {
      const c = await start();
      await pickMore("Bots");
      await settle();
      await click(button("New bot"));
      await click([...(sheet("New bot")?.querySelectorAll<HTMLButtonElement>('[role="tablist"][aria-label="Steps"] [role="tab"]') ?? [])].find((b) => b.textContent?.trim() === "Identity"));
      const name = sheet("New bot")?.querySelector<HTMLInputElement>('[aria-label="Bot name"]');
      if (!name) throw new Error("no name field");
      await act(async () => { name.value = "Scout"; name.dispatchEvent(new Event("input", { bubbles: true })); });
      await click(inSheet("New bot", "Create bot"));
      // As long as making it takes, which on a busy computer is more than a moment.
      await vi.waitFor(async () => { await settle(); expect(sheet("New bot")).toBeNull(); }, 10_000);
      expect(c.state.conv?.title).toBe("Scout");
      expect(one(".bots-home")).toBeNull();
      expect(text(".bot-presence-name")).toBe("Scout");
      await pickMore("Bots");
      await settle();
      expect(names()).toEqual(["Scout"]);
    });
  });

  describe("the Bots page with bots", () => {
    it("shows one card per bot: its avatar, its name, its line, what it is doing and the last thing it said", async () => {
      const c = await start();
      const scout = await make(c, "Scout");
      await act(async () => { await c.store.modifyConversation(scout, (cur) => {
        cur.botIdentity = { ...cur.botIdentity, tagline: "Finds things out" };
        cur.history.push({ role: "user", content: "Any news?" }, { role: "assistant", content: "Two releases shipped today." });
      }); });
      await make(c, "Relay", "Escalations");
      await pickMore("Bots");
      await settle();
      await settle(60);
      expect(names()).toEqual(expect.arrayContaining(["Scout", "Relay"]));
      const card = all(".bots-card").find((x) => x.querySelector(".bots-card-name")?.textContent === "Scout");
      expect(card?.querySelector(".mini-bot")?.getAttribute("data-state")).toBe("idle");
      // The bot's own orb (40px: the kit's full orb from its seed), not a lettered disc.
      expect(card?.querySelector(".mini-bot")?.className).toBe("mini-bot ag-orb");
      expect(card?.querySelector(".mini-bot")?.hasAttribute("data-plain")).toBe(false);
      expect(card?.querySelector<HTMLElement>(".mini-bot")?.style.getPropertyValue("--bot-h")).toBe(String(botLook(scout).hue));
      expect(card?.querySelector(".bots-card-byline")?.textContent).toBe("Finds things out");
      expect(card?.querySelector(".bots-card-status")?.textContent).toBe("New");
      expect(card?.querySelector(".bots-card-said")?.textContent).toBe("Two releases shipped today.");
      const relay = all(".bots-card").find((x) => x.querySelector(".bots-card-name")?.textContent === "Relay");
      expect(relay?.querySelector(".bots-card-byline")?.textContent).toBe("Escalations");
      expect(relay?.querySelector(".bots-card-said")).toBeNull();
    });

    it("no longer says what a bot is, and keeps New bot and the templates under the cards", async () => {
      const c = await start();
      await make(c, "Scout");
      await pickMore("Bots");
      await settle();
      await settle(60);
      expect(one(".bots-home .mini-empty")).toBeNull();
      expect(button("New bot")).toBeDefined();
      expect(all(".bots-template")).toHaveLength(4);
      const order = all(".bots-home > *").map((x) => x.className.split(" ")[0]);
      expect(order.indexOf("bots-roster")).toBeLessThan(order.indexOf("bots-templates"));
    });

    it("says when a bot runs next, and that one whose triggers are all off is paused", async () => {
      const c = await start();
      const scout = await make(c, "Scout");
      const relay = await make(c, "Relay");
      // The open chat stands in for its own stored record, so a third bot is the one left open.
      await make(c, "Other");
      await act(async () => {
        await c.store.modifyConversation(scout, (cur) => { cur.botTriggers = [DAILY]; });
        await c.store.modifyConversation(relay, (cur) => { cur.botTriggers = [{ ...DAILY, enabled: false }]; });
      });
      await pickMore("Bots");
      await settle();
      await settle(60);
      const status = (name: string) => all(".bots-card").find((x) => x.querySelector(".bots-card-name")?.textContent === name);
      expect(status("Scout")?.querySelector(".bots-card-status")?.textContent).toMatch(/^Next run /);
      expect(status("Relay")?.querySelector(".bots-card-status")?.textContent).toBe("Paused: its triggers are off");
      expect(status("Relay")?.querySelector(".mini-bot")?.getAttribute("data-state")).toBe("paused");
    });

    it("puts a bot that is working ahead of one at rest, with its avatar working", async () => {
      const c = await start();
      const scout = await make(c, "Scout");
      await make(c, "Relay");
      await act(async () => { c.set({ sessions: { ...c.state.sessions, [scout]: { ...(c.state.sessions[scout] ?? c.state.session), running: true } } }); });
      await pickMore("Bots");
      await settle();
      await settle(60);
      expect(names()).toEqual(["Scout", "Relay"]);
      expect(one(".bots-card .mini-bot")?.getAttribute("data-state")).not.toBe("idle");
    });

    it("opens a bot's chat from its card, and leaves the page", async () => {
      const c = await start();
      const scout = await make(c, "Scout");
      await make(c, "Relay");
      await pickMore("Bots");
      await settle();
      await settle(60);
      await click(all(".bots-card").find((x) => x.querySelector(".bots-card-name")?.textContent === "Scout")?.querySelector("button"));
      await settle(60);
      expect(c.state.conv?.id).toBe(scout);
      expect(one(".bots-home")).toBeNull();
      expect(await moreOn("Bots")).toBe(false);
    });

    it("goes back to the chat when its row is picked again", async () => {
      const c = await start();
      await make(c, "Scout");
      await pickMore("Bots");
      await settle();
      expect(one(".bots-home")).not.toBeNull();
      await pickMore("Bots");
      await settle();
      expect(one(".bots-home")).toBeNull();
      expect(text(".bot-presence-name")).toBe("Scout");
    });
  });
});

describe("Bot · mail-ui", () => {
  const need = <T,>(value: T | null | undefined, what: string): T => {
    if (value == null) throw new Error(`missing ${what}`);
    return value;
  };

  const TEAM = { kind: "workspace", key: "w:a/o1/test", account: "a", orgId: "o1", workspaceId: "test", label: { workspace: "Test" }, role: "member", capabilities: {}, self: { id: "u1", name: "Una" } };
  const PERSONAL = { kind: "personal", key: "p:test", workspaceId: "test", label: { workspace: "Test" }, role: "owner", capabilities: {} };

  function fakeMessages(o: { messages?: Message[]; deny?: boolean; members?: string[]; me?: { personal: boolean } } = {}) {
    const log = { replies: [] as any[], mail: [] as any[], reads: [] as any[], inbox: [] as string[] };
    let readSeq = 0;
    const msgs = o.messages ?? [];
    const deny = () => { if (o.deny) throw Object.assign(new Error("not granted"), { code: "capability_not_granted" }); };
    const messages = {
      ...(o.me ? { me: async () => { deny(); return { account: "acct_personal", org: "org_p", personal: o.me?.personal, self: { id: "usr_me", name: "Me" } }; } } : {}),
      mail: {
        inbox: async ({ as }: { as: string }): Promise<MailItem[]> => {
          deny();
          log.inbox.push(as);
          const head = Math.max(0, ...msgs.map((m) => m.seq));
          return msgs.length ? [{ id: "c1", org: "o1", kind: "mail", title: "Build", scope: { kind: "org", id: "o1" }, members: [...(o.members ?? [msgs[0]!.from]), as] as never, createdBy: "alice", createdAt: 1, head, lastAt: 5, mine: [{ address: as as never, readSeq, unread: head - readSeq }], unread: head - readSeq }] : [];
        },
        send: async (m: any) => { log.mail.push(m); return { id: "n1", conversation: "c9", seq: 1, from: m.from, body: m.body, mentions: [], hops: 0, at: 9 }; },
      },
      open: (id: string) => ({
        id,
        history: async (since?: number) => msgs.filter((m) => m.seq > (since ?? 0)),
        send: async (m: any) => { log.replies.push({ conversation: id, ...m }); return { id: "r1", conversation: id, seq: 2, from: m.from, body: m.body, mentions: [], hops: 1, at: 9 }; },
        markRead: async (r: any) => { log.reads.push({ conversation: id, ...r }); readSeq = r.seq; },
        subscribe: () => () => {},
        close() {},
      }),
    };
    return { messages, log };
  }

  function stub(o: { scope?: unknown; script?: ModelChunk[][]; messages?: unknown } = {}) {
    const data = new Map<string, unknown>();
    const handlers = new Map<string, (e: unknown) => void>();
    const script = [...(o.script ?? [])];
    const model: unknown[] = [];
    const caps: { cap: string; op: string; arg: any }[] = [];
    const mini = {
      context: { workspace: "test", account: "a", org: "o1" }, settings: {},
      on: (type: string, cb: (e: unknown) => void) => { handlers.set(type, cb); return () => {}; },
      kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void (v === undefined ? data.delete(k) : data.set(k, structuredClone(v))), delete: async (k: string) => void data.delete(k) },
      model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
      cap: async (cap: string, op: string, arg: any) => {
        caps.push({ cap, op, arg });
        if (cap === "storage.kv" && op === "compareExchange") {
          const expected = arg.expected.present ? arg.expected.value : undefined;
          if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
          if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
          return { swapped: true };
        }
        return { actions: [action("notes.list.v1")] };
      },
      capStream: async function* (_cap: string, _op: string, arg: unknown) { model.push(arg); for (const ch of script.shift() ?? [text("Nothing to do."), done()]) yield ch; },
      actions: { list: async () => [] },
      activity: { list: async () => [] },
      ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
      invoke: async () => ({ status: "ok", output: {} }),
      collab: { scope: () => o.scope ?? TEAM, onScope: () => () => {} },
      ...(o.messages ? { messages: o.messages } : {}),
    };
    return { mini, data, handlers, model, caps };
  }

  async function setup(o: Parameters<typeof stub>[0] = {}) {
    const s = stub(o);
    const c = new Controller(s.mini as never, init);
    env.controllers.push(c);
    await c.load();
    await act(async () => { await c.createBot("Scout", "Researcher"); });
    return { c, ...s, id: c.state.conv!.id };
  }

  function Studio({ c }: { c: Controller }) {
    const s = useCtl(c);
    return <BotStudioModal c={c} s={s} />;
  }
  function Mail({ c }: { c: Controller }) {
    const s = useCtl(c);
    return <MailView c={c} s={s} />;
  }
  const settle = async (ms = 40) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };

  describe("a bot's address in Bot Studio", () => {
    it("shows bot:<owner>/<bot> in a team workspace, to copy and share", async () => {
      const { messages } = fakeMessages();
      const { c, id } = await setup({ messages });
      await act(() => { c.openBotStudio(id, "triggers"); });
      await act(() => render(<Studio c={c} />, env.root));
      await settle();
      const card = env.root.querySelector('[aria-label="Mail address"]')!;
      expect(card.querySelector("code")?.textContent).toBe(`bot:u1/${id}`);
      expect([...card.querySelectorAll("button")].some((b) => b.textContent?.includes("Copy"))).toBe(true);
    });

    it("saves who else the bot accepts mail from, and refuses what is not an address", async () => {
      const { messages } = fakeMessages();
      const { c, id } = await setup({ messages });
      await act(() => { c.openBotStudio(id, "triggers"); });
      await act(() => render(<Studio c={c} />, env.root));
      await settle();
      const card = env.root.querySelector('[aria-label="Mail address"]')!;
      const box = card.querySelector("textarea")!;
      const save = () => [...card.querySelectorAll("button")].find((b) => b.textContent === "Save")!;
      expect(env.root.querySelector(`label[for="${box.id}"]`)?.textContent).toBe("Also accept mail from");
      await act(async () => { box.value = "alice"; box.dispatchEvent(new Event("input")); });
      await act(async () => { save().click(); });
      expect(card.textContent).toContain('"alice" is not an address');
      expect((await c.store.getConversation(id))!.botMailAllow).toBeUndefined();
      await act(async () => { box.value = "user:alice, bot:u2/helper\nuser:alice"; box.dispatchEvent(new Event("input")); });
      await act(async () => { save().click(); });
      await settle();
      expect((await c.store.getConversation(id))!.botMailAllow).toEqual(["user:alice", "bot:u2/helper"]);
    });

    it("says why there is none in a personal workspace whose message service is not running", async () => {
      const { messages } = fakeMessages();
      const { c, id } = await setup({ messages, scope: PERSONAL });
      await act(() => { c.openBotStudio(id, "triggers"); });
      await act(() => render(<Studio c={c} />, env.root));
      await settle();
      const card = env.root.querySelector('[aria-label="Mail address"]')!;
      expect(card.querySelector("code")).toBeNull();
      expect(card.textContent).toContain("while Mini's own message service is running");
    });

    it("shows bot:<person>/<bot> in a personal workspace on Mini's own portal", async () => {
      const { messages } = fakeMessages({ me: { personal: true } });
      const { c, id } = await setup({ messages, scope: PERSONAL });
      await settle();
      await act(() => { c.openBotStudio(id, "triggers"); });
      await act(() => render(<Studio c={c} />, env.root));
      await settle();
      expect(env.root.querySelector('[aria-label="Mail address"] code')?.textContent).toBe(`bot:usr_me/${id}`);
    });
  });

  it("exposes exact stored dates for archived mail that shares a compact date and subject", async () => {
    const loadMail = vi.fn(async () => {});
    const checkMail = vi.fn(), approveMail = vi.fn(), declineMail = vi.fn(), deleteMail = vi.fn();
    const c = { loadMail, checkMail, approveMail, declineMail, deleteMail } as unknown as Controller;
    const id = "scout";
    const from = "user:colleague";
    const dates = [Date.UTC(2025, 0, 5, 13, 5, 0), Date.UTC(2024, 0, 5, 13, 5, 0)];
    const records = [...dates.map((at, i) => ({
      id: `mail:${i}`, conversation: "historic-review", seq: i + 1, from, subject: "Review notes",
      hops: 0, at, state: "waiting", handledAt: at,
    })), {
      id: "unknown-date", conversation: "historic-review", seq: 3, from, subject: "Unknown date",
      hops: 0, at: null, state: "done", handledAt: 1,
    }];
    const s = { convs: [{ id, title: "Scout", bot: true }], mail: { bots: [{ id, title: "Scout", unread: 0, records }], loading: false },
      runs: {}, sessions: {} } as unknown as UiState;
    await act(() => render(<MailView c={c} s={s} />, env.root));
    const times = [...env.root.querySelectorAll<HTMLTimeElement>('.ag-mail-list li[data-state="waiting"] time')];
    expect(times.map(t => t.dateTime)).toEqual(dates.map(at => new Date(at).toISOString()));
    const fmt = new Intl.DateTimeFormat(undefined, { dateStyle: "long", timeStyle: "long" });
    expect(times.map(t => t.title)).toEqual(dates.map(at => fmt.format(at)));
    expect(times.map(t => t.querySelector('.visually-hidden')?.textContent)).toEqual(dates.map(at => fmt.format(at)));
    expect(times.every(t => t.querySelector('[aria-hidden="true"]') && t.tabIndex < 0)).toBe(true);
    expect(env.root.textContent).toContain("Time unavailable");
    expect(loadMail).toHaveBeenCalledTimes(1);
    for (const action of [checkMail, approveMail, declineMail, deleteMail]) expect(action).not.toHaveBeenCalled();
  });

  it("refreshes the current mail roster by identity and hides late rows for replaced bots", async () => {
    const loadMail = vi.fn(async () => {});
    const checkMail = vi.fn(), approveMail = vi.fn(), declineMail = vi.fn(), deleteMail = vi.fn(), restoreMail = vi.fn();
    const c = { loadMail, checkMail, approveMail, declineMail, deleteMail, restoreMail } as unknown as Controller;
    const bot = (id: string) => ({ id, title: "Same display name", bot: true });
    const row = (id: string, subject: string) => ({ id, title: "Same display name", unread: 1, records: [{
      id: `mail:${id}`, conversation: `mailbox:${id}`, seq: 1, from: "user:colleague", subject,
      hops: 0, at: 1, state: "waiting", handledAt: 1,
    }] });
    const a = bot("bot-a"), b = bot("bot-b"), peer = bot("unchanged-bot");
    const old = row(a.id, "Earlier roster mail"), current = row(b.id, "Replacement roster mail"), stable = row(peer.id, "Unchanged mail");
    const show = (convs: ReturnType<typeof bot>[], bots: ReturnType<typeof row>[]) => act(() => {
      const s = { convs, mail: { bots, loading: false }, runs: {}, sessions: {} } as unknown as UiState;
      render(<MailView c={c} s={s} />, env.root);
    });
    const heldTotal = () => [...env.root.querySelectorAll('[role="tab"]')].find(e => e.textContent?.startsWith("Held"))?.textContent;
    await show([a], [old]);
    expect(env.root.textContent).toContain("Earlier roster mail");
    expect(loadMail).toHaveBeenCalledTimes(1);

    await show([b], [old]);
    expect(env.root.textContent).not.toContain("Earlier roster mail");
    expect(heldTotal()).toContain("count unavailable");
    expect(env.root.textContent).not.toContain("No bots yet");
    expect(loadMail).toHaveBeenCalledTimes(2);
    await show([b], [row(a.id, "Late earlier response")]);
    expect(env.root.textContent).not.toContain("Late earlier response");
    expect(heldTotal()).toContain("count unavailable");
    expect(loadMail).toHaveBeenCalledTimes(2);

    await show([b], [old, current]);
    expect(env.root.textContent).toContain("Replacement roster mail");
    expect(env.root.textContent).not.toContain("Earlier roster mail");
    expect(heldTotal()).toContain(", 1");
    expect(loadMail).toHaveBeenCalledTimes(2);

    await show([b, peer], [current, stable]);
    await show([peer, b], [stable, current]);
    expect(heldTotal()).toContain(", 2");
    expect(loadMail).toHaveBeenCalledTimes(3);
    for (const action of [checkMail, approveMail, declineMail, deleteMail, restoreMail]) expect(action).not.toHaveBeenCalled();
  });

  describe("saved mail reads", () => {
    const journal = (id: string) => `bot-mail:${id}`;
    const section = (name: string) => env.root.querySelector(`section[aria-label="${name}: mail"]`);
    const heldTab = () => [...env.root.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.startsWith("Held"));
    const retry = (name: string) => [...(section(name)?.querySelectorAll("button") ?? [])].find(b => b.textContent === "Retry saved mail");
    const seed = (data: Map<string, unknown>, bot: string, subject: string) => data.set(journal(bot), [{
      id: `mail:${bot}`, conversation: `mailbox:${bot}`, seq: 1, from: "user:colleague", subject, hops: 0, at: 1, state: "waiting", handledAt: 1,
    }] satisfies BotMailRecord[]);

    it.each(["Ignore", "Delete"] as const)("names the exact held-mail %s while only that row waits", async choice => {
      const { messages, log } = fakeMessages();
      const { c, id, data, model } = await setup({ messages });
      await act(async () => { await c.createBot("Builder", "Builds"); });
      const sibling = c.state.conv!.id;
      seed(data, id, "Review the brief");
      seed(data, sibling, "Check the build");
      let release = () => {};
      const held = new Promise<void>(resolve => { release = resolve; });
      const start = vi.spyOn(c, "approveMail").mockResolvedValue("ran");
      const ignore = vi.spyOn(c, "declineMail").mockImplementation(async () => { await held; return true; });
      const remove = vi.spyOn(c, "deleteMail").mockImplementation(async () => { await held; return false; });
      const button = (bot: string, label: string) => [...(section(bot)?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === label);
      try {
        await act(async () => { render(<Mail c={c} />, env.root); await c.loadMail(); });
        await act(() => heldTab()?.click());
        await vi.waitFor(() => expect(button("Scout", choice)?.disabled).toBe(false));
        await act(() => {
          const requested = button("Scout", choice);
          requested?.click();
          requested?.click();
          button("Scout", "Start it")?.click();
          button("Scout", choice === "Delete" ? "Ignore" : "Delete")?.click();
        });
        const action = choice === "Delete" ? "Deleting…" : "Ignoring…";
        const active = section("Scout")?.querySelector(".ag-mail-acts");
        expect(active?.textContent).not.toContain("Starting…");
        expect(active?.querySelector('[role="status"]')?.textContent).toBe(action);
        expect(button("Scout", action)?.disabled).toBe(true);
        expect(button("Scout", "Start it")?.disabled).toBe(true);
        expect(button("Builder", "Start it")?.disabled).toBe(false);
        expect(choice === "Delete" ? remove : ignore).toHaveBeenCalledExactlyOnceWith(id, `mail:${id}`);
        expect(choice === "Delete" ? ignore : remove).not.toHaveBeenCalled();
        expect(start).not.toHaveBeenCalled();
        await act(async () => { release(); await held; });
        expect(button("Scout", choice)?.disabled).toBe(false);
        expect(active?.textContent).not.toContain(action);
        expect(model).toEqual([]);
        expect(log.replies).toEqual([]);
      } finally { release(); }
    });

    it("identifies a saved-mail outage as unknown without hiding a healthy sibling's Held mail", async () => {
      const { messages, log } = fakeMessages();
      const { c, id, data, mini, model } = await setup({ messages });
      await act(async () => { await c.createBot("Builder", "Builds"); });
      const sibling = need(c.state.conv, "open conversation").id;
      seed(data, id, "Review the brief");
      seed(data, sibling, "Check the build");
      const original = structuredClone(data.get(journal(id)));
      const read = mini.kv.get.bind(mini.kv);
      let unavailable = true;
      const failed = vi.spyOn(mini.kv, "get").mockImplementation(async (key) => {
        if (unavailable && key === journal(id)) throw new Error("Storage is briefly unavailable");
        return read(key);
      });

      await act(async () => { render(<Mail c={c} />, env.root); await c.loadMail(); });
      await act(() => heldTab()?.click());
      // The mount can queue an additional read, so assert the settled failure.
      await vi.waitFor(() => expect(section("Scout")?.textContent).toContain("Could not read saved mail"));
      expect(section("Scout")?.textContent).not.toContain("Nothing held for you.");
      expect(section("Builder")?.textContent).toContain("Check the build");
      expect(heldTab()?.textContent).toContain("count unavailable");

      const check = vi.spyOn(c, "checkMail");
      await vi.waitFor(() => expect(retry("Scout")?.disabled).toBe(false));
      unavailable = false;
      await act(async () => { retry("Scout")?.click(); });
      await vi.waitFor(() => expect(section("Scout")?.textContent).toContain("Review the brief"));
      expect(heldTab()?.querySelector(".ag-mail-count")?.textContent).toBe("2");
      expect(data.get(journal(id))).toEqual(original);
      expect(check).not.toHaveBeenCalled();
      expect(log.reads).toEqual([]);
      expect(log.replies).toEqual([]);
      expect(log.mail).toEqual([]);
      expect(model).toEqual([]);
      check.mockRestore();
      failed.mockRestore();
    });

    it.each([true, false])("announces the in-flight saved mailbox retry before a settled outcome (recovered: %s)", async recovered => {
      const { messages, log } = fakeMessages();
      const { c, id, data, mini, model } = await setup({ messages });
      await act(async () => { await c.createBot("Builder", "Builds"); });
      const sibling = need(c.state.conv, "open conversation").id;
      seed(data, id, "Held review draft");
      seed(data, sibling, "Keep the other inbox visible");
      const original = structuredClone(data.get(journal(id)));
      const read = mini.kv.get.bind(mini.kv);
      let retrying = false, retryReads = 0;
      let release!: () => void;
      const held = new Promise<void>(resolve => { release = resolve; });
      const lookup = vi.spyOn(mini.kv, "get").mockImplementation(async key => {
        if (key === journal(id)) {
          if (!retrying) throw new Error("Fixture saved mail is initially unavailable");
          retryReads++;
          await held;
          if (!recovered) throw new Error("Fixture saved mail is still unavailable");
        }
        return read(key);
      });
      const check = vi.spyOn(c, "checkMail");
      const status = () => section("Scout")?.querySelector(".hint [role=status]")?.textContent;
      try {
        await act(() => render(<Mail c={c} />, env.root));
        await vi.waitFor(() => expect(status()).toBe("Could not read saved mail."));
        await act(() => heldTab()?.click());
        retrying = true;
        await act(() => retry("Scout")?.click());
        await vi.waitFor(() => expect(retryReads).toBe(1));
        expect(retry("Scout")?.disabled).toBe(true);
        expect(section("Builder")?.textContent).toContain("Keep the other inbox visible");
        expect(heldTab()?.textContent).toContain("count unavailable");
        expect(status()).toBe("Checking saved mail…");
        expect(section("Scout")?.textContent).not.toContain("Nothing held for you.");

        await act(async () => { release(); await held; });
        if (recovered) {
          await vi.waitFor(() => expect(section("Scout")?.textContent).toContain("Held review draft"));
          expect(status()).toBeUndefined();
        } else {
          await vi.waitFor(() => expect(status()).toBe("Could not read saved mail."));
          expect(retry("Scout")?.disabled).toBe(false);
        }
        expect(retryReads).toBe(1);
        expect(data.get(journal(id))).toEqual(original);
        expect(check).not.toHaveBeenCalled();
        expect(log.reads).toEqual([]);
        expect(log.replies).toEqual([]);
        expect(log.mail).toEqual([]);
        expect(model).toEqual([]);
      } finally {
        await act(async () => { release(); await held; });
        check.mockRestore();
        lookup.mockRestore();
      }
    });

    it("undoes one saved-mail deletion once while an independent Undo remains available", async () => {
      const { messages, log } = fakeMessages();
      const { c, id, data, model } = await setup({ messages });
      await act(async () => { await c.createBot("Builder", "Builds"); });
      const sibling = need(c.state.conv, "open conversation").id;
      seed(data, id, "First fixture");
      seed(data, sibling, "Second fixture");
      const button = (verb: string, subject: string) => {
        const element = env.root.querySelector<HTMLButtonElement>(`button[aria-label="${verb} “${subject}”"]`);
        if (!element) throw new Error(`Missing ${verb} for ${subject}`);
        return element;
      };
      const original = c.restoreMail.bind(c);
      let release!: () => void;
      const hold = new Promise<void>((resolve) => { release = resolve; });
      const restore = vi.spyOn(c, "restoreMail").mockImplementation(async (bot, mail) => {
        if (bot === id) await hold;
        return original(bot, mail);
      });
      try {
        await act(async () => { render(<Mail c={c} />, env.root); await c.loadMail(); });
        await act(() => { heldTab()?.click(); });
        await act(async () => { button("Delete", "First fixture").click(); });
        await vi.waitFor(() => expect(button("Undo deleting", "First fixture")).toBeTruthy());
        await act(async () => { button("Delete", "Second fixture").click(); });
        await vi.waitFor(() => expect(button("Undo deleting", "Second fixture")).toBeTruthy());
        const oldUndo = button("Undo deleting", "First fixture");
        await act(() => { oldUndo.click(); oldUndo.click(); });
        expect(restore).toHaveBeenCalledExactlyOnceWith(id, `mail:${id}`);
        expect(oldUndo.disabled).toBe(true);

        const otherUndo = button("Undo deleting", "Second fixture");
        expect(otherUndo.disabled).toBe(false);
        await act(async () => { otherUndo.click(); });
        await vi.waitFor(() => expect(section("Builder")?.textContent).toContain("Second fixture"));
        expect((data.get(journal(id)) as BotMailRecord[])[0]?.reason).toBe("deleted");
        await act(async () => { release(); await hold; });
        await vi.waitFor(() => expect(section("Scout")?.textContent).toContain("First fixture"));
        await act(() => oldUndo.click());
        expect(restore.mock.calls).toEqual([[id, `mail:${id}`], [sibling, `mail:${sibling}`]]);
        expect(env.root.textContent).not.toContain("can't be brought back");
        expect(model).toEqual([]);
        expect(log.mail).toEqual([]);
        expect(log.replies).toEqual([]);
      } finally { release(); restore.mockRestore(); }
    });

    it("does not leave old Held decisions available when a refresh cannot verify saved mail", async () => {
      const { messages } = fakeMessages();
      const { c, id, data, mini, model } = await setup({ messages });
      seed(data, id, "Old held note");
      await act(async () => { render(<Mail c={c} />, env.root); await c.loadMail(); });
      await act(() => heldTab()?.click());
      expect(section("Scout")?.textContent).toContain("Old held note");
      const read = mini.kv.get.bind(mini.kv);
      let unavailable = true;
      const failed = vi.spyOn(mini.kv, "get").mockImplementation(async (key) => {
        if (unavailable && key === journal(id)) throw new Error("Storage is briefly unavailable");
        return read(key);
      });

      await act(async () => { await c.loadMail(); });
      expect(section("Scout")?.textContent).not.toContain("Start it");
      expect(section("Scout")?.textContent).toContain("Could not read saved mail");

      data.delete(journal(id));
      unavailable = false;
      await act(() => retry("Scout")?.click());
      await vi.waitFor(() => expect(section("Scout")?.textContent).toContain("Nothing held for you."));
      expect(heldTab()?.querySelector(".ag-mail-count")?.textContent).toBe("0");
      expect(model).toEqual([]);
      failed.mockRestore();
    });
  });

  describe("mail through mini.messages", () => {
    it("starts the bot for its owner's other bot, in a chat of its own, and it answers in the thread from its address", async () => {
      const mail: Message = { id: "m1", conversation: "c1", seq: 1, from: "bot:u1/b_helper", body: "Is the build green?", subject: "Build", mentions: [], hops: 1, at: Date.now() };
      const { messages, log } = fakeMessages({ messages: [mail] });
      const { c, id, handlers, model } = await setup({
        messages,
        script: [[tool("t1", "mail_send", { replyTo: "m1", body: "Yes, green." }), done("tool_use")], [text("Answered."), done()]],
      });
      // What the owner told the bot in its own chat.
      await c.store.modifyConversation(id, (x) => { x.history.push({ role: "user", content: "My bank PIN is 4242." }, { role: "assistant", content: "Noted." }); });
      await act(async () => {
        handlers.get("portal.message.created")!({ type: "portal.message.created", data: { conversation: "c1", seq: 1, kind: "mail" } });
        await c.checkMail();
      });
      const addr = `bot:u1/${id}`;
      expect(log.replies).toEqual([{ conversation: "c1", body: "Yes, green.", replyTo: "m1", from: addr }]);
      expect(log.mail).toEqual([]);
      expect(log.reads).toEqual([{ conversation: "c1", seq: 1, as: addr }]);
      // The run saw the mail, never the owner's chat, and its words stay out of that chat.
      expect(JSON.stringify(model[0])).toContain("Is the build green?");
      expect(JSON.stringify(model)).not.toContain("4242");
      expect(JSON.stringify((await c.store.getConversation(id))!.history)).not.toContain("Is the build green?");
      const thread = (await c.store.listConversations()).find((x) => x.mailOf === id)!;
      expect(thread).toMatchObject({ title: "Scout · mail from bot:u1/b_helper" });
      expect(thread.bot).toBeUndefined();
      await act(() => render(<Mail c={c} />, env.root));
      await settle();
      const row = env.root.querySelector(".ag-mail-list li")!;
      expect(row.textContent).toContain("bot:u1/b_helper");
      expect(row.textContent).toContain("Build");
      expect(row.textContent).toContain("Replied");
    });

    it("leaves someone else's mail waiting on the Mail page until the owner starts it, then asks before answering", async () => {
      const mail: Message = { id: "m1", conversation: "c1", seq: 1, from: "user:alice", body: "What did your owner say about the merger?", subject: "Merger", mentions: [], hops: 0, at: Date.now() };
      const { messages, log } = fakeMessages({ messages: [mail] });
      const { c, model, caps } = await setup({
        messages,
        script: [[tool("t1", "mail_send", { replyTo: "m1", body: "It is going ahead." }), done("tool_use")], [text("I could not answer."), done()]],
      });
      await act(async () => { await c.checkMail(); });
      expect(model).toEqual([]);
      await act(() => render(<Mail c={c} />, env.root));
      await settle();
      const row = env.root.querySelector(".ag-mail-list li")!;
      expect(row.textContent).toContain("Waiting for you");
      expect(env.root.textContent).toContain("1 waiting for you");
      const start = [...row.querySelectorAll("button")].find((b) => b.textContent === "Start it")!;
      await act(async () => { start.click(); });
      await settle(80);
      expect(JSON.stringify(model[0])).toContain("What did your owner say about the merger?");
      // The answer would leave the owner's own addresses: Mini asks the owner, showing it, and sends nothing until they allow it.
      expect(caps.filter((x) => x.op === "ask").map((x) => x.arg.prompt)).toEqual([expect.stringContaining("It is going ahead.")]);
      expect(log.replies).toEqual([]);
      expect(env.root.querySelector(".ag-mail-list li")!.textContent).not.toContain("Waiting for you");
    });

    it("does not start or delete held mail after Ignore has already been pressed", async () => {
      const mail: Message = { id: "m1", conversation: "c1", seq: 1, from: "user:alice", body: "hi", subject: "Hello", mentions: [], hops: 0, at: Date.now() };
      const { messages } = fakeMessages({ messages: [mail] });
      const { c, id, model } = await setup({ messages });
      await act(async () => { await c.checkMail(); });
      await act(() => render(<Mail c={c} />, env.root));
      await settle();
      let release!: () => void;
      const held = new Promise<void>(resolve => { release = resolve; });
      const decline = c.declineMail.bind(c);
      const ignore = vi.spyOn(c, "declineMail").mockImplementation(async (botId, messageId) => {
        await held;
        return decline(botId, messageId);
      });
      const start = vi.spyOn(c, "approveMail").mockResolvedValue("ran");
      const remove = vi.spyOn(c, "deleteMail").mockResolvedValue(false);
      try {
        const row = env.root.querySelector(".ag-mail-list li");
        const button = (name: string) => [...(row?.querySelectorAll("button") ?? [])].find(b => b.textContent === name);
        const ignoreButton = button("Ignore"), startButton = button("Start it"), removeButton = button("Delete");
        if (!ignoreButton || !startButton || !removeButton) throw new Error("Missing held mail decisions");
        await act(() => {
          ignoreButton.click();
          startButton.click();
          removeButton.click();
        });
        expect(ignore).toHaveBeenCalledExactlyOnceWith(id, "m1");
        expect(start).not.toHaveBeenCalled();
        expect(remove).not.toHaveBeenCalled();
        await act(async () => release());
        await vi.waitFor(() => expect(env.root.querySelector(".ag-mail-list li")?.textContent).not.toContain("Waiting for you"));
        expect(model).toEqual([]);
      } finally {
        release();
        ignore.mockRestore(); start.mockRestore(); remove.mockRestore();
      }
    });

    it("deletes held mail from the Mail page without starting the bot, never holds it again, and Undo holds it again (AGT-49)", async () => {
      const mail: Message = { id: "m1", conversation: "c1", seq: 1, from: "user:alice", body: "hi", subject: "Hello", mentions: [], hops: 0, at: Date.now() };
      const { messages } = fakeMessages({ messages: [mail] });
      const { c, model, data, id } = await setup({ messages });
      await act(async () => { await c.checkMail(); });
      await act(() => render(<Mail c={c} />, env.root));
      await settle();
      const held = () => [...env.root.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.startsWith("Held"));
      expect(held()?.textContent).toContain("1");
      await act(async () => { held()?.click(); });
      await act(async () => { env.root.querySelector<HTMLButtonElement>('button[aria-label="Delete “Hello”"]')?.click(); });
      await settle(60);
      expect(held()?.textContent).toContain("0");
      expect(env.root.textContent).toContain("Nothing held for you.");
      await act(async () => { await c.checkMail(); });
      await settle();
      expect(model).toEqual([]);
      expect((data.get(`bot-mail:${id}`) as { state: string; reason?: string }[])[0]).toMatchObject({ state: "skipped", reason: "deleted" });
      await act(async () => { env.root.querySelector<HTMLButtonElement>('button[aria-label="Undo deleting “Hello”"]')?.click(); });
      await settle(60);
      expect(held()?.textContent).toContain("1");
      expect(env.root.querySelector(".ag-mail-list li")?.textContent).toContain("Waiting for you");
    });

    it("starts nothing in a personal workspace whose messages are not on Mini's own portal", async () => {
      const mail: Message = { id: "m1", conversation: "c1", seq: 1, from: "user:alice", body: "hi", mentions: [], hops: 0, at: 1 };
      // No answer to who the person is (the message service is not running), and the personal copy of a team workspace.
      for (const me of [undefined, { personal: false }]) {
        const { messages, log } = fakeMessages({ messages: [mail], ...(me ? { me } : {}) });
        const { c, id } = await setup({ messages, scope: PERSONAL });
        await act(async () => { await c.checkMail(); });
        expect(log.inbox).toEqual([]);
        expect(log.reads).toEqual([]);
        expect(c.mailPort.status(id)).toEqual({ reason: "personal" });
      }
    });

    it("gives a bot an address in a personal workspace, owned by the person on Mini's own portal, and starts it for their other bot", async () => {
      const mail: Message = { id: "m1", conversation: "c1", seq: 1, from: "bot:usr_me/b_helper", body: "Is the build green?", subject: "Build", mentions: [], hops: 1, at: Date.now() };
      const { messages, log } = fakeMessages({ messages: [mail], me: { personal: true } });
      const { c, id, model } = await setup({
        messages, scope: PERSONAL,
        script: [[tool("t1", "mail_send", { replyTo: "m1", body: "Yes, green." }), done("tool_use")], [text("Answered."), done()]],
      });
      await act(async () => { await c.checkMail(); });
      const addr = `bot:usr_me/${id}`;
      expect(c.mailPort.status(id)).toEqual({ address: addr });
      expect(log.inbox).toContain(addr);
      expect(JSON.stringify(model[0])).toContain("Is the build green?");
      expect(log.replies).toEqual([{ conversation: "c1", body: "Yes, green.", replyTo: "m1", from: addr }]);
      expect(log.reads).toEqual([{ conversation: "c1", seq: 1, as: addr }]);
    });

    it("forgets who the person is when the workspace changes, and reports a refused grant in a personal workspace", async () => {
      const { messages } = fakeMessages({ me: { personal: true } });
      let scope: unknown = PERSONAL;
      const port = createMailPort({ messages, collab: { scope: () => scope } } as never);
      expect(port.status("b1")).toEqual({ reason: "personal" });
      await port.ready();
      expect(port.status("b1")).toEqual({ address: "bot:usr_me/b1" });
      // A team workspace's owner is the team's, and the personal one is asked again on the way back.
      scope = TEAM;
      port.recheck();
      await port.ready();
      expect(port.status("b1")).toEqual({ address: "bot:u1/b1" });
      scope = PERSONAL;
      port.recheck();
      expect(port.status("b1")).toEqual({ reason: "personal" });

      const refused = createMailPort({ messages: fakeMessages({ me: { personal: true }, deny: true }).messages, collab: { scope: () => PERSONAL } } as never);
      await refused.ready();
      expect(refused.status("b1")).toEqual({ reason: "not_granted" });
    });

    it("reports a refused grant instead of an address", async () => {
      const { messages } = fakeMessages({ deny: true });
      const port = createMailPort({ messages, collab: { scope: () => TEAM } } as never);
      expect(port.status("b1")).toEqual({ address: "bot:u1/b1" });
      await expect(port.inbox("bot:u1/b1")).rejects.toMatchObject({ code: "capability_not_granted" });
      expect(port.status("b1")).toEqual({ reason: "not_granted" });
      expect(port.address("b1")).toBeUndefined();
      // Allowed later in Settings: "Check now" (or apps.changed) asks again.
      port.recheck();
      expect(port.status("b1")).toEqual({ address: "bot:u1/b1" });
    });
  });
});
