// @vitest-environment happy-dom
// Making a bot: one guided flow (Start, Identity, Behaviour, First words) with the real empty chat beside it as a live
// preview. Only the name is required. A description can draft the fields with one model call, the instructions can
// be written the same way, and a ready-made bot whose name is taken asks before it replaces anything.
import { KETTLE } from "./drawings";
import { botLook } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BOT_LIMITS } from "../src/core/bot-limits";
import { BOT_ARCHETYPES } from "../src/core/bot-pack";
import { K } from "../src/core/store";
import type { CompleteRequest, ModelChunk } from "../src/core/types";
import { ALL_BLUEPRINTS } from "../src/ui/bot";
import { BotStudioModal } from "../src/ui/BotStudio";
import { BotCreate, BotCreateSheet } from "../src/ui/bots/Create";
import { BOT_TEMPLATES, templateChoices, templateSeed } from "../src/ui/bots/draft";
import { BotWelcome } from "../src/ui/bots/Thread";
import { Chat } from "../src/ui/Chat";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";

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

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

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
  controllers.push(c);
  await c.load();
  const made: string[] = [];
  let cancelled = 0;
  const Host = () => { const st = useCtl(c); return <BotCreate c={c} s={st} template={template} onCreated={(id) => made.push(id)} onCancel={() => { cancelled++; }} />; };
  await act(() => render(<Host />, root));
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
    expect(button("Create bot")).toBeUndefined(); // from the second step on
    expect(button("Next")).toBeDefined();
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
    await act(() => render(<BotWelcome s={c.state} conv={bot} onSend={() => undefined} />, root));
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
    await act(() => render(<BotWelcome s={c.state} conv={first} onSend={() => undefined} />, root));
    expect(hueOf(one(".bot-welcome .mini-bot"))).toBe(row);
    await act(() => render(null, root));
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
    controllers.push(c);
    await c.load();
    let closed = 0;
    const Host = () => { const st = useCtl(c); return <BotCreateSheet c={c} s={st} onClose={() => { closed++; }} />; };
    await act(() => render(<Host />, root));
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

describe("where a bot is made", () => {
  const start = async () => {
    const s = stub();
    const c = new Controller(s.mini as never, INIT);
    controllers.push(c);
    await c.load();
    return { c, ...s };
  };
  const studio = async (c: Controller) => {
    const Host = () => { const st = useCtl(c); return <BotStudioModal c={c} s={st} />; };
    await act(() => { c.openBotStudio(); });
    await act(() => render(<Host />, root));
    await settle();
  };
  const chosen = () => one('[role="radio"][aria-checked="true"]')?.getAttribute("data-template");

  it("is the same flow from the chat list's New bot", async () => {
    const { c } = await start();
    await act(() => render(<Chat c={c} />, root));
    await settle();
    await click(button("New bot"));
    const sheet = one('.mini-sheet[aria-label="New bot"]');
    expect(sheet?.querySelector(".bot-create")).toBeTruthy();
    expect(sheet?.querySelector('[role="tablist"][aria-label="Steps"]')).toBeTruthy();
    expect(preview()).toBeTruthy();
    await click(button("Cancel"));
    expect(one(".mini-sheet")).toBeNull();
    expect(bots(c)).toHaveLength(0);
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
    await act(() => render(null, root));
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
