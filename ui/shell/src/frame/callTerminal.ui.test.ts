// @vitest-environment happy-dom
// Copy as call into a terminal (frontier.html#copy-as-call: "click one and its line lands in a terminal"): with a Terminal on
// screen, "Type in Terminal" on a control's call chip, and on the note that a line was copied, sends the line to that Terminal
// (`calls.type {line}`), which types it at its prompt and never presses Enter. Only the person's press sends it; the lab off, no
// Terminal on screen, a line Mini would refuse or a second press at once send nothing. The real shell bridge; the Terminal's
// frame is a recorder that answers as apps/terminal/src/App.tsx does.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, toasts, winW } from "../state/store";
import { labCopyCall } from "../state/labSignals";
import { storedSettings } from "../state/topbarActions";
import { api } from "../api/client";
import { markReady, registerFrame } from "./bridge";
import { TopbarActions } from "./TopbarActions";
import { callHeld, callsToggled, copyCallLine, setCallTyper } from "./callView";
import { TERMINAL, TYPE_COMMAND, resetCallTerminal, setShownCheck, terminalOnScreen, typeInTerminal, wireCallTerminal } from "./callTerminal";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, invoke: vi.fn(async () => ({ status: "ok" })), saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), iconUrl: () => "" } };
});

const HOST = "http://127.0.0.1:7410";
const LINE = `mini call app.tag.v1 '{"tag":"red","note":"<note>"}'`;
const ACTIONS = [{ id: "app.tag.v1", title: "Tag", sideEffect: "local", handler: "worker", input: { type: "object", properties: { tag: { type: "string" }, note: { type: "string" } }, required: ["tag", "note"] } }];
const TOPBAR = [{ id: "tag", title: "Tag it red", icon: "tag", action: "app.tag.v1", input: { tag: "red" } }];
const APP = { id: "app", enabled: true, scope: { kind: "personal" }, manifest: { name: "App", views: [{ id: "main", title: "App" }], actions: ACTIONS, topbar: { actions: TOPBAR } } };
const TERM_APP = { id: TERMINAL, enabled: true, scope: { kind: "personal" }, manifest: { name: "Terminal", views: [{ id: "main", title: "Terminal" }], actions: [] } };

const flush = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const regs: { unregister(): void }[] = [];
let root: HTMLElement;

/** A Terminal frame on screen: its iframe in the page, and a recorder that answers `calls.type` with `answer`. */
function terminal(answer: unknown = { typed: true }, itemId = "term-1") {
  const got: { name: string; args: unknown }[] = [];
  const el = document.createElement("iframe");
  el.dataset.item = itemId;
  document.body.appendChild(el);
  const win = {
    postMessage: (m: Record<string, unknown>) => {
      if (m.type !== "command") return;
      got.push({ name: String(m.name), args: m.args });
      if (m.id) queueMicrotask(() => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "commandResult", re: m.id, output: answer }, source: win as unknown as MessageEventSource, origin: "null" })));
    },
  } as unknown as Window;
  const r = registerFrame({ itemId, appId: TERMINAL, win, hostOrigin: HOST, handler: () => {} });
  regs.push({ unregister: () => { r.unregister(); el.remove(); } });
  markReady(r.ctx);
  return { el, typed: () => got.filter((c) => c.name === TYPE_COMMAND).map((c) => c.args) };
}
const lastToast = () => toasts.value[toasts.value.length - 1];

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async () => {}), readText: async () => "" } });
  winW.value = 1400;
  apps.value = [APP, TERM_APP] as never;
  layout.value = { mode: 1, items: [{ id: "view", appId: "app", viewId: "main", slot: "pane" }] } as never;
  focusedId.value = "view";
  labCopyCall.value = true;
  setShownCheck((el) => el.isConnected && !el.closest("[hidden]"));
  resetCallTerminal();
  toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  regs.splice(0).forEach((r) => { r.unregister(); });
  labCopyCall.value = false; callsToggled.value = false; callHeld.value = false;
  apps.value = []; layout.value = { mode: 1, items: [] } as never; focusedId.value = null; storedSettings.value = {};
  setShownCheck(null); setCallTyper(null);
  toasts.value = [];
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("typeInTerminal", () => {
  it("sends the line to the Terminal on screen, gives its frame the keyboard and says to press Enter there", async () => {
    const t = terminal();
    expect(await typeInTerminal(`  ${LINE} `)).toBe("typed");
    expect(t.typed()).toEqual([{ line: LINE }]);
    expect(document.activeElement).toBe(t.el);
    expect(lastToast()?.text).toBe("Typed in the Terminal. Fill in the placeholders, then press Enter there to run it.");
    resetCallTerminal();
    expect(await typeInTerminal("mini call app.new.v1")).toBe("typed");
    expect(lastToast()?.text).toBe("Typed in the Terminal. Press Enter there to run it.");
  });

  it("says in its own words why the Terminal typed nothing", async () => {
    terminal({ typed: false, reason: "running" });
    expect(await typeInTerminal(LINE)).toBe("running");
    expect(lastToast()?.text).toBe("A command is still running in the Terminal, so nothing was typed.");
    resetCallTerminal();
    regs.splice(0).forEach((r) => { r.unregister(); });
    // An answer it does not know is never shown as it came.
    terminal({ typed: false, reason: "<b>pwned</b>" });
    expect(await typeInTerminal(LINE)).toBe("no-answer");
    expect(lastToast()?.text).toBe("The Terminal did not take the line, so nothing was typed.");
  });

  it("sends nothing with the lab off, with no Terminal on screen, or for a line Mini would refuse", async () => {
    const t = terminal();
    labCopyCall.value = false;
    expect(await typeInTerminal(LINE)).toBe("off");
    labCopyCall.value = true;
    for (const bad of [`${LINE}; rm -rf ~`, `${LINE}\nrm -rf ~`, "mini call", "echo hi", "mini call $(whoami)"]) expect(await typeInTerminal(bad), bad).toBe("not-a-line");
    t.el.hidden = true;
    expect(await typeInTerminal(LINE)).toBe("no-terminal");
    expect(lastToast()?.text).toBe("Open the Terminal to type the line there.");
    t.el.hidden = false;
    apps.value = [APP, { ...TERM_APP, enabled: false }] as never;
    expect(await typeInTerminal(LINE)).toBe("no-terminal");
    expect(t.typed()).toEqual([]);
  });

  it("types once for a double press", async () => {
    const t = terminal();
    expect(await typeInTerminal(LINE, { now: 10_000 })).toBe("typed");
    expect(await typeInTerminal(LINE, { now: 10_200 })).toBe("too-soon");
    expect(await typeInTerminal(LINE, { now: 10_600 })).toBe("typed");
    expect(t.typed()).toHaveLength(2);
  });

  it("prefers the Terminal that has the keyboard", () => {
    terminal({ typed: true }, "term-a");
    const b = terminal({ typed: true }, "term-b");
    b.el.focus();
    expect(terminalOnScreen()?.ctx.itemId).toBe("term-b");
    b.el.blur();
    expect(terminalOnScreen()?.ctx.itemId).toBe("term-a");
  });
});

