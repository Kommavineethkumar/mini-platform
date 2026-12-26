// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { ChatPanel, type CanvasChat } from "../src/ChatPanel";
import { encodeMentions, upsert } from "../src/chat";
import type { ChatMessage } from "@mini/types";

const root = document.createElement("div");
afterEach(() => { render(null, root); root.remove(); });

it("keeps earlier Canvas chat reading position and does not mark an unseen teammate message as read", async () => {
  const messages = (n: number): ChatMessage[] => Array.from({ length: n }, (_, i) => ({
    id: `message-${i + 1}`, seq: i + 1, conversation: "fixture", from: "user:usr_reviewer",
    body: `Teammate message ${i + 1}`, mentions: [], hops: 0, at: i + 1,
  }));
  const chat: CanvasChat = {
    identity: "fixture", status: "ready", error: null, conversation: null, canWrite: false,
    items: [], failed: {}, refusals: [], dismissRefusal: async () => false, names: {}, me: "user:usr_me",
    unread: 0, send: vi.fn(async () => undefined), async readSendReceipt() { return undefined; }, markRead() {},
  };
  const markRead = vi.fn<(seq: number) => void>();
  const paint = (n: number) => render(<ChatPanel chat={{ ...chat, items: messages(n), markRead: () => markRead(n) }} peers={[]} onClose={() => {}} />, root);
  document.body.append(root);
  await act(() => paint(5));
  expect(markRead.mock.calls).toEqual([[5]]);
  const list = root.querySelector<HTMLOListElement>('[role="log"] ol');
  if (!list) throw new Error("Missing rendered conversation");
  let top = 0;
  const max = () => list.children.length * 100 - 200;
  Object.defineProperties(list, {
    clientHeight: { get: () => 200 },
    scrollHeight: { get: () => max() + 200 },
    scrollTop: { get: () => top, set: value => { top = Math.min(max(), Math.max(0, value)); } },
    // A new message glides down for a reader at the end; the glide lands where the jump would.
    scrollTo: { value: (o: ScrollToOptions) => { list.scrollTop = o.top ?? top; } },
  });
  const scrollTo = (where: number) => {
    list.scrollTop = where;
    list.dispatchEvent(new Event("scroll"));
  };
  scrollTo(110);
  await act(() => paint(6));
  expect(list.textContent).toContain("Teammate message 6");
  expect(list.scrollTop, "a teammate reply must not move an earlier reading position").toBe(110);
  expect(markRead.mock.calls, "message 6 is below the viewport and must remain unread").toEqual([[5]]);
  document.dispatchEvent(new Event("visibilitychange"));
  expect(markRead.mock.calls).toEqual([[5]]);

  scrollTo(max());
  expect(markRead.mock.calls).toEqual([[5], [6]]);
  await act(() => paint(7));
  expect(list.textContent).toContain("Teammate message 7");
  expect(list.scrollTop).toBe(max());
  expect(markRead.mock.calls).toEqual([[5], [6], [7]]);
  expect(chat.send).not.toHaveBeenCalled();
});

it.each(["peer behind pending tail", "pending tail removed"] as const)("shows only confirmed new teammate activity while reading earlier (%s)", async change => {
  const peerMessage = (seq: number): ChatMessage => ({
    id: `peer-${seq}`, seq, conversation: "fixture", from: "user:usr_reviewer",
    body: `Teammate message ${seq}`, mentions: [], hops: 0, at: seq,
  });
  const older = [1, 2, 3, 4, 5].map(peerMessage);
  const pending: ChatMessage = { pending: true, clientId: "mine-pending", conversation: "fixture", from: "user:usr_me", body: "My pending note", at: 10 };
  const withPending = upsert(older, pending);
  const markRead = vi.fn<(seq: number) => void>();
  const chat: CanvasChat = {
    identity: "fixture", status: "ready", error: null, conversation: null, canWrite: true,
    items: [], failed: {}, refusals: [], dismissRefusal: async () => false, names: {}, me: "user:usr_me", unread: 0,
    send: vi.fn(async () => undefined), async readSendReceipt() { return undefined; }, markRead() {},
  };
  const paint = (items: ChatMessage[]) => render(<ChatPanel chat={{ ...chat, items, markRead: () => {
    markRead(items.reduce((max, m) => m.pending ? max : Math.max(max, m.seq), 0));
  } }} peers={[]} onClose={() => {}} />, root);
  document.body.append(root);
  await act(() => paint(withPending));
  expect(markRead.mock.calls).toEqual([[5]]);
  const list = root.querySelector<HTMLOListElement>('[role="log"] ol');
  if (!list) throw new Error("Missing rendered conversation");
  let top = 110;
  Object.defineProperties(list, {
    clientHeight: { get: () => 200 },
    scrollHeight: { get: () => list.children.length * 100 },
    scrollTop: { get: () => top, set: value => { top = Math.min(list.scrollHeight - 200, Math.max(0, value)); } },
    scrollTo: { value: (o: ScrollToOptions) => { if (o.top !== undefined) list.scrollTop = o.top; } },
  });
  list.dispatchEvent(new Event("scroll"));
  const cue = () => root.querySelector<HTMLButtonElement>(".chat-new");
  expect(cue()).toBeNull();

  const next = change === "peer behind pending tail" ? upsert(withPending, peerMessage(6)) : older;
  await act(() => paint(next));
  expect(list.scrollTop).toBe(110);
  expect(markRead.mock.calls).toEqual([[5]]);
  expect(chat.send).not.toHaveBeenCalled();
  if (change === "pending tail removed") {
    expect(cue(), "revealing an old known row is not a new message").toBeNull();
    await act(() => paint(upsert(older, peerMessage(6))));
  } else {
    expect(list.lastElementChild?.textContent).toContain("My pending note");
    expect(list.textContent).toContain("Teammate message 6");
  }
  const newest = cue();
  expect(newest?.textContent?.trim()).toBe("New messages");
  expect(list.scrollTop).toBe(110);
  expect(markRead.mock.calls).toEqual([[5]]);
  await act(() => newest?.click());
  expect(markRead.mock.calls).toEqual([[5], [6]]);
  expect(cue()).toBeNull();
  expect(chat.send).not.toHaveBeenCalled();
});

