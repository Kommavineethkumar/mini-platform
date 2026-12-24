// @vitest-environment happy-dom
// "Start fresh" in a real DOM, over a real controller: the header's menu item and its question, what the controller
// does to the open chat, and the profile's Past chats (the list, the read-only reader, deleting one). The storage side
// is in bot-fresh.test.ts.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BOT_PAST_MAX } from "../src/core/store";
import type { BotPastChatSummary, Run, StartFreshRefusal } from "../src/core/types";
import { BotHeader } from "../src/ui/bots/Header";
import { BotProfileModal } from "../src/ui/bots/ProfileSheet";
import { freshRefusalText, pastChatDays, pastChatLine, pastChatTitle } from "../src/ui/bots/pastChatWords";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";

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

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  vi.restoreAllMocks();
});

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
  controllers.push(c);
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
  await act(() => render(<Head />, root));
}
const openMenu = () => click(labelled("More for Scout"));

async function profile(c: Controller, id: string) {
  const Host = () => <BotProfileModal c={c} s={useCtl(c)} onEdit={() => {}} />;
  await act(() => render(<Host />, root));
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
    expect(past()?.textContent).toContain("None yet.");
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
    expect(document.querySelector(".bot-past-ended")?.textContent).toBe("Scout's run failed: model offline");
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
    expect(past()?.textContent).toContain("None yet.");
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
    expect(past()?.textContent).toContain("None yet.");
  });

  it("says so when the list cannot be read, instead of showing none, and reads it again on Retry", async () => {
    const { c, id } = await setup();
    await chatted(c, id);
    await c.startBotFresh(id);
    await act(() => { c.set({ botPast: {} }); });
    const read = vi.spyOn(c.store, "listBotPastChats").mockRejectedValueOnce(new Error("storage offline"));
    await profile(c, id);
    expect(past()?.querySelector('[role="alert"]')?.textContent).toContain("Could not load its past chats. storage offline");
    expect(past()?.textContent).not.toContain("None yet.");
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
