// @vitest-environment happy-dom
// Circle it in Notes: the shell asks which block is under a pen stroke (`ink.at`, read only), and only after the person's
// Do it picks it (`ink.pick`) or cuts it (`ink.cut`, through the same path as typing), and puts a cut back (`ink.uncut`).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const PLAN = { id: "n_1", text: "Plan\n\nShip the rail fix.\n- Line 14: review the Dusk contrast\n\nFerry fares: 14 and 17", title: "Plan", pinned: false, createdAt: 1, updatedAt: 3_000 };
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => []), create: vi.fn(),
  update: vi.fn(async (id: string, patch: { text?: string }) => ({ id, text: patch.text ?? "", title: "Plan", pinned: false, createdAt: 1, updatedAt: 4_000 })),
  remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
const handlers = vi.hoisted(() => new Map<string, (input: unknown) => unknown>());
const view = vi.hoisted(() => ({ params: { noteId: "n_1" } as Record<string, unknown>, slot: "pane" }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view,
    on: () => () => {}, handle: (name: string, fn: (input: unknown) => unknown) => { handlers.set(name, fn); return () => { if (handlers.get(name) === fn) handlers.delete(name); }; },
    sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
  },
}));
import { App } from "../src/App";
import { inkGeometry, type Band } from "../src/inkView";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const call = async <T,>(name: string, input: unknown): Promise<T> => {
  const fn = handlers.get(name);
  if (!fn) throw new Error(`no handler for ${name}`);
  let out: unknown;
  await act(async () => { out = await fn(input); });
  await tick();
  return out as T;
};
const editor = () => host.querySelector("textarea") as HTMLTextAreaElement;
type At = { block: { id: string; label: string; noun: string } | null };
type Answer = { ok: boolean; text?: string; token?: string; reason?: string };

const realBands = inkGeometry.textBands;
describe("Notes answers Circle it", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    apiMocks.list.mockResolvedValue([PLAN]);
    apiMocks.update.mockClear();
    view.params = { noteId: "n_1" };
    await act(async () => { render(<App />, host); });
    await tick();
    // No layout here: the text box fills 0..400 x 0..300 and the five blocks sit in bands 20 px apart.
    editor().getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300, x: 0, y: 0, toJSON() {} }) as DOMRect;
    inkGeometry.textBands = (_ta, blocks): Band[] => blocks.map((_, i) => ({ top: i * 20, bottom: i * 20 + 16 }));
  });
  afterEach(() => { inkGeometry.textBands = realBands; render(null, host); vi.useRealTimers(); });

  it("answers the four commands", () => {
    for (const n of ["ink.at", "ink.pick", "ink.cut", "ink.uncut"]) expect(handlers.has(n)).toBe(true);
  });

  it("names the block under a point, and nothing between blocks or off the text box, without changing anything", async () => {
    const a = await call<At>("ink.at", { x: 50, y: 48 });
    expect(a.block).toMatchObject({ label: "Line 14: review the Dusk contrast", noun: "list item" });
    expect((await call<At>("ink.at", { x: 50, y: 28 })).block).toMatchObject({ label: "Ship the rail fix.", noun: "paragraph" });
    expect((await call<At>("ink.at", { x: 500, y: 48 })).block).toBeNull();
    expect((await call<At>("ink.at", { x: 50, y: 290 })).block).toBeNull();
    expect((await call<At>("ink.at", { x: "a", y: 1 })).block).toBeNull();
    expect(editor().value).toBe(PLAN.text);
    expect(apiMocks.update).not.toHaveBeenCalled();
  });

  it("names the block at the caret, for the typed twin", async () => {
    editor().setSelectionRange(PLAN.text.indexOf("Ferry") + 2, PLAN.text.indexOf("Ferry") + 2);
    expect((await call<At>("ink.at", { caret: true })).block).toMatchObject({ label: "Ferry fares: 14 and 17" });
  });

  it("picks a block: selects it in the text box and gives its text; without select it only gives the text", async () => {
    const { block } = await call<At>("ink.at", { x: 10, y: 45 });
    if (!block) throw new Error("no block");
    expect(await call<Answer>("ink.pick", { id: block.id, select: false })).toEqual({ ok: true, text: "Line 14: review the Dusk contrast" });
    expect(editor().selectionStart).toBe(editor().selectionEnd);
    expect(await call<Answer>("ink.pick", { id: block.id })).toEqual({ ok: true, text: "Line 14: review the Dusk contrast" });
    expect(editor().value.slice(editor().selectionStart, editor().selectionEnd)).toBe("- Line 14: review the Dusk contrast");
  });

  it("does not pick a paragraph from a previously open note", async () => {
    const copy = { ...PLAN, id: "n_2", title: "Copy", text: PLAN.text.replace(/^Plan/, "Copy") };
    apiMocks.list.mockResolvedValue([PLAN, copy]);
    await act(async () => { render(null, host); });
    await act(async () => { render(<App />, host); });
    await tick();
    const read = async () => {
      const ta = editor(), at = ta.value.indexOf("Ship the rail fix");
      expect(at).toBeGreaterThan(0);
      ta.setSelectionRange(at, at);
      const { block } = await call<At>("ink.at", { caret: true });
      if (!block) throw new Error("No paragraph at the caret.");
      return block.id;
    };
    const open = async (title: string) => {
      const row = [...host.querySelectorAll<HTMLButtonElement>("button.item")].find(b => b.querySelector(".title")?.textContent === title);
      if (!row) throw new Error(`No note row for ${title}.`);
      await act(async () => { row.click(); });
      await tick();
    };
    const pick = (id: string) => call<Answer>("ink.pick", { id, select: false });
    const first = await read();
    expect(await pick(first)).toEqual({ ok: true, text: "Ship the rail fix." });

    await open("Copy");
    expect(editor().value).toBe(copy.text);
    const previous = await pick(first);
    expect(await pick(await read())).toEqual({ ok: true, text: "Ship the rail fix." });
    expect(previous).toMatchObject({ ok: false });

    await open("Plan");
    expect(editor().value).toBe(PLAN.text);
    expect(await pick(first)).toMatchObject({ ok: false });
    expect(await pick(await read())).toEqual({ ok: true, text: "Ship the rail fix." });
    expect(apiMocks.update).not.toHaveBeenCalled();
  });

  it("cuts a block through the same path as typing, and puts it back exactly", async () => {
    const { block } = await call<At>("ink.at", { x: 10, y: 45 });
    if (!block) throw new Error("no block");
    const cut = await call<Answer>("ink.cut", { id: block.id });
    expect(cut).toMatchObject({ ok: true, token: expect.any(String) });
    expect(editor().value).toBe("Plan\n\nShip the rail fix.\n\nFerry fares: 14 and 17");
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    await tick();
    expect(apiMocks.update).toHaveBeenCalledWith("n_1", expect.objectContaining({ text: "Plan\n\nShip the rail fix.\n\nFerry fares: 14 and 17" }), expect.anything(), expect.any(Number));
    expect(await call<Answer>("ink.uncut", { token: cut.token })).toEqual({ ok: true });
    expect(editor().value).toBe(PLAN.text);
    expect(await call<Answer>("ink.uncut", { token: cut.token })).toEqual({ ok: false, reason: "Notes no longer has that cut to put back." });
  });

  it("leaves a block that changed since it was read alone", async () => {
    const { block } = await call<At>("ink.at", { x: 10, y: 45 });
    if (!block) throw new Error("no block");
    const ta = editor();
    await act(async () => { ta.value = PLAN.text.replace("Dusk", "Dawn"); ta.dispatchEvent(new Event("input", { bubbles: true })); });
    await tick();
    expect(await call<Answer>("ink.cut", { id: block.id })).toEqual({ ok: false, reason: "That part of the note changed or is gone, so Notes left it alone." });
    expect(await call<Answer>("ink.pick", { id: block.id })).toMatchObject({ ok: false });
  });
});

