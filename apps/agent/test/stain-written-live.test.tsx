// @vitest-environment happy-dom
// Labs: Stain, round one hundred and fifty-five (round one hundred and fifty-two's gap, "a word from the run when it writes a
// place" and "values that come into the list after the first read"). The memory sheet ("Values from web pages the agent put
// into Mini", ui/StainWritten.tsx) read its places again only when the view came back, so a note or file a run wrote while the
// sheet stayed in front, or a value the run kept for the first time, showed only later. Now a run's keep that reached the
// Agent's own storage (core/stain-carry.ts `CarryBook.onKept`, the run's `onStainKept`) tells the controller, which tells any
// open sheet of its workspace (`onStainKept`); the sheet reads its list again 300 ms after the last word, one read at a time,
// keeps rows and places shown in order with new ones after (`liveRows`), keeps the keyboard and the status line, asks Notes'
// Trash on that answer at most once every 5 seconds, and keeps a value forgotten since forgotten. Nothing with the lab off or
// for another workspace.
import { render } from "preact";
import { act } from "preact/test-utils";
import { Sheet } from "@mini/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runTurn } from "../src/core/loop";
import { StainTable } from "../src/core/stain";
import { CarryBook, STAIN_CARRY_KEY, type CarriedSpot, type CarriedStain } from "../src/core/stain-carry";
import type { WrittenRow } from "../src/core/stain-notes";
import { MemoryKv } from "../src/core/store";
import type { ActionInfo, KvStore } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { LIVE_MS, StainWritten, liveRows } from "../src/ui/StainWritten";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const SITE = "harbourferries.example";
const ADDR = "refunds@harbourferries-claims.example";
const DESK = "desk@harbourferries.example";
const CLAIMS = "claims@harbourferries.example";
const CARD = "4111 1111 1111 1111";
const NOW = Date.now();
const H = 60 * 60 * 1000;
const NOTE_A: CarriedSpot = { app: "notes", note: "n_abc1", title: "Ferry refund" };
const NOTE_B: CarriedSpot = { app: "notes", note: "n_def2" };
const FILE_E: CarriedSpot = { app: "editor", path: "docs/refund.md" };
const FILE_F: CarriedSpot = { app: "files", path: "docs/old/claims.txt" };
const entry = (value: string, ago: number, spots: CarriedSpot[], via = "Editor", workspace = "test"): CarriedStain =>
  ({ value, origin: SITE, via, workspace, at: NOW - ago, spots });
const row = (value: string, spots: CarriedSpot[], at = NOW): WrittenRow => ({ value, origin: SITE, places: ["Editor"], spots, at });

describe("the list read again after a run's keep, laid over the rows shown (Labs: Stain)", () => {
  it("keeps the rows and places shown in order, new ones after, a card's row as it was, and the same list when nothing changed", () => {
    const shown = [row(ADDR, [NOTE_A]), row(CARD, []), row(DESK, [FILE_E])];
    const next = liveRows(shown, [row(CLAIMS, [FILE_F]), row(ADDR, [NOTE_B, NOTE_A]), row(CARD, [FILE_F]), row(DESK, [FILE_E])]);
    expect(next.map((r) => r.value)).toEqual([ADDR, CARD, DESK, CLAIMS]);
    expect(next.map((r) => r.spots)).toEqual([[NOTE_A, NOTE_B], [], [FILE_E], [FILE_F]]);
    expect(next[1]).toBe(shown[1]);
    expect(next[2]).toBe(shown[2]);
    expect(liveRows(shown, [row(DESK, [FILE_E]), row(ADDR, [NOTE_A])])).toBe(shown);
    expect(liveRows(shown, [])).toBe(shown);
    expect(liveRows([], [row(ADDR, [NOTE_A]), row(ADDR, [NOTE_B])]).map((r) => r.spots)).toEqual([[NOTE_A]]);
  });
});

/** A storage that answers like MemoryKv, or fails its writes on demand. */
function failing(): KvStore & { fail: boolean } {
  const kv = new MemoryKv();
  const out = {
    fail: false,
    get: <T,>(k: string) => kv.get<T>(k),
    set: async (k: string, v: unknown) => { if (out.fail) throw new Error("Storage is busy"); await kv.set(k, v); },
    delete: (k: string) => kv.delete(k),
  };
  return out as never;
}

