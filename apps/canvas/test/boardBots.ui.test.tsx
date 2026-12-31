// @vitest-environment happy-dom
// Tag a bot on the board in the Comments panel: with the Labs switch off there is no bots strip and `@` lists nothing; with
// it on, the board's bots are listed, `@` offers them in the composer, Enter picks one, and a thread shows what its bot is doing.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { useCollabRoom } from "@mini/kit";
import type { CollabDriverEvent, Kv } from "@mini/sdk";
import type { WireOp } from "@mini/types";
import { BoardBotsBar } from "../src/BoardBotsBar";
import { FeedbackPanel, type FeedbackProps, type FeedbackRoom } from "../src/FeedbackPanel";
import { FEEDBACK_ROOM, newReply, newThread, resolution, threads, validNote, type Note, type Reply, type ReplyId, type Thread, type ThreadId, type ThreadView } from "../src/feedback";
import { BOTS_LIST, BOT_TRIGGER, boardBotsKey, type BoardBot, type TagStatus } from "../src/boardBots";
import { useBoardBots, type BoardBotsView } from "../src/useBoardBots";
import { fakeCollab, relay, teamScope } from "./teamNet";

const need = <T,>(v: T | null | undefined, what: string): T => {
  if (v == null) throw new Error(`Missing ${what}`);
  return v;
};

const T = "t:aaaaaaaaaaaa" as ThreadId;
const FRAME = "f1:1" as const;
const ME = { id: "usr_me", name: "Me" };
const must = <V,>(v: V | null | undefined): V => { if (v == null) throw new Error("missing"); return v; };
const reviewer: BoardBot = { key: "k1", botId: "bot_rev", title: "Reviewer", added: 1 };

function fakeRoom(entries: { id: string; value: Note; seq: number }[]) {
  let stored = 1000;
  return {
    scope: { kind: "workspace", key: "ws", self: ME },
    status: "live", readOnly: false,
    entries: () => [...entries],
    get: (id: string) => entries.find((e) => e.id === id),
    // Like a live room: a stored write answers with the numbered entry, the receipt Comments waits for before it clears a draft.
    update: vi.fn(async (id: string, value: Note) => {
      stored += 1;
      return { id, value, seq: stored, by: ME.id, at: stored };
    }),
    subscribe: () => () => {},
  } as unknown as FeedbackRoom;
}

let host: HTMLElement | null = null;
afterEach(() => { if (host) { render(null, host); host.remove(); host = null; } });

function mount(tagBots?: BoardBotsView, extra: { id: string; value: Reply; seq: number }[] = [], suppliedRoom?: FeedbackRoom, head: Thread = newThread(FRAME, ME, "First pass", 1)) {
  const entries: { id: string; value: Note; seq: number }[] = [{ id: T, value: head, seq: 1 }, ...extra];
  const views: ThreadView[] = [{ id: T, value: head, replies: extra.map((e) => ({ id: e.id as ReplyId, value: e.value })), orphan: false }];
  const el = document.createElement("div");
  host = el;
  document.body.append(el);
  const room = suppliedRoom ?? fakeRoom(entries);
  act(() => {
    render(<FeedbackPanel room={room} state={{ entries, arrangement: {}, peers: [], readOnly: false, status: "live" } as unknown as FeedbackProps["state"]} error={null} views={views}
      focus={FRAME} frameName={() => "Frame 1"} frameExists={() => true} framesReady me={ME} composeRequest={0}
      onShow={() => {}} onClose={() => {}} {...(tagBots ? { tagBots } : {})} />, el);
  });
  return el;
}

const view = (o: Partial<BoardBotsView> = {}): BoardBotsView => ({
  on: true, bots: [reviewer], status: new Map(), mine: null, mineError: null, listMine: vi.fn(), add: vi.fn(async () => null), remove: vi.fn(async () => {}), ...o,
});

