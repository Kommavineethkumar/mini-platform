// @vitest-environment happy-dom
// Customs (moonshots.html#customs; LABS-BUILT.md "Customs", round seventy-six): round seventy-one's "not built", the side
// chat. A side question goes to the model with whatever the person pasted into it, so a paste there that carries words the
// wall keeps in another Room says so under the question box, as the message box does: by Room name and counts only, with
// Take it out (and Put it back) or Keep it. It never stops a question and never sends one, the model never sees the check,
// and with the lab off, in the Room that keeps the words, or with an older controller, nothing shows.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import type { MemoryContext, Who } from "../src/core/memory";
import { pasteLine } from "../src/core/customs-paste";
import type { SideAnswer } from "../src/core/side-chat";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";
import { SideChat } from "../src/ui/SideChat";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

const ATLAS = "rm_atlas001";
const BIRCH = "rm_birch001";
const BIRCH_NOTE = "Birch was last quoted 9% off for 250 seats, renewal on 1 June";
const PASTE = "Can you check this: birch was LAST quoted 9% off for 250 seats. Thanks";
const ws: MemoryContext = { workspace: "w" };
const IN_BIRCH: MemoryContext = { ...ws, room: BIRCH, roomName: "Client Birch" };
const person: Who = { author: "person" };

describe("the line's words for the side chat (pure)", () => {
  it("says the model answering here reads it, in a Room and in the hallway alike, never the words", () => {
    expect(pasteLine({ roomName: "Client Birch", notes: 1, turns: 0, hallway: false }, "aside")).toBe("This paste matches a note kept in Client Birch. If you ask it, the model answering here reads it beside this chat.");
    // A side question is never kept, so the hallway's "every room can read it" does not apply.
    expect(pasteLine({ notes: 0, turns: 2, hallway: true }, "aside")).toBe("This paste matches words this chat kept in another room. If you ask it, the model answering here reads it beside this chat.");
    expect(pasteLine({ roomName: "Client Birch", notes: 0, turns: 0, hallway: false, selected: true }, "aside")).toBe("This paste matches text you selected in a pane in Client Birch. If you ask it, the model answering here reads it beside this chat.");
    // The message box keeps its own words.
    expect(pasteLine({ roomName: "Client Birch", notes: 1, turns: 0, hallway: false })).toBe("This paste matches a note kept in Client Birch. If you send it, the agent here reads it.");
  });
});

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

