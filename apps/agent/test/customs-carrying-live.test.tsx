// @vitest-environment happy-dom
// Customs (moonshots.html#customs; LABS-BUILT.md "Customs"), round thirty-two: what a run carries, as it works. Round
// twenty-nine counted what a run in a Room was given as it started; now each tool result its own calls return is counted
// too (kept where the run writes: its Room, or no room in the hallway), and the chat shows the record in one line beside
// the composer, for the chat's latest run, with "What it carries" opening the run page. Counts and Room names only,
// never content; it changes nothing a run reads; a run with no Room (the lab off) records nothing and the line is gone.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { carriedRead, carryingLines, carryingSummary, cleanCarrying, MAX_CARRIED_READ, type Carrying } from "../src/core/customs-carried";
import { runTurn } from "../src/core/loop";
import { HALLWAY } from "../src/core/memory";
import type { Run, Step } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";
import { CustomsCarryingLine } from "../src/ui/CustomsCarrying";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const BIRCH = { id: "rm_birch001", name: "Client Birch" };
const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
const CEDAR = { id: "rm_cedar001", name: "Client Cedar" };
const inAtlas = { context: { room: ATLAS.id, roomName: ATLAS.name } };
const inHall = { context: { room: HALLWAY } };
const NONE = { notes: 0, results: 0, replies: 0, messages: 0 };
const SECRET = "Atlas portal: 400 seats at 12% off";

const atlas = (over: Partial<Carrying> = {}): Carrying => ({ room: ATLAS.id, roomName: ATLAS.name, here: { ...NONE, notes: 2, messages: 1 }, shared: { ...NONE, notes: 1 }, brought: [], ...over });
const stopNote = (room: { id: string; name?: string }) => ({ room: room.id, ...(room.name ? { roomName: room.name } : {}), itemId: "n9" });

describe("carriedRead (pure)", () => {
  it("counts only tool results, returns a new record and leaves the old one as it was", () => {
    const c = atlas();
    const next = carriedRead(c, [{ type: "tool_result" }, { type: "text" }, { type: "tool_result" }, { type: "image" }]);
    expect(next.read).toEqual({ ...NONE, results: 2 });
    expect(c.read).toBeUndefined();
    expect(next.here).toEqual(c.here);
    expect(carriedRead(next, [{ type: "tool_result" }]).read?.results).toBe(3);
    // Nothing to count: the same record back.
    expect(carriedRead(c, [{ type: "text" }])).toBe(c);
    expect(carriedRead(c, [])).toBe(c);
  });

  it("stops at a bound, and a stored record is cleaned on the way back", () => {
    const big = carriedRead(atlas({ read: { ...NONE, results: MAX_CARRIED_READ } }), [{ type: "tool_result" }]);
    expect(big.read?.results).toBe(MAX_CARRIED_READ);
    expect(cleanCarrying({ ...atlas(), read: { results: 3, notes: -1, replies: "x" } })?.read).toEqual({ ...NONE, results: 3 });
    expect(cleanCarrying({ ...atlas(), read: { results: 0 } })?.read).toBeUndefined();
    expect(cleanCarrying({ ...atlas(), read: "lots" })?.read).toBeUndefined();
  });
});

describe("the words", () => {
  it("the panel says what the run read as it worked, where it is kept", () => {
    const { lines } = carryingLines(atlas({ read: { ...NONE, results: 3 } }));
    expect(lines.find((l) => l.kind === "read")?.text).toBe("Read as it worked: 3 tool results, kept in Client Atlas.");
    const hall = carryingLines({ room: HALLWAY, here: NONE, shared: NONE, brought: [], read: { ...NONE, results: 1 } });
    expect(hall.lines.map((l) => l.text)).toEqual(["Read as it worked: 1 tool result, kept in no room."]);
  });

  it("the composer's line: where, how many in all, and what stayed at the border", () => {
    const c = atlas({ read: { ...NONE, results: 3 } });
    expect(carryingSummary(c)).toBe("Carrying Client Atlas and no room: 3 notes, 3 tool results and 1 of your messages.");
    expect(carryingSummary(c, [stopNote(BIRCH)])).toBe("Carrying Client Atlas and no room: 3 notes, 3 tool results and 1 of your messages. 1 note stayed in Client Birch.");
    expect(carryingSummary(c, [stopNote(BIRCH), stopNote(CEDAR)], true)).toBe("The last run carried Client Atlas and no room: 3 notes, 3 tool results and 1 of your messages. Things in 2 other rooms stayed there.");
    const brought = atlas({ brought: [{ room: BIRCH.id, roomName: BIRCH.name, ...NONE, results: 2 }] });
    expect(carryingSummary(brought)).toBe("Carrying Client Atlas, no room and what you brought in: 3 notes, 2 tool results and 1 of your messages.");
    expect(carryingSummary({ room: HALLWAY, here: NONE, shared: NONE, brought: [] })).toBe("Carrying only what belongs to no room: nothing yet.");
  });
});

