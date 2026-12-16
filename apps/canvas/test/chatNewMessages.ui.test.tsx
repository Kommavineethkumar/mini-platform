// @vitest-environment happy-dom
// Chat feels calm as messages arrive: a reader at the newest message sees the next one glide in (at once with less
// motion), a reader further up keeps their place and gets a quiet "New messages" button that takes them down and goes
// once they reach the end, and Escape anywhere in the panel closes it as the close button does.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { ChatPanel, type CanvasChat } from "../src/ChatPanel";
import type { ChatMessage } from "@mini/types";

const root = document.createElement("div");
afterEach(() => { render(null, root); root.remove(); document.documentElement.removeAttribute("data-motion"); });

const message = (i: number, from = "user:usr_reviewer"): ChatMessage => ({
  id: `message-${i}`, seq: i, conversation: "fixture", from: from as ChatMessage["from"],
  body: `Message ${i}`, mentions: [], hops: 0, at: i,
}) as ChatMessage;
const base: CanvasChat = {
  identity: "fixture", status: "ready", error: null, conversation: null, canWrite: true,
  items: [], failed: {}, refusals: [], dismissRefusal: async () => false, names: {}, me: "user:usr_me",
  unread: 0, send: async () => undefined, async readSendReceipt() { return undefined; }, markRead() {},
};

/** A chat whose list is 100 px a row in a 200 px box, scrolled by hand or by the panel. */
async function mount(onClose = () => {}) {
  const markRead = vi.fn();
  let items = [message(1), message(2), message(3), message(4), message(5)];
  const paint = () => render(<ChatPanel chat={{ ...base, items, markRead }} peers={[]} onClose={onClose} />, root);
  document.body.append(root);
  await act(() => paint());
  const list = root.querySelector<HTMLOListElement>('[role="log"] ol');
  if (!list) throw new Error("Missing message list");
  let top = 0;
  const max = () => list.children.length * 100 - 200;
  const glides: ScrollToOptions[] = [];
  Object.defineProperties(list, {
    clientHeight: { get: () => 200 },
    scrollHeight: { get: () => max() + 200 },
    scrollTop: { get: () => top, set: (v: number) => { top = Math.min(max(), Math.max(0, v)); } },
    scrollTo: { value: (o: ScrollToOptions) => { glides.push(o); } },
  });
  const scrollTo = async (where: number) => { await act(() => { list.scrollTop = where; list.dispatchEvent(new Event("scroll")); }); };
  const add = async (m: ChatMessage) => { items = [...items, m]; await act(() => paint()); };
  return { list, glides, scrollTo, add, markRead, max };
}
const pill = () => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "New messages") ?? null;

it("glides a new message into view for a reader at the newest one, with no button", async () => {
  const { glides, scrollTo, add, max } = await mount();
  expect(pill(), "nothing to show on first render").toBeNull();
  await scrollTo(max());
  await add(message(6));
  expect(glides).toEqual([{ top: max() + 200, behavior: "smooth" }]);
  expect(pill()).toBeNull();
});

it("jumps instead of gliding with less motion", async () => {
  document.documentElement.setAttribute("data-motion", "reduced");
  const { list, glides, scrollTo, add, max } = await mount();
  await scrollTo(max());
  await add(message(6));
  expect(glides).toEqual([]);
  expect(list.scrollTop).toBe(max());
  expect(pill()).toBeNull();
});

it("keeps a reader's place further up and offers a quiet New messages button that takes them down", async () => {
  const { list, glides, scrollTo, add, markRead, max } = await mount();
  await scrollTo(50);
  const reads = markRead.mock.calls.length;
  await add(message(6));
  expect(list.scrollTop, "the reader's place is kept").toBe(50);
  expect(glides).toEqual([]);
  const button = pill();
  expect(button).not.toBeNull();
  // The log already says new messages politely: the button sits outside it and adds no announcement of its own.
  expect(button?.closest('[role="log"], [role="status"], [role="alert"], [aria-live]')).toBeNull();
  expect(markRead.mock.calls.length, "a message below the reader is not read yet").toBe(reads);
  // Another message keeps the one button.
  await add(message(7));
  expect([...root.querySelectorAll("button")].filter((b) => b.textContent === "New messages")).toHaveLength(1);

  await act(() => { button?.click(); });
  expect(glides.at(-1)).toEqual({ top: max() + 200, behavior: "smooth" });
  expect(pill()).toBeNull();
  expect(markRead.mock.calls.length).toBeGreaterThan(reads);
  expect(document.activeElement, "focus moves on to the message box, not to nothing").toBe(root.querySelector('textarea[aria-label="Message"]'));
});

it("puts the button away by itself once the reader reaches the end", async () => {
  const { scrollTo, add, max } = await mount();
  await scrollTo(0);
  await add(message(6));
  expect(pill()).not.toBeNull();
  await scrollTo(max() / 2);
  expect(pill(), "still above the end").not.toBeNull();
  await scrollTo(max());
  expect(pill()).toBeNull();
});

it("shows no button for the reader's own message", async () => {
  const { scrollTo, add } = await mount();
  await scrollTo(0);
  await add(message(6, "user:usr_me"));
  expect(pill()).toBeNull();
});

it("closes on Escape from anywhere in the panel, as the close button does", async () => {
  const onClose = vi.fn();
  await mount(onClose);
  const close = root.querySelector<HTMLButtonElement>('button[aria-label="Close chat"]');
  close?.focus();
  await act(() => { close?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(onClose).toHaveBeenCalledOnce();
});
