// @vitest-environment happy-dom
// Customs (moonshots.html#customs; LABS-BUILT.md "Customs", round seventy-one): the hub's first leak around the wall, "you
// copy between panes yourself". A paste into the message box that shares a long run of words with something the wall keeps
// in another Room (a memory note, or this chat's results, replies and messages kept there) says so under the box, by Room
// name and counts only, and offers Take it out (with Put it back) or Keep it. It never stops a send and never sends. Words
// already readable here (shared, this Room's own, brought in by the person) never warn, and with the lab off nothing shows.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { MemoryEngine, type MemoryContext, type Who } from "../src/core/memory";
import { HALLWAY } from "../src/core/memory/rooms";
import { PASTE_RUN, PasteProbe, matchSources, pasteCrossing, pasteLine, pasteWords, turnSources, withPasteBack, withoutPaste } from "../src/core/customs-paste";
import type { ContentBlock, ModelMessage } from "../src/core/types";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";
import { Composer } from "../src/ui/parts";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

const ATLAS = "rm_atlas001";
const BIRCH = "rm_birch001";
const BIRCH_NOTE = "Birch was last quoted 9% off for 250 seats, renewal on 1 June";
const PASTE = "Can you check this: birch was LAST quoted 9% off for 250 seats. Thanks";

describe("matching a paste (pure)", () => {
  it("reads words in order, without case or punctuation", () => {
    expect(pasteWords("Seats: 400 · renews 1-June!")).toEqual(["seats", "400", "renews", "1", "june"]);
    expect(pasteWords("")).toEqual([]);
  });

  it("warns on a run of six words in a row, or on all of a short kept text, and not on loose word overlap", () => {
    const probe = new PasteProbe(PASTE);
    expect(probe.shares(BIRCH_NOTE)).toBe(true);
    expect(PASTE_RUN).toBe(6);
    // The same words out of order are not a copy.
    expect(probe.shares("250 seats for 9% off was last quoted for Birch")).toBe(false);
    // Five in a row from a longer text are not enough.
    expect(new PasteProbe("quoted 9 off for 250").shares(BIRCH_NOTE)).toBe(false);
    // A short kept text (four or five words) warns when the paste holds all of it.
    expect(new PasteProbe("note: Atlas renews 1 June, ok").shares("Atlas renews 1 June")).toBe(true);
    // Three words never do.
    expect(new PasteProbe("Atlas renews soon").shares("Atlas renews soon")).toBe(false);
  });

  it("takes the paste out only at its captured position, and puts it back there", () => {
    expect(withoutPaste("Hi there. X Y Z.", "X Y Z", 10)).toEqual({ text: "Hi there. .", at: 10 });
    expect(withoutPaste("abc", "zz", 0)).toBeUndefined();
    expect(withoutPaste("abc", "", 0)).toBeUndefined();
    expect(withoutPaste("X Y Z and X Y Z", "X Y Z", 0)).toEqual({ text: " and X Y Z", at: 0 });
    expect(withoutPaste("X Y Z and X Y Z", "X Y Z", 1)).toBeUndefined();
    expect(withPasteBack("Hi there. .", "X Y Z", 10)).toBe("Hi there. X Y Z.");
    expect(withPasteBack("Hi", "X", 10)).toBe("HiX");
  });

  it("says where the words are kept, in counts, never the words", () => {
    expect(pasteLine({ roomName: "Client Birch", notes: 1, turns: 0, hallway: false })).toBe("This paste matches a note kept in Client Birch. If you send it, the agent here reads it.");
    expect(pasteLine({ roomName: "Client Birch", notes: 2, turns: 3, hallway: false })).toBe("This paste matches 2 notes and words this chat kept in Client Birch. If you send it, the agent here reads it.");
    expect(pasteLine({ notes: 0, turns: 1, hallway: true })).toBe("This paste matches words this chat kept in another room. Sent from outside your rooms, every room can read it.");
  });
});

const result = (id: string, text: string, tag: object = {}): ContentBlock => ({ type: "tool_result", toolUseId: id, content: [{ type: "text", text }], ...tag }) as ContentBlock;
const birchTag = { room: BIRCH, roomName: "Client Birch" };