describe("a run counts what its tools return", () => {
  const platform = () => new FakePlatform({ actions: [action("web.fetch.v1", "none", "web")], script: [], invoke: async () => ({ status: "ok", output: { text: SECRET } }) });

  it("in a Room: each result is counted as read, kept there, and none of it is in the record", async () => {
    const p = platform();
    p.script = [[tool("t1", "web__fetch__v1", { url: "https://atlas.example" }), done("tool_use")], [tool("t2", "web__fetch__v1", { url: "https://atlas.example/2" }), done("tool_use")], [text("Read both."), done()]];
    const r = await runTurn(p, { text: "Check the Atlas portal", options: opts(inAtlas) });
    expect(r.run.carrying?.read).toEqual({ ...NONE, results: 2 });
    const s = JSON.stringify(r.run.carrying);
    for (const w of ["400", "12%", "atlas.example"]) expect(s).not.toContain(w);
    expect(carryingLines(r.run.carrying as NonNullable<typeof r.run.carrying>).lines.some((l) => l.text === "Read as it worked: 2 tool results, kept in Client Atlas.")).toBe(true);
    // The record grew while the run worked: a run event before the end already counted the first result.
    const seen = p.events.flatMap((e) => (e && typeof e === "object" && (e as { type?: string }).type === "run" ? [(e as { run: Run }).run] : []));
    expect(seen.some((x) => x.status === "running" && x.carrying?.read?.results === 1)).toBe(true);
  });

  it("in the hallway: counted as kept in no room", async () => {
    const p = platform();
    p.script = [[tool("t1", "web__fetch__v1", { url: "https://x.example" }), done("tool_use")], [text("ok"), done()]];
    const r = await runTurn(p, { text: "Look", options: opts(inHall) });
    expect(r.run.carrying?.room).toBe(HALLWAY);
    expect(r.run.carrying?.read?.results).toBe(1);
    expect(r.run.carrying?.here).toEqual(NONE);
  });

  it("with no Room (the lab off): nothing is recorded", async () => {
    const p = platform();
    p.script = [[tool("t1", "web__fetch__v1", { url: "https://x.example" }), done("tool_use")], [text("ok"), done()]];
    const r = await runTurn(p, { text: "Look", options: opts() });
    expect(r.run.carrying).toBeUndefined();
  });
});

describe("the line beside the composer", () => {
  let el: HTMLElement | undefined;
  afterEach(() => { if (el) { render(null, el); el.remove(); el = undefined; } });
  const host = () => { el = document.createElement("div"); document.body.append(el); return el; };

  it("shows the record with one press that opens the run page, and nothing without a Room", () => {
    const at = host();
    const opened = vi.fn();
    const steps = [{ id: "s1", kind: "model", action: "customs", title: "Kept at the border", status: "ok", startedAt: 1, customs: stopNote(BIRCH) }] as unknown as Step[];
    render(<CustomsCarryingLine run={{ carrying: atlas({ read: { ...NONE, results: 1 } }), steps, status: "running" }} onOpen={opened} />, at);
    expect(at.textContent).toContain("Carrying Client Atlas and no room: 3 notes, 1 tool result and 1 of your messages. 1 note stayed in Client Birch.");
    const buttons = at.querySelectorAll("button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.textContent).toBe("What it carries");
    buttons[0]?.click();
    expect(opened).toHaveBeenCalledTimes(1);
    render(<CustomsCarryingLine run={{ carrying: atlas(), steps: [], status: "done" }} />, at);
    expect(at.textContent).toContain("The last run carried Client Atlas");
    expect(at.querySelectorAll("button")).toHaveLength(0);
    render(<CustomsCarryingLine run={{ steps: [], status: "done" }} />, at);
    expect(at.textContent).toBe("");
  });

  it("sits in the chat while the shell tells the window a Room, and is gone when the lab is off", async () => {
    const kv = new Map<string, unknown>();
    let onRoom: ((r: unknown) => void) | undefined;
    const mini = {
      context: { workspace: "w" }, settings: {}, room: { id: ATLAS.id, name: ATLAS.name },
      on: (t: string, cb: (r: unknown) => void) => { if (t === "room") onRoom = cb; return () => {}; },
      kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
      model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
      capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
      cap: async (cap: string, op: string, a: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
        if (cap !== "storage.kv" || op !== "compareExchange") return { actions: [] };
        if (JSON.stringify(kv.get(a.key)) !== JSON.stringify(a.expected.present ? a.expected.value : undefined)) return { swapped: false };
        if (a.replacement.present) kv.set(a.key, structuredClone(a.replacement.value)); else kv.delete(a.key);
        return { swapped: true };
      },
      actions: { list: async () => [] }, activity: { list: async () => [] }, ui: { setTitle() {}, island() {}, toast() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
    };
    const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
    const at = host();
    const line = () => at.querySelector("[data-customs-carrying]");
    try {
      await c.load();
      await act(async () => { render(<Chat c={c} />, at); });
      await act(async () => { await c.send("How many seats does Atlas have?"); });
      await vi.waitFor(() => expect(line()?.textContent).toContain("Client Atlas and no room"), { timeout: 5000 });
      expect(line()?.textContent).not.toContain("400");
      await act(async () => { onRoom?.(null); });
      await vi.waitFor(() => expect(line()).toBeNull());
    } finally {
      c.dispose();
    }
  }, 20_000);
});
