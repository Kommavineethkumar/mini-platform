// @vitest-environment happy-dom
// Consolidated Agent Bot test suite (offer-card, past-chats-scope.ui, past-chats, precheck-ui, profile-open, profile-sheet, run-header, studio-profile).
import type { BotProposal } from "../src/core/bot-offer";
import { PRECHECK_LIMITS, botPrecheckKey, botPrecheckLastKey } from "../src/core/bot-precheck";
import { BOT_PAST_MAX, K } from "../src/core/store";
import type { BotPastChatSummary, BotTrigger, Conversation, Run, StartFreshRefusal } from "../src/core/types";
import { BotStudioModal } from "../src/ui/BotStudio";
import { Chat } from "../src/ui/Chat";
import { SkillOfferCard } from "../src/ui/Composer";
import { BotMailAddress } from "../src/ui/MailView";
import { RunView } from "../src/ui/RunView";
import { scheduleArgsFromHint } from "../src/ui/bot";
import { BotHeader } from "../src/ui/bots/Header";
import { PastChats } from "../src/ui/bots/PastChats";
import { BotProfileModal } from "../src/ui/bots/ProfileSheet";
import { BotTurn, BotWelcome } from "../src/ui/bots/Thread";
import { TriggerPrecheck } from "../src/ui/bots/TriggerPrecheck";
import { freshRefusalText, pastChatDays, pastChatLine, pastChatTitle } from "../src/ui/bots/pastChatWords";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";
import { setStainClipSource } from "../src/ui/copy";
import type { SkillOfferUi, UiState } from "../src/ui/uiState";
import { KETTLE } from "./drawings";
import { action } from "./fake";
import { studioHarness } from "./studioHarness";
import { botLook } from "@mini/kit";
import { MiniApiError } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as images from "../src/ui/images";
import { useStainCardEnv, must, STAIN_INIT as init } from "./stainCardHarness";

const env = useStainCardEnv();
describe("Bot · offer-card", () => {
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
});

describe("Bot · past-chats-scope.ui", () => {
  it("does not carry a delete review across profiles with matching archived chat IDs", async () => {
    const root = document.body.appendChild(document.createElement("div"));
    const chat = (title: string): BotPastChatSummary => ({ id: "archived", title, filedAt: 1, startedAt: 1, endedAt: 2, messages: 1, runs: 0 });
    const s = { botPast: { first: [chat("First conversation")], second: [chat("Second conversation")] } } as unknown as UiState;
    const c = { loadBotPastChats: vi.fn(async () => {}), deleteBotPastChat: vi.fn(async () => {}) };
    const show = (id: string) => act(() => {
      const conv = { id, title: id } as Conversation;
      render(<PastChats c={c as unknown as Controller} s={s} conv={conv} />, root);
    });
    const deleteRow = (title: string) => {
      const button = root.querySelector<HTMLButtonElement>(`[aria-label="Delete ${title}"]`);
      if (!button) throw new Error(`Missing delete button for ${title}`);
      return button;
    };
    const confirm = () => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Delete chat");
    try {
      await show("first");
      await act(() => { deleteRow("First conversation").click(); });
      expect(confirm()).toBeDefined();
      await show("second");
      expect(confirm()).toBeUndefined();
      expect(c.deleteBotPastChat).not.toHaveBeenCalled();
      await act(() => { deleteRow("Second conversation").click(); });
      const confirmation = confirm();
      if (!confirmation) throw new Error("Missing delete confirmation for the second conversation");
      await act(async () => { confirmation.click(); });
      expect(c.deleteBotPastChat).toHaveBeenCalledExactlyOnceWith("second", "archived");
    } finally {
      render(null, root);
      root.remove();
    }
  });
});

