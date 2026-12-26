// @vitest-environment happy-dom
// The team's own words in the canvas's chat: marked where a message says them, and not in a mention's name.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { ChatMessage } from "@mini/types";

const open = vi.hoisted(() => vi.fn());
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: { on: () => () => {}, words: { list: () => [{ id: "w:1", word: "NPI", means: "New product introduction" }], onChange: () => () => {}, open } } }));
import { type CanvasChat, ChatPanel } from "../src/ChatPanel";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { act(() => render(null, root)); });
const chat: CanvasChat = {
  identity: "fixture", status: "ready", error: null, conversation: null, canWrite: true,
  items: [{ id: "m1", seq: 1, conversation: "fixture", from: "user:usr_ben", body: "@{user:usr_me} the NPI board, then NPI again", mentions: [], hops: 0, at: 1 } as unknown as ChatMessage],
  failed: {}, refusals: [], dismissRefusal: async () => false, names: { "user:usr_me": "NPI lead" }, me: "user:usr_me",
  unread: 0, send: async () => undefined, async readSendReceipt() { return undefined; }, markRead() {},
};

it("marks a word once in a message, and a press opens the list at it", async () => {
  await act(() => render(<ChatPanel chat={chat} peers={[]} onClose={() => {}} />, root));
  const said = root.querySelector(".chat-body");
  expect(said?.textContent).toBe("@NPI lead the NPI board, then NPI again");
  const marks = [...(said?.querySelectorAll<HTMLElement>(".mini-word") ?? [])];
  expect(marks).toHaveLength(1);
  expect(marks[0]?.closest(".mention")).toBeNull();
  await act(() => marks[0]?.click());
  expect(open).toHaveBeenCalledWith("NPI");
});
