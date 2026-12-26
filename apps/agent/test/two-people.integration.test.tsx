// @vitest-environment happy-dom
// Three people with a real Portal and a real Mini each: Asha shares part of a chat from the Agent's own page, Ben and Vic, who may
// only look, read it and go on in chats of their own, and Asha then updates it and stops. Skipped without MINI_E2E_BINARY (tools/e2e/two-people.ts says how to run it).
import type { Mini } from "@mini/sdk";
import { render } from "preact";
import { expect, it } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import type { CopyRoom, OpenRoom } from "../src/core/team/copy";
import { type DeviceKv, deviceFor } from "../src/core/team/device";
import { checkGuide, GUIDE_ROOM, guideOf, withGuide } from "../src/core/team/guide";
import { type Desk, keepGuide, keepTop, type ListRoom, shareChat, takePart } from "../src/core/team/jobs";
import { checkPart, PARTS_ROOM } from "../src/core/team/parts";
import { CHATS_ROOM, checkChat } from "../src/core/team/shared";
import { checkTop, TOP_ROOM } from "../src/core/team/top";
import type { Conversation, Run } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";
import { preloadLazyModules } from "../src/ui/lazy";
import { teamChatsFor } from "../src/ui/team/look";
import { pickMore } from "./headerMore";

const APP = "dev.mini.agent", AT = Date.now() - 60_000;
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
const run = { id: "r1", conversationId: "c1", title: "t", prompt: "p", status: "done", startedAt: AT, endedAt: AT, mode: "ask", research: false, maxSteps: 10, steps: [], segments: [{ type: "text", text: "**Tuesday** is free." }], tokens: { input: 0, output: 0 }, grantsUsed: [], sources: [], origin: "ui" } as unknown as Run;
const conv = { id: "c1", title: "Launch plan", createdAt: AT, updatedAt: AT, history: [], todo: [{ id: "1", text: "Book the hall", status: "blocked", blockedReason: "Waits for Finance" }], items: [{ kind: "user", id: "u1", text: "Is Tuesday right?", at: AT }, { kind: "run", id: "i1", runId: "r1", at: AT }, { kind: "user", id: "u2", text: "Keep this to myself", at: AT }] } as unknown as Conversation;

