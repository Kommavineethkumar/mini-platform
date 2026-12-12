// @vitest-environment happy-dom
// Living seams: the Canvas reports what lands in its board chat from another pane, by kind only, never the words. The
// board itself takes no paste or drop, so a paste on it is not reported.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeSeam } from "@mini/sdk/seam";
import { ChatPanel, type CanvasChat } from "../src/ChatPanel";
import { watchSeams } from "../src/seams";

const root = document.createElement("div");

describe("the Canvas and Living seams", () => {
  let sent: Record<string, unknown>[];
  let t: number;
  let stop: () => void;
  beforeEach(async () => {
    sent = []; t = 0;
    const chat: CanvasChat = {
      identity: "fixture", status: "ready", error: null, conversation: null, canWrite: true,
      items: [], failed: {}, refusals: [], dismissRefusal: async () => true, me: "user:usr_me",
      names: {}, unread: 0, send: vi.fn(async () => undefined),
      async readSendReceipt() { return undefined; }, markRead() {},
    };
    document.body.append(root);
    await act(() => render(<ChatPanel chat={chat} peers={[]} onClose={() => {}} />, root));
    stop = watchSeams(makeSeam((p) => sent.push(p), () => t, () => document));
  });
  afterEach(() => { stop(); render(null, root); root.remove(); });

  const fire = async (target: Element, type: "paste" | "drop", data: Record<string, string>) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(e, type === "paste" ? "clipboardData" : "dataTransfer", { value: { types: Object.keys(data), files: [], items: [], getData: (k: string) => data[k] ?? "" } });
    target.dispatchEvent(e);
    await new Promise((r) => setTimeout(r, 0));
    t += 1000;
  };

  it("reports a link pasted and text dropped into the board chat, and never the words", async () => {
    const input = root.querySelector<HTMLTextAreaElement>('[aria-label="Message"]');
    if (!input) throw new Error("no message box");
    await fire(input, "paste", { "text/plain": "https://example.com/brief" });
    await fire(input, "drop", { "text/plain": "a line from Notes" });
    expect(sent).toEqual([{ kind: "link" }, { kind: "text", via: "drop" }]);
    expect(JSON.stringify(sent)).not.toMatch(/example|Notes/);
  });

  it("does not report a paste the board does not take", async () => {
    await fire(root, "paste", { "text/plain": "x" });
    expect(sent).toEqual([]);
  });
});
