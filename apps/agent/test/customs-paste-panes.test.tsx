// @vitest-environment happy-dom
// Customs (moonshots.html#customs; LABS-BUILT.md "Customs", round seventy-three): a paste from another Room's pane. Round
// seventy-one's line under the message box knew only what the Agent keeps (memory notes, this chat's turns), so a note
// copied out of Client Atlas's Notes pane and pasted into the Agent in Client Birch said nothing. Mini's shell now
// remembers what the person selected in panes and in which Room, and answers `mini.ui.pasteRoom` with that Room alone.
// The Agent only says so: it never stops a send, never sends, and the model never sees the check.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryEngine, type MemoryContext, type Who } from "../src/core/memory";
import { HALLWAY } from "../src/core/memory/rooms";
import { pasteCrossingWithPanes, pasteLine, type PaneAnswer, type PasteMatches } from "../src/core/customs-paste";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";
import { Composer } from "../src/ui/parts";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

const ATLAS = "rm_atlas001";
const BIRCH = "rm_birch001";
const PASTE = "can you compare this with Birch? 400 seats at 12% off, renewal on 1 June";
const nothing: PasteMatches = { here: 0, hits: [] };
const fromAtlas: PaneAnswer = { room: { id: ATLAS, name: "Client Atlas" } };

describe("putting the shell's answer with the Agent's own (pure)", () => {
  it("a paste only the shell knows is named by its Room, as text selected in a pane", () => {
    const c = must(pasteCrossingWithPanes([nothing], BIRCH, fromAtlas), "crossing");
    expect(c).toEqual({ room: ATLAS, roomName: "Client Atlas", notes: 0, turns: 0, hallway: false, selected: true });
    expect(pasteLine(c)).toBe("This paste matches text you selected in a pane in Client Atlas. If you send it, the agent here reads it.");
    const hall = must(pasteCrossingWithPanes([nothing], HALLWAY, fromAtlas), "hallway");
    expect(pasteLine(hall)).toBe("This paste matches text you selected in a pane in Client Atlas. Sent from outside your rooms, every room can read it.");
  });

  it("the Agent's own find leads, and the shell adds that it was selected there too, by the Room's current name", () => {
    const kept: PasteMatches = { here: 0, hits: [{ room: ATLAS, roomName: "Atlas (old name)", kind: "note" }] };
    const c = must(pasteCrossingWithPanes([kept], BIRCH, fromAtlas), "crossing");
    expect(c).toMatchObject({ room: ATLAS, roomName: "Client Atlas", notes: 1, selected: true });
    expect(pasteLine(c)).toBe("This paste matches a note kept in Client Atlas, and text you selected in a pane there. If you send it, the agent here reads it.");
    const other = must(pasteCrossingWithPanes([kept], BIRCH, { room: { id: "rm_cedar001", name: "Client Cedar" } }), "other");
    expect(other).toMatchObject({ room: ATLAS, notes: 1 });
    expect(other.selected).toBeUndefined();
  });

  it("says nothing when either account has the words here already, or the shell names this Room", () => {
    expect(pasteCrossingWithPanes([nothing], BIRCH, { here: true })).toBeUndefined();
    expect(pasteCrossingWithPanes([{ here: 1, hits: [] }], BIRCH, fromAtlas)).toBeUndefined();
    expect(pasteCrossingWithPanes([nothing], ATLAS, fromAtlas)).toBeUndefined();
    expect(pasteCrossingWithPanes([nothing], BIRCH, {})).toBeUndefined();
  });

  it("never puts the pasted words in the line", () => {
    const c = must(pasteCrossingWithPanes([nothing], BIRCH, fromAtlas), "crossing");
    expect(pasteLine(c)).not.toMatch(/400|seats|June/);
  });
});

// ------------------------------------------------------------------ the message box

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

