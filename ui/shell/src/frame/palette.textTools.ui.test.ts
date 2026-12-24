// @vitest-environment happy-dom
// The launcher's text tools as a person uses them: typed by name, on the words after it, the selected text or the last copy; the
// result beside the list before Return; Return puts it in place or copies it and says which; a password is named nowhere.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, paletteOpen, toasts } from "../state/store";
import { applyClipboardKeep, clipboardHistory, paletteSession, receiveClipboardHistory } from "../state/desktopBridge";
import { labBar } from "../state/labs";
import { lassoSelection } from "../state/lasso";
import { markReady, registerFrame } from "./bridge";
import { Palette } from "./Palette";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), invoke: async () => ({ status: "ok", invocation: "i", output: {} }), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

let root: HTMLElement;
let writeText: ReturnType<typeof vi.fn>;
const flush = async (ms = 0) => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'));
const options = () => [...root.querySelectorAll<HTMLElement>('[role="option"]')];
const option = (text: string) => options().find((o) => o.textContent?.includes(text));
const tools = () => [...root.querySelectorAll<HTMLElement>('[data-group="text:tools"] [role="option"] .a')].map((x) => x.textContent);
const out = () => root.querySelector('[data-testid="pal-text-out"]')?.textContent;
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const lastToast = () => toasts.value.at(-1)?.text;
const said = () => [...document.querySelectorAll('[role="status"]')].map((x) => x.textContent).join(" ");
const key = (k: string, more: KeyboardEventInit = {}) => act(() => { field().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); });
async function type(text: string) {
  const el = field();
  el.value = text;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
}
async function open(props: { standalone?: boolean } = {}) {
  paletteOpen.value = true;
  act(() => render(h(Palette, props), root));
  await flush();
}
const copied = (text: string) => { applyClipboardKeep({ keep: true, from: 0 }); receiveClipboardHistory([{ id: "c1", text, copiedAt: Date.now() }]); };
function writing(value: string, from: number, to: number): HTMLTextAreaElement {
  const ta = document.createElement("textarea");
  document.body.append(ta);
  ta.value = value; ta.focus(); ta.setSelectionRange(from, to);
  return ta;
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  writeText = vi.fn(async () => {});
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  apps.value = []; toasts.value = []; clipboardHistory.value = []; labBar.value = true; lassoSelection.value = null;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); paletteOpen.value = false;
  document.body.replaceChildren();
  clipboardHistory.value = []; labBar.value = false; lassoSelection.value = null; layout.value = { mode: 1, items: [] }; focusedId.value = null;
  paletteSession.value = { ...paletteSession.value, locked: false };
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("on the words typed after the name", () => {
  it("shows the result before Return, then copies it and says so", async () => {
    await open();
    await type("uppercase hello world");
    expect(tools()).toEqual(["Uppercase"]);
    expect(options()[0]?.textContent).toContain("HELLO WORLD");
    expect(out()).toBe("HELLO WORLD");
    expect(writeText).not.toHaveBeenCalled();
    key("Enter");
    await flush();
    expect(writeText).toHaveBeenCalledWith("HELLO WORLD");
    expect(lastToast()).toBe("Copied the result.");
    expect(paletteOpen.value).toBe(false);
  });
  it("goes in where the person was typing", async () => {
    const ta = writing("Say: ", 5, 5);
    await open();
    await type("uppercase hi");
    expect(root.textContent).toContain("Goes in where you were typing.");
    key("Enter");
    await flush();
    expect(ta.value).toBe("Say: HI");
    expect(writeText).not.toHaveBeenCalled();
  });
  it("says where JSON is broken and does nothing on Return", async () => {
    await open();
    await type('format json {"a": 1,}');
    expect(root.querySelector(".pal-tt-why")?.textContent).toBe("This JSON is broken. Character 8: there is a comma here with nothing after it.");
    key("Enter");
    await flush();
    expect(paletteOpen.value).toBe(true);
    expect(writeText).not.toHaveBeenCalled();
    expect(said()).toContain("This JSON is broken.");
  });
  it("leaves the field ready for the words when there are none", async () => {
    await open();
    await type("slugify");
    key("Enter");
    await flush();
    expect(field().value).toBe("slug ");
    expect(paletteOpen.value).toBe(true);
  });
  it("shows nothing for ordinary words", async () => {
    await open();
    await type("budget for the launch");
    expect(tools()).toEqual([]);
  });
});

