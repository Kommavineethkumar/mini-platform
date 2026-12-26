// @vitest-environment happy-dom
// Shared chats as Amy and Ben meet them: the Agent's own page for each, with one team's real shared rooms between them.
import { withQuestion } from "../src/ui/team/ShareChat";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ASKS_ROOM } from "../src/core/team/asks";
import { GUIDE_ID, GUIDE_ROOM, type Guide } from "../src/core/team/guide";
import { NEXT_ROOM } from "../src/core/team/next";
import { type Part, partId, PARTS_ROOM } from "../src/core/team/parts";
import { PROMPTS_ROOM, type TeamPrompt } from "../src/core/team/prompts";
import { CHATS_ROOM, type SharedChat } from "../src/core/team/shared";
import { WANTS_ROOM } from "../src/core/team/wants";
import { WATCH_ROOM, watchId } from "../src/core/team/watch";
import type { Conversation, ConvItem, Run } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";
import { preloadLazyModules } from "../src/ui/lazy";
import { closeHeaderMore, headerMoreButton, headerMoreNames, openHeaderMore, pickMore, placeRow } from "./headerMore";
import { teamMessages } from "./teamMessages";
import { type Person, type Team, teamRooms } from "./teamRooms";

const AT = Date.now() - 60_000;
const run = (id: string, text: string, o: Partial<Run> = {}): Run => ({
  id, conversationId: "c1", title: "t", prompt: "p", status: "done", startedAt: AT, endedAt: AT, mode: "ask", research: false, maxSteps: 10, steps: [], segments: [{ type: "text", text }],
  tokens: { input: 0, output: 0 }, grantsUsed: [], sources: [], origin: "ui", ...o,
}) as Run;
const said = (id: string, text: string): ConvItem => ({ kind: "user", id, text, at: AT });
const answered = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: AT });
const chatOf = (items: ConvItem[], o: Partial<Conversation> = {}): Conversation => ({ id: "c1", title: "Launch plan", createdAt: AT, updatedAt: AT, history: [], items, ...o }) as Conversation;
const PLAN = chatOf([said("u1", "Is Tuesday right?"), answered("i1", "r1"), said("u2", "My phone is 555 0100"), answered("i2", "r2")]);
const RUNS = [run("r1", "# Yes\n\nTuesday is **free**."), run("r2", "Noted.")];

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "acc_1/ws_1" }, theme: "light" } as never;
let team: Team, net: ReturnType<typeof teamMessages>;
/** The workspace's people, as the portal lists them. Undefined: it gives no answer. */
let members: { userId: string; name: string; email: string; role: string }[] | undefined;
const inbox = (who: string) => net.inbox(`user:${who}`);
const open: { root: HTMLElement; c: Controller }[] = [];
const settle = async (turns = 6) => { for (let i = 0; i < turns; i++) await act(async () => { await new Promise((r) => setTimeout(r, 8)); }); };
const until = async (what: () => unknown) => { await vi.waitFor(async () => { await settle(1); if (!what()) throw new Error("not yet"); }, { timeout: 4000 }); };

function stub(who: Person) {
  const { kv } = who, asked = new Set<(key: string) => void>(), heard = new Set<(i: unknown) => void>();
  const shared = {
    show: vi.fn(), discuss: vi.fn(), handOver: vi.fn(), gone: vi.fn(),
    onOpen: (cb: (key: string) => void) => { asked.add(cb); return () => { asked.delete(cb); }; },
    onInfo: (cb: (i: unknown) => void) => { heard.add(cb); cb({ available: true, comments: 2, unread: 0, resolved: false }); return () => { heard.delete(cb); }; },
  };
  const toast = vi.fn();
  const mini = {
    context: { workspace: "acc_1/ws_1" }, settings: {}, on: () => () => {}, kv, collab: who.collab, shared, messages: net.as(`user:${who.id}`), portal: { request: async (_account: string, _method: string, path: string) => { if (path !== "/workspaces/ws_1/members" || !members) throw new Error("no answer"); return { members }; } },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) =>
      cap === "storage.kv" && op === "compareExchange" ? { swapped: await kv.compareExchange(arg.key, arg.expected.present ? arg.expected.value : undefined, arg.replacement.present ? arg.replacement.value : undefined) } : { actions: [] },
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] }, activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, shared, toast, link: (key: string) => { for (const cb of asked) cb(key); } };
}
async function agent(who: Person, chat?: Conversation, runs: Run[] = []) {
  const s = stub(who), c = new Controller(s.mini as never, init), root = document.body.appendChild(document.createElement("div"));
  open.push({ root, c });
  await c.load();
  for (const r of runs) await c.store.saveRun(structuredClone(r));
  if (chat) { await c.store.saveConversation(structuredClone(chat)); await c.load(); await act(async () => { await c.open(chat.id); }); }
  await act(() => render(<Chat c={c} />, root));
  await settle(2);
  return { ...s, c, root, hide: async () => { await act(() => render(null, root)); }, show: async () => { await act(() => render(<Chat c={c} />, root)); await settle(2); } };
}
const dialog = () => [...document.querySelectorAll<HTMLElement>(".mini-dialog")].at(-1) ?? null;
const button = (text: string, scope: ParentNode | null = document) => [...(scope?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text);
const press = async (text: string, scope?: ParentNode | null) => { const b = button(text, scope); if (!b) throw new Error(`no button "${text}"`); await act(async () => { b.click(); }); await settle(2); };
const type = async (field: HTMLInputElement | null | undefined, value: string) => { await act(() => { if (!field) throw new Error("no field"); field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); }); };
const names = () => [...document.querySelectorAll(".tc-row strong")].map((e) => e.textContent);
const pane = () => document.querySelector<HTMLElement>(".tc-pane");
const list = () => team.held(CHATS_ROOM).map((e) => e.value as SharedChat);

beforeAll(async () => { await preloadLazyModules(); });
beforeEach(() => { members = undefined; team = teamRooms(); net = teamMessages(); net.state.clock = AT; Object.defineProperty(window, "innerWidth", { configurable: true, value: 1280 }); });
afterEach(async () => { for (const { root, c } of open.splice(0)) { await act(() => render(null, root)); root.remove(); c.dispose(); } });

/** What a person does to a shared room in another window, or with the Agent of their own that isn't drawn here. */
async function elsewhere(who: Person, name: string, work: (room: { entries(): { id: string; value: unknown }[]; batch(ops: object[]): Promise<void> }) => Promise<void>) {
  const room = await who.collab.room(name, { validate: () => null });
  try { await work(room as never); } finally { room.close(); }
  await settle(2);
}
const goes = (who: Person, name: string) => elsewhere(who, name, (room) => room.batch(room.entries().map((e) => ({ op: "del", id: e.id }))));
const writes = (text: string, scope: ParentNode | null = dialog()) => type(scope?.querySelector("textarea") as never, text);
const written = (scope: ParentNode | null = dialog()) => scope?.querySelector("textarea")?.value;

/** Amy shares her chat, as she would from the More menu. */
async function amyShares(amy: Awaited<ReturnType<typeof agent>>) {
  await pickMore("Share with Design…");
  await until(() => button("Share chat", dialog()) && !button("Share chat", dialog())?.disabled);
  await press("Share chat", dialog());
  await until(() => !dialog());
  return amy;
}

describe("sharing a chat", () => {
  it("is not there in a personal workspace or an older Mini, and an ordinary chat opens no shared room", async () => {
    const amy = team.person("usr_amy", "Amy");
    const page = await agent(amy, PLAN, RUNS);
    await openHeaderMore();
    expect(headerMoreNames()).toEqual(expect.arrayContaining(["Share with Design…"]));
    expect(placeRow("Shared chats")).toBeDefined();
    // What a team sets once waits behind More…, so the menu a person opens has ten rows at most.
    expect(headerMoreNames()).toEqual(expect.arrayContaining(["Team prompts", "Team guidelines", "Side question"]));
    await closeHeaderMore();
    await act(async () => { headerMoreButton()?.click(); });
    expect(headerMoreNames().length).toBeLessThanOrEqual(10);
    expect(headerMoreNames()).not.toContain("Team prompts");
    expect(amy.opened).toEqual([]);
    await act(() => { amy.move({ kind: "personal", key: "personal:ws_1" }); });
    expect(headerMoreNames().filter((n) => /share/i.test(n))).toEqual([]);
    expect(placeRow("Shared chats")).toBeUndefined();
    await page.hide();
    (page.c.mini as { collab?: unknown }).collab = undefined;
    (page.c.mini as { shared?: unknown }).shared = undefined;
    await page.show();
    await openHeaderMore();
    expect(headerMoreNames().filter((n) => /share/i.test(n))).toEqual([]);
  });

  it("shows every message, sends nothing before Share chat, and leaves out what is unticked", async () => {
    const amy = await agent(team.person("usr_amy", "Amy"), PLAN, RUNS);
    await pickMore("Share with Design…");
    await until(() => dialog()?.querySelectorAll(".tc-choice").length === 4);
    expect(dialog()?.textContent).toContain("Everyone in Design can read what is ticked below");
    expect(dialog()?.textContent).toContain("My phone is 555 0100");
    await act(() => { dialog()?.querySelectorAll<HTMLInputElement>(".tc-choice input[type=checkbox]")[2]?.click(); });
    expect(dialog()?.querySelector(".tc-pick-head h3")?.textContent).toBe("3 of 4 messages");
    await type(dialog()?.querySelectorAll<HTMLInputElement>("input:not([type=checkbox])")[1], "Read the answer");
    expect(team.names()).toEqual([]);

    await press("Share chat", dialog());
    await until(() => !dialog());
    expect(amy.toast).toHaveBeenCalledWith("Shared “Launch plan” with Design");
    expect(list()).toMatchObject([{ title: "Launch plan", note: "Read the answer", turns: 3, by: { id: "usr_amy", name: "Amy" } }]);
    const words = team.names().filter((n) => n !== CHATS_ROOM).flatMap((n) => team.held(n)).map((e) => atob((e.value as { d: string }).d)).join("");
    expect(words).toContain("Tuesday is **free**");
    expect(words).not.toContain("555 0100");
    // Her own chat is as it was.
    expect((await amy.c.store.getConversation("c1"))?.items).toHaveLength(4);
  });

  it("says why a private chat can't go, and offers nothing to press", async () => {
    await agent(team.person("usr_amy", "Amy"), PLAN, [...RUNS.slice(0, 1), run("r2", "x", { context: { incognito: true } } as never)]);
    await pickMore("Share with Design…");
    await until(() => dialog()?.textContent?.includes("This chat can't be shared"));
    expect(dialog()?.textContent).toContain("private or kept in a Room");
    expect(button("Share chat", dialog())).toBeUndefined();
  });

  it("keeps the dialog and its words when the team can't be reached", async () => {
    const who = team.person("usr_amy", "Amy");
    await agent(who, PLAN, RUNS);
    await pickMore("Share with Design…");
    await until(() => button("Share chat", dialog())?.disabled === false);
    await type(dialog()?.querySelector<HTMLInputElement>("input"), "My plan");
    await act(() => { who.online(false); });
    await until(() => dialog()?.textContent?.includes("You are offline."));
    expect(button("Share chat", dialog())?.disabled).toBe(true);
    expect(dialog()?.querySelector<HTMLInputElement>("input")?.value).toBe("My plan");
    expect(team.names()).toEqual([]);
  });
});

describe("sharing one answer", () => {
  const ticks = () => [...(dialog()?.querySelectorAll<HTMLInputElement>(".tc-choice input[type=checkbox]") ?? [])].map((i) => i.checked);
  const menuShare = async (nth: number) => {
    const all = [...document.querySelectorAll<HTMLElement>(".ag-msg-more button")].filter((b) => b.getAttribute("aria-label") === "More actions for this answer");
    await act(async () => { all.at(nth)?.click(); });
    const row = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent?.startsWith("Share with Design…"));
    await until(row);
    await act(async () => { row()?.click(); });
  };

  it("starts from the answer and what was asked for it, and keeps the rest folded away", async () => {
    const amy = await agent(team.person("usr_amy", "Amy"), PLAN, RUNS);
    await menuShare(-1);
    await until(() => ticks().length === 2);
    expect(dialog()?.textContent).toContain("Share an answer with Design");
    expect(dialog()?.textContent).toContain("2 other messages stay with you.");
    expect(ticks()).toEqual([true, true]);
    expect(team.names()).toEqual([]);

    await press("Show them", dialog());
    expect(ticks()).toEqual([false, false, true, true]);
    await press("Share answer", dialog());
    await until(() => !dialog());
    expect(list()).toMatchObject([{ turns: 2, by: { id: "usr_amy" } }]);
    expect((await amy.c.store.getConversation("c1"))?.items).toHaveLength(4);
  });

  it("is named after what goes, not after a first message that stays", async () => {
    const name = () => [...(dialog()?.querySelectorAll<HTMLInputElement>("input:not([type=checkbox])") ?? [])][0]?.value;
    const items = [said("u1", "Plan my mother's care"), answered("i1", "r1"), said("u2", "Which day is free for lunch?"), answered("i2", "r2")];
    await agent(team.person("usr_amy", "Amy"), chatOf(items, { title: "Plan my mother's care" }), RUNS);
    await menuShare(-1);
    await until(() => ticks().length === 2);
    expect(name()).toBe("Which day is free for lunch?");
    await press("Share answer", dialog());
    await until(() => !dialog());
    expect(list()).toMatchObject([{ title: "Which day is free for lunch?", turns: 2 }]);
    expect(team.everything()).not.toContain("mother");
  });

  it("folds the checklist away as well, and says so", async () => {
    const todo = [{ id: "1", text: "Book the hall", status: "pending" }] as Conversation["todo"];
    await agent(team.person("usr_amy", "Amy"), chatOf(PLAN.items, { todo }), RUNS);
    await menuShare(-1);
    await until(() => ticks().length === 2);
    expect(dialog()?.querySelector(".tc-stands")).toBeNull();
    expect(dialog()?.textContent).toContain("2 other messages and the checklist stay with you.");
    await press("Show them", dialog());
    expect(dialog()?.querySelector(".tc-stands")).not.toBeNull();
    expect(dialog()?.querySelector<HTMLInputElement>("[aria-label='Where it stands'] input")?.checked).toBe(false);
  });

  it("adds to what is shared already, and takes nothing of it back", async () => {
    await agent(team.person("usr_amy", "Amy"), PLAN, RUNS);
    await menuShare(0);
    await until(() => ticks().length === 2);
    await press("Share answer", dialog());
    await until(() => !dialog());
    expect(list()).toMatchObject([{ turns: 2 }]);
    await menuShare(-1);
    await until(() => ticks().length === 4);
    expect(ticks()).toEqual([true, true, true, true]);
    await press("Update shared chat", dialog());
    await until(() => !dialog());
    expect(list()).toMatchObject([{ turns: 4 }]);
  });

  it("takes every message of the person's right before the answer, and nothing for one that is not there", () => {
    const turns = [{ id: "u1", who: "person" as const }, { id: "a1", who: "agent" as const }, { id: "u2", who: "person" as const }, { id: "u3", who: "person" as const }, { id: "a2", who: "agent" as const }];
    expect(withQuestion(turns, "a2")).toEqual(["u2", "u3", "a2"]);
    expect(withQuestion(turns, "u2")).toEqual([]);
    expect(withQuestion(turns, "gone")).toEqual([]);
  });
});

