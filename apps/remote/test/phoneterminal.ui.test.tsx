/** @vitest-environment happy-dom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { PhoneTerminal, termOptions, termTheme, type TermLike } from "../src/ui/PhoneTerminal";
import { TERM_KEYS } from "../src/termkeys";
import { emptySnapshot } from "../src/model";
import { TerminalError, type TerminalLink } from "../src/terminalview";
import type { RemoteCtl } from "../src/ui/state";

const roots: HTMLElement[] = [];
afterEach(() => { for (const r of roots.splice(0)) { render(null, r); r.remove(); } });

const frame = (event: string, data: string) => `event: ${event}\ndata: ${data}\n\n`;
const wait = (ms = 15) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

function fakeTerm() {
  const writes: string[] = [];
  let data: ((d: string) => void) | null = null;
  const term: TermLike & { resets: number; disposed: boolean } = {
    cols: 80, rows: 24, resets: 0, disposed: false,
    // As xterm does: its field takes every key, Tab too.
    open: vi.fn((el: HTMLElement) => { const f = el.appendChild(document.createElement("textarea")); f.addEventListener("keydown", (e) => { e.preventDefault(); }); }), write: (b) => { writes.push(new TextDecoder().decode(b)); }, reset() { term.resets++; },
    onData: (cb) => { data = cb; return { dispose() { data = null; } }; },
    onResize: () => ({ dispose() {} }), dispose() { term.disposed = true; },
  };
  return { term, writes, type: (d: string) => data?.(d) };
}

function mount(link: TerminalLink | undefined, sessions = true) {
  const t = fakeTerm();
  const snapshot = { ...emptySnapshot(), sessions: sessions ? [{ id: "pty_1", appId: "dev.mini.terminal", title: "zsh", kind: "terminal", status: "running", startedAt: 1 }] : [] };
  const ctl = { snapshot, haptic: vi.fn(), source: { terminal: link } } as unknown as RemoteCtl;
  const root = document.createElement("div");
  document.body.append(root);
  roots.push(root);
  render(<PhoneTerminal ctl={ctl} loadTerm={async () => t.term} />, root);
  return { root, ...t };
}
const button = (root: HTMLElement, label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === label) as HTMLButtonElement;
const status = (root: HTMLElement) => root.querySelector("[role=status]")?.textContent ?? "";

function liveLink(write: boolean, over: Partial<TerminalLink> = {}): { link: TerminalLink; end(): void } {
  let close: () => void = () => undefined;
  const enc = new TextEncoder();
  const link: TerminalLink = {
    ask: vi.fn(async () => ({ attachId: "a1", write })),
    open: vi.fn(async () => new Response(new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc.encode(frame("hello", `{"write":${write}}`) + frame("out", btoa("$ "))));
        close = () => { try { c.close(); } catch { /* closed */ } };
      },
    }))),
    input: vi.fn(async () => undefined),
    resize: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
    ...over,
  };
  return { link, end: () => close() };
}