describe("on the selected text", () => {
  const JSONISH = '{"b": 1}';
  it("offers what fits with nothing typed, and puts the result in its place with the line breaks around it", async () => {
    const ta = writing(`before\n${JSONISH}\nafter`, 7, 8 + JSONISH.length);
    await open();
    expect(option("Format JSON")).toBeDefined();
    expect(root.querySelectorAll('[id^="pal-text:"]').length).toBeLessThanOrEqual(3);
    await type("shrink json");
    expect(root.textContent).toContain("Takes the place of the selected text.");
    key("Enter");
    await flush();
    expect(ta.value).toBe('before\n{"b":1}\nafter');
    expect(lastToast()).toBe("Replaced the selected text.");
  });
  it("copies a count and leaves the text as it is", async () => {
    const ta = writing("one two three", 0, 13);
    await open();
    await type("word count");
    expect(tools()).toEqual(["Word count: 3 words, 13 characters, less than a minute to read"]);
    key("Enter");
    await flush();
    expect(ta.value).toBe("one two three");
    expect(writeText).toHaveBeenCalledWith("3 words, 13 characters, less than a minute to read");
  });
  it("asks an app's pane to put it in place, and to keep the ends its report left out", async () => {
    const win = { postMessage: vi.fn() } as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
    const pane = registerFrame({ itemId: "p1", appId: "dev.mini.notes", win, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
    markReady(pane.ctx);
    const f = document.createElement("iframe");
    f.dataset.item = "p1"; f.tabIndex = 0;
    document.body.append(f);
    f.focus();
    layout.value = { mode: 1, items: [{ id: "p1", appId: "dev.mini.notes", viewId: "main", col: 0 }] } as never;
    focusedId.value = "p1";
    lassoSelection.value = { app: "dev.mini.notes", appName: "Notes", kind: "text", text: "hello", rect: { x: 0, y: 0, w: 1, h: 1 }, item: "p1", editable: true };
    await open();
    await type("uppercase");
    expect(out()).toBe("HELLO");
    key("Enter");
    await flush();
    const sent = win.postMessage.mock.calls.map((c) => c[0] as { name?: string; args?: unknown }).find((m) => m.name === "text.insert");
    expect(sent?.args).toEqual({ text: "HELLO", keep: "ends", was: "hello" });
    pane.unregister();
  });
  it("copies when the text changed under the open launcher, and leaves what is there now", async () => {
    const ta = writing("say hello now", 4, 9);
    await open();
    await type("uppercase");
    ta.value = "do not say it";
    key("Enter");
    await flush();
    expect(ta.value).toBe("do not say it");
    expect(writeText).toHaveBeenCalledWith("HELLO");
    expect(lastToast()).toBe("Copied the result, because the selected text could not be replaced.");
  });
  it("leaves a selection alone that the person took off", async () => {
    copied("from the clipboard");
    const ta = writing("selected", 0, 8);
    const s = vi.spyOn(window, "getSelection").mockReturnValue({ isCollapsed: false, anchorNode: ta, toString: () => "selected" } as never);
    await open();
    expect(root.querySelector(".pal-seed")).not.toBeNull();
    act(() => must(root.querySelector<HTMLButtonElement>(".pal-seed-x")).click());
    await type("uppercase");
    expect(out()).toBe("FROM THE CLIPBOARD");
    key("Enter");
    await flush();
    expect(ta.value).toBe("selected");
    expect(writeText).toHaveBeenCalledWith("FROM THE CLIPBOARD");
    s.mockRestore();
  });
});

describe("a password", () => {
  it("is shown beside the list, copied, and named nowhere else", async () => {
    await open();
    await type("random password");
    const first = must(out());
    expect(options().map((o) => o.textContent).join(" ")).not.toContain(first);
    act(() => must(button("Make another")).click());
    const made = must(out());
    expect(made).not.toBe(first);
    key("Enter");
    await flush();
    expect(writeText).toHaveBeenCalledWith(made);
    expect(lastToast()).toBe("Copied a new password. Mini did not keep it.");
    expect(JSON.stringify(toasts.value)).not.toContain(made);
    expect(JSON.stringify({ ...localStorage })).not.toContain(made);
    // The desktop hands the copy back as it does every copy: the history leaves it out.
    copied(made);
    expect(clipboardHistory.value).toEqual([]);
  });
});

describe("the row's actions", () => {
  it("offers Copy beside putting it in, and another one for what can be made again", async () => {
    writing("", 0, 0);
    await open();
    await type("uuid");
    key("k", { ctrlKey: true, metaKey: false });
    await flush();
    const menu = root.textContent ?? "";
    for (const t of ["Put it in", "Copy", "Make another", "Send the result to…"]) expect(menu).toContain(t);
  });
});

describe("a QR code", () => {
  it("is drawn beside the list once its code has loaded", async () => {
    await open();
    await type("qr https://mini.dev");
    await vi.waitFor(async () => { await flush(10); expect(root.querySelector(".pal-tt-qr path")).not.toBeNull(); });
    expect(root.querySelector(".pal-foot-word")?.textContent).toBe("Copy the picture");
    act(() => must(button("Copy the text")).click());
    await flush();
    expect(writeText).toHaveBeenCalledWith("https://mini.dev");
  });
});

describe("the floating launcher", () => {
  it("works on typed words and the last copy, and copies", async () => {
    copied("loud");
    await open({ standalone: true });
    await type("uppercase");
    expect(out()).toBe("LOUD");
    key("Enter");
    await flush();
    expect(writeText).toHaveBeenCalledWith("LOUD");
  });
  it("shows none while Mini is locked", async () => {
    paletteSession.value = { ...paletteSession.value, locked: true };
    await open({ standalone: true });
    await type("random password");
    expect(tools()).toEqual([]);
  });
});
