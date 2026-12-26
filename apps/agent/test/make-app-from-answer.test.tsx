// @vitest-environment happy-dom
// "Make an app from this…" in an answer's ⋯ menu (Labs): what Builder is handed, when the row shows, and that a full menu keeps to ten rows.
import { makeAppSwitch } from "@mini/kit";
import { makeAppRequest } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MessageMenu, type MessageMenuProps } from "../src/ui/MessageMenu";
import { makeAppFrom } from "../src/ui/makeAppFrom";

const chat = { id: "conv_1", title: "Pantry plan" };
const back = { view: "main", params: { conversationId: "conv_1" } };
const TABLE = "| Food | Left | Note |\n|---|---:|---|\n| **Rice** | 2 | a \\| b |\n| Oats | 1 | |\n";

describe("what is handed over", () => {
  it("is the chat's title, the answer's words and the way back to the chat, and nothing else of the chat", () => {
    const sent = makeAppFrom({ ...chat, project: "Secret", items: [{ text: "my question" }] } as never, "Keep **rice** and oats.\n");
    expect(sent).toEqual({ kind: "chat", title: "Pantry plan", text: "Keep **rice** and oats.", back });
    expect(makeAppRequest(sent).data).toMatchObject({ kind: "chat", back });
  });
  it("takes only the part selected", () => {
    expect(makeAppFrom(chat, `Before.\n\n${TABLE}`, " just this ")).toEqual({ kind: "chat", title: "Pantry plan", text: "just this", back });
  });
  it("sends the one table as a table, with the words around it", () => {
    const sent = makeAppFrom(chat, `What you have:\n\n${TABLE}\nBuy more soon.`);
    expect(sent.table).toEqual({ columns: [{ name: "Food" }, { name: "Left" }, { name: "Note" }], rows: [["Rice", "2", "a | b"], ["Oats", "1", ""]], count: 2 });
    expect(sent.text).toMatch(/^What you have:\s+Buy more soon\.$/);
    expect(sent.list).toBeUndefined();
  });
  it("sends every row, which the SDK cuts to a few for a model", () => {
    const sent = makeAppFrom(chat, `| A | B |\n|---|---|\n${Array.from({ length: 9 }, (_, i) => `| a${i} | ${i} |`).join("\n")}`);
    expect([sent.table?.rows.length, sent.table?.count, sent.text]).toEqual([9, 9, undefined]);
  });
  it("leaves two tables, a table in code and one with a nameless column in the words", () => {
    for (const md of [`${TABLE}\n\nand\n\n${TABLE}`, `\`\`\`\n${TABLE}\`\`\``, "| | Plan A |\n|---|---|\n| Price | 3 |"]) {
      const sent = makeAppFrom(chat, md);
      expect(sent.table).toBeUndefined();
      expect(sent.text).toBe(md.trim());
    }
  });
  it("sends an answer that is mostly one list as its items, ticked or not", () => {
    expect(makeAppFrom(chat, "To do:\n\n- [x] Buy **rice**\n- [ ] Cook\n  - for two\n\nDone.").list).toEqual([{ text: "Buy rice", done: true }, { text: "Cook", done: false }, { text: "for two" }]);
    expect(makeAppFrom(chat, "1. Soak\n\n2. Boil").list).toEqual([{ text: "Soak" }, { text: "Boil" }]);
  });
  it("does not call it a list when there are several, or when most of it is prose", () => {
    expect(makeAppFrom(chat, "## Food\n- a\n- b\n\n## Tools\n- c\n- d").list).toBeUndefined();
    expect(makeAppFrom(chat, "One.\n\nTwo.\n\n- a\n- b\n\nThree.").list).toBeUndefined();
  });
  it("leaves out the footnotes that name what was read, and keeps code as it is", () => {
    const sent = makeAppFrom(chat, "Rice keeps.[^1] Match `[^a-z]`.\n\n[^1]: /Users/ada/private/pantry.md");
    expect(sent.text).toBe("Rice keeps. Match `[^a-z]`.");
  });
});

