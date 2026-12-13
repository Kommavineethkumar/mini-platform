// @vitest-environment happy-dom
// Labs: Stain, round one hundred and fifty-two (round one hundred and forty-three's gap, "the Agent's places asked again in the
// Agent's own memory sheet"). The memory sheet ("Values from web pages the agent put into Mini", ui/StainWritten.tsx) read
// which notes and files each value went into once per showing, and since round one hundred and thirty-seven asked only Notes'
// Trash again as the view came back, so a note or file the run wrote while the sheet stayed open showed only the next time it
// opened. Now, with the lab on, the view coming back reads the places again, in-process with the same `stainWrittenList`, at
// most once every 5 seconds with the first read counting, then Notes' Trash once on that answer; a place shown keeps its place
// and a new one comes after; an older answer is dropped; the keyboard and the status line stay. Nothing with the lab off.
import { render } from "preact";
import { act } from "preact/test-utils";
import { Sheet } from "@mini/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STAIN_CARRY_KEY, type CarriedSpot, type CarriedStain } from "../src/core/stain-carry";
import type { WrittenRow } from "../src/core/stain-notes";
import { Controller } from "../src/ui/controller";
import { StainWritten, keepSpotsOrder, keptRows, liveRows, placesAgainRows, writtenGoneSaid } from "../src/ui/StainWritten";

const SITE = "harbourferries.example";
const ADDR = "refunds@harbourferries-claims.example";
const DESK = "desk@harbourferries.example";
const CARD = "4111 1111 1111 1111";
const NOW = Date.now();
const H = 60 * 60 * 1000;
const NOTE_A: CarriedSpot = { app: "notes", note: "n_abc1", title: "Ferry refund" };
const NOTE_B: CarriedSpot = { app: "notes", note: "n_def2" };
const FILE_E: CarriedSpot = { app: "editor", path: "docs/refund.md" };
const FILE_F: CarriedSpot = { app: "files", path: "docs/old/claims.txt" };
const entry = (value: string, ago: number, spots: CarriedSpot[], via = "Editor"): CarriedStain =>
  ({ value, origin: SITE, via, workspace: "test", at: NOW - ago, spots });
const row = (value: string, spots: CarriedSpot[], at = NOW): WrittenRow => ({ value, origin: SITE, places: ["Editor"], spots, at });

describe("places read again laid over those shown (Labs: Stain)", () => {
  it("keeps the places shown in their order, new ones after, and the same list when nothing changed", () => {
    const shown = [NOTE_A, FILE_E];
    expect(keepSpotsOrder(shown, [NOTE_B, FILE_E, NOTE_A])).toEqual([NOTE_A, FILE_E, NOTE_B]);
    expect(keepSpotsOrder(shown, [FILE_E, NOTE_A])).toBe(shown);
    expect(keepSpotsOrder(shown, [FILE_F, NOTE_A])).toEqual([NOTE_A, FILE_F]);
    // Round one hundred and sixty-four: a row read with none loses the last places shown.
    expect(keepSpotsOrder(shown, [])).toEqual([]);
    const none: CarriedSpot[] = [];
    expect(keepSpotsOrder(none, [])).toBe(none);
    expect(keepSpotsOrder(shown, [{ app: "notes", note: "n_abc1", title: "Ferry refund 2" }, FILE_E])).toEqual([{ app: "notes", note: "n_abc1", title: "Ferry refund 2" }, FILE_E]);
    expect(keepSpotsOrder([], [FILE_E])).toEqual([FILE_E]);
  });

  it("only the rows asked change, never a card number's, and the same rows come back when nothing changed", () => {
    const shown = [row(ADDR, [NOTE_A]), row(CARD, []), row(DESK, [FILE_E])];
    const asked = new Set([`${ADDR}\n${SITE}`, `${CARD}\n${SITE}`]);
    const next = placesAgainRows(shown, [row(ADDR, [NOTE_B, NOTE_A]), row(CARD, [FILE_F]), row(DESK, [FILE_F])], asked);
    expect(next.map((r) => r.spots)).toEqual([[NOTE_A, NOTE_B], [], [FILE_E]]);
    expect(next[1]).toBe(shown[1]);
    expect(next[2]).toBe(shown[2]);
    expect(placesAgainRows(shown, [row(ADDR, [NOTE_A])], asked)).toBe(shown);
    expect(placesAgainRows(shown, [], asked)).toBe(shown);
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
let seen: DocumentVisibilityState = "visible";
beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  localStorage.clear();
  shift = 0;
  seen = "visible";
  const real = Date.now.bind(Date);
  vi.spyOn(Date, "now").mockImplementation(() => real() + shift);
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => seen });
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  Reflect.deleteProperty(document, "visibilityState");
  vi.restoreAllMocks();
});

