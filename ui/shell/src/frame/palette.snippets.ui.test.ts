// @vitest-environment happy-dom
// Flow SRC-11, snippets, emoji and symbols (command.html#flow=SRC-11): a snippet's {name} blanks are asked for in a small
// form in place of the list, {date}/{time}/{clipboard} fill from the device, and the result (or a symbol) goes in at the
// cursor of the field the person was typing in, else onto the clipboard, with a toast that says which.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, paletteOpen, toasts } from "../state/store";
import { clipboardHistory } from "../state/desktopBridge";
import { SYMBOLS } from "./palette/content";
import { markReady, registerFrame } from "./bridge";
import { Palette } from "./Palette";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), invoke: async () => ({ status: "ok", invocation: "i", output: {} }), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

const SNIPS = "mini.palette.snippets.v1";
let root: HTMLElement;
let writeText: ReturnType<typeof vi.fn>;
const flush = async (ms = 0) => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'));
const options = () => [...root.querySelectorAll<HTMLElement>('[role="option"]')];
const option = (text: string) => options().find((o) => o.textContent?.includes(text));
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const lastToast = () => toasts.value.at(-1)?.text;
async function type(el: HTMLInputElement, text: string) {
  el.value = text;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
}
const scope = (label: string) => act(() => must(button(label)).click());

/** Open the palette the way ⌘K would: whatever has focus now is where the person was typing. */
async function open() {
  paletteOpen.value = true;
  act(() => render(h(Palette, {}), root));
  await flush();
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  writeText = vi.fn(async () => {});
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText, readText: vi.fn(async () => "never read") } });
  apps.value = [];
  toasts.value = [];
  clipboardHistory.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); paletteOpen.value = false;
  document.body.replaceChildren();
  localStorage.removeItem(SNIPS); clipboardHistory.value = [];
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("symbols", () => {
  it("lists a few hundred in the Emoji scope, found by name, alias, group or code point", async () => {
    await open();
    await scope("Emoji");
    expect(options().length).toBe(SYMBOLS.length);
    // Each family has its own heading, so the tab is not one long list under "Views".
    expect([...root.querySelectorAll(".pal-sec")].map((s) => s.textContent)).toEqual([...new Set(SYMBOLS.map((s) => s.group))]);
    await type(field(), "lambda");
    expect(option("λGreek small lambda")).toBeDefined();
    await type(field(), "U+20B9");
    expect(options()[0].textContent).toContain("₹Indian rupee sign");
    expect(options()[0].textContent).toContain("Currency");
  });

  it("shows only a few strong matches in the All scope", async () => {
    await open();
    await type(field(), "arrow");
    const symbolRows = options().filter((o) => o.querySelector(".tl .b")?.textContent === "Arrows");
    expect(symbolRows.length).toBeGreaterThan(0);
    expect(symbolRows.length).toBeLessThanOrEqual(5);
  });

  it("goes in at the cursor of the field the person was typing in, and says so", async () => {
    const ta = document.createElement("textarea");
    document.body.append(ta);
    ta.value = "Shipped it ";
    ta.focus();
    ta.setSelectionRange(11, 11);
    await open();
    expect(document.activeElement).toBe(field());
    await type(field(), ":ship");
    act(() => must(option("🚢Ship")).click());
    await flush();
    expect(ta.value).toBe("Shipped it 🚢");
    expect(writeText).not.toHaveBeenCalled();
    expect(lastToast()).toBe("Inserted 🚢 at the cursor.");
    expect(paletteOpen.value).toBe(false);
  });

  it("is copied when nothing was being typed in, as before, and the toast says copied", async () => {
    await open();
    await type(field(), ":smile");
    act(() => must(option("😄Smile")).click());
    await flush();
    expect(writeText).toHaveBeenCalledWith("😄");
    expect(lastToast()).toBe("Copied 😄");
  });

  it("is copied, never typed, into a password field that had focus", async () => {
    const pw = document.createElement("input");
    pw.type = "password";
    document.body.append(pw);
    pw.focus();
    await open();
    await type(field(), "->");
    act(() => must(option("→Right arrow")).click());
    await flush();
    expect(pw.value).toBe("");
    expect(writeText).toHaveBeenCalledWith("→");
  });
});