async function type(area: HTMLTextAreaElement, value: string) {
  await act(async () => {
    area.value = value;
    area.selectionStart = area.selectionEnd = value.length;
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("keeps a late personal bot list off the next Canvas board", async () => {
  let reply!: (value: unknown) => void;
  const pending = new Promise<unknown>(resolve => { reply = resolve; });
  const mini = { on: () => () => {}, call: vi.fn().mockReturnValueOnce(pending)
    .mockResolvedValueOnce({ bots: [{ id: "fresh", title: "Current bot" }] }) };
  const first = fakeRoom([]), second = fakeRoom([]);
  function Probe({ room, account }: { room: FeedbackRoom; account: string }) {
    const v = useBoardBots({ on: true, mini, room, me: { id: account, name: account }, entries: [],
      kv: undefined, frameName: () => "fixture" });
    return <><button type="button" onClick={v.listMine}>List</button><output>{v.mine?.map(bot => bot.title).join(",") ?? "Not listed"}</output></>;
  }
  const el = document.createElement("div");
  host = el;
  document.body.append(el);
  await act(() => render(<Probe room={first} account="account-one" />, el));
  await act(() => must(el.querySelector("button")).click());
  await act(() => render(<Probe room={second} account="account-two" />, el));
  await act(async () => { must(el.querySelector("button")).click(); });
  expect(el.querySelector("output")?.textContent).toBe("Current bot");
  await act(async () => { reply({ bots: [{ id: "old", title: "Previous account bot" }] }); await pending; });
  expect(el.querySelector("output")?.textContent).toBe("Current bot");
});

it.each(["Retry", "Cancel and reopen"])("recovers a failed Canvas bot list through %s", async (recovery) => {
  const room = fakeRoom([]);
  const mini = { on: () => () => {}, call: vi.fn().mockRejectedValueOnce(new Error("Agent is briefly unavailable"))
    .mockResolvedValueOnce({ bots: [{ id: "fresh", title: "Checklist helper" }] }) };
  function Probe() {
    const view = useBoardBots({ on: true, mini, room, me: ME, entries: [], kv: undefined, frameName: () => "Fixture" });
    return <BoardBotsBar view={view} readOnly={false} />;
  }
  const el = document.createElement("div");
  host = el;
  document.body.append(el);
  const button = (title: string) => need([...el.querySelectorAll("button")].find(b => b.textContent === title), title);
  await act(() => render(<Probe />, el));
  await act(async () => { button("Add a bot").click(); });
  expect(el.textContent).toContain("Mini could not list your bots.");
  expect(el.textContent).not.toContain("You have no bots yet");
  expect(mini.call).toHaveBeenCalledExactlyOnceWith(BOTS_LIST, { limit: 100 });
  if (recovery === "Retry") {
    await act(async () => { button("Retry bot list").click(); });
  } else {
    await act(() => { button("Cancel").click(); });
    await act(async () => { button("Add a bot").click(); });
  }
  expect(mini.call.mock.calls).toEqual([[BOTS_LIST, { limit: 100 }], [BOTS_LIST, { limit: 100 }]]);
  expect(el.querySelector("select")?.textContent).toContain("Checklist helper");
  expect(el.textContent).not.toContain("Mini could not list your bots.");
  expect(el.querySelector(".fb-bots-row")?.textContent).not.toContain("@Checklist helper");
  await act(() => { button("Cancel").click(); });
  await act(() => { button("Add a bot").click(); });
  expect(mini.call).toHaveBeenCalledTimes(2);
  expect(room.update).not.toHaveBeenCalled();
});

it.each(["cold", "Retry", "outside", "parked"] as const)("keeps keyboard context while the bot directory waits: %s", async (from) => {
  const room = fakeRoom([]);
  let deliver: (value: unknown) => void = () => { throw new Error("Missing held directory read"); };
  const pending = new Promise<unknown>(resolve => { deliver = resolve; });
  const call = vi.fn().mockReturnValue(pending);
  if (from === "Retry") call.mockRejectedValueOnce(new Error("Fixture directory unavailable"));
  const mini = { on: () => () => {}, call };
  function Probe() {
    const view = useBoardBots({ on: true, mini, room, me: ME, entries: [], kv: undefined, frameName: () => "Fixture" });
    return <BoardBotsBar view={view} readOnly={false} />;
  }
  const el = document.body.appendChild(document.createElement("div"));
  host = el;
  const outside = document.body.appendChild(document.createElement("button"));
  const foreground = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const html = document.documentElement;
  const button = (label: string) => need([...el.querySelectorAll("button")].find(el => el.textContent === label), label);
  if (from === "parked") html.setAttribute("data-frame-hidden", "");
  try {
    await act(() => render(<Probe />, el));
    const open = button("Add a bot");
    (from === "outside" ? outside : open).focus();
    await act(() => { open.click(); });
    if (from === "Retry") {
      const retry = await vi.waitFor(() => button("Retry bot list"));
      retry.focus();
      await act(() => { retry.click(); });
    }
    const form = need(el.querySelector("form.fb-bots-add"), "the current bot chooser");
    expect(form.textContent).toContain("Listing your bots");
    if (from === "parked") expect(document.activeElement).not.toBe(form);
    else expect(document.activeElement).toBe(from === "outside" ? outside : form);
    outside.focus();
    await act(async () => { deliver({ bots: [{ id: "held", title: "Checklist helper" }] }); await pending; });
    expect(form.querySelector("select")?.value).toBe("held");
    expect(document.activeElement).toBe(outside);
    expect(call.mock.calls).toEqual(Array.from({length: from === "Retry" ? 2 : 1}, () => [BOTS_LIST, { limit: 100 }]));
    expect(room.update).not.toHaveBeenCalled();
  } finally {
    if (from === "parked") html.removeAttribute("data-frame-hidden");
    foreground.mockRestore();
    outside.remove();
  }
});

it.each(["attach", "remove"] as const)("keeps the saved board bot list when storage refuses to %s", async operation => {
  const attaching = operation === "attach";
  const room = fakeRoom([]);
  const key = boardBotsKey(room.scope.key, "canvas");
  let saved: unknown = attaching ? [] : [reviewer];
  let refuse!: (error: Error) => void;
  const pending = new Promise<void>((_, reject) => { refuse = reject; });
  const set = vi.fn(async (_key: string, value: unknown) => { saved = value; }).mockReturnValueOnce(pending);
  const kv = { get: vi.fn(async (name: string) => name === key ? saved : undefined), set } as unknown as Kv;
  const mini = { on: () => () => {}, call: vi.fn(async (action: string) => {
    if (action !== BOTS_LIST) throw new Error("Unexpected bot action in settings-only test");
    return { bots: [{ id: reviewer.botId, title: reviewer.title }] };
  }) };
  function Probe() {
    const tags = useBoardBots({ on: true, mini, room, me: ME, entries: [], kv, frameName: () => "Frame 1" });
    return <FeedbackPanel room={room} state={{ entries: [], arrangement: {}, peers: [], readOnly: false, status: "live" }}
      error={null} views={[]} focus={FRAME} frameName={() => "Frame 1"} frameExists={() => true} framesReady me={ME} composeRequest={0}
      onShow={() => {}} onClose={() => {}} tagBots={tags} />;
  }
  const el = document.createElement("div");
  host = el;
  document.body.append(el);
  await act(() => render(<Probe />, el));
  const named = (label: string) => need([...el.querySelectorAll("button")].find(
    b => b.getAttribute("aria-label") === label || b.textContent?.trim() === label), label);
  const listed = () => !!el.querySelector(".fb-bot");
  const area = need(el.querySelector<HTMLTextAreaElement>('textarea[aria-label="Comment on Frame 1"]'), "comment field");
  if (attaching) {
    await act(async () => named("Add a bot").click());
    const input = need(el.querySelector<HTMLInputElement>('input[placeholder="Design reviews"]'), "Purpose");
    await act(() => { input.value = "Layout review"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  } else await vi.waitFor(() => expect(listed()).toBe(true));
  const action = attaching ? "Add bot" : "Remove Reviewer from this board";
  await act(() => named(action).click());
  await vi.waitFor(() => expect(set).toHaveBeenCalledTimes(1)); // the roster is read again first
  const during = listed();
  await act(async () => { refuse(new Error("Could not save board bot settings")); await pending.catch(() => {}); });
  await vi.waitFor(() => expect(el.textContent).toContain("Could not save board bot settings"));
  expect(listed(), "the confirmed roster must survive the refusal").toBe(!attaching);
  expect(during, "the unconfirmed roster must not become visible").toBe(!attaching);
  expect(saved).toEqual(attaching ? [] : [reviewer]);
  if (attaching) expect(el.querySelector<HTMLInputElement>('input[placeholder="Design reviews"]')?.value).toBe("Layout review");
  await type(area, "Make a note @");
  expect(Boolean(el.querySelector('[aria-label="Bots to tag"]'))).toBe(!attaching);

  await act(async () => named(action).click());
  await vi.waitFor(() => expect(set).toHaveBeenCalledTimes(2));
  await vi.waitFor(() => expect(listed()).toBe(attaching));
  expect(saved).toEqual(attaching ? [expect.objectContaining({ botId: reviewer.botId, purpose: "Layout review" })] : []);
  expect(set.mock.calls.every(([writtenKey]) => writtenKey === key)).toBe(true);
  expect(mini.call.mock.calls).toEqual(attaching ? [[BOTS_LIST, { limit: 100 }]] : []);
  expect(room.update).not.toHaveBeenCalled();
});

describe("a board bot's reply across two Canvas sessions", () => {
  it("answers once when the person has the board and the same bot on two computers", async () => {
    const net = relay(FEEDBACK_ROOM), opts = { validate: validNote, presenceMs: 0, notifySetConfirmation: true };
    const calls: string[] = [];
    const computer = async (name: string) => {
      const c = fakeCollab(teamScope("member", ME), net), room = await c.collab.room<Note, never>(FEEDBACK_ROOM, opts);
      const kv: Kv = { ...c.kv, get: async <V,>(key: string) => (await c.kv.get(key)) as V | undefined };
      await c.kv.set(boardBotsKey(room.scope.key, "canvas"), [reviewer]);
      const mini = { on: () => () => {}, call: vi.fn(async () => { calls.push(name); return { fired: true, status: "done", text: `From the ${name}` }; }) };
      function Probe() {
        const state = useCollabRoom<Note, never>(room);
        useBoardBots({ on: true, room, mini, entries: state.entries, me: ME, kv, frameName: () => "Frame 1" });
        return null;
      }
      const el = document.createElement("div");
      await act(() => render(<Probe />, el));
      await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
      return { room, close: () => { render(null, el); room.close(); } };
    };
    const desk = await computer("desk"), laptop = await computer("laptop");
    try {
      await act(async () => { await desk.room.update(T, newThread(FRAME, ME, "@Reviewer have a look", Date.now()), { ifSeq: 0 }); });
      const replies = () => laptop.room.entries().filter((e) => e.value.kind === "reply").map((e) => e.value.text);
      await vi.waitFor(async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); expect(replies()).toEqual(["From the desk"]); });
      await act(async () => { await laptop.room.update("r:cccccccccccc", newReply(T, ME, "@Reviewer and now?", Date.now()), { ifSeq: 0 }); });
      await vi.waitFor(async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); expect(replies()).toContain("From the laptop"); });
      expect(calls).toEqual(["desk", "laptop"]);
    } finally { desk.close(); laptop.close(); }
  });

  it.each(["confirmed", "refused"] as const)("shows the exact queued tagged reply to a teammate reopening Comments only when %s", async outcome => {
    const net = relay(FEEDBACK_ROOM);
    const local = fakeCollab(teamScope("member", ME), net);
    const recipient = { id: "usr_teammate", name: "Teammate" };
    const recipientScope = teamScope("member", recipient);
    const teammate = fakeCollab(recipientScope, net);
    const neighbor = "t:bbbbbbbbbbbb" as ThreadId;
    const answer = "Keep the heading.";
    const recipientSends = vi.fn();
    const open = net.driver;
    let deliver: ((event: CollabDriverEvent) => void) | undefined;
    let flushQueued: (() => Promise<void>) | undefined;
    const replies = vi.fn();
    vi.spyOn(net, "driver").mockImplementation(ctx => {
      const driver = open(ctx);
      if (ctx.scope.self?.id !== ME.id) return { ...driver, send: async ops => { recipientSends(); return driver.send(ops); } };
      return {
        ...driver,
        listen: cb => { deliver = cb; return driver.listen(cb); },
        send: async (ops: WireOp[]) => {
          if (!ops.some(op => op.op === "set" && (op.value as Note).kind === "reply")) return driver.send(ops);
          replies();
          const head = net.log.at(-1)?.seq ?? 0;
          flushQueued = async () => {
            const result = outcome === "confirmed" ? await driver.send(ops) :
              { head, applied: [], rejected: [{ i: 0, code: "room_changed" }] };
            must(deliver)({ k: "flushed", ops, result, resend: true });
          };
          return { head, applied: [], rejected: [], queued: true };
        },
      };
    });
    const opts = { validate: validNote, presenceMs: 0, notifySetConfirmation: true };
    const room = await local.collab.room<Note, never>(FEEDBACK_ROOM, opts);
    const peer = await teammate.collab.room<Note, never>(FEEDBACK_ROOM, opts);
    const mini = { on: () => () => {}, call: vi.fn(async () => ({ fired: true, status: "done", text: answer })) };
    const kv: Kv = { ...local.kv, get: async <V,>(key: string) => (await local.kv.get(key)) as V | undefined };
    function Probe() {
      const state = useCollabRoom<Note, never>(room);
      const tagBots = useBoardBots({ on: true, room, mini, entries: state.entries, me: ME, kv, frameName: () => "Frame 1" });
      return <FeedbackPanel room={room} state={state} error={null} views={threads(state.entries, () => true)} focus={FRAME}
        frameName={() => "Frame 1"} frameExists={() => true} framesReady me={ME} composeRequest={0}
        onShow={() => {}} onClose={() => {}} tagBots={tagBots} />;
    }
    const receiverMini = { on: () => () => {}, call: vi.fn(async () => ({})) };
    function Receiver({ input, client }: { input: typeof peer; client: typeof teammate }) {
      const state = useCollabRoom<Note, never>(input);
      const kv: Kv = { ...client.kv, get: async <V,>(key: string) => (await client.kv.get(key)) as V | undefined };
      const tagBots = useBoardBots({ on: true, room: input, mini: receiverMini, entries: state.entries, me: recipient, kv, frameName: () => "Frame 1" });
      return <FeedbackPanel room={input} state={state} error={null} views={threads(state.entries, () => true)} focus={FRAME}
        frameName={() => "Frame 1"} frameExists={() => true} framesReady me={recipient} composeRequest={0}
        onShow={() => {}} onClose={() => {}} tagBots={tagBots} />;
    }
    const receiver = document.createElement("div");
    document.body.append(receiver);
    let reopened: typeof peer | undefined;
    const threadRow = (text: string) => [...receiver.querySelectorAll(".fb-thread")]
      .find(row => row.querySelector(".chat-body")?.textContent === text);
    const bodies = (text: string) => [...need(threadRow(text), text).querySelectorAll(".fb-replies .chat-body")].map(row => row.textContent);

    const el = document.createElement("div");
    host = el;
    document.body.append(el);
    const status = () => el.querySelector(".fb-tagstatus")?.textContent;
    try {
      await peer.update(neighbor, newThread(FRAME, recipient, "Unrelated next pass", Date.now()));
      await peer.update("r:cccccccccccc", newReply(neighbor, recipient, answer, Date.now()));
      await teammate.kv.set(boardBotsKey(peer.scope.key, "canvas"), [reviewer]);
      await act(() => render(<Receiver input={peer} client={teammate} />, receiver));
      await local.kv.set(boardBotsKey(room.scope.key, "canvas"), [reviewer]);
      await act(() => render(<Probe />, el));
      await vi.waitFor(() => expect(el.textContent).toContain("@Reviewer"));
      await act(async () => { await room.update(T, newThread(FRAME, ME, "@Reviewer please check", Date.now())); });
      await vi.waitFor(() => expect(room.entries().find(e => e.value.kind === "reply" && e.value.thread === T)?.pending).toBe(true));
      await vi.waitFor(() => expect(threadRow("@Reviewer please check")).toBeTruthy());
      expect(bodies("@Reviewer please check")).toEqual([]);
      expect(bodies("Unrelated next pass")).toEqual([answer]);
      await act(() => render(null, receiver));
      peer.close();
      await vi.waitFor(() => expect(status()).not.toBe("Reviewer is reading the thread…"));
      expect(status()).toBe("Reviewer's reply is waiting for the board to confirm it.");
      await act(async () => { await must(flushQueued)(); });
      await vi.waitFor(() => expect(status()).toBe(outcome === "confirmed" ? "Reviewer answered." :
        "Reviewer answered, but Canvas could not confirm its reply. Look for the answer in the Agent."));
      const logAtReopen = net.log.length, writesAtReopen = recipientSends.mock.calls.length;
      const fresh = fakeCollab(recipientScope, net);
      reopened = await fresh.collab.room<Note, never>(FEEDBACK_ROOM, opts);
      await fresh.kv.set(boardBotsKey(reopened.scope.key, "canvas"), [reviewer]);
      const input = reopened;
      await act(() => render(<Receiver input={input} client={fresh} />, receiver));
      await vi.waitFor(() => expect(threadRow("@Reviewer please check")).toBeTruthy());
      expect(bodies("@Reviewer please check")).toEqual(outcome === "confirmed" ? [answer] : []);
      expect(bodies("Unrelated next pass")).toEqual([answer]);
      const received = reopened.entries().filter(e => e.value.kind === "reply" && e.value.thread === T);
      expect(received).toEqual(outcome === "confirmed" ? [expect.objectContaining({ value: expect.objectContaining({
        text: answer, thread: T, author: { id: "bot:usr_me/bot_rev", name: "Reviewer" },
      }) })] : []);
      expect(net.log).toHaveLength(logAtReopen);
      expect(recipientSends).toHaveBeenCalledTimes(writesAtReopen);
      expect(receiverMini.call).not.toHaveBeenCalled();
      expect(mini.call).toHaveBeenCalledExactlyOnceWith(BOT_TRIGGER, expect.any(Object));
      expect(replies).toHaveBeenCalledTimes(1);
    } finally {
      await act(() => { render(null, el); render(null, receiver); });
      receiver.remove();
      reopened?.close();
      room.close();
      peer.close();
      vi.restoreAllMocks();
    }
  });
});

describe("Tag a bot on the board, in Comments", () => {
  it("shows pending confirmation and submits only one Canvas thread resolution", async () => {
    const room = fakeRoom([{ id: T, value: newThread(FRAME, ME, "First pass", 1), seq: 1 }]);
    let finish!: () => void;
    const waiting = new Promise<void>(resolve => { finish = resolve; });
    const update = vi.mocked(room.update);
    update.mockImplementationOnce(async (id, value) => { await waiting; return { id, value, seq: 2, by: ME.id, at: 2 }; });
    const el = mount(undefined, [], room);
    const resolve = need([...el.querySelectorAll("button")].find(button => button.textContent === "Resolve"), "resolve thread");
    try {
      await act(() => { resolve.click(); resolve.click(); });
      expect(update).toHaveBeenCalledTimes(1);
      expect(update.mock.calls[0]?.[0]).toBe(T);
      expect(update.mock.calls[0]?.[2]).toEqual({ ifSeq: 1 });
      expect(resolve.disabled).toBe(true);
      expect(el.textContent).toContain("Waiting for Canvas to confirm this thread.");
    } finally { await act(async () => { finish(); await waiting; }); }
    expect(resolve.disabled).toBe(false);
    expect(el.textContent).not.toContain("Waiting for Canvas to confirm this thread.");
  });

  it("does not count the last thread as resolved while its Reopen waits", async () => {
    const head = { ...newThread(FRAME, ME, "First pass", 1), ...resolution(ME, 2) };
    const room = fakeRoom([{ id: T, value: head, seq: 1 }]);
    let finish!: () => void;
    const waiting = new Promise<void>(resolve => { finish = resolve; });
    vi.mocked(room.update).mockImplementationOnce(async () => {
      await waiting;
      throw new Error("Fixture declined the reopen");
    });
    const el = mount(undefined, [], room, head);
    const reopen = need([...el.querySelectorAll("button")].find(button => button.textContent === "Reopen"), "reopen thread");
    const summary = () => el.querySelector(".chat-log > p[role=status]")?.textContent;
    expect(summary()).toContain("Every thread is resolved");
    try {
      await act(() => { reopen.click(); reopen.click(); });
      expect(room.update).toHaveBeenCalledTimes(1);
      expect(reopen.disabled).toBe(true);
      expect(summary()).toBe("0 open, 0 resolved, 1 awaiting confirmation");
    } finally { await act(async () => { finish(); await waiting; }); }
    expect(summary()).toContain("Every thread is resolved");
    expect(reopen.disabled).toBe(false);
  });

  it("does not resolve a Canvas thread from a closed Comments panel", async () => {
    const room = fakeRoom([{ id: T, value: newThread(FRAME, ME, "First pass", 1), seq: 1 }]);
    const el = mount(undefined, [], room);
    const close = need(el.querySelector<HTMLButtonElement>('[aria-label="Close comments"]'), "close comments");
    const resolve = need([...el.querySelectorAll("button")].find(button => button.textContent === "Resolve"), "resolve thread");
    await act(() => { close.click(); resolve.click(); });
    expect(room.update).not.toHaveBeenCalled();
    await act(() => render(null, el));
    el.remove();
    const reopened = mount(undefined, [], room);
    const fresh = need([...reopened.querySelectorAll("button")].find(button => button.textContent === "Resolve"), "resolve after reopen");
    await act(async () => { fresh.click(); });
    expect(room.update).toHaveBeenCalledExactlyOnceWith(T, expect.objectContaining({ resolved: expect.objectContaining({ by: ME }) }), { ifSeq: 1 });
  });

  it("shows nothing new with the switch off", async () => {
    const el = mount();
    expect(el.querySelector("[aria-label='Bots on this board']")).toBeNull();
    await type(must(el.querySelector<HTMLTextAreaElement>("textarea[aria-label='Comment on Frame 1']")), "@Rev");
    expect(el.querySelector("[aria-label='Bots to tag']")).toBeNull();
  });

  it("lists the board's bots, offers them after @, and Enter picks instead of sending", async () => {
    const el = mount(view());
    expect(el.querySelector("[aria-label='Bots on this board']")?.textContent).toContain("@Reviewer");
    const area = must(el.querySelector<HTMLTextAreaElement>("textarea[aria-label='Comment on Frame 1']"));
    await type(area, "Thoughts @Rev");
    const list = el.querySelector("[aria-label='Bots to tag']");
    expect(list?.textContent).toContain("@Reviewer");
    await act(async () => { area.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    expect(area.value).toBe("Thoughts @Reviewer ");
    expect(el.querySelector("[aria-label='Bots to tag']")).toBeNull();
  });

  it("leaves reverse Tab to the browser without inserting a comment bot", async () => {
    const el = mount(view());
    const area = must(el.querySelector<HTMLTextAreaElement>("textarea[aria-label='Comment on Frame 1']"));
    await type(area, "Thoughts @Rev");
    expect(el.querySelector("[aria-label='Bots to tag']")).not.toBeNull();
    const back = new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true });
    await act(() => { area.dispatchEvent(back); });
    expect(back.defaultPrevented).toBe(false);
    expect(area.value).toBe("Thoughts @Rev");
    expect(el.querySelector("[aria-label='Bots to tag']")).toBeNull();

    await type(area, "Thoughts @Re");
    const forward = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    await act(() => { area.dispatchEvent(forward); });
    expect(forward.defaultPrevented).toBe(true);
    expect(area.value).toBe("Thoughts @Reviewer ");
  });

  it("inserts the keyboard-selected bot without letting an old tag replace it", async () => {
    const el = mount(view({ bots: [
      { ...reviewer, title: "Review brief" },
      { key: "k2", botId: "bot_full", title: "Review full", added: 2 },
    ] }));
    const area = must(el.querySelector<HTMLTextAreaElement>("textarea[aria-label='Comment on Frame 1']"));
    await type(area, "Thoughts @Rev");
    const rows = el.querySelectorAll<HTMLButtonElement>(".fb-taglist button");
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain("Review brief");
    expect(rows[1]?.textContent).toContain("Review full");
    const key = (key: string) => area.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    await act(() => { key("ArrowDown"); key("Enter"); need(rows[0], "first bot row").click(); });
    expect(area.value).toBe("Thoughts @Review full ");
    expect(el.querySelector("[aria-label='Bots to tag']")).toBeNull();
    expect(el.textContent).not.toContain("Thoughts @Review full");
  });

  it("ignores an old Canvas bot suggestion immediately after Escape", async () => {
    const room = fakeRoom([]);
    const el = mount(view(), [], room);
    const area = must(el.querySelector<HTMLTextAreaElement>('textarea[aria-label="Comment on Frame 1"]'));
    await type(area, "Thoughts @Rev");
    const tag = must(el.querySelector<HTMLButtonElement>(".fb-taglist button"));
    await act(() => {
      area.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      tag.click();
    });
    expect(area.value).toBe("Thoughts @Rev");
    expect(el.querySelector(".fb-taglist")).toBeNull();
    expect(room.update).not.toHaveBeenCalled();

    await type(area, "More thoughts @Rev");
    await act(() => { must(el.querySelector<HTMLButtonElement>(".fb-taglist button")).click(); });
    expect(area.value).toBe("More thoughts @Reviewer ");
    expect(room.update).not.toHaveBeenCalled();
  });

  it("keeps a teammate reply open when Escape is held after dismissing bot tags", async () => {
    // Replying needs the room to know the thread is open, so the room must hold it.
    const room = fakeRoom([{ id: T, value: newThread(FRAME, ME, "First pass", 1), seq: 1 }]);
    const el = mount(view(), [], room);
    const reply = () => must([...el.querySelectorAll("button")].find(b => b.textContent === "Reply"));
    await act(() => { reply().click(); });
    const area = must(el.querySelector<HTMLTextAreaElement>('textarea[aria-label="Reply to You"]'));
    const draft = "Thoughts @Rev";
    await type(area, draft);
    expect(el.querySelector("[aria-label='Bots to tag']")).not.toBeNull();
    const pressEscape = (repeat = false) => area.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", repeat, bubbles: true, cancelable: true }));
    await act(() => { pressEscape(); });
    expect(el.querySelector("[aria-label='Bots to tag']")).toBeNull();
    await act(() => { pressEscape(true); });
    expect(el.querySelector('textarea[aria-label="Reply to You"]')).toBe(area);
    expect(document.activeElement).toBe(area);
    expect(area.value).toBe(draft);
    await act(() => { pressEscape(); });
    expect(el.querySelector('textarea[aria-label="Reply to You"]')).toBeNull();
    await act(() => { reply().click(); });
    expect(el.querySelector<HTMLTextAreaElement>('textarea[aria-label="Reply to You"]')?.value).toBe(draft);
    expect(room.update).not.toHaveBeenCalled();
  });

  it("keeps a reply unsent when a teammate resolves its thread before the view updates", async () => {
    const open = newThread(FRAME, ME, "First pass", 1);
    const entry = { id: T, value: open, seq: 1 };
    const room = fakeRoom([entry]);
    const el = mount(undefined, [], room);
    const reply = must([...el.querySelectorAll("button")].find(b => b.textContent === "Reply"));
    await act(() => { reply.click(); });
    const area = must(el.querySelector<HTMLTextAreaElement>('textarea[aria-label="Reply to You"]'));
    const draft = "Try the alternate layout";
    await type(area, draft);
    const form = must(area.closest("form"));
    const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    entry.value = { ...open, ...resolution({ id: "usr_asha", name: "Asha" }, 2) };
    entry.seq++;
    await act(async () => { submit(); });
    expect(room.update).not.toHaveBeenCalled();
    expect(area.value).toBe(draft);
    expect(el.textContent).toContain("This thread is no longer open for replies.");

    entry.value = { ...open, ...resolution(null, 3) };
    entry.seq++;
    await act(async () => { submit(); });
    // A new reply is written only if no entry holds its id yet (ifSeq: 0), so a retry never overwrites another note.
    expect(room.update).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({ thread: T, text: draft }), { ifSeq: 0 });
    expect(el.textContent).not.toContain("This thread is no longer open for replies.");
  });

  it.each(["board", "account"])("reopens a blank bot attachment form after switching %s", async changed => {
    const first = fakeRoom([]);
    const destination = changed === "board" ? { ...first, scope: { ...first.scope, key: "next-board" } } : first;
    const owner = changed === "account" ? { id: "usr_next", name: "Next" } : ME;
    const critic = { id: "critic", title: "Critic" };
    const add = vi.fn(async () => null);
    const v = view({ mine: [critic], add });
    const el = document.createElement("div");
    host = el;
    document.body.append(el);
    function show(room: FeedbackRoom, me: typeof ME) {
      render(<FeedbackPanel room={room} state={{ entries: [], arrangement: {}, peers: [], readOnly: false, status: "live" } as unknown as FeedbackProps["state"]}
        error={null} views={[]} focus={FRAME} frameName={() => "Frame 1"} frameExists={() => true} framesReady me={me} composeRequest={0}
        onShow={() => {}} onClose={() => {}} tagBots={v} />, el);
    }
    const button = (label: string) => must([...el.querySelectorAll("button")].find(b => b.textContent === label));
    const form = () => el.querySelector<HTMLFormElement>("form.fb-bots-add");
    const submit = (node: HTMLFormElement) => node.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    const purpose = (node: HTMLFormElement) => must(node.querySelector("input"));
    const enter = (node: HTMLFormElement, text: string) => {
      const input = purpose(node); input.value = text; input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(() => show(first, ME));
    await act(() => button("Add a bot").click());
    const old = must(form());
    await act(() => enter(old, "Draft for the previous context"));
    await act(() => show(destination as FeedbackRoom, owner));
    expect(form()).toBeNull();
    await act(() => { submit(old); });
    expect(add).not.toHaveBeenCalled();
    await act(() => button("Add a bot").click());
    const fresh = must(form());
    expect(purpose(fresh).value).toBe("");
    await act(async () => { enter(fresh, "Only for this context"); submit(fresh); });
    expect(add).toHaveBeenCalledExactlyOnceWith(critic, "Only for this context");
  });

  it("blocks old bot add and remove controls after closing Comments", async () => {
    const crit = { id: "bot_crit", title: "Critic" };
    const add = vi.fn(async () => null);
    const remove = vi.fn(async () => {});
    const v = view({ mine: [crit], add, remove });
    const el = mount(v);
    const button = (parent: HTMLElement, label: string) => must([...parent.querySelectorAll("button")].find(b => b.textContent === label));
    const submit = (parent: HTMLElement) => must(parent.querySelector("form.fb-bots-add"))
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    const removeButton = (parent: HTMLElement) => must(parent.querySelector<HTMLButtonElement>('[aria-label="Remove Reviewer from this board"]'));
    await act(() => button(el, "Add a bot").click());
    await act(() => {
      must(el.querySelector<HTMLButtonElement>('[aria-label="Close comments"]')).click();
    });
    await act(async () => removeButton(el).click());
    await act(async () => { submit(el); });
    expect(add).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    await act(() => render(null, el));
    el.remove();
    const fresh = mount(v);
    await act(() => button(fresh, "Add a bot").click());
    await act(async () => { submit(fresh); });
    expect(add).toHaveBeenCalledExactlyOnceWith(crit, "");
    await act(async () => removeButton(fresh).click());
    expect(remove).toHaveBeenCalledExactlyOnceWith("k1");
  });

  it.each(["trigger", "outside", "retargeted"] as const)("moves focus into ready Add a bot only from its own trigger: %s", async from => {
    const v = view({ mine: [{ id: "bot_ready", title: "Ready bot" }] });
    const el = mount(v);
    const open = must([...el.querySelectorAll("button")].find(b => b.textContent === "Add a bot"));
    const outside = document.body.appendChild(document.createElement("button"));
    try {
      (from === "outside" ? outside : open).focus();
      await act(() => {
        open.click();
        if (from === "retargeted") outside.focus();
      });
      const select = must(el.querySelector<HTMLSelectElement>(".fb-bots-add select"));
      expect(select.disabled).toBe(false);
      expect(select.value).toBe("bot_ready");
      expect(document.activeElement).toBe(from === "trigger" ? select : outside);
      expect(v.listMine).not.toHaveBeenCalled();
      expect(v.add).not.toHaveBeenCalled();
    } finally { outside.remove(); }
  });

  it("asks for my bots when adding one, and removes one", async () => {
    const v = view();
    const el = mount(v);
    const add = must([...el.querySelectorAll("button")].find((b) => b.textContent === "Add a bot"));
    await act(async () => { add.click(); });
    expect(v.listMine).toHaveBeenCalled();
    const remove = must(el.querySelector<HTMLButtonElement>("button[aria-label='Remove Reviewer from this board']"));
    await act(async () => { remove.click(); });
    expect(v.remove).toHaveBeenCalledWith("k1");
  });

  it("waits for one bot removal and leaves it retryable if the board refuses", async () => {
    let finish!: () => void;
    let refused = false;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const remove = vi.fn(async () => {
      await pending;
      if (refused) throw new Error("Fixture refused removal.");
    });
    const v = view({ remove });
    const el = mount(v);
    const removeButton = must(el.querySelector<HTMLButtonElement>('[aria-label="Remove Reviewer from this board"]'));
    try {
      await act(() => { removeButton.click(); removeButton.click(); });
      expect(remove).toHaveBeenCalledExactlyOnceWith("k1");
      expect(removeButton.disabled).toBe(true);
      refused = true;
    } finally {
      await act(async () => { finish(); await pending; });
    }
    expect(el.textContent).toContain("Fixture refused removal.");
    expect(el.textContent).toContain("@Reviewer");
    expect(removeButton.disabled).toBe(false);
    refused = false;
    await act(async () => { removeButton.click(); });
    expect(remove).toHaveBeenCalledTimes(2);
    expect(el.textContent).not.toContain("Fixture refused removal.");
  });

  it("waits for a composed bot purpose before adding it to the board", async () => {
    const crit = { id: "bot_crit", title: "Critic" };
    const add = vi.fn(async () => null);
    const el = mount(view({ mine: [crit], add }));
    const button = (label: string) => must([...el.querySelectorAll("button")].find(b => b.textContent === label));
    await act(() => button("Add a bot").click());
    const form = must(el.querySelector<HTMLFormElement>(".fb-bots-add"));
    const purpose = must(form.querySelector("input"));
    const fire = (name: string) => purpose.dispatchEvent(new Event(name, { bubbles: true }));
    const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await act(() => {
      fire("compositionstart"); purpose.value = "デザ"; fire("input"); submit();
    });
    expect(add).not.toHaveBeenCalled();
    expect(button("Add bot").disabled).toBe(true);
    await act(() => {
      purpose.value = "デザインレビュー"; fire("compositionend"); submit(); submit();
    });
    expect(add).toHaveBeenCalledExactlyOnceWith(crit, "デザインレビュー");
  });

  it("adds the current bot and purpose once, preserving them when the board refuses", async () => {
    let refuse!: (message: string) => void;
    const held = new Promise<string>(resolve => { refuse = resolve; });
    const crit = { id: "bot_crit", title: "Critic" };
    const add = vi.fn().mockReturnValueOnce(held).mockResolvedValue(null);
    const el = mount(view({ mine: [{ id: "bot_rev", title: "Reviewer" }, crit], add }));
    const button = (label: string) => must([...el.querySelectorAll("button")].find(b => b.textContent === label));
    await act(() => { button("Add a bot").click(); });
    const form = must(el.querySelector<HTMLFormElement>(".fb-bots-add"));
    const bot = must(form.querySelector("select"));
    const purpose = must(form.querySelector("input"));
    const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await act(() => {
      bot.value = crit.id;
      bot.dispatchEvent(new Event("change", { bubbles: true }));
      purpose.value = "Compare design alternatives";
      purpose.dispatchEvent(new Event("input", { bubbles: true }));
      submit(); submit(); button("Cancel").click();
    });
    expect(add).toHaveBeenCalledExactlyOnceWith(crit, "Compare design alternatives");
    expect(el.querySelector(".fb-bots-add")).toBe(form);
    await act(async () => { refuse("Board refused the addition"); await held; });
    expect(el.textContent).toContain("Board refused the addition");
    expect(bot.value).toBe(crit.id);
    expect(purpose.value).toBe("Compare design alternatives");
    await act(async () => { submit(); });
    expect(add).toHaveBeenCalledTimes(2);
    expect(add).toHaveBeenLastCalledWith(crit, "Compare design alternatives");
    expect(el.querySelector(".fb-bots-add")).toBeNull();
  });

  it("gives each tagged bot its own line, and marks my bot's reply as mine and a teammate's as a bot's", () => {
    const status = new Map<ThreadId, TagStatus[]>([[T, [
      { key: "k1", kind: "waiting", bot: "Reviewer" },
      { key: "k2", kind: "answered", bot: "Copy (headlines)" },
    ]]]);
    const mine = { id: "r:bbbbbbbbbbbb", value: newReply(T, { id: "bot:usr_me/bot_rev", name: "Reviewer" }, "Bigger heading.", 2), seq: 2 };
    const theirs = { id: "r:cccccccccccc", value: newReply(T, { id: "bot:usr_asha/bot_x", name: "Critic" }, "Too busy.", 3), seq: 3 };
    const el = mount(view({ status }), [mine, theirs]);
    expect([...el.querySelectorAll(".fb-tagstatus")].map((p) => p.textContent)).toEqual([
      "Reviewer is waiting for your OK in the Agent.",
      "Copy (headlines) answered.",
    ]);
    expect([...el.querySelectorAll(".fb-replies .chat-who")].map((w) => w.textContent)).toEqual(["Reviewer Your bot", "Critic Bot"]);
  });
});

it("keeps attached bots visible in view-only mode without offering edits", async () => {
  const v = view({ mine: [{ id: "bot_new", title: "Checker" }] });
  const el = document.createElement("div");
  host = el;
  document.body.append(el);
  const draw = (readOnly: boolean) => render(<BoardBotsBar view={v} readOnly={readOnly} />, el);
  await act(() => draw(false));
  await act(() => must([...el.querySelectorAll("button")].find(b => b.textContent === "Add a bot")).click());
  const form = must(el.querySelector("form"));
  const remove = must(el.querySelector<HTMLButtonElement>('[aria-label="Remove Reviewer from this board"]'));
  await act(() => draw(true));
  expect(el.textContent).toContain("@Reviewer");
  expect(el.textContent).toContain("view only");
  expect(el.querySelector("form")).toBeNull();
  expect(el.querySelector('[aria-label="Remove Reviewer from this board"]')).toBeNull();
  expect(el.textContent).not.toContain("Add a bot");
  await act(() => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    remove.click();
  });
  expect(v.add).not.toHaveBeenCalled();
  expect(v.remove).not.toHaveBeenCalled();
});