const TWO = [entry(ADDR, 2 * H, [NOTE_A, FILE_E]), entry(DESK, 3 * H, [FILE_F])];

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
const show = async (c: Controller) => {
  await act(() => render(<Sheet title="Memory" onClose={() => undefined}><StainWritten c={c} /></Sheet>, root));
  await settle();
};
const hidden = async () => { seen = "hidden"; await act(() => void document.dispatchEvent(new Event("visibilitychange"))); await settle(); };
const visible = async () => { seen = "visible"; await act(() => void document.dispatchEvent(new Event("visibilitychange"))); await settle(); };
const focused = async () => { await act(() => void window.dispatchEvent(new Event("focus"))); await settle(); };
const opens = () => [...root.querySelectorAll<HTMLButtonElement>("[data-stain-written-spots] button")];
const rowWords = () => [...root.querySelectorAll("ul.mem-list > li")].map((li) =>
  [...li.querySelectorAll("[data-stain-written-spots] button")].map((b) => b.textContent?.trim()));
const status = () => root.querySelector("[data-stain-written-said]")?.textContent?.trim() ?? "";
const trashAsks = (invoke: { mock: { calls: unknown[][] } }) => invoke.mock.calls.filter(([a]) => a === "notes.trash.list.v1");
const write = (s: ReturnType<typeof stub>, list: CarriedStain[]) => s.data.set(STAIN_CARRY_KEY, list);

