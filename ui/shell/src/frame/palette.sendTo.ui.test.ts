// @vitest-environment happy-dom
// "Send to…" in the launcher: a found thing goes to another app through the chooser, with neither app opened first.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apps, layout, paletteOpen } from "../state/store";
import { usageInfo } from "../state/usage";
import { must } from "../testSupport";

const A = (id: string, appId: string, sideEffect = "none") => ({ id, appId, appName: appId, title: id, sideEffect, input: { type: "object", properties: {} } });
const ACTIONS = [A("notes.search.v1", "dev.mini.notes"), A("notes.get.v1", "dev.mini.notes"), A("notes.create.v1", "dev.mini.notes", "local")];
const invoke = vi.fn(async (r: { action: string; input?: unknown }) => ({ status: "ok", invocation: "i", output: r.action === "notes.search.v1" ? { notes: [{ id: "n1", title: "Roadmap", text: "short", snippet: "short" }] } : { note: { id: "n1", title: "Roadmap", text: "The whole note" } } }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), invoke: (r: { action: string; input?: unknown }) => invoke(r), usage: async () => ({ enabled: true, proactive: true, windowDays: 30, apps: [] }), usageRecord: async () => ({ recorded: true }), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
const { Palette } = await import("./Palette");
const { IntentChooser, intentAsk } = await import("./IntentChooser");

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const handler = { id: "dev.mini.editor/view:main", appId: "dev.mini.editor", appName: "Editor", title: "Edit as a draft", intent: "share.text", kind: "view", view: "main", icon: "/e.svg" };
const delivered: unknown[] = [];
const asked: string[] = [];
let root: HTMLElement, chooser: HTMLElement, opener: HTMLButtonElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const option = (text: string) => must([...root.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes(text)));
const press = (key: string, opts: KeyboardEventInit = {}) => act(async () => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...opts })); });
/** The launcher as the shell mounts it: there while it is open. */
const Shell = ({ floating }: { floating?: boolean }) => (paletteOpen.value ? h(Palette, { standalone: floating }) : null);
async function open(query: string, floating = false) {
  opener.focus();
  paletteOpen.value = true;
  act(() => render(h(Shell, { floating }), root));
  await flush();
  const el = must(root.querySelector<HTMLInputElement>('[role="combobox"]'));
  el.value = query;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush(240);
  el.focus();
}
const select = (text: string) => act(() => { option(text).dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
const menu = () => [...root.querySelectorAll<HTMLElement>(".lp-act .t")].map((e) => e.textContent);
/** The chooser is up and has the keyboard. */
const chooserUp = async () => { await vi.waitFor(() => { expect(intentAsk.value).not.toBeNull(); expect(document.activeElement?.getAttribute("aria-label")).toBe("Find an app"); }); await flush(); };

beforeEach(() => {
  delivered.length = 0; asked.length = 0; localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("/api/v1/intents?")) { asked.push(url); return { ok: true, json: async () => ({ handlers: [handler] }) }; }
    if (url.endsWith("/api/v1/intents/deliver")) { delivered.push(JSON.parse(String(init?.body))); return { ok: true, json: async () => ({ ok: true, status: "opened" }) }; }
    return new Promise(() => {});
  }));
  apps.value = [app("dev.mini.notes", "Notes"), app("dev.mini.editor", "Editor")]; layout.value = { mode: 1, items: [] }; usageInfo.value = null;
  root = document.createElement("div"); chooser = document.createElement("div"); opener = document.createElement("button");
  document.body.append(opener, root, chooser);
  act(() => render(h(IntentChooser, {}), chooser));
});
afterEach(() => { act(() => { render(null, root); render(null, chooser); }); root.remove(); chooser.remove(); opener.remove(); paletteOpen.value = false; intentAsk.value = null; apps.value = []; layout.value = { mode: 1, items: [] }; vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("Send to… in the launcher", () => {
  it("sends a found note as Notes, with its whole text, once an app is picked", async () => {
    await open("roadmap"); await select("Roadmap");
    await press("k", { ctrlKey: true });
    expect(menu()).toContain("Send to…");
    await act(async () => { must([...root.querySelectorAll<HTMLElement>(".lp-act")].find((b) => b.textContent?.includes("Send to…"))).click(); });
    await chooserUp();
    expect(root.querySelector(".palette")).toBeNull();
    expect(chooser.textContent).toContain("From Notes");
    expect(chooser.textContent).toContain("The whole note");
    expect(delivered).toEqual([]);
    await press("Enter");
    await vi.waitFor(() => expect(delivered).toEqual([{ from: "dev.mini.notes", intent: "share.text", data: { title: "Roadmap", text: "The whole note", back: { view: "main", params: { noteId: "n1" } } }, handler: handler.id }]));
    expect(layout.value.items).toEqual([]);
  });

  it("runs on its key, and Escape in the chooser puts the keyboard back where the person was", async () => {
    await open("roadmap"); await select("Roadmap");
    await press("S", { ctrlKey: true, shiftKey: true });
    await chooserUp();
    await press("Escape");
    await vi.waitFor(() => { expect(intentAsk.value).toBeNull(); expect(document.activeElement).toBe(opener); });
    expect(delivered).toEqual([]);
  });

  it("sends what was typed without naming an app that did not send it", async () => {
    await open("buy oat milk"); await select("Save as a note");
    await press("S", { ctrlKey: true, shiftKey: true });
    await chooserUp();
    expect(asked.at(-1)).not.toContain("from=");
    expect(chooser.textContent).toContain("From the command bar");
    await press("Enter");
    await vi.waitFor(() => expect(layout.value.items.find((i) => i.appId === "dev.mini.editor")?.params).toEqual({ intent: "share.text", data: { text: "buy oat milk" } }));
    expect(delivered).toEqual([]);
  });

  it("offers nothing on a row with nothing to send, and its key does nothing there", async () => {
    await open("Editor"); await select("Editor");
    await press("S", { ctrlKey: true, shiftKey: true });
    await flush();
    expect(intentAsk.value).toBeNull();
    expect(paletteOpen.value).toBe(true);
    await press("k", { ctrlKey: true });
    expect(menu().filter((t) => t?.startsWith("Send"))).toEqual([]);
  });

  it("is left out while Mini is locked", async () => {
    const { sendToAction } = await import("./palette/sendTo");
    const it = { id: "clip:1", kind: "clipboard" as const, title: "x", data: { text: "x" } };
    const s = { typed: "", selection: null, actions: [], close: () => {} };
    expect(sendToAction(it, { ...s, off: false })).toMatchObject({ id: "send", title: "Send to…", key: "Mod+Shift+S" });
    expect(sendToAction(it, { ...s, off: true })).toBeNull();
  });

  describe("in the floating launcher", () => {
    const posted: { type: string; payload?: Record<string, unknown> }[] = [];
    const sent = () => posted.filter((m) => m.type === "palette.dispatch").map((m) => m.payload);
    beforeEach(() => { posted.length = 0; vi.stubGlobal("__MINI__", { desktop: true }); vi.stubGlobal("ipc", { postMessage: (m: string) => posted.push(JSON.parse(m)) }); });

    it("asks the main window, naming the thing and nothing that is in it; the chooser there sends it", async () => {
      await open("roadmap", true); await select("Roadmap");
      await press("S", { ctrlKey: true, shiftKey: true });
      expect(sent()).toEqual([{ kind: "send", hit: { id: expect.any(String), kind: "note", title: "Roadmap", appId: "dev.mini.notes", ref: "n1" } }]);
      expect(intentAsk.value).toBeNull();
      expect(invoke.mock.calls.map((c) => c[0].action)).not.toContain("notes.get.v1");
      const { handlePaletteDispatch } = await import("./commands");
      paletteOpen.value = false; // It is open in its own window, not in this one.
      handlePaletteDispatch(must(sent()[0]));
      await chooserUp();
      expect(chooser.textContent).toContain("The whole note");
      expect(delivered).toEqual([]);
      await press("Enter");
      await vi.waitFor(() => expect(delivered).toMatchObject([{ from: "dev.mini.notes", data: { text: "The whole note" } }]));
    });

    it("sends typed words the same way, and says so when they are too long for its message", async () => {
      await open("buy oat milk", true); await select("Save as a note");
      await press("S", { ctrlKey: true, shiftKey: true });
      expect(sent()).toEqual([{ kind: "send", words: { text: "buy oat milk", from: "the command bar" } }]);
      const { sendToAction } = await import("./palette/sendTo");
      const close = vi.fn(), row = sendToAction({ id: "clip:1", kind: "clipboard", title: "x", data: { text: "x" } }, { off: false, typed: "", selection: null, actions: [], close, post: () => false });
      row?.run();
      expect(close).not.toHaveBeenCalled();
    });

    it("sends nothing for a message that does not name a thing the launcher can send", async () => {
      const { runSendPayload } = await import("./palette/sendTo");
      for (const p of [{}, { hit: { id: "x" } }, { hit: { id: "recipe:1", kind: "recipe", title: "R", appId: "dev.mini.notes" } }, { words: { text: "  " } }]) await runSendPayload({ kind: "send", ...p });
      expect(intentAsk.value).toBeNull();
      expect(delivered).toEqual([]);
    });
  });

  it("reads nothing before it is asked to: moving onto the row and opening the menu do not fetch the note", async () => {
    await open("roadmap"); await select("Roadmap"); await press("k", { ctrlKey: true });
    expect(invoke.mock.calls.map((c) => c[0].action)).not.toContain("notes.get.v1");
  });
});