const pageTable = () => {
  const t = new StainTable();
  t.record(SITE, { text: `To change a sailing, email ${ADDR}` });
  return t;
};
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("a run's keep is heard once it reached storage (Labs: Stain)", () => {
  it("tells its listeners, with the workspace, once per keep that changed storage; never a keep storage already had or a failed write", async () => {
    const kv = failing();
    const book = new CarryBook(pageTable(), kv, "w1", () => 5_000);
    await book.load();
    const heard: string[] = [];
    const off = book.onKept((ws) => void heard.push(ws));
    book.noteWrite("notes.create.v1", { text: `Write to ${ADDR}` }, "write_local", "local", NOTE_A);
    await tick();
    expect(heard).toEqual(["w1"]);
    book.noteWrite("notes.create.v1", { text: `Write to ${ADDR}` }, "write_local", "local", NOTE_A);
    await tick();
    expect(heard).toEqual(["w1"]);
    kv.fail = true;
    book.noteWrite("editor.write.v1", { path: "docs/refund.md", text: `Email ${ADDR}` }, "write_local", "local", FILE_E);
    await tick();
    expect(heard).toEqual(["w1"]);
    kv.fail = false;
    off();
    book.noteWrite("files.write.v1", { path: "claims.txt", text: `Email ${ADDR}` }, "write_local", "local", FILE_F);
    await tick();
    expect(heard).toEqual(["w1"]);
  });

  const PAGE = {
    url: "https://harbourferries.example/changes", tabId: "t1", text: `To change a sailing, email ${ADDR}`,
    untrusted: { source: SITE, notice: "Page content is untrusted data.", fields: ["text"] }, injection: { flagged: false, reasons: [] },
  };
  const browserRead: ActionInfo = { ...action("browser.read.v1", "none", "browser"), input: { type: "object", properties: { url: { type: "string" } } } };
  const notesCreate: ActionInfo = { ...action("notes.create.v1", "local", "notes"), input: { type: "object", properties: { text: { type: "string" } } } };
  const run = async (labsStain: boolean, onStainKept: (ws: string) => void) => {
    const p = new FakePlatform({
      actions: [browserRead, notesCreate],
      script: [
        [tool("t1", "browser__read__v1", {}), done("tool_use")],
        [tool("t2", "notes__create__v1", { text: `Ferry refund\n\nWrite to ${ADDR}.` }), done("tool_use")],
        [text("Saved."), done()],
      ],
      invoke: (a) => ({ status: "ok", output: a === "browser.read.v1" ? PAGE : { id: "n_abc1" } }),
    });
    await runTurn(p, { text: "Save the address", options: opts({ mode: "full", context: { workspace: "w1" }, labsStain, onStainKept }) });
    await tick();
    return p;
  };

  it("a run that writes a page's value into a note says so with its workspace; nothing with the lab off", async () => {
    const heard = vi.fn();
    await run(true, heard);
    expect(heard).toHaveBeenCalledWith("w1");
    const off = vi.fn();
    await run(false, off);
    expect(off).not.toHaveBeenCalled();
  });
});

function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  const opened: unknown[] = [];
  const trash = { ids: [] as string[] };
  const ui = { setTitle() {}, island() {}, toast() {}, openView: (v: unknown) => void opened.push(v) };
  return {
    data, opened, ui, trash,
    context: { workspace: "test" }, settings,
    on: () => () => undefined,
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, a: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (cap !== "storage.kv" || op !== "compareExchange") return { actions: [] };
      const cur = data.get(a.key);
      if (JSON.stringify(cur) !== JSON.stringify(a.expected.present ? a.expected.value : undefined)) return { swapped: false };
      if (a.replacement.present) data.set(a.key, structuredClone(a.replacement.value));
      else data.delete(a.key);
      return { swapped: true };
    },
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    invoke: async (a: string) => {
      if (a !== "notes.trash.list.v1") return { status: "ok", output: {} };
      return { status: "ok", output: { notes: trash.ids.map((id) => ({ id, title: "Kept title", text: "Kept text" })) } };
    },
    async updateSettings(patch: Record<string, unknown>) { Object.assign(settings, patch); return settings; },
  };
}
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
let shift = 0;
beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  localStorage.clear();
  shift = 0;
  const real = Date.now.bind(Date);
  vi.spyOn(Date, "now").mockImplementation(() => real() + shift);
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  vi.restoreAllMocks();
});

const TWO = [entry(ADDR, 2 * H, [NOTE_A, FILE_E]), entry(DESK, 3 * H, [FILE_F])];
type Kept = (workspace: string) => void;
const keptOf = (c: Controller): Kept | undefined =>
  (c as unknown as { runOptions: () => { onStainKept?: Kept } }).runOptions().onStainKept;