describe("in an app's pane", () => {
  type Posted = { type: string; name?: string; id?: string; args?: { text?: string }; task?: unknown; actor?: unknown };
  /** Pane p1's frame, focused as if the person was typing in it; its app answers `text.insert` with `inserted`. */
  function pane(inserted: boolean) {
    const win = { postMessage: vi.fn() } as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
    win.postMessage.mockImplementation((m: Posted) => {
      if (m.type !== "command") return;
      queueMicrotask(() => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "commandResult", re: m.id, output: { inserted } }, source: win as unknown as MessageEventSource, origin: "null" })));
    });
    const r = registerFrame({ itemId: "p1", appId: "dev.mini.notes", win, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
    markReady(r.ctx);
    const frame = document.createElement("iframe");
    frame.dataset.item = "p1";
    frame.tabIndex = 0;
    document.body.append(frame);
    frame.focus();
    return { sent: () => win.postMessage.mock.calls.map(([m]) => m as Posted).filter((m) => m.type === "command"), unregister: r.unregister };
  }

  it("asks the pane's app to put it at its caret, as the person's own pick (no task, no actor)", async () => {
    const p = pane(true);
    await open();
    await type(field(), "rupee");
    act(() => must(option("₹Indian rupee sign")).click());
    await flush();
    expect(p.sent()).toEqual([expect.objectContaining({ type: "command", name: "text.insert", args: { text: "₹" } })]);
    expect(p.sent()[0].task).toBeUndefined();
    expect(p.sent()[0].actor).toBeUndefined();
    expect(writeText).not.toHaveBeenCalled();
    expect(lastToast()).toBe("Inserted ₹ at the cursor.");
    p.unregister();
  });

  it("copies when no field there took it, and says copied", async () => {
    const p = pane(false);
    await open();
    await type(field(), "rupee");
    act(() => must(option("₹Indian rupee sign")).click());
    await flush();
    expect(p.sent()).toHaveLength(1);
    expect(writeText).toHaveBeenCalledWith("₹");
    expect(lastToast()).toBe("Copied ₹");
    p.unregister();
  });
});

