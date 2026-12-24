// @vitest-environment happy-dom
// "Send to…" on the open note: exactly what is handed over, that only the selection goes when there is one, that a long note is
// cut and says so, and that the way back opens the same note.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const TEXT = "# Launch plan\n\nBook the room\n- [ ] Call Ana #work";
const apiMocks = vi.hoisted(() => ({ list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn() }));
const sdk = vi.hoisted(() => ({
  send: vi.fn(async (_req: { intent: string; data: Record<string, unknown>; choose?: boolean }): Promise<{ ok: boolean; status: string }> => ({ ok: true, status: "opened" })), toast: vi.fn(async (_words: string) => {}), toastError: vi.fn(async (_words: string) => {}),
  handled: new Map<string, () => unknown>(),
  view: { params: { noteId: "n_1" } as Record<string, unknown>, slot: "pane" }, context: { workspace: "local:ws_1" },
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({ mini: {
  get context() { return sdk.context; }, settings: {}, get view() { return sdk.view; }, on: () => () => {}, handle: (name: string, fn: () => unknown) => { sdk.handled.set(name, fn); return () => {}; }, sidebar: { on: () => () => {} },
  intents: { send: sdk.send }, ui: { setTitle: vi.fn(), toast: sdk.toast, toastError: sdk.toastError, openView: vi.fn() },
} }));
import { App } from "../src/App";
import { SEND_MAX, noteShare } from "../src/sendTo";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const must = <T,>(x: T | null | undefined, what = "value"): T => { if (x == null) throw new Error(`missing ${what}`); return x; };
const note = (text = TEXT) => ({ id: "n_1", text, title: "Launch plan", pinned: true, createdAt: 1, updatedAt: 3, kind: "clip", source: { url: "https://secret.example/token", app: "Browser" }, kin: [{ appId: "dev.mini.browser", id: "tab_9" }] });

describe("noteShare", () => {
  it("sends the title, the text as it is written and the note's id, and nothing else the note keeps", () => {
    const whole = noteShare({ ...note(), title: "Launch plan" });
    expect(whole).toEqual({ cut: false, data: { title: "Launch plan", text: TEXT, back: { view: "main", params: { noteId: "n_1" } } } });
    expect(JSON.stringify(whole)).not.toMatch(/secret|tab_9|pinned|clip|updatedAt/);
  });
  it("sends only the selection when it holds words, and nothing at all from an empty note", () => {
    expect(noteShare(note(), "Book the room")?.data.text).toBe("Book the room");
    expect(noteShare(note(), " \n ")?.data.text).toBe(TEXT);
    expect(noteShare({ id: "n_1", title: "Untitled", text: " \n" })).toBeNull();
  });
  it("cuts a long note at the end of a line, and leaves out the way back until the note is saved", () => {
    const long = Array.from({ length: 20_000 }, (_, i) => `Line ${i}`).join("\n");
    const r = must(noteShare({ id: undefined, title: "x".repeat(400), text: long }));
    expect(r.cut).toBe(true);
    expect(r.data.text.length).toBeLessThanOrEqual(SEND_MAX);
    expect(long.startsWith(`${r.data.text}\n`)).toBe(true);
    expect(Object.keys(r.data)).toEqual(["title", "text"]);
    expect(new TextEncoder().encode(noteShare({ id: "n", title: "\u4f1a".repeat(400), text: "a" })?.data.title).length).toBeLessThanOrEqual(500); // the host's limit, in bytes
  });
});

const host = document.createElement("div");
document.body.append(host);
beforeEach(() => { sdk.context = { workspace: "local:ws_1" }; sdk.view = { params: { noteId: "n_1" }, slot: "pane" }; });
afterEach(async () => { await act(async () => { render(null, host); }); vi.clearAllMocks(); });
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const mount = async (text?: string) => { apiMocks.list.mockResolvedValue([note(text)]); await act(async () => { render(<App />, host); }); await tick(); };
const row = async () => {
  await act(async () => { must(host.querySelector<HTMLButtonElement>('.editor .bar [aria-label="More"]'), "More").click(); });
  return must([...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="More"] [role="menuitem"]')].find((b) => b.textContent?.startsWith("Send to…")), "Send to…");
};
const press = async (b: HTMLElement) => { await act(async () => { b.click(); }); await tick(); };

describe("Send to… in the note's More menu", () => {
  it("asks for an app, with the note and the way back to it", async () => {
    await mount();
    const send = await row();
    expect(send.textContent).toBe("Send to…");
    await press(send);
    expect(sdk.send).toHaveBeenCalledExactlyOnceWith({ intent: "share.text", choose: true, data: { title: "Launch plan", text: TEXT, back: { view: "main", params: { noteId: "n_1" } } } });
    expect(sdk.toast).not.toHaveBeenCalled();
  });
  it("sends what is selected in the text, and says so on the row", async () => {
    await mount();
    const ta = must(host.querySelector("textarea"));
    ta.setSelectionRange(TEXT.indexOf("Book"), TEXT.indexOf("Book") + 13);
    const send = await row();
    expect(send.textContent).toBe("Send to…, The selected text");
    await press(send);
    expect(sdk.send.mock.calls[0]?.[0].data).toEqual({ title: "Launch plan", text: "Book the room", back: { view: "main", params: { noteId: "n_1" } } });
  });
  it("saves a new note first, so it can be opened again from where it was sent", async () => {
    sdk.view = { params: { fresh: true }, slot: "pane" };
    apiMocks.create.mockResolvedValue({ id: "n_new", note: { id: "n_new", text: "Idea", title: "Idea", pinned: false, createdAt: 1, updatedAt: 1 } });
    await mount();
    const ta = must(host.querySelector("textarea"));
    await act(async () => { ta.value = "Idea"; ta.dispatchEvent(new Event("input", { bubbles: true })); });
    await press(await row());
    expect(apiMocks.create).toHaveBeenCalledOnce();
    expect(sdk.send.mock.calls[0]?.[0].data).toEqual({ title: "Idea", text: "Idea", back: { view: "main", params: { noteId: "n_new" } } });
  });
  it("says when a long note was cut, and only once it was sent", async () => {
    await mount("word ".repeat(30_000));
    sdk.send.mockResolvedValueOnce({ ok: false, status: "cancelled" });
    await press(await row());
    expect(sdk.toast).not.toHaveBeenCalled();
    await press(await row());
    expect(sdk.toast).toHaveBeenCalledExactlyOnceWith("This note is long, so only its first 100,000 characters were sent.");
  });
  it("is not offered for an empty note, and refuses in words when the workspace changed under it", async () => {
    await mount(" ");
    expect((await row()).disabled).toBe(true);
    await act(async () => { render(null, host); });
    await mount();
    sdk.context = { workspace: "local:ws_2" };
    await press(await row());
    expect(sdk.send).not.toHaveBeenCalled();
    expect(sdk.toastError).toHaveBeenCalledWith("This note belongs to another workspace, so it was not sent.");
  });
});

describe("Send to… on the shell's card beside a selection", () => {
  it("gets the words as the note has them, with the way back, and nothing when none are selected", async () => {
    const words = async () => sdk.handled.get("selection.words")?.();
    await mount();
    expect(await words()).toBeNull();
    const ta = must(host.querySelector("textarea"));
    ta.setSelectionRange(TEXT.indexOf("- ["), TEXT.length);
    expect(await words()).toEqual({ title: "Launch plan", text: "- [ ] Call Ana #work", back: { view: "main", params: { noteId: "n_1" } } });
  });
});
