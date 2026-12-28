// @vitest-environment happy-dom
// Asking a teammate to look, on the screen (useAsks.ts, AskPicker.tsx, FeedbackPanel.tsx): Asha and Ben with the real comments
// rooms over teamNet.ts's relay. Who will be told is said before the press; the notice goes once, only after the comment is there;
// a notice that did not go is said and can be sent again; Ben says "I am on it" or answers; a viewer sees it all and can press nothing.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { useMemo, useState } from "preact/hooks";
import type { CollabRole } from "@mini/types";
import { useCollabRoom } from "@mini/kit";
import { FeedbackPanel } from "../src/FeedbackPanel";
import { FEEDBACK_ROOM, newThread, threads, validNote, type Note } from "../src/feedback";
import type { BoardBot } from "../src/boardBots";
import type { ShapeId } from "../src/model";
import type { CanvasChat, FeedbackRoom } from "../src/panelHooks";
import { useAsks, type Asks } from "../src/useAsks";
import { fakeCollab, relay, teamScope } from "./teamNet";

const FRAME = "fa:1" as ShapeId, OTHER = "fa:2" as ShapeId, ASHA = { id: "u_asha", name: "Asha" }, BEN = { id: "u_ben", name: "Ben" };
const MEMBERS = { members: [{ userId: "u_asha", name: "Asha", role: "member" }, { userId: "u_ben", name: "Ben", role: "member" }, { userId: "u_cleo", name: "Cleo", role: "member" }, { userId: "u_vic", name: "Vic", role: "viewer" }] };
const tick = async (ms = 10) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const cleanups: (() => void)[] = [];
afterEach(() => { for (const f of cleanups.splice(0)) f(); });

type Sent = { body: string; id: string };
async function person(net: ReturnType<typeof relay>, me: { id: string; name: string }, o: { role?: CollabRole; bots?: BoardBot[]; people?: () => Promise<unknown>; chat?: Partial<CanvasChat>; focus?: ShapeId | null } = {}) {
  const { collab } = fakeCollab(teamScope(o.role ?? "member", me), net);
  const room = (await collab.room<Note, never>(FEEDBACK_ROOM, { validate: validNote, presenceMs: 0, notifySetConfirmation: true })) as FeedbackRoom;
  const sent: Sent[] = [], went: (ShapeId | null)[] = [], host = document.createElement("div");
  document.body.append(host);
  const people = vi.fn(o.people ?? (async () => MEMBERS)), request = (_method: string, path: string) => (path.startsWith("/orgs/") ? Promise.resolve({ members: [] }) : people());
  let asks: Asks | null = null, setFocus: (f: ShapeId | null) => void = () => {}, setChat: (c: Partial<CanvasChat>) => void = () => {};
  function Panel() {
    const state = useCollabRoom<Note, never>(room), [focus, putFocus] = useState<ShapeId | null>(o.focus === undefined ? FRAME : o.focus);
    const [items, setItems] = useState<CanvasChat["items"]>([]), [over, putChat] = useState<Partial<CanvasChat>>(o.chat ?? {});
    setFocus = putFocus; setChat = putChat;
    const views = useMemo(() => threads(state.entries, () => true), [state.entries]);
    const chat = {
      identity: "c", status: "ready", canWrite: true, conversation: { id: "cv" }, me: `user:${me.id}`, items, failed: {}, names: {},
      async send(body: string, id: string) { sent.push({ body, id }); setItems((l) => [...l, { id: `m${l.length}`, conversation: "cv", seq: l.length + 1, clientId: id, body, at: Date.now(), from: `user:${me.id}` } as never]); return "confirmed"; },
      async readSendReceipt() { return undefined; }, ...over,
    } as unknown as CanvasChat;
    asks = useAsks({ room, scope: room.scope, views, me, chat, request: request as never, bots: o.bots ?? [], frameName: () => "Pricing", go: (f) => { went.push(f); putFocus(f); }, arrival: null });
    return <FeedbackPanel room={room} state={state} error={null} views={views} focus={focus} frameName={() => "Pricing"} frameExists={() => true} framesReady me={me} composeRequest={0}
      onShow={putFocus} onClose={() => {}} asks={asks} {...(o.bots ? { tagBots: { on: true, bots: o.bots, status: new Map(), mine: null, mineError: null, listMine() {}, async add() { return null; }, async remove() {} } } : {})} />;
  }
  await act(async () => { render(<Panel />, host); });
  await tick();
  const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name && !b.closest("[hidden]"));
  const field = () => { const all = [...host.querySelectorAll<HTMLTextAreaElement>(".chat-compose textarea")]; return all.find((t) => t.getAttribute("aria-label")?.startsWith("Reply")) ?? all[0]; };
  const me_ = {
    host, room, sent, went, people, button, get asks() { return asks; }, get field() { return field(); },
    text: () => host.textContent ?? "",
    async type(words: string) { const t = field(); if (!t) throw new Error("no field"); t.value = words; t.selectionStart = t.selectionEnd = words.length; await act(async () => { t.dispatchEvent(new Event("input", { bubbles: true })); }); await tick(); },
    async key(key: string) { await act(async () => { field()?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); }); await tick(); },
    async press(name: string) { const b = button(name); if (!b) throw new Error(`no button ${name}: ${host.textContent}`); await act(async () => { b.click(); }); await tick(20); },
    async focus(f: ShapeId | null) { await act(async () => setFocus(f)); await tick(); },
    async chat(c: Partial<CanvasChat>) { await act(async () => setChat(c)); await tick(20); },
    close() { render(null, host); host.remove(); room.close(); },
  };
  cleanups.push(me_.close);
  return me_;
}
const listed = (p: { host: HTMLElement }) => [...p.host.querySelectorAll(".fb-tag")].map((b) => b.textContent);