describe("the Agent's places read again while the memory sheet stays open (Labs: Stain)", () => {
  it("shown again after hidden, a note the run wrote is listed after the others, Notes' Trash asked on that answer, the keyboard kept", async () => {
    const { c, s, reads, invoke } = await setup({ labsStain: true });
    await show(c);
    expect(rowWords()).toEqual([["Open note “Ferry refund”", "Open refund.md"], ["Open claims.txt"]]);
    expect(reads).toHaveBeenCalledTimes(1);
    const file = opens()[1];
    file?.focus();
    await hidden();
    write(s, [...TWO, entry(ADDR, 0, [NOTE_B], "Notes")]);
    s.trash.ids = ["n_def2"];
    shift = 6_000;
    await visible();
    expect(reads).toHaveBeenCalledTimes(2);
    expect(rowWords()).toEqual([["Open note “Ferry refund”", "Open refund.md", "Note is in Trash"], ["Open claims.txt"]]);
    expect(trashAsks(invoke)).toHaveLength(2);
    expect(document.activeElement).toBe(file);
    expect(status()).toBe("");
    expect(s.opened).toEqual([]);
  });

  it("a value with no places yet shows them once the run wrote one; a value new since the first read is not added", async () => {
    const { c, s } = await setup({ labsStain: true }, [entry(ADDR, H, [], "memory")]);
    await show(c);
    expect(rowWords()).toEqual([[]]);
    write(s, [entry(ADDR, H, [], "memory"), entry(ADDR, 0, [FILE_E]), entry(DESK, 0, [FILE_F])]);
    shift = 6_000;
    await focused();
    expect(rowWords()).toEqual([["Open refund.md"]]);
    expect(root.textContent).not.toContain(DESK);
  });

  it("at most once every 5 seconds, the first read counting; the same answer draws nothing again", async () => {
    const { c, reads } = await setup({ labsStain: true });
    await show(c);
    const before = opens();
    shift = 4_000;
    await focused();
    await visible();
    expect(reads).toHaveBeenCalledTimes(1);
    shift = 5_000;
    await focused();
    await visible();
    expect(reads).toHaveBeenCalledTimes(2);
    expect(opens()).toEqual(before);
    expect(opens().every((b, i) => b === before[i])).toBe(true);
  });

  it("nothing is read while hidden or with the lab off", async () => {
    const { c, s, reads, invoke } = await setup({ labsStain: true });
    await show(c);
    shift = 6_000;
    await hidden();
    await focused();
    expect(reads).toHaveBeenCalledTimes(1);
    seen = "visible";
    s.settings.labsStain = false;
    await focused();
    expect(reads).toHaveBeenCalledTimes(1);
    expect(trashAsks(invoke)).toHaveLength(1);
  });

  it("a failure or an odd answer leaves the rows; a failure asks Notes nothing", async () => {
    const { c, invoke } = await setup({ labsStain: true });
    await show(c);
    c.stainWrittenList = async () => { throw new Error("Storage is busy"); };
    shift = 6_000;
    await focused();
    expect(rowWords()).toEqual([["Open note “Ferry refund”", "Open refund.md"], ["Open claims.txt"]]);
    expect(trashAsks(invoke)).toHaveLength(1);
    c.stainWrittenList = async () => "odd" as never;
    shift = 12_000;
    await focused();
    expect(rowWords()).toEqual([["Open note “Ferry refund”", "Open refund.md"], ["Open claims.txt"]]);
    expect(status()).toBe("");
  });

  it("where the place the keyboard was on goes, the keyboard goes to the first Open left in its row", async () => {
    const { c, s } = await setup({ labsStain: true });
    await show(c);
    const file = opens()[1];
    file?.focus();
    write(s, [entry(ADDR, 2 * H, [NOTE_A]), entry(DESK, 3 * H, [FILE_F])]);
    shift = 6_000;
    await focused();
    expect(rowWords()).toEqual([["Open note “Ferry refund”"], ["Open claims.txt"]]);
    expect(document.activeElement).toBe(opens()[0]);
  });

  it("never asks about a card number: its row keeps what it showed", async () => {
    const { c, s } = await setup({ labsStain: true }, [entry(CARD, H, []), entry(ADDR, 2 * H, [NOTE_A])]);
    await show(c);
    expect(root.textContent).toContain("Card number ending 1111");
    write(s, [entry(CARD, 0, [FILE_E]), entry(ADDR, 2 * H, [NOTE_A])]);
    shift = 6_000;
    await focused();
    expect(rowWords()).toEqual([[], ["Open note “Ferry refund”"]]);
  });

  it("a value forgotten while the read was out stays forgotten; an answer older than the latest read is dropped", async () => {
    const { c, s } = await setup({ labsStain: true });
    await show(c);
    const real = c.stainWrittenList.bind(c);
    const held: (() => void)[] = [];
    const slow = async () => {
      const answer = await real();
      await new Promise<void>((r) => { held.push(r); });
      return answer;
    };
    c.stainWrittenList = slow;
    write(s, [...TWO, entry(DESK, 0, [FILE_E])]);
    shift = 6_000;
    await focused();
    c.stainWrittenList = real;
    const forget = root.querySelectorAll<HTMLButtonElement>("ul.mem-list > li > button")[1];
    forget?.focus();
    await act(() => forget?.click());
    await settle();
    held.shift()?.();
    await settle();
    expect(root.querySelector("ul.mem-list")?.textContent).not.toContain(DESK);
    expect(rowWords()).toEqual([["Open note “Ferry refund”", "Open refund.md"]]);

    c.stainWrittenList = slow;
    write(s, [entry(ADDR, 0, [NOTE_B]), entry(ADDR, 2 * H, [NOTE_A, FILE_E])]);
    shift = 12_000;
    await focused();
    const older = held.shift();
    write(s, [entry(ADDR, 0, [FILE_F]), entry(ADDR, 2 * H, [NOTE_A, FILE_E])]);
    shift = 18_000;
    await focused();
    held.shift()?.();
    await settle();
    older?.();
    await settle();
    expect(rowWords()).toEqual([["Open note “Ferry refund”", "Open refund.md", "Open claims.txt"]]);
  });
});