const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const press = async (text: string) => (await until(`the button ${text}`, () => (all("button") as HTMLButtonElement[]).find((b) => !b.disabled && (b.textContent?.trim() === text || b.getAttribute("aria-label") === text)))).click();
/** The Agent's own page on this person's `mini`. Dialogs are drawn beside the page, so one page is open at a time. */
async function openAgent(mini: Mini, chat?: string) {
  const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "http://invalid", app: { id: APP, version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: mini.context, theme: "light" } as never);
  await c.load();
  if (chat) await c.open(chat);
  const root = document.body.appendChild(document.createElement("div"));
  render(<Chat c={c} />, root);
  await until("the page", () => root.querySelector("header"));
  return {
    c, pick: (row: string) => until(`${row} under More`, async () => { try { await pickMore(row); return true; } catch { return false; } }),
    turns: () => all(".tc-turn").map((e) => e.textContent),
    close: async () => { render(null, root); root.remove(); c.dispose(); await until("no dialog left", () => !document.querySelector(".mini-dialog")); },
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("a chat is shared, read, updated and taken back between three people", async () => {
  await preloadLazyModules();
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP] });
  try {
    const [ma, mb, mv] = await Promise.all(["Asha", "Ben", "Vic"].map((who) => t.of(who).mini(APP))) as [Mini, Mini, Mini];
    const list = await mv.collab.room("chats", { presenceMs: 0 });

    let asha = await openAgent(ma);
    await asha.c.store.saveRun(run);
    await asha.c.store.saveConversation(conv);
    await asha.close();
    asha = await openAgent(ma, "c1");
    await asha.pick("Share with Studio…");
    (await until("the third message's tick", () => document.querySelectorAll<HTMLInputElement>(".tc-choices input[type=checkbox]")[2])).click();
    expect(list.entries()).toEqual([]);
    await press("Share chat");
    await until("the chat with Vic", () => list.entries().length === 1);
    expect(list.entries()[0]).toMatchObject({ by: t.of("Asha").id, value: { title: "Launch plan", turns: 2, by: { id: t.of("Asha").id, name: "Asha" } } });
    await asha.close();

    for (const [mini, may] of [[mb, true], [mv, false]] as const) {
      const page = await openAgent(mini);
      await page.pick("Shared chats");
      (await until("the row", () => all(".tc-row")[0])).click();
      await until("its two messages", () => page.turns().length === 2);
      expect(page.turns().join(" ")).toMatch(/Asha.*Is Tuesday right\?.*Agent.*Tuesday is free\./);
      expect(document.body.textContent).not.toContain("Keep this to myself");
      expect(all(".tc-stood").map((e) => e.textContent).join()).toContain("Blocked: Waits for Finance");
      expect(all("button").some((b) => /Stop sharing|Update…|Hand over…/.test(b.textContent ?? "")), String(may)).toBe(false);
      expect(all("button").some((b) => b.textContent === "Suggest a message…")).toBe(may);
      if (may) {
        await press("Suggest a message…");
        const area = await until("the box", () => document.querySelector<HTMLTextAreaElement>(".mini-dialog textarea"));
        area.value = "Is Wednesday cheaper?";
        area.dispatchEvent(new Event("input", { bubbles: true }));
        await press("Suggest");
        await until("his suggestion", () => all(".tc-tip").some((e) => e.textContent?.includes("Is Wednesday cheaper?")));
        // He takes on what is left, and the shared room holds who, never what.
        await until("a part to take", () => all("button").some((b) => b.textContent === "I'll do this" && !(b as HTMLButtonElement).disabled));
        await press("I'll do this");
        await until("his part", () => all(".tc-part").some((e) => e.textContent?.includes("You are on this")));
      }
      // Going on with it is a chat of their own: a chip there, and nothing sent.
      await press("Continue in my own chat");
      expect(page.c.state.attachments).toMatchObject([{ kind: "chat", label: "Launch plan", untrusted: true }]);
      expect(page.c.state.attachments[0]?.text).toMatch(/Blocked: Book the hall \(Waits for Finance\)[\s\S]*Asha: Is Tuesday right\?/);
      expect(page.c.state.conv).toBeUndefined();
      await page.close();
      // Nothing of it stays on a reader's device.
      await until("no words left here", async () => !(await mini.kv.list("collab/")).some((k: string) => k.includes("chat-copy-")));
    }

    // Ben's agent finds it too, by the words in it, and is told whose they are. A run in another workspace is told nothing of it.
    const looks = teamChatsFor(mb, APP), from = { chat: "his", scope: { workspace: mb.context.workspace } };
    const found = await looks.look({ find: "tuesday free" }, from);
    expect(found).toMatchObject({ is: "list", unread: 0, chats: [{ title: "Launch plan", by: "Asha", lines: ["Asha: Is Tuesday right?", "Asha's agent: **Tuesday** is free."] }] });
    expect(JSON.stringify(await looks.look({ chat: (found as { chats: { id: string }[] }).chats[0]?.id ?? "" }, from))).toContain("Blocked: Book the hall (Waits for Finance)");
    expect(await looks.look({}, { ...from, scope: { workspace: "acc_x/ws_x" } })).toEqual({ is: "elsewhere" });

    // She shares a prompt. Ben finds it by typing "/", and Enter puts it in his box and sends nothing.
    asha = await openAgent(ma, "c1");
    await asha.pick("Team prompts");
    await press("Share a prompt");
    const words = async (q: string, v: string) => { const e = await until(q, () => document.querySelector<HTMLInputElement>(`.mini-dialog ${q}`)); e.value = v; e.dispatchEvent(new Event("input", { bubbles: true })); };
    await words("input", "Weekly update");
    await words("textarea", "Write our weekly update.");
    await press("Share prompt");
    await until("it in the list", () => all(".tc-tip").some((e) => e.textContent?.includes("Write our weekly update.")));
    await asha.close();
    const his = await openAgent(mb);
    const box = await until("his box", () => document.querySelector<HTMLTextAreaElement>("#ag-input"));
    box.value = "/week";
    box.dispatchEvent(new Event("input", { bubbles: true }));
    await until("Asha's prompt", () => all("[role=option]").some((e) => e.textContent?.includes("Asha: Write our weekly update.")));
    document.querySelector("#ag-input")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await until("its words in his box", () => document.querySelector<HTMLTextAreaElement>("#ag-input")?.value === "Write our weekly update.");
    expect(his.c.state.conv).toBeUndefined();
    await his.close();

    // Ben shares the chat he went on with. Asha finds it from hers, and puts it back in her own chat. Vic sees where it went.
    const first = list.entries()[0]?.id as string;
    let ben = await openAgent(mb);
    await ben.c.store.saveRun({ ...run, id: "r5", conversationId: "b1", segments: [{ type: "text", text: "Wednesday is cheaper." }] } as unknown as Run);
    await ben.c.store.saveConversation({ ...conv, id: "b1", title: "Which day is cheaper", todo: undefined, items: [{ kind: "user", id: "u5", text: "Compare the two days", at: AT, attachments: [{ kind: "chat", label: "Launch plan", refId: `shared:${first}` }] }, { kind: "run", id: "i5", runId: "r5", at: AT }] } as unknown as Conversation);
    await ben.close();
    ben = await openAgent(mb, "b1");
    await ben.pick("Share with Studio…");
    await until("what it continues", () => all(".tc-choice").some((e) => e.textContent?.includes("Continues “Launch plan”Shared by Asha")));
    await press("Share chat");
    const next = await mv.collab.room("chat-next", { presenceMs: 0 });
    await until("the link, at Vic", () => next.entries().length === 1);
    expect(next.entries()[0]).toMatchObject({ by: t.of("Ben").id, value: { after: first } });
    await ben.close();
    asha = await openAgent(ma, "c1");
    await asha.pick("Shared chats");
    (await until("her row", () => all(".tc-row").find((e) => e.querySelector("strong")?.textContent === "Launch plan"))).click();
    await press("Which day is cheaper");
    await press("Add to my chat");
    await until("it in her chat", () => asha.c.state.attachments.length === 1);
    expect(asha.c.state.conv?.id).toBe("c1");
    expect(asha.c.state.attachments[0]).toMatchObject({ label: "Which day is cheaper", untrusted: true });
    await asha.close();
    ben = await openAgent(mb);
    await ben.pick("Shared chats");
    (await until("his row", () => all(".tc-row").find((e) => e.querySelector("strong")?.textContent === "Which day is cheaper"))).click();
    await press("Stop sharing…");
    await press("Stop sharing");
    await until("only hers", () => list.entries().length === 1);
    await until("no link left", () => next.entries().length === 0);
    next.close();
    await ben.close();

    // Ben's suggestion waits over her message box. Used, it is there to send, and nothing was sent.
    asha = await openAgent(ma, "c1");
    await until("the suggestion", () => all(".tc-tipline").some((e) => e.textContent?.includes("Ben suggests: Is Wednesday cheaper?")));
    await press("Use");
    await until("it in her box", () => document.querySelector<HTMLTextAreaElement>("#ag-input")?.value === "Is Wednesday cheaper?");
    await until("nothing waiting", () => !all(".tc-tipline").length);
    expect((await asha.c.store.getConversation("c1"))?.items).toEqual(conv.items);
    await asha.pick("Shared chats");
    (await until("the row", () => all(".tc-row")[0])).click();
    // She lets the team see when her agent works. Ben sees that it does, and nothing else about it.
    const now = await mb.collab.room("chat-now", { presenceMs: 0 });
    const works = (running: boolean) => { const { sessions } = asha.c.state; (asha.c as unknown as { set(p: object): void }).set({ sessions: { ...sessions, c1: { ...(sessions.c1 ?? { queue: [] }), running } } }); };
    (await until("the switch", () => (all(".tc-pane [role=switch]") as HTMLButtonElement[]).find((b) => !b.disabled))).click();
    await until("it is on", () => all(".tc-pane [role=switch]")[0]?.getAttribute("aria-checked") === "true");
    works(true);
    await until("working, at Ben", () => (now.entries()[0]?.value as { is?: string })?.is === "working");
    expect(now.entries()[0]?.by).toBe(t.of("Asha").id);
    works(false);
    await until("finished, at Ben", () => (now.entries()[0]?.value as { is?: string })?.is === "finished");
    await press("Update…");
    (await until("what she kept back, still unticked", () => { const ticks = document.querySelectorAll<HTMLInputElement>(".tc-choices input[type=checkbox]"); return ticks.length === 3 && !ticks[2]?.checked ? ticks[0] : undefined; })).click();
    await press("Update shared chat");
    await until("version 2 with Vic", () => (list.entries()[0]?.value as { version?: number })?.version === 2);
    await until("one message", () => asha.turns().length === 1);
    await press("Stop sharing…");
    await press("Stop sharing");
    await until("gone for everyone", () => list.entries().length === 0);
    expect(await looks.look({ find: "tuesday" }, from)).toEqual({ is: "none" });
    await until("nothing said of it", () => now.entries().length === 0);
    now.close();
    await asha.close();
    list.close();
  } finally { await t.end(); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a question the agent asked is put to the team, answered there, and closed when its owner answers", async () => {
  await preloadLazyModules();
  const parent = Object.getOwnPropertyDescriptor(window, "parent"), posted: { type?: string }[] = [];
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP] });
  try {
    const [ma, mb, mv] = await Promise.all(["Asha", "Ben", "Vic"].map((who) => t.of(who).mini(APP))) as [Mini, Mini, Mini];
    const store = new Controller(ma as never, { settings: {}, token: "t", hostUrl: "http://invalid", app: { id: APP, version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: ma.context } as never).store;
    await store.saveRun(run as unknown as Run);
    await store.saveConversation({ ...conv, items: [...conv.items, { kind: "run", id: "i9", runId: "r9", at: AT }] } as unknown as Conversation);
    const step = { id: "st1", kind: "tool", action: "agent.ask_user.v1", virtual: "ask", title: "Which day?", status: "waiting", request: "req_1", startedAt: AT, ask: { prompt: "Which day suits the launch?", choices: [{ id: "tue", label: "Tuesday" }, { id: "wed", label: "Wednesday" }], allowText: true } };
    const waits = (s: object = {}, r: object = {}) => ({ ...run, id: "r9", status: "waiting", endedAt: undefined, steps: [{ ...step, ...s }], segments: [{ type: "step", stepId: "st1" }], ...r });
    await store.saveRun(waits() as unknown as Run);
    // The card takes an answer only inside Mini's window, which this page is not in; what it would tell the window is kept here.
    Object.defineProperty(window, "parent", { configurable: true, value: { postMessage: (m: { type?: string }) => { posted.push(m); } } });
    const waiting = async () => { const asha = await openAgent(ma, "c1"); const set = (r: object) => (asha.c as unknown as { set(p: object): void }).set({ runs: { ...asha.c.state.runs, r9: r } }); set(waits()); return { ...asha, set }; };
    const asks = await mb.collab.room("chat-asks", { presenceMs: 0 });

    let asha = await waiting();
    (await until("the way to the team", () => all(".ask-card button").find((b) => /^Ask .+…$/.test(b.textContent ?? "")))).click();
    (await until("the form", () => (all(".mini-dialog button") as HTMLButtonElement[]).find((b) => b.textContent === "Ask" && !b.disabled))).click();
    await until("it at Ben", () => asks.entries().length === 1);
    expect(JSON.stringify(asks.entries())).not.toMatch(/Launch plan|req_1|st1|c1"/);
    await asha.close();

    const ben = await openAgent(mb);
    await ben.pick("Shared chats");
    (await until("the question", () => all(".tc-row")[0])).click();
    (await until("the choices", () => document.querySelectorAll<HTMLInputElement>(".tc-pane input[type=radio]")[1])).click();
    const area = await until("room for words", () => document.querySelector<HTMLTextAreaElement>(".tc-pane textarea"));
    area.value = "Mornings only";
    area.dispatchEvent(new Event("input", { bubbles: true }));
    await press("Send answer");
    await until("his answer", () => all(".tc-pane .tc-tip").some((e) => e.textContent?.includes("Wednesday. Mornings only")));
    await ben.close();

    // Someone who may only look reads both and has nothing to answer with.
    const vic = await openAgent(mv);
    await vic.pick("Shared chats");
    (await until("the question", () => all(".tc-row")[0])).click();
    await until("Ben's answer", () => all(".tc-pane .tc-tip").some((e) => e.textContent?.includes("Mornings only")));
    expect(document.querySelector(".tc-pane form")).toBeNull();
    await vic.close();

    // On her card it only fills in the box. Once she has answered, the question is closed for everyone.
    asha = await waiting();
    await press("Use the answer from Ben");
    await until("it in her box", () => document.querySelector<HTMLInputElement>(".ask-card input")?.value === "Wednesday. Mornings only");
    expect(posted.filter((m) => m.type?.startsWith("question.answer"))).toEqual([]);
    asha.set(waits({ status: "ok" }, { status: "running" }));
    await until("closed at Ben", () => asks.entries().some((e) => (e.value as { closed?: number }).closed));
    expect(asks.entries().every((e) => (e.value as { by: { id: string } }).by.id === e.by)).toBe(true);
    asks.close();
    await asha.close();
  } finally {
    if (parent) Object.defineProperty(window, "parent", parent);
    await t.end();
  }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a team's guidelines are followed only by those who read them and turned them on", async () => {
  await preloadLazyModules();
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP] });
  try {
    const [ma, mb, mv] = await Promise.all(["Asha", "Ben", "Vic"].map((who) => t.of(who).mini(APP))) as [Mini, Mini, Mini];
    const area = async (v: string) => { const e = await until("room for words", () => document.querySelector<HTMLTextAreaElement>(".mini-dialog textarea")); e.value = v; e.dispatchEvent(new Event("input", { bubbles: true })); };
    const toggle = (on: boolean) => until(`the switch ${on}`, () => document.querySelector<HTMLElement>(`.mini-dialog [role=switch][aria-checked=${on}]`));
    /** What a run in this person's chat would be told. */
    const told = async (page: Awaited<ReturnType<typeof openAgent>>, mini: Mini) =>
      (await withGuide(page.c.store.kv, undefined, {}, { workspace: mini.context.workspace, project: mini.context.project }))?.text;

    const asha = await openAgent(ma);
    await asha.pick("Team guidelines");
    await press("Write guidelines");
    await area("Write dates as 24 December.\nKeep it short.");
    await press("Share guidelines");
    await toggle(true);
    expect(await told(asha, ma)).toContain("Keep it short.");
    await asha.close();

    const ben = await openAgent(mb);
    await ben.pick("Team guidelines");
    const off = await toggle(false);
    expect(await told(ben, mb)).toBeUndefined();
    off.click();
    await toggle(true);
    expect(await told(ben, mb)).toBe("## Team guidelines\nWrite dates as 24 December.\nKeep it short.");
    await press("Close");
    // Asha changes them while he has the Agent open. His agent goes by what he read until he has seen the new ones.
    const hers = await ma.collab.room("chat-guide", { presenceMs: 0 }), at = await until("them at Asha", () => hers.entries()[0]);
    await hers.update("guidelines", { ...(at.value as object), at: Date.now(), text: "Write dates as 24 December.\nUnder 100 words." });
    await until("the line", () => document.body.textContent?.includes("Asha changed the team guidelines"));
    expect(await told(ben, mb)).toContain("Keep it short.");
    await press("See what changed");
    await until("the change", () => document.querySelector(".mini-dialog ins")?.textContent === "Under 100 words.");
    await press("Use the new ones");
    await until("the new ones", async () => (await told(ben, mb))?.includes("Under 100 words."));
    await ben.close();

    const vic = await openAgent(mv);
    await vic.pick("Team guidelines");
    await toggle(false);
    expect(all(".mini-dialog button").some((b) => /Change|Remove/.test(b.textContent ?? ""))).toBe(false);
    expect(await told(vic, mv)).toBeUndefined();
    await vic.close();
    hers.close();
  } finally { await t.end(); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("what two teammates try at the same time stays with the one who got through, also when the other's connection was gone", async () => {
  const t = await team({ people: ["Asha", "Ben", "Cy"], apps: [APP] });
  const rooms: ListRoom[] = [];
  try {
    const signal = new AbortController().signal;
    const seat = async (who: string) => {
      const mini = await t.of(who).mini(APP), scope = mini.collab.scope(), me = { id: t.of(who).id, name: who };
      const open: OpenRoom = async (name, check) => await mini.collab.room(name, { validate: check, presenceMs: 0, notifySetConfirmation: true }) as unknown as CopyRoom;
      const [list, parts, top, guide] = await Promise.all([open(CHATS_ROOM, checkChat), open(PARTS_ROOM, checkPart), open(TOP_ROOM, checkTop), open(GUIDE_ROOM, checkGuide)]) as [ListRoom, ListRoom, ListRoom, ListRoom];
      rooms.push(list, parts, top, guide);
      const desk: Desk = { open, list, device: deviceFor(mini.kv as unknown as DeviceKv, mini.context.workspace, scope.key), scopeKey: scope.key, me, signal };
      return { desk, me, list, parts, top, guide, all: [parts, top, guide] };
    };
    const [a, b, c] = await Promise.all([seat("Asha"), seat("Ben"), seat("Cy")]) as [Awaited<ReturnType<typeof seat>>, Awaited<ReturnType<typeof seat>>, Awaited<ReturnType<typeof seat>>];
    const chat = await shareChat(a.desk, { title: "Launch plan", note: "", turns: [{ who: "person", text: "Is Tuesday right?" }], mine: { chat: "c1", sent: ["u1"], kept: [] } });
    await until("the chat with everyone", () => [b, c].every((s) => s.list.get(chat.id)));

    // Ben's Mini has not noticed yet that it cannot get out.
    await t.of("Ben").offline();
    const tried = await Promise.allSettled([takePart(b.desk, b.parts, chat.id, "Book the hall"), keepTop(b.desk, b.top, chat.id), keepGuide(b.guide, b.me, "Ben's own", 0, signal)]);
    expect(tried.map((r) => r.status)).toEqual(["rejected", "rejected", "rejected"]);
    await takePart(c.desk, c.parts, chat.id, "Book the hall");
    await keepTop(c.desk, c.top, chat.id);
    await keepGuide(c.guide, c.me, "Keep it short.", 0, signal);
    await t.of("Ben").online();
    const cys = (s: typeof a) => s.all.map((r) => r.entries().map((e) => e.by));
    await until("all of it at Ben", () => b.all.every((r) => r.status === "live" && r.entries().length === 1 && !r.entries()[0]?.pending), 40_000);
    await new Promise((r) => setTimeout(r, 1500));
    for (const s of [a, b, c]) expect(cys(s)).toEqual([[c.me.id], [c.me.id], [c.me.id]]);
    expect(guideOf(a.guide.entries() as never)?.guide.text).toBe("Keep it short.");
  } finally { for (const room of rooms) room.close(); await t.end(); }
}, 90_000);