function stubMini(room?: { id: string; name: string; hallway?: true }) {
  const kv = new Map<string, unknown>();
  const sent: unknown[] = [];
  const mini = {
    context: { workspace: "w" }, settings: {}, on: () => () => {}, ...(room ? { room } : {}),
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => { kv.set(k, structuredClone(v)); }, delete: async (k: string) => { kv.delete(k); } },
    model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
    cap: async (c: string, op: string) => (c === "actions.invoke" && op === "list" ? { actions: [] } : {}),
    capStream: async function* (_c: string, _op: string, req: unknown) {
      sent.push(req);
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    },
    actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, sent };
}
const init = { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" };

function View({ c }: { c: Controller }) {
  useCtl(c);
  return <SideChat c={c} onClose={() => {}} />;
}

const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const box = () => must(root.querySelector("textarea"), "question box");
const line = () => root.querySelector("[data-customs-paste]");
const press = async (label: string) => {
  const b = must([...root.querySelectorAll("[data-customs-paste] button")].find((x) => x.textContent === label), label) as HTMLButtonElement;
  await act(async () => { b.click(); });
};
const paste = async (words: string, at = box().value.length, end = at) => {
  const e = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(e, "clipboardData", { value: { types: ["text/plain"], files: [], items: [], getData: (k: string) => (k === "text/plain" ? words : "") } });
  await act(async () => {
    box().setSelectionRange(at, end);
    box().dispatchEvent(e);
    box().setRangeText(words, at, end, "end");
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
};
const typeIn = async (text: string) => {
  await act(async () => { box().value = text; box().dispatchEvent(new Event("input", { bubbles: true })); });
};

async function setup(room?: { id: string; name: string; hallway?: true }) {
  const { mini, sent } = stubMini(room);
  const c = new Controller(mini as never, init as never);
  await c.load({ openLast: false });
  await c.memory.save({ text: BIRCH_NOTE }, IN_BIRCH, person);
  await act(async () => { render(<View c={c} />, root); });
  return { c, sent };
}

describe("the side chat's question box (controller and SideChat)", () => {
  it("says so under the box in Atlas, takes it out and puts it back on the person's press, and sends nothing", async () => {
    const { c, sent } = await setup({ id: ATLAS, name: "Client Atlas" });
    await typeIn("Is this right? ");
    await paste(PASTE);
    const said = must(line(), "line").textContent ?? "";
    expect(said).toContain("This paste matches a note kept in Client Birch. If you ask it, the model answering here reads it beside this chat.");
    expect(said).not.toContain("250 seats");
    await press("Take it out");
    expect(box().value).toBe("Is this right? ");
    expect(must(line(), "line").textContent).toContain("Taken out of your question.");
    await press("Put it back");
    expect(box().value).toBe(`Is this right? ${PASTE}`);
    expect(must(line(), "line").textContent).toContain("Client Birch");
    await press("Keep it");
    expect(line()).toBeNull();
    expect(box().value).toBe(`Is this right? ${PASTE}`);
    // The check itself asks no model.
    expect(sent).toHaveLength(0);
    c.dispose();
  });

  it("removes only the exact new paste before identical words already in the draft", async () => {
    const { c, sent } = await setup({ id: ATLAS, name: "Client Atlas" });
    const head = "Please check: ";
    const tail = ` Notes already in the draft: ${PASTE}`;
    const before = `${head}[replace]${tail}`;
    await typeIn(before);
    try {
      await paste(PASTE, head.length, head.length + "[replace]".length);
      expect(box().value).toBe(`${head}${PASTE}${tail}`);
      expect(line()).not.toBeNull();
      await press("Take it out");
      expect(box().value).toBe(`${head}${tail}`);
      await press("Put it back");
      expect(box().value).toBe(`${head}${PASTE}${tail}`);
      expect(sent).toHaveLength(0);
    } finally { c.dispose(); }
  });

  it("goes once the person edits the paste away or asks, and the question is never held back", async () => {
    const { c } = await setup({ id: ATLAS, name: "Client Atlas" });
    await paste(PASTE);
    expect(line()).not.toBeNull();
    await typeIn("something else");
    expect(line()).toBeNull();
    await paste(PASTE);
    expect(line()).not.toBeNull();
    const asked: string[] = [];
    c.askAside = async (q: string): Promise<SideAnswer> => { asked.push(q); return { ok: true, text: "ok" }; };
    await act(async () => { must(root.querySelector("form"), "form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await settle();
    expect(asked).toEqual([`something else${PASTE}`]);
    expect(box().value).toBe("");
    expect(line()).toBeNull();
    c.dispose();
  });

  it("shows nothing with the lab off, in Birch itself, or for a paste that matches nothing kept elsewhere", async () => {
    const off = await setup();
    await paste(PASTE);
    expect(line()).toBeNull();
    off.c.dispose();
    render(null, root);
    const birch = await setup({ id: BIRCH, name: "Client Birch" });
    await paste(PASTE);
    expect(line()).toBeNull();
    birch.c.dispose();
    render(null, root);
    const atlas = await setup({ id: ATLAS, name: "Client Atlas" });
    await paste("Atlas pricing is 400 seats at 12% off with renewal on 1 June");
    expect(line()).toBeNull();
    atlas.c.dispose();
  });

  it("in the hallway, says the same: only the model answering here reads it", async () => {
    const { c } = await setup({ id: "", name: "", hallway: true });
    await paste(PASTE);
    expect(must(line(), "line").textContent).toContain("If you ask it, the model answering here reads it beside this chat.");
    c.dispose();
  });

  it("an asker with no paste check (an older controller) shows nothing", async () => {
    const c = { askAside: async (): Promise<SideAnswer> => ({ ok: true, text: "ok" }), state: { customsLab: true } };
    await act(async () => { render(<SideChat c={c} onClose={() => {}} />, root); });
    await paste(PASTE);
    expect(line()).toBeNull();
  });
});