describe("asking", () => {
  it("picks a teammate after @, says who will be told before the press, and tells only them, once", async () => {
    const net = relay(), asha = await person(net, ASHA), ben = await person(net, BEN);
    expect(asha.people).not.toHaveBeenCalled();
    await asha.type("Is this right? @");
    expect(listed(asha)).toEqual(["@Ben", "@Cleo"]);
    await asha.key("Enter");
    expect(asha.field?.value).toBe("Is this right? @Ben ");
    expect(asha.text()).toContain("Ben will get a notice with this board's name and your words.");
    expect(asha.sent).toEqual([]);
    const send = asha.button("Ask Ben");
    await act(async () => { send?.click(); send?.click(); });
    await tick(30);
    expect(asha.sent.map((s) => s.body)).toEqual(["@{user:u_ben} Question on the Design board, about Pricing: Is this right?"]);
    expect(asha.text()).toContain("Waiting for Ben");
    expect(ben.text()).toContain("Asha asked you");
    expect(ben.asks?.mine.size).toBe(1);

    await ben.press("I am on it");
    expect(ben.text()).toContain("You are on it");
    expect(asha.text()).toContain("Ben is on it");
    await ben.press("Reply");
    await ben.type("Yes");
    await act(async () => { ben.host.querySelector<HTMLFormElement>("form[aria-label^=Reply]")?.requestSubmit(); });
    await tick(30);
    expect(asha.text()).toContain("Ben answered");
    expect(ben.asks?.mine.size).toBe(0);
    await asha.press("Resolve");
    expect(asha.text()).not.toContain("Ben answered");
    expect(asha.sent).toHaveLength(1);
  });

  it("'Ask someone' opens the same list; a comment without a name asks and tells nobody", async () => {
    const net = relay(), asha = await person(net, ASHA);
    await asha.type("Look");
    await asha.press("Ask someone");
    expect(asha.field?.value).toBe("Look @");
    expect(listed(asha)).toEqual(["@Ben", "@Cleo"]);
    await asha.type("Look at this");
    expect(asha.button("Ask Ben")).toBeUndefined();
    await asha.press("Comment");
    expect(asha.sent).toEqual([]);
    expect(asha.room.entries()[0]?.value).not.toHaveProperty("ask");
  });

  it("asks somebody else in a reply, which takes the place of the first ask", async () => {
    const net = relay(), asha = await person(net, ASHA);
    await asha.type("@Ben look");
    await asha.press("Ask Ben");
    await asha.press("Reply");
    await asha.type("@Cleo you know this better, @Ben is away");
    expect(asha.text()).toContain("Only one person is asked at a time, so Ben will not be told.");
    await asha.press("Ask Cleo");
    await tick(30);
    expect(asha.text()).toContain("Waiting for Cleo");
    expect(asha.sent.map((s) => s.body)).toEqual(["@{user:u_ben} Question on the Design board, about Pricing: look", "@{user:u_cleo} Question on the Design board, about Pricing: you know this better, Ben is away"]);
  });

  it("people and bots share one list, told apart", async () => {
    const net = relay(), asha = await person(net, ASHA, { bots: [{ key: "k", botId: "b", title: "Reviewer", added: 1 }] });
    await asha.type("@");
    expect([...asha.host.querySelectorAll(".fb-taglist ul")].map((u) => [u.getAttribute("aria-label"), u.textContent])).toEqual([["People to ask", "@Ben@Cleo"], ["Bots to tag", "@Reviewer"]]);
    expect([...asha.host.querySelectorAll(".fb-tag-kind")].map((x) => x.textContent)).toEqual(["People", "Bots"]);
    await asha.key("ArrowUp");
    await asha.key("Enter");
    expect(asha.field?.value).toBe("@Reviewer ");
    expect(asha.button("Comment")).toBeDefined();
  });
});