// BoardView folds the shell's parked state into readingVisible: a parked pane keeps a visible document.
it("does not mark Canvas chat read while the reading view is not shown, and marks it once when shown again", async () => {
  const messages = (n: number): ChatMessage[] => Array.from({ length: n }, (_, i) => ({
    id: `message-${i + 1}`, seq: i + 1, conversation: "fixture", from: "user:usr_reviewer",
    body: `Teammate message ${i + 1}`, mentions: [], hops: 0, at: i + 1,
  }));
  const chat: CanvasChat = {
    identity: "fixture", status: "ready", error: null, conversation: null, canWrite: false,
    items: [], failed: {}, refusals: [], dismissRefusal: async () => false, names: {}, me: "user:usr_me",
    unread: 0, send: vi.fn(async () => undefined), async readSendReceipt() { return undefined; }, markRead() {},
  };
  const markRead = vi.fn<(seq: number) => void>();
  const paint = (n: number, readingVisible: boolean) => render(
    <ChatPanel chat={{ ...chat, items: messages(n), markRead: () => markRead(n) }} peers={[]} readingVisible={readingVisible} onClose={() => {}} />,
    root,
  );
  document.body.append(root);
  await act(() => paint(5, true));
  expect(markRead.mock.calls).toEqual([[5]]);

  await act(() => paint(6, false));
  expect(root.textContent).toContain("Teammate message 6");
  document.dispatchEvent(new Event("visibilitychange"));
  expect(markRead.mock.calls, "a message that arrives while the pane is parked stays unread").toEqual([[5]]);

  await act(() => paint(6, true));
  expect(markRead.mock.calls, "shown again while following the latest message: read once").toEqual([[5], [6]]);
});

it.each(["same chat", "different chat", "old messages", "my own message"] as const)(
  "keeps the earlier reader's exact new teammate cue after parking: %s", async (change) => {
    const message = (seq: number, from: "user:usr_me" | "user:usr_reviewer" = "user:usr_reviewer"): ChatMessage => ({
      id: `peer-${seq}`, seq, conversation: "fixture", from,
      body: `Teammate message ${seq}`, mentions: [], hops: 0, at: seq,
    });
    const initial = [1, 2, 3, 4, 5].map(seq => message(seq));
    const markRead = vi.fn<(seq: number) => void>();
    const chat: CanvasChat = {
      identity: "fixture", status: "ready", error: null, conversation: null, canWrite: false,
      items: [], failed: {}, refusals: [], dismissRefusal: async () => false, names: {}, me: "user:usr_me",
      unread: 0, send: vi.fn(async () => undefined), async readSendReceipt() { return undefined; }, markRead() {},
    };
    const paint = (items: ChatMessage[], shown: boolean, identity = chat.identity) => render(
      <ChatPanel chat={{ ...chat, identity, items, markRead: () => markRead(items.length) }} peers={[]}
        readingVisible={shown} onClose={() => {}} />,
      root,
    );
    document.body.append(root);
    await act(() => paint(initial, true));
    const list = root.querySelector<HTMLOListElement>('[role="log"] ol');
    if (!list) throw new Error("Missing rendered conversation");
    let top = 110;
    Object.defineProperties(list, {
      clientHeight: { get: () => 200 },
      scrollHeight: { get: () => list.children.length * 100 },
      scrollTop: { get: () => top, set: value => { top = Math.min(list.scrollHeight - 200, Math.max(0, value)); } },
      scrollTo: { value: (o: ScrollToOptions) => { if (o.top !== undefined) list.scrollTop = o.top; } },
    });
    list.dispatchEvent(new Event("scroll"));
    await act(() => paint(initial, false));
    const newest = (seq: number): ChatMessage => change === "my own message"
      ? message(seq, "user:usr_me")
      : message(seq);
    const updated = change === "old messages" ? [...initial] : [...initial, newest(6), newest(7)];
    const identity = change === "different chat" ? "other fixture" : chat.identity;
    await act(() => paint(updated, false, identity));
    const cue = () => root.querySelector<HTMLButtonElement>(".chat-new");
    expect(cue()).toBeNull();
    expect(markRead.mock.calls).toEqual([[5]]);
    await act(() => paint(updated, true, identity));
    if (change === "same chat") {
      expect(cue()?.textContent?.trim()).toBe("New messages");
      expect(list.scrollTop).toBe(110);
      expect(markRead.mock.calls).toEqual([[5]]);
      await act(() => cue()?.click());
      expect(markRead.mock.calls).toEqual([[5], [7]]);
      expect(list.scrollTop).toBe(list.scrollHeight - list.clientHeight);
      expect(cue()).toBeNull();
    } else {
      expect(cue()).toBeNull();
      if (change !== "different chat") {
        expect(list.scrollTop).toBe(110);
        expect(markRead.mock.calls).toEqual([[5]]);
      }
    }
    expect(chat.send).not.toHaveBeenCalled();
  },
);