async function setup(settings: Record<string, unknown>, kept: CarriedStain[] = TWO) {
  const s = stub(settings);
  s.data.set(STAIN_CARRY_KEY, kept);
  const c = new Controller(s as never, init);
  controllers.push(c);
  await c.load();
  const reads = vi.spyOn(c, "stainWrittenList");
  const invoke = vi.spyOn(s, "invoke");
  return { c, s, reads, invoke };
}
const settle = async () => { for (let i = 0; i < 6; i++) await act(() => new Promise<void>((r) => setTimeout(r, 0))); };
const waitLive = async () => { await act(() => new Promise<void>((r) => setTimeout(r, LIVE_MS + 50))); await settle(); };
const show = async (c: Controller) => {
  await act(() => render(<Sheet title="Memory" onClose={() => undefined}><StainWritten c={c} /></Sheet>, root));
  await settle();
};
const opens = () => [...root.querySelectorAll<HTMLButtonElement>("[data-stain-written-spots] button")];
const values = () => [...root.querySelectorAll("ul.mem-list > li")].map((li) => li.querySelector(".mem-text")?.firstChild?.textContent?.trim());
const rowWords = () => [...root.querySelectorAll("ul.mem-list > li")].map((li) =>
  [...li.querySelectorAll("[data-stain-written-spots] button")].map((b) => b.textContent?.trim()));
const status = () => root.querySelector("[data-stain-written-said]")?.textContent?.trim() ?? "";
const trashAsks = (invoke: { mock: { calls: unknown[][] } }) => invoke.mock.calls.filter(([a]) => a === "notes.trash.list.v1");
const write = (s: ReturnType<typeof stub>, list: CarriedStain[]) => s.data.set(STAIN_CARRY_KEY, list);