describe("when something is in the way", () => {
  it("the people cannot be read: it says so, asks again on request, and an ordinary comment still goes", async () => {
    let fail = true;
    const asha = await person(relay(), ASHA, { people: async () => { if (fail) throw new Error("no"); return MEMBERS; } });
    await asha.type("@Ben look");
    expect(asha.text()).toContain("The people here could not be read, so nobody will be told.");
    expect(asha.button("Comment")?.disabled).toBe(false);
    fail = false;
    await asha.press("Try again");
    expect(asha.button("Ask Ben")).toBeDefined();
  });

  it("while they are being read a comment that names someone waits, so nobody is left untold by haste", async () => {
    let go: (v: unknown) => void = () => {};
    const asha = await person(relay(), ASHA, { people: () => new Promise((r) => { go = r; }) });
    await asha.type("@Ben look");
    expect(asha.button("Comment")?.disabled).toBe(true);
    await act(async () => go(MEMBERS));
    await tick();
    expect(asha.button("Ask Ben")?.disabled).toBe(false);
  });

  it("a notice that did not go is said, never claimed, and goes on the next press", async () => {
    const send = vi.fn(async (): Promise<"confirmed" | undefined> => undefined);
    const asha = await person(relay(), ASHA, { chat: { send } as never });
    await asha.type("@Ben look");
    await asha.press("Ask Ben");
    await tick(20);
    expect(asha.text()).toContain("Waiting for Ben. Ben has not been told yet");
    send.mockResolvedValue("confirmed");
    await asha.press("Tell Ben");
    await tick(20);
    expect(asha.text()).not.toContain("has not been told");
    const [first, second] = send.mock.calls as unknown as [string, string][];
    expect(second?.[0]).toBe(first?.[0]);
    // A new try is a new id, and the thread knows it, so its line in the chat still opens it.
    expect(second?.[1]).not.toBe(first?.[1]);
    expect(asha.asks?.opener(second?.[1])).toBeTypeOf("function");
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("the chat still opens as they ask: the notice waits for it and then goes once", async () => {
    const asha = await person(relay(), ASHA, { chat: { status: "loading", canWrite: false } });
    await asha.type("@Ben look");
    expect(asha.text()).toContain("A notice cannot be sent right now");
    await asha.press("Ask Ben");
    expect(asha.sent).toEqual([]);
    await asha.chat({});
    expect(asha.sent).toHaveLength(1);
  });

  it("offline nobody can be asked, and the words stay", async () => {
    const net = relay(), asha = await person(net, ASHA);
    await asha.type("@Ben look");
    await act(async () => net.room(FEEDBACK_ROOM).status("offline"));
    await tick();
    expect(asha.text()).toContain("You are offline, so Ben cannot be asked now.");
    expect(asha.button("Ask Ben")?.disabled).toBe(true);
    expect(asha.field?.value).toBe("@Ben look");
  });

  it("Asha asks Cleo instead just as Ben says yes: Ben's press changes nothing", async () => {
    const net = relay(), asha = await person(net, ASHA), ben = await person(net, BEN);
    await asha.type("@Ben look");
    await asha.press("Ask Ben");
    const id = asha.room.entries()[0]?.id ?? "", stale = ben.asks, seen = threads(ben.room.entries(), () => true)[0];
    const cur = asha.room.get(id);
    if (cur?.value.kind !== "thread" || !cur.value.ask || !seen) throw new Error("no ask");
    const cleo = { ...cur.value.ask, to: { id: "u_cleo", name: "Cleo" }, note: "99999999-2222-4333-8444-555555555555" };
    await act(async () => { await asha.room.update(id, { ...cur.value, ask: cleo } as Note, { ifSeq: cur.seq }); });
    await act(async () => { await stale?.onIt(seen); });
    await tick();
    expect(asha.room.get(id)?.value).toMatchObject({ ask: { to: { id: "u_cleo" } } });
    expect(asha.room.get(id)?.value).not.toHaveProperty("ask.on");
    expect(ben.text()).toContain("This thread changed meanwhile.");
  });
});

describe("finding it", () => {
  it("'For you' is there only while something waits, and stays once chosen", async () => {
    const net = relay(), asha = await person(net, ASHA), ben = await person(net, BEN, { focus: null });
    const chip = () => [...ben.host.querySelectorAll<HTMLButtonElement>(".fb-filter button")][0];
    await act(async () => { await asha.room.update("t:zzzzzzzzzzzz", newThread(OTHER, ASHA, "Another matter", 1), { ifSeq: 0 }); });
    expect(chip()).toBeUndefined();
    await asha.type("@Ben look");
    await asha.press("Ask Ben");
    expect(chip()?.textContent).toContain("For you");
    await act(async () => chip()?.click());
    await tick();
    expect(ben.host.querySelectorAll(".fb-thread")).toHaveLength(1);
    await asha.press("Resolve");
    expect(ben.text()).toContain("Nothing is waiting for you");
    await act(async () => chip()?.click());
    await tick();
    expect(chip()).toBeUndefined();
  });

  it("a line of the chat opens the thread it told of, with the keyboard on it", async () => {
    const net = relay(), asha = await person(net, ASHA), ben = await person(net, BEN, { focus: null });
    await asha.type("@Ben look");
    await asha.press("Ask Ben");
    await tick(20);
    expect(ben.asks?.opener("no-such-line")).toBeNull();
    await act(async () => ben.asks?.opener(asha.sent[0]?.id)?.());
    await tick();
    expect(ben.went).toEqual([FRAME]);
    expect(document.activeElement?.classList.contains("fb-thread")).toBe(true);
  });

  it("someone who may only look sees where it stands and is offered nothing", async () => {
    const net = relay(), asha = await person(net, ASHA);
    await asha.type("@Ben look");
    await asha.press("Ask Ben");
    const vic = await person(net, { id: "u_vic", name: "Vic" }, { role: "viewer" });
    expect(vic.text()).toContain("Waiting for Ben");
    for (const name of ["Ask someone", "I am on it", "Tell Ben", "Reply"]) expect(vic.button(name)).toBeUndefined();
    expect(vic.people).not.toHaveBeenCalled();
  });
});

describe("asking the same question again", () => {
  const T = "t:aaaaaaaaaaaaaaa1", old = Date.now() - 9 * 86_400_000;
  const start = async (asha: Awaited<ReturnType<typeof person>>, o: object = {}) => {
    await act(async () => { await asha.room.update(T, { ...newThread(FRAME, ASHA, "@Ben is 12 right?", old), ask: { to: BEN, by: ASHA, at: old, note: "note-0001", ...o } } as Note, { ifSeq: 0 }); });
    await tick(20);
  };
  const again = async (p: Awaited<ReturnType<typeof person>>) => { let out: unknown; await act(async () => { out = await p.asks?.again(T); }); await tick(20); return out; };

  it("tells them once more under a new notice, from whoever pressed, once a working day for everybody; the first notice still opens the thread", async () => {
    const net = relay(), asha = await person(net, ASHA), cleo = await person(net, { id: "u_cleo", name: "Cleo" }), ben = await person(net, BEN);
    await start(asha, { on: old });
    // Both press at the same moment: one of them asks, the other is told that it changed.
    let both: unknown[] = [];
    await act(async () => { both = await Promise.all([asha.asks?.again(T), cleo.asks?.again(T)]); });
    await tick(30);
    expect([...both].sort()).toEqual(["changed", "told"]);
    expect([...asha.sent, ...cleo.sent].map((s) => s.body)).toEqual(["@{user:u_ben} Question on the Design board, about Pricing: is 12 right?"]);
    const ask = (ben.room.get(T) as unknown as { value: { ask: { note: string; on?: number; earlier: string[] } } }).value.ask;
    expect(ask.on).toBeUndefined();
    expect(ask.earlier).toEqual(["note-0001"]);
    expect(ben.asks?.opener("note-0001")).not.toBeNull();
    expect(ben.asks?.opener(ask.note)).not.toBeNull();
    expect(await again(cleo)).toBe("changed");
    expect(ben.asks?.mine.size).toBe(1);
  });

  it("tells nobody when it was answered meanwhile, by a viewer or offline, and says when the notice did not go", async () => {
    const net = relay(), asha = await person(net, ASHA, { chat: { send: async () => undefined } as Partial<CanvasChat> }), vic = await person(net, { id: "u_vic", name: "Vic" }, { role: "viewer", chat: { canWrite: false } });
    await start(asha);
    expect(await again(vic)).toBe("offline");
    expect((vic.room.get(T) as unknown as { value: { ask: { note: string } } }).value.ask.note).toBe("note-0001");
    expect(await again(asha)).toBe("not");
    expect(asha.text()).toContain("Ben has not been told yet");

    const net2 = relay(), a2 = await person(net2, ASHA), ben = await person(net2, BEN);
    await start(a2);
    await act(async () => { await ben.room.update("r:aaaaaaaaaaaaaaa1", { kind: "reply", thread: T, author: BEN, text: "Yes", created: Date.now() } as Note, { ifSeq: 0 }); });
    await tick(20);
    expect(await again(a2)).toBe("changed");
    expect(a2.sent).toEqual([]);
  });

  it("opens the answer box of the thread when it is opened to be answered", async () => {
    const net = relay(), asha = await person(net, ASHA), ben = await person(net, BEN, { focus: null });
    await start(asha);
    await act(async () => { ben.asks?.open(T, true); }); await tick(30);
    expect(document.activeElement?.closest("form[aria-label^=Reply]")).not.toBeNull();
  });
});