it.each(["typing", "choosing a teammate"])("sends exactly what is in the Canvas composer after %s before repaint", async (edit) => {
  const send = vi.fn(async () => undefined);
  const chat: CanvasChat = {
    identity: "fixture", status: "ready", error: null, conversation: null, canWrite: true,
    items: [], failed: {}, refusals: [], dismissRefusal: async () => true, me: "user:usr_me",
    names: { "user:usr_reviewer": "Reviewer" }, unread: 0, send,
    async readSendReceipt() { return undefined; }, markRead() {},
  };
  document.body.append(root);
  await act(() => render(<ChatPanel chat={chat} peers={[]} onClose={() => {}} />, root));
  const input = root.querySelector('[aria-label="Message"]') as HTMLTextAreaElement;
  const type = (value: string) => {
    input.value = value;
    input.setSelectionRange(value.length, value.length);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await act(() => type(edit === "typing" ? "Old wording" : "Ready for @Rev"));
  const submit = [...root.querySelectorAll("button")].find(b => b.textContent === "Send");
  if (!submit) throw new Error("no Send button");
  await act(() => {
    if (edit === "typing") type("Revised wording");
    else root.querySelector('[role="option"]')?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    submit.click();
    submit.click();
  });
  const expected = edit === "typing" ? "Revised wording" : encodeMentions("Ready for @Reviewer ", [{ address: "user:usr_reviewer", name: "Reviewer" }]).trim();
  expect(send).toHaveBeenCalledExactlyOnceWith(expected, undefined);
});

it.each(["typed text", "live field", "first composition", "interim composition"] as const)("does not restore a saved Canvas chat draft over %s before repaint", async entry => {
  const saved = { v: 1 as const, id: "saved-fixture", text: "Earlier private wording", picked: [] };
  const send = vi.fn(async () => undefined);
  const chat: CanvasChat = {
    identity: "fixture", status: "ready", error: null, conversation: null, canWrite: true,
    items: [], failed: {}, refusals: [], dismissRefusal: async () => true, me: "user:usr_me",
    names: {}, unread: 0, send,
    async readSendReceipt() { return undefined; }, markRead() {},
  };
  const save = vi.fn(async () => {});
  const remove = vi.fn(async () => {});
  const exchange = vi.fn(async () => true);
  const kv: import("@mini/sdk").Kv = {
    async get<T>(key: string) { return key === "draft" ? saved as T : undefined; },
    set: save, delete: remove, compareExchange: exchange, list: async () => [],
  };
  document.body.append(root);
  await act(() => render(<ChatPanel chat={chat} peers={[]} onClose={() => {}}
    draftStorage={{ kv, key: "draft", workspace: "fixture-workspace" }} />, root));
  const input = root.querySelector('[aria-label="Message"]') as HTMLTextAreaElement;
  const restore = () => [...root.querySelectorAll("button")].find(b => b.textContent === "Use saved draft") as HTMLButtonElement;
  const type = (value: string) => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await vi.waitFor(() => expect(input.value).toBe(saved.text));
  await act(() => type(""));
  const oldRestore = restore();
  expect(oldRestore.disabled).toBe(false);
  const composing = entry === "first composition" || entry === "interim composition";
  const interim = entry === "first composition" ? "" : "New private wording";
  const focus = composing ? input : oldRestore;
  focus.focus();
  expect(document.activeElement).toBe(focus);
  await act(() => {
    if (composing) input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    if (entry === "typed text") type(interim);
    else input.value = interim; // A native field update can precede the committed input event.
    oldRestore.click();
  });
  expect(input.value).toBe(interim);
  expect(document.activeElement).toBe(focus);
  expect(root.querySelector<HTMLTextAreaElement>('[aria-label="Saved unsent chat draft"]')?.value).toBe(saved.text);
  if (composing) {
    await act(() => {
      input.value = "確定したメッセージ";
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: input.value }));
    });
    expect(input.value).toBe("確定したメッセージ");
    expect(restore().disabled).toBe(true);
  }
  await act(() => type(""));
  await act(() => restore().click());
  expect(input.value).toBe(saved.text);
  expect(send).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
  expect(exchange).not.toHaveBeenCalled();
});

it.each(["new query before Enter", "stale pointer option"] as const)("keeps Canvas chat private during %s", async action => {
  const send = vi.fn(async () => undefined);
  const chat: CanvasChat = {
    identity: "fixture", status: "ready", error: null, conversation: null, canWrite: true,
    items: [], failed: {}, refusals: [], dismissRefusal: async () => true, me: "user:usr_me",
    names: { "user:usr_reviewer": "Reviewer", "user:usr_tester": "Tester" }, unread: 0, send,
    async readSendReceipt() { return undefined; }, markRead() {},
  };
  document.body.append(root);
  await act(() => render(<ChatPanel chat={chat} peers={[]} onClose={() => {}} />, root));
  const input = root.querySelector<HTMLTextAreaElement>('[aria-label="Message"]');
  if (!input) throw new Error("Missing Canvas chat composer");
  const type = (value: string) => {
    input.value = value;
    input.setSelectionRange(value.length, value.length);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const enter = () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); };
  await act(() => type(action === "new query before Enter" ? "Earlier" : "Hi @Rev"));
  const old = root.querySelector('[role="option"]');
  await act(() => {
    type("Ready for @Tes");
    if (action === "new query before Enter") enter();
    else old?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  });
  expect(send).not.toHaveBeenCalled();
  if (action === "stale pointer option") {
    expect(input.value).toBe("Ready for @Tes");
    expect(root.querySelector('[role="option"]')?.textContent).toBe("Tester");
    await act(() => enter());
  }
  expect(input.value).toBe("Ready for @Tester ");
  expect(send).not.toHaveBeenCalled();
  await act(() => enter());
  expect(send).toHaveBeenCalledExactlyOnceWith(encodeMentions("Ready for @Tester ", [{ address: "user:usr_tester", name: "Tester" }]).trim(), undefined);
});