describe("snippets with blanks", () => {
  const save = (text: string, title = "Meeting follow-up") => localStorage.setItem(SNIPS, JSON.stringify([{ id: "s1", title, text }]));

  it("asks for the blanks in a small form, previews the text, then inserts it at the cursor", async () => {
    save("Hi {name}, thanks for today. Follow-ups by {due}.");
    const notes = document.createElement("textarea");
    document.body.append(notes);
    notes.focus();
    await open();
    await type(field(), "follow");
    act(() => must(option("Meeting follow-up")).click());
    await flush();
    const form = must(root.querySelector<HTMLFormElement>('form[aria-label="Fill in Meeting follow-up"]'));
    expect(form).not.toBeNull();
    expect(root.querySelector('[role="listbox"]')).toBeNull(); // in place of the list
    const name = must(root.querySelector<HTMLInputElement>('input[aria-label="name"]'));
    expect(document.activeElement).toBe(name);
    await type(name, "Marco");
    await type(must(root.querySelector<HTMLInputElement>('input[aria-label="due"]')), "Thu 4 Dec");
    expect(root.querySelector(".pal-fill-text")?.textContent).toBe("Hi Marco, thanks for today. Follow-ups by Thu 4 Dec.");
    expect(button("Insert")).toBeDefined();
    act(() => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await flush();
    expect(notes.value).toBe("Hi Marco, thanks for today. Follow-ups by Thu 4 Dec.");
    expect(writeText).not.toHaveBeenCalled();
    expect(lastToast()).toBe("Inserted “Meeting follow-up” at the cursor.");
  });

  it("copies the filled text when nothing was being typed in, and fills {date} from the device", async () => {
    save("{name} on {date}", "Signed");
    await open();
    await scope("Snippets");
    act(() => must(option("Signed")).click());
    await flush();
    expect(button("Copy")).toBeDefined();
    await type(must(root.querySelector<HTMLInputElement>('input[aria-label="name"]')), "Ada");
    act(() => must(button("Copy")).click());
    await flush();
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toBe(`Ada on ${new Date().toLocaleDateString()}`);
    expect(lastToast()).toBe("Copied “Signed”.");
  });

  it("goes back to the list on Escape or Back, using nothing", async () => {
    save("Hi {name}");
    await open();
    await scope("Snippets");
    act(() => must(option("Meeting follow-up")).click());
    await flush();
    expect(root.querySelector("form.pal-fill")).not.toBeNull();
    act(() => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await flush();
    expect(root.querySelector("form.pal-fill")).toBeNull();
    expect(root.querySelector('[role="listbox"]')).not.toBeNull();
    expect(paletteOpen.value).toBe(true);
    act(() => must(option("Meeting follow-up")).click());
    await flush();
    act(() => must(button("Back")).click());
    await flush();
    expect(root.querySelector("form.pal-fill")).toBeNull();
    expect(writeText).not.toHaveBeenCalled();
  });

  it("fills {clipboard} from the history Mini holds, or asks for it when the history is empty", async () => {
    save("Re: {clipboard}", "Reply");
    await open();
    await scope("Snippets");
    act(() => must(option("Reply")).click());
    await flush();
    const clip = must(root.querySelector<HTMLInputElement>('input[aria-label="Clipboard"]'));
    expect(clip).not.toBeNull();
    await type(clip, "typed by hand");
    act(() => { must(root.querySelector<HTMLFormElement>("form.pal-fill")).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await flush();
    expect(writeText).toHaveBeenLastCalledWith("Re: typed by hand");

    clipboardHistory.value = [{ id: "c1", text: "the brief", copiedAt: 2, preview: "the brief", byteLen: 9 }];
    act(() => render(null, root)); // the palette closed; ⌘K opens a fresh one
    await open();
    await scope("Snippets");
    act(() => must(option("Reply")).click());
    await flush();
    expect(root.querySelector("form.pal-fill")).toBeNull(); // nothing to ask
    expect(writeText).toHaveBeenLastCalledWith("Re: the brief");
    expect((navigator.clipboard.readText as ReturnType<typeof vi.fn>)).not.toHaveBeenCalled();
  });

  it("uses a snippet with only device placeholders at once, inserting it where the person was typing", async () => {
    const input = document.createElement("input");
    document.body.append(input);
    input.value = "Due ";
    input.focus();
    input.setSelectionRange(4, 4);
    await open();
    await scope("Snippets");
    act(() => must(option("Today's date")).click());
    await flush();
    expect(input.value).toBe(`Due ${new Date().toLocaleDateString()}`);
    expect(lastToast()).toBe("Inserted “Today's date” at the cursor.");
  });

  it("one of the person's own snippets can be deleted, with Undo; Mini's three stay", async () => {
    localStorage.setItem(SNIPS, JSON.stringify([{ id: "a", title: "Sign-off", text: "Best, Ana" }]));
    await open();
    await scope("Snippets");
    expect(button("Delete snippet")).toBeUndefined(); // the selected row is Mini's own
    await act(async () => { must(option("Sign-off")).dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
    act(() => must(button("Delete snippet")).click());
    expect(option("Sign-off")).toBeUndefined();
    expect(JSON.parse(localStorage.getItem(SNIPS) ?? "null")).toEqual([]);
    act(() => must(toasts.value.at(-1)).onAction?.());
    await flush();
    expect(option("Sign-off")).toBeDefined();
  });

  it("saving or deleting one keeps what another window saved since this one was opened", async () => {
    const note = (id: string) => ({ id, title: `Snippet ${id}`, text: id }), kept = () => (JSON.parse(localStorage.getItem(SNIPS) ?? "[]") as { title: string }[]).map((s) => s.title);
    localStorage.setItem(SNIPS, JSON.stringify([note("a")]));
    await open();
    await scope("Snippets");
    localStorage.setItem(SNIPS, JSON.stringify([note("a"), note("b")])); // the other window
    act(() => must(button("New snippet")).click());
    await type(must(root.querySelector<HTMLInputElement>('[aria-label="Snippet name"]')), "Snippet c");
    const text = must(root.querySelector<HTMLTextAreaElement>('[aria-label="Snippet text"]'));
    text.value = "c"; await act(async () => { text.dispatchEvent(new Event("input", { bubbles: true })); });
    act(() => must(button("Save snippet")).click());
    expect(kept()).toEqual(["Snippet a", "Snippet b", "Snippet c"]);
    localStorage.setItem(SNIPS, JSON.stringify([note("a"), note("b"), note("d")]));
    await act(async () => { must(option("Snippet a")).dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
    act(() => must(button("Delete snippet")).click());
    expect(kept()).toEqual(["Snippet b", "Snippet d"]);
  });

  it("the new-snippet form starts in its name, and Save waits for both parts", async () => {
    await open();
    await scope("Snippets");
    act(() => must(button("New snippet")).click());
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Snippet name");
    expect(must(button("Save snippet")).disabled).toBe(true);
    act(() => must(button("Cancel")).click());
    expect(button("New snippet")).toBeDefined();
  });
});