describe("Type in Terminal on the chip and the copied note", () => {
  beforeEach(() => { wireCallTerminal(); setCallTyper({ onScreen: () => !!terminalOnScreen(), type: (l) => { void typeInTerminal(l); } }); });
  const chip = () => document.querySelector<HTMLElement>("[data-testid='call-chip']");
  const typeBtn = () => chip()?.querySelector<HTMLButtonElement>(".call-chip-type") ?? null;
  const showOn = async (id: string) => {
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: ">", code: "Period", shiftKey: true, ctrlKey: true, metaKey: false, bubbles: true, cancelable: true })); });
    await flush();
    act(() => { root.querySelector(`button[data-tbact="${id}"]`)?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); root.querySelector<HTMLButtonElement>(`button[data-tbact="${id}"]`)?.focus(); });
    await flush();
  };

  it("the chip offers it only while a Terminal is on screen, and a press types the chip's line without running the action", async () => {
    Object.defineProperty(navigator, "platform", { configurable: true, get: () => "Win32" });
    act(() => render(h(TopbarActions, {}), root)); await flush();
    await showOn("tag");
    expect(chip()?.querySelector(".call-chip-line")?.textContent).toBe(LINE);
    expect(typeBtn()).toBeNull();
    const t = terminal();
    callsToggled.value = false; await flush();
    await showOn("tag");
    expect(typeBtn()?.textContent).toContain("Type in Terminal");
    act(() => { typeBtn()?.click(); }); await flush();
    expect(t.typed()).toEqual([{ line: LINE }]);
    expect(api.invoke).not.toHaveBeenCalled();
    delete (navigator as unknown as Record<string, unknown>).platform;
  });

  it("the note that a line was copied offers it while a Terminal is on screen", async () => {
    copyCallLine(LINE); await flush();
    expect(lastToast()).toMatchObject({ text: "Copied the call line." });
    expect(lastToast()?.action).toBeUndefined();
    const t = terminal();
    copyCallLine(LINE); await flush();
    const note = lastToast();
    expect(note).toMatchObject({ text: "Copied the call line.", action: "Type in Terminal" });
    expect(t.typed()).toEqual([]);
    act(() => { note?.onAction?.(); }); await flush();
    expect(t.typed()).toEqual([{ line: LINE }]);
    // With the lab off no offer is made.
    labCopyCall.value = false;
    copyCallLine(LINE); await flush();
    expect(lastToast()?.action).toBeUndefined();
  });
});