it("sends only completed Canvas feedback, without tagging or posting during composition", async () => {
  const room = fakeRoom([]);
  const el = mount(view(), [], room);
  const area = need(el.querySelector<HTMLTextAreaElement>("textarea[aria-label='Comment on Frame 1']"), "comment field");
  const form = need(area.closest("form"), "comment form");
  await type(area, "Review @Rev");
  const staleTag = need(el.querySelector<HTMLButtonElement>(".fb-taglist button"), "suggestion");
  await act(() => {
    area.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    staleTag.click();
    area.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(area.value).toBe("Review @Rev");
  expect(room.update).not.toHaveBeenCalled();

  await type(area, "Completed review comment");
  await act(() => {
    area.dispatchEvent(new Event("compositionend", { bubbles: true }));
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(room.update).toHaveBeenCalledTimes(1);
  // A new frame comment is created only where no entry exists yet (ifSeq: 0).
  expect(room.update).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ text: "Completed review comment" }), { ifSeq: 0 });
});

it("retires Canvas feedback content while loading or after room access ends", async () => {
  const head = newThread(FRAME, ME, "Cached fixture feedback", 1);
  const entries = [{ id: T, value: head, seq: 1 }];
  const room = fakeRoom(entries);
  const el = document.body.appendChild(document.createElement("div"));
  host = el;
  const show = (status: FeedbackProps["state"]["status"]) => render(<FeedbackPanel room={room}
    state={{ entries, arrangement: {}, peers: [], readOnly: false, status } as unknown as FeedbackProps["state"]}
    error={null} views={[{ id: T, value: head, replies: [], orphan: false }]} focus={FRAME} framesReady
    frameName={() => "Frame 1"} frameExists={() => true} me={ME} composeRequest={0}
    onShow={() => {}} onClose={() => {}} tagBots={view()} />, el);
  await act(() => show("live"));
  const draft = must(el.querySelector<HTMLTextAreaElement>("textarea[aria-label='Comment on Frame 1']"));
  const send = must([...el.querySelectorAll("button")].find(b => b.textContent === "Comment"));
  await type(draft, "Private fixture draft");
  await act(() => show("offline"));
  expect(el.textContent).toContain("Cached fixture feedback");
  expect(el.textContent).toContain("Comments may be out of date");
  for (const status of ["loading", "access-removed", "closed"] as const) {
    await act(() => show(status));
    expect(el.textContent).toContain(status === "loading" ? "Loading comments" : "Comments are no longer available");
    expect(el.textContent).not.toContain("Cached fixture feedback");
    expect(el.textContent).not.toContain("No comments");
    expect(el.querySelector("[aria-label='Bots on this board']")).toBeNull();
    expect(el.querySelector("textarea[aria-label='Comment on Frame 1']")).toBeNull();
    await act(() => send.click());
  }
  expect(room.update).not.toHaveBeenCalled();
  await act(() => show("live"));
  expect(el.textContent).toContain("Cached fixture feedback");
  expect(el.querySelector<HTMLTextAreaElement>("textarea[aria-label='Comment on Frame 1']")?.value).toBe("Private fixture draft");
});


it.each(["Enter", "Tab"])("does not substitute a different comment Bot on %s after teammate removal", async (activate) => {
  const el = document.createElement("div");
  host = el;
  document.body.append(el);
  const room = fakeRoom([]);
  const a = { ...reviewer, title: "Alpha" };
  const b = { ...reviewer, key: "k2", botId: "bot_b", title: "Bravo" };
  const c = { ...reviewer, key: "k3", botId: "bot_c", title: "Charlie" };
  const paint = (bots: BoardBot[]) => act(() => {
    render(<FeedbackPanel room={room} state={{ entries: [], arrangement: {}, peers: [], readOnly: false, status: "live" } as unknown as FeedbackProps["state"]} error={null} views={[]}
      focus={FRAME} frameName={() => "Frame 1"} frameExists={() => true} framesReady me={ME} composeRequest={0}
      onShow={() => {}} onClose={() => {}} tagBots={view({ bots })} />, el);
  });
  await paint([a, b, c]);
  const area = must(el.querySelector<HTMLTextAreaElement>("textarea[aria-label='Comment on Frame 1']"));
  const key = (name: string, options: KeyboardEventInit = {}) => act(() => {
    area.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...options }));
  });
  const active = () => el.querySelector('[aria-label="Bots to tag"] [aria-current=true]')?.textContent;
  await type(area, "Thoughts @");
  await key("ArrowDown");
  expect(active()).toBe("@Bravo");
  await paint([a, c]);
  await key(activate);
  expect(area.value).toBe("Thoughts @");
  expect(active()).toBeUndefined();
  await paint([]);
  await key(activate);
  expect(room.update).not.toHaveBeenCalled();
  await paint([a, c]);
  await key("ArrowDown");
  expect(active()).toBe("@Alpha");
  await key(activate, { isComposing: true });
  expect(area.value).toBe("Thoughts @");
  await key(activate);
  expect(area.value).toBe("Thoughts @Alpha ");
  expect(room.update).not.toHaveBeenCalled();
});

