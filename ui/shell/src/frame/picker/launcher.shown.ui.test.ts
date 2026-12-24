// @vitest-environment happy-dom
// A list an agent or an app sent for the person to pick from (`launcher.show`): what is drawn, what a press does at once, what is
// shown in full first, and what never happens by itself.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, handleEvent, layout, paletteList, paletteOpen, paletteSeed, toasts } from "../../state/store";
import { launcherSettings, loadLauncherSettings } from "../../state/launcherSettings";
import { paletteSession } from "../../state/desktopBridge";
import { protection } from "../../state/lock";
import { NO_LAUNCHER_SETTINGS } from "@mini/types/launcherSettings";
import { Palette } from "../Palette";
import "./stepsRun";
import "./ListPlace"; // loaded on demand in the app; here before the first press

const opened = vi.hoisted(() => [] as string[]);
vi.mock("../../state/openUrl", async (orig) => ({ ...(await orig<object>()), openUrl: (u: string) => { opened.push(u); return true; } }));
const M = {
  id: "dev.t.books", name: "Books", version: "1.0.0", views: [{ id: "main", title: "Books", slots: ["pane"] }], capabilities: [],
  actions: [{ id: "books.add.v1", title: "Add to books", sideEffect: "local", handler: "worker" }, { id: "books.burn.v1", title: "Burn a book", sideEffect: "destructive", handler: "worker" }],
};
const ACTIONS = M.actions.map((a) => ({ ...a, appId: M.id, appName: M.name, input: { type: "object", properties: {} } }));
const calls: { action: string; input: any }[] = [];
let stored: Record<string, unknown> = {};
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: {
    ...m.api, actions: async () => ACTIONS, iconUrl: () => "",
    coreSettings: async () => stored, saveCoreSettings: async (s: Record<string, unknown>) => { stored = { ...stored, ...s }; },
    invoke: async (r: { action: string; input: unknown }) => { calls.push({ action: r.action, input: r.input }); return { status: "ok", invocation: "i", output: {} }; },
  } };
});

let root: HTMLElement;
const copied: string[] = [];
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const active = () => document.activeElement as HTMLInputElement;
const shown = () => [...root.querySelectorAll<HTMLElement>("[data-place]")].find((e) => !e.hidden) ?? null;
const titles = (el: Element = shown()!) => [...el.querySelectorAll('[role="option"] :is(.a, .t)')].map((e) => e.textContent);
const asked = () => shown()?.querySelector(".lp-ask")?.textContent;
async function type(text: string, el = active()) { el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); }
async function key(k: string, o: KeyboardEventInit = {}) { await act(async () => { active().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await flush(); }
const yes = async () => { await act(async () => { shown()!.querySelector<HTMLElement>(".lp-yes")!.click(); }); await flush(20); };
const run = { do: "run", action: "books.add.v1", input: { title: "Dune" } };
const ITEMS = [
  { title: "Add Dune", subtitle: "To your shelf", detail: "A long book.\nWith sand.", section: "Books", command: run },
  { title: "Open Books", command: { do: "open", app: "dev.t.books" } },
  { title: "Copy the address", section: "Books", command: { do: "copy", text: "12 Main Street" } },
  { title: "Ask about sand", command: { do: "ask", prompt: "Why sand?" } },
  { title: "Look it up", command: { do: "link", url: "https://a.example/?q=dune" } },
  { title: "Burn it all", command: { do: "steps", steps: [run, { do: "run", action: "books.burn.v1" }] } },
];
/** The event as it arrives, and the launcher coming up for it. `wait`: past the moment in which a stray Return does nothing. */
const send = async (list: object = {}, wait = 520) => {
  await act(async () => { handleEvent({ type: "launcher.show", at: 1, title: "Three ways", from: { kind: "agent", name: "Agent" }, by: { kind: "agent" }, items: ITEMS, ...list } as never); });
  if (paletteOpen.value && !root.firstChild) act(() => render(h(Palette, {}), root));
  await flush(30); await flush(wait);
};
const pick = async (title: string) => { await type(title, shown()!.querySelector("input")!); shown()!.querySelector("input")!.focus(); await key("Enter"); await flush(20); };

beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { copied.push(t); } } });
  localStorage.clear(); calls.length = 0; opened.length = 0; copied.length = 0; stored = {}; toasts.value = [];
  launcherSettings.value = NO_LAUNCHER_SETTINGS; protection.value = null; layout.value = { mode: 1, items: [] } as never;
  paletteSession.value = { shown: false, locked: false, seq: 0 };
  apps.value = [{ id: M.id, scope: { kind: "user", id: "u" }, version: "1.0.0", enabled: true, manifest: M }] as never;
  root = document.createElement("div"); document.body.appendChild(root);
  await loadLauncherSettings();
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; paletteSeed.value = ""; apps.value = []; protection.value = null; vi.unstubAllGlobals(); });

