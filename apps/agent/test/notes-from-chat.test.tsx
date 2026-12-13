// @vitest-environment happy-dom
// "Notes from this chat" in a chat row's menu: it opens Notes' "Kept about this" panel beside the Agent, naming the chat
// by its row id (`kinFrom`, which Mini's shell stamps with the sender) and its title, and nothing else.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";
import { NOTES_FROM_CHAT_LABEL, SAVE_SELECTION_MAX, SAVE_TEXT_MAX, notesFromChatView, openNotesFromChat, openSaveToNotes, saveToNotesView, selectionIn } from "../src/ui/notesFromChat";

/** The value, or the test fails here saying it was missing. */
function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error("expected a value");
  return v;
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

function stub() {
  const data = new Map<string, unknown>();
  const openView = vi.fn();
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
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, openView };
}

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
});

describe("Notes from this chat", () => {
  it("names the chat by id and title only, for Notes' panel beside the Agent", () => {
    expect(notesFromChatView({ id: "conv_ring", title: "  Ring\n buffers  " })).toEqual({ app: "dev.mini.notes", view: "about", slot: "sidebar-panel", params: { kinFrom: "conv_ring", title: "Ring buffers" } });
    expect(notesFromChatView({ id: "c", title: "t".repeat(500) }).params.title).toHaveLength(200);
    // Whatever else a chat's row holds stays behind.
    const sent = notesFromChatView({ id: "c", title: "T", project: "Secret project", worktree: { path: "/home/ada" } } as never);
    expect(Object.keys(sent.params).sort()).toEqual(["kinFrom", "title"]);
  });

  it("does nothing outside the shell", () => {
    expect(() => openNotesFromChat({ mini: { ui: { openView() { throw new Error("not in Mini"); } } } } as never, { id: "c", title: "T" })).not.toThrow();
  });

  it("is in the chat row's menu and opens the panel for that chat", async () => {
    const { mini, openView } = stub();
    const c = new Controller(mini as never, init);
    controllers.push(c);
    await c.load();
    await act(async () => { await c.createBot("Scout", "Researcher"); });
    const id = c.state.conv?.id ?? "";
    await act(() => render(<Chat c={c} />, root));
    const more = root.querySelector<HTMLButtonElement>('button[aria-label="Actions for chat Scout"]');
    expect(more).toBeTruthy();
    await act(() => { more?.click(); });
    const item = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === NOTES_FROM_CHAT_LABEL);
    expect(item).toBeTruthy();
    openView.mockClear();
    await act(() => { item?.click(); });
    expect(openView).toHaveBeenCalledTimes(1);
    expect(openView).toHaveBeenCalledWith({ app: "dev.mini.notes", view: "about", slot: "sidebar-panel", params: { kinFrom: id, title: "Scout" } });
    // The menu closed.
    expect(document.querySelector('[role="menu"][aria-label="Actions for Scout"]')).toBeNull();
  });
});

describe("Save to Notes from an answer", () => {
  it("opens Notes' sheet with the answer, citing the chat by id, and only that", () => {
    expect(saveToNotesView({ id: "conv_ring", title: " Ring\n buffers " }, "  Use a ring buffer.  ")).toEqual({
      app: "dev.mini.notes", view: "capture", slot: "pane",
      params: { capture: { title: "Ring buffers", text: "Use a ring buffer.", app: "Agent", prefer: "page" }, kinFrom: "conv_ring" },
    });
    // The part selected is offered first, as a clip, beside the whole answer.
    expect(must(saveToNotesView({ id: "c", title: "T" }, "All of it.", " a part ")).params.capture).toEqual({ title: "T", text: "All of it.", selection: "a part", app: "Agent", prefer: "clip" });
    expect(must(saveToNotesView({ id: "c", title: "" }, "x")).params.capture.title).toBe("Agent chat");
    // Whatever else a chat holds stays behind.
    const sent = saveToNotesView({ id: "c", title: "T", project: "Secret project" } as never, "x");
    expect(Object.keys(must(sent).params).sort()).toEqual(["capture", "kinFrom"]);
  });

  it("accepts the exact excerpt limit but does not build a clipped capture", () => {
    const chat = { id: "c", title: "T" };
    const limit = "✨".repeat(SAVE_SELECTION_MAX);
    expect(must(saveToNotesView(chat, limit, limit)).params.capture.selection).toBe(limit);
    expect(saveToNotesView(chat, limit + "x", limit + "x")).toBeUndefined();
    const whole = "w".repeat(SAVE_TEXT_MAX);
    expect(must(saveToNotesView(chat, whole + "x")).params.capture).toEqual({
      title: "T", text: whole, textCut: true, app: "Agent", prefer: "page",
    });
  });

  it("opens nothing for an empty answer, and nothing breaks outside the shell", () => {
    const openView = vi.fn();
    expect(openSaveToNotes({ mini: { ui: { openView } } } as never, { id: "c", title: "T" }, "  ")).toBe("Notes could not be opened from here.");
    expect(openView).not.toHaveBeenCalled();
    expect(openSaveToNotes({ mini: { ui: { openView() { throw new Error("not in Mini"); } } } } as never, { id: "c", title: "T" }, "x")).toBe("Notes could not be opened from here.");
  });

  it("takes a selection only from inside the answer", () => {
    const answer = document.createElement("div");
    answer.innerHTML = "<p>Use a <b>ring</b> buffer.</p>";
    const other = document.createElement("p");
    other.textContent = "Elsewhere";
    document.body.append(answer, other);
    const sel = must(document.getSelection());
    sel.removeAllRanges();
    const r = document.createRange();
    r.selectNodeContents(must(answer.querySelector("b")));
    sel.addRange(r);
    expect(selectionIn(answer)).toBe("ring");
    sel.removeAllRanges();
    const o = document.createRange();
    o.selectNodeContents(other);
    sel.addRange(o);
    expect(selectionIn(answer)).toBe("");
    expect(selectionIn(null)).toBe("");
    sel.removeAllRanges();
    answer.remove(); other.remove();
  });
});