// Round one hundred and sixty-four (rounds one hundred and forty-nine's and fifty-two's gap, "a place forgotten elsewhere taking
// a value's last places away while the sheet stays open"): a read that went through and names a row with no notes or files
// takes its Opens away, as a fresh open with none shows it; a place gone from a row goes while the others keep their order; a
// failure, an odd answer, an answer with no rows or an older answer leaves them.
describe("a place forgotten elsewhere leaves the memory sheet while it stays open (Labs: Stain)", () => {
  it("the rows laid over: a row read with no places loses them, a card number's row never changes", () => {
    const shown = [row(ADDR, [NOTE_A, FILE_E]), row(CARD, [FILE_F]), row(DESK, [FILE_F])];
    const asked = new Set([`${ADDR}\n${SITE}`, `${CARD}\n${SITE}`, `${DESK}\n${SITE}`]);
    const next = placesAgainRows(shown, [row(ADDR, []), row(CARD, []), row(DESK, [FILE_F])], asked);
    expect(next.map((r) => r.spots)).toEqual([[], [FILE_F], [FILE_F]]);
    expect(next[1]).toBe(shown[1]);
    expect(next[2]).toBe(shown[2]);
    expect(liveRows(shown, [row(DESK, []), row(ADDR, [FILE_E])]).map((r) => r.spots)).toEqual([[FILE_E], [FILE_F], []]);
  });

  it("a value whose places were forgotten elsewhere shows none, its row and line kept, the keyboard on its Forget", async () => {
    const { c, s } = await setup({ labsStain: true });
    await show(c);
    const line = root.querySelector("ul.mem-list > li .mem-sub")?.textContent;
    opens()[1]?.focus();
    write(s, [entry(ADDR, 2 * H, []), entry(DESK, 3 * H, [FILE_F])]);
    shift = 6_000;
    await focused();
    expect(rowWords()).toEqual([[], ["Open claims.txt"]]);
    const first = root.querySelector("ul.mem-list > li");
    expect(first?.querySelector("[data-stain-written-spots]")).toBeNull();
    expect(first?.querySelector(".mem-sub")?.textContent).toBe(line);
    expect(document.activeElement).toBe(first?.querySelector(":scope > button"));
    expect(status()).toBe("");
    expect(s.opened).toEqual([]);
  });

  it("one of two places goes and the other keeps its place; the keyboard goes to the next Open in its row", async () => {
    const { c, s } = await setup({ labsStain: true }, [entry(ADDR, 2 * H, [NOTE_A, FILE_E, NOTE_B]), entry(DESK, 3 * H, [FILE_F])]);
    await show(c);
    expect(rowWords()).toEqual([["Open note “Ferry refund”", "Open refund.md", "Open note"], ["Open claims.txt"]]);
    opens()[0]?.focus();
    write(s, [entry(ADDR, 2 * H, [NOTE_B, FILE_E]), entry(DESK, 3 * H, [FILE_F])]);
    shift = 6_000;
    await focused();
    expect(rowWords()).toEqual([["Open refund.md", "Open note"], ["Open claims.txt"]]);
    expect(document.activeElement).toBe(opens()[0]);
  });

  it("a failure leaves the places; an older answer with none is dropped", async () => {
    const { c, s } = await setup({ labsStain: true });
    await show(c);
    const shown = [["Open note “Ferry refund”", "Open refund.md"], ["Open claims.txt"]];
    const real = c.stainWrittenList.bind(c);
    write(s, [entry(ADDR, 2 * H, []), entry(DESK, 3 * H, [])]);
    c.stainWrittenList = async () => { throw new Error("Storage is busy"); };
    shift = 6_000;
    await focused();
    expect(rowWords()).toEqual(shown);
    shift = 12_000;
    // An older read that says none, answered after a newer one that says the places are there, is dropped.
    const held: (() => void)[] = [];
    c.stainWrittenList = async () => {
      const answer = await real();
      await new Promise<void>((r) => { held.push(r); });
      return answer;
    };
    shift = 18_000;
    await focused();
    write(s, TWO);
    shift = 24_000;
    await focused();
    held[1]?.();
    await settle();
    held[0]?.();
    await settle();
    expect(rowWords()).toEqual(shown);
  });
});