describe("sharing a chat for a while", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("says until when, and leaves everyone's list at that time", async () => {
    const amy = await agent(team.person("usr_amy", "Amy"), PLAN, RUNS);
    await pickMore("Share with Design…");
    await until(() => button("Share chat", dialog())?.disabled === false);
    const often = dialog()?.querySelector("select") as HTMLSelectElement;
    expect([...often.options].map((o) => o.textContent)).toEqual(["Until I stop sharing it", "For a day", "For a week", "For a month"]);
    await act(() => { often.value = "7"; often.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(dialog()?.textContent).toContain("After that nobody in Design sees it");
    await press("Share chat", dialog());
    await until(() => !dialog());
    await amy.hide();
    // Ben opens it a moment before its time is over.
    const real = Date.now, ahead = 7 * 86_400_000 - 1500;
    vi.spyOn(Date, "now").mockImplementation(() => real() + ahead);
    await agent(team.person("usr_ben", "Ben"));
    await pickMore("Shared chats");
    await until(() => names().length === 1);
    await act(async () => { document.querySelector<HTMLElement>(".tc-row")?.click(); });
    await until(() => pane()?.textContent?.includes("· until "));
    await until(() => names().length === 0);
    expect(document.body.textContent).toContain("Launch plan was shared for a while, and that time is over.");
    // What Amy shared is hers to clear, which her device does the next time.
    expect(list()).toHaveLength(1);
  });
});

describe("going on with a teammate's chat", () => {
  const TODO = [{ id: "1", text: "Pick the day", status: "done" }, { id: "2", text: "Book the hall", status: "blocked", blockedReason: "Waits for Finance" }] as Conversation["todo"];
  const shareWith = async (untick = false) => {
    const amy = await agent(team.person("usr_amy", "Amy"), chatOf(PLAN.items, { todo: TODO }), RUNS);
    await pickMore("Share with Design…");
    await until(() => dialog()?.querySelector(".tc-stands"));
    if (untick) await act(() => { dialog()?.querySelector<HTMLInputElement>("[aria-label='Where it stands'] input")?.click(); });
    await press("Share chat", dialog());
    await until(() => !dialog());
    return amy;
  };
  const opens = async () => { await pickMore("Shared chats"); await until(() => names().length === 1); await act(async () => { document.querySelector<HTMLElement>(".tc-row")?.click(); }); await until(() => pane()?.querySelectorAll(".tc-turn").length === 4); };

  it("puts its words on a new chat of Ben's own, sends nothing, and leaves his open chat alone", async () => {
    const amy = await shareWith();
    await amy.hide();
    const ben = await agent(team.person("usr_ben", "Ben"), chatOf([said("u9", "My own chat")], { id: "b1", title: "Mine" }));
    await opens();
    expect(pane()?.querySelector(".tc-stood")?.textContent).toMatch(/Where it stood just now.*Pick the day \(Done\).*Book the hall.*Blocked: Waits for Finance/);
    expect(button("Hand over…", pane())).toBeUndefined();
    const before = JSON.stringify(team.everything()), mode = ben.c.state.mode;
    await press("Continue in my own chat", pane());
    await until(() => !pane() && document.querySelector("#ag-input"));
    expect(ben.c.state.conv).toBeUndefined();
    expect(ben.c.state.mode).toBe(mode);
    const [chip, ...more] = ben.c.state.attachments;
    expect(more).toEqual([]);
    expect(chip).toMatchObject({ kind: "chat", label: "Launch plan", untrusted: true });
    expect(chip?.text).toMatch(/^Shared chat "Launch plan" from Amy \(\d{4}-\d\d-\d\d\)\..*- Blocked: Book the hall \(Waits for Finance\).*Amy: Is Tuesday right\?.*Amy's agent: # Yes/s);
    expect(JSON.stringify(team.everything())).toBe(before);
    expect((await ben.c.store.getConversation("b1"))?.items).toHaveLength(1);
    // Pressed again it is still one chip.
    await opens();
    await press("Continue in my own chat", pane());
    expect(ben.c.state.attachments).toHaveLength(1);
  });

  it("keeps the checklist back when Amy unticks it, now and at the next update, and lets her hand the chat over", async () => {
    const amy = await shareWith(true);
    await opens();
    expect(pane()?.querySelector(".tc-stood")).toBeNull();
    expect(button("Continue in my own chat", pane())).toBeUndefined();
    await press("Hand over…", pane());
    expect(amy.shared.handOver).toHaveBeenCalledTimes(1);
    await until(() => button("Update…", pane()));
    await press("Update…", pane());
    await until(() => dialog()?.querySelector(".tc-stands"));
    expect(dialog()?.querySelector<HTMLInputElement>("[aria-label='Where it stands'] input")?.checked).toBe(false);
  });

  it("lets Ben take a line on, start it in his own chat and tell Amy it is done, and shows both who does what", async () => {
    const amy = await shareWith();
    await opens();
    // Her own list has nothing to take, only someone to ask, and a line that is done has nothing for anyone.
    expect([...(pane()?.querySelectorAll(".tc-part") ?? [])].map((e) => e.textContent)).toEqual(["Ask someone…"]);
    await amy.hide();
    const ben = await agent(team.person("usr_ben", "Ben"));
    const line = () => pane()?.querySelector(".tc-part")?.textContent ?? "";
    await opens();
    expect(pane()?.querySelectorAll(".tc-part")).toHaveLength(1);
    await until(() => button("I'll do this: Book the hall", pane())?.disabled === false);
    button("I'll do this: Book the hall", pane())?.focus();
    await press("I'll do this: Book the hall", pane());
    await until(() => line().includes("You are on this"));
    expect(document.activeElement?.textContent).toBe("Start in my own chat");
    expect(JSON.stringify(team.held(PARTS_ROOM))).not.toContain("hall");

    await press("Start in my own chat", pane());
    await until(() => document.querySelector<HTMLTextAreaElement>("#ag-input")?.value.includes("Book the hall"));
    expect(ben.c.state.attachments).toMatchObject([{ kind: "chat", label: "Launch plan" }]);
    expect(ben.c.state.convs).toEqual([]);
    await opens();
    await until(() => button("It's done…", pane())?.disabled === false);
    await press("It's done…", pane());
    const area = dialog()?.querySelector("textarea");
    await act(() => { if (!area) throw new Error("no box"); area.value = "The small hall, for Tuesday."; area.dispatchEvent(new Event("input", { bubbles: true })); });
    await press("Tell Amy", dialog());
    await until(() => !dialog() && line().includes("You did this"));
    await ben.hide();

    await amy.show();
    await until(() => document.querySelector(".tc-tipline")?.textContent?.includes("Ben suggests: “Book the hall” is done."));
    await opens();
    await until(() => line().includes("Ben did this"));
    await press("Clear", pane());
    await until(() => line() === "Ask someone…");
    expect(team.held(PARTS_ROOM) as { value: unknown }[]).toEqual([] satisfies { value: Part }[]);
  });

  it("keeps what Ben writes about a line he did when Amy clears it or stops sharing meanwhile", async () => {
    const amy = await shareWith();
    await amy.hide();
    await agent(team.person("usr_ben", "Ben"));
    await opens();
    await until(() => button("I'll do this: Book the hall", pane())?.disabled === false);
    await press("I'll do this: Book the hall", pane());
    await until(() => button("It's done…", pane())?.disabled === false);
    await press("It's done…", pane());
    await writes("The small hall, for Tuesday.");
    const her = team.person("usr_amy", "Amy");
    await goes(her, PARTS_ROOM);
    await until(() => button("I'll do this: Book the hall", pane()));
    expect(written()).toBe("The small hall, for Tuesday.");
    await press("Tell Amy", dialog());
    await until(() => dialog()?.textContent?.includes("You no longer have this part."));
    await goes(her, CHATS_ROOM);
    await until(() => names().length === 0);
    expect(written()).toBe("The small hall, for Tuesday.");
    expect(button("Tell Amy", dialog())?.disabled).toBe(true);
  });

  it("lets Ben say what isn't right about an answer, shows everyone, tells Amy, and goes along when Vi reads it", async () => {
    const amy = await shareWith();
    await opens();
    await until(() => button("It's right", pane())?.disabled === false);
    // Her own chat: she can check it as well, and nothing goes to herself.
    await press("Not right…", pane());
    expect(dialog()?.textContent).toContain("Your agent hears of it only if you tell it");
    expect(button("Add", dialog())?.disabled).toBe(true);
    await press("Cancel", dialog());
    await amy.hide();

    const ben = await agent(team.person("usr_ben", "Ben"));
    const under = (n: number) => pane()?.querySelectorAll(".tc-under")[n];
    await opens();
    await until(() => button("It's right", pane())?.disabled === false);
    button("It's right", under(1))?.focus();
    await press("It's right", under(1));
    await until(() => under(1)?.textContent?.includes("You checked this, and it's right"));
    expect(document.activeElement?.textContent).toBe("Take back");
    expect(button("Not right…", under(1))).toBeUndefined();
    await press("Take back", under(1));
    await until(() => button("It's right", under(1)) && !under(1)?.querySelector(".tc-checks"));
    expect(document.activeElement).toBe(button("It's right", under(1)));
    expect(pane()?.textContent).not.toContain("isn't right");

    await press("Not right…", under(0));
    expect(dialog()?.textContent).toContain("“Yes Tuesday is free");
    const area = dialog()?.querySelector("textarea");
    await act(() => { if (!area) throw new Error("no box"); area.value = "Tuesday is a holiday."; area.dispatchEvent(new Event("input", { bubbles: true })); });
    await press("Add", dialog());
    await until(() => !dialog() && under(0)?.textContent?.includes("You say this isn't right"));
    expect(pane()?.textContent).toContain("You say an answer here isn't right.");
    // It stands under the answer, which is where the keyboard is now, and not a second time as a suggestion.
    expect((document.activeElement as HTMLElement | null)?.dataset.turn).toBe("1");
    expect(pane()?.querySelector("[aria-label='Suggested messages']")).toBeNull();
    await ben.hide();

    await amy.show();
    await until(() => document.querySelector(".tc-tipline")?.textContent?.includes("Ben suggests: Your answer that begins “Yes Tuesday is free.” isn't right. Tuesday is a holiday."));
    await amy.hide();

    // Someone who may only look sees it, goes to it, and takes it along; there is nothing to press under an answer.
    const vi = await agent(team.person("usr_vi", "Vi", "viewer"));
    await opens();
    await until(() => pane()?.textContent?.includes("Ben says an answer here isn't right."));
    expect(button("It's right", pane())).toBeUndefined();
    expect(button("Take back: Book the hall", pane())).toBeUndefined();
    await press("Show it", pane());
    expect((document.activeElement as HTMLElement | null)?.dataset.turn).toBe("1");
    await press("Continue in my own chat", pane());
    await until(() => vi.c.state.attachments.length === 1);
    expect(vi.c.state.attachments[0]?.text).toContain("[Ben says this answer isn't right: Tuesday is a holiday.]");
  });

  it("shows Amy, on the checklist over her message box, which line Ben is on, and puts words for her agent in the box", async () => {
    const amy = await shareWith();
    const mine = () => document.querySelector(".todo .todo-help");
    await settle(4);
    expect(mine()).toBeNull();
    await amy.hide();
    const ben = await agent(team.person("usr_ben", "Ben"));
    await opens();
    await until(() => button("I'll do this: Book the hall", pane())?.disabled === false);
    await press("I'll do this: Book the hall", pane());
    await until(() => team.held(PARTS_ROOM).length === 1);
    await ben.hide();
    await amy.show();
    await until(() => mine()?.textContent?.includes("Ben is on this"));
    await press("Tell my agent that Ben is on this: Book the hall");
    await until(() => document.querySelector<HTMLTextAreaElement>("#ag-input")?.value.startsWith("Ben is doing “Book the hall” on the checklist."));
    expect(amy.c.state.conv?.items).toHaveLength(4);
  });

  describe("asking one teammate for a line", () => {
    const ask = "Ask someone to do this: Book the hall", take = "I'll do this: Book the hall";
    const line = () => pane()?.querySelector(".tc-part")?.textContent ?? "";
    const row = () => document.querySelector(".tc-row")?.textContent ?? "";
    const amyAsks = async (who = "usr_ben", name = "Ben") => {
      await until(() => button(ask, pane())?.disabled === false);
      await press(ask, pane());
      await until(() => dialog()?.querySelector("select"));
      await act(() => { const box = dialog()?.querySelector("select"); if (!box) throw new Error("no list"); box.value = who; box.dispatchEvent(new Event("change", { bubbles: true })); });
      await press(`Ask ${name}`, dialog());
      await until(() => !dialog() && line().includes(`You asked ${name}`));
    };
    beforeEach(() => {
      members = [["usr_amy", "Amy", "member"], ["usr_ben", "Ben", "member"], ["usr_vi", "Vi", "viewer"], ["usr_cy", "Cy", "manager"], ["usr_cy2", "Cy", "member"]].map(([userId = "", name = "", role = ""]) => ({ userId, name, role, email: `${userId}@x.test` }));
    });

    it("tells Ben in his inbox, shows him what he is asked, and is over once he takes it on", async () => {
      const amy = await shareWith();
      await opens();
      await until(() => button(ask, pane())?.disabled === false);
      await press(ask, pane());
      await until(() => dialog()?.querySelector("select"));
      // Not herself, nobody who can only look, and two people with one name can be told apart.
      expect([...(dialog()?.querySelectorAll("option") ?? [])].map((o) => o.textContent)).toEqual(["Pick a teammate", "Ben", "Cy (usr_cy@x.test)", "Cy (usr_cy2@x.test)"]);
      expect(button("Ask", dialog())?.disabled).toBe(true);
      await press("Cancel", dialog());
      expect(team.held(WANTS_ROOM)).toEqual([]);
      await amyAsks();
      expect(team.held(WANTS_ROOM)).toMatchObject([{ by: "usr_amy", value: { is: "asked", to: { id: "usr_ben", name: "Ben" } } }]);
      expect(JSON.stringify(team.held(WANTS_ROOM))).not.toMatch(/hall|x\.test/);
      await until(() => inbox("usr_ben").length === 1);
      expect(inbox("usr_ben")[0]).toBe(`user:usr_amy in steps for Ben: @{user:usr_ben} Asked you to take on a step of a shared chat.\nmini://open?app=dev.mini.agent&item=${list()[0]?.id}&ws=ws_1`);
      await amy.hide();

      // Someone else sees who is asked, and can still do it.
      const cy = await agent(team.person("usr_cy", "Cy"));
      await opens();
      await until(() => line().includes("Amy asked Ben"));
      expect(button("I can't do this: Book the hall", pane())).toBeUndefined();
      expect(button(take, pane())).toBeDefined();
      expect(row()).not.toContain("Asks you");
      await cy.hide();

      const ben = await agent(team.person("usr_ben", "Ben"));
      const chip = () => button("Amy asks you to do a step of “Launch plan”");
      await until(chip);
      await opens();
      expect(row()).toContain("Asks you to do a step");
      await until(() => line().includes("Amy asks you to do this"));
      // Looking at it is no answer, so it stays in his inbox.
      expect(inbox("usr_ben")).toHaveLength(1);
      await until(() => button(take, pane())?.disabled === false);
      await press(take, pane());
      await until(() => line().includes("You are on this"));
      await until(() => team.held(WANTS_ROOM).length === 0 && inbox("usr_ben").length === 0);
      expect(row()).toContain("You are on 1 step");
      await ben.hide();
    });

    it("tells Amy when Ben can't, until she asks someone else", async () => {
      const amy = await shareWith();
      await opens();
      await amyAsks();
      await amy.hide();
      const ben = await agent(team.person("usr_ben", "Ben"));
      await opens();
      await until(() => button("I can't do this: Book the hall", pane())?.disabled === false);
      await press("I can't do this: Book the hall", pane());
      await until(() => line().includes("You can't do this"));
      expect(button("I can't do this: Book the hall", pane())).toBeUndefined();
      await until(() => inbox("usr_ben").length === 0 && inbox("usr_amy").length === 1);
      expect(inbox("usr_amy")[0]).toMatch(/^user:usr_ben in chats shared by Amy: @\{user:usr_amy\} Can't take on the step you asked for\.\n/);
      await ben.hide();

      // The checklist in her own chat says it too, and leads to where she asks someone else.
      const mine = () => document.querySelector(".todo .todo-help")?.textContent;
      await amy.show();
      await until(() => mine()?.includes("Ben can't do this"));
      await press("Ask someone else to do this: Book the hall");
      await until(() => line().includes("Ben can't do this") && row().includes("1 step needs someone else"));
      expect(inbox("usr_amy")).toHaveLength(1);
      await amyAsks("usr_cy", "Cy");
      await until(() => inbox("usr_amy").length === 0 && inbox("usr_cy").length === 1);
      await amy.hide();
      await amy.show();
      await until(() => mine()?.includes("You asked Cy"));
      expect(button("Tell my agent that Cy is on this: Book the hall")).toBeUndefined();
      await opens();
      await until(() => button("Take back: Book the hall", pane())?.disabled === false);
      await press("Take back: Book the hall", pane());
      await until(() => team.held(WANTS_ROOM).length === 0);
    });

    it("does not come back with the question whom to ask once a teammate took the line on and gave it back", async () => {
      await shareWith();
      await opens();
      await until(() => button(ask, pane())?.disabled === false);
      await press(ask, pane());
      await until(() => dialog()?.querySelector("select"));
      const id = partId(list()[0]?.id ?? "", "Book the hall");
      await act(() => team.put(PARTS_ROOM, id, { v: 1, id, by: { id: "usr_ben", name: "Ben" }, at: Date.now(), is: "on" }, "usr_ben"));
      await until(() => !dialog() && line().includes("Ben is on this"));
      await press("Clear", pane());
      await until(() => button(ask, pane()));
      await settle(4);
      expect(dialog()).toBeNull();
    });

    const doneNow = async (amy: Awaited<ReturnType<typeof shareWith>>, meanwhile?: () => void) => {
      const conv = amy.c.state.conv;
      if (!conv?.todo) throw new Error("no checklist");
      await amy.c.store.saveConversation({ ...structuredClone(conv), todo: conv.todo.map((t) => t.text === "Book the hall" ? { ...t, status: "done" } : t).concat({ ...structuredClone(conv.todo[0]), text: "Send the invites", status: "pending" } as never) } as never);
      await until(() => button("Update…", pane()));
      await press("Update…", pane());
      await until(() => dialog()?.textContent?.includes("Send the invites") && !button("Update shared chat", dialog())?.disabled);
      await act(async () => { button("Update shared chat", dialog())?.click(); meanwhile?.(); });
      await until(() => !dialog());
    };
    it("keeps who did a line when they say so while the update that has it done goes out", async () => {
      const amy = await shareWith();
      await opens();
      const id = partId(list()[0]?.id ?? "", "Book the hall"), says = (is: Part["is"]) => team.put(PARTS_ROOM, id, { v: 1, id, by: { id: "usr_ben", name: "Ben" }, at: Date.now(), is }, "usr_ben");
      await act(() => says("on"));
      await until(() => line().includes("Ben is on this"));
      await doneNow(amy, () => says("done"));
      await settle(10);
      expect(team.held(PARTS_ROOM)).toMatchObject([{ value: { is: "done" } }]);
    });
    it("asks nobody any more once an update has the line done", async () => {
      const amy = await shareWith();
      await opens();
      await amyAsks();
      await doneNow(amy);
      await until(() => team.held(WANTS_ROOM).length === 0);
    });

    it("has nobody on a line any more once an update has it done", async () => {
      const amy = await shareWith();
      await amy.hide();
      const ben = await agent(team.person("usr_ben", "Ben"));
      await opens();
      await until(() => button(take, pane())?.disabled === false);
      await press(take, pane());
      await until(() => row().includes("You are on 1 step"));
      await ben.hide();
      await amy.show();
      await opens();
      await until(() => line().includes("Ben is on this"));
      await doneNow(amy);
      await until(() => team.held(PARTS_ROOM).length === 0);
    });

    it("lets go of a line that was taken in the moment an update without it went out", async () => {
      const amy = await shareWith();
      await opens();
      await doneNow(amy);
      const chat = list()[0]?.id ?? "", put = (text: string, is: string) => { const id = partId(chat, text); team.put(PARTS_ROOM, id, { v: 1, id, by: { id: "usr_ben", name: "Ben" }, at: AT, is }, "usr_ben"); };
      put("Book the hall", "on");
      put("Send the invites", "on");
      put("Pick the day", "done");
      await amy.hide();
      await amy.show();
      await opens();
      await until(() => team.held(PARTS_ROOM).length === 2);
      await settle(20);
      expect(team.held(PARTS_ROOM).map((e) => e.id).sort()).toEqual([partId(chat, "Pick the day"), partId(chat, "Send the invites")].sort());
    });

    it("keeps the keyboard at the line once Ben is asked, and doesn't ask again by itself", async () => {
      await shareWith();
      await opens();
      await amyAsks();
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Take back: Book the hall");
      await press("Take back: Book the hall", pane());
      await until(() => button(ask, pane())?.disabled === false);
      // Ben takes it while she picks whom to ask, then gives it back.
      await press(ask, pane());
      await until(() => dialog()?.querySelector("select"));
      const id = partId(list()[0]?.id ?? "", "Book the hall");
      team.put(PARTS_ROOM, id, { v: 1, id, by: { id: "usr_ben", name: "Ben" }, at: AT, is: "on" }, "usr_ben");
      await until(() => !dialog() && line().includes("Ben is on this"));
      await press("Clear: Book the hall", pane());
      await until(() => button(ask, pane()));
      await settle(4);
      expect(dialog()).toBeNull();
    });

    it("calls Ben what the list of members does, whatever his Mini wrote", async () => {
      const amy = await shareWith();
      const id = partId(list()[0]?.id ?? "", "Book the hall");
      team.put(PARTS_ROOM, id, { v: 1, id, by: { id: "usr_ben", name: "Cy" }, at: AT, is: "on" }, "usr_ben");
      await opens();
      await until(() => line().includes("Ben is on this"));
      expect(amy.c.state.conv).toBeDefined();
    });

    it("says so when the names can't be read, and when there is nobody to ask", async () => {
      members = undefined;
      await shareWith();
      await opens();
      await until(() => button(ask, pane())?.disabled === false);
      await press(ask, pane());
      await until(() => dialog()?.textContent?.includes("The list of people can't be opened"));
      members = [{ userId: "usr_vi", name: "Vi", role: "viewer", email: "" }];
      await press("Try again", dialog());
      await until(() => dialog()?.textContent?.includes("Nobody to ask yet"));
      expect(button("Close", dialog())).toBeDefined();
    });
  });

  describe("with a plan and no checklist", () => {
    const TIDY = { id: "pl1", title: "Tidy the notes", summary: "", status: "draft", createdAt: AT, steps: [{ id: "a", text: "Read every note", status: "pending", files: ["secret/list.md"] }, { id: "b", text: "Delete the empty ones", status: "pending" }] };
    const amyPlans = (o = {}) => { const plan = { ...TIDY, ...o }; return agent(team.person("usr_amy", "Amy"), chatOf([...PLAN.items, said("u9", "Plan it"), answered("i9", "r9")], { activePlan: plan, lastRunId: "r9" } as never), [...RUNS, run("r9", "Here is the plan.", { plan } as never)]); };
    const planCard = () => document.querySelector<HTMLElement>(".plan-card");
    const opensAll = async () => { await pickMore("Shared chats"); await until(() => names().length === 1); await act(async () => { document.querySelector<HTMLElement>(".tc-row")?.click(); }); await until(() => pane()?.querySelectorAll(".tc-turn").length); };
    const benTakes = async () => {
      const ben = await agent(team.person("usr_ben", "Ben"));
      await opensAll();
      await until(() => button("I'll do this: Read every note", pane())?.disabled === false);
      expect(button("Start", pane())).toBeUndefined();
      await press("I'll do this: Read every note", pane());
      await until(() => team.held(PARTS_ROOM).length === 1);
      await ben.hide();
    };

    it("sends its steps when Amy leaves them ticked, and shows her on the plan who took one, without starting it", async () => {
      const amy = await amyPlans();
      await pickMore("Share with Design…");
      await until(() => dialog()?.querySelector(".tc-stands"));
      expect(dialog()?.querySelector("[aria-label='Where it stands']")?.textContent).toMatch(/The plan in this chat.*Read every note.*Delete the empty ones/);
      await press("Share chat", dialog());
      await until(() => !dialog());
      expect(JSON.stringify(team.everything())).not.toContain("secret");
      await amy.hide();
      await benTakes();
      await amy.show();
      await until(() => planCard()?.querySelector(".todo-help")?.textContent?.includes("Ben is on this"));
      expect(planCard()?.querySelectorAll(".todo-help")).toHaveLength(1);
      expect(planCard()?.textContent).toContain("Nothing changes until you start it. Start does every step, also what Ben took on.");
      const send = vi.spyOn(amy.c, "send");
      await press("Tell my agent that Ben is on this: Read every note", planCard());
      await until(() => document.querySelector<HTMLTextAreaElement>("#ag-input")?.value === "Ben is doing “Read every note”. Take that step out of the plan and show me the plan again. Don't start it yet.");
      expect(send).not.toHaveBeenCalled();
      expect(amy.c.state.conv?.activePlan?.status).toBe("draft");
    });

    it("keeps the steps back when Amy unticks them", async () => {
      await amyPlans();
      await pickMore("Share with Design…");
      await until(() => dialog()?.querySelector(".tc-stands"));
      await act(async () => { dialog()?.querySelector<HTMLInputElement>("[aria-label='Where it stands'] input")?.click(); });
      await press("Share chat", dialog());
      await until(() => !dialog());
      await opensAll();
      expect(pane()?.querySelector(".tc-stood")).toBeNull();
    });

    it("goes along with the answer that shows the plan, and with no other answer", async () => {
      await amyPlans();
      const more = async (n: number) => {
        const all = [...document.querySelectorAll<HTMLElement>(".ag-msg-more button")].filter((b) => b.getAttribute("aria-label") === "More actions for this answer");
        expect(all).toHaveLength(3);
        await act(async () => { all[n]?.click(); });
        await act(async () => { [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((m) => m.textContent?.includes("Share with Design"))?.click(); });
        await until(() => button("Share answer", dialog())?.disabled === false);
      };
      await more(0);
      expect(dialog()?.textContent).toContain("4 other messages and the plan stay with you.");
      await act(async () => { dialog()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      await until(() => !dialog());
      await more(2);
      expect(dialog()?.querySelector("[aria-label='Where it stands']")?.textContent).toContain("Read every note");
    });
  });

  /** Ben goes on with Amy's chat, writes in it and shares it back. */
  const benCarriesOn = async (link = true) => {
    const ben = await agent(team.person("usr_ben", "Ben"));
    await opens();
    await press("Continue in my own chat", pane());
    await until(() => ben.c.state.attachments.length === 1);
    await act(async () => { await ben.c.send("Book Wednesday then"); });
    await until(() => ben.c.state.conv?.items.length === 2 && Object.values(ben.c.state.runs).every((r) => r.status !== "running"));
    await pickMore("Share with Design…");
    await until(() => dialog()?.querySelector("[aria-label='What it continues']"));
    expect(dialog()?.querySelector("[aria-label='What it continues']")?.textContent).toContain("Continues “Launch plan”Shared by Amy");
    const tick = dialog()?.querySelector<HTMLInputElement>("[aria-label='What it continues'] input");
    expect(tick?.checked).toBe(true);
    if (!link) await act(() => { tick?.click(); });
    team.room(NEXT_ROOM).clock = Date.now() + 1000;
    await type(dialog()?.querySelector<HTMLInputElement>("input:not([type=checkbox])"), "Booking");
    await press("Share chat", dialog());
    await until(() => !dialog());
    return ben;
  };
  const row = (title: string) => [...document.querySelectorAll<HTMLElement>(".tc-row")].find((r) => r.querySelector("strong")?.textContent === title);

  it("shows Amy where it went once Ben shares his, and puts it back in her own chat without sending it", async () => {
    const amy = await shareWith();
    await amy.hide();
    const ben = await benCarriesOn();
    expect(team.held(NEXT_ROOM)).toMatchObject([{ by: "usr_ben", value: { after: list().find((c) => c.title === "Launch plan")?.id, id: list().find((c) => c.title === "Booking")?.id } }]);
    // Nothing of either chat is in it.
    expect(JSON.stringify(team.held(NEXT_ROOM))).not.toMatch(/Launch|Booking|Wednesday/);
    await ben.hide();

    await amy.show();
    await pickMore("Shared chats");
    await until(() => row("Launch plan")?.textContent?.includes("Continued by Ben"));
    await act(async () => { row("Launch plan")?.click(); });
    await until(() => pane()?.querySelector("[aria-label='Continued by']"));
    await press("Booking", pane());
    await until(() => button("Add to my chat", pane())?.disabled === false);
    // The link that was pressed is gone, so the keyboard goes with the chat it opened.
    expect(document.activeElement).toBe(pane());
    expect(pane()?.textContent).toContain("Continues a chat you shared: Launch plan");
    expect(button("Continue in a new chat", pane())).toBeDefined();
    const before = team.everything();
    await press("Add to my chat", pane());
    await until(() => !pane() && amy.c.state.attachments.length === 1);
    expect(amy.c.state.conv?.id).toBe("c1");
    expect(amy.c.state.attachments[0]).toMatchObject({ kind: "chat", label: "Booking", untrusted: true });
    expect(amy.c.state.attachments[0]?.text).toContain("Ben: Book Wednesday then");
    expect(team.everything()).toBe(before);
    expect((await amy.c.store.getConversation("c1"))?.items).toHaveLength(4);
  });

  it("says nothing of it when Ben unticks that, and forgets it when he stops sharing", async () => {
    const amy = await shareWith();
    await amy.hide();
    const ben = await benCarriesOn(false);
    expect(team.held(NEXT_ROOM)).toEqual([]);
    await pickMore("Shared chats");
    await until(() => row("Booking"));
    expect(row("Launch plan")?.textContent).not.toContain("Continued");
    await act(async () => { row("Booking")?.click(); });
    await until(() => button("Update…", pane())?.disabled === false);
    await press("Update…", pane());
    await until(() => dialog()?.querySelector("[aria-label='What it continues'] input"));
    const tick = dialog()?.querySelector<HTMLInputElement>("[aria-label='What it continues'] input");
    expect(tick?.checked).toBe(false);
    // Said later, with nothing else changed.
    await act(() => { tick?.click(); });
    await press("Update shared chat", dialog());
    await until(() => team.held(NEXT_ROOM).length === 1);
    await until(() => pane()?.textContent?.includes("Continues a chat from Amy: Launch plan"));
    await press("Stop sharing…", pane());
    await press("Stop sharing", dialog());
    await until(() => list().length === 1);
    await until(() => team.held(NEXT_ROOM).length === 0);
    expect(ben.c.state.conv?.items).toHaveLength(2);
  });
});

describe("whether a shared chat is being worked on", () => {
  const opens = async () => { await pickMore("Shared chats"); await until(() => names().length === 1); await act(async () => { document.querySelector<HTMLElement>(".tc-row")?.click(); }); await until(() => pane()?.querySelectorAll(".tc-turn").length === 4); };
  const toggle = () => document.querySelector<HTMLButtonElement>(`[role=switch][aria-label="Show when your agent is working"]`);
  const works = async (c: Controller, running: boolean) => { await act(async () => { const live = c.state.sessions.c1; (c as unknown as { set(p: object): void }).set({ sessions: { ...c.state.sessions, c1: { ...(live ?? { queue: [] }), running } } }); }); };

  it("is shown only once Amy turned it on, says no words of the chat, and stops when she turns it off", async () => {
    const amy = await amyShares(await agent(team.person("usr_amy", "Amy"), PLAN, RUNS));
    const ben = await agent(team.person("usr_ben", "Ben"));
    await works(amy.c, true);
    await new Promise((r) => setTimeout(r, 1400));
    expect(team.names()).not.toContain("chat-now");
    await works(amy.c, false);

    await ben.hide();
    await opens();
    await until(() => toggle()?.disabled === false);
    expect(toggle()?.getAttribute("aria-checked")).toBe("false");
    await act(async () => { toggle()?.click(); });
    await until(() => toggle()?.getAttribute("aria-checked") === "true");
    await works(amy.c, true);
    await until(() => team.held("chat-now").length === 1);
    const held = team.held("chat-now")[0]?.value as Record<string, unknown>;
    expect(Object.keys(held).sort()).toEqual(["at", "by", "id", "is", "v"]);
    expect(held.is).toBe("working");

    await ben.show();
    await amy.hide();
    await opens();
    await until(() => document.querySelector(".tc-row")?.textContent?.includes("Working"));
    expect(document.querySelector(".tc-head")?.textContent).toContain("1 working now");
    expect(pane()?.textContent).toContain("Amy's agent is working on this chat now");
    expect(toggle()).toBeNull();
    await ben.hide();

    await works(amy.c, false);
    await amy.show();
    await opens();
    await until(() => toggle()?.disabled === false);
    await act(async () => { toggle()?.click(); });
    await until(() => team.held("chat-now").length === 0);
  });
});

describe("suggesting a message", () => {
  const box = () => document.querySelector<HTMLTextAreaElement>("#ag-input");
  const opens = async () => { await pickMore("Shared chats"); await until(() => names().length === 1); await act(async () => { document.querySelector<HTMLElement>(".tc-row")?.click(); }); await until(() => pane()?.querySelectorAll(".tc-turn").length === 4); };
  const line = () => document.querySelector<HTMLElement>(".tc-tipline");
  const benSuggests = async (...texts: string[]) => {
    for (const text of texts) {
      await until(() => button("Suggest a message…", pane())?.disabled === false);
      await press("Suggest a message…", pane());
      const area = dialog()?.querySelector("textarea");
      await act(() => { if (!area) throw new Error("no box"); area.value = text; area.dispatchEvent(new Event("input", { bubbles: true })); });
      await until(() => button("Suggest", dialog())?.disabled === false);
      await press("Suggest", dialog());
      await until(() => !dialog());
    }
  };

  it("reaches Amy over her own message box, goes in after what she typed, and is not sent", async () => {
    const amy = await amyShares(await agent(team.person("usr_amy", "Amy"), PLAN, RUNS));
    expect(line()).toBeNull();
    await amy.hide();
    const ben = await agent(team.person("usr_ben", "Ben"));
    await opens();
    await benSuggests("Is Wednesday\ncheaper?", "Who books it?");
    expect(ben.toast).toHaveBeenCalledWith("Amy can see your suggestion");
    await until(() => pane()?.querySelectorAll(".tc-tip").length === 2);
    // Amy's Agent is closed, so her inbox has it, with nothing of the chat or of what Ben wrote.
    await until(() => inbox("usr_amy").length === 2);
    expect(inbox("usr_amy")[0]).toBe(`user:usr_ben in chats shared by Amy: @{user:usr_amy} Suggested a message for your chat.\nmini://open?app=dev.mini.agent&item=${list()[0]?.id}&ws=ws_1`);
    expect(net.everything()).not.toMatch(/Launch|Wednesday|books/);
    expect(inbox("usr_ben")).toEqual([]);
    expect(button("Use in my chat", pane())).toBeUndefined();
    expect(button("Dismiss", pane())).toBeUndefined();
    expect(button("Take back", pane())).toBeDefined();
    expect(ben.c.state.convs).toEqual([]);
    await ben.hide();

    await amy.show();
    await until(() => line());
    expect(line()?.textContent).toContain("Ben suggests: Is Wednesday cheaper?");
    expect(line()?.textContent).toContain("1 more");
    await type(box() as never, "First, thanks.");
    await press("Use", line());
    await until(() => box()?.value.includes("Wednesday"));
    expect(box()?.value).toBe("First, thanks.\n\nIs Wednesday\ncheaper?");
    expect((await amy.c.store.getConversation("c1"))?.items).toHaveLength(4);
    await until(() => line()?.textContent?.includes("Who books it?"));
    await press("Dismiss this suggestion", line());
    expect(inbox("usr_amy")).toHaveLength(2);
    await until(() => !line());
    await until(() => inbox("usr_amy").length === 0);
    await amy.hide();

    await ben.show();
    await opens();
    await until(() => pane()?.textContent?.includes("Amy used this just now"));
    expect(pane()?.querySelectorAll(".tc-tip")).toHaveLength(1);
  });

  it("stays when Amy can't be told in her inbox, and says so to Ben", async () => {
    const amy = await amyShares(await agent(team.person("usr_amy", "Amy"), PLAN, RUNS));
    await amy.hide();
    const ben = await agent(team.person("usr_ben", "Ben"));
    await opens();
    net.state.up = false;
    await benSuggests("Is Wednesday cheaper?");
    await until(() => ben.toast.mock.calls.length === 2);
    expect(ben.toast).toHaveBeenLastCalledWith("Amy wasn't told in their inbox. They see it when they open Agent.");
    expect(pane()?.querySelectorAll(".tc-tip")).toHaveLength(1);
  });

  it("waits on the shared chat's page too, and goes away with the chat", async () => {
    const amy = await amyShares(await agent(team.person("usr_amy", "Amy"), PLAN, RUNS));
    await amy.hide();
    const ben = await agent(team.person("usr_ben", "Ben"));
    await opens();
    await benSuggests("Is Wednesday cheaper?");
    await ben.hide();
    await amy.show();
    await opens();
    await until(() => document.querySelector(".tc-row .tc-mark")?.textContent === "1 suggestion");
    expect(button("Suggest a message…", pane())).toBeUndefined();
    await until(() => button("Use in my chat", pane()));
    await press("Use in my chat", pane());
    await until(() => !pane() && box()?.value === "Is Wednesday cheaper?");
    await opens();
    await press("Stop sharing…", pane());
    await press("Stop sharing", dialog());
    await until(() => team.names().length === 0);
  });

  it("keeps what Ben is writing when Amy stops sharing, and says that it can't be sent", async () => {
    const her = team.person("usr_amy", "Amy"), amy = await amyShares(await agent(her, PLAN, RUNS));
    await amy.hide();
    await agent(team.person("usr_ben", "Ben"));
    await opens();
    await until(() => button("Suggest a message…", pane())?.disabled === false);
    await press("Suggest a message…", pane());
    await writes("Is Wednesday cheaper?");
    await goes(her, CHATS_ROOM);
    await until(() => names().length === 0);
    expect(written()).toBe("Is Wednesday cheaper?");
    expect(dialog()?.textContent).toContain("This chat is no longer shared, so this can't be sent. Copy it if you want to keep it.");
    expect(button("Suggest", dialog())?.disabled).toBe(true);
    await press("Cancel", dialog());
    await until(() => !dialog() && pane()?.textContent?.includes("This chat is no longer shared"));
  });

  it("keeps what Ben says isn't right about an answer when Amy stops sharing", async () => {
    const her = team.person("usr_amy", "Amy"), amy = await amyShares(await agent(her, PLAN, RUNS));
    await amy.hide();
    await agent(team.person("usr_ben", "Ben"));
    await opens();
    await until(() => button("Not right…", pane())?.disabled === false);
    await press("Not right…", pane());
    await writes("Wednesday is.");
    await goes(her, CHATS_ROOM);
    await until(() => names().length === 0);
    expect(written()).toBe("Wednesday is.");
    expect(button("Add", dialog())?.disabled).toBe(true);
  });

  it("offers it to no one who may only look, and opens no room for a chat that isn't shared", async () => {
    const amy = await amyShares(await agent(team.person("usr_amy", "Amy"), PLAN, RUNS));
    await amy.hide();
    await agent(team.person("usr_vic", "Vic", "viewer"));
    await opens();
    expect(button("Suggest a message…", pane())).toBeUndefined();
    const cy = team.person("usr_cy", "Cy");
    await agent(cy, PLAN, RUNS);
    await settle();
    expect(cy.opened).toEqual([]);
  });
});

describe("what a team keeps at the top", () => {
  it("lets Ben put an older chat over the newer ones for everyone, and Amy take it off", async () => {
    const amy = await amyShares(await agent(team.person("usr_amy", "Amy"), PLAN, RUNS));
    await amy.c.store.saveConversation(chatOf([said("u-v", "The hall is booked")], { id: "c2", title: "Venue" }));
    await act(async () => { await amy.c.load(); await amy.c.open("c2"); });
    await amyShares(amy);
    await amy.hide();
    const heads = () => [...document.querySelectorAll(".tc-rows-head")].map((e) => e.textContent);
    const pin = () => button("Keep at the top for Design", pane());
    const ben = await agent(team.person("usr_ben", "Ben"));
    await pickMore("Shared chats");
    await until(() => names().join() === "Venue,Launch plan");
    expect(heads()).toEqual([]);
    await act(async () => { [...document.querySelectorAll<HTMLElement>(".tc-row")].at(-1)?.click(); });
    await until(() => pin()?.disabled === false);
    expect(pin()?.getAttribute("aria-pressed")).toBe("false");
    pin()?.focus();
    await act(async () => { pin()?.click(); });
    await until(() => names().join() === "Launch plan,Venue");
    expect(heads()).toEqual(["At the top", "Chats"]);
    expect(pane()?.textContent).toContain("kept at the top by you");
    expect(pin()?.getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(pin());
    await ben.hide();
    // Zoe can only look: she sees it there, and has nothing to press.
    const zoe = await agent(team.person("usr_zoe", "Zoe", "viewer"));
    await pickMore("Shared chats");
    await until(() => heads().length === 2);
    await act(async () => { document.querySelector<HTMLElement>(".tc-row")?.click(); });
    await until(() => pane()?.textContent?.includes("kept at the top by Ben"));
    expect(pin()).toBeUndefined();
    await zoe.hide();
    await amy.show();
    await pickMore("Shared chats");
    await until(() => heads().length === 2);
    await act(async () => { document.querySelector<HTMLElement>(".tc-row")?.click(); });
    await until(() => pin()?.disabled === false);
    await act(async () => { pin()?.click(); });
    await until(() => names().join() === "Venue,Launch plan");
    expect(heads()).toEqual([]);
    expect(list()).toHaveLength(2);
  });
});

describe("following a teammate's chat", () => {
  const follow = () => pane()?.querySelector<HTMLInputElement>('input[aria-label="Tell me when this is updated"], [role=switch][aria-label="Tell me when this is updated"]');
  const opens = async () => {
    await pickMore("Shared chats");
    await until(() => document.querySelector(".tc-row"));
    await act(async () => { document.querySelector<HTMLElement>(".tc-row")?.click(); });
    await until(() => pane()?.querySelector(".tc-turn"));
  };
  const updates = async (amy: Awaited<ReturnType<typeof agent>>, id: string, words: string) => {
    await amy.show();
    await act(async () => { await amy.c.open("c1"); });
    await amy.c.store.saveRun(run(`r-${id}`, words));
    const now = amy.c.state.conv;
    if (!now) throw new Error("no chat");
    await amy.c.store.saveConversation({ ...structuredClone(now), items: [...now.items, said(`u-${id}`, "And now?"), answered(`i-${id}`, `r-${id}`)] });
    await act(async () => { await amy.c.load(); await amy.c.open("c1"); });
    await pickMore("Share with Design…");
    await until(() => button("Update shared chat", dialog())?.disabled === false);
  };

  it("tells Ben in his inbox while his Agent is closed, Amy sees who is told, and it is read once he has seen it", async () => {
    const amy = await amyShares(await agent(team.person("usr_amy", "Amy"), PLAN, RUNS));
    await amy.hide();
    const ben = await agent(team.person("usr_ben", "Ben"));
    await opens();
    await until(() => follow()?.disabled === false);
    expect(pane()?.textContent).toContain("People in Design can see that you follow it.");
    await act(async () => { follow()?.click(); });
    await until(() => team.held(WATCH_ROOM).length === 1);
    await ben.hide();

    await updates(amy, "one", "Friday, then.");
    await until(() => dialog()?.textContent?.includes("Ben follows this, and is told in Mini's inbox when you change what is in it."));
    await press("Update shared chat", dialog());
    await until(() => !dialog());
    await until(() => inbox("usr_ben").length === 1);
    expect(inbox("usr_ben")[0]).toBe(`user:usr_amy in chats Ben follows: @{user:usr_ben} Updated a chat you follow.\nmini://open?app=dev.mini.agent&item=${list()[0]?.id}&ws=ws_1`);
    expect(net.everything()).not.toMatch(/Launch|Friday/);
    expect(inbox("usr_amy")).toEqual([]);
    // Another name is nothing to read.
    await pickMore("Share with Design…");
    await until(() => button("Update shared chat", dialog())?.disabled === false);
    await type(dialog()?.querySelector<HTMLInputElement>("input"), "Launch");
    await press("Update shared chat", dialog());
    await until(() => !dialog() && list()[0]?.version === 3);
    await settle(30);
    expect(inbox("usr_ben")).toHaveLength(1);
    await amy.hide();

    // The list alone doesn't count as having seen it, nor does a window nobody is at.
    await ben.show();
    await pickMore("Shared chats");
    await until(() => document.querySelector(".tc-row")?.textContent?.includes("Updated"));
    await settle(130);
    expect(inbox("usr_ben")).toHaveLength(1);
    // Nor on the next visit, when the list has no mark for it any more.
    await ben.hide();
    await ben.show();
    await pickMore("Shared chats");
    await until(() => document.querySelector(".tc-row"));
    await settle(130);
    expect(document.querySelector(".tc-row")?.textContent).not.toContain("Updated");
    expect(inbox("usr_ben")).toHaveLength(1);
    const there = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    await act(async () => { document.querySelector<HTMLElement>(".tc-row")?.click(); });
    await until(() => pane()?.textContent?.includes("Friday"));
    await settle(130);
    expect(inbox("usr_ben")).toHaveLength(1);
    await act(async () => { window.dispatchEvent(new Event("pointermove")); });
    await until(() => inbox("usr_ben").length === 0);
    there.mockRestore();

    // He stops following, and hears nothing of the next one.
    await until(() => follow()?.disabled === false);
    await act(async () => { follow()?.click(); });
    await until(() => team.held(WATCH_ROOM).length === 0);
    await ben.hide();
    await updates(amy, "two", "Or Monday.");
    expect(dialog()?.textContent).not.toContain("told in Mini's inbox");
    await press("Update shared chat", dialog());
    await until(() => !dialog());
    await settle(30);
    expect(inbox("usr_ben")).toEqual([]);
  // It opens the Agent five times.
  }, 20_000);

  it("tells the first 20 who asked, and says so to Amy and to whoever came later", async () => {
    const amy = await amyShares(await agent(team.person("usr_amy", "Amy"), PLAN, RUNS)), id = list()[0]?.id ?? "";
    await amy.hide();
    for (let i = 0; i < 20; i++) { const by = { id: `usr_f${i}`, name: `F${i}` }, at = watchId(id, by.id); team.put(WATCH_ROOM, at, { v: 1, id: at, by, at: AT }, by.id); }
    const ben = await agent(team.person("usr_ben", "Ben"));
    await opens();
    await until(() => follow()?.disabled === false);
    const late = "20 people who asked before you are told, and no more than that.";
    expect(pane()?.textContent).toContain(late);
    await act(async () => { follow()?.click(); });
    await until(() => team.held(WATCH_ROOM).length === 21);
    expect(pane()?.textContent).toContain(late);
    await ben.hide();
    await updates(amy, "one", "Friday, then.");
    await until(() => dialog()?.textContent?.includes("18 others follow this. The first 20 who asked are told in Mini's inbox when you change what is in it."));
    await press("Update shared chat", dialog());
    await until(() => !dialog());
    await until(() => inbox("usr_f19").length === 1);
    await settle(20);
    expect(inbox("usr_ben")).toEqual([]);
  });

  it("isn't offered on one's own chat, nor to someone who may only look, and goes when sharing stops", async () => {
    const amy = await amyShares(await agent(team.person("usr_amy", "Amy"), PLAN, RUNS));
    await opens();
    expect(follow()).toBeNull();
    await amy.hide();
    const zoe = await agent(team.person("usr_zoe", "Zoe", "viewer"));
    await opens();
    expect(follow()).toBeNull();
    await zoe.hide();
    const ben = await agent(team.person("usr_ben", "Ben"));
    await opens();
    await until(() => follow()?.disabled === false);
    await act(async () => { follow()?.click(); });
    await until(() => team.held(WATCH_ROOM).length === 1);
    await ben.hide();
    await amy.show();
    await opens();
    await until(() => button("Stop sharing…", pane())?.disabled === false);
    await press("Stop sharing…", pane());
    await press("Stop sharing", dialog());
    await until(() => !list().length && !team.held(WATCH_ROOM).length);
  });
});

describe("how far a team can read in the owner's own chat", () => {
  const line = () => document.querySelector<HTMLElement>(".tc-reach");
  const order = () => [...document.querySelectorAll<HTMLElement>("[data-item], .tc-reach")].map((e) => e.dataset.item ?? "line");
  const more = async (c: Controller) => {
    await c.store.saveRun(run("r3", "Friday, then."));
    const now = c.state.conv;
    if (!now) throw new Error("no chat");
    await c.store.saveConversation({ ...structuredClone(now), items: [...now.items, said("u3", "And Friday?"), answered("i3", "r3")] });
    await act(async () => { await c.load(); await c.open("c1"); });
  };

  it("stands under the last shared message once there is a newer one, and goes with the update or the share", async () => {
    const amy = await agent(team.person("usr_amy", "Amy"), PLAN, RUNS);
    await pickMore("Share with Design…");
    await until(() => dialog()?.querySelectorAll(".tc-choice input").length);
    await act(() => { [...(dialog()?.querySelectorAll<HTMLInputElement>(".tc-choice input") ?? [])].at(-2)?.click(); });
    await press("Share chat", dialog());
    await until(() => !dialog());
    await settle();
    expect(line()).toBeNull();
    const shown = document.querySelector("[data-item=i2]");
    await more(amy.c);
    await until(line);
    expect(order()).toEqual(["u1", "i1", "u2", "i2", "line", "u3", "i3"]);
    expect(document.querySelector("[data-item=i2]")).toBe(shown);
    expect(line()?.textContent).toBe("Shared with Design up to here, without one messageUpdate…");
    await press("Update…", line());
    await until(() => button("Update shared chat", dialog())?.disabled === false);
    await press("Update shared chat", dialog());
    await until(() => !dialog() && !line());
    expect(list()[0]?.version).toBe(2);
  });

  it("doesn't speak of the chat as shared when most of it stayed", async () => {
    const amy = await agent(team.person("usr_amy", "Amy"), PLAN, RUNS);
    await pickMore("Share with Design…");
    await until(() => dialog()?.querySelectorAll(".tc-choice input").length === 4);
    await act(() => { for (const box of [...(dialog()?.querySelectorAll<HTMLInputElement>(".tc-choice input") ?? [])].slice(1)) box.click(); });
    await press("Share chat", dialog());
    await until(() => !dialog());
    await more(amy.c);
    await until(line);
    expect(line()?.textContent).toBe("Only one message up to here is shared with DesignUpdate…");
  });

  it("is not there once the chat is no longer shared, whoever stopped it", async () => {
    const amy = await amyShares(await agent(team.person("usr_amy", "Amy"), PLAN, RUNS));
    await more(amy.c);
    await until(line);
    await amy.hide();
    const zed = await agent(team.person("usr_zed", "Zed", "admin"));
    await pickMore("Shared chats");
    await until(() => names().length === 1);
    await act(async () => { document.querySelector<HTMLElement>(".tc-row")?.click(); });
    await until(() => button("Stop sharing…", pane())?.disabled === false);
    await press("Stop sharing…", pane());
    await press("Stop sharing", dialog());
    await until(() => !names().length);
    await zed.hide();
    await amy.show();
    await settle();
    expect(line()).toBeNull();
  });
});

describe("one answer in a shared chat", () => {
  const box = () => document.querySelector<HTMLTextAreaElement>("#ag-input");
  const answer = () => pane()?.querySelector<HTMLElement>(".tc-turn.agent") ?? null;
  const opens = async () => { await pickMore("Shared chats"); await until(() => names().length === 1); await act(async () => { document.querySelector<HTMLElement>(".tc-row")?.click(); }); await until(() => pane()?.querySelectorAll(".tc-turn").length === 4); };

  it("goes in Ben's own new chat as a quote, with the shared chat, and nothing is sent", async () => {
    await (await amyShares(await agent(team.person("usr_amy", "Amy"), PLAN, RUNS))).hide();
    const { c } = await agent(team.person("usr_ben", "Ben")), send = vi.spyOn(c, "send");
    await opens();
    await press("Ask about this", answer());
    await until(() => box()?.value.startsWith("> "));
    expect(box()?.value.endsWith("\n\n")).toBe(true);
    expect(c.state.attachments).toMatchObject([{ kind: "chat", label: "Launch plan", untrusted: true }]);
    expect(c.state.conv).toBeUndefined();
    expect(send).not.toHaveBeenCalled();
  });

  it("can be copied by the one who shared it, who has the chat itself to ask in", async () => {
    await amyShares(await agent(team.person("usr_amy", "Amy"), PLAN, RUNS));
    await opens();
    expect(button("Copy", answer())).toBeDefined();
    expect(button("Ask about this", pane())).toBeUndefined();
  });
});

describe("typing what a teammate already shared a chat about", () => {
  const box = () => document.querySelector<HTMLTextAreaElement>("#ag-input");
  const line = () => document.querySelector<HTMLElement>("[aria-label='A chat your team shared']");
  const benStarts = async () => {
    await (await amyShares(await agent(team.person("usr_amy", "Amy"), PLAN, RUNS))).hide();
    const ben = team.person("usr_ben", "Ben");
    return { ben, ...await agent(ben) };
  };

  it("shows Ben the chat, tells no one what he typed, and adds it only when he presses", async () => {
    const { ben, c } = await benStarts();
    const before = JSON.stringify(team.everything());
    await type(box() as never, "Hello there");
    await settle();
    expect(line()).toBeNull();
    await type(box() as never, "What was the launch plan?");
    await until(line);
    expect(line()?.textContent).toContain("Amy shared “Launch plan”");
    expect(c.state.attachments).toEqual([]);
    expect(ben.opened.filter((n) => n !== ASKS_ROOM && n !== CHATS_ROOM && n !== WANTS_ROOM)).toEqual([]);
    await press("Add to this chat", line());
    await until(() => c.state.attachments.length === 1 && !line());
    expect(c.state.attachments[0]).toMatchObject({ kind: "chat", label: "Launch plan", untrusted: true });
    expect(box()?.value).toBe("What was the launch plan?");
    expect(c.state.conv).toBeUndefined();
    expect(JSON.stringify(team.everything())).toBe(before);
  });

  it("opens it in Shared chats, and what Ben typed is still there when he comes back", async () => {
    await benStarts();
    await type(box() as never, "Tell me the launch plan");
    await until(line);
    await act(async () => { line()?.querySelector<HTMLElement>(".tc-tipline-text")?.click(); });
    await until(() => pane()?.querySelectorAll(".tc-turn").length === 4);
    await pickMore("Shared chats");
    await until(() => box()?.value === "Tell me the launch plan");
  });

  it("stays away once Ben puts it away, in a chat that began, and in a personal workspace", async () => {
    const { ben, c } = await benStarts();
    const { kind, key } = ben.scope;
    await act(() => { ben.move({ kind: "personal", key: "personal:ws_1" }); });
    await type(box() as never, "What was the launch plan?");
    await settle(70);
    expect(line()).toBeNull();
    expect(ben.opened).toEqual([]);
    await act(() => { ben.move({ kind, key }); });
    await type(box() as never, "What was the launch plan again?");
    await until(line);
    await press("Don't show this chat here", line());
    expect(line()).toBeNull();
    await type(box() as never, "So what was the launch plan?");
    await settle(70);
    expect(line()).toBeNull();
    expect(c.state.attachments).toEqual([]);
  });
});

describe("what is new from the team, where a new chat starts", () => {
  const news = () => document.querySelector<HTMLElement>("[aria-label='New from Design']");
  const chips = () => [...(news()?.querySelectorAll<HTMLElement>("li button") ?? [])].map((b) => b.getAttribute("aria-label") ?? b.textContent);
  const amyHas = async () => { await (await amyShares(await agent(team.person("usr_amy", "Amy"), PLAN, RUNS))).hide(); };

  it("names what Amy shared, opens it on a press, and is gone once Ben has seen it", async () => {
    await amyHas();
    const ben = team.person("usr_ben", "Ben"), page = await agent(ben);
    expect(news()).toBeNull();
    const before = JSON.stringify(team.held(CHATS_ROOM));
    await until(news);
    expect(chips()).toEqual(["Amy shared “Launch plan”", "Put these away"]);
    expect(new Set(ben.opened)).toEqual(new Set([CHATS_ROOM, ASKS_ROOM, WANTS_ROOM]));
    expect(JSON.stringify(team.held(CHATS_ROOM))).toBe(before);
    expect(team.held(ASKS_ROOM)).toEqual([]);
    await act(async () => { news()?.querySelector<HTMLElement>("li button")?.click(); });
    await until(() => pane()?.querySelectorAll(".tc-turn").length === 4);
    await page.hide();
    await page.show();
    await settle(110);
    expect(news()).toBeNull();
  });

  it("stays away once put away, while Shared chats still says that it is new", async () => {
    await amyHas();
    const page = await agent(team.person("usr_ben", "Ben"));
    await until(news);
    await press("Put these away", news());
    expect(news()).toBeNull();
    expect(document.activeElement?.id).toBe("ag-input");
    await page.hide();
    await page.show();
    await settle(110);
    expect(news()).toBeNull();
    await pickMore("Shared chats");
    await until(() => document.querySelector(".tc-row")?.textContent?.includes("New"));
  });

  it("isn't there for Amy's own chat, in a chat that began, or in a personal workspace", async () => {
    await amyHas();
    const amy = await agent(team.person("usr_amy", "Amy"));
    await settle(110);
    expect(news()).toBeNull();
    await amy.hide();
    const ben = team.person("usr_ben", "Ben"), page = await agent(ben, PLAN, RUNS);
    await settle(110);
    expect(news()).toBeNull();
    expect(ben.opened).toEqual([]);
    await page.hide();
    const cy = team.person("usr_cy", "Cy"), { kind, key } = cy.scope;
    await agent(cy);
    await act(() => { cy.move({ kind: "personal", key: "personal:ws_1" }); });
    await settle(110);
    expect(news()).toBeNull();
    expect(cy.opened).toEqual([]);
    await act(() => { cy.move({ kind, key }); });
    await until(news);
  });

  it("is there for someone who can only look", async () => {
    await amyHas();
    await agent(team.person("usr_zoe", "Zoe", "viewer"));
    await until(news);
    expect(chips()[0]).toBe("Amy shared “Launch plan”");
  });
});

describe("team prompts", () => {
  const box = () => document.querySelector<HTMLTextAreaElement>("#ag-input");
  const prompts = () => team.held(PROMPTS_ROOM).map((e) => e.value as TeamPrompt);
  const inForm = async (name: string, text: string) => {
    await until(() => dialog()?.querySelector("textarea"));
    await type(dialog()?.querySelector("input"), name);
    await type(dialog()?.querySelector("textarea") as never, text);
  };
  const slashRows = () => [...document.querySelectorAll("[role=option]")].map((e) => e.textContent ?? "");
  const key = async (name: string) => { await act(() => { box()?.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); }); await settle(2); };
  async function amyKeeps(name = "Weekly update", text = "Write a weekly update.\nKeep it to five lines.") {
    await pickMore("Team prompts");
    await until(() => button("Share a prompt", dialog())?.disabled === false);
    await press("Share a prompt", dialog());
    await inForm(name, text);
    await until(() => button("Share prompt", dialog())?.disabled === false);
    await press("Share prompt", dialog());
    await until(() => dialog()?.querySelectorAll(".tc-tip").length);
  }

  it("lets Ben find one with /, and puts it in his message box without sending it", async () => {
    const amy = await agent(team.person("usr_amy", "Amy"));
    await amyKeeps();
    expect(amy.toast).toHaveBeenCalledWith("Shared “Weekly update” with Design");
    await amy.hide();
    const who = team.person("usr_ben", "Ben"), ben = await agent(who);
    const send = vi.spyOn(ben.c, "send");
    expect(who.opened).toEqual([]);
    await type(box() as never, "/week");
    await until(() => slashRows().some((r) => r.includes("weekly-update") && r.includes("Amy: Write a weekly update.")));
    await key("Enter");
    await until(() => box()?.value === "Write a weekly update.\nKeep it to five lines.");
    // The whole name typed, and with more after it, are the same: read first, then sent.
    await type(box() as never, "/weekly-update");
    await until(() => slashRows().length === 1);
    await key("Enter");
    await until(() => box()?.value === "Write a weekly update.\nKeep it to five lines.");
    await type(box() as never, "/weekly-update for the design team");
    await settle();
    await key("Enter");
    await until(() => box()?.value === "Write a weekly update.\nKeep it to five lines.\n\nfor the design team");
    expect(send).not.toHaveBeenCalled();
    expect(ben.c.state.conv).toBeUndefined();
  });

  it("is changed by the one who shared it, and taken down by them or an admin", async () => {
    const amy = await agent(team.person("usr_amy", "Amy"));
    await amyKeeps();
    await press("Change Weekly update", dialog());
    await inForm("Friday update", "Write it on Friday.");
    await press("Save changes", dialog());
    await until(() => prompts()[0]?.name === "Friday update");
    expect(prompts()).toHaveLength(1);
    await amy.hide();
    const ben = await agent(team.person("usr_ben", "Ben"));
    await pickMore("Team prompts");
    await until(() => button("Use Friday update", dialog()));
    expect(button("Change Friday update", dialog())).toBeUndefined();
    expect(button("Remove Friday update", dialog())).toBeUndefined();
    await type(box() as never, "Hello.");
    await press("Use Friday update", dialog());
    await until(() => !dialog() && box()?.value === "Hello.\n\nWrite it on Friday.");
    await ben.hide();
    await agent(team.person("usr_cy", "Cy", "admin"));
    await pickMore("Team prompts");
    await until(() => button("Remove Friday update", dialog()));
    expect(button("Change Friday update", dialog())).toBeUndefined();
    await press("Remove Friday update", dialog());
    expect(document.activeElement?.textContent).toBe("Keep it");
    await press("Keep it", dialog());
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Remove Friday update");
    await press("Remove Friday update", dialog());
    expect(prompts()).toHaveLength(1);
    await press("Remove for everyone", dialog());
    await until(() => prompts().length === 0);
    await until(() => dialog()?.textContent?.includes("No team prompts yet"));
  });

  it("starts from a message of hers, shows what goes, and keeps a password back", async () => {
    await agent(team.person("usr_amy", "Amy"), chatOf([said("u1", "Compare three venues for the launch, cheapest first"), answered("i1", "r1")]), RUNS);
    await act(async () => { document.querySelector<HTMLElement>(".ag-msg-more button")?.click(); });
    const share = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent?.startsWith("Share as a prompt…"));
    await until(share);
    await act(async () => { share()?.click(); });
    await until(() => dialog()?.querySelector("textarea"));
    expect(dialog()?.querySelector("textarea")?.value).toBe("Compare three venues for the launch, cheapest first");
    expect(dialog()?.querySelector("input")?.value).toBe("Compare three venues for the");
    expect(prompts()).toEqual([]);
    await inForm("Venues", "Log in with password: hunter2-Long-Secret-99 and compare");
    await until(() => button("Share prompt", dialog())?.disabled === false);
    await press("Share prompt", dialog());
    await until(() => dialog()?.textContent?.includes("password or key"));
    expect(prompts()).toEqual([]);
    await inForm("Venues", "Compare three venues");
    await press("Share prompt", dialog());
    await until(() => !dialog());
    expect(prompts()).toMatchObject([{ name: "Venues", text: "Compare three venues", by: { id: "usr_amy" } }]);
  });

  it("is read by a viewer, and is not there in a personal workspace", async () => {
    const amy = await agent(team.person("usr_amy", "Amy"));
    await amyKeeps();
    await amy.hide();
    const who = team.person("usr_vic", "Vic", "viewer"), vic = await agent(who, PLAN, RUNS);
    await pickMore("Team prompts");
    await until(() => button("Use Weekly update", dialog()));
    expect(button("Share a prompt", dialog())).toBeUndefined();
    await press("Close", dialog());
    await act(() => { who.move({ kind: "personal", key: "personal:ws_1" }); });
    who.opened.length = 0;
    await type(box() as never, "/week");
    await settle();
    expect(slashRows().some((r) => r.includes("weekly-update"))).toBe(false);
    expect(who.opened).toEqual([]);
    await vic.hide();
  });
});

describe("telling someone", () => {
  const people = (...all: [id: string, name: string, role?: string][]) => { members = all.map(([userId, name, role = "member"]) => ({ userId, name, role, email: `${userId}@x.test` })); };
  const chips = () => [...(dialog()?.querySelectorAll<HTMLButtonElement>('[aria-label="Who is told"] button') ?? [])];
  const pick = async (name: string) => { const chip = chips().find((b) => b.textContent === name); if (!chip) throw new Error(`no ${name}`); await act(async () => { chip.click(); }); };
  const opens = async () => {
    await pickMore("Shared chats");
    await until(() => document.querySelector(".tc-row"));
    await act(async () => { document.querySelector<HTMLElement>(".tc-row")?.click(); });
    await until(() => pane()?.querySelector(".tc-turn"));
  };
  beforeEach(() => { people(["usr_amy", "Amy"], ["usr_ben", "Ben"], ["usr_vi", "Vi", "viewer"], ["usr_cy", "Cy", "manager"]); });

  it("tells nobody of a shared chat by itself, and Ben in his inbox once Amy picks him, until he opens it", async () => {
    const amy = await agent(team.person("usr_amy", "Amy"), PLAN, RUNS);
    await pickMore("Share with Design…");
    await until(() => button("Share chat", dialog())?.disabled === false);
    expect(dialog()?.textContent).toContain("Nobody hears of it by itself.");
    await press("Tell someone…", dialog());
    // Not herself, and nobody who can only look.
    await until(() => chips().length);
    expect(chips().map((b) => b.textContent)).toEqual(["Ben", "Cy"]);
    expect(dialog()?.textContent).toContain("Everyone in Design can see whom you told.");
    await pick("Ben");
    await pick("Cy");
    await pick("Cy");
    expect(chips().map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
    expect(net.everything()).toBe("[]");
    await press("Share chat", dialog());
    await until(() => !dialog() && inbox("usr_ben").length === 1);
    expect(inbox("usr_ben")[0]).toBe(`user:usr_amy in chats for Ben: @{user:usr_ben} Wants you to see a shared chat.\nmini://open?app=dev.mini.agent&item=${list()[0]?.id}&ws=ws_1`);
    await until(() => amy.toast.mock.calls.some(([t]) => t === "Ben finds it in their inbox"));
    expect(inbox("usr_cy")).toEqual([]);
    expect(net.everything()).not.toMatch(/Launch|Tuesday/);
    await amy.hide();

    // Seeing the list isn't seeing the chat.
    const ben = await agent(team.person("usr_ben", "Ben"));
    await pickMore("Shared chats");
    await until(() => document.querySelector(".tc-row"));
    await settle(130);
    expect(inbox("usr_ben")).toHaveLength(1);
    await act(async () => { ben.link(list()[0]?.id ?? ""); });
    await until(() => pane()?.querySelector(".tc-turn"));
    await until(() => inbox("usr_ben").length === 0);
  }, 20_000);

  it("points Cy to a chat Amy shared, from the chat itself, and never lists whose it is", async () => {
    const amy = await amyShares(await agent(team.person("usr_amy", "Amy"), PLAN, RUNS));
    await amy.hide();
    const ben = await agent(team.person("usr_ben", "Ben"));
    await opens();
    await until(() => button("Tell someone…", pane())?.disabled === false);
    await press("Tell someone…", pane());
    await until(() => chips().length);
    expect(chips().map((b) => b.textContent)).toEqual(["Cy"]);
    expect(button("Tell", dialog())?.disabled).toBe(true);
    await pick("Cy");
    await press("Tell Cy", dialog());
    await until(() => !dialog() && inbox("usr_cy").length === 1);
    expect(inbox("usr_cy")[0]).toContain("user:usr_ben in chats for Cy: @{user:usr_cy} Wants you to see a shared chat.");
    expect(inbox("usr_amy")).toEqual([]);
    await ben.hide();
    // Someone who may only look is offered none of it.
    await agent(team.person("usr_vi", "Vi", "viewer"));
    await opens();
    expect(button("Tell someone…", pane())).toBeUndefined();
  }, 20_000);

  it("goes from his inbox once Amy stops sharing, also when he never opened it", async () => {
    const amy = await amyShares(await agent(team.person("usr_amy", "Amy"), PLAN, RUNS));
    await opens();
    await press("Tell someone…", pane());
    await until(() => chips().length);
    await pick("Ben");
    await press("Tell Ben", dialog());
    await until(() => inbox("usr_ben").length === 1);
    await press("Stop sharing…", pane());
    await press("Stop sharing", dialog());
    await until(() => !list().length);
    await amy.hide();
    await agent(team.person("usr_ben", "Ben"));
    await pickMore("Shared chats");
    await until(() => inbox("usr_ben").length === 0);
  }, 20_000);

  it("finds a name among many, stops at ten, and says so when the names can't be had", async () => {
    members = undefined;
    await amyShares(await agent(team.person("usr_amy", "Amy"), PLAN, RUNS));
    await opens();
    await press("Tell someone…", pane());
    await until(() => dialog()?.textContent?.includes("Mini couldn't get the names of the people in Design. Try again."));
    people(["usr_amy", "Amy"], ...Array.from({ length: 20 }, (_, i): [string, string] => [`usr_p${i}`, `Pat ${String(i).padStart(2, "0")}`]));
    await press("Try again", dialog());
    await until(() => chips().length === 12);
    expect(dialog()?.textContent).toContain("8 more. Type a name to find it.");
    for (let i = 0; i < 10; i++) await pick(`Pat 0${i}`);
    expect(dialog()?.textContent).toContain("10 people at most.");
    expect(chips().at(-1)?.disabled).toBe(true);
    await pick("Pat 09");
    await type(dialog()?.querySelector<HTMLInputElement>("input"), "pat 19");
    // Whoever is picked stays in sight.
    expect(chips().map((b) => b.textContent)).toEqual([...Array.from({ length: 9 }, (_, i) => `Pat 0${i}`), "Pat 19"]);
    await pick("Pat 19");
    expect(button("Tell 10 people", dialog())?.disabled).toBe(false);
    await type(dialog()?.querySelector<HTMLInputElement>("input"), "zed");
    expect(dialog()?.textContent).toContain("Nobody called “zed” can be told.");
  });
});

describe("asking the team what the agent asked", () => {
  const parent = Object.getOwnPropertyDescriptor(window, "parent");
  const posted = vi.fn();
  beforeEach(() => { posted.mockClear(); Object.defineProperty(window, "parent", { configurable: true, value: { postMessage: posted } }); });
  afterEach(() => { if (parent) Object.defineProperty(window, "parent", parent); });
  const told = () => posted.mock.calls.map(([m]) => m as { type?: string }).filter((m) => m.type?.startsWith("question.answer"));
  const step = (ask: object, o: object = {}) => ({ id: "st1", kind: "tool", action: "agent.ask_user.v1", virtual: "ask", title: "Which day?", status: "waiting", request: "req_1", startedAt: AT, ask, ...o });
  const waits = (ask: object, o: object = {}, r: object = {}) => run("r9", "", { status: "waiting", endedAt: undefined, steps: [step(ask, o)], segments: [{ type: "step", stepId: "st1" }], ...r } as never);
  const DAY = { prompt: "Which day suits the launch?", choices: [{ id: "tue", label: "Tuesday" }, { id: "wed", label: "Wednesday" }], allowText: true };
  const ASKED = chatOf([said("u1", "Plan the launch"), answered("i9", "r9")]);
  const card = () => document.querySelector<HTMLElement>(".ask-card");
  const asks = () => team.held(ASKS_ROOM).map((e) => e.value as { id: string; by: { id: string }; text?: string; closed?: number; picks?: number[] });
  /** A run saved as waiting is read back as cut short, so it waits as it does while its chat is open. */
  const asksNow = async (who: Person, r: Run) => { const v = await agent(who, ASKED, [r]); await act(async () => { v.c.set({ runs: { ...v.c.state.runs, r9: r } }); }); return v; };
  async function amyAsks(ask: object = DAY) {
    const amy = await asksNow(team.person("usr_amy", "Amy"), waits(ask));
    await until(() => button("Ask Design…", card()));
    await press("Ask Design…", card());
    await until(() => button("Ask", dialog())?.disabled === false);
    return amy;
  }
  async function benAnswers(say: (form: HTMLElement) => Promise<void>) {
    const ben = await agent(team.person("usr_ben", "Ben"));
    await pickMore("Shared chats");
    await until(() => document.querySelector(".tc-row"));
    expect(document.querySelector(".tc-row")?.textContent).toContain("Needs an answer");
    await act(async () => { document.querySelector<HTMLElement>(".tc-row")?.click(); });
    await until(() => pane()?.querySelector("form"));
    await say(pane() as HTMLElement);
    await press("Send answer", pane());
    await until(() => pane()?.textContent?.includes("You"));
    expect(ben.toast).toHaveBeenCalledWith("Amy can see your answer");
    await until(() => inbox("usr_amy").length === 1);
    expect(inbox("usr_amy")[0]).toMatch(/^user:usr_ben in questions from Amy: @\{user:usr_amy\} Answered your question\.\n/);
    expect(net.everything()).not.toMatch(/launch|Tuesday|Wednesday|Mornings/i);
    return ben;
  }

  it("tells Ben of the question where a new chat starts, until he has answered it", async () => {
    const amy = await amyAsks(), news = () => document.querySelector<HTMLElement>("[aria-label='New from Design']");
    await press("Ask", dialog());
    await until(() => asks().length === 1);
    await amy.hide();
    const ben = await agent(team.person("usr_ben", "Ben"));
    await until(news);
    expect(news()?.textContent).toContain("Amy asks: Which day suits the launch?");
    await act(async () => { news()?.querySelector<HTMLElement>("li button")?.click(); });
    await until(() => pane()?.querySelector("form"));
    await act(async () => { pane()?.querySelector<HTMLInputElement>("form input")?.click(); });
    await press("Send answer", pane());
    await until(() => asks().length === 2);
    await ben.hide();
    await ben.show();
    await settle(110);
    expect(news()).toBeNull();
    await ben.hide();
    // Someone who can only look can't answer, so nothing waits for them.
    await agent(team.person("usr_zoe", "Zoe", "viewer"));
    await settle(110);
    expect(news()).toBeNull();
  });

  it("shows an answer Ben sent from his other device in the form here, and leaves one he is writing alone", async () => {
    const amy = await amyAsks();
    await press("Ask", dialog());
    await until(() => asks().length === 1);
    await amy.hide();
    const ask = asks()[0]?.id ?? "";
    const reply = (at: number, picks: number[], text: string) => act(async () => { const id = "rabcdefghijklmnopq"; team.put(ASKS_ROOM, id, { v: 1, id, ask, by: { id: "usr_ben", name: "Ben" }, at, picks, text }, "usr_ben"); });
    await agent(team.person("usr_ben", "Ben"));
    await pickMore("Shared chats");
    await until(() => document.querySelector(".tc-row"));
    await act(async () => { document.querySelector<HTMLElement>(".tc-row")?.click(); });
    const area = () => pane()?.querySelector<HTMLTextAreaElement>("form textarea"), radio = () => [...(pane()?.querySelectorAll<HTMLInputElement>("form input") ?? [])].map((i) => i.checked);
    await until(area);
    await reply(AT + 1, [1], "Mornings suit support");
    await until(() => area()?.value === "Mornings suit support");
    expect(radio()).toEqual([false, true]);
    expect(button("Change answer", pane())?.disabled).toBe(true);
    await act(async () => { type(area() as never, "Or the week after"); });
    await reply(AT + 2, [0], "Tuesday then");
    await until(() => pane()?.textContent?.includes("Tuesday then"));
    expect(area()?.value).toBe("Or the week after");
  });

  it("tells the ones Amy picks, says on her card whom she told, and waits in Ben's inbox until he answers", async () => {
    members = [["usr_amy", "Amy", "member"], ["usr_ben", "Ben", "member"], ["usr_cy", "Cy", "member"]].map(([userId = "", name = "", role = ""]) => ({ userId, name, role, email: `${userId}@x.test` }));
    const amy = await amyAsks(), chip = (name: string) => [...(dialog()?.querySelectorAll<HTMLButtonElement>('[aria-label="Who is told"] button') ?? [])].find((b) => b.textContent === name);
    await press("Tell someone…", dialog());
    await until(() => chip("Ben"));
    await act(async () => { chip("Ben")?.click(); });
    await act(async () => { chip("Cy")?.click(); });
    await press("Ask", dialog());
    await until(() => card()?.textContent?.includes("Everyone in Design can answer this, and you told Ben and Cy. No one has yet."));
    await until(() => inbox("usr_ben").length === 1 && inbox("usr_cy").length === 1);
    expect(inbox("usr_ben")[0]).toBe(`user:usr_amy in questions for Ben: @{user:usr_ben} Would like you to answer a question.\nmini://open?app=dev.mini.agent&item=${asks()[0]?.id}&ws=ws_1`);
    expect(net.everything()).not.toMatch(/launch|Tuesday/i);
    // Whom she told is hers to see, and not in what the team shares.
    expect(team.everything()).not.toContain("told");
    await amy.hide();

    const ben = await agent(team.person("usr_ben", "Ben"));
    await act(async () => { ben.link(asks()[0]?.id ?? ""); });
    await until(() => pane()?.querySelector("form"));
    await settle(130);
    expect(inbox("usr_ben")).toHaveLength(1);
    await act(async () => { pane()?.querySelector<HTMLInputElement>("form input")?.click(); });
    await press("Send answer", pane());
    await until(() => inbox("usr_ben").length === 0);
    await ben.hide();

    // Once Amy has sent her answer the question is closed, so Cy has nothing left to do.
    await amy.show();
    await act(async () => { amy.c.set({ runs: { ...amy.c.state.runs, r9: waits(DAY, { status: "ok" }, { status: "running" }) } }); });
    await until(() => asks().some((a) => a.closed));
    await amy.hide();
    expect(inbox("usr_cy")).toHaveLength(1);
    await agent(team.person("usr_cy", "Cy"));
    await until(() => inbox("usr_cy").length === 0);
  }, 20_000);

  describe("about a plan", () => {
    const TIDY = { id: "pl1", title: "Tidy the notes", summary: "", status: "draft", createdAt: AT, steps: [{ id: "a", text: "Read every note", status: "pending", files: ["secret/list.md"] }, { id: "b", text: "Delete the empty ones", status: "pending" }] };
    const PLANNED = chatOf([said("u1", "Plan the launch"), answered("i9", "r9")], { activePlan: TIDY, lastRunId: "r9" } as never);
    const planCard = () => document.querySelector<HTMLElement>(".plan-card");
    async function amyPlans() {
      const amy = await agent(team.person("usr_amy", "Amy"), PLANNED, [run("r9", "Here is the plan.", { plan: TIDY } as never)]);
      await until(() => button("Ask Design…", planCard()));
      return amy;
    }
    async function amyAsksOf() {
      const amy = await amyPlans();
      await press("Ask Design…", planCard());
      await until(() => button("Ask", dialog())?.disabled === false);
      await press("Ask", dialog());
      await until(() => !dialog() && planCard()?.textContent?.includes("Everyone in Design can answer this."));
      return amy;
    }

    it("sends its steps and none of its files, and Ben's words only fill in what Amy can send back", async () => {
      const amy = await amyPlans();
      await press("Ask Design…", planCard());
      await until(() => button("Ask", dialog())?.disabled === false);
      expect(dialog()?.textContent).toContain("Only you can start the plan.");
      expect(asks()).toEqual([]);
      await press("Ask", dialog());
      await until(() => asks().length === 1);
      expect(asks()).toMatchObject([{ text: "Would you start this plan? Tidy the notes\n\n1. Read every note\n2. Delete the empty ones", choices: ["I'd start it", "I'd change something first"] }]);
      expect(team.everything()).not.toMatch(/Plan the launch|secret|"c1"|pl1|"r9"/);
      await amy.hide();
      const ben = await benAnswers(async (form) => {
        await act(async () => { form.querySelectorAll<HTMLInputElement>("input")[1]?.click(); });
        await act(async () => { const el = form.querySelector("textarea") as HTMLTextAreaElement; el.value = "Keep the ones\nfrom March"; el.dispatchEvent(new Event("input", { bubbles: true })); });
      });
      expect(pane()?.textContent).toContain("Their agent’s plan. Shared with Design");
      // Ben sees no way to start it.
      expect(button("Start", document.body)).toBeUndefined();
      await ben.hide();
      await amy.show();
      await until(() => planCard()?.textContent?.includes("Answered in Design. You decide whether to start."));
      expect(amy.c.state.conv?.activePlan?.status).toBe("draft");
      const send = vi.spyOn(amy.c, "send");
      await press("Use the answer from Ben", planCard());
      await until(() => planCard()?.querySelector("form input"));
      expect(planCard()?.querySelector<HTMLInputElement>("form input")?.value).toBe("Keep the ones from March");
      expect(send).not.toHaveBeenCalled();
      expect(amy.c.state.conv?.activePlan?.status).toBe("draft");
    });

    it("closes for the team when Amy starts the plan or leaves it", async () => {
      const amy = await amyAsksOf();
      expect(asks()[0]?.closed).toBeUndefined();
      await act(async () => { amy.c.set({ conv: { ...amy.c.state.conv, activePlan: { ...TIDY, status: "dropped" } } as never }); });
      await until(() => asks()[0]?.closed !== undefined);
      expect(button("Ask Design…", planCard())).toBeUndefined();
    });

    it("can be asked again after Amy changes the steps, which closes the older question", async () => {
      const amy = await amyAsksOf();
      expect(button("Ask Design…", planCard())).toBeUndefined();
      await act(async () => { amy.c.set({ conv: { ...amy.c.state.conv, activePlan: { ...TIDY, steps: TIDY.steps.slice(0, 1) } } as never }); });
      await until(() => planCard()?.textContent?.includes("You changed the plan after you asked."));
      await press("Ask Design…", planCard());
      await until(() => button("Ask", dialog())?.disabled === false);
      await press("Ask", dialog());
      await until(() => asks().length === 2 && asks().filter((a) => a.closed === undefined).length === 1);
      expect(asks().find((a) => a.closed === undefined)?.text).not.toContain("Delete");
      await until(() => !planCard()?.textContent?.includes("You changed the plan"));
    });

    it("is not offered to someone who can only look", async () => {
      await agent(team.person("usr_zoe", "Zoe", "viewer"), PLANNED, [run("r9", "Here is the plan.", { plan: TIDY } as never)]);
      await until(planCard);
      await settle(110);
      expect(button("Start", planCard())).toBeDefined();
      expect(button("Ask Design…", planCard())).toBeUndefined();
    });
  });

  it("goes out only when Amy says so, and Ben's answer waits on her card until she sends it", async () => {
    const amy = await amyAsks();
    expect(dialog()?.textContent).toContain("TuesdayWednesday");
    expect(dialog()?.textContent).toContain("Your agent gets no answer until you send one.");
    expect(asks()).toEqual([]);
    await press("Ask", dialog());
    await until(() => !dialog() && card()?.textContent?.includes("Everyone in Design can answer this. No one has yet."));
    expect(asks()).toMatchObject([{ text: "Which day suits the launch?", choices: ["Tuesday", "Wednesday"], by: { id: "usr_amy" } }]);
    // Nothing of the chat goes with it.
    expect(team.everything()).not.toMatch(/Plan the launch|"c1"|st1|req_1/);
    expect(amy.shared.show).toHaveBeenLastCalledWith({ key: asks()[0]?.id, title: "Which day suits the launch?" });
    await press("Ask one person…", card());
    expect(amy.shared.handOver).toHaveBeenCalledTimes(1);
    await amy.hide();

    const ben = await benAnswers(async (form) => {
      await act(async () => { form.querySelectorAll<HTMLInputElement>("input[type=radio]")[1]?.click(); });
      await type(form.querySelector("textarea") as never, "Mornings only");
    });
    expect(document.querySelector(".tc-row")?.textContent).toContain("You answered");
    expect(button("Change answer", pane())?.disabled).toBe(true);
    await ben.hide();
    const there = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    await amy.show();
    await until(() => card()?.textContent?.includes("Wednesday. Mornings only"));
    // The answer is on a screen nobody looks at, so it waits in her inbox until she is there.
    await settle(130);
    expect(inbox("usr_amy")).toHaveLength(1);
    await act(async () => { window.dispatchEvent(new Event("pointermove")); });
    await until(() => inbox("usr_amy").length === 0);
    there.mockRestore();
    expect(told()).toEqual([]);
    await press("Use the answer from Ben", card());
    expect(card()?.querySelector<HTMLInputElement>("input")?.value).toBe("Wednesday. Mornings only");
    expect(told()).toEqual([]);
    // Answered by her, it is closed for everyone.
    await act(async () => { amy.c.set({ runs: { ...amy.c.state.runs, r9: waits(DAY, { status: "ok" }, { status: "running" }) } }); });
    await until(() => asks().some((a) => a.closed));
  });

  it("fills in one of several questions, and is not offered for a sign-in, a private chat or to a viewer", async () => {
    const TWO = { prompt: "Two things", allowText: true, questions: [{ id: "day", prompt: "Which day?", choices: DAY.choices }, { id: "who", prompt: "Who comes?", allowText: true }] };
    const amy = await amyAsks(TWO);
    await act(async () => { dialog()?.querySelectorAll<HTMLInputElement>("input[type=radio]")[1]?.click(); });
    expect(dialog()?.querySelector("textarea")?.value).toBe("Who comes?");
    await press("Ask", dialog());
    await until(() => card()?.textContent?.includes("No one has yet"));
    expect(button("Ask Design…", card())).toBeDefined();
    await amy.hide();
    const ben = await benAnswers(async (form) => { await type(form.querySelector("textarea") as never, "Cy and Dee"); });
    await ben.hide();
    await amy.show();
    await until(() => button("Use the answer from Ben", card()));
    await press("Use the answer from Ben", card());
    expect(card()?.querySelector<HTMLInputElement>("input:not([type=radio])")?.value).toBe("Cy and Dee");
    expect(card()?.textContent).toContain("1 of 2 answered");
    expect(told()).toEqual([]);
    await amy.hide();

    const none = async (who: Person, ask: object, r: object = {}) => { const v = await asksNow(who, waits(ask, {}, r)); await until(card); expect(button("Ask Design…")).toBeUndefined(); await v.hide(); };
    await none(team.person("usr_cy", "Cy"), { prompt: "Sign in, then press Done", waitFor: { kind: "sign-in" } });
    await none(team.person("usr_dee", "Dee"), DAY, { context: { incognito: true } });
    await none(team.person("usr_eve", "Eve", "viewer"), DAY);
  });

  it("keeps an answer that came too late over the message box", async () => {
    const amy = await amyAsks();
    await press("Ask", dialog());
    await until(() => asks().length === 1);
    await act(async () => { amy.c.set({ runs: { ...amy.c.state.runs, r9: waits(DAY, { status: "error" }, { status: "done", endedAt: AT }) } }); });
    const id = asks()[0]?.id ?? "";
    await act(async () => { team.put(ASKS_ROOM, `r${"b".repeat(24)}`, { v: 1, id: `r${"b".repeat(24)}`, ask: id, by: { id: "usr_ben", name: "Ben" }, at: Date.now(), picks: [1] }, "usr_ben"); });
    const line = () => document.querySelector<HTMLElement>(".tc-tipline");
    await until(() => line()?.textContent?.includes("Ben answered: Wednesday"));
    await press("Use", line());
    await until(() => document.querySelector<HTMLTextAreaElement>("#ag-input")?.value === "Wednesday" && !line()?.textContent?.includes("answered: "));
    expect(asks().find((a) => a.id === id)?.closed).toBeGreaterThan(0);
    // Whether she says how it ended is up to her.
    await until(() => line()?.textContent?.includes("Tell Ben how this ended?"));
    await press("Don't say how it ended", line());
    await until(() => !line());
    expect(asks()).toHaveLength(2);
  });

  it("keeps the answer Ben is writing when Amy closes the question or takes it down", async () => {
    const amy = await amyAsks();
    await press("Ask", dialog());
    await until(() => asks().length === 1);
    await amy.hide();
    await agent(team.person("usr_ben", "Ben"));
    await pickMore("Shared chats");
    await until(() => document.querySelector(".tc-row"));
    await act(async () => { document.querySelector<HTMLElement>(".tc-row")?.click(); });
    await until(() => pane()?.querySelector("form textarea"));
    await writes("Mornings are quieter.", pane());
    const her = team.person("usr_amy", "Amy"), kept = "This wasn't sent. Copy it if you want to keep it.";
    await elsewhere(her, ASKS_ROOM, (room) => room.batch(room.entries().map((e) => ({ op: "set", id: e.id, value: { ...(e.value as object), closed: Date.now() } }))));
    await until(() => !pane()?.querySelector("form"));
    expect(pane()?.textContent).toContain(kept);
    expect(pane()?.textContent).toContain("Mornings are quieter.");
    await goes(her, ASKS_ROOM);
    await until(() => pane()?.textContent?.includes("This question is no longer there"));
    expect(pane()?.textContent).toContain(kept);
    expect(pane()?.textContent).toContain("Mornings are quieter.");
  });

  it("tells those who answered how it ended, only when Amy says so and in the words she picks", async () => {
    const amy = await amyAsks(), line = () => document.querySelector<HTMLElement>(".tc-tipline");
    await press("Ask", dialog());
    await until(() => asks().length === 1);
    const id = asks()[0]?.id ?? "", r = (c: string) => `r${c.repeat(24)}`;
    const says = (c: string, by: { id: string; name: string }, o: object) => act(async () => { team.put(ASKS_ROOM, r(c), { v: 1, id: r(c), ask: id, by, at: Date.now(), ...o }, by.id); });
    await says("b", { id: "usr_ben", name: "Ben" }, { picks: [1], text: "Mornings only" });
    await says("c", { id: "usr_cy", name: "Cy" }, { picks: [0] });
    await until(() => button("Use the answer from Ben", card()));
    await press("Use the answer from Ben", card());
    expect(line()).toBeNull();
    await act(async () => { amy.c.set({ runs: { ...amy.c.state.runs, r9: waits(DAY, { status: "ok" }, { status: "running" }) } }); });
    await until(() => line()?.textContent?.includes("Tell Ben and Cy how this ended? Which day suits the launch?"));
    expect(asks()).toHaveLength(3);
    await press("Tell them…", line());
    const box = (name: string) => [...dialog()?.querySelectorAll<HTMLLabelElement>("label") ?? []].find((l) => l.textContent?.startsWith(name))?.querySelector("input");
    // The answer she used is ticked, and she can change that.
    expect([box("Ben: Wednesday. Mornings only")?.checked, box("Cy: Tuesday")?.checked, box("None of these")?.checked]).toEqual([true, false, false]);
    await act(async () => { box("None of these")?.click(); });
    expect(box("Ben")?.checked).toBe(false);
    await act(async () => { box("Ben")?.click(); });
    expect(box("None of these")?.checked).toBe(false);
    await type(dialog()?.querySelector("textarea") as never, "We start at nine");
    expect(dialog()?.textContent).toContain("Ben and Cy are told in their inboxes. Everyone in Design can read this for a week");
    expect(inbox("usr_ben")).toEqual([]);
    await press("Tell them", dialog());
    await until(() => !dialog() && !line());
    expect(asks().at(-1)).toMatchObject({ ask: id, by: { id: "usr_amy" }, used: [r("b")], text: "We start at nine" });
    await until(() => inbox("usr_ben").length === 1 && inbox("usr_cy").length === 1);
    expect(inbox("usr_ben")[0]).toBe(`user:usr_amy in questions for Ben: @{user:usr_ben} Says how a question you answered ended.\nmini://open?app=dev.mini.agent&item=${id}&ws=ws_1`);
    expect(net.everything()).not.toMatch(/launch|Wednesday|nine/i);
    expect(team.everything()).not.toMatch(/Plan the launch|"c1"|st1|req_1/);
    // She can put it another way, which nobody is told of again.
    await act(async () => { amy.link(id); });
    await until(() => pane()?.textContent?.includes("You went with the answer from Ben."));
    await press("Change how it ended…", pane());
    await type(dialog()?.querySelector("textarea") as never, "We start at ten");
    await press("Change it", dialog());
    await until(() => !dialog() && pane()?.textContent?.includes("We start at ten"));
    expect(asks()).toHaveLength(4);
    await amy.hide();

    const ben = await agent(team.person("usr_ben", "Ben"));
    await pickMore("Shared chats");
    await until(() => document.querySelector(".tc-row"));
    expect(document.querySelector(".tc-row")?.textContent).toContain("Went with your answer");
    await settle(130);
    expect(inbox("usr_ben")).toHaveLength(1);
    await act(async () => { document.querySelector<HTMLElement>(".tc-row")?.click(); });
    await until(() => pane()?.textContent?.includes("Amy went with your answer."));
    expect(pane()?.textContent).toContain("We start at ten");
    expect(button("Change how it ended…", pane())).toBeUndefined();
    await until(() => inbox("usr_ben").length === 0);
    await ben.hide();
  }, 20_000);

  it("is taken down by Amy with its answers, and says so to a reader", async () => {
    const amy = await amyAsks();
    await press("Ask", dialog());
    await until(() => button("Open in Shared chats", card()));
    await press("Open in Shared chats", card());
    await until(() => pane()?.textContent?.includes("Your question"));
    expect(pane()?.textContent).toContain("No one has answered yet.");
    const id = asks()[0]?.id;
    await press("Remove…", pane());
    await press("Remove", dialog());
    await until(() => pane()?.textContent?.includes("This question is no longer there"));
    expect(amy.shared.gone.mock.calls).toEqual([[id]]);
    expect(asks()).toEqual([]);
    expect(amy.toast).toHaveBeenCalledWith("Removed the question");
  });
});

describe("shared chats", () => {
  it("lets Ben read it, with nothing in it he could act on by accident, and tells Mini which one is open", async () => {
    const amy = await amyShares(await agent(team.person("usr_amy", "Amy"), PLAN, RUNS));
    await amy.hide();
    const ben = await agent(team.person("usr_ben", "Ben"));
    await pickMore("Shared chats");
    await until(() => names().length === 1);
    expect(document.querySelector(".tc-row")?.textContent).toContain("Amy");
    expect(document.querySelector(".tc-row .tc-mark")?.textContent).toBe("New");
    expect(ben.shared.show).not.toHaveBeenCalledWith(expect.objectContaining({ key: expect.anything() }));
    await act(async () => { document.querySelector<HTMLElement>(".tc-row")?.click(); });
    await until(() => pane()?.querySelectorAll(".tc-turn").length === 4);
    expect(pane()?.textContent).toContain("Shared by Amy");
    expect(document.querySelector(".tc-row .tc-mark")).toBeNull();
    expect(pane()?.querySelector(".tc-turn.agent strong + *, .tc-turn.agent h1, .tc-turn.agent h2, .tc-turn.agent h3")).not.toBeNull();
    expect(ben.shared.show).toHaveBeenLastCalledWith({ key: list()[0]?.id, title: "Launch plan" });
    for (const gone of ["Update…", "Stop sharing…", "Open my chat"]) expect(button(gone, pane())).toBeUndefined();
    await press("Discuss (2)", pane());
    expect(ben.shared.discuss).toHaveBeenCalled();
    // Reading left nothing of it on his device, and leaving the page tells Mini so.
    expect((await ben.c.mini.kv.list("")).filter((k: string) => k.includes("chat-copy-"))).toEqual([]);
    await pickMore("Shared chats");
    expect(ben.shared.show).toHaveBeenLastCalledWith(null);
  });

  it("finds words inside the messages, opens the chat where they are, and leaves its mark until it is read", async () => {
    const amy = await agent(team.person("usr_amy", "Amy"));
    const topics: [string, string][] = [["Hall for the offsite", "The **hall** by the lake is free on Tuesday."], ["Price page", "Three plans, billed yearly."], ["Support notes", "Nothing on halls."], ["Launch plan", "Send the notes by 7:30."]];
    for (const [i, [title, answer]] of topics.entries()) {
      const id = `t${i}`;
      await amy.c.store.saveRun(run(`rt${i}`, answer, { conversationId: id }));
      await amy.c.store.saveConversation(chatOf([said(`ut${i}`, "What do we know?"), answered(`it${i}`, `rt${i}`)], { id, title }));
      await act(async () => { await amy.c.open(id); });
      await pickMore("Share with Design…");
      await until(() => button("Share chat", dialog())?.disabled === false);
      await press("Share chat", dialog());
      await until(() => !dialog() && list().length === i + 1);
    }
    await amy.hide();
    const reader = team.person("usr_ben", "Ben"), ben = await agent(reader);
    await pickMore("Shared chats");
    await until(() => names().length === 4);
    const box = () => document.querySelector<HTMLInputElement>(".tc-side input"), heads = () => [...document.querySelectorAll(".tc-rows-head")].map((e) => e.textContent), says = () => document.querySelector(".tc-side [role=status]")?.textContent;
    // Nothing is read until something is typed.
    expect(reader.opened.filter((n) => n.startsWith("chat-copy-"))).toEqual([]);
    await type(box(), "hall");
    expect(names()).toEqual(["Hall for the offsite"]);
    await until(() => names().length === 2);
    expect(names()).toEqual(["Hall for the offsite", "Support notes"]);
    expect(heads()).toEqual(["Chats", "In messages"]);
    expect(document.querySelector(".tc-row-hit")?.textContent).toBe("Nothing on halls.");
    expect(document.querySelector(".tc-row-hit mark")?.textContent).toBe("hall");
    // Looking through a chat is not reading it.
    expect([...document.querySelectorAll(".tc-row .tc-mark")].map((e) => e.textContent)).toEqual(["New", "New"]);
    expect((await ben.c.mini.kv.list("")).filter((k: string) => k.includes("chat-copy-"))).toEqual([]);
    await act(() => { box()?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    expect(document.activeElement?.querySelector("strong")?.textContent).toBe("Hall for the offsite");
    await type(box(), "yearly billed");
    await until(() => names().join() === "Price page");
    await act(async () => { document.querySelector<HTMLElement>(".tc-row")?.click(); });
    await until(() => pane()?.querySelector(".tc-turn.found"));
    expect(pane()?.querySelectorAll(".tc-turn.found")).toHaveLength(1);
    expect(pane()?.querySelector(".tc-turn.found")?.textContent).toMatch(/Agent.*Found here.*Three plans, billed yearly\./);
    await type(box(), "nowhere at all");
    await until(() => says() === "No shared chat matches “nowhere at all”.");
    expect(pane()?.querySelector(".tc-turn.found")).toBeNull();
    await act(() => { box()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(names()).toHaveLength(4);
    expect(says()).toBe("");
  });

  it("catches Ben up on everything new at once, in a new chat of his own that he sends himself", async () => {
    const amy = await amyShares(await agent(team.person("usr_amy", "Amy"), PLAN, RUNS));
    const more = async (id: string, title: string, words: string) => {
      await amy.c.store.saveConversation(chatOf([said(`u-${id}`, words)], { id, title }));
      await amy.c.load();
      await act(async () => { await amy.c.open(id); });
      await amyShares(amy);
    };
    // Amy's own are never news to her.
    await pickMore("Shared chats");
    await until(() => names().length === 1);
    expect(document.querySelector(".tc-catch")).toBeNull();
    await more("c2", "Venue", "The hall is booked for Tuesday");
    await amy.hide();
    const ben = await agent(team.person("usr_ben", "Ben"), chatOf([said("u9", "My own chat")], { id: "b1", title: "Mine" }));
    await pickMore("Shared chats");
    await until(() => button("Catch up on 2 new chats"));
    const before = JSON.stringify(team.everything());
    await press("Catch up on 2 new chats");
    await until(() => !document.querySelector(".tc-page") && document.querySelector("#ag-input"));
    expect(ben.c.state.conv).toBeUndefined();
    expect(ben.c.state.attachments).toMatchObject([{ kind: "chat", label: "Venue", untrusted: true }, { kind: "chat", label: "Launch plan", untrusted: true }]);
    expect(ben.c.state.attachments[0]?.text).toContain("The hall is booked for Tuesday");
    expect(document.querySelector("#ag-input")?.textContent || document.querySelector<HTMLTextAreaElement>("#ag-input")?.value).toMatch(/^Catch me up on these chats my team shared/);
    expect(JSON.stringify(team.everything())).toBe(before);
    expect((await ben.c.store.getConversation("b1"))?.items).toHaveLength(1);
    // They have been read, so there is nothing to catch up on.
    await pickMore("Shared chats");
    await until(() => names().length === 2);
    expect(document.querySelector(".tc-catch")).toBeNull();
  });

  it("offers Amy an update with only the new messages marked, and Ben sees the new words", async () => {
    const who = team.person("usr_amy", "Amy"), amy = await amyShares(await agent(who, PLAN, RUNS));
    const longer = chatOf([...PLAN.items, said("u3", "And the price?")], { updatedAt: AT + 5 });
    const held = await amy.c.store.getConversation("c1");
    await amy.c.store.saveConversation({ ...(held as Conversation), items: longer.items });
    await pickMore("Shared chats");
    await until(() => names().length === 1);
    await act(async () => { document.querySelector<HTMLElement>(".tc-row")?.click(); });
    await until(() => pane()?.textContent?.includes("1 newer message"));
    await press("Update…", pane());
    await until(() => dialog()?.querySelectorAll(".tc-choice").length === 5);
    expect(dialog()?.textContent).toContain("Update shared chat");
    expect([...(dialog()?.querySelectorAll(".tc-choice") ?? [])].map((e) => !!e.querySelector(".tc-mark"))).toEqual([false, false, false, false, true]);
    // The device notes what went only after the team has it.
    const put = who.kv.set.bind(who.kv);
    who.kv.set = async (...a: Parameters<typeof put>) => { await new Promise((done) => setTimeout(done, 60)); return put(...a); };
    await press("Update shared chat", dialog());
    await until(() => !dialog() && pane()?.textContent?.includes("And the price?"));
    expect(list()).toMatchObject([{ version: 2, turns: 5 }]);
    await until(() => !pane()?.textContent?.includes("newer message"));
  });

  it("shows Ben which messages came since he read it, and nothing of the kind the next time", async () => {
    const amy = await amyShares(await agent(team.person("usr_amy", "Amy"), PLAN, RUNS));
    await amy.hide();
    const ben = await agent(team.person("usr_ben", "Ben"));
    const id = list()[0]?.id ?? "", since = () => pane()?.querySelector(".tc-since");
    await act(() => { ben.link(id); });
    await until(() => pane()?.querySelectorAll(".tc-turn").length === 4);
    expect(since()).toBeNull();
    await ben.hide();
    await amy.show();
    const held = await amy.c.store.getConversation("c1");
    await amy.c.store.saveConversation({ ...(held as Conversation), items: [...PLAN.items, said("u3", "And the price?"), said("u4", "Is it 12?")] });
    await act(() => { amy.link(id); });
    await until(() => button("Update…", pane()));
    await press("Update…", pane());
    await until(() => button("Update shared chat", dialog()) && !button("Update shared chat", dialog())?.disabled);
    await press("Update shared chat", dialog());
    await until(() => pane()?.textContent?.includes("Is it 12?"));
    // Her own messages are no news to Amy.
    expect(since()).toBeNull();
    await amy.hide();
    await ben.show();
    await act(() => { ben.link(id); });
    await until(() => since());
    expect(since()?.nextElementSibling?.textContent).toContain("And the price?");
    expect(pane()?.textContent).toContain("2 new messages since you read it");
    await press("Show what's new", pane());
    expect(document.activeElement).toBe(since());
    await ben.hide();
    await ben.show();
    await act(() => { ben.link(id); });
    await until(() => pane()?.querySelectorAll(".tc-turn").length === 6);
    expect(since()).toBeNull();
  });

  it("asks before it stops, then says to a reader that the chat is gone", async () => {
    const amy = team.person("usr_amy", "Amy"), page = await amyShares(await agent(amy, PLAN, RUNS));
    await page.hide();
    const ben = await agent(team.person("usr_ben", "Ben"));
    await act(() => { ben.link(list()[0]?.id ?? ""); });
    await until(() => pane()?.querySelectorAll(".tc-turn").length === 4);
    await ben.hide();
    await page.show();
    await pickMore("Shared chats");
    await until(() => names().length === 1);
    await act(async () => { document.querySelector<HTMLElement>(".tc-row")?.click(); });
    await until(() => button("Stop sharing…", pane()));
    await press("Stop sharing…", pane());
    expect(dialog()?.textContent).toContain("Your own chat stays as it is");
    expect(list()).toHaveLength(1);
    await press("Stop sharing", dialog());
    await until(() => list().length === 0);
    await until(() => pane()?.textContent?.includes("no longer shared") || document.body.textContent?.includes("no longer shared"));
    await page.hide();
    await ben.show();
    await act(() => { ben.link("aaaaaaaaaaaaaaaaaaaaaaaa"); });
    await until(() => document.body.textContent?.includes("This chat is no longer shared"));
  });

  it.each([["before the page is drawn", true], ["while the last chat is still opening", false]])("opens the shared chat a link named %s, and the last chat waits behind it", async (_, early) => {
    const amy = await amyShares(await agent(team.person("usr_amy", "Amy"), PLAN, RUNS));
    await amy.hide();
    const who = team.person("usr_ben", "Ben"), own = [said("u9", "Hello")];
    const before = await agent(who, chatOf(own, { id: "c7", title: "Ben's own" }));
    await before.c.store.saveConversation(chatOf(own, { id: "c8", title: "Another" }));
    await before.hide();
    // The Agent opened for the link: Mini hands it over at the start, and the last chat comes back after it.
    const s = stub(who), c = new Controller(s.mini as never, init), root = document.body.appendChild(document.createElement("div"));
    open.push({ root, c });
    const key = list()[0]?.id ?? "", onOpen = s.shared.onOpen;
    if (early) s.shared.onOpen = (cb) => { cb(key); return onOpen(cb); };
    await act(() => render(<Chat c={c} />, root));
    if (!early) await act(() => { s.link(key); });
    await act(async () => { await c.load({ openLast: true }); });
    await until(() => pane()?.querySelectorAll(".tc-turn").length === 4);
    expect(c.state.conv?.id).toBe("c7");
    // A chat the person opens themselves takes the page's place, the one Mini brought back too.
    await act(async () => { await c.open("c8"); });
    await until(() => !pane());
    await act(() => { s.link(key); });
    await until(() => pane());
    await act(async () => { await c.open("c7"); });
    await until(() => !pane());
  });

  it("gives a viewer the list to read and no way to change it", async () => {
    const amy = await amyShares(await agent(team.person("usr_amy", "Amy"), PLAN, RUNS));
    await amy.hide();
    await agent(team.person("usr_vic", "Vic", "viewer"), chatOf([said("u1", "Hello")]));
    await openHeaderMore();
    expect(headerMoreNames()).not.toContain("Share with Design…");
    await pickMore("Shared chats");
    await until(() => names().length === 1);
    await act(async () => { document.querySelector<HTMLElement>(".tc-row")?.click(); });
    await until(() => pane()?.querySelectorAll(".tc-turn").length === 4);
    expect(button("Stop sharing…", pane())).toBeUndefined();
  });

  it("narrows a long list to what waits for Ben, what is his and what he follows, and says when none is left", async () => {
    const amy = team.person("usr_amy", "Amy");
    await (await amyShares(await agent(amy, PLAN, RUNS))).hide();
    const [first] = team.held(CHATS_ROOM), chat = first?.value as SharedChat;
    const more = (n: number, by: { id: string; name: string }) => { const id = `aaaaaaaaaaaaaaaaaaaaaa${n}`; team.put(CHATS_ROOM, id, { ...chat, id, by, title: `Chat ${n}` }, by.id); return id; };
    for (const n of [10, 11, 12, 13, 14]) more(n, { id: "usr_amy", name: "Amy" });
    const chips = () => [...(document.querySelector("[aria-label='Show only']")?.querySelectorAll<HTMLButtonElement>("button") ?? [])], chip = (text: string) => chips().find((b) => b.textContent === text);
    const click = (text: string) => act(async () => { const b = chip(text); if (!b) throw new Error(`no chip ${text}`); b.click(); });
    const ben = await agent(team.person("usr_ben", "Ben"));
    await pickMore("Shared chats");
    await until(() => names().length === 6);
    // Six fit in sight, so there is nothing to narrow.
    expect(chips()).toEqual([]);
    const own = more(15, { id: "usr_ben", name: "Ben" }), ask = "qaaaaaaaaaaaaaaaaaaaaaa";
    await act(async () => { team.put(ASKS_ROOM, ask, { v: 1, id: ask, by: { id: "usr_amy", name: "Amy" }, at: AT, text: "Which day?" }, "usr_amy"); });
    await until(() => chip("For you (1)") && chip("Yours"));
    expect(chip("You follow")).toBeUndefined();
    await click("Yours");
    expect(names()).toEqual(["Chat 15"]);
    expect(chip("Yours")?.getAttribute("aria-pressed")).toBe("true");
    await click("For you (1)");
    expect(names()).toEqual(["Which day?"]);
    expect(chip("Yours")?.getAttribute("aria-pressed")).toBe("false");
    await act(async () => { document.querySelector<HTMLElement>(".tc-row")?.click(); });
    await until(() => pane()?.querySelector("form textarea"));
    await act(async () => { type(pane()?.querySelector("form textarea") as never, "Tuesday"); });
    await press("Send answer", pane());
    // It is off the list, and still open beside it.
    await until(() => names().length === 0);
    expect(document.querySelector(".tc-looked")?.textContent).toBe("Nothing here waits for you.");
    expect(pane()?.textContent).toContain("Question from Amy");
    await click("For you");
    expect(names()).toHaveLength(8);
    expect(document.activeElement).toBe(document.querySelector(".tc-rows"));
    // Narrowing is a look on his own device.
    expect(team.everything()).not.toContain("For you");
    expect(own).toBeTruthy();
    await ben.hide();
  });

  it("walks the list with the arrow keys", async () => {
    const amy = await agent(team.person("usr_amy", "Amy"), PLAN, RUNS);
    await amyShares(amy);
    const first = list()[0];
    team.put(CHATS_ROOM, "b".repeat(24), { ...first, id: "b".repeat(24), title: "Second", by: { id: "usr_ben", name: "Ben" } }, "usr_ben");
    await pickMore("Shared chats");
    await until(() => names().length === 2);
    const rows = [...document.querySelectorAll<HTMLElement>(".tc-row")];
    rows[0]?.focus();
    await act(() => { rows[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(rows[1]);
  });
});

describe("team guidelines", () => {
  const words = () => (team.held(GUIDE_ROOM)[0]?.value as Guide | undefined)?.text;
  const theirs = async (who: Person) => await who.kv.get("teamguide/ws_1/-") as Guide | undefined;
  const line = () => document.querySelector<HTMLElement>('[aria-label="Team guidelines changed"]');
  const use = () => dialog()?.querySelector<HTMLButtonElement>("[role=switch]");
  const write = async (text: string) => { await until(() => dialog()?.querySelector("textarea")); await type(dialog()?.querySelector("textarea") as never, text); };

  it("are followed by the one who wrote them, and by a teammate only once they turn them on", async () => {
    const amy = team.person("usr_amy", "Amy"), page = await agent(amy);
    await pickMore("Team guidelines");
    await until(() => button("Write guidelines", dialog()));
    await press("Write guidelines", dialog());
    await write("Write dates as 24 December.\nKeep it short.");
    await until(() => button("Share guidelines", dialog())?.disabled === false);
    await press("Share guidelines", dialog());
    await until(() => use()?.getAttribute("aria-checked") === "true");
    expect(page.toast).toHaveBeenCalledWith("Shared guidelines with Design");
    expect((await theirs(amy))?.text).toBe("Write dates as 24 December.\nKeep it short.");
    await page.hide();

    const who = team.person("usr_ben", "Ben"), ben = await agent(who, PLAN, RUNS);
    expect(who.opened).toEqual([]);
    await pickMore("Team guidelines");
    await until(() => dialog()?.textContent?.includes("Keep it short."));
    expect(use()?.getAttribute("aria-checked")).toBe("false");
    expect(await theirs(who)).toBeUndefined();
    await act(async () => { use()?.click(); });
    await until(() => use()?.getAttribute("aria-checked") === "true");
    expect((await theirs(who))?.text).toBe(words());
    await press("Close", dialog());

    // Amy changes them. Ben's agent goes by what he read until he has seen the new ones.
    team.put(GUIDE_ROOM, GUIDE_ID, { v: 1, by: { id: "usr_amy", name: "Amy" }, at: Date.now(), text: "Write dates as 24 December.\nKeep it under 100 words." }, "usr_amy");
    await until(() => line()?.textContent?.includes("Amy changed the team guidelines"));
    expect((await theirs(who))?.text).toContain("Keep it short.");
    await press("See what changed", line());
    await until(() => dialog()?.querySelector("ins")?.textContent === "Keep it under 100 words." && dialog()?.querySelector("del")?.textContent === "Keep it short.");
    await press("Use the new ones", dialog());
    await until(async () => !dialog()?.querySelector("ins"));
    expect((await theirs(who))?.text).toContain("under 100 words");
    await press("Close", dialog());
    expect(line()).toBeNull();
    await pickMore("Team guidelines");
    await until(() => use());
    await act(async () => { use()?.click(); });
    await until(() => use()?.getAttribute("aria-checked") === "false");
    expect(await theirs(who)).toBeUndefined();
    await ben.hide();
  });

  it("say when a teammate got there first, and keep what both wrote in sight", async () => {
    const amy = team.person("usr_amy", "Amy");
    team.put(GUIDE_ROOM, GUIDE_ID, { v: 1, by: { id: "usr_amy", name: "Amy" }, at: AT, text: "One" }, "usr_amy");
    await agent(amy);
    await pickMore("Team guidelines");
    await until(() => button("Change…", dialog())?.disabled === false);
    await press("Change…", dialog());
    await write("One and mine");
    team.put(GUIDE_ROOM, GUIDE_ID, { v: 1, by: { id: "usr_ben", name: "Ben" }, at: Date.now(), text: "One and Ben's" }, "usr_ben");
    await until(() => dialog()?.textContent?.includes("Ben changed these while you were writing"));
    expect(button("Save changes", dialog())?.disabled).toBe(true);
    expect(dialog()?.querySelector("ins")?.textContent).toBe("One and Ben's");
    expect(dialog()?.querySelector("textarea")?.value).toBe("One and mine");
    await press("Go on with mine", dialog());
    await press("Save changes", dialog());
    await until(() => words() === "One and mine");
    // Nobody turned them on, so this changed nothing for anyone's agent.
    expect(await theirs(amy)).toBeUndefined();
    await press("Remove…", dialog());
    await press("Remove for everyone", dialog());
    await until(() => dialog()?.textContent?.includes("No team guidelines yet"));
    expect(words()).toBeUndefined();
  });

  it("can be read and turned on by someone who may only look, and changed by them never", async () => {
    team.put(GUIDE_ROOM, GUIDE_ID, { v: 1, by: { id: "usr_amy", name: "Amy" }, at: AT, text: "One" }, "usr_amy");
    await agent(team.person("usr_vic", "Vic", "viewer"));
    await pickMore("Team guidelines");
    await until(() => use());
    expect(button("Change…", dialog())).toBeUndefined();
    expect(button("Remove…", dialog())).toBeUndefined();
    await act(async () => { use()?.click(); });
    await until(() => use()?.getAttribute("aria-checked") === "true");
  });
});