describe("Bot · past-chats", () => {
  const need = <T,>(value: T | null | undefined, what: string): T => {
    if (value == null) throw new Error(`missing ${what}`);
    return value;
  };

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

  const settle = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const all = <T extends Element = HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)];
  const button = (text: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
  const labelled = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`) ?? undefined;
  const items = () => all<HTMLButtonElement>('[role="menu"][aria-label="More for Scout"] [role="menuitem"]');
  const item = (text: string) => items().find((b) => b.textContent?.trim() === text);
  const click = async (el: HTMLElement | undefined) => {
    if (!el) throw new Error("Nothing to click");
    await act(() => { el.click(); });
  };

  const QUESTION = "What changed overnight?";
  const ANSWER = "Three things changed: the build, the docs and the tests.";

  /** A controller whose open chat is the bot Scout, with nothing said yet. */
  async function setup() {
    const s = stub();
    const c = new Controller(s.mini as never, init);
    env.controllers.push(c);
    await c.load();
    await act(async () => { await c.createBot("Scout", "Researcher", "Be brief", { mode: "ask", identity: { tagline: "Finds things out" } }); });
    return { c, ...s, id: c.state.conv?.id ?? "" };
  }

  /** Give the bot one finished exchange, as stored, and show it. */
  async function chatted(c: Controller, id: string, runId = "r1", question = QUESTION) {
    await c.store.saveRun({ id: runId, conversationId: id, status: "done", steps: [], segments: [{ type: "text", text: ANSWER }], prompt: question, startedAt: 10, endedAt: 20 } as unknown as Run);
    await c.store.modifyConversation(id, (cur) => {
      cur.items = [{ kind: "user", id: `u_${runId}`, text: question, at: 5 }, { kind: "run", id: `i_${runId}`, runId, at: 10 }];
      cur.history = [{ role: "user", content: question }, { role: "assistant", content: ANSWER }];
      cur.lastRunId = runId;
      cur.lastStatus = "done";
    });
    await act(async () => { await c.open(id); });
  }

  async function header(c: Controller) {
    const Head = () => {
      const s = useCtl(c);
      return s.conv?.bot ? <BotHeader c={c} s={s} conv={s.conv} onEdit={() => {}} /> : null;
    };
    await act(() => render(<Head />, env.root));
  }
  const openMenu = () => click(labelled("More for Scout"));

  async function profile(c: Controller, id: string) {
    const Host = () => <BotProfileModal c={c} s={useCtl(c)} onEdit={() => {}} />;
    await act(() => render(<Host />, env.root));
    await act(() => { c.openBotProfile(id); });
    await settle();
  }
  const past = () => document.querySelector<HTMLElement>('.mini-sheet section[aria-label="Past chats"]');

  async function filedBranches(c: Controller, botId: string) {
    await chatted(c, botId);
    const main = await c.store.getRun("r1", { readOnly: true });
    if (!main) throw new Error("Missing fixture's saved reply");
    const alternate = "alternate";
    const branchAnswer = "Another branch's saved fixture response.";
    const branchRun: Run = { ...main, id: "different-archived-reply", segments: [{ type: "text", text: branchAnswer }],
      childJobs: [{ id: "saved-job", parentRunId: "different-archived-reply", runId: "old-child",
        state: "running", startedAt: 1, ownerDeadlineAt: 2, delivered: false }] };
    await c.store.saveRun(branchRun);
    await c.store.modifyConversation(botId, (cur) => {
      cur.branches = [
        { id: "primary", label: "Primary", createdAt: 1, updatedAt: 10, items: cur.items, history: [] },
        { id: alternate, label: "Alternate", createdAt: 2, updatedAt: 11, history: [],
          items: [
            { kind: "user", id: "different-question", at: 5, text: "Alternate fixture question." },
            { kind: "run", id: "different-item", at: 10, runId: branchRun.id },
            { kind: "run", id: "same-run-again", at: 11, runId: branchRun.id },
          ] },
      ];
    });
    return { archived: await c.startBotFresh(botId), alternate, branchRun, branchAnswer };
  }

  describe("Past chats in words", () => {
    const p: BotPastChatSummary = { id: "p1", title: "", filedAt: 3, startedAt: Date.UTC(2026, 10, 21, 12), endedAt: Date.UTC(2026, 10, 24, 12), messages: 1, runs: 2 };

    it("says why a bot was not started fresh, differently for every reason, naming the bot", () => {
      const reasons: StartFreshRefusal[] = ["not_found", "not_a_bot", "empty", "running", "unsent", "queued", "deleting", "full"];
      const said = reasons.map((r) => freshRefusalText(r, "Scout"));
      expect(new Set(said).size).toBe(reasons.length);
      for (const line of said) expect(line).toMatch(/\.$/);
      for (const r of reasons.filter((x) => x !== "not_a_bot")) expect(freshRefusalText(r, "Scout")).toContain("Scout");
      expect(freshRefusalText("full", "Scout")).toContain(`${BOT_PAST_MAX} past chats`);
    });

    it("names a filed chat by what the person first wrote, or by its days when they wrote nothing", () => {
      expect(pastChatTitle({ ...p, title: " What changed? " })).toBe("What changed?");
      expect(pastChatTitle(p)).toBe(`Chat from ${pastChatDays(p)}`);
    });

    it("gives one day for a chat that began and ended on it, and both days otherwise", () => {
      expect(pastChatDays(p)).toContain(" to ");
      expect(pastChatDays({ startedAt: p.startedAt, endedAt: p.startedAt + 60_000 })).not.toContain(" to ");
    });

    it("counts messages and runs in the singular and the plural", () => {
      expect(pastChatLine(p)).toBe(`1 message · 2 runs · ${pastChatDays(p)}`);
      expect(pastChatLine({ ...p, messages: 3, runs: 1 })).toBe(`3 messages · 1 run · ${pastChatDays(p)}`);
    });
  });

  describe("Starting a bot fresh from the controller", () => {
    it("files the chat, shows the bot's chat empty, and keeps the bot the bot it was", async () => {
      const { c, id } = await setup();
      await chatted(c, id);
      const filed = await c.startBotFresh(id);
      expect(filed).toMatchObject({ title: QUESTION, messages: 1, runs: 1 });
      expect(c.state.conv).toMatchObject({ id, bot: true, title: "Scout", botRole: "Researcher", botInstructions: "Be brief", botIdentity: { tagline: "Finds things out" }, items: [] });
      expect(c.state.conv?.lastRunId).toBeUndefined();
      expect(c.state.convs.filter((x) => x.bot).map((x) => x.id)).toEqual([id]);
      expect(c.state.botPast[id]?.map((x) => x.id)).toEqual([filed.id]);
    });

    it("refuses an empty chat with the reason in words, and files nothing", async () => {
      const { c, id } = await setup();
      await expect(c.startBotFresh(id)).rejects.toThrow("Scout's chat is empty, so there is nothing to file.");
      expect(await c.store.listBotPastChats(id)).toEqual([]);
    });

    it("refuses while a run of the bot is going in this window, before storage is asked", async () => {
      const { c, id } = await setup();
      await chatted(c, id);
      const asked = vi.spyOn(c.store, "startBotFresh");
      await act(() => { c.set({ sessions: { ...c.state.sessions, [id]: { ...c.state.session, running: true } } }); });
      await expect(c.startBotFresh(id)).rejects.toThrow(freshRefusalText("running", "Scout"));
      expect(asked).not.toHaveBeenCalled();
      expect(c.state.conv?.items).toHaveLength(2);
    });

    it("only reads an exact archived branch and ignores non-matching stored run records", async () => {
      const { c, id } = await setup();
      const { archived, alternate, branchRun } = await filedBranches(c, id);
      const saved = await c.store.getBotPastChat(id, archived.id);
      const savedBranch = saved?.branches?.find(b => b.id === alternate);
      if (!saved || !savedBranch) throw new Error("Missing exact saved branch");
      const read = c.readBotPastChat.bind(c);
      const archive = vi.spyOn(c.store, "getBotPastChat");
      const run = vi.spyOn(c.store, "getRun");
      await expect(read(id, archived.id, "not-in-this-archive")).rejects.toThrow("branch");
      archive.mockResolvedValueOnce({ ...saved, id: "not-this-archive" });
      await expect(read(id, archived.id, alternate)).rejects.toThrow("past chat");
      archive.mockResolvedValueOnce({ ...saved, branches: [savedBranch, savedBranch] });
      await expect(read(id, archived.id, alternate)).rejects.toThrow("branch");
      expect(run).not.toHaveBeenCalled();
      run.mockResolvedValueOnce({ ...branchRun, id: "another-run" });
      expect(Object.keys((await read(id, archived.id, alternate))?.runs ?? {})).toEqual([]);
      run.mockResolvedValueOnce({ ...branchRun, conversationId: "another-bot" });
      expect(Object.keys((await read(id, archived.id, alternate))?.runs ?? {})).toEqual([]);
      expect(run.mock.calls).toEqual([[branchRun.id, { readOnly: true }], [branchRun.id, { readOnly: true }]]);
    });

    it("reads a filed chat with its runs, and deleting it takes it off the list", async () => {
      const { c, id } = await setup();
      await chatted(c, id);
      const filed = await c.startBotFresh(id);
      const read = await c.readBotPastChat(id, filed.id);
      expect(read?.chat.items.map((x) => x.kind)).toEqual(["user", "run"]);
      expect(Object.keys(read?.runs ?? {})).toEqual(["r1"]);
      await c.deleteBotPastChat(id, filed.id);
      expect(c.state.botPast[id]).toEqual([]);
      expect(await c.readBotPastChat(id, filed.id)).toBeUndefined();
      expect(await c.store.getRun("r1")).toBeUndefined();
    });
  });

  describe("Start fresh in the bot's menu", () => {
    it("comes first, apart from the rest, and has nothing to do while the chat is empty", async () => {
      const { c } = await setup();
      await header(c);
      await openMenu();
      expect(items().map((b) => b.textContent?.trim())).toEqual(["Start fresh", "Edit profile", "Open bot settings", "Duplicate", "Export", "Delete"]);
      expect(item("Start fresh")?.disabled).toBe(true);
    });

    it("asks first, saying where the chat goes and what the bot keeps, with Cancel changing nothing", async () => {
      const { c, id } = await setup();
      await chatted(c, id);
      await header(c);
      await openMenu();
      expect(item("Start fresh")?.disabled).toBe(false);
      await click(item("Start fresh"));
      const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]');
      expect(dialog?.textContent).toContain("Start fresh with Scout?");
      expect(dialog?.textContent).toContain("filed under Past chats on Scout's profile");
      expect(dialog?.textContent).toContain("keeps its settings, memory, schedules and mail");
      await click(button("Cancel", dialog ?? undefined));
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      expect(c.state.conv?.items).toHaveLength(2);
      expect(await c.store.listBotPastChats(id)).toEqual([]);
    });

    it("files the chat when confirmed, closes the question and says where the chat went", async () => {
      const { c, id, toasts } = await setup();
      await chatted(c, id);
      await header(c);
      await openMenu();
      await click(item("Start fresh"));
      await click(button("Start fresh", document.querySelector('[role="alertdialog"]') ?? undefined));
      await settle(80);
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      expect(c.state.conv?.items).toEqual([]);
      expect((await c.store.listBotPastChats(id)).map((x) => x.title)).toEqual([QUESTION]);
      expect(toasts.at(-1)).toBe("Started fresh. The earlier chat is under Past chats on Scout's profile.");
    });

    it("keeps the question open and says why when the bot cannot be started fresh", async () => {
      const { c, id } = await setup();
      await chatted(c, id);
      await header(c);
      await openMenu();
      await click(item("Start fresh"));
      vi.spyOn(c.store, "startBotFresh").mockResolvedValue({ ok: false, reason: "queued" });
      await click(button("Start fresh", document.querySelector('[role="alertdialog"]') ?? undefined));
      await settle(60);
      const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]');
      expect(dialog?.querySelector('[role="alert"]')?.textContent).toBe(freshRefusalText("queued", "Scout"));
      expect(c.state.conv?.items).toHaveLength(2);
    });
  });

  describe("Past chats on the bot's profile", () => {
    it("says there are none yet, and how one comes to be", async () => {
      const { c, id } = await setup();
      await profile(c, id);
      expect(past()?.textContent).toContain("None yet");
      expect(past()?.textContent).toContain("Start fresh");
      expect(past()?.querySelector("li")).toBeNull();
    });

    it("lists each filed chat, newest first, by what was first asked and how much was said", async () => {
      const { c, id } = await setup();
      await chatted(c, id);
      await c.startBotFresh(id);
      await chatted(c, id, "r2", "And today?");
      await c.startBotFresh(id);
      await profile(c, id);
      expect([...(past()?.querySelectorAll(".bot-past-title") ?? [])].map((x) => x.textContent)).toEqual(["And today?", QUESTION]);
      expect(past()?.querySelector(".bot-past-line")?.textContent).toMatch(/^1 message · 1 run · /);
    });

    it("opens one to read: what was asked and what the bot answered, with nothing to send or change", async () => {
      const { c, id } = await setup();
      await chatted(c, id);
      await c.startBotFresh(id);
      await profile(c, id);
      await click(labelled(`Read ${QUESTION}`));
      await settle();
      const dialog = document.querySelector<HTMLElement>(`[role="dialog"][aria-label="Past chat: ${QUESTION}"]`);
      expect(dialog?.textContent).toContain("Read-only");
      expect(dialog?.querySelector(".msg-user")?.textContent).toBe(QUESTION);
      expect(dialog?.querySelector(".bot-turn")?.textContent).toBe("Scout");
      expect(dialog?.querySelector(".msg-agent")?.textContent).toBe(ANSWER);
      expect(dialog?.querySelectorAll("textarea, input, [contenteditable]")).toHaveLength(0);
      expect([...(dialog?.querySelectorAll("button") ?? [])].map((b) => b.textContent?.trim() || b.getAttribute("aria-label"))).toEqual(["Close", "Close"]);
      await click(button("Close", dialog ?? undefined));
      expect(document.querySelector(`[role="dialog"][aria-label="Past chat: ${QUESTION}"]`)).toBeNull();
      expect(document.querySelector(".mini-sheet")).not.toBeNull();
    });

    it("loads the exact selected archived branch reply without repairing a saved child job", async () => {
      const { c, id, mini } = await setup();
      const { archived, alternate, branchRun, branchAnswer } = await filedBranches(c, id);
      await profile(c, id);
      const open = vi.spyOn(c, "readBotPastChat");
      const getRun = vi.spyOn(c.store, "getRun");
      const cap = vi.spyOn(mini, "cap"), write = vi.spyOn(mini.kv, "set"), remove = vi.spyOn(mini.kv, "delete");
      const tool = vi.spyOn(mini, "invoke"), model = vi.spyOn(mini, "capStream");
      await click(labelled(`Read ${QUESTION}`));
      const reader = () => document.querySelector(`[role="dialog"][aria-label="Past chat: ${QUESTION}"]`);
      await vi.waitFor(() => expect(reader()?.querySelector(".msg-agent")?.textContent).toBe(ANSWER));
      expect(getRun.mock.calls.map(([id]) => id)).toEqual(["r1"]);
      const branch = reader()?.querySelector("select");
      if (!branch) throw new Error("Missing archived branch picker");
      await act(() => { branch.value = alternate; branch.dispatchEvent(new Event("change", { bubbles: true })); });
      await vi.waitFor(() => expect(reader()?.querySelector(".msg-user")?.textContent).toBe("Alternate fixture question."));
      expect(reader()?.querySelector(".msg-agent")?.textContent).toBe(branchAnswer);
      expect(reader()?.querySelector(".bot-past-ended")).toBeNull();
      expect(open.mock.calls).toEqual([[id, archived.id], [id, archived.id, alternate]]);
      expect(getRun.mock.calls).toEqual([["r1", { readOnly: true }], [branchRun.id, { readOnly: true }]]);
      expect(tool).not.toHaveBeenCalled();
      expect(model).not.toHaveBeenCalled();
      expect(write).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
      expect(cap.mock.calls.filter(([cap, op]) => cap === "storage.kv" && op.startsWith("compareExchange"))).toEqual([]);
      expect(await c.store.getRun(branchRun.id, { readOnly: true })).toMatchObject({ childJobs: [{ state: "running" }] });
    });

    it("does not swap back to a late archived branch after returning to the main transcript", async () => {
      const { c, id } = await setup();
      const { archived, alternate, branchRun, branchAnswer } = await filedBranches(c, id);
      await profile(c, id);
      const lookup = c.store.getRun.bind(c.store);
      let release!: (value: Run) => void;
      const held = new Promise<Run>(resolve => { release = resolve; });
      const reads = vi.spyOn(c.store, "getRun").mockImplementation((runId, options) =>
        runId === branchRun.id ? held : lookup(runId, options));
      await click(labelled(`Read ${QUESTION}`));
      const reader = () => document.querySelector(`[role="dialog"][aria-label="Past chat: ${QUESTION}"]`);
      await vi.waitFor(() => expect(reader()?.querySelector(".msg-agent")?.textContent).toBe(ANSWER));
      const branch = reader()?.querySelector("select");
      if (!branch) throw new Error("Missing archived branch picker");
      try {
        await act(() => { branch.value = alternate; branch.dispatchEvent(new Event("change", { bubbles: true })); });
        await vi.waitFor(() => expect(reads.mock.calls.map(([id]) => id)).toEqual(["r1", branchRun.id]));
        expect(reader()?.textContent).toContain("Loading…");
        expect(reader()?.textContent).not.toContain(ANSWER);
        await act(() => { branch.value = ""; branch.dispatchEvent(new Event("change", { bubbles: true })); });
        await vi.waitFor(() => expect(reader()?.querySelector(".msg-agent")?.textContent).toBe(ANSWER));
      } finally {
        await act(async () => { release(branchRun); await held; });
      }
      expect(reader()?.querySelector(".msg-agent")?.textContent).toBe(ANSWER);
      expect(reader()?.textContent).not.toContain(branchAnswer);
      expect(await c.store.getBotPastChat(id, archived.id)).toBeDefined();
    });

    it.each([
      ["done", "The run finished without a written reply."],
      ["error", "Scout's run failed: Fixture could not finish."],
    ] as const)("counts archived %s runs without promising a written reply", async (status, outcome) => {
      const { c, id, mini } = await setup();
      await chatted(c, id);
      const saved = await c.store.getRun("r1", { readOnly: true });
      if (!saved) throw new Error("Missing the fixture run");
      await c.store.saveRun({ ...saved, status, segments: [], error: status === "error" ? "Fixture could not finish." : undefined });
      await c.store.modifyConversation(id, (cur) => { cur.lastStatus = status; cur.history = [{ role: "user", content: QUESTION }]; });
      const archived = await c.startBotFresh(id);
      expect(archived).toMatchObject({ messages: 1, runs: 1 });
      await profile(c, id);
      const open = vi.spyOn(c, "readBotPastChat");
      const read = vi.spyOn(c.store, "getRun");
      const invoke = vi.spyOn(mini, "invoke");
      const model = vi.spyOn(mini, "capStream");
      const write = vi.spyOn(mini.kv, "set");
      await click(labelled(`Read ${QUESTION}`));
      const dialog = document.querySelector<HTMLElement>(`[role="dialog"][aria-label="Past chat: ${QUESTION}"]`);
      await vi.waitFor(() => expect(dialog?.querySelector(".bot-past-ended")?.textContent).toBe(outcome));
      expect(dialog?.querySelector(".msg-agent")).toBeNull();
      expect(open.mock.calls).toEqual([[id, archived.id]]);
      expect(read.mock.calls).toEqual([["r1", { readOnly: true }]]);
      expect(invoke).not.toHaveBeenCalled();
      expect(model).not.toHaveBeenCalled();
      expect(write).not.toHaveBeenCalled();
      expect(past()?.querySelector(".bot-past-line")?.textContent).toMatch(/^1 message · 1 run · /);
      expect(dialog?.textContent).toContain("1 message · 1 run · ");
      expect(dialog?.textContent).not.toContain("1 reply");
    });

    it("says how a turn ended when it left no words or its record is gone", async () => {
      const { c, id } = await setup();
      await chatted(c, id);
      await c.store.saveRun({ id: "r1", conversationId: id, status: "error", error: "model offline", steps: [], segments: [], prompt: QUESTION, startedAt: 10, endedAt: 20 } as unknown as Run);
      await c.startBotFresh(id);
      await profile(c, id);
      await click(labelled(`Read ${QUESTION}`));
      await settle();
      expect(document.querySelector(".bot-past-ended")?.textContent).toBe("Scout's run failed: Mini could not reach the AI service. Check your internet connection, then try again.");
    });

    it.each([
      ["interrupted", true, "This run was interrupted. The saved reply may be incomplete."],
      ["interrupted", false, "This run was interrupted before it left a written reply."],
      ["stopped", true, "The run was stopped here."],
    ] as const)("distinguishes an archived %s run with reply=%s from a completed reply", async (status, hasReply, evidence) => {
      const { c, id } = await setup();
      await chatted(c, id);
      const first = await c.store.getRun("r1", { readOnly: true });
      if (!first) throw new Error("Missing saved fixture run");
      await c.store.saveRun({ ...first, status, segments: hasReply ? first.segments : [] });
      await c.store.saveRun({ ...first, id: "r2", segments: [{ type: "text", text: "Later completed reply." }] });
      await c.store.modifyConversation(id, conv => {
        conv.items.push({ kind: "user", id: "later-input", text: "Later question", at: 21 }, { kind: "run", id: "later-reply", runId: "r2", at: 22 });
        conv.lastRunId = "r2";
        conv.lastStatus = "done";
      });
      await c.startBotFresh(id);
      await profile(c, id);
      await click(labelled(`Read ${QUESTION}`));
      await settle();
      const dialog = document.querySelector('[role="dialog"]');
      expect([...need(dialog, "past chat dialog").querySelectorAll(".msg-agent")].map(x => x.textContent)).toEqual(hasReply ? [ANSWER, "Later completed reply."] : ["Later completed reply."]);
      expect(dialog?.querySelector(".bot-past-ended")?.textContent).toBe(evidence);
      expect(dialog?.querySelectorAll(".bot-past-ended")).toHaveLength(1);
      expect(button("Resume", need(dialog, "past chat dialog"))).toBeUndefined();
    });

    it("deletes one after asking, and leaves the bot and its chat alone", async () => {
      const { c, id } = await setup();
      await chatted(c, id);
      await c.startBotFresh(id);
      await profile(c, id);
      await click(labelled(`Delete ${QUESTION}`));
      const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]');
      expect(dialog?.textContent).toContain("Delete this past chat?");
      expect(dialog?.textContent).toContain("This cannot be undone.");
      await click(button("Delete chat", dialog ?? undefined));
      await settle(80);
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      expect(past()?.textContent).toContain("None yet");
      expect(await c.store.listBotPastChats(id)).toEqual([]);
      expect((await c.store.getConversation(id))?.title).toBe("Scout");
    });

    it("shows one pending Past chats list retry and allows another after failure", async () => {
      const { c, id } = await setup();
      let fail = () => {};
      const pending = new Promise<BotPastChatSummary[]>((_, reject) => { fail = () => reject(new Error("Still offline")); });
      const read = vi.spyOn(c.store, "listBotPastChats").mockRejectedValueOnce(new Error("offline")).mockReturnValueOnce(pending);
      await profile(c, id);
      const retry = button("Retry", past() ?? undefined);
      if (!retry) throw new Error("Missing list Retry");
      await act(() => { retry.click(); retry.click(); });
      expect(read).toHaveBeenCalledTimes(2);
      expect(past()?.querySelector('[role="status"]')?.textContent).toContain("Loading");
      expect(past()?.querySelector('[role="alert"]')).toBeNull();
      await act(async () => { fail(); await settle(); });
      expect(past()?.querySelector('[role="alert"]')?.textContent).toContain("Still offline");
      await click(button("Retry", past() ?? undefined));
      await settle();
      expect(read).toHaveBeenCalledTimes(3);
      expect(past()?.textContent).toContain("None yet");
    });

    it("says so when the list cannot be read, instead of showing none, and reads it again on Retry", async () => {
      const { c, id } = await setup();
      await chatted(c, id);
      await c.startBotFresh(id);
      await act(() => { c.set({ botPast: {} }); });
      const read = vi.spyOn(c.store, "listBotPastChats").mockRejectedValueOnce(new Error("storage offline"));
      await profile(c, id);
      expect(past()?.querySelector('[role="alert"]')?.textContent).toContain("Could not load its past chats. storage offline");
      expect(past()?.textContent).not.toContain("None yet");
      await click(button("Retry", past() ?? undefined));
      await settle();
      expect(read).toHaveBeenCalledTimes(2);
      expect(past()?.querySelector(".bot-past-title")?.textContent).toBe(QUESTION);
    });
  });

  it("retries a failed archived Bot chat read once even with two rapid clicks", async () => {
    const { c, id } = await setup();
    await chatted(c, id);
    const archived = await c.startBotFresh(id);
    const data = await c.readBotPastChat(id, archived.id);
    expect(data?.runs.r1?.id).toBe("r1");
    let finish = () => {};
    const pending = new Promise<typeof data>(resolve => { finish = () => resolve(data); });
    const read = vi.spyOn(c, "readBotPastChat").mockRejectedValueOnce(new Error("storage offline")).mockReturnValue(pending);

    await profile(c, id);
    await click(labelled(`Read ${QUESTION}`));
    const reader = () => document.querySelector<HTMLElement>(`[role="dialog"][aria-label="Past chat: ${QUESTION}"]`);
    await vi.waitFor(() => expect(reader()?.querySelector('[role="alert"]')?.textContent).toContain("storage offline"));
    const retry = button("Retry", reader() ?? undefined);
    if (!retry) throw new Error("No Retry button");
    await act(() => { retry.click(); retry.click(); });
    expect(reader()?.textContent).toContain("Loading…");
    await act(async () => { finish(); await pending; });

    expect(read.mock.calls).toEqual([[id, archived.id], [id, archived.id]]);
    expect(reader()?.querySelector(".msg-agent")?.textContent).toBe(ANSWER);
    expect(reader()?.querySelector('[role="alert"]')).toBeNull();
  });

  it("keeps the current Bot chat on Cancel, then files exactly one copy on a fresh double-click", async () => {
    const { c, id } = await setup();
    await chatted(c, id);
    const start = vi.spyOn(c, "startBotFresh");
    await header(c);
    await openMenu();
    await click(item("Start fresh"));
    const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
    const canceledConfirm = button("Start fresh", dialog() ?? undefined);
    const cancel = button("Cancel", dialog() ?? undefined);
    if (!canceledConfirm || !cancel) throw new Error("Missing initial review buttons");
    await act(() => {
      cancel.click();
      canceledConfirm.click();
    });
    expect(start).not.toHaveBeenCalled();
    expect(c.state.conv?.items).toHaveLength(2);
    expect(await c.store.listBotPastChats(id)).toEqual([]);

    await openMenu();
    await click(item("Start fresh"));
    const confirmed = button("Start fresh", dialog() ?? undefined);
    if (!confirmed) throw new Error("Missing fresh review button");
    await act(() => { confirmed.click(); confirmed.click(); });
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(start.mock.calls).toEqual([[id]]);
    expect(c.state.conv?.items).toEqual([]);
    const archived = await c.store.listBotPastChats(id);
    expect(archived.map(chat => chat.title)).toEqual([QUESTION]);
    const archivedId = archived[0]?.id;
    if (!archivedId) throw new Error("Missing archived chat");
    const record = await c.readBotPastChat(id, archivedId);
    expect(record?.chat.items.map(it => it.kind)).toEqual(["user", "run"]);
    expect(Object.keys(record?.runs ?? {})).toEqual(["r1"]);
  });
});

describe("Bot · precheck-ui", () => {
  const SCHEDULE: BotTrigger = { id: "trg_hourly", kind: "schedule", label: "Hourly", enabled: true, scheduleHint: "every 1 hour" };
  const EVENT: BotTrigger = { id: "trg_event", kind: "event", label: "On deploy", enabled: true, eventTopic: "deploy.finished" };

  function stub() {
    const data = new Map<string, unknown>();
    const procs: Record<string, unknown>[] = [];
    const host = { result: { code: 0, signal: null, stdout: "", stderr: "", timedOut: false, truncated: false } as unknown };
    const mini = {
      context: { workspace: "test", account: "a", org: "o1" }, settings: {},
      on: () => () => {},
      kv: {
        get: async (k: string) => data.get(k),
        set: async (k: string, v: unknown) => void (v === undefined ? data.delete(k) : data.set(k, structuredClone(v))),
        delete: async (k: string) => void data.delete(k),
        list: async (p = "") => [...data.keys()].filter((k) => k.startsWith(p)),
      },
      model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
      cap: async (cap: string, op: string, arg: Record<string, unknown>) => {
        if (cap === "storage.kv" && op === "compareExchange") {
          const exp = arg.expected as { present: boolean; value?: unknown };
          const rep = arg.replacement as { present: boolean; value?: unknown };
          if (JSON.stringify(data.get(arg.key as string)) !== JSON.stringify(exp.present ? exp.value : undefined)) return { swapped: false };
          if (rep.present) data.set(arg.key as string, structuredClone(rep.value)); else data.delete(arg.key as string);
          return { swapped: true };
        }
        if (cap === "host.process" && op === "run") { procs.push(arg); return host.result; }
        return { actions: [action("notes.list.v1")] };
      },
      actions: { list: async () => [] },
      activity: { list: async () => [] },
      ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
      invoke: async () => ({ status: "ok", output: {} }),
    };
    return { mini, data, procs, host };
  }

  function Studio({ c }: { c: Controller }) {
    const s = useCtl(c);
    return <BotStudioModal c={c} s={s} />;
  }
  const settle = async (ms = 40) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };

  /** A bot with a saved hourly schedule and an event trigger, its Studio open on Automation. `seed` stores before it opens. */
  async function setup(seed?: (data: Map<string, unknown>, id: string) => void) {
    const s = stub();
    const c = new Controller(s.mini as never, init);
    env.controllers.push(c);
    await c.load();
    await act(async () => { await c.createBot("Scout", "Researcher"); });
    const id = c.state.conv?.id ?? "";
    await act(async () => { await c.saveBotTriggers(id, [SCHEDULE, EVENT]); });
    seed?.(s.data, id);
    await act(async () => { render(<Studio c={c} />, env.root); });
    await act(() => { c.openBotStudio(id, "triggers"); });
    await settle();
    return { c, id, ...s };
  }

  const row = (label = "Hourly") => document.querySelector<HTMLElement>(`section[aria-label="Check first: ${label}"]`);
  const button = (text: string) => [...(row()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === text);
  const click = async (text: string) => {
    const b = button(text);
    expect(b, `button "${text}"`).toBeTruthy();
    await act(async () => { b?.click(); });
    // the act itself, then the row reading what is stored now
    await settle();
    await settle();
  };
  const type = async (value: string) => {
    const input = row()?.querySelector<HTMLInputElement>('input[aria-label="Check command: Hourly"]');
    if (!input) throw new Error("the check's command field is not shown");
    await act(async () => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
  };

  describe("check first, in Bot Studio", () => {
    it("is on every saved schedule and on no other trigger", async () => {
      await setup();
      expect(row()?.textContent).toContain("Check first");
      expect(row()?.textContent).toContain("off");
      expect(button("Add a check")?.disabled).toBe(false);
      expect(row("On deploy")).toBeNull();
      expect(document.querySelectorAll('section[aria-label^="Check first:"]')).toHaveLength(1);
    });

    it("retries a failed check read without running a check or changing its saved value", async () => {
      const { c, data, id, procs } = await setup((kv, bot) => {
        kv.set(botPrecheckKey(bot), { trg_hourly: { command: "test -f harmless.fixture", timeoutSec: 10, setAt: 1 } });
      });
      const read = vi.spyOn(c, "getBotPrechecks").mockRejectedValueOnce(new Error("Check settings not reachable."));
      await act(() => render(<TriggerPrecheck c={c} botId={id} triggerId={SCHEDULE.id} label="Hourly" saved />, env.root));
      await vi.waitFor(() => expect(row()?.textContent).toContain("Check settings not reachable."));
      expect(row()?.textContent).not.toContain("off");
      expect(button("Add a check")?.disabled).toBe(true);
      await click("Retry reading check");
      expect(read).toHaveBeenCalledTimes(2);
      expect(button("Edit check")?.disabled).toBe(false);
      expect(row()?.querySelector("code")?.textContent).toBe("test -f harmless.fixture");
      expect(data.get(botPrecheckKey(id))).toMatchObject({ trg_hourly: { command: "test -f harmless.fixture", setAt: 1 } });
      expect(procs).toEqual([]);
    });

    it("preserves a newer saved check and keeps the open editor's draft for explicit review", async () => {
      const { data, id, procs } = await setup((kv, bot) => {
        kv.set(botPrecheckKey(bot), { trg_hourly: { command: "test -f former.fixture", timeoutSec: 10, setAt: 1 } });
      });
      await click("Edit check");
      await type("test -f private-draft.fixture");
      const newer = { command: "test -f newer.fixture", timeoutSec: 15, setAt: 2 };
      data.set(botPrecheckKey(id), { trg_hourly: newer });
      await click("Save check");
      expect(data.get(botPrecheckKey(id))).toEqual({ trg_hourly: newer });
      expect(row()?.querySelector<HTMLInputElement>("input")?.value).toBe("test -f private-draft.fixture");
      expect(row()?.querySelector("code")?.textContent).toBe(newer.command);
      expect(button("Save check")?.disabled).toBe(true);
      await click("Review saved check");
      expect(row()?.querySelector<HTMLInputElement>("input")?.value).toBe("test -f private-draft.fixture");
      expect(data.get(botPrecheckKey(id))).toEqual({ trg_hourly: newer });
      await click("Save check");
      expect(data.get(botPrecheckKey(id))).toMatchObject({ trg_hourly: { command: "test -f private-draft.fixture", timeoutSec: 10 } });
      expect(procs).toEqual([]);
    });

    it("saves a command at once and shows it; Remove takes it out of storage", async () => {
      const { data, id } = await setup();
      await click("Add a check");
      expect(row()?.textContent).toContain("no tokens are spent");
      expect(row()?.textContent).toContain("Exit 1–125: skip this run");
      expect(row()?.textContent).toContain("Other exit codes, signals and timeouts are reported as failures.");
      await type("  test -f go.flag ");
      await click("Save check");
      expect(data.get(botPrecheckKey(id))).toEqual({ trg_hourly: { command: "test -f go.flag", timeoutSec: 10, setAt: expect.any(Number) } });
      expect(row()?.querySelector("code")?.textContent).toBe("test -f go.flag");
      expect(row()?.textContent).toContain("Not checked yet");
      expect(row()?.querySelector("input")).toBeNull();

      await click("Edit check");
      expect(row()?.querySelector<HTMLInputElement>("input")?.value).toBe("test -f go.flag");
      await click("Remove check");
      expect(data.get(botPrecheckKey(id))).toEqual({});
      expect(JSON.stringify([...data.values()])).not.toContain("go.flag");
      expect(row()?.querySelector("code")).toBeNull();
      expect(row()?.textContent).toContain("off");
    });

    it("Cancel retires the old Save and Run buttons before repaint", async () => {
      const { data, id, procs } = await setup();
      await click("Add a check");
      await type("test -f harmless.fixture");
      const cancel = must(button("Cancel")), save = must(button("Save check")), run = must(button("Run check now"));
      await act(() => { cancel.click(); run.click(); save.click(); });
      await settle();
      expect(procs).toHaveLength(0);
      expect(data.has(botPrecheckKey(id))).toBe(false);
      await click("Add a check");
      await type("test -f fresh.fixture");
      await click("Save check");
      expect(data.get(botPrecheckKey(id))).toMatchObject({ trg_hourly: { command: "test -f fresh.fixture" } });
    });

    it("never saves or runs unfinished composition and uses the committed text before repaint", async () => {
      const { data, id, procs } = await setup();
      await click("Add a check");
      await type("test -f old.fixture");
      const input = must(row()?.querySelector<HTMLInputElement>('[aria-label="Check command: Hourly"]'));
      await act(() => {
        input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        input.value = "test -f partial.fixture";
        input.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
        button("Run check now")?.click();
        button("Save check")?.click();
      });
      await settle();
      expect(procs).toHaveLength(0);
      expect(data.has(botPrecheckKey(id))).toBe(false);
      await act(() => {
        input.value = "test -f finish.fixture";
        input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      });
      await act(() => {
        input.value = "test -f latest.fixture";
        input.dispatchEvent(new InputEvent("input", { bubbles: true }));
        button("Run check now")?.click();
      });
      await vi.waitFor(() => expect(procs).toHaveLength(1));
      expect(procs[0]?.args).toEqual(["-c", "test -f latest.fixture"]);
      expect(data.has(botPrecheckKey(id))).toBe(false);
    });

    it("a rapid double click runs the reviewed check just once", async () => {
      const { host, procs } = await setup();
      await click("Add a check");
      await type("test -f harmless.fixture");
      let finish!: (result: unknown) => void;
      host.result = new Promise(resolve => { finish = resolve; });
      try {
        const run = must(button("Run check now"));
        await act(() => { run.click(); run.click(); });
        await settle();
        expect(procs).toHaveLength(1);
        expect(row()?.textContent).toContain("Running…");
      } finally {
        await act(() => finish({ code: 0, signal: null, stdout: "", stderr: "", timedOut: false, truncated: false }));
      }
    });

    it("says why a command is not valid and writes nothing", async () => {
      const { data, id } = await setup();
      await click("Add a check");
      expect(button("Save check")?.disabled).toBe(true);
      await type("   ");
      expect(button("Save check")?.disabled).toBe(true);
      await type("x".repeat(PRECHECK_LIMITS.command + 1));
      await click("Save check");
      expect(row()?.querySelector('[role="alert"]')?.textContent).toContain("too long");
      expect(data.has(botPrecheckKey(id))).toBe(false);
      expect(row()?.querySelector("input")).toBeTruthy();
    });

    it("calls out a check that has failed three times in a row", async () => {
      await setup((data, id) => {
        data.set(botPrecheckKey(id), { trg_hourly: { command: "gh pr list", timeoutSec: 10, setAt: 5 } });
        data.set(botPrecheckLastKey(id), { trg_hourly: { outcome: "failed", code: 127, durationMs: 3, detail: "sh: gh: command not found", at: Date.now(), checkSetAt: 5, failures: 3, skipped: 0 } });
      });
      expect(row()?.textContent).toContain("failed (exit 127), 3 times in a row");
      expect(row()?.querySelector('[role="alert"]')?.textContent).toBe("This check has failed 3 times in a row, so the bot has not run. Last error: sh: gh: command not found");
    });

    it.each(["bot", "schedule"] as const)("does not run a check once its %s was removed elsewhere", async (removed) => {
      const { data, id, procs } = await setup();
      await click("Add a check");
      await type("test -f harmless.fixture");
      const key = K.conv(id);
      if (removed === "bot") data.delete(key);
      else data.set(key, { ...(data.get(key) as Record<string, unknown>), botTriggers: [EVENT] });
      await click("Run check now");
      expect(procs).toEqual([]);
      expect(row()?.querySelector('[role="alert"]')?.textContent).toContain("Nothing ran");
      expect(row()?.querySelector<HTMLInputElement>("input")?.value).toBe("test -f harmless.fixture");
    });

    it("does not show the result of a command that has since changed", async () => {
      await setup((data, id) => {
        data.set(botPrecheckKey(id), { trg_hourly: { command: "gh pr list", timeoutSec: 10, setAt: 9 } });
        data.set(botPrecheckLastKey(id), { trg_hourly: { outcome: "failed", code: 127, durationMs: 3, detail: "old", at: Date.now(), checkSetAt: 5, failures: 4, skipped: 0 } });
      });
      expect(row()?.textContent).toContain("Not checked yet");
      expect(row()?.querySelector('[role="alert"]')).toBeNull();
    });

    it("runs the draft now, says what it would do, and records nothing", async () => {
      const { data, id, procs, host } = await setup();
      await click("Add a check");
      await type("test -f go.flag");
      host.result = { code: 1, signal: null, stdout: "", stderr: "", timedOut: false, truncated: false };
      await click("Run check now");
      expect(procs).toEqual([{ command: "sh", args: ["-c", "test -f go.flag"], stdin: "", timeoutMs: 10_000 }]);
      expect(row()?.textContent).toContain("Nothing to do (exit 1)");
      host.result = { code: 127, signal: null, stdout: "", stderr: "sh: gh: command not found\n", timedOut: false, truncated: false };
      await click("Run check now");
      expect(row()?.textContent).toContain("Failed: sh: gh: command not found");
      host.result = { code: 0, signal: null, stdout: "", stderr: "", timedOut: false, truncated: false };
      await click("Run check now");
      expect(row()?.textContent).toContain("Would run");
      expect(data.has(botPrecheckLastKey(id))).toBe(false);
      expect(data.has(botPrecheckKey(id))).toBe(false);
    });

    it("does not show the result of a run against a command that was edited meanwhile", async () => {
      const { host } = await setup();
      await click("Add a check");
      await type("test -f go.flag");
      let finish: (v: unknown) => void = () => {};
      host.result = new Promise((resolve) => { finish = resolve; });
      await click("Run check now");
      expect(row()?.textContent).toContain("Running…");
      await type("rm -rf build");
      await act(async () => { finish({ code: 0, signal: null, stdout: "", stderr: "", timedOut: false, truncated: false }); await Promise.resolve(); });
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
      expect(row()?.textContent).not.toContain("Running…");
      expect(row()?.textContent).not.toContain("Would run");
    });

    it("forgets the check of a schedule that is deleted", async () => {
      const { c, data, id } = await setup();
      await click("Add a check");
      await type("test -f go.flag");
      await click("Save check");
      await act(async () => { await c.saveBotTriggers(id, [EVENT]); });
      expect(data.get(botPrecheckKey(id))).toEqual({});
    });

    it("refuses a check for a trigger that is not one of the bot's saved schedules", async () => {
      const { c, data, id } = await setup();
      await expect(c.setBotPrecheck(id, "trg_event", { command: "x" }, null)).rejects.toThrow("Save the schedule first.");
      await expect(c.setBotPrecheck(id, "trg_new", { command: "x" }, null)).rejects.toThrow("Save the schedule first.");
      expect(data.has(botPrecheckKey(id))).toBe(false);
    });

    it("waits for a schedule that is not saved yet", async () => {
      const { c, id } = await setup();
      await act(async () => { render(<TriggerPrecheck c={c} botId={id} triggerId="trg_new" label="Hourly" saved={false} />, env.root); });
      await settle();
      expect(row()?.textContent).toContain("Save the schedule first.");
      expect(button("Add a check")?.disabled).toBe(true);
    });

    it("shows nothing with a controller that has no checks", async () => {
      await act(async () => { render(<TriggerPrecheck c={{} as Controller} botId="b" triggerId="t" label="Hourly" saved />, env.root); });
      expect(env.root.innerHTML).toBe("");
    });
  });
});

describe("Bot · profile-open", () => {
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

  /** A controller with two bots, Relay and then Scout (the open chat), and the whole chat drawn. */
  async function setup() {
    const c = new Controller(stub().mini as never, init);
    env.controllers.push(c);
    await c.load();
    await act(async () => { await c.createBot("Relay", "Escalations", "Hand things on", { mode: "ask" }); });
    const relay = c.state.conv?.id ?? "";
    await act(async () => { await c.createBot("Scout", "Researcher", "Be brief", { mode: "ask" }); });
    const scout = c.state.conv?.id ?? "";
    await act(() => render(<Chat c={c} />, env.root));
    await settle();
    return { c, relay, scout };
  }

  describe("where a bot's profile opens from", () => {
    it("opens from the avatar and name in the bot's header, which still shows what the bot is doing", async () => {
      await setup();
      const who = one<HTMLButtonElement>(".bot-presence button.bot-who");
      expect(who?.querySelector(".mini-bot")).not.toBeNull();
      expect(who?.querySelector(".bot-presence-name")?.textContent).toBe("Scout");
      expect(who?.querySelector(".bot-presence-state")?.textContent).toBe("New");
      expect(who?.getAttribute("aria-haspopup")).toBe("dialog");
      expect(who?.getAttribute("title")).toBe("Scout's profile");
      expect(sheet("Scout: profile")).toBeNull();
      await click(who);
      expect(sheet("Scout: profile")).not.toBeNull();
    });

    it("opens from the introduction of an empty chat", async () => {
      await setup();
      const who = one<HTMLButtonElement>("button.bot-welcome-id");
      expect(who?.querySelector(".bot-welcome-name")?.textContent).toBe("Scout");
      await click(who);
      expect(sheet("Scout: profile")).not.toBeNull();
    });

    it("opens from the avatar and name beside the bot's turn", async () => {
      const { c } = await setup();
      await act(async () => { await c.send("Hello"); });
      // The turn is drawn once the run's item lands, which takes longer under load than any fixed wait: poll for it.
      for (let i = 0; i < 100 && !one("button.bot-turn"); i++) await settle(30);
      const who = one<HTMLButtonElement>("button.bot-turn");
      expect(who?.textContent?.trim()).toBe("Scout");
      await click(who);
      expect(sheet("Scout: profile")).not.toBeNull();
    });

    it("is not offered where there is no profile to open (a bot that does not exist yet)", async () => {
      const { c } = await setup();
      const conv = c.state.conv;
      if (!conv) throw new Error("No bot is open");
      await act(() => render(<><BotWelcome s={c.state} conv={conv} onSend={() => {}} /><BotTurn s={c.state} conv={conv} /></>, env.root));
      expect(one(".bot-welcome-id")?.tagName).toBe("DIV");
      expect(one(".bot-turn")?.tagName).toBe("DIV");
      expect(one("button.bot-who")).toBeNull();
    });
  });

  describe("Edit, from a bot's profile", () => {
    it("opens the settings of the bot whose chat is open", async () => {
      const { c, scout } = await setup();
      await click(one(".bot-presence button.bot-who"));
      await click(inSheet("Scout: profile", "Edit"));
      expect(sheet("Scout: profile")).toBeNull();
      expect(sheet("Bot settings")).not.toBeNull();
      expect(c.state.conv?.id).toBe(scout);
    });

    it("for another bot, opens that bot's chat with its settings; opening a different chat closes them", async () => {
      const { c, relay, scout } = await setup();
      await act(() => c.openBotProfile(relay));
      await settle();
      await click(inSheet("Relay: profile", "Edit"));
      await settle(60);
      expect(c.state.conv?.id).toBe(relay);
      expect(sheet("Bot settings")?.textContent).toContain("Relay");
      await act(async () => { await c.open(scout); });
      await settle();
      expect(sheet("Bot settings")).toBeNull();
    });

    it("opens nothing when the other bot is gone by then", async () => {
      const { c, relay, scout } = await setup();
      await act(() => c.openBotProfile(relay));
      await settle();
      const edit = inSheet("Relay: profile", "Edit");
      await c.store.deleteConversation(relay);
      await click(edit);
      await settle(60);
      expect(c.state.conv?.id).toBe(scout);
      expect(sheet("Bot settings")).toBeNull();
      // Nothing is left waiting to open over the next chat either.
      await act(async () => { await c.open(scout); });
      await settle();
      expect(sheet("Bot settings")).toBeNull();
    });
  });
});

describe("Bot · profile-sheet", () => {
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
  const sheet = () => document.querySelector<HTMLElement>(".mini-sheet");
  const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>(".mini-sheet button")].find((b) => b.textContent?.trim() === text);
  const click = async (el: HTMLElement | undefined) => {
    if (!el) throw new Error("Nothing to click");
    await act(() => { el.click(); });
  };
  /** The lines of one of the profile's sections, by the section's name. */
  const lines = (section: string) => [...document.querySelectorAll<HTMLElement>(`.mini-sheet section[aria-label="${section}"] li`)].map((li) => li.textContent?.trim());

  const MORNING = { id: "t1", kind: "schedule", label: "Morning", enabled: true, scheduleHint: "weekdays at 09:00" } as BotTrigger;

  /**
   * A controller with two bots: Relay (with a trigger), then Scout (the open chat, with a tagline and an about). The
   * profile is mounted as the chat mounts it; `edits` holds the bots "Edit" was chosen for.
   */
  async function setup(surface: "profile" | "studio" = "profile") {
    const s = stub();
    const c = new Controller(s.mini as never, init);
    env.controllers.push(c);
    await c.load();
    await act(async () => { await c.createBot("Relay", "Escalations"); });
    const relay = c.state.conv?.id ?? "";
    await c.store.modifyConversation(relay, (cur) => { cur.botTriggers = [MORNING]; });
    await act(async () => { await c.createBot("Scout", "Researcher", "Be brief", { mode: "ask", identity: { tagline: "Finds things out", about: "Reads the release notes every morning." } }); });
    const scout = c.state.conv?.id ?? "";
    const edits: string[] = [];
    const Host = () => {
      const state = useCtl(c);
      return surface === "profile"
        ? <BotProfileModal c={c} s={state} onEdit={(id) => { edits.push(id); }} />
        : <BotStudioModal c={c} s={state} />;
    };
    await act(() => render(<Host />, env.root));
    return { c, relay, scout, edits };
  }

  const openProfile = async (c: Controller, id: string) => {
    await act(() => { c.openBotProfile(id); });
    await settle();
  };

  describe("A bot's profile", () => {
    it("is closed until it is asked for, and opens as a modal sheet named for the bot", async () => {
      const { c, scout } = await setup();
      expect(sheet()).toBeNull();
      await openProfile(c, scout);
      expect(sheet()?.getAttribute("role")).toBe("dialog");
      expect(sheet()?.getAttribute("aria-modal")).toBe("true");
      expect(sheet()?.getAttribute("aria-label")).toBe("Scout: profile");
    });

    it("shows who the bot is: its avatar, large and in its state, its name, its tagline and its about", async () => {
      const { c, scout } = await setup();
      await openProfile(c, scout);
      const who = sheet()?.querySelector<HTMLElement>(".bot-profile-id");
      expect(who?.querySelector(".mini-bot")?.getAttribute("data-state")).toBe("idle");
      expect(who?.querySelector(".mini-bot")?.hasAttribute("data-hero")).toBe(true);
      expect(who?.querySelector(".bot-profile-name")?.textContent).toBe("Scout");
      expect(who?.querySelector(".bot-profile-tagline")?.textContent).toBe("Finds things out");
      expect(sheet()?.querySelector(".bot-profile-about")?.textContent).toBe("Reads the release notes every morning.");
    });

    it("says what it can do, what makes it run and how it is doing, in words", async () => {
      const { c, scout } = await setup();
      await openProfile(c, scout);
      expect(lines("What it can do")).toEqual(["Asks you before it changes anything.", "Works in any app."]);
      expect(lines("What makes it run")).toEqual(["Only when you message it."]);
      expect(lines("How it is doing")).toEqual(["New"]);
    });

    it("lists the routines of the bot whose chat is open, and never lends them to another bot", async () => {
      const { c, relay, scout } = await setup();
      await act(() => { c.set({ routines: { convId: scout, loading: false, available: true, list: [{ id: "r1", label: "Digest", enabled: true, describe: "Every 15 minutes" }] } }); });
      await openProfile(c, scout);
      expect(lines("What makes it run")).toEqual(["Every 15 minutes"]);
      await openProfile(c, relay);
      expect(lines("What makes it run")).toEqual(["Weekdays at 09:00"]);
    });

    it("reads a bot whose chat is not open from where it is kept, and leaves out an about it does not have", async () => {
      const { c, relay } = await setup();
      await openProfile(c, relay);
      expect(sheet()?.getAttribute("aria-label")).toBe("Relay: profile");
      expect(sheet()?.querySelector(".bot-profile-name")?.textContent).toBe("Relay");
      expect(sheet()?.querySelector(".bot-profile-tagline")?.textContent).toBe("Escalations");
      expect(sheet()?.querySelector(".bot-profile-about")).toBeNull();
      expect(lines("What makes it run")).toEqual(["Weekdays at 09:00"]);
    });

    it("closes from its Close button", async () => {
      const { c, scout } = await setup();
      await openProfile(c, scout);
      await click(sheet()?.querySelector<HTMLButtonElement>('button[aria-label="Close"]') ?? undefined);
      expect(sheet()).toBeNull();
      expect(c.state.profileBotId).toBeUndefined();
    });

    it("Chat opens that bot's chat and closes the profile", async () => {
      const { c, relay, scout } = await setup();
      expect(c.state.conv?.id).toBe(scout);
      await openProfile(c, relay);
      await click(button("Chat"));
      await settle();
      expect(c.state.conv?.id).toBe(relay);
      expect(sheet()).toBeNull();
    });

    it("Edit hands the bot to whoever owns its settings, and closes the profile", async () => {
      const { c, relay, edits } = await setup();
      await openProfile(c, relay);
      await click(button("Edit"));
      expect(edits).toEqual([relay]);
      expect(sheet()).toBeNull();
    });

    it("Open bot settings opens the Studio on that bot, and closes the profile", async () => {
      const { c, relay } = await setup();
      await openProfile(c, relay);
      await click(button("Open bot settings"));
      expect(c.state.studioOpen).toBe(true);
      expect(c.state.studioBotId).toBe(relay);
      expect(c.state.profileBotId).toBeUndefined();
    });

    it.each([
      ["profile", "recovered"], ["studio", "recovered"],
      ["profile", "late recovery"], ["studio", "late failure"],
    ] as const)("retries an unreadable bot only in its selected %s (%s)", async (surface, outcome) => {
      const { c, relay, scout } = await setup(surface);
      const record = await c.store.getConversation(relay);
      const read = vi.spyOn(c.store, "getConversation").mockRejectedValueOnce(new Error("Synthetic read failed"));
      const save = vi.spyOn(c.store, "saveConversation");
      const model = vi.spyOn(c.mini, "capStream");
      const launch = (id: string) => surface === "profile" ? c.openBotProfile(id) : c.openBotStudio(id);
      const visible = () => surface === "profile" ? sheet()?.querySelector(".bot-profile-name")?.textContent
        : sheet()?.querySelector('.bs-tabs [role="tablist"]')?.getAttribute("aria-label")?.split(":")[0];
      await act(() => launch(relay));
      await settle();
      expect(sheet()?.textContent).not.toContain("This bot no longer exists.");
      expect(sheet()?.querySelector('[role="alert"]')?.textContent ?? "").toContain("Could not load this bot.");
      expect(visible()).toBeUndefined();

      let finish!: (value: typeof record) => void;
      let fail!: (error: Error) => void;
      const held = new Promise<typeof record>((resolve, reject) => { finish = resolve; fail = reject; });
      read.mockReturnValueOnce(held);
      const count = read.mock.calls.length;
      const retry = button("Retry");
      if (!retry) throw new Error("Missing retry");
      await act(() => { retry.click(); retry.click(); });
      await vi.waitFor(() => expect(read.mock.calls.slice(count)).toEqual([[relay]]));
      expect(sheet()?.textContent).toContain("Loading…");
      expect(sheet()?.textContent).not.toContain("This bot no longer exists.");
      if (outcome !== "recovered") {
        await act(() => launch(scout));
        await vi.waitFor(() => expect(visible()).toBe("Scout"));
        await act(() => retry.click());
      }
      await act(async () => {
        if (outcome === "late failure") fail(new Error("Late old failure"));
        else finish(record);
        await held.catch(() => undefined);
      });
      await vi.waitFor(() => expect(visible()).toBe(outcome === "recovered" ? "Relay" : "Scout"));
      expect(sheet()?.textContent).not.toContain("Could not load this bot.");
      expect(read.mock.calls.slice(count)).toEqual([[relay]]);
      expect(c.state.conv?.id).toBe(scout);
      expect(save).not.toHaveBeenCalled();
      expect(model).not.toHaveBeenCalled();
    });

    it("says so when the bot is gone, and offers nothing to do with it", async () => {
      const { c } = await setup();
      await openProfile(c, "conv_missing");
      expect(sheet()?.querySelector('[role="status"]')?.textContent).toBe("This bot no longer exists.");
      expect(button("Chat")).toBeUndefined();
      expect(button("Edit")).toBeUndefined();
      expect(button("Open bot settings")).toBeUndefined();
    });
  });
});

describe("Bot · run-header", () => {
  function stub() {
    const data = new Map<string, unknown>();
    const toasts: string[] = [];
    const contextListeners = new Set<() => void>();
    const mini = {
      context: { workspace: "test" }, settings: {},
      on: (event: string, listener: () => void) => {
        if (event === "context") contextListeners.add(listener);
        return () => { contextListeners.delete(listener); };
      },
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
      activity: { list: async (_q: { actor?: string }): Promise<unknown[]> => [] },
      ui: { setTitle() {}, island() {}, toast(t: string) { toasts.push(t); }, openView() {} },
      invoke: async () => ({ status: "ok", output: {} }),
    };
    return { mini, data, toasts, announceContext: () => contextListeners.forEach((listener) => { listener(); }) };
  }

  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };

  const TRIGGER: BotTrigger = { id: "trg_1", kind: "schedule", label: "Daily digest", enabled: true, scheduleHint: "every day at 9" };

  /** A controller with two bots: Relay, then Scout (the open chat, with one schedule). */
  async function setup() {
    const s = stub();
    const c = new Controller(s.mini as never, init);
    env.controllers.push(c);
    await c.load();
    await act(async () => { await c.createBot("Relay", "Escalations"); });
    const relay = c.state.conv?.id ?? "";
    await act(async () => { await c.createBot("Scout", "Researcher", "Be brief", { mode: "ask" }); });
    const id = c.state.conv?.id ?? "";
    await c.store.updateConversation(id, { botTriggers: [TRIGGER] });
    return { c, ...s, id, relay };
  }

  const run = (id: string, conversationId: string, o: Partial<Run> = {}): Run => ({
    id, conversationId, title: "Tidy my notes", prompt: "Tidy my notes", status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
    steps: [], segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
  });

  /** Save a run and open its page; the line under its title that says who started it. */
  async function started(c: Controller, r: Run): Promise<string> {
    await c.store.saveRun(r);
    await act(() => render(<RunView c={c} runId={r.id} />, env.root));
    await settle(); // the run is read
    await settle(); // then what it names (its bot's triggers)
    return env.root.querySelector(".run-started")?.textContent ?? "";
  }

  describe("Run Details run-level timing", () => {
    const at = 1_700_000_000_000;
    const traceHeader = () => [...env.root.querySelectorAll(".run-main .cap")]
      .find((node) => node.textContent === "Trace")?.parentElement?.textContent;
    const receipt = () => Object.fromEntries([...env.root.querySelectorAll(".run-receipt dt")]
      .map((node) => [node.textContent, node.nextElementSibling?.textContent]));
    const receiptSummary = () => env.root.querySelector(".run-receipt")?.previousElementSibling?.textContent;
    const readStep = { id: "read", kind: "tool", title: "Read the brief", action: "notes.get.v1", risk: "read",
      status: "ok", startedAt: at + 1_000, endedAt: at + 2_000 } as const;

    it.each(["done", "interrupted"] as const)("does not make the saved %s run's duration grow after reopening", async (status) => {
      const { c, id } = await setup();
      const now = vi.spyOn(Date, "now").mockReturnValue(at + 30 * 60_000);
      const stored = run("old-run", id, { status, startedAt: at, endedAt: undefined, steps: [readStep] });
      const reads = vi.spyOn(c.store, "getRun");
      await started(c, stored);

      expect(traceHeader()).toContain("Duration unavailable · 1 tokens in · 1 out");
      expect(receiptSummary()).toContain("1 action. Duration unavailable.");
      expect(receipt().Started).not.toContain("finished");
      expect(receipt().Steps).toBe("1");
      const before = { trace: traceHeader(), summary: receiptSummary(), reads: reads.mock.calls.length };
      now.mockReturnValue(at + 60 * 60_000);
      await act(() => render(<RunView c={c} runId={stored.id} />, env.root));
      expect({ trace: traceHeader(), summary: receiptSummary(), reads: reads.mock.calls.length }).toEqual(before);
    });

    it("labels an interrupted run's supported observation as last recorded, not finished", async () => {
      const { c, id } = await setup();
      const end = at + 12_000;
      await started(c, run("interrupted-timing", id, {
        status: "interrupted", startedAt: at, endedAt: end, steps: [readStep],
      }));

      expect(receipt()["Last recorded"]).toBe(new Date(end).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }));
      expect(receipt().Started).not.toContain("finished");
      expect(traceHeader()).toContain("Duration unavailable");
      expect(receiptSummary()).toContain("1 action. Duration unavailable.");
    });

    it.each(["running", "done"] as const)("keeps the %s timing when current or completed elapsed time is supported", async (status) => {
      const { c, id } = await setup();
      vi.spyOn(Date, "now").mockReturnValue(at + 4_000);
      await started(c, run("timed-run", id, {
        status, startedAt: at, endedAt: status === "done" ? at + 4_000 : undefined, steps: [readStep],
      }));
      expect(traceHeader()).toContain("4s · 1 tokens in · 1 out");
      if (status === "done") {
        expect(receipt().Started).toContain("finished");
        // Tokens are counted once on the page, beside the Trace.
        expect(receipt().Cost).toBe("$0.00");
        expect(receipt()["Last recorded"]).toBeUndefined();
        expect(receiptSummary()).toContain("1 action in 4s.");
      } else expect(env.root.querySelector(".run-receipt")).toBeNull();
    });
  });

  describe("Run Details individual Trace timing", () => {
    const at = 1_700_000_000_000;
    const recorded = { id: "recorded", kind: "tool", title: "Read the brief", action: "notes.get.v1", risk: "read",
      status: "ok", startedAt: at + 1_000, endedAt: at + 2_000 } as const;
    const noEnd = { id: "unrecorded-end", kind: "tool", title: "List the briefs", action: "notes.list.v1", risk: "read",
      status: "ok", startedAt: at + 4_000, tokens: { inputTokens: 3, outputTokens: 2 } } as const;
    const row = (label: string) => {
      const found = [...env.root.querySelectorAll<HTMLElement>('.trace [role="row"]')].find((item) => item.querySelector(".lab")?.textContent?.includes(label));
      if (!found) throw new Error(`Missing Trace row: ${label}`);
      return found;
    };
    const timeCell = (label: string) => row(label).querySelector(".num")?.textContent;
    const geometry = (label: string) => {
      const bar = row(label).querySelector<HTMLElement>(".bar");
      return bar ? { left: bar.style.left, width: bar.style.width } : undefined;
    };

    it.each([
      ["done", undefined],
      ["interrupted", at + 12_000],
    ] as const)("does not invent the step duration in a saved %s run", async (status, endedAt) => {
      const { c, id, mini } = await setup();
      const calledTool = vi.spyOn(mini, "invoke"), calledModel = vi.spyOn(mini, "capStream");
      vi.spyOn(Date, "now").mockReturnValue(at + 30 * 60_000);
      await started(c, run("trace-without-end", id, { status, startedAt: at, endedAt, steps: [recorded, noEnd] }));
      expect(timeCell("List the briefs")).toBe("Duration unavailable · 3 in / 2 out");
      expect(geometry("List the briefs")).toBeUndefined();
      expect(row("List the briefs").querySelector(".lane")?.textContent).toContain("starts 4.0 s in");
      expect(timeCell("Read the brief")).toBe("1.0 s");
      expect(geometry("Read the brief")).toBeDefined();
      expect(calledTool).not.toHaveBeenCalled();
      expect(calledModel).not.toHaveBeenCalled();
    });

    it("names every row in words: the action's name, else the step's own title, never an id or a tool's name", async () => {
      const { c, id } = await setup();
      c.set({ actions: [{ id: "notes.get.v1", title: "Open a note" }] } as never);
      const own = { kind: "tool", status: "ok", startedAt: at, endedAt: at + 10 } as const;
      await started(c, run("trace-names", id, { startedAt: at, steps: [recorded, noEnd,
        // An older run's record of the loop's own tool, and today's.
        { ...own, id: "old", title: "todo" }, { ...own, id: "new", title: "Update the checklist" },
        { ...own, id: "ask", action: "agent.ask_user.v1", virtual: "ask", title: "Which box?" }] }));
      const names = [...env.root.querySelectorAll<HTMLElement>(".trace .lab")].map((x) => x.firstChild?.textContent);
      expect(names).toEqual([expect.stringMatching(/^Open a note/i), "List the briefs", "Update the checklist", "Update the checklist", "Which box?"]);
    });

    it("keeps the measured archive bar stable as the wall clock advances", async () => {
      const { c, id, mini } = await setup();
      const calledTool = vi.spyOn(mini, "invoke"), calledModel = vi.spyOn(mini, "capStream");
      const now = vi.spyOn(Date, "now").mockReturnValue(at + 30 * 60_000);
      const stored = run("trace-archive-bar", id, { startedAt: at, endedAt: undefined, steps: [recorded, noEnd] });
      const reads = vi.spyOn(c.store, "getRun");
      await started(c, stored);
      const before = { geometry: geometry("Read the brief"), time: timeCell("Read the brief"), reads: reads.mock.calls.length };
      now.mockReturnValue(at + 60 * 60_000);
      await act(() => render(<RunView c={c} runId={stored.id} />, env.root));
      expect({ geometry: geometry("Read the brief"), time: timeCell("Read the brief"), reads: reads.mock.calls.length }).toEqual(before);
      expect(before.geometry).toEqual({ left: "25%", width: "25%" });
      expect(calledTool).not.toHaveBeenCalled();
      expect(calledModel).not.toHaveBeenCalled();
    });

    it("keeps live elapsed and recorded step durations in the live Trace", async () => {
      const { c, id, mini } = await setup();
      const calledTool = vi.spyOn(mini, "invoke"), calledModel = vi.spyOn(mini, "capStream");
      vi.spyOn(Date, "now").mockReturnValue(at + 6_000);
      await started(c, run("trace-current", id, {
        status: "running", startedAt: at, endedAt: undefined,
        steps: [recorded, { ...noEnd, status: "running" }],
      }));
      expect(timeCell("List the briefs")).toBe("2.0 s · 3 in / 2 out");
      expect(geometry("List the briefs")).toBeDefined();
      expect(timeCell("Read the brief")).toBe("1.0 s");
      expect(geometry("Read the brief")).toBeDefined();
      expect(calledTool).not.toHaveBeenCalled();
      expect(calledModel).not.toHaveBeenCalled();
    });
  });

  describe("Run Details Attempts", () => {
    const at = 1_700_000_000_000;
    const previous = { attempt: 1, model: "fixture-primary", startedAt: at, endedAt: at + 2_000,
      errorClass: "transient", error: "Temporary fixture failure." } as const;
    const next = { attempt: 2, model: "fixture-backup", startedAt: at + 2_000, fallback: true } as const;
    const attempts = () => [...env.root.querySelectorAll('[aria-label="Attempts"] li')];
    const timing = (row: Element) => row.querySelector(".muted.num")?.textContent;

    it.each(["interrupted", "stopped"] as const)("does not call an unrecorded attempt ongoing in a saved %s run", async (status) => {
      const { c, id, mini } = await setup();
      const tool = vi.spyOn(mini, "invoke"), model = vi.spyOn(mini, "capStream");
      // The run's last observed time is not evidence of when this attempt ended.
      await started(c, run("unrecorded-attempt", id, {
        status, startedAt: at, endedAt: at + 6_000, attempts: [previous, next],
      }));
      const rows = attempts();
      expect(rows).toHaveLength(2);
      expect(timing(must(rows[0]))).toBe("fixture-primary · 2s");
      expect(must(rows[0]).textContent).toContain("Temporary error");
      expect(must(rows[1]).textContent).toContain("Backup model");
      expect(must(rows[1]).textContent).not.toMatch(/\b(?:OK|Error|failed)\b/i);
      expect(tool).not.toHaveBeenCalled();
      expect(model).not.toHaveBeenCalled();
      expect(timing(must(rows[1]))).toBe("fixture-backup · No end recorded");
    });

    it.each(["running", "done"] as const)("keeps the recorded or ongoing attempt's existing display in a %s run", async (status) => {
      const { c, id, mini } = await setup();
      const tool = vi.spyOn(mini, "invoke"), model = vi.spyOn(mini, "capStream");
      const end = status === "done" ? at + 7_000 : undefined;
      await started(c, run("known-attempt", id, {
        status, startedAt: at, endedAt: end, attempts: [previous, { ...next, endedAt: end }],
      }));
      const rows = attempts();
      expect(rows).toHaveLength(2);
      expect(timing(must(rows[1]))).toBe(status === "done" ? "fixture-backup · 5s" : "fixture-backup · going");
      expect(must(rows[1]).textContent).toContain("Backup model");
      expect(must(rows[1]).textContent?.includes("OK")).toBe(status === "done");
      expect(tool).not.toHaveBeenCalled();
      expect(model).not.toHaveBeenCalled();
    });
  });

  it("keeps the Run Details outside-effect receipt consistent with the verdict after a failed share", async () => {
    const { c, id, mini } = await setup();
    const tool = vi.spyOn(mini, "invoke");
    const model = vi.spyOn(mini, "capStream");
    await started(c, run("failed-share-receipt", id, {
      status: "error", startedAt: 1000, endedAt: 3000,
      steps: [{ id: "step", kind: "tool", title: "Share the brief", action: "fixture.share.v1", risk: "send_publish",
        status: "error", startedAt: 1500, endedAt: 2500 }],
    }));
    const receipt = env.root.querySelector(".run-receipt");
    const leftMini = [...(receipt?.querySelectorAll("dt") ?? [])].find(label => label.textContent === "Left Mini");
    expect(receipt?.previousElementSibling?.textContent).toContain("whether it took effect is not known");
    expect(leftMini?.nextElementSibling?.textContent).toBe("Not confirmed");
    expect(tool).not.toHaveBeenCalled();
    expect(model).not.toHaveBeenCalled();
  });

  describe("the run page says who started the run", () => {
    it("is the person for a run they asked for in this app", async () => {
      const { c, id } = await setup();
      expect(await started(c, run("run_1", id))).toBe("Asked by you");
    });

    it("is another app for a run that came through agent.ask", async () => {
      const { c, id } = await setup();
      expect(await started(c, run("run_1", id, { origin: "worker" }))).toBe("Asked by another app");
    });

    it("names the bot's trigger, read from the bot the run belongs to", async () => {
      const { c, id } = await setup();
      expect(await started(c, run("run_1", id, { origin: "worker", triggerSource: "trigger:trg_1" }))).toBe("Started by its schedule “Daily digest”");
      expect(env.root.textContent).not.toContain("trigger:trg_1");
      expect(env.root.textContent).not.toContain("Asked by you");
    });

    const retryTrigger = () => [...env.root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry trigger details");
    const namedTrigger = () => env.root.querySelector(".run-started")?.textContent;

    it.each(["retry", "outside"] as const)("retries only the original trigger lookup and respects %s focus", async focus => {
      const { c, id, mini } = await setup();
      const conv = await c.store.getConversation(id);
      await c.store.saveRun(run("run_1", id, { origin: "worker", triggerSource: "trigger:trg_1" }));
      let release = () => {};
      const pending = new Promise<typeof conv>(resolve => { release = () => resolve(conv); });
      const lookup = vi.spyOn(c.store, "getConversation").mockRejectedValueOnce(new MiniApiError("network_error", "Fixture read failed")).mockReturnValueOnce(pending);
      const stop = vi.spyOn(c, "requestStop");
      const writes = vi.spyOn(mini.kv, "set");
      const provider = vi.spyOn(mini, "capStream");
      await act(() => render(<RunView c={c} runId="run_1" />, env.root));
      await vi.waitFor(() => expect(namedTrigger()).toBe("Started by a trigger"));
      await settle();
      expect(retryTrigger(), "a failed lookup must be distinct from a removed trigger").toBeDefined();
      expect(env.root.textContent).toContain("Could not read trigger details.");
      const retry = must(retryTrigger());
      const outside = document.body.appendChild(document.createElement("button"));
      try {
        retry.focus();
        await act(() => { retry.click(); retry.click(); });
        expect(lookup.mock.calls).toEqual([[id], [id]]);
        if (focus === "outside") outside.focus();
        else {
          expect(retry.isConnected).toBe(true);
          expect(retry.getAttribute("aria-busy")).toBe("true");
          expect(env.root.textContent).toContain("Checking trigger details…");
          expect(document.activeElement).toBe(retry);
        }
        await act(async () => { release(); await pending; });
        await vi.waitFor(() => expect(namedTrigger()).toBe("Started by its schedule “Daily digest”"));
        expect(document.activeElement).toBe(focus === "retry" ? env.root.querySelector(".run-started") : outside);
      } finally { release(); outside.remove(); }
      expect(lookup.mock.calls).toEqual([[id], [id]]);
      expect(env.root.textContent).not.toContain("Could not read trigger details");
      expect(retryTrigger()).toBeUndefined();
      expect(stop).not.toHaveBeenCalled();
      expect(writes).not.toHaveBeenCalled();
      expect(provider).not.toHaveBeenCalled();
    });

    it.each(["unavailable bot", "wrong bot"] as const)(
      "keeps the exact run trigger retry available after an %s lookup",
      async kind => {
        const { c, id, mini } = await setup();
        const expected = await c.store.getConversation(id);
        if (!expected) throw new Error("Missing exact test bot");
        const other = {
          ...expected, id: "other-bot",
          botTriggers: expected.botTriggers?.map(trigger => ({ ...trigger, label: "Decoy trigger" })),
        };
        await c.store.saveRun(run("run_1", id, { origin: "worker", triggerSource: "trigger:trg_1" }));
        const lookup = vi.spyOn(c.store, "getConversation")
          .mockResolvedValueOnce(kind === "wrong bot" ? other : undefined)
          .mockResolvedValueOnce(expected);
        const stop = vi.spyOn(c, "requestStop");
        const writes = vi.spyOn(mini.kv, "set");
        const provider = vi.spyOn(mini, "capStream");
        await act(() => render(<RunView c={c} runId="run_1" />, env.root));
        await vi.waitFor(() => expect(lookup.mock.calls).toEqual([[id]]));
        await settle();
        expect(namedTrigger()).toBe("Started by a trigger");
        expect(env.root.textContent).not.toContain("Decoy trigger");
        expect(retryTrigger()).toBeDefined();
        const retry = retryTrigger()!;
        await act(async () => { retry.click(); retry.click(); });
        await vi.waitFor(() => expect(namedTrigger()).toBe("Started by its schedule “Daily digest”"));
        expect(retryTrigger()).toBeUndefined();
        expect(lookup.mock.calls).toEqual([[id], [id]]);
        expect(stop).not.toHaveBeenCalled();
        expect(writes).not.toHaveBeenCalled();
        expect(provider).not.toHaveBeenCalled();
      },
    );

    it("keeps a run's known trigger origin when the named trigger is truly missing", async () => {
      const { c, id } = await setup();
      expect(await started(c, run("run_1", id, { origin: "worker", triggerSource: "trigger:removed" }))).toBe("Started by a trigger");
      expect(retryTrigger()).toBeUndefined();
      expect(env.root.textContent).not.toContain("Could not read trigger details");
    });

    it("does not show a run trigger read that was still pending when the workspace changed", async () => {
      const { c, id, mini } = await setup();
      const original = await c.store.getConversation(id);
      if (!original) throw new Error("Missing bot fixture");
      let finish!: (value: NonNullable<typeof original>) => void;
      const pending = new Promise<NonNullable<typeof original>>((resolve) => { finish = resolve; });
      const lookup = vi.spyOn(c.store, "getConversation").mockReturnValueOnce(pending).mockResolvedValue(original);
      try {
        expect(await started(c, run("run_1", id, { origin: "worker", triggerSource: "trigger:trg_1" }))).toBe("Started by a trigger");
        expect(lookup.mock.calls).toEqual([[id]]);
        await act(() => { mini.context.workspace = "other"; render(<RunView c={c} runId="run_1" />, env.root); });
        await act(async () => { finish(original); await pending; });
        await settle();
        expect(env.root.textContent).not.toContain(TRIGGER.label);
        expect(namedTrigger()).toBe("Started by a trigger");
        expect(lookup.mock.calls).toEqual([[id]]);
      } finally { finish(original); }
    });

    it("names the bot that handed the work over", async () => {
      const { c, id, relay } = await setup();
      expect(await started(c, run("run_1", id, { origin: "worker", triggerSource: `handoff:${relay}` }))).toBe("Handed over by Relay");
    });

    it("shows a source it does not know as it is, never as the person's", async () => {
      const { c, id } = await setup();
      expect(await started(c, run("run_1", id, { origin: "worker", triggerSource: "something-new:1" }))).toBe("Started by something-new:1");
    });

    it("shows whose run it is: the bot's avatar and name, and nothing for a plain chat's run", async () => {
      const { c, id } = await setup();
      await started(c, run("run_1", id));
      expect(env.root.querySelector(".run-main .mini-bot")).not.toBeNull();
      expect(env.root.querySelector(".run-bot")?.textContent).toBe("Scout");
      await started(c, run("run_2", "conv_plain"));
      expect(env.root.querySelector(".run-main .mini-bot")).toBeNull();
      expect(env.root.querySelector(".run-bot")).toBeNull();
    });
  });

  describe("the run page's activity (audit P10)", () => {
    const event = (summary: string) => ({ id: summary, at: 5, summary, result: "ok" });

    it("never shows an earlier run's events when their answer arrives after the page moved on", async () => {
      const { c, id } = await setup();
      let late: (evs: unknown[]) => void = () => {};
      const slow = new Promise<unknown[]>((r) => { late = r; });
      vi.spyOn(c.mini.activity, "list").mockImplementation(((q: { actor?: string }) => (q.actor === "agent:run_1" ? slow : Promise.resolve([event("New event")]))) as never);
      await c.store.saveRun(run("run_1", id));
      await c.store.saveRun(run("run_2", id));
      await act(() => render(<RunView c={c} runId="run_1" />, env.root));
      await settle();
      await act(() => render(<RunView c={c} runId="run_2" />, env.root));
      await settle();
      expect(env.root.textContent).toContain("New event");
      await act(async () => { late([event("Old event")]); });
      await settle();
      expect(env.root.textContent).not.toContain("Old event");
      expect(env.root.textContent).toContain("New event");
    });

    it("does not leave one run's events under the next run while that run's are still on their way", async () => {
      const { c, id } = await setup();
      const never = new Promise<unknown[]>(() => {});
      vi.spyOn(c.mini.activity, "list").mockImplementation(((q: { actor?: string }) => (q.actor === "agent:run_1" ? Promise.resolve([event("First run's event")]) : never)) as never);
      await c.store.saveRun(run("run_1", id));
      await c.store.saveRun(run("run_2", id));
      await act(() => render(<RunView c={c} runId="run_1" />, env.root));
      await settle();
      expect(env.root.textContent).toContain("First run's event");
      await act(() => render(<RunView c={c} runId="run_2" />, env.root));
      await settle();
      expect(env.root.textContent).not.toContain("First run's event");
    });
  });

  describe("Run Details Copy reply", () => {
    const clipboardBefore = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const commandBefore = Object.getOwnPropertyDescriptor(document, "execCommand");
    afterEach(() => {
      if (clipboardBefore) Object.defineProperty(navigator, "clipboard", clipboardBefore);
      else Reflect.deleteProperty(navigator, "clipboard");
      if (commandBefore) Object.defineProperty(document, "execCommand", commandBefore);
      else Reflect.deleteProperty(document, "execCommand");
      vi.unstubAllGlobals();
    });

    function clipboard() {
      const writeText = vi.fn(async (_text: string) => {});
      const write = vi.fn(async (_items: ClipboardItem[]) => {});
      const copiedByCommand: string[] = [];
      const fallback = vi.fn((_command: string) => {
        copiedByCommand.push(document.querySelector<HTMLTextAreaElement>("body > textarea[readonly]")?.value ?? "");
        return true;
      });
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText, write } });
      Object.defineProperty(document, "execCommand", { configurable: true, value: fallback });
      return { writeText, write, copiedByCommand, fallback };
    }
    const button = () => env.root.querySelector<HTMLButtonElement>('button[title="Copy reply"]');
    const deferredCopy = () => {
      let accept!: () => void, refuse!: () => void;
      const pending = new Promise<void>((resolve, reject) => {
        accept = resolve;
        refuse = () => reject(new Error("Fixture clipboard refused"));
      });
      return { pending, accept, refuse: async () => { refuse(); await pending.catch(() => {}); } };
    };

    it.each(["interrupted", "done"] as const)("identifies the exact saved reply before copying a %s run", async status => {
      const { c, id } = await setup();
      const { writeText } = clipboard();
      await started(c, run("received-reply", id, { status }));
      const warning = "This run was interrupted. The saved reply may be incomplete.";
      if (status === "interrupted") expect(env.root.textContent).toContain(warning);
      else expect(env.root.textContent).not.toContain(warning);
      const label = status === "interrupted" ? "Copy saved reply" : "Copy reply";
      const copy = env.root.querySelector<HTMLButtonElement>(`button[title="${label}"]`);
      expect(copy?.getAttribute("aria-label")).toBe(label);
      await act(() => must(copy).click());
      expect(writeText).toHaveBeenCalledExactlyOnceWith("Reply of received-reply.");
    });

    it("does not fall back for a closed run after a different reply was copied", async () => {
      const { c, id } = await setup();
      const { writeText, fallback } = clipboard();
      const old = deferredCopy();
      writeText.mockReturnValueOnce(old.pending);
      try {
        await started(c, run("old-note", id));
        await act(() => must(button()).click());
        expect(writeText).toHaveBeenCalledExactlyOnceWith("Reply of old-note.");
        await started(c, run("next-note", id));
        await act(() => must(button()).click());
        await vi.waitFor(() => expect(button()?.getAttribute("aria-label")).toBe("Copied"));
        await act(old.refuse);
        expect(fallback).not.toHaveBeenCalled();
        expect(writeText.mock.calls).toEqual([["Reply of old-note."], ["Reply of next-note."]]);
      } finally { old.accept(); }
    });

    it("retires a painted reply and its late success when the project leaves and returns before repaint", async () => {
      const { c, id, announceContext } = await setup();
      const { writeText, fallback } = clipboard();
      const old = deferredCopy();
      writeText.mockReturnValueOnce(old.pending);
      const original = run("return-note", id);
      try {
        Object.assign(c.mini.context, { project: "original-project" });
        await started(c, original);
        const previous = must(button());
        await act(() => previous.click());
        expect(writeText).toHaveBeenCalledExactlyOnceWith("Reply of return-note.");
        await act(async () => {
          Object.assign(c.mini.context, { project: "other-project" });
          announceContext();
          Object.assign(c.mini.context, { project: "original-project" });
          announceContext();
          previous.click();
          old.accept();
          await old.pending;
        });
        expect(fallback).not.toHaveBeenCalled();
        expect(writeText).toHaveBeenCalledTimes(1);
        expect(env.root.querySelector('button[aria-label="Copied"]')).toBeNull();
        expect(button()).toBeNull();
        await act(() => render(null, env.root));
        await started(c, original);
        await act(() => must(button()).click());
        expect(writeText).toHaveBeenCalledTimes(2);
        await vi.waitFor(() => expect(button()?.getAttribute("aria-label")).toBe("Copied"));
      } finally { old.accept(); }
    });

    it("checks the exact reply known by the controller before a retained control can copy", async () => {
      const { c, id } = await setup();
      const { writeText, fallback } = clipboard();
      const old = deferredCopy();
      writeText.mockReturnValueOnce(old.pending);
      const original = run("revised-note", id);
      try {
        await started(c, original);
        const previous = must(button());
        await act(() => previous.click());
        expect(writeText).toHaveBeenCalledExactlyOnceWith("Reply of revised-note.");
        await act(async () => {
          c.set({ runs: { ...c.state.runs, [original.id]: { ...original, segments: [{ type: "text", text: "Revised note text." }] } } });
          previous.click();
          await old.refuse();
        });
        expect(writeText).toHaveBeenCalledTimes(1);
        expect(fallback).not.toHaveBeenCalled();
        await vi.waitFor(() => {
          expect(button()).not.toBe(previous);
          expect(button()?.getAttribute("aria-label")).toBe("Copy reply");
        });
        await act(() => must(button()).click());
        expect(writeText.mock.calls).toEqual([["Reply of revised-note."], ["Revised note text."]]);
      } finally { old.accept(); }
    });

    it("uses the same fallback and feedback for a current reply", async () => {
      const { c, id } = await setup();
      const { writeText, copiedByCommand, fallback } = clipboard();
      writeText.mockRejectedValueOnce(new Error("Fixture clipboard refused"));
      await started(c, run("current-note", id));
      await act(() => must(button()).click());
      expect(fallback).toHaveBeenCalledExactlyOnceWith("copy");
      expect(copiedByCommand).toEqual(["Reply of current-note."]);
      await vi.waitFor(() => expect(button()?.getAttribute("aria-label")).toBe("Copied"));
    });

    it("does not start a plain copy after a custom clipboard write was refused in an old opening", async () => {
      const { c, id } = await setup();
      const { writeText, write, fallback } = clipboard();
      const old = deferredCopy();
      write.mockReturnValueOnce(old.pending);
      vi.stubGlobal("ClipboardItem", class {});
      const restore = setStainClipSource(async () => "fixture-format-marker");
      try {
        await started(c, run("custom-note", id));
        await act(() => must(button()).click());
        await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
        expect(fallback).toHaveBeenCalledTimes(1); // The pre-dispatch format attempt is still current.
        await act(() => render(null, env.root));
        await act(old.refuse);
        expect(writeText).not.toHaveBeenCalled();
        expect(fallback).toHaveBeenCalledTimes(1);
        expect(env.root.textContent).not.toContain("Copied");
      } finally { restore(); old.accept(); }
    });
  });

  describe("a bot's mail address: Copy (audit P9)", () => {
    const clipboard = (writeText: (t: string) => Promise<void>) => Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const button = () => env.root.querySelector<HTMLButtonElement>(".ag-mail-addr button");

    async function address() {
      const { c, id, toasts } = await setup();
      vi.spyOn(c, "mailStatus").mockReturnValue({ address: "scout@test.mini" } as never);
      await act(() => render(<BotMailAddress c={c} botId={id} title="Scout" />, env.root));
      return { c, toasts };
    }

    it("says Copied, then goes back to rest", async () => {
      const copied: string[] = [];
      clipboard(async (t) => void copied.push(t));
      await address();
      expect(button()?.getAttribute("aria-label")).toBe("Copy address");
      expect(button()?.textContent).toContain("Copy");
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      await act(async () => { button()?.click(); await Promise.resolve(); await Promise.resolve(); });
      expect(copied).toEqual(["scout@test.mini"]);
      expect(button()?.getAttribute("aria-label")).toBe("Copied");
      expect(button()?.getAttribute("data-state")).toBe("active");
      await act(async () => { vi.advanceTimersByTime(2000); });
      expect(button()?.getAttribute("aria-label")).toBe("Copy address");
      expect(button()?.getAttribute("data-state")).toBe("idle");
    });

    it("says so when the address could not be copied, and does not claim it was", async () => {
      clipboard(async () => { throw new Error("blocked"); });
      const { toasts } = await address();
      await act(async () => { button()?.click(); });
      await settle();
      expect(button()?.getAttribute("data-state")).toBe("idle");
      expect(toasts.at(-1)).toBe("Could not copy the address. Select it and copy it yourself.");
    });
  });
  it("keeps one Agent recipe save with the run that started it", async () => {
    const { c, id, toasts } = await setup();
    const first = run("run_first", id, { title: "Original fixture run" });
    const second = run("run_second", id, { title: "Next fixture run" });
    await c.store.saveRun(first);
    await c.store.saveRun(second);
    type Saved = Awaited<ReturnType<typeof c.saveRecipe>>;
    let finish!: (value: Saved) => void;
    const pending = new Promise<Saved>(resolve => { finish = resolve; });
    const save = vi.spyOn(c, "saveRecipe").mockReturnValueOnce(pending).mockResolvedValue({ where: "recipes", title: "Next fixture recipe", recipeId: "new" });
    const button = () => [...env.root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Save as recipe") as HTMLButtonElement;
    try {
      await act(() => render(<RunView c={c} runId={first.id} />, env.root));
      await vi.waitFor(() => expect(button()).toBeTruthy());
      const action = button();
      await act(() => { action.click(); action.click(); });
      expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: first.id }));
      await act(() => render(<RunView c={c} runId={second.id} />, env.root));
      await vi.waitFor(() => expect(env.root.querySelector("h1")?.textContent).toBe(second.title));
      await act(async () => { finish({ where: "recipes", title: "Original fixture recipe", recipeId: "old" }); await pending; });
      expect(toasts).not.toContain("Saved “Original fixture recipe” to Recipes");
      expect(env.root.textContent).not.toContain("Saved to Recipes");
      await act(() => { button().click(); });
      await vi.waitFor(() => expect(toasts).toContain("Saved “Next fixture recipe” to Recipes"));
      expect(save.mock.calls.map(([entry]) => entry.id)).toEqual([first.id, second.id]);
    } finally {
      finish({ where: "recipes", title: "Original fixture recipe", recipeId: "old" });
      await pending;
    }
  });

  it.each([{ recovered: true, move: false }, { recovered: true, move: true }, { recovered: false, move: true }])(
    "announces a pending Run Details retry without saying the run is deleted ($recovered, focus moves: $move)", async ({ recovered, move }) => {
    const { c, id, mini } = await setup();
    const fixture = run("run_retry", id, { title: "Recovered Agent run" });
    let finish!: () => void;
    const held = new Promise<void>(resolve => { finish = resolve; });
    const get = vi.spyOn(c.store, "getRun").mockRejectedValueOnce(new Error("Synthetic run read unavailable"))
      .mockImplementationOnce(async () => {
        await held;
        if (!recovered) throw new Error("Synthetic retry unavailable");
        return fixture;
      }).mockResolvedValue(undefined);
    const resume = vi.spyOn(c, "resumeInterrupted");
    const stop = vi.spyOn(c, "requestStop");
    const tool = vi.spyOn(mini, "invoke"), model = vi.spyOn(mini, "capStream");
    const outside = document.body.appendChild(document.createElement("button"));
    try {
      await act(() => render(<RunView c={c} runId={fixture.id} />, env.root));
      await vi.waitFor(() => expect(env.root.textContent).toContain("Could not read this run"));
      expect(env.root.textContent).not.toContain("This run is gone");
      const retry = [...env.root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry run details");
      if (!retry) throw new Error("Missing read-only Retry");
      const region = retry.parentElement;
      await act(() => { retry.focus(); retry.click(); retry.click(); });
      expect(document.activeElement).toBe(region);
      expect(get.mock.calls).toEqual([[fixture.id], [fixture.id]]);
      expect(env.root.querySelector('[role="status"]')?.textContent ?? "").toBe("Checking saved run details…");
      expect(env.root.textContent).not.toContain("Could not read this run");
      expect(retry.disabled).toBe(true);
      expect(retry.getAttribute("aria-busy")).toBe("true");
      if (move) outside.focus();
      await act(async () => { finish(); await held; });

      if (recovered) {
        await vi.waitFor(() => expect(env.root.textContent).toContain(fixture.title));
        expect(retry.isConnected).toBe(false);
        expect(document.activeElement).toBe(move ? outside : env.root.querySelector("h1"));
      } else {
        await vi.waitFor(() => expect(env.root.textContent).toContain("Could not read this run"));
        expect(retry.disabled).toBe(false);
        expect(document.activeElement).toBe(outside);
      }
      expect(get.mock.calls).toEqual([[fixture.id], [fixture.id]]);
      expect(resume).not.toHaveBeenCalled();
      expect(stop).not.toHaveBeenCalled();
      expect(tool).not.toHaveBeenCalled();
      expect(model).not.toHaveBeenCalled();
      await act(() => render(<RunView c={c} runId="really-missing" />, env.root));
      await vi.waitFor(() => expect(env.root.textContent).toContain("This run is gone"));
      expect(env.root.textContent).not.toContain("Could not read this run");
    } finally { outside.remove();
      if (move) outside.focus();
      await act(async () => { finish(); await held; });
    }
  });

  it.each(["rows", "empty", "moved", "background"] as const)("keeps keyboard context after recovering the exact Agent run Activity (%s)", async mode => {
    const { c, id } = await setup();
    const activity = vi.spyOn(c.mini.activity, "list");
    activity.mockRejectedValueOnce(new Error("Synthetic Activity read unavailable"));
    let release = () => {};
    const pending = new Promise<void>(resolve => { release = resolve; });
    activity.mockImplementation(async () => {
      await pending;
      return [
        ...(mode === "empty" ? [] : [{ id: "this-event", task: "activity-retry", at: 5, summary: "Recovered fixture event", result: "ok" }]),
        { id: "other-event", task: "other-run", at: 6, summary: "Other run must stay hidden", result: "ok" },
      ] as never;
    });
    await started(c, run("activity-retry", id));
    await vi.waitFor(() => expect(env.root.textContent).toContain("Could not load this run’s activity"));
    expect(env.root.textContent).toContain("Tidy my notes");
    const retry = [...env.root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry run activity");
    if (!retry) throw new Error("Missing Activity Retry");
    const outside = document.body.appendChild(document.createElement("button"));
    const documentFocus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    retry.focus();
    try {
      await act(() => { retry.click(); retry.click(); });
      expect(activity).toHaveBeenCalledTimes(2);
      expect([...env.root.querySelectorAll('[role="status"]')].map(el => el.textContent)).toContain("Checking this run’s activity…");
      expect(env.root.textContent).not.toContain("Could not load this run’s activity");
      expect(retry.getAttribute("aria-busy")).toBe("true");
      expect(document.activeElement).toBe(retry);
      if (mode === "moved") outside.focus();
      if (mode === "background") documentFocus.mockReturnValue(false);
      await act(async () => { release(); await pending; });
      await vi.waitFor(() => expect(env.root.textContent).toContain(mode === "empty" ? "No activity was returned for this run." : "Recovered fixture event"));
      const results = env.root.querySelector('section[aria-label="Run activity"]');
      expect(retry.isConnected).toBe(false);
      if (mode === "moved") expect(document.activeElement).toBe(outside);
      else if (mode === "background") expect(document.activeElement).not.toBe(results);
      else expect(document.activeElement).toBe(must(results));
      expect(env.root.textContent).not.toContain("Other run must stay hidden");
      expect(env.root.textContent).not.toContain("Checking this run’s activity");
      expect(activity.mock.calls).toEqual([[{ actor: "agent:activity-retry", limit: 100 }], [{ actor: "agent:activity-retry", limit: 100 }]]);
    } finally {
      await act(async () => { release(); await pending; });
      outside.remove();
      documentFocus.mockRestore();
    }
  });

  it.each(["network_error", "forbidden"] as const)("qualifies earlier Activity evidence when a refresh returns %s", async (code) => {
    const { c, id } = await setup();
    const original = run("activity-retained", id);
    const event = (summary: string, task = original.id) => ({ id: summary, summary, task, at: 5, result: "ok" as const });
    const activity = vi.spyOn(c.mini.activity, "list")
      .mockResolvedValueOnce([event("Earlier confirmed activity")] as never)
      .mockRejectedValueOnce(new MiniApiError(code, "Fixture read failed", code === "forbidden" ? 403 : 0))
      .mockResolvedValue([event("Latest confirmed activity"), event("Unrelated activity", "another-run")] as never);
    await started(c, original);
    await vi.waitFor(() => expect(env.root.textContent).toContain("Earlier confirmed activity"));

    // The open run receives a new recorded step, so its existing activity reader refreshes.
    const later: Run = { ...original, steps: [{ kind: "model", id: "new-step", title: "Observed step", status: "ok", startedAt: 2 }] };
    await c.store.saveRun(later);
    await act(() => { c.set({ runs: { ...c.state.runs, [later.id]: later } }); });
    const retry = () => [...env.root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry run activity");
    await vi.waitFor(() => expect(retry()).toBeTruthy());
    if (code === "forbidden") {
      expect(env.root.textContent).not.toContain("Earlier confirmed activity");
      expect(env.root.textContent).toContain("Could not load this run’s activity");
      return;
    }
    expect(env.root.textContent).toContain("Earlier confirmed activity");
    expect(env.root.textContent).toContain("Showing the last confirmed activity.");
    await act(async () => { const retryButton = must(retry()); retryButton.click(); retryButton.click(); });
    await vi.waitFor(() => expect(env.root.textContent).toContain("Latest confirmed activity"));
    expect(env.root.textContent).not.toContain("Earlier confirmed activity");
    expect(env.root.textContent).not.toContain("Unrelated activity");
    expect(retry()).toBeUndefined();
    expect(activity.mock.calls).toEqual(Array.from({ length: 3 }, () => [{ actor: "agent:activity-retained", limit: 100 }]));
  });

  it("serializes competing recovery choices in the Agent Run details", async () => {
    const { c, id } = await setup();
    const original = run("interrupted-original", id, { title: "First interrupted run", status: "interrupted" });
    const next = run("interrupted-next", id, { title: "Next interrupted run", status: "interrupted" });
    await c.store.saveRun(next);
    let finish!: () => void;
    const held = new Promise<void>(resolve => { finish = resolve; });
    const resume = vi.spyOn(c, "resumeInterrupted").mockReturnValue(held);
    const discard = vi.spyOn(c, "discardInterrupted").mockResolvedValue();
    const button = (label: string) => {
      const el = [...env.root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
      if (!el) throw new Error(`Missing ${label}`);
      return el;
    };
    try {
      await started(c, original);
      const retry = button("Resume");
      const forget = button("Discard");
      await act(() => { retry.click(); forget.click(); retry.click(); });
      expect(resume).toHaveBeenCalledExactlyOnceWith(original.id);
      expect(discard).not.toHaveBeenCalled();
      expect(button("Resuming…").disabled).toBe(true);
      expect(button("Discard").disabled).toBe(true);
      await act(() => render(<RunView c={c} runId={next.id} />, env.root));
      await vi.waitFor(() => expect(env.root.querySelector("h1")?.textContent).toBe(next.title));
      await act(() => button("Discard").click());
      expect(discard).toHaveBeenCalledExactlyOnceWith(next.id);
      await act(async () => { finish(); await held; });
      expect(resume).toHaveBeenCalledTimes(1);
    } finally { finish(); }
  });

  const recoveryButton = (label: string) => [...env.root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);

  it.each([
    ["Resume", "Could not confirm that this run resumed."],
    ["Discard", "Could not confirm that this run was discarded."],
  ] as const)("reports unconfirmed interrupted recovery for %s in the current Run Details", async (choice, message) => {
    const { c, id } = await setup();
    const r = run("unconfirmed-recovery", id, { status: "interrupted" });
    await started(c, r);
    const read = vi.spyOn(c.store, "getRun").mockRejectedValueOnce(new Error("Synthetic recovery preflight read unavailable"));
    const resume = vi.spyOn(c, "resumeInterrupted");
    const discard = vi.spyOn(c, "discardInterrupted");
    const save = vi.spyOn(c.store, "saveRun");
    const model = vi.spyOn(c.mini, "capStream");
    const invoke = vi.spyOn(c.mini, "invoke");
    await act(async () => must(recoveryButton(choice)).click());
    await vi.waitFor(() => expect(c.state.error).toContain("Synthetic recovery preflight read unavailable"));
    await vi.waitFor(() => expect(recoveryButton(choice)?.disabled).toBe(false));
    expect(env.root.querySelector('[role="alert"]')?.textContent ?? "").toContain(message);
    expect(env.root.textContent).not.toContain("Synthetic recovery preflight read unavailable");
    expect(read.mock.calls[0]).toEqual([r.id]);
    expect(choice === "Resume" ? resume : discard).toHaveBeenCalledExactlyOnceWith(r.id);
    expect(choice === "Resume" ? discard : resume).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(model).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("does not show an unconfirmed interrupted recovery from a replaced run", async () => {
    const { c, id } = await setup();
    const old = run("old-unconfirmed", id, { title: "Original interrupted run", status: "interrupted" });
    const next = run("next-interrupted", id, { title: "Replacement interrupted run", status: "interrupted" });
    await c.store.saveRun(next);
    let finish!: (result: "unconfirmed") => void;
    const pending = new Promise<"unconfirmed">(resolve => { finish = resolve; });
    const resume = vi.spyOn(c, "resumeInterrupted").mockReturnValue(pending);
    await started(c, old);
    await act(() => must(recoveryButton("Resume")).click());
    await act(() => render(<RunView c={c} runId={next.id} />, env.root));
    await vi.waitFor(() => expect(env.root.querySelector("h1")?.textContent).toBe(next.title));
    await act(async () => { finish("unconfirmed"); await pending; });
    expect(env.root.textContent).not.toContain("Could not confirm that this run resumed.");
    expect(recoveryButton("Resume")?.disabled).toBe(false);
    expect(resume).toHaveBeenCalledExactlyOnceWith(old.id);
  });

  it("does not treat an unrelated chat error as an unconfirmed interrupted recovery", async () => {
    const { c, id } = await setup();
    const r = run("settled-recovery", id, { status: "interrupted" });
    const discard = vi.spyOn(c, "discardInterrupted").mockResolvedValue();
    await started(c, r);
    await act(() => c.set({ error: "Unrelated synthetic chat error" }));
    await act(async () => must(recoveryButton("Discard")).click());
    expect(env.root.textContent).not.toContain("Could not confirm that this run was discarded.");
    expect(env.root.textContent).not.toContain("Unrelated synthetic chat error");
    expect(discard).toHaveBeenCalledExactlyOnceWith(r.id);
  });

  it.each(["account", "project"] as const)("does not dispatch an old recovery control after %s changes before repaint", async (field) => {
    const { c, id, announceContext } = await setup();
    Object.assign(c.mini.context, { account: "fixture-account", org: "fixture-org", project: "fixture-project" });
    const r = run("scope-interrupted", id, { status: "interrupted" });
    const resume = vi.spyOn(c, "resumeInterrupted").mockResolvedValue();
    const discard = vi.spyOn(c, "discardInterrupted").mockResolvedValue();
    await started(c, r);
    const oldResume = must(recoveryButton("Resume"));
    const oldDiscard = must(recoveryButton("Discard"));
    expect(oldResume).toBeDefined();
    expect(oldDiscard).toBeDefined();
    await act(async () => {
      Object.assign(c.mini.context, { [field]: `other-${field}` });
      oldResume.click(); oldDiscard.click();
      announceContext();
    });
    expect(resume).not.toHaveBeenCalled();
    expect(discard).not.toHaveBeenCalled();
    expect(env.root.textContent).toContain("Reopen this run before resuming or discarding it.");
  });

  it("keeps an interrupted recovery view retired when the same project is restored without reopening", async () => {
    const { c, id, announceContext } = await setup();
    Object.assign(c.mini.context, { account: "fixture-account", org: "fixture-org", project: "fixture-project" });
    const r = run("returned-interrupted", id, { status: "interrupted" });
    const resume = vi.spyOn(c, "resumeInterrupted").mockResolvedValue();
    const discard = vi.spyOn(c, "discardInterrupted").mockResolvedValue();
    await started(c, r);
    const oldResume = must(recoveryButton("Resume"));
    const oldDiscard = must(recoveryButton("Discard"));
    await act(async () => {
      Object.assign(c.mini.context, { project: "other-project" });
      announceContext();
      Object.assign(c.mini.context, { project: "fixture-project" });
      announceContext();
      oldResume.click(); oldDiscard.click();
    });
    expect(resume).not.toHaveBeenCalled();
    expect(discard).not.toHaveBeenCalled();
    expect(recoveryButton("Resume")).toBeUndefined();
    expect(recoveryButton("Discard")).toBeUndefined();
    await act(() => render(null, env.root));
    await started(c, r);
    await act(async () => { must(recoveryButton("Discard")).click(); });
    expect(discard).toHaveBeenCalledExactlyOnceWith(r.id);
  });

  it("does not dispatch an old recovery control when the same run is no longer interrupted", async () => {
    const { c, id } = await setup();
    const r = run("observed-completed", id, { status: "interrupted" });
    const resume = vi.spyOn(c, "resumeInterrupted").mockResolvedValue();
    const discard = vi.spyOn(c, "discardInterrupted").mockResolvedValue();
    await started(c, r);
    const oldResume = must(recoveryButton("Resume"));
    const oldDiscard = must(recoveryButton("Discard"));
    await act(async () => {
      c.set({ runs: { ...c.state.runs, [r.id]: { ...r, status: "done" } } });
      oldResume.click(); oldDiscard.click();
    });
    expect(resume).not.toHaveBeenCalled();
    expect(discard).not.toHaveBeenCalled();
  });
});

describe("Bot · studio-profile", () => {
  const h = studioHarness();

  const profile = () => h.panel("overview");
  const preview = () => h.section("overview", "Preview");
  const named = <T extends HTMLElement = HTMLInputElement>(label: string) => h.field<T>(label, profile());
  const save = () => h.button("Save profile", profile());
  const discard = () => h.button("Discard changes", profile());
  /** The look a bot's stored record holds. */
  const lookOf = (bot: Record<string, unknown> | undefined) => (bot?.botIdentity as { look?: { hue?: number; seed?: string; icon?: string; drawn?: boolean } } | undefined)?.look;
  const said = (role: "status" | "alert") => [...profile().querySelectorAll(`[role="${role}"]`)].map((x) => x.textContent?.trim() ?? "");

  describe("Bot Studio's Profile tab", () => {
    it("shows who the bot is in fields, its first words, and its empty chat as a preview", async () => {
      const { c, data, scout } = await h.setup();
      await h.patchBot(c, data, scout, { botIdentity: { tagline: "Finds things out", about: "Reads the release notes.", greeting: "Hello.", starters: ["One", "Two"] } });
      await h.open(c, scout);
      expect(h.sections("overview")).toEqual(["Identity", "First words", "Preview", "History", "Export this bot"]);
      expect(named("Name").value).toBe("Scout");
      expect(named("Tagline").value).toBe("Finds things out");
      expect(named<HTMLTextAreaElement>("About").value).toBe("Reads the release notes.");
      expect(named<HTMLTextAreaElement>("Greeting").value).toBe("Hello.");
      expect(named("Starter 2").value).toBe("Two");
      expect(preview()?.querySelector(".bot-welcome-name")?.textContent).toBe("Scout");
      expect(preview()?.querySelector(".bot-welcome-tagline")?.textContent).toBe("Finds things out");
      expect([...(preview()?.querySelectorAll(".bot-starters button") ?? [])].map((b) => b.textContent)).toEqual(["One", "Two"]);
    });

    it("has nothing to save until something is changed", async () => {
      const { c, scout } = await h.setup();
      await h.open(c, scout);
      expect(save()?.disabled).toBe(true);
      expect(discard()).toBeUndefined();
      expect(said("status")).not.toContain("Unsaved changes");
    });

    it("the preview follows what is typed, and nothing is written until Save", async () => {
      const { c, data, scout } = await h.setup();
      await h.open(c, scout);
      await h.type(named("Tagline"), "Finds things out");
      await h.type(named<HTMLTextAreaElement>("Greeting"), "Hello. What should I look into?");
      expect(preview()?.querySelector(".bot-welcome-tagline")?.textContent).toBe("Finds things out");
      expect(preview()?.querySelector(".bot-greeting")?.textContent).toBe("Hello. What should I look into?");
      expect(said("status")).toContain("Unsaved changes");
      expect(save()?.disabled).toBe(false);
      expect((h.stored(data, scout)?.botIdentity as { tagline?: string } | undefined)?.tagline).toBeUndefined();
    });

    it("Save writes the name and the identity, and says so", async () => {
      const { c, data, scout } = await h.setup();
      await h.open(c, scout);
      await h.type(named("Name"), "Hawk");
      await h.type(named("Tagline"), "Watches the build");
      await h.type(named<HTMLTextAreaElement>("About"), "Reads every run and says what broke.");
      await h.type(named("Starter 1"), "What broke today?");
      await h.type(named("Avatar mark"), "H");
      await h.click(save());
      await h.settle(60);
      expect(h.stored(data, scout)).toMatchObject({
        title: "Hawk",
        botIdentity: { tagline: "Watches the build", about: "Reads every run and says what broke.", starters: ["What broke today?"], look: { glyph: "H" } },
      });
      expect(said("status")).toContain("Saved.");
      expect(said("status")).not.toContain("Unsaved changes");
      expect(save()?.disabled).toBe(true);
      expect(named("Name").value).toBe("Hawk");
    });

    it("changes the avatar's colour in the preview, and Shuffle gives it a new face and that face's colour", async () => {
      const { c, data, scout } = await h.setup();
      await h.open(c, scout);
      const face = () => preview()?.querySelector<HTMLElement>(".bot-welcome .mini-bot");
      await h.type(named("Avatar colour"), "200");
      expect(face()?.style.getPropertyValue("--bot-h")).toBe("200");
      await h.click(save());
      await h.settle(60);
      expect(lookOf(h.stored(data, scout))?.hue).toBe(200);
      await h.click(h.button("Shuffle", profile()));
      await h.click(save());
      await h.settle(60);
      const look = lookOf(h.stored(data, scout));
      expect(look?.hue).toBe(botLook(look?.seed ?? "").hue);
      expect(look?.seed).toBeTruthy();
      expect(look?.seed).not.toBe(scout);
    });

    it("Discard puts the fields and the preview back as the bot is", async () => {
      const { c, data, scout } = await h.setup();
      await h.open(c, scout);
      await h.type(named("Name"), "Hawk");
      expect(preview()?.querySelector(".bot-welcome-name")?.textContent).toBe("Hawk");
      await h.click(discard());
      expect(named("Name").value).toBe("Scout");
      expect(preview()?.querySelector(".bot-welcome-name")?.textContent).toBe("Scout");
      expect(save()?.disabled).toBe(true);
      expect(h.stored(data, scout)?.title).toBe("Scout");
    });

    it("says why it cannot be saved, in words, and writes nothing", async () => {
      const { c, data, scout } = await h.setup();
      await h.open(c, scout);
      await h.type(named("Name"), "  ");
      await h.type(named("Tagline"), "Finds things out");
      await h.click(save());
      await h.settle(40);
      expect(said("alert")).toContain("Give your bot a name.");
      expect(h.stored(data, scout)?.title).toBe("Scout");
      expect(h.stored(data, scout)?.botIdentity).toBeUndefined();
      expect(named("Tagline").value).toBe("Finds things out"); // what was typed is still there to fix
    });

    it("never writes an older copy of a field it did not change", async () => {
      const { c, data, scout } = await h.setup();
      await h.open(c, scout);
      await h.type(named<HTMLTextAreaElement>("About"), "Reads the release notes.");
      // Another pane gives the bot a tagline while this one is still being edited.
      await h.patchBot(c, data, scout, { botIdentity: { tagline: "From elsewhere" } });
      expect(named("Tagline").value).toBe("From elsewhere");
      await h.click(save());
      await h.settle(60);
      expect(h.stored(data, scout)?.botIdentity).toMatchObject({ tagline: "From elsewhere", about: "Reads the release notes." });
    });

    it("cannot be saved while the bot is working, and says so", async () => {
      const { c, scout } = await h.setup();
      await h.open(c, scout);
      await h.type(named("Tagline"), "Finds things out");
      await act(async () => { c.set({ sessions: { ...c.state.sessions, [scout]: { ...c.state.sessions[scout], running: true } as never } }); });
      expect(save()?.disabled).toBe(true);
      expect(said("status").join(" ")).toMatch(/Scout is working\. Save when the run is done\./);
    });

    it("shows a chosen picture in the preview, keeps it on Save, and takes it away again", async () => {
      vi.stubGlobal("createImageBitmap", async () => ({ width: 400, height: 400, close: () => undefined }));
      class FakeCanvas {
        constructor(public width: number, public height: number) {}
        getContext() { return { fillStyle: "", fillRect() {}, drawImage() {} }; }
        async convertToBlob(o: { type: string }) { return new Blob([new Uint8Array(900)], { type: o.type }); }
      }
      vi.stubGlobal("OffscreenCanvas", FakeCanvas);
      const { c, data, scout } = await h.setup();
      await h.open(c, scout);
      const input = profile().querySelector(`input[type="file"]`) as HTMLInputElement;
      Object.defineProperty(input, "files", { configurable: true, value: [new File([new Uint8Array(2000)], "face.png", { type: "image/png" })] });
      await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
      await h.settle(60);
      await vi.waitFor(() => expect(preview()?.querySelector(".bot-welcome .mini-bot .mini-bot-pic")).toBeTruthy());
      expect(data.get(K.botPicture(scout))).toBeUndefined(); // not kept until Save
      expect(said("status")).toContain("Unsaved changes");
      await h.click(save());
      await h.settle(80);
      expect(String(data.get(K.botPicture(scout)))).toMatch(/^data:image\//);
      expect((await c.store.getConversation(scout))?.botIdentity?.look?.picture).toBe(true);
      expect(preview()?.querySelector(".bot-welcome .mini-bot .mini-bot-pic")).not.toBeNull();

      await h.click(h.button("Remove picture", profile()));
      expect(preview()?.querySelector(".bot-welcome .mini-bot .mini-bot-pic")).toBeNull();
      expect(String(data.get(K.botPicture(scout)))).toMatch(/^data:image\//); // still the bot's until Save
      await h.click(save());
      await h.settle(80);
      expect(data.get(K.botPicture(scout))).toBeUndefined();
      expect((await c.store.getConversation(scout))?.botIdentity?.look?.picture).toBeUndefined();
    });

    it("changes the icon to another of Mini's, and draws a new one that is kept only on Save", async () => {
      const { c, data, scout } = await h.setup({ reply: KETTLE });
      await h.open(c, scout);
      const face = () => preview()?.querySelector<HTMLElement>(".bot-welcome .mini-bot");
      const choice = (name: string) => profile().querySelector<HTMLElement>(`[data-bot-icon="${name}"]`);
      // Nobody chose one: it wears the one that goes with its name, and the grid says so.
      expect(face()?.dataset.icon).toBe("research");
      expect(choice("research")?.getAttribute("aria-checked")).toBe("true");
      await h.click(choice("garden"));
      expect(face()?.dataset.icon).toBe("garden");
      await h.click(save());
      await h.settle(60);
      expect(lookOf(h.stored(data, scout))?.icon).toBe("garden");

      await h.type(named("What the icon should be"), "a kettle");
      await h.click(h.button("Draw a new icon", profile()));
      await h.settle(200);
      expect(face()?.hasAttribute("data-drawn")).toBe(true);
      expect(data.get(K.botPicture(scout))).toBeUndefined(); // not kept until Save
      await h.click(save());
      await h.settle(80);
      expect(String(data.get(K.botPicture(scout)))).toMatch(/^data:image\/png;/);
      expect(lookOf(h.stored(data, scout))).toMatchObject({ icon: "garden", picture: true, drawn: true });

      // One of Mini's again: the drawing goes.
      await h.click(choice("mail"));
      await h.click(save());
      await h.settle(80);
      expect(data.get(K.botPicture(scout))).toBeUndefined();
      expect(lookOf(h.stored(data, scout))).toMatchObject({ icon: "mail" });
      expect(lookOf(h.stored(data, scout))?.drawn).toBeUndefined();
    });

    it("says why no icon was drawn and leaves the one it has", async () => {
      const { c, scout } = await h.setup();
      await h.open(c, scout);
      await h.click(h.button("Draw a new icon", profile()));
      await h.settle(200);
      expect(said("status").join(" ")).toContain("No drawing came out well enough");
      expect(preview()?.querySelector<HTMLElement>(".bot-welcome .mini-bot")?.dataset.icon).toBe("research");
    });

    it("keeps the newer avatar when the older file finishes reading last", async () => {
      const { c, scout } = await h.setup();
      await h.open(c, scout);
      const first = "data:image/png;base64,b2xk";
      const second = "data:image/png;base64,bmV3";
      let finish!: (src: string) => void;
      const read = vi.spyOn(images, "readBotPicture").mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; })).mockResolvedValueOnce(second);
      const input = profile().querySelector<HTMLInputElement>('input[type="file"]');
      if (!input) throw new Error("Missing avatar file input");
      const choose = (name: string) => act(async () => {
        Object.defineProperty(input, "files", { configurable: true, value: [new File(["fixture"], name, { type: "image/png" })] });
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      const source = () => preview()?.querySelector(".bot-welcome .mini-bot .mini-bot-pic")?.getAttribute("src");
      await choose("old.png");
      await choose("new.png");
      expect(read).toHaveBeenCalledTimes(2);
      await vi.waitFor(() => expect(source()).toBe(second));
      await act(async () => { finish(first); });
      expect(source()).toBe(second);
    });

    it.each(["complete", "discard"] as const)("waits for the selected avatar before saving the profile (%s)", async outcome => {
      const { c, data, scout } = await h.setup();
      await h.open(c, scout);
      await h.type(named("Tagline"), "Keep this exact tagline");
      const file = new File(["fixture"], "avatar.png", { type: "image/png" });
      const src = "data:image/png;base64,bmV3";
      let finish!: (value: string) => void;
      const held = new Promise<string>(resolve => { finish = resolve; });
      vi.spyOn(images, "readBotPicture").mockReturnValueOnce(held).mockResolvedValue(src);
      const writeProfile = vi.spyOn(c, "saveBotProfile");
      const writePicture = vi.spyOn(c, "setBotPicture");
      const input = profile().querySelector<HTMLInputElement>('input[type="file"]');
      const submit = save();
      if (!input || !submit) throw new Error("Missing Profile controls");
      try {
        await act(() => {
          Object.defineProperty(input, "files", { configurable: true, value: [file] });
          input.dispatchEvent(new Event("change", { bubbles: true }));
          submit.click();
        });
        await h.settle();
        expect(writeProfile).not.toHaveBeenCalled();
        expect(writePicture).not.toHaveBeenCalled();
        expect(save()?.disabled).toBe(true);
        expect(said("status")).toContain("Reading the selected picture…");
        expect(discard()?.disabled).toBe(false);

        if (outcome === "discard") {
          await h.click(discard());
          expect(said("status")).not.toContain("Reading the selected picture…");
          await h.type(named("Tagline"), "Keep replacement text only");
          expect(save()?.disabled).toBe(false);
        }
        await act(async () => { finish(src); await held; });
        const shown = () => preview()?.querySelector(".bot-welcome .mini-bot .mini-bot-pic")?.getAttribute("src");
        if (outcome === "complete") await vi.waitFor(() => expect(shown()).toBe(src));
        else expect(shown()).toBeUndefined();
        expect(said("status")).not.toContain("Reading the selected picture…");
        expect(writeProfile).not.toHaveBeenCalled();
        expect(writePicture).not.toHaveBeenCalled();

        await h.click(save());
        await vi.waitFor(() => expect(writeProfile).toHaveBeenCalledTimes(1));
        if (outcome === "complete") {
          expect(writePicture).toHaveBeenCalledExactlyOnceWith(scout, file);
          await vi.waitFor(() => expect(data.get(K.botPicture(scout))).toBe(src));
        } else {
          expect(writePicture).not.toHaveBeenCalled();
          expect(data.get(K.botPicture(scout))).toBeUndefined();
        }
        const tagline = outcome === "complete" ? "Keep this exact tagline" : "Keep replacement text only";
        expect((await c.store.getConversation(scout))?.botIdentity?.tagline).toBe(tagline);
      } finally { finish(src); }
    });

    it("accepts a rapid Profile Save once and keeps a newer avatar as a draft", async () => {
      const { c, data, scout } = await h.setup();
      await h.open(c, scout);
      const oldFile = new File(["old"], "old.png", { type: "image/png" });
      const newFile = new File(["new"], "new.png", { type: "image/png" });
      const oldSrc = "data:image/png;base64,b2xk";
      const newSrc = "data:image/png;base64,bmV3";
      vi.spyOn(images, "readBotPicture").mockImplementation(async (file) => file === oldFile ? oldSrc : newSrc);
      let finish!: () => void;
      const pending = new Promise<void>((resolve) => { finish = resolve; });
      const saveProfile = vi.spyOn(c, "saveBotProfile");
      const write = c.setBotPicture.bind(c);
      const savePicture = vi.spyOn(c, "setBotPicture").mockImplementationOnce(async (...args) => {
        await pending;
        await write(...args);
      });
      const choose = (file: File) => act(async () => {
        const input = profile().querySelector<HTMLInputElement>('input[type="file"]');
        if (!input) throw new Error("Missing avatar file input");
        Object.defineProperty(input, "files", { configurable: true, value: [file] });
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      const source = () => preview()?.querySelector(".bot-welcome .mini-bot .mini-bot-pic")?.getAttribute("src");

      try {
        await choose(oldFile);
        await vi.waitFor(() => expect(source()).toBe(oldSrc));
        const submit = save();
        if (!submit) throw new Error("Missing Profile Save button");
        await act(() => { submit.click(); submit.click(); });
        await vi.waitFor(() => expect(savePicture).toHaveBeenCalled());
        await h.settle();
        expect(saveProfile).toHaveBeenCalledTimes(1);
        expect(savePicture).toHaveBeenCalledExactlyOnceWith(scout, oldFile);
        await choose(newFile);
        await vi.waitFor(() => expect(source()).toBe(newSrc));

        await act(async () => { finish(); });
        await vi.waitFor(() => expect(data.get(K.botPicture(scout))).toBe(oldSrc));
        await h.settle();
        expect(source()).toBe(newSrc);
        expect(said("status")).toContain("Unsaved changes");
        expect(savePicture).toHaveBeenCalledTimes(1);

        await h.click(save());
        await vi.waitFor(() => expect(data.get(K.botPicture(scout))).toBe(newSrc));
        expect(savePicture.mock.calls).toEqual([[scout, oldFile], [scout, newFile]]);
        expect(saveProfile).toHaveBeenCalledTimes(2);
        expect(source()).toBe(newSrc);
      } finally { finish(); }
    });

    it("says why a picture cannot be used, and keeps the face it had", async () => {
      const { c, scout } = await h.setup();
      await h.open(c, scout);
      const input = profile().querySelector(`input[type="file"]`) as HTMLInputElement;
      Object.defineProperty(input, "files", { configurable: true, value: [new File(["x"], "notes.txt", { type: "text/plain" })] });
      await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
      await h.settle(40);
      expect(said("alert").join(" ")).toMatch(/picture/i);
      expect(preview()?.querySelector(".bot-welcome .mini-bot .mini-bot-pic")).toBeNull();
      expect(save()?.disabled).toBe(true);
    });
  });
});