it.each(["edited", "unchanged"] as const)("discards the saved Canvas chat copy while keeping an %s composer correctly", async (mode) => {
  const saved = { v: 1 as const, id: "fixture-draft", text: "Saved wording", picked: [] };
  const send = vi.fn(async () => undefined);
  const chat: CanvasChat = {
    identity: "fixture", status: "ready", error: null, conversation: null, canWrite: true,
    items: [], failed: {}, refusals: [], dismissRefusal: async () => true, me: "user:usr_me",
    names: {}, unread: 0, send,
    async readSendReceipt() { return undefined; }, markRead() {},
  };
  const remove = vi.fn(async () => true);
  const kv: import("@mini/sdk").Kv = {
    async get<T>(key: string) { return key === "draft" ? saved as T : undefined; },
    set: vi.fn(async () => {}), delete: vi.fn(async () => {}), list: async () => [], compareExchange: remove,
  };
  document.body.append(root);
  await act(() => render(<ChatPanel chat={chat} peers={[]} onClose={() => {}}
    draftStorage={{ kv, key: "draft", workspace: "fixture-workspace" }} />, root));
  const input = root.querySelector<HTMLTextAreaElement>('[aria-label="Message"]');
  if (!input) throw new Error("Missing Canvas chat composer");
  await vi.waitFor(() => expect(input.value).toBe(saved.text));
  const discard = [...root.querySelectorAll("button")].find(button => button.textContent === "Discard saved draft");
  if (!discard) throw new Error("Missing saved draft control");
  await act(async () => {
    if (mode === "edited") {
      input.value = "New private wording";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    discard.click();
  });
  expect(remove).toHaveBeenCalledExactlyOnceWith("draft", saved, undefined, "fixture-workspace");
  await vi.waitFor(() => expect([...root.querySelectorAll("button")].some(button => button.textContent === "Discard saved draft")).toBe(false));
  expect(input.value).toBe(mode === "edited" ? "New private wording" : "");
  expect(send).not.toHaveBeenCalled();
});

it("does not send from the Canvas chat button until composition ends", async () => {
  const send = vi.fn(async () => undefined);
  const chat: CanvasChat = {
    identity: "fixture", status: "ready", error: null, conversation: null, canWrite: true,
    items: [], failed: {}, refusals: [], dismissRefusal: async () => true, me: "user:usr_me",
    names: {}, unread: 0, send,
    async readSendReceipt() { return undefined; }, markRead() {},
  };
  document.body.append(root);
  await act(() => render(<ChatPanel chat={chat} peers={[]} onClose={() => {}} />, root));
  const field = root.querySelector<HTMLTextAreaElement>('[aria-label="Message"]');
  const button = [...root.querySelectorAll("button")].find(item => item.textContent === "Send");
  if (!field || !button) throw new Error("Missing chat composer");
  const type = (text: string) => {
    field.value = text;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await act(() => {
    field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    type("途中");
  });
  await act(() => {
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    button.click();
  });
  expect(send).not.toHaveBeenCalled();
  expect(field.value).toBe("途中");
  await act(() => {
    field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    type("完成した文字");
    button.click();
  });
  expect(send).toHaveBeenCalledExactlyOnceWith("完成した文字", undefined);
});


it.each(["Send button", "Enter key"] as const)("does not deliver an unsent Canvas chat draft from a queued %s while Close is under review", async trigger => {
  const send = vi.fn(async () => undefined);
  const close = vi.fn();
  const chat: CanvasChat = {
    identity: "fixture", status: "ready", error: null, conversation: null, canWrite: true,
    items: [], failed: {}, refusals: [], dismissRefusal: async () => false, names: {}, me: "user:usr_me",
    unread: 0, send, async readSendReceipt() { return undefined; }, markRead() {},
  };
  document.body.append(root);
  await act(() => render(<ChatPanel chat={chat} peers={[]} onClose={close} />, root));
  const input = root.querySelector<HTMLTextAreaElement>('[aria-label="Message"]');
  const current = root.querySelector<HTMLButtonElement>('button[aria-label="Close chat"]');
  const submit = root.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (!input || !current || !submit) throw new Error("Missing Canvas chat controls");
  const draft = "  Private text not ready to send\nyet.  ";
  await act(() => {
    input.value = draft;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => {
    current.click();
    expect(submit.isConnected).toBe(true);
    if (trigger === "Send button") submit.click();
    else input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  expect(send).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  expect(input.value).toBe(draft);
  const keep = [...root.querySelectorAll("button")].find(b => b.textContent === "Keep chat open");
  if (!keep) throw new Error("Missing Close confirmation");
  await act(() => keep.click());
  expect(input.value).toBe(draft);
  expect(send).not.toHaveBeenCalled();
  await act(() => { submit.click(); submit.click(); });
  expect(send).toHaveBeenCalledExactlyOnceWith(draft.trim(), undefined);
  expect(close).not.toHaveBeenCalled();
});

it.each(["header", "toolbar", "open discard review"] as const)("protects unfinished Canvas Chat composition during %s close", async via => {
  const send = vi.fn(async () => undefined), close = vi.fn();
  const chat: CanvasChat = {
    identity: "fixture", status: "ready", error: null, conversation: null, canWrite: true,
    items: [], failed: {}, refusals: [], dismissRefusal: async () => true, me: "user:usr_me",
    names: {}, unread: 0, send,
    async readSendReceipt() { return undefined; }, markRead() {},
  };
  const closeRequest: { current?: (() => void) | undefined } = {};
  document.body.append(root);
  await act(() => render(<ChatPanel chat={chat} peers={[]} onClose={close} closeRequest={closeRequest} />, root));
  const field = root.querySelector<HTMLTextAreaElement>('[aria-label="Message"]');
  const header = root.querySelector<HTMLButtonElement>('button[aria-label="Close chat"]');
  if (!field || !header) throw new Error("Missing chat message field or close button");
  const action = (title: string) => [...root.querySelectorAll("button")].find(b => b.textContent === title);
  const ask = () => via === "toolbar" ? closeRequest.current?.() : header.click();
  if (via === "open discard review") {
    await act(() => { field.value = "Starting words"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(ask);
    expect(action("Discard message and close")).toBeTruthy();
  }
  const old = action("Discard message and close");
  await act(() => {
    field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    // No committed input yet. The open dialog can still be painted in this turn.
    if (via === "open discard review") old?.click(); else ask();
  });
  expect(close, "an active composer is not an empty or unchanged draft").not.toHaveBeenCalled();
  expect(action("Discard message and close")).toBeUndefined();
  const exact = via === "open discard review" ? "Starting words 完成した文字" : "  完成した文字  ";
  await act(() => {
    field.value = exact;
    field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "完成した文字" }));
    ask(); // Do not rely on a trailing Input event before Close reviews the final text.
  });
  expect(action("Keep chat open")).toBeTruthy();
  expect(close).not.toHaveBeenCalled();
  await act(() => { action("Keep chat open")?.click(); });
  expect(field.value).toBe(exact);
  expect(send).not.toHaveBeenCalled();
  await act(() => {
    field.value = "";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    ask();
  });
  expect(close).toHaveBeenCalledTimes(1); // A genuinely empty composer still closes normally.
  expect(send).not.toHaveBeenCalled();
});

it("does not send or close twice from a dismissed Canvas chat", async () => {
  const send = vi.fn(async () => undefined);
  const close = vi.fn();
  const chat: CanvasChat = {
    identity: "fixture", status: "ready", error: null, conversation: null, canWrite: true,
    items: [], failed: {}, refusals: [], dismissRefusal: async () => true, me: "user:usr_me",
    names: {}, unread: 0, send,
    async readSendReceipt() { return undefined; }, markRead() {},
  };
  document.body.append(root);
  await act(() => render(<ChatPanel chat={chat} peers={[]} onClose={close} />, root));
  const field = root.querySelector<HTMLTextAreaElement>('[aria-label="Message"]');
  const dismiss = root.querySelector<HTMLButtonElement>('button[aria-label="Close chat"]');
  const submit = root.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (!field || !dismiss || !submit) throw new Error("Missing chat controls");
  await act(() => {
    field.value = "Private words";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => { dismiss.click(); });
  const confirm = [...root.querySelectorAll("button")].find(b => b.textContent === "Discard message and close");
  if (!confirm) throw new Error("Missing close review");
  expect(close).not.toHaveBeenCalled();
  await act(() => { confirm.click(); });
  await act(() => {
    submit.click();
    dismiss.click();
    confirm.click();
  });
  expect(close).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
});


it.each((["saved", "changed", "no saved copy"] as const).flatMap(mode =>
  (["header Close", "composer Escape"] as const).map(via => ({ mode, via }))))(
  "protects only a nonmatching Chat draft on $via: $mode", async ({ mode, via }) => {
  const send = vi.fn(async () => undefined);
  const close = vi.fn();
  const chat: CanvasChat = {
    identity: "fixture", status: "ready", error: null, conversation: null, canWrite: true,
    items: [], failed: {}, refusals: [], dismissRefusal: async () => true, me: "user:usr_me",
    names: {}, unread: 0, send, async readSendReceipt() { return undefined; }, markRead() {},
  };
  const saved = { v: 1, id: "saved", text: "Saved exact text.", picked: [] };
  const recordRead = vi.fn();
  const kv: import("@mini/sdk").Kv = {
    async get<T>(key: string) { recordRead(); return key === "draft" && mode !== "no saved copy" ? saved as T : undefined; },
    set: vi.fn(async () => {}), delete: vi.fn(async () => {}), list: async () => [], compareExchange: vi.fn(async () => true),
  };
  document.body.append(root);
  await act(() => render(<ChatPanel chat={chat} peers={[]} onClose={close} draftStorage={{ kv, key: "draft", workspace: "ws" }} />, root));
  const field = root.querySelector<HTMLTextAreaElement>('[aria-label="Message"]');
  const header = root.querySelector<HTMLButtonElement>('button[aria-label="Close chat"]');
  if (!field || !header) throw new Error("Missing Chat controls");
  await vi.waitFor(() => expect(field.disabled).toBe(false));
  const type = (text: string) => { field.value = text; field.dispatchEvent(new Event("input", { bubbles: true })); };
  const action = (name: string) => {
    const button = [...root.querySelectorAll("button")].find(b => b.textContent === name);
    if (!button) throw new Error(`Missing ${name}`);
    return button;
  };
  const tryClose = () => via === "header Close" ? header.click() :
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  const reads = recordRead.mock.calls.length;
  if (mode !== "saved") await act(() => type("Unsaved exact text."));
  await act(() => { tryClose(); });
  if (mode !== "saved") {
    expect(close).not.toHaveBeenCalled();
    expect(field.value).toBe("Unsaved exact text.");
    const confirm = action("Discard message and close");
    await act(() => { action("Keep chat open").click(); confirm.click(); });
    expect(close).not.toHaveBeenCalled();
    expect(field.value).toBe("Unsaved exact text.");
    await act(() => { tryClose(); });
    await act(() => { confirm.click(); });
    expect(close).not.toHaveBeenCalled();
    const stale = action("Discard message and close");
    await act(() => { type("New draft after review."); stale.click(); });
    expect(close).not.toHaveBeenCalled();
    expect(field.value).toBe("New draft after review.");
    await act(() => { tryClose(); });
    await act(() => { action("Discard message and close").click(); });
  }
  expect(close).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
  expect(recordRead).toHaveBeenCalledTimes(reads);
  expect(kv.compareExchange).not.toHaveBeenCalled();
  expect(kv.set).not.toHaveBeenCalled();
  expect(kv.delete).not.toHaveBeenCalled();
});

it.each(["pointer", "keyboard"])("dismisses Canvas chat mentions when moving away with the %s", async source => {
  const send = vi.fn(async () => undefined);
  const close = vi.fn();
  const chat: CanvasChat = {
    identity: "fixture", status: "ready", error: null, conversation: null, canWrite: true,
    items: [], failed: {}, refusals: [], dismissRefusal: async () => true, me: "user:usr_me",
    names: { "user:usr_reviewer": "Reviewer", "user:usr_tester": "Tester" }, unread: 0, send,
    async readSendReceipt() { return undefined; }, markRead() {},
  };
  document.body.append(root);
  await act(() => render(<ChatPanel chat={chat} peers={[]} onClose={close} />, root));
  const field = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]');
  if (!field) throw new Error("Missing chat composer");
  field.focus();
  const type = (text: string) => {
    field.value = text;
    field.setSelectionRange(text.length, text.length);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const options = () => root.querySelector('[role="option"]');
  await act(() => type("Please ask @Rev"));
  expect(options()?.textContent).toBe("Reviewer");
  await act(() => {
    // Model the browser's default caret movement before click/keyup.
    field.setSelectionRange(0, 0);
    if (source === "pointer") field.click();
    else field.dispatchEvent(new KeyboardEvent("keyup", { key: "Home", bubbles: true }));
  });
  expect(options(), "suggestions for a word outside the current caret must close").toBeNull();
  expect(field.value).toBe("Please ask @Rev");
  expect(document.activeElement).toBe(field);
  expect(send).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();

  await act(() => type("Please ask @Tes"));
  expect(options()?.textContent).toBe("Tester");
  const enter = () => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await act(() => { enter(); });
  expect(field.value).toBe("Please ask @Tester ");
  expect(send).not.toHaveBeenCalled();
  await act(() => { enter(); });
  expect(send).toHaveBeenCalledExactlyOnceWith("Please ask @{user:usr_tester}", undefined);
});

it.each(["Tab", "Enter"])("leaves Shift+%s to the browser while Canvas mentions are showing", async key => {
  const send = vi.fn(async () => undefined);
  const close = vi.fn();
  const chat: CanvasChat = {
    identity: "fixture", status: "ready", error: null, conversation: null, canWrite: true,
    items: [], failed: {}, refusals: [], dismissRefusal: async () => true, me: "user:usr_me",
    names: { "user:usr_tester": "Tester" }, unread: 0, send,
    async readSendReceipt() { return undefined; }, markRead() {},
  };
  document.body.append(root);
  await act(() => render(<ChatPanel chat={chat} peers={[]} onClose={close} />, root));
  const field = root.querySelector<HTMLTextAreaElement>('[aria-label="Message"]');
  if (!field) throw new Error("Missing chat composer");
  field.focus();
  const type = (text: string) => {
    field.value = text;
    field.setSelectionRange(text.length, text.length);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const press = (shiftKey: boolean, k = key) => {
    const event = new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true, cancelable: true });
    field.dispatchEvent(event);
    return event.defaultPrevented;
  };
  await act(() => type("First ask @Tes"));
  expect(root.querySelector('[role="option"]')?.textContent).toBe("Tester");
  await act(() => expect(press(true)).toBe(false));
  expect(field.value).toBe("First ask @Tes");
  expect(root.querySelector('[role="option"]')).toBeNull();
  expect(send).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();

  // Model continuing after the browser's ordinary back-tab or line break.
  await act(() => type("Second ask @Tes"));
  await act(() => expect(press(false)).toBe(true));
  expect(field.value).toBe("Second ask @Tester ");
  expect(send).not.toHaveBeenCalled();
  await act(() => expect(press(false, "Enter")).toBe(true));
  expect(send).toHaveBeenCalledExactlyOnceWith("Second ask @{user:usr_tester}", undefined);
});

it("leaves modified vertical arrows to the Canvas Chat text field without choosing a teammate", async () => {
  const send = vi.fn(async () => undefined);
  const chat: CanvasChat = {
    identity: "fixture", status: "ready", error: null, conversation: null, canWrite: true,
    items: [], failed: {}, refusals: [], dismissRefusal: async () => true, me: "user:usr_me",
    names: { "user:usr_rhea": "Rhea", "user:usr_rita": "Rita" }, unread: 0, send,
    async readSendReceipt() { return undefined; }, markRead() {},
  };
  document.body.append(root);
  await act(() => render(<ChatPanel chat={chat} peers={[]} onClose={() => {}} />, root));
  const field = root.querySelector<HTMLTextAreaElement>('[aria-label="Message"]');
  if (!field) throw new Error("Missing chat composer");
  const draft = "Earlier line.\nReady for @R";
  field.focus();
  await act(() => {
    field.value = draft;
    field.setSelectionRange(draft.length, draft.length);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const selected = () => root.querySelector('[role="option"][aria-selected="true"]')?.textContent;
  expect(selected()).toBe("Rhea");
  const press = async (key: string, modifiers: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers });
    await act(() => { field.dispatchEvent(event); });
    return event;
  };
  for (const modifiers of [{ shiftKey: true }, { altKey: true }, { ctrlKey: true }, { metaKey: true }]) {
    for (const arrow of ["ArrowUp", "ArrowDown"]) {
      expect((await press(arrow, modifiers)).defaultPrevented).toBe(false);
      expect(selected()).toBe("Rhea");
    }
  }
  expect(field.value).toBe(draft);
  expect(document.activeElement).toBe(field);
  expect((await press("ArrowDown")).defaultPrevented).toBe(true);
  expect(selected()).toBe("Rita");
  expect((await press("Enter")).defaultPrevented).toBe(true);
  expect(field.value).toBe("Earlier line.\nReady for @Rita ");
  expect(send).not.toHaveBeenCalled();
});

it("keeps Canvas room chat open when Escape repeats after dismissing mentions", async () => {
  const send = vi.fn(async () => undefined);
  const close = vi.fn();
  const chat: CanvasChat = {
    identity: "fixture", status: "ready", error: null, conversation: null, canWrite: true,
    items: [], failed: {}, refusals: [], dismissRefusal: async () => true, me: "user:usr_me",
    names: { "user:usr_tester": "Tester" }, unread: 0, send,
    async readSendReceipt() { return undefined; }, markRead() {},
  };
  document.body.append(root);
  await act(() => render(<ChatPanel chat={chat} peers={[]} onClose={close} />, root));
  const field = root.querySelector<HTMLTextAreaElement>('[aria-label="Message"]');
  if (!field) throw new Error("Missing chat composer");
  await act(() => {
    field.value = "Need @Tes";
    field.setSelectionRange(field.value.length, field.value.length);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(root.querySelector('[role="option"]')?.textContent).toBe("Tester");
  const pressEscape = (repeat = false) => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", repeat, bubbles: true, cancelable: true }));
  await act(() => { pressEscape(); });
  expect(root.querySelector('[role="option"]')).toBeNull();
  expect(root.querySelector('[role="alertdialog"]')).toBeNull();
  expect(close).not.toHaveBeenCalled();
  await act(() => { pressEscape(true); pressEscape(true); });
  expect(close).not.toHaveBeenCalled();
  expect(field.value).toBe("Need @Tes");
  expect(send).not.toHaveBeenCalled();
  expect(root.querySelector('[role="alertdialog"]')).toBeNull();
  await act(() => { pressEscape(); });
  expect(close).not.toHaveBeenCalled();
  const confirm = [...root.querySelectorAll("button")].find(b => b.textContent === "Discard message and close");
  if (!confirm) throw new Error("Missing close review");
  await act(() => { confirm.click(); });
  expect(close).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
});

it("fades the message log at the edge that hides messages", async () => {
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(100);
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(600);
  const chat: CanvasChat = {
    identity: "fixture", status: "ready", error: null, conversation: null, canWrite: true,
    items: [], failed: {}, refusals: [], dismissRefusal: async () => true, me: "user:usr_me",
    names: {}, unread: 0, send: async () => undefined,
    async readSendReceipt() { return undefined; }, markRead() {},
  };
  document.body.append(root);
  await act(() => render(<ChatPanel chat={chat} peers={[]} onClose={() => {}} />, root));
  const log = root.querySelector<HTMLElement>('[role="log"] > ol');
  if (!log) throw new Error("the message log is missing");
  expect(log.classList.contains("mini-scroll-fade")).toBe(true);
  // The log sits at the bottom after mount (scrollTop is not clamped by happy-dom), so the edge above is the hidden one.
  expect(log.dataset.more).toBe("above");
  log.scrollTop = 250;
  await act(async () => { log.dispatchEvent(new Event("scroll")); });
  // Kit coalesces scroll measurements into the next animation frame.
  await vi.waitFor(() => expect(log.dataset.more).toBe("both"));
  vi.restoreAllMocks();
});

it("does not save unfinished Canvas chat text while the keyboard is composing", async () => {
  const send = vi.fn(async () => undefined);
  const chat: CanvasChat = {
    identity: "fixture", status: "ready", error: null, conversation: null, canWrite: true,
    items: [], failed: {}, refusals: [], dismissRefusal: async () => true, me: "user:usr_me",
    names: {}, unread: 0, send,
    async readSendReceipt() { return undefined; }, markRead() {},
  };
  const write = vi.fn(async () => true);
  const kv: import("@mini/sdk").Kv = {
    get: async () => undefined, set: vi.fn(async () => {}), delete: vi.fn(async () => {}),
    list: async () => [], compareExchange: write,
  };
  document.body.append(root);
  await act(() => render(<ChatPanel chat={chat} peers={[]} onClose={() => {}}
    draftStorage={{ kv, key: "draft", workspace: "fixture-workspace" }} />, root));
  const input = root.querySelector<HTMLTextAreaElement>('[aria-label="Message"]');
  const save = [...root.querySelectorAll("button")].find(button => button.textContent === "Save draft on this device");
  if (!input || !save) throw new Error("Missing chat draft controls");
  await vi.waitFor(() => expect(input.disabled).toBe(false));
  // Send stands alone in the composer row; the draft buttons wait in a folded "Draft options", still in the page.
  const options = save.closest("details");
  expect(options?.querySelector("summary")?.textContent).toBe("Draft options");
  expect(options?.open, "with no saved draft the options stay folded").toBe(false);
  expect([...(input.closest("form")?.querySelectorAll("button") ?? [])].filter(b => !b.closest("details")).map(b => b.textContent)).toEqual(["Send"]);
  const type = (text: string) => {
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await act(() => type("Earlier wording"));
  await act(() => {
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    type("途中");
    save.click();
  });
  expect(write).not.toHaveBeenCalled();
  expect(input.value).toBe("途中");
  await act(() => {
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    type("完成した文字");
    save.click();
  });
  expect(write).toHaveBeenCalledExactlyOnceWith("draft", undefined,
    expect.objectContaining({ text: "完成した文字", picked: [] }), "fixture-workspace");
  expect(send).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(options?.open, "a saved draft opens the options").toBe(true));
  expect([...(options?.querySelectorAll("button") ?? [])].map(b => b.textContent)).toEqual(["Save draft on this device", "Discard saved draft"]);
});

it.each(["reordered", "removed with remaining suggestions", "removed with no suggestions"] as const)(
  "keeps the explicitly highlighted Canvas Chat mention by address: %s", async change => {
    const send = vi.fn(async () => undefined);
    const chat: CanvasChat = {
      identity: "fixture", status: "ready", error: null, conversation: null, canWrite: true,
      items: [], failed: {}, refusals: [], dismissRefusal: async () => true, me: "user:usr_me",
      names: {}, unread: 0, send, async readSendReceipt() { return undefined; }, markRead() {},
    };
    document.body.append(root);
    const show = (names: CanvasChat["names"]) => act(() => render(<ChatPanel chat={{ ...chat, names }} peers={[]} onClose={() => {}} />, root));
    await show({ "user:usr_rhea": "Rhea", "user:usr_rita": "Rita" });
    const field = root.querySelector<HTMLTextAreaElement>('[aria-label="Message"]');
    if (!field) throw new Error("Missing chat composer");
    field.focus();
    await act(() => {
      field.value = "Review @R";
      field.setSelectionRange(field.value.length, field.value.length);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const key = (key: string) => act(() => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      field.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    });
    const highlighted = () => root.querySelector('[role="option"][aria-selected="true"]')?.textContent;
    await key("ArrowDown");
    expect(highlighted()).toBe("Rita");
    if (change === "reordered") {
      await show({ "user:usr_rae": "Rae", "user:usr_rhea": "Rhea", "user:usr_rita": "Rita" });
      expect(highlighted()).toBe("Rita");
      await key("Enter");
      expect(field.value).toBe("Review @Rita ");
    } else {
      await show(change === "removed with remaining suggestions" ? { "user:usr_rhea": "Rhea" } : {});
      await key("Enter");
      await key("Tab");
      expect(field.value).toBe("Review @R");
      expect(field.hasAttribute("aria-activedescendant")).toBe(false);
      await show({ "user:usr_rhea": "Rhea" });
      await key("ArrowDown");
      await key("Tab");
      expect(field.value).toBe("Review @Rhea ");
    }
    expect(send).not.toHaveBeenCalled();
  }
);

it.each(["retry control", "outside control"] as const)("keeps Canvas draft retry focus owned by the %s without sending", async owner => {
  const send = vi.fn(async () => undefined);
  const chat: CanvasChat = {
    identity: "fixture", status: "ready", error: null, conversation: null, canWrite: true,
    items: [], failed: {}, refusals: [], dismissRefusal: async () => false, names: {}, me: "user:usr_me",
    unread: 0, send, async readSendReceipt() { return undefined; }, markRead() {},
  };
  const saved = { v: 1 as const, id: "retry-fixture", text: "Private draft still unsent", picked: [] };
  let release!: (value: typeof saved) => void;
  const pending = new Promise<typeof saved>(resolve => { release = resolve; });
  const read = vi.fn()
    .mockRejectedValueOnce(new Error("Draft unavailable"))
    .mockResolvedValueOnce(undefined)
    .mockReturnValueOnce(pending);
  const set = vi.fn(async () => undefined), remove = vi.fn(async () => undefined);
  const exchange = vi.fn(async () => true);
  const kv: import("@mini/sdk").Kv = { get: read, set, delete: remove, compareExchange: exchange, list: async () => [] };
  document.body.append(root);
  await act(() => render(<>
    <input aria-label="Outside control" />
    <ChatPanel chat={chat} peers={[]} onClose={() => {}}
      draftStorage={{ kv, key: "draft", workspace: "fixture-workspace" }} />
  </>, root));
  const retry = await vi.waitFor(() => {
    const button = [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "Retry reading draft");
    if (!button) throw new Error("Missing Canvas draft retry button");
    return button;
  });
  const outside = root.querySelector<HTMLInputElement>('[aria-label="Outside control"]');
  const title = root.querySelector<HTMLElement>('[role="heading"][aria-level="2"]');
  const field = root.querySelector<HTMLTextAreaElement>('[aria-label="Message"]');
  if (!outside || !title || !field) throw new Error("Missing Canvas chat recovery controls");
  (owner === "retry control" ? retry : outside).focus();
  await act(() => retry.click());
  expect(retry.isConnected).toBe(false);
  expect(field.disabled).toBe(true);
  expect(document.activeElement).toBe(owner === "retry control" ? title : outside);

  outside.focus();
  await act(() => release(saved));
  await vi.waitFor(() => expect(field.value).toBe(saved.text));
  expect(document.activeElement).toBe(outside);
  expect(field.disabled).toBe(false);
  expect(read.mock.calls).toEqual([["draft:sending", "fixture-workspace"], ["draft:sending", "fixture-workspace"], ["draft", "fixture-workspace"]]);
  expect(send).not.toHaveBeenCalled();
  expect(set).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
  expect(exchange).not.toHaveBeenCalled();
});
