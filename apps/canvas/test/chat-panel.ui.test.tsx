// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { ChatPanel, type CanvasChat } from "../src/ChatPanel";
import { encodeMentions } from "../src/chat";

const root = document.createElement("div");
afterEach(() => { render(null, root); root.remove(); });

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
  const input = root.querySelector<HTMLTextAreaElement>('[aria-label="Message"]')!;
  const type = (value: string) => {
    input.value = value;
    input.setSelectionRange(value.length, value.length);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await act(() => type(edit === "typing" ? "Old wording" : "Ready for @Rev"));
  const submit = [...root.querySelectorAll("button")].find(b => b.textContent === "Send")!;
  await act(() => {
    if (edit === "typing") type("Revised wording");
    else root.querySelector('[role="option"]')!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    submit.click();
    submit.click();
  });
  const expected = edit === "typing" ? "Revised wording" : encodeMentions("Ready for @Reviewer ", [{ address: "user:usr_reviewer", name: "Reviewer" }]).trim();
  expect(send).toHaveBeenCalledExactlyOnceWith(expected, undefined);
});