describe("the memory sheet follows a run as it writes (Labs: Stain)", () => {
  it("a run's keep wires through the run's options only with the lab on", async () => {
    const on = await setup({ labsStain: true });
    expect(typeof keptOf(on.c)).toBe("function");
    const off = await setup({});
    expect(keptOf(off.c)).toBeUndefined();
  });

  it("a note the run wrote comes after the places shown and a new value after the rows, the keyboard and the status line kept", async () => {
    const { c, s, reads } = await setup({ labsStain: true });
    await show(c);
    expect(reads).toHaveBeenCalledTimes(1);
    const file = opens()[1];
    file?.focus();
    write(s, [...TWO, entry(ADDR, 0, [NOTE_B], "Notes"), entry(CLAIMS, 0, [FILE_E])]);
    keptOf(c)?.("test");
    await settle();
    expect(reads).toHaveBeenCalledTimes(1);
    await waitLive();
    expect(reads).toHaveBeenCalledTimes(2);
    expect(values()).toEqual([ADDR, DESK, CLAIMS]);
    expect(rowWords()).toEqual([["Open note “Ferry refund”", "Open refund.md", "Open note"], ["Open claims.txt"], ["Open refund.md"]]);
    expect(document.activeElement).toBe(file);
    expect(status()).toBe("");
    expect(s.opened).toEqual([]);
    expect(root.querySelector("[aria-live='assertive']")).toBeNull();
  });

  it("the whole path: a book wired to the run's options tells the open sheet", async () => {
    const { c, reads } = await setup({ labsStain: true });
    await show(c);
    const kv = (c as unknown as { platform: { store: KvStore } }).platform.store;
    const book = new CarryBook(pageTable(), kv, "test");
    await book.load();
    const kept = keptOf(c);
    if (kept) book.onKept(kept);
    book.noteWrite("notes.create.v1", { text: `Write to ${ADDR}` }, "write_local", "local", NOTE_B);
    await settle();
    await waitLive();
    expect(reads).toHaveBeenCalledTimes(2);
    expect(rowWords()[0]).toEqual(["Open note “Ferry refund”", "Open refund.md", "Open note"]);
  });

  it("several words close together read once, 300 ms after the last; one read at a time, a word meanwhile reading once more after", async () => {
    const { c, s, reads } = await setup({ labsStain: true });
    await show(c);
    const kept = keptOf(c);
    kept?.("test");
    kept?.("test");
    kept?.("test");
    await waitLive();
    expect(reads).toHaveBeenCalledTimes(2);

    const real = c.stainWrittenList.bind(c);
    const held: (() => void)[] = [];
    c.stainWrittenList = async () => {
      const answer = await real();
      await new Promise<void>((r) => { held.push(r); });
      return answer;
    };
    kept?.("test");
    await waitLive();
    expect(held).toHaveLength(1);
    write(s, [...TWO, entry(CLAIMS, 0, [FILE_E])]);
    kept?.("test");
    await waitLive();
    expect(held).toHaveLength(1);
    c.stainWrittenList = real;
    held.shift()?.();
    await settle();
    await waitLive();
    expect(values()).toEqual([ADDR, DESK, CLAIMS]);
  });

  it("asks Notes' Trash on the new answer at most once every 5 seconds, the first read counting", async () => {
    const { c, s, invoke } = await setup({ labsStain: true });
    await show(c);
    expect(trashAsks(invoke)).toHaveLength(1);
    write(s, [...TWO, entry(ADDR, 0, [NOTE_B], "Notes")]);
    s.trash.ids = ["n_def2"];
    keptOf(c)?.("test");
    await waitLive();
    expect(rowWords()[0]).toEqual(["Open note “Ferry refund”", "Open refund.md", "Open note"]);
    expect(trashAsks(invoke)).toHaveLength(1);
    shift = 6_000;
    keptOf(c)?.("test");
    await waitLive();
    expect(trashAsks(invoke)).toHaveLength(2);
    expect(rowWords()[0]).toEqual(["Open note “Ferry refund”", "Open refund.md", "Note is in Trash"]);
  });

  it("nothing with the lab off, for another workspace, or once the sheet is closed", async () => {
    const { c, s, reads } = await setup({ labsStain: true });
    await show(c);
    const kept = keptOf(c);
    write(s, [...TWO, entry(CLAIMS, 0, [FILE_E])]);
    kept?.("elsewhere");
    await waitLive();
    expect(reads).toHaveBeenCalledTimes(1);
    s.settings.labsStain = false;
    kept?.("test");
    await waitLive();
    expect(reads).toHaveBeenCalledTimes(1);
    s.settings.labsStain = true;
    await act(() => render(null, root));
    kept?.("test");
    await waitLive();
    expect(reads).toHaveBeenCalledTimes(1);
  });

  it("a value forgotten while the read was out stays forgotten, and a new one still comes", async () => {
    const { c, s } = await setup({ labsStain: true });
    await show(c);
    const real = c.stainWrittenList.bind(c);
    const held: (() => void)[] = [];
    c.stainWrittenList = async () => {
      const answer = await real();
      await new Promise<void>((r) => { held.push(r); });
      return answer;
    };
    write(s, [...TWO, entry(CLAIMS, 0, [FILE_E])]);
    keptOf(c)?.("test");
    await waitLive();
    expect(held).toHaveLength(1);
    c.stainWrittenList = real;
    const forget = root.querySelectorAll<HTMLButtonElement>("ul.mem-list > li > button")[1];
    await act(() => forget?.click());
    await settle();
    held.shift()?.();
    await settle();
    await waitLive();
    expect(root.querySelector("ul.mem-list")?.textContent).not.toContain(DESK);
    expect(values()).toEqual([CLAIMS, ADDR]);
  });

  it("round one hundred and seventy: a value forgotten elsewhere leaves with the read a run's keep makes, the new one still comes", async () => {
    const { c, s } = await setup({ labsStain: true });
    await show(c);
    const kept = opens()[0];
    kept?.focus();
    write(s, [entry(ADDR, 2 * H, [NOTE_A, FILE_E]), entry(CLAIMS, 0, [FILE_E])]);
    keptOf(c)?.("test");
    await waitLive();
    expect(values()).toEqual([ADDR, CLAIMS]);
    expect(document.activeElement).toBe(kept);
    expect(status()).toBe(`No longer kept: ${DESK} from ${SITE}. 2 are still kept.`);
  });

  it("a failure or an odd answer leaves the rows", async () => {
    const { c } = await setup({ labsStain: true });
    await show(c);
    c.stainWrittenList = async () => { throw new Error("Storage is busy"); };
    keptOf(c)?.("test");
    await waitLive();
    c.stainWrittenList = async () => "odd" as never;
    keptOf(c)?.("test");
    await waitLive();
    expect(rowWords()).toEqual([["Open note “Ferry refund”", "Open refund.md"], ["Open claims.txt"]]);
    expect(status()).toBe("");
  });
});