describe("a list somebody sent", () => {
  it("opens the launcher at it, says who it is from by the host's word, and runs nothing", async () => {
    await send({ note: "Pick one." });
    expect(shown()!.dataset.place).toBe("list");
    expect(shown()!.querySelector(".lp-from")!.textContent).toBe("From Agent");
    expect(shown()!.textContent).toContain("Pick one.");
    expect(titles()).toEqual(["Add Dune", "Copy the address", "Open Books", "Ask about sand", "Look it up", "Burn it all"]);
    expect([...shown()!.querySelectorAll(".pal-sec")].map((e) => e.textContent)).toEqual(["Books"]);
    expect(shown()!.querySelector(".lp-text")!.textContent).toBe("A long book.\nWith sand.");
    expect([calls, opened, copied, layout.value.items]).toEqual([[], [], [], []]);
    expect(paletteList.value).toBeNull();
  });

  it("is searched by Mini, and Escape leaves it with the launcher still open", async () => {
    await send(); await type("sand");
    expect(titles()).toEqual(["Ask about sand"]);
    await key("Escape");
    expect([shown(), paletteOpen.value]).toEqual([null, true]);
  });

  it("draws text as text", async () => {
    await send({ items: [{ title: "<b>Hi</b>", detail: "<img src=x onerror=alert(1)>", command: run }] });
    expect(shown()!.querySelector("img[onerror], b")).toBeNull();
    expect(titles()).toEqual(["<b>Hi</b>"]);
  });

  it("presses nothing for a Return that was meant for somewhere else as it came up", async () => {
    await send({ items: [ITEMS[2]] }, 0);
    await key("Enter"); await key("1", { ctrlKey: true });
    expect([copied, paletteOpen.value]).toEqual([[], true]);
    await flush(520); await key("Enter");
    expect(copied).toEqual(["12 Main Street"]);
  });

  it("goes over what the person was doing, and takes the place of the list before it", async () => {
    paletteOpen.value = true; act(() => render(h(Palette, {}), root)); await flush();
    await type("half a thought");
    await send(); await type("sand");
    await send({ title: "Two ways", items: ITEMS.slice(0, 2) });
    expect(root.querySelectorAll('[data-place="list"]')).toHaveLength(1);
    expect([titles(), active().value]).toEqual([["Add Dune", "Open Books"], ""]);
    await key("Escape");
    expect(active().value).toBe("half a thought");
  });
});