describe("the terminal view on the phone", () => {
  it("is absent when the phone has no terminal link or the computer shows no terminal", () => {
    expect(mount(undefined).root.querySelector(".phone-terminal")).toBeNull();
    expect(mount(liveLink(false).link, false).root.querySelector(".phone-terminal")).toBeNull();
  });

  it("asks, shows the computer's output and stays view-only", async () => {
    const { link } = liveLink(false);
    const m = mount(link);
    // One terminal: no picker, just its name, and See it still opens it.
    expect(m.root.querySelector("select")).toBeNull();
    expect(m.root.querySelector(".m-row .muted")?.textContent).toBe("zsh");
    await act(() => { button(m.root, "See it").click(); });
    await wait();
    expect(link.ask).toHaveBeenCalledWith("pty_1", false);
    expect(m.writes).toEqual(["$ "]);
    expect(m.root.textContent).toContain("View only");
    expect(m.root.querySelector(".phone-term-keys")).toBeNull();
    m.type("rm -rf /\r");
    expect(link.input).not.toHaveBeenCalled();
    expect(m.root.querySelector("[aria-label='Terminal output']")).not.toBeNull();
  });

  it("waits while the computer has not answered", async () => {
    let n = 0;
    const live = liveLink(false);
    const link = { ...live.link, open: vi.fn(async (...a: Parameters<TerminalLink["open"]>) => { if (++n < 2) throw new TerminalError("pending", "Waiting", 409); return live.link.open(...a); }) };
    const m = mount(link);
    await act(() => { button(m.root, "See it").click(); });
    await wait(5);
    expect(status(m.root)).toBe("Waiting for you to allow this on your computer.");
    expect(m.writes).toEqual([]);
    await wait(1700);
    expect(m.writes).toEqual(["$ "]);
  });

  it("types keystrokes and the key bar's keys into an allowed typing view", async () => {
    const { link } = liveLink(true);
    const m = mount(link);
    await act(() => { button(m.root, "See and type").click(); });
    await wait();
    expect(link.ask).toHaveBeenCalledWith("pty_1", true);
    await act(() => { m.type("ls\r"); });
    expect(link.input).toHaveBeenCalledWith("a1", "ls\r");
    const ctrlC = [...m.root.querySelectorAll<HTMLButtonElement>(".phone-term-key")].find((b) => b.textContent === "Ctrl-C") as HTMLButtonElement;
    expect(m.root.querySelectorAll(".phone-term-key").length).toBe(TERM_KEYS.length);
    await act(() => { ctrlC.click(); });
    expect(link.input).toHaveBeenLastCalledWith("a1", "\x03");
    expect(link.resize).toHaveBeenCalledWith("a1", 80, 24);
  });

  it("says when the computer refuses, and offers to ask again", async () => {
    const link = liveLink(false, { open: vi.fn(async () => { throw new TerminalError("denied", "no", 403); }) }).link;
    const m = mount(link);
    await act(() => { button(m.root, "See it").click(); });
    await wait();
    expect(status(m.root)).toBe("Your computer did not allow it.");
    expect(button(m.root, "Ask again")).toBeTruthy();
  });

  it("says when the answer came too late", async () => {
    const link = liveLink(false, { open: vi.fn(async () => { throw new TerminalError("expired", "late", 408); }) }).link;
    const m = mount(link);
    await act(() => { button(m.root, "See it").click(); });
    await wait();
    expect(status(m.root)).toMatch(/did not answer in time/);
  });

  it("tells the person to ask again after a dropped connection, and the next ask is a fresh one", async () => {
    const first = liveLink(false);
    const link = first.link;
    const m = mount(link);
    await act(() => { button(m.root, "See it").click(); });
    await wait();
    await act(() => { first.end(); });
    await wait();
    expect(status(m.root)).toMatch(/Ask again/);
    await act(() => { button(m.root, "Ask again").click(); });
    await wait();
    expect(link.ask).toHaveBeenCalledTimes(2);
    expect(m.term.disposed).toBe(true);
  });

  it("closes the view and releases the screen when the person closes it", async () => {
    const { link } = liveLink(false);
    const m = mount(link);
    await act(() => { button(m.root, "See it").click(); });
    await wait();
    await act(() => { button(m.root, "Close").click(); });
    await wait();
    expect(status(m.root)).toBe("The view is closed.");
  });
});

describe("the terminal view from the keyboard", () => {
  const key = (el: Element, k: string, o: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o }); act(() => { el.dispatchEvent(e); }); return e; };
  const at = (label: string) => document.activeElement?.textContent === label;
  const press = async (root: HTMLElement, label: string) => { const b = button(root, label); act(() => b.focus()); await act(() => { b.click(); }); await wait(); };

  it("goes on to Close when See it goes, and back to Ask again when Close does", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const m = mount(liveLink(false).link);
    await press(m.root, "See it");
    expect(at("Close")).toBe(true);
    await press(m.root, "Close");
    expect(at("Ask again")).toBe(true);
    vi.restoreAllMocks();
  });

  it("lets Tab go on through a view that is only looked at", async () => {
    const m = mount(liveLink(false).link);
    await press(m.root, "See it");
    const field = m.root.querySelector("textarea") as HTMLTextAreaElement;
    expect(key(field, "Tab").defaultPrevented).toBe(false);
    expect(key(field, "Tab", { shiftKey: true }).defaultPrevented).toBe(false);
  });

  it("leaves Tab to the shell while typing, and says and has a way out", async () => {
    const m = mount(liveLink(true).link);
    await press(m.root, "See and type");
    const field = m.root.querySelector("textarea") as HTMLTextAreaElement;
    act(() => field.focus());
    expect(key(field, "Tab").defaultPrevented).toBe(true);
    expect(document.getElementById(field.getAttribute("aria-describedby") ?? "")?.textContent).toMatch(/^To leave the terminal with the keyboard, press .*X\.$/);
    expect(document.activeElement).toBe(field);
    key(field, "X", { ctrlKey: true, shiftKey: true });
    expect(at("Close")).toBe(true);
  });

  it("puts the output where a screen reader can read it", () => { expect(termOptions({}).screenReaderMode).toBe(true); });
});

describe("the terminal's options", () => {
  const reduce = (on: boolean) => (q: string) => ({ matches: on && q.includes("prefers-reduced-motion") });
  it("stops the cursor blinking when the person asked for reduced motion", () => {
    expect(termOptions({ matchMedia: reduce(true) }).cursorBlink).toBe(false);
    expect(termOptions({ matchMedia: reduce(false) }).cursorBlink).toBe(true);
    expect(termOptions({}).cursorBlink).toBe(true);
  });
  it("takes its colours from the kit tokens in force", () => {
    const vars: Record<string, string> = { "--field": " #101010 ", "--ink": "#eee", "--accent": "#08f" };
    const style = { getPropertyValue: (n: string) => vars[n] ?? "" };
    expect(termTheme(style)).toEqual({ background: "#101010", foreground: "#eee", cursor: "#08f" });
    expect(termOptions({ style }).theme).toEqual(termTheme(style));
  });
});