describe("this chat's turns as kept texts", () => {
  const history: ModelMessage[] = [
    { role: "user", content: "Compare the two" },
    { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "notes", input: {} }] },
    { role: "user", content: [result("t1", BIRCH_NOTE, birchTag)] },
  ];

  it("a paste of a result read in Birch warns in Atlas and in the hallway, not in Birch", () => {
    const probe = new PasteProbe(PASTE);
    const inAtlas = pasteCrossing([matchSources(probe, turnSources(history, ATLAS), "turn")], ATLAS);
    expect(inAtlas).toEqual({ room: BIRCH, roomName: "Client Birch", notes: 0, turns: 1, hallway: false });
    expect(pasteCrossing([matchSources(probe, turnSources(history, HALLWAY), "turn")], HALLWAY)).toMatchObject({ room: BIRCH, hallway: true });
    expect(pasteCrossing([matchSources(probe, turnSources(history, BIRCH), "turn")], BIRCH)).toBeUndefined();
  });

  it("says nothing once the person let it into this Room, or when the words are shared", () => {
    const probe = new PasteProbe(PASTE);
    const letIn: ModelMessage[] = [{ role: "user", content: [result("t1", BIRCH_NOTE, { ...birchTag, admitted: [{ room: ATLAS, at: 1 }] })] }];
    expect(pasteCrossing([matchSources(probe, turnSources(letIn, ATLAS), "turn")], ATLAS)).toBeUndefined();
    const sentBack: ModelMessage[] = [{ role: "user", content: [result("t1", BIRCH_NOTE, { ...birchTag, admitted: [{ room: ATLAS, at: 1, back: 2 }] })] }];
    expect(pasteCrossing([matchSources(probe, turnSources(sentBack, ATLAS), "turn")], ATLAS)).toMatchObject({ room: BIRCH });
    const shared: ModelMessage[] = [{ role: "user", content: [result("t1", BIRCH_NOTE)] }, ...history];
    expect(pasteCrossing([matchSources(probe, turnSources(shared, ATLAS), "turn")], ATLAS)).toBeUndefined();
  });
});

const person: Who = { author: "person" };
const ws = { workspace: "w" };
const IN_ATLAS: MemoryContext = { ...ws, room: ATLAS, roomName: "Client Atlas" };
const IN_BIRCH: MemoryContext = { ...ws, room: BIRCH, roomName: "Client Birch" };

function store() {
  const kv = new Map<string, unknown>();
  return { kv, get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => { kv.set(k, structuredClone(v)); }, delete: async (k: string) => { kv.delete(k); } };
}

describe("memory notes (engine)", () => {
  it("names the other Room and counts its notes, never their words, and only for a window in a Room", async () => {
    const e = new MemoryEngine({ kv: store() as never, now: () => 1000 });
    const birch = must((await e.save({ text: BIRCH_NOTE }, IN_BIRCH, person)).item, "note");
    const r = await e.pasteMatches(PASTE, IN_ATLAS);
    expect(r).toEqual({ here: 0, hits: [{ room: BIRCH, roomName: "Client Birch", kind: "note" }] });
    expect(JSON.stringify(r)).not.toContain("250");
    expect(pasteCrossing([r], ATLAS)).toMatchObject({ notes: 1, turns: 0, roomName: "Client Birch" });
    expect(await e.pasteMatches(PASTE, IN_BIRCH)).toEqual({ here: 1, hits: [] });
    expect(await e.pasteMatches(PASTE, ws)).toEqual({ here: 0, hits: [] });
    expect(await e.pasteMatches("hi", IN_ATLAS)).toEqual({ here: 0, hits: [] });
    // Brought into Atlas by the person: the words are here already, so nothing to say.
    await e.bringAcross(birch.id, IN_ATLAS, person);
    expect(pasteCrossing([await e.pasteMatches(PASTE, IN_ATLAS)], ATLAS)).toBeUndefined();
  });
});

// ------------------------------------------------------------------ the message box

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

function stubMini(room?: { id: string; name: string }) {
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
  const s = useCtl(c);
  return <Composer key={s.conv?.id ?? "new"} c={c} s={s} />;
}

async function setup(room?: { id: string; name: string }) {
  const { mini, sent } = stubMini(room);
  const c = new Controller(mini as never, init as never);
  await c.load({ openLast: false });
  await c.memory.save({ text: BIRCH_NOTE }, IN_BIRCH, person);
  await act(async () => { render(<View c={c} />, root); });
  const box = () => must(root.querySelector("textarea"), "message box");
  const paste = async (words: string, at = box().value.length, end = at) => {
    const e = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(e, "clipboardData", { value: { types: ["text/plain"], files: [], items: [], getData: (k: string) => (k === "text/plain" ? words : "") } });
    await act(async () => {
      box().setSelectionRange(at, end);
      box().dispatchEvent(e);
      box().setRangeText(words, at, end, "end");
      box().dispatchEvent(new Event("input", { bubbles: true }));
    });
    for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  };
  const line = () => root.querySelector("[data-customs-paste]");
  const press = async (label: string) => {
    const b = must([...root.querySelectorAll("[data-customs-paste] button")].find((x) => x.textContent === label), label) as HTMLButtonElement;
    await act(async () => { b.click(); });
  };
  return { c, sent, box, paste, line, press };
}