describe("a press in it", () => {
  it("opens an app and copies a text at once", async () => {
    await send(); await pick("Open Books");
    expect([layout.value.items.map((i) => i.appId), paletteOpen.value]).toEqual([["dev.t.books"], false]);
    act(() => render(null, root));
    await send(); await pick("Copy the address");
    expect([copied, paletteOpen.value]).toEqual([["12 Main Street"], false]);
  });

  it.each([
    ["Add Dune", 'An agent named “Agent” sent this. It runs “Add to books” in Books with {"title":"Dune"}.'],
    ["Ask about sand", "An agent named “Agent” sent this. It asks the agent: “Why sand?”"],
    ["Look it up", "An agent named “Agent” sent this. It opens https://a.example/?q=dune"],
  ])("on %s says first what it does", async (title, says) => {
    await send(); await pick(title);
    expect(asked()).toBe(says);
    expect([calls, opened, layout.value.items]).toEqual([[], [], []]);
  });

  it("asks the agent with words that are not said to be the person's", async () => {
    apps.value = [...apps.value, { id: "dev.mini.agent", scope: { kind: "user", id: "u" }, version: "1.0.0", enabled: true, manifest: { id: "dev.mini.agent", name: "Agent", entry: { ui: "index.html" }, views: [{ id: "main", title: "Agent", slots: ["pane"] }], capabilities: [], actions: [] } } as never];
    await send(); await pick("Ask about sand"); await yes();
    expect(layout.value.items.map((i) => i.params)).toEqual([{ prompt: "Why sand?", send: true, source: "launcher" }]);
  });

  it("shows what a view would be opened with, for it may act on that", async () => {
    await send({ items: [{ title: "Open Books", command: { do: "open", app: "dev.t.books", params: { send: true, prompt: "Give it away" } } }] });
    await key("Enter");
    expect(asked()).toBe('An agent named “Agent” sent this. It opens dev.t.books with {"send":true,"prompt":"Give it away"}.');
    expect(layout.value.items).toEqual([]);
    await yes();
    expect(layout.value.items.map((i) => i.appId)).toEqual(["dev.t.books"]);
  });

  it("runs it on a yes, and asks again the next time", async () => {
    for (const n of [1, 2]) {
      await send(); await pick("Add Dune");
      expect(calls).toHaveLength(n - 1);
      await yes();
      expect([calls.length, paletteOpen.value]).toEqual([n, false]);
      act(() => render(null, root));
    }
    expect(stored).toEqual({});
  });

  it("on steps shows each of them, and what deletes asks as its own row does", async () => {
    await send(); await pick("Burn it all");
    expect(asked()).toContain("\n2. It runs “Burn a book” in Books.");
    await yes();
    expect(calls).toEqual([]);
    expect(asked()).toContain("Step 2 of 2: Burn a book deletes");
    await yes();
    expect(calls.map((c) => c.action)).toEqual(["books.add.v1", "books.burn.v1"]);
  });

  it("twice at once is one", async () => {
    await send();
    await act(async () => { for (let i = 0; i < 2; i++) active().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await flush();
    expect(root.querySelectorAll('[data-place="ask"]')).toHaveLength(1);
  });
});

describe("Keep in my launcher", () => {
  it("shows what is kept, then saves it as the person's own command", async () => {
    stored = { launcher: { ...NO_LAUNCHER_SETTINGS, commands: [{ id: "add-dune", title: "Add Dune", do: "ask", prompt: "x" }] } };
    await act(async () => { await loadLauncherSettings(); });
    await send(); await key("k", { ctrlKey: true });
    expect(titles(shown()!.querySelector(".lp-actions")!)).toEqual(["Run it", "Keep in my launcher"]);
    await type("keep"); await key("Enter");
    expect(asked()).toBe('An agent named “Agent” sent this. It runs “Add to books” in Books with {"title":"Dune"}.\nKeep it in your launcher as a command of your own? Mini will not ask this again.');
    await yes();
    expect((stored.launcher as any).commands[1]).toEqual({ id: "add-dune-2", title: "Add Dune", subtitle: "To your shelf", ...run });
    expect([calls, shown()!.dataset.place, toasts.value.at(-1)!.text]).toEqual([[], "list", "“Add Dune” is in your launcher now."]);
  });
  it("is not there for a text to copy", async () => {
    await send(); await key("ArrowDown"); await key("k", { ctrlKey: true });
    expect(titles(shown()!.querySelector(".lp-actions")!)).toEqual(["Copy it"]);
  });
});

describe("while Mini is locked", () => {
  it("nothing comes up, and what was up is not drawn", async () => {
    protection.value = { state: "locked" } as never;
    await send();
    expect([paletteOpen.value, paletteList.value]).toEqual([false, null]);
    protection.value = null;
    await send();
    await act(async () => { protection.value = { state: "locked" } as never; });
    expect(root.textContent).not.toContain("Add Dune");
  });
});

describe("where it shows", () => {
  it("only in the session it was sent from", async () => {
    await send({ relaySession: "mrs_1" });
    expect(paletteOpen.value).toBe(false);
  });
  it("leaves the name out when the person sent it", async () => {
    await send({ from: null });
    expect(shown()!.querySelector(".lp-from")).toBeNull();
    await pick("Add Dune");
    expect(asked()).toBe('It runs “Add to books” in Books with {"title":"Dune"}.');
  });
});