function stubMini(room: { id: string; name: string } | undefined, answer: (text: string) => Promise<PaneAnswer>) {
  const kv = new Map<string, unknown>();
  const sent: unknown[] = [];
  const asked: string[] = [];
  const mini = {
    context: { workspace: "w" }, settings: {}, on: () => () => {}, ...(room ? { room } : {}),
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => { kv.set(k, structuredClone(v)); }, delete: async (k: string) => { kv.delete(k); } },
    model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
    cap: async (c: string, op: string) => (c === "actions.invoke" && op === "list" ? { actions: [] } : {}),
    capStream: async function* (_c: string, _op: string, req: unknown) {
      sent.push(req);
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    },
    actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView() {}, pasteRoom: (text: string) => { asked.push(text); return answer(text); } },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, sent, asked };
}
const init = { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" };

function View({ c }: { c: Controller }) {
  const s = useCtl(c);
  return <Composer key={s.conv?.id ?? "new"} c={c} s={s} />;
}

async function setup(room: { id: string; name: string } | undefined, answer: (text: string) => Promise<PaneAnswer>) {
  const { mini, sent, asked } = stubMini(room, answer);
  const c = new Controller(mini as never, init as never);
  await c.load({ openLast: false });
  await act(async () => { render(<View c={c} />, root); });
  const box = () => must(root.querySelector("textarea"), "message box");
  const paste = async (words: string) => {
    const e = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(e, "clipboardData", { value: { types: ["text/plain"], files: [], items: [], getData: (k: string) => (k === "text/plain" ? words : "") } });
    await act(async () => {
      box().dispatchEvent(e);
      box().value = `${box().value}${words}`;
      box().dispatchEvent(new Event("input", { bubbles: true }));
    });
    for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  };
  const line = () => root.querySelector("[data-customs-paste]");
  const press = async (label: string) => {
    const b = must([...root.querySelectorAll("[data-customs-paste] button")].find((x) => x.textContent === label), label) as HTMLButtonElement;
    await act(async () => { b.click(); });
  };
  return { c, sent, asked, box, paste, line, press };
}

describe("the message box (controller and Composer)", () => {
  it("names the Room a pasted page or note was selected in, takes it out on the person's press, and sends nothing", async () => {
    const { c, sent, asked, box, paste, line, press } = await setup({ id: BIRCH, name: "Client Birch" }, async () => fromAtlas);
    await paste(PASTE);
    expect(asked).toEqual([PASTE]);
    await vi.waitFor(() => expect(line()?.textContent).toContain("This paste matches text you selected in a pane in Client Atlas. If you send it, the agent here reads it."));
    await press("Take it out");
    expect(box().value).toBe("");
    await press("Put it back");
    expect(box().value).toBe(PASTE);
    expect(sent).toHaveLength(0);
    c.dispose();
  });

  it("says nothing when the shell says the words are here, when it fails, or with the lab off (it is not even asked)", async () => {
    const here = await setup({ id: BIRCH, name: "Client Birch" }, async () => ({ here: true }));
    await here.paste(PASTE);
    expect(here.line()).toBeNull();
    here.c.dispose();
    render(null, root);
    const broken = await setup({ id: BIRCH, name: "Client Birch" }, async () => { throw new Error("no shell"); });
    await broken.paste(PASTE);
    expect(broken.line()).toBeNull();
    broken.c.dispose();
    render(null, root);
    const off = await setup(undefined, async () => fromAtlas);
    await off.paste(PASTE);
    expect(off.line()).toBeNull();
    expect(off.asked).toEqual([]);
    off.c.dispose();
  });

  it("with a note the Agent keeps there too, the line says both", async () => {
    const person: Who = { author: "person" };
    const IN_ATLAS: MemoryContext = { workspace: "w", room: ATLAS, roomName: "Client Atlas" };
    const { c, paste, line } = await setup({ id: BIRCH, name: "Client Birch" }, async () => fromAtlas);
    await c.memory.save({ text: "Atlas: 400 seats at 12% off, renewal on 1 June" }, IN_ATLAS, person);
    await paste(PASTE);
    await vi.waitFor(() => expect(line()?.textContent).toContain("This paste matches a note kept in Client Atlas, and text you selected in a pane there."));
    c.dispose();
  });
});

// Keep the engine import honest: a paste the Agent never read is unknown to its memory.
describe("memory alone", () => {
  it("knows nothing of a page it never read", async () => {
    const kv = new Map<string, unknown>();
    const e = new MemoryEngine({ kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => { kv.set(k, v); }, delete: async (k: string) => { kv.delete(k); } } as never, now: () => 1 });
    expect(await e.pasteMatches(PASTE, { workspace: "w", room: BIRCH, roomName: "Client Birch" })).toEqual({ here: 0, hits: [] });
  });
});