describe("the message box (controller and Composer)", () => {
  it("says so under the box in Atlas, takes it out and puts it back on the person's press, and sends nothing", async () => {
    const { c, sent, box, paste, line, press } = await setup({ id: ATLAS, name: "Client Atlas" });
    expect(await c.customsPaste(PASTE)).toMatchObject({ room: BIRCH, notes: 1 });
    await act(async () => { box().value = "Hello. "; box().dispatchEvent(new Event("input", { bubbles: true })); });
    await paste(PASTE);
    expect(must(line(), "line").textContent).toContain("This paste matches a note kept in Client Birch. If you send it, the agent here reads it.");
    expect(must(line(), "line").textContent).not.toContain("250 seats");
    await press("Take it out");
    expect(box().value).toBe("Hello. ");
    expect(must(line(), "line").textContent).toContain("Taken out of your message.");
    await press("Put it back");
    expect(box().value).toBe(`Hello. ${PASTE}`);
    expect(must(line(), "line").textContent).toContain("Client Birch");
    await press("Keep it");
    expect(line()).toBeNull();
    expect(box().value).toBe(`Hello. ${PASTE}`);
    expect(sent).toHaveLength(0);
    c.dispose();
  });

  it("removes only the exact new paste before identical words already in the draft", async () => {
    const { c, sent, box, paste, press, line } = await setup({ id: ATLAS, name: "Client Atlas" });
    const head = "Please check: ";
    const tail = ` Notes already in the draft: ${PASTE}`;
    const before = `${head}[replace]${tail}`;
    await act(async () => { box().value = before; box().dispatchEvent(new Event("input", { bubbles: true })); });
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

  it("offers no automatic removal after editing the reviewed paste draft", async () => {
    const { c, sent, box, paste, line } = await setup({ id: ATLAS, name: "Client Atlas" });
    try {
      await paste(PASTE);
      const oldRemove = must([...must(line(), "line").querySelectorAll("button")].find(b => b.textContent === "Take it out"));
      const draft = `A later edit: ${PASTE}`;
      await act(async () => {
        box().value = draft;
        box().dispatchEvent(new Event("input", { bubbles: true }));
        oldRemove.click();
      });
      expect(box().value).toBe(draft);
      expect(must(line(), "line").textContent).toContain("Remove the pasted words manually.");
      expect([...must(line(), "line").querySelectorAll("button")].map(b => b.textContent)).toEqual(["Keep it"]);
      expect(box().value).toBe(draft);
      expect(sent).toHaveLength(0);
    } finally { c.dispose(); }
  });

  it("goes once the person edits the paste away, and says nothing for a paste that matches nothing kept elsewhere", async () => {
    const { c, box, paste, line } = await setup({ id: ATLAS, name: "Client Atlas" });
    await paste(PASTE);
    expect(line()).not.toBeNull();
    await act(async () => { box().value = "something else"; box().dispatchEvent(new Event("input", { bubbles: true })); });
    expect(line()).toBeNull();
    await paste("Atlas pricing is 400 seats at 12% off with renewal on 1 June");
    expect(line()).toBeNull();
    c.dispose();
  });

  it("shows nothing with the lab off (no Room told), and in Birch itself", async () => {
    const off = await setup();
    expect(await off.c.customsPaste(PASTE)).toBeUndefined();
    await off.paste(PASTE);
    expect(off.line()).toBeNull();
    off.c.dispose();
    render(null, root);
    const birch = await setup({ id: BIRCH, name: "Client Birch" });
    await birch.paste(PASTE);
    expect(birch.line()).toBeNull();
    birch.c.dispose();
  });

  it("in the hallway, says every room can read it", async () => {
    const { c, paste, line } = await setup({ id: "", name: "", hallway: true } as never);
    await paste(PASTE);
    expect(must(line(), "line").textContent).toContain("Sent from outside your rooms, every room can read it.");
    c.dispose();
  });
});