describe("Notes follows a paragraph for an arrow's cable", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    apiMocks.list.mockResolvedValue([PLAN]);
    view.params = { noteId: "n_1" };
    await act(async () => { render(<App />, host); });
    await tick();
    editor().getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300, x: 0, y: 0, toJSON() {} }) as DOMRect;
    inkGeometry.textBands = (_ta, blocks): Band[] => blocks.map((_, i) => ({ top: i * 20, bottom: i * 20 + 16 }));
  });
  afterEach(() => { inkGeometry.textBands = realBands; render(null, host); vi.useRealTimers(); });
  const type = async (next: string) => {
    const ta = editor();
    await act(async () => { ta.value = next; ta.dispatchEvent(new Event("input", { bubbles: true })); });
    await tick();
  };

  it("answers its text now and as it changes, reading only, until the paragraph is deleted", async () => {
    expect(handlers.has("ink.follow") && handlers.has("ink.follow.read")).toBe(true);
    const { block } = await call<At>("ink.at", { x: 10, y: 25 });
    if (!block) throw new Error("no block");
    const f = await call<Answer>("ink.follow", { id: block.id });
    expect(f).toMatchObject({ ok: true, token: expect.any(String), text: "Ship the rail fix." });
    expect(apiMocks.update).not.toHaveBeenCalled();
    // Two edits, each its own input: a line above it, then words inside it.
    await type(`New top line\n\n${PLAN.text}`);
    await type(`New top line\n\n${PLAN.text.replace("rail fix", "harbour rail fix")}`);
    expect(await call<Answer>("ink.follow.read", { token: f.token })).toEqual({ ok: true, text: "Ship the harbour rail fix." });
    await type(`New top line\n\n${PLAN.text.replace("Ship the rail fix.\n", "")}`);
    expect(await call<Answer & { gone?: boolean }>("ink.follow.read", { token: f.token })).toMatchObject({ ok: false, gone: true });
    expect(await call<Answer & { gone?: boolean }>("ink.follow.read", { token: "nope" })).toMatchObject({ ok: false, gone: true });
  });
});

describe("the preview marks each block with its first line", () => {
  it("so a stroke over the preview finds the same block as over the text", async () => {
    const { Markdown } = await import("../src/markdown");
    const { blockAtPoint } = await import("../src/inkView");
    const box = document.createElement("div");
    document.body.append(box);
    const text = "# Head\n\npara one\npara two\n- item\n\n```\ncode\n```\n> quote\n---";
    render(<Markdown text={text} />, box);
    const lines = [...box.querySelectorAll<HTMLElement>("[data-block-line]")].map((el) => [el.tagName.toLowerCase(), el.dataset.blockLine]);
    expect(lines).toEqual([["h1", "0"], ["p", "2"], ["li", "4"], ["pre", "6"], ["blockquote", "9"], ["p", "9"], ["hr", "10"]]);
    // The point lands on the paragraph's element: the block found is the whole paragraph.
    const p = box.querySelector("p") as HTMLElement;
    box.getBoundingClientRect = () => ({ left: 0, top: 0, right: 300, bottom: 300, width: 300, height: 300, x: 0, y: 0, toJSON() {} }) as DOMRect;
    const was = document.elementFromPoint;
    document.elementFromPoint = () => p;
    try { expect(blockAtPoint(text, null, box, 20, 20)?.text).toBe("para one\npara two"); }
    finally { document.elementFromPoint = was; render(null, box); box.remove(); }
  });
});