describe("the row", () => {
  const LABEL = "Make an app from this…";
  const send = vi.fn(), toastError = vi.fn();
  const c = { state: { actions: [] }, mini: { intents: { send }, ui: { toastError, openView() {} } }, set() {} } as never;
  const run = { id: "r1", segments: [], sources: [], steps: [{ kind: "tool", id: "s1", tool: "x", status: "done", input: { private: true }, output: { text: "tool words" } }] } as never;
  let root: HTMLElement;
  const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')];
  const names = () => rows().map((b) => b.querySelector(".l")?.textContent);
  const press = (name: string) => act(async () => { rows()[names().indexOf(name)]?.click(); });
  const open = async (o: Partial<MessageMenuProps> = {}) => {
    await act(() => render(<div data-item="i1"><p class="step">tool words</p><div class="msg-agent"><p class="words">Keep rice and oats.</p></div><MessageMenu c={c} itemId="i1" text="Keep rice and oats." what="answer" notes={chat} {...o} /></div>, root));
    await act(async () => { root.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')?.click(); });
  };
  const select = (sel: string) => { const r = document.createRange(), t = root.querySelector(sel)?.firstChild; if (!t) throw new Error(sel); r.setStart(t, 5); r.setEnd(t, 9); const s = document.getSelection(); s?.removeAllRanges(); s?.addRange(r); };
  const reopen = async () => { await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); }); await act(async () => { root.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')?.click(); }); };
  beforeEach(() => { root = document.body.appendChild(document.createElement("div")); vi.clearAllMocks(); send.mockResolvedValue({ ok: true }); makeAppSwitch.set(true); });
  afterEach(async () => { await act(() => render(null, root)); root.remove(); document.getSelection()?.removeAllRanges(); makeAppSwitch.set(false); });

  it("hands the answer to Builder once and closes the menu", async () => {
    await open({ run });
    await press(LABEL);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toMatchObject({ intent: "make.app", data: { kind: "chat", title: "Pantry plan", text: "Keep rice and oats.", back } });
    expect(rows()).toEqual([]);
  });
  it("takes the words selected in the answer, and never those of a step", async () => {
    await open();
    select(".words"); await reopen(); await press(LABEL);
    expect(send.mock.calls[0]?.[0].data.text).toBe("rice");
    select(".step"); await reopen(); await press(LABEL);
    expect(send.mock.calls[1]?.[0].data.text).toBe("Keep rice and oats.");
  });
  it("is not there while the switch is off, nor on a message or an answer still being written", async () => {
    makeAppSwitch.set(false);
    await open();
    expect(names()).not.toContain(LABEL);
    await act(async () => { makeAppSwitch.set(true); });
    expect(names()).toContain(LABEL);
    await act(() => render(null, root)); await open({ what: "message" });
    expect(names()).not.toContain(LABEL);
  });
  it("keeps a full menu to ten rows, with the rarer ones behind More…", async () => {
    const full: Partial<MessageMenuProps> = {
      text: "# One\n\n- a\n- b\n\n## Two\n\n- c\n- d", board: true, onRoutine() {}, sources: [{ title: "Rice", url: "https://rice.example/a" }] as never,
      run: { id: "r1", segments: [], sources: [], steps: [{ kind: "tool", id: "s1", tool: "browser.read", status: "done", input: { url: "https://rice.example/a" }, output: { url: "https://rice.example/a", title: "Rice", text: "Rice keeps for years. ".repeat(20) } }] } as never,
    };
    await open(full);
    expect(rows().length).toBeLessThanOrEqual(10);
    expect(names()).toContain("More…");
    expect(names()).not.toContain(LABEL);
    await press("More…");
    expect(document.activeElement?.textContent).toContain("Save as slides");
    expect(names()).toContain(LABEL);
    expect(names()).not.toContain("More…");
    await reopen();
    expect(names()).toContain("More…");
    await act(async () => { makeAppSwitch.set(false); });
    await press("More…");
    expect(names()).toContain("Save as slides");
    expect(names()).not.toContain(LABEL);
  });
  it("says so when it could not be sent", async () => {
    send.mockRejectedValue(new Error("no"));
    await open();
    await press(LABEL);
    expect(toastError).toHaveBeenCalledExactlyOnceWith("Could not make an app from this answer. Try again.");
  });
});