// Round one hundred and seventy (round one hundred and sixty-four's gap, "a value forgotten elsewhere leaving the list while the
// sheet stays open"): a read that went through, is current and is wholly well formed takes away the rows it no longer names, an
// answer with no rows taking them all; the status line says what went, and the keyboard in a row that went goes to the next
// row's Forget, the one before it, or the sheet's Close. A failure, an odd answer or an older answer leaves the rows.
describe("a value forgotten elsewhere leaves the memory sheet while it stays open (Labs: Stain)", () => {
  const forgets = () => [...root.querySelectorAll<HTMLButtonElement>("ul.mem-list > li > button")];
  const values = () => [...root.querySelectorAll("ul.mem-list > li")].map((li) => li.querySelector(".mem-text")?.firstChild?.textContent?.trim());

  it("the rows kept: those named stay in order, the rest go; an odd entry takes nothing; no rows takes them all", () => {
    const shown = [row(ADDR, [NOTE_A]), row(CARD, []), row(DESK, [FILE_F])];
    const { rows, gone } = keptRows(shown, [row(DESK, []), row(ADDR, [])]);
    expect(rows).toEqual([shown[0], shown[2]]);
    expect(gone).toEqual([shown[1]]);
    expect(keptRows(shown, [row(DESK, []), row(CARD, []), row(ADDR, [])]).rows).toBe(shown);
    expect(keptRows(shown, [row(ADDR, []), { value: DESK }]).rows).toBe(shown);
    expect(keptRows(shown, [row(ADDR, []), "odd"]).gone).toEqual([]);
    expect(keptRows(shown, [])).toEqual({ rows: [], gone: shown });
    expect(writtenGoneSaid([shown[2] as WrittenRow], 2)).toBe(`No longer kept: ${DESK} from ${SITE}. 2 are still kept.`);
    expect(writtenGoneSaid([shown[1] as WrittenRow], 1)).toBe(`No longer kept: a card number from ${SITE}. 1 is still kept.`);
    expect(writtenGoneSaid(shown, 0)).toBe("No longer kept: 3 values. None is kept now.");
  });

  it("a value forgotten elsewhere leaves as the view comes back; the keyboard on its Forget goes to the one before it", async () => {
    const { c, s } = await setup({ labsStain: true });
    await show(c);
    forgets()[1]?.focus();
    write(s, [entry(ADDR, 2 * H, [NOTE_A, FILE_E])]);
    shift = 6_000;
    await focused();
    expect(values()).toEqual([ADDR]);
    expect(rowWords()).toEqual([["Open note “Ferry refund”", "Open refund.md"]]);
    expect(status()).toBe(`No longer kept: ${DESK} from ${SITE}. 1 is still kept.`);
    expect(document.activeElement).toBe(forgets()[0]);
    expect(s.opened).toEqual([]);
  });

  it("the keyboard on an Open of a row that went goes to the next row's Forget; a row elsewhere keeps the keyboard", async () => {
    const third = entry("claims@harbourferries.example", 4 * H, [NOTE_B]);
    const { c, s } = await setup({ labsStain: true }, [...TWO, third]);
    await show(c);
    opens()[1]?.focus();
    write(s, [entry(DESK, 3 * H, [FILE_F]), third]);
    shift = 6_000;
    await focused();
    expect(values()).toEqual([DESK, "claims@harbourferries.example"]);
    expect(document.activeElement).toBe(forgets()[0]);
    const kept = opens()[1];
    kept?.focus();
    write(s, [third]);
    shift = 12_000;
    await focused();
    expect(values()).toEqual(["claims@harbourferries.example"]);
    expect(document.activeElement).toBe(kept);
    expect(status()).toBe(`No longer kept: ${DESK} from ${SITE}. 1 is still kept.`);
  });

  it("every value forgotten elsewhere: the heading and the status line stay, the keyboard goes to the sheet's Close", async () => {
    const { c, s } = await setup({ labsStain: true });
    await show(c);
    const all = [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Forget all");
    await act(() => all?.click());
    await settle();
    expect(root.querySelector("[data-stain-written-confirm]")).not.toBeNull();
    write(s, []);
    shift = 6_000;
    await focused();
    expect(root.querySelector("ul.mem-list")).toBeNull();
    expect(root.querySelector("[data-stain-written-confirm]")).toBeNull();
    expect(root.textContent).toContain("Values from web pages the agent put into Mini");
    expect(status()).toBe("No longer kept: 2 values. None is kept now.");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Close");
  });

  it("a card number forgotten elsewhere goes too, named by its kind; a list of only card numbers is read again", async () => {
    const { c, s, reads } = await setup({ labsStain: true }, [entry(CARD, H, [])]);
    await show(c);
    expect(root.textContent).toContain("Card number ending 1111");
    write(s, []);
    shift = 6_000;
    await focused();
    expect(reads).toHaveBeenCalledTimes(2);
    expect(root.textContent).not.toContain("Card number ending 1111");
    expect(status()).toBe(`No longer kept: a card number from ${SITE}. None is kept now.`);
    expect(root.textContent).not.toContain(CARD);
  });

  it("a failure, an odd answer or an answer older than the latest read leaves the rows; nothing with the lab off", async () => {
    const { c, s } = await setup({ labsStain: true });
    await show(c);
    const real = c.stainWrittenList.bind(c);
    write(s, [entry(ADDR, 2 * H, [NOTE_A, FILE_E])]);
    c.stainWrittenList = async () => { throw new Error("Storage is busy"); };
    shift = 6_000;
    await focused();
    c.stainWrittenList = async () => [...(await real()), { value: DESK }] as never;
    shift = 12_000;
    await focused();
    expect(values()).toEqual([ADDR, DESK]);
    // An older read that no longer names a value, answered after a newer one that names it again, is dropped.
    const held: (() => void)[] = [];
    c.stainWrittenList = async () => {
      const answer = await real();
      await new Promise<void>((r) => { held.push(r); });
      return answer;
    };
    shift = 18_000;
    await focused();
    write(s, TWO);
    shift = 24_000;
    await focused();
    held[1]?.();
    await settle();
    held[0]?.();
    await settle();
    expect(values()).toEqual([ADDR, DESK]);
    expect(status()).toBe("");
    c.stainWrittenList = real;
    write(s, []);
    s.settings.labsStain = false;
    shift = 30_000;
    await focused();
    expect(status()).toBe("");
  });
});