it("does not attach a different personal bot when an explicitly selected bot disappears", async () => {
  const el = document.createElement("div");
  host = el;
  document.body.append(el);
  const alpha = { id: "alpha", title: "Alpha" };
  const bravo = { id: "bravo", title: "Bravo" };
  const add = vi.fn(async () => null);
  const paint = (mine: [typeof alpha, ...typeof alpha[]]) => act(() => {
    render(<BoardBotsBar view={view({ mine, add })} readOnly={false} />, el);
  });
  await paint([alpha, bravo]);
  await act(() => must([...el.querySelectorAll("button")].find(b => b.textContent === "Add a bot")).click());
  const select = must(el.querySelector("select"));
  await act(() => { select.value = bravo.id; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(select.value).toBe(bravo.id);
  await paint([alpha]);
  const submit = () => act(() => {
    must(el.querySelector("form")).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await submit();
  expect(add).not.toHaveBeenCalled();
  expect(el.textContent).toContain("Choose a bot");
  await act(() => { select.value = alpha.id; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await submit();
  expect(add).toHaveBeenCalledExactlyOnceWith(alpha, "");
});

it("keeps a frame comment re-entered during an older send even if the text matches", async () => {
  const room = fakeRoom([]);
  let acknowledge: (() => void) | undefined;
  const held = new Promise<void>(resolve => { acknowledge = resolve; });
  vi.mocked(room.update).mockImplementationOnce(async (id, value) => {
    await held;
    return { id, value, seq: 2, by: ME.id, at: 2 };
  });
  const el = mount(undefined, [], room);
  const area = must(el.querySelector<HTMLTextAreaElement>("textarea[aria-label='Comment on Frame 1']"));
  await type(area, "Review this version");
  await act(async () => { area.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(room.update).toHaveBeenCalledTimes(1);
  await type(area, "Another draft");
  await type(area, "Review this version");
  await act(async () => {
    acknowledge?.(); await held;
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });
  expect(area.value).toBe("Review this version");
  expect(room.update).toHaveBeenCalledTimes(1);
  await act(async () => { area.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(room.update).toHaveBeenCalledTimes(2);
  await vi.waitFor(() => expect(area.value).toBe(""));
});
