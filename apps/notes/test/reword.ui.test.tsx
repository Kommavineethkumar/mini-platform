// @vitest-environment happy-dom
// "Reword what you choose" (labs) in the Notes view, over a stand-in model: off, on and flipped while open; what is sent and when;
// corrections one by one; taking, adding below, asking again and leaving; writing elsewhere meanwhile; Stop, refusals, view only.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>, cbs: new Set<(s: Record<string, unknown>) => void>(), toast: vi.fn(),
  prompts: [] as string[], signals: [] as (AbortSignal | undefined)[], answer: (_p: string): string | Error | Promise<string> => "",
  api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), create: vi.fn(), search: vi.fn(async () => []), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => []), revisions: vi.fn(async () => []), restoreRevision: vi.fn() },
}));
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, get settings() { return mocks.settings; }, view: { params: { noteId: "n_1" }, slot: "pane" },
    on: (name: string, cb: (s: Record<string, unknown>) => void) => { if (name !== "settings") return () => {}; mocks.cbs.add(cb); return () => mocks.cbs.delete(cb); },
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: mocks.toast, toastError: vi.fn(), openView: vi.fn() },
    model: {
      complete: async function* (req: { messages: { content: string }[] }, opts: { signal?: AbortSignal } = {}) {
        const p = req.messages[0]?.content ?? "";
        mocks.prompts.push(p); mocks.signals.push(opts.signal);
        const a = await mocks.answer(p);
        if (opts.signal?.aborted) throw new DOMException("aborted", "AbortError");
        if (a instanceof Error) throw a;
        yield { type: "text", text: a }; yield { type: "done", stopReason: "end_turn" };
      },
    },
  },
}));
import { App } from "../src/App";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const NOTE = "# Open studio\n\nWe recieve the keys on 3 May, and teh rent is $1,200.\n\n- [x] Call [Ana](https://a.example)\n\n`npm start`";
const tick = async (n = 12) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const wait = async (ms: number) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await tick(4); };
// The first reword press loads its own module. Wait for the actual UI result, not a fixed import budget.
const ready = async (assertion: () => void) => { await vi.waitFor(async () => { await act(async () => {}); assertion(); }, { timeout: 3_000, interval: 20 }); };
const start = async (settings: Record<string, unknown> = { labsReword: true }) => {
  mocks.settings = settings;
  mocks.api.list.mockResolvedValue([{ id: "n_1", text: NOTE, title: "Open studio", pinned: false, createdAt: 1, updatedAt: 5 }]);
  await act(async () => { render(<App />, host); }); await tick();
};
const flip = async (settings: Record<string, unknown>) => { mocks.settings = settings; await act(async () => { for (const cb of [...mocks.cbs]) cb(mocks.settings); }); await tick(); };
const box = (): HTMLTextAreaElement => { const ta = host.querySelector("textarea"); if (!ta) throw new Error("no note is open"); return ta; };
const drag = async (words: string) => {
  const ta = box(), i = ta.value.indexOf(words);
  await act(async () => { ta.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 })); ta.focus(); ta.setSelectionRange(i, i + words.length); document.dispatchEvent(new Event("selectionchange")); });
  await act(async () => { window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true })); });
  await wait(10);
};
const key = async (k: string, more: KeyboardEventInit = {}, at: Element = box()) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more }); await act(async () => { at.dispatchEvent(e); }); await tick(); return e.defaultPrevented; };
const write = async (text: string) => { await act(async () => { const ta = box(); ta.focus(); ta.value = text; ta.dispatchEvent(new InputEvent("input", { bubbles: true })); }); await tick(); };
const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s);
const named = (b: Element) => b.getAttribute("aria-label") ?? b.textContent ?? "";
const button = (name: string) => [...document.querySelectorAll<HTMLElement>(".format-bar button, .reword-beside button, .reword-card button")].find((b) => named(b) === name);
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`no ${name} in ${document.body.textContent}`); await act(async () => { b.click(); }); await wait(20); };
/** Choose `words` and pick a way. */
const reword = async (words: string, way: string) => { await drag(words); await press("Reword"); for (let i = 0; i < 40 && !$(".reword-pick"); i++) await wait(50); await press(way); };
const wish = async (words: string) => { await act(async () => { const f = $<HTMLInputElement>("#reword-wish"); if (!f) throw new Error("no field"); f.value = words; f.dispatchEvent(new InputEvent("input", { bubbles: true })); }); await act(async () => { $<HTMLFormElement>(".reword-own")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await wait(20); };
const say = (...lines: string[]) => `<new>\n${lines.map((l, i) => `${i + 1}| ${l}`).join("\n")}\n</new>`;
const LINE = "We recieve the keys on 3 May, and teh rent is $1,200.";

// Fetch the code before measuring the interaction, as the table card fixture does. A failed import fails here explicitly.
beforeAll(async () => { await import("../src/reword/Reworder"); }, 60_000);
beforeEach(() => {
  vi.clearAllMocks(); mocks.prompts = []; mocks.signals = []; mocks.answer = () => say("We get the keys on 3 May, and the rent is high.");
  mocks.api.update.mockImplementation(async (id: string, p: object) => ({ id, text: NOTE, title: "Open studio", pinned: false, createdAt: 1, updatedAt: 9, ...p }));
});
afterEach(() => { render(null, host); });

describe("the way in", () => {
  it("off: no bar, no key, nothing sent; and flipped off midway it all goes", async () => {
    await start({}); await drag(LINE); await wait(250);
    expect($(".format-bar")).toBeNull();
    expect(await key("j", { ctrlKey: true })).toBe(false);
    await start({ labsFormat: true }); await flip({ labsFormat: true }); await drag(LINE);
    expect(button("Reword")).toBeUndefined();
    await flip({ labsReword: true }); await reword(LINE, "Shorter");
    expect($(".reword-card")).not.toBeNull();
    await flip({});
    expect($(".reword-card, .reword-beside, .format-bar")).toBeNull();
    expect(box().value).toBe(NOTE);
  });
  it("a bar of its own, or in the format bar with what is used least behind More: never two bars", async () => {
    await start(); await drag(LINE);
    expect([...document.querySelectorAll(".format-bar")].map((b) => b.textContent)).toEqual(["RewordFind support for this"]);
    await flip({ labsReword: true, labsFormat: true }); await drag("keys");
    expect(document.querySelectorAll(".format-bar")).toHaveLength(1);
    expect([...document.querySelectorAll(".format-bar button")].map(named)).toEqual(["Bold", "Italic", "Link", "Turn into", "Reword", "More"]);
    await press("Reword");
    expect($(".format-bar")).toBeNull();
    await ready(() => expect($(".reword-pick")).not.toBeNull());
    expect(mocks.prompts).toEqual([]);
  });
  it("opens with the key, sends nothing, and Escape gives the words back", async () => {
    await start(); await drag(LINE);
    expect(await key("j", { ctrlKey: true })).toBe(true); await wait(20);
    await ready(() => expect(document.activeElement?.textContent).toBe("Fix spelling and grammar"));
    expect($(".reword-sent")?.textContent).toContain("Nothing is sent until you pick");
    expect(mocks.prompts).toEqual([]);
    await key("Escape", {}, document.activeElement ?? box());
    expect($(".reword-beside")).toBeNull();
    expect(document.activeElement).toBe(box());
    expect(box().value.slice(box().selectionStart, box().selectionEnd)).toBe(LINE);
  });
  it("says so where nothing can change", async () => {
    await start(); await drag("`npm start`"); await key("j", { ctrlKey: true }); await wait(20);
    await ready(() => expect($(".reword-said")?.textContent).toContain("There are no words to change here"));
    expect(mocks.prompts).toEqual([]);
  });
  it("is not there where the text cannot change", async () => {
    await start(); box().readOnly = true; await drag(LINE);
    expect($(".format-bar")).toBeNull();
    await key("j", { ctrlKey: true }); await wait(20);
    expect($(".reword-beside")).toBeNull();
    expect(mocks.prompts).toEqual([]);
  });
});

describe("the new words", () => {
  it("shows before and after, what is gone, and changes the note only when taken", async () => {
    await start(); await reword(LINE, "Shorter");
    expect(mocks.prompts).toHaveLength(1);
    expect(mocks.prompts[0]).toContain(LINE);
    expect(mocks.prompts[0]).not.toMatch(/Open studio|npm start|Ana/);
    expect([...document.querySelectorAll(".reword-text del")].map((d) => d.textContent).join()).toContain("recieve");
    expect($(".reword-facts")?.textContent).toBe("The amount $1,200 is gone.");
    expect(box().value).toBe(NOTE);
    expect(document.activeElement?.textContent).toBe("Replace");
    await press("$1,200");
    expect($(".look")?.textContent).toContain("$1,200");
    await press("Replace");
    expect(box().value).toBe(NOTE.replace(LINE, "We get the keys on 3 May, and the rent is high."));
    expect(document.activeElement).toBe(box());
    expect($(".reword-card")).toBeNull();
  });
  it("adds below, asks again, and leaves", async () => {
    await start(); await reword(LINE, "Friendlier"); await press("Add below");
    expect(box().value).toBe(NOTE.replace(LINE, `${LINE}\n\nWe get the keys on 3 May, and the rent is high.`));
    await reword(LINE, "Clearer"); await press("Ask again");
    expect(mocks.prompts.at(-1)).toContain("clearly different");
    const was = box().value;
    await press("Leave as it was");
    expect(box().value).toBe(was);
  });
  it("while the new words are there no bar comes over them, whatever else is on; the format bar's keys go on", async () => {
    const all = { labsReword: true, labsFormat: true };
    await start(all); await reword(LINE, "Clearer"); expect($(".reword-card")).not.toBeNull();
    await drag("Call"); await wait(250); expect($(".format-bar")).toBeNull();
    await key("b", { ctrlKey: true }); expect(box().value).toContain("**Call**"); expect($(".reword-card")).not.toBeNull();
    await flip({ ...all, labsFormat: false }); await drag("Call"); await wait(250); expect($(".format-bar")).toBeNull();
    await press("Leave as it was"); await drag("Call"); await wait(250);
    expect([...document.querySelectorAll(".format-bar button")].map(named)).toEqual(["Reword", "Find support for this"]);
  });
  it("corrections: each kept or left out, with the arrows between them", async () => {
    mocks.answer = () => say("We receive the keys on 3 May, and the rent is $1,200.");
    await start(); await reword(LINE, "Fix spelling and grammar");
    expect(button("Make 2 corrections")).toBeTruthy();
    const first = button("recieve, corrected to receive");
    await act(async () => { first?.focus(); });
    await key("ArrowRight", {}, first);
    expect(named(document.activeElement as Element)).toBe("teh, corrected to the");
    await press("recieve, corrected to receive");
    expect(first?.getAttribute("aria-pressed")).toBe("false");
    await press("Make 1 correction");
    expect(box().value).toBe(NOTE.replace("teh", "the"));
  });
  it("a wish of one's own; the link and the tick stay as they were", async () => {
    mocks.answer = () => say("Ring ⟦1|Ana⟧ today");
    await start(); await drag("Call [Ana](https://a.example)"); await press("Reword"); await wish("more urgent");
    expect(mocks.prompts[0]).toContain('"more urgent"');
    expect(mocks.prompts[0]).not.toContain("a.example");
    await press("Replace");
    expect(box().value).toContain("- [x] Ring [Ana](https://a.example) today");
  });
  it("nothing to correct", async () => {
    mocks.answer = () => say(LINE);
    await start(); await reword(LINE, "Fix spelling and grammar");
    expect($(".reword-said")?.textContent).toContain("No mistakes were found.");
  });
});

describe("while it runs", () => {
  const slow = () => { let go: (s: string) => void = () => {}; mocks.answer = () => new Promise<string>((ok) => { go = ok; }); return (s: string) => go(s); };
  it("writing elsewhere goes on, keeps the keyboard, and the words are found again", async () => {
    const go = slow();
    await start(); await reword(LINE, "Shorter");
    expect($(".reword-wait")?.textContent).toContain("Making it shorter");
    await write(`${NOTE.replace("# Open studio", "# Open studio, spring")}\n\nMore`);
    go(say("Keys come on 3 May; rent is $1,200.")); await wait(30);
    expect(document.activeElement).toBe(box());
    await key("F10", { altKey: true });
    expect(document.activeElement?.textContent).toBe("Replace");
    await press("Replace");
    expect(box().value).toBe(`${NOTE.replace("# Open studio", "# Open studio, spring").replace(LINE, "Keys come on 3 May; rent is $1,200.")}\n\nMore`);
  });
  it("when the words themselves change, the answer is dropped and it says so", async () => {
    const go = slow();
    await start(); await reword(LINE, "Shorter");
    await write(NOTE.replace("keys", "papers"));
    expect(mocks.signals[0]?.aborted).toBe(true);
    expect(mocks.toast).toHaveBeenCalledWith("The words you chose have changed, so the new ones were dropped.");
    go(say("x")); await wait(20);
    expect($(".reword-card, .reword-beside")).toBeNull();
  });
  it("Stop works at once", async () => {
    const go = slow();
    await start(); await reword(LINE, "Shorter"); await press("Stop");
    expect(mocks.signals[0]?.aborted).toBe(true);
    go(say("x")); await wait(20);
    expect($(".reword-card, .reword-beside")).toBeNull();
    expect(box().value).toBe(NOTE);
  });
  it.each([
    [Object.assign(new Error("none"), { code: "not_found" }), "No model is set up yet"],
    [Object.assign(new Error("no"), { code: "capability_not_granted" }), "not allowed to use your model"],
    ["", "could not be read"],
  ])("a refusal is said in words (%#)", async (answer, words) => {
    mocks.answer = () => answer;
    await start(); await reword(LINE, "Shorter");
    expect($(".reword-said")?.textContent).toContain(words);
    mocks.answer = () => say("Short.");
    await press("Ask again");
    expect($(".reword-card")).not.toBeNull();
  });
});
