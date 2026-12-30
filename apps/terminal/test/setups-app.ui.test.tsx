// @vitest-environment happy-dom
// Project set-ups through the whole app: the real App, `LiveSession`, xterm and `PtyLink`, with a fake WebSocket and a fake Mini.
// Saving, opening, folders that are gone, commands at the prompt without Enter, rename, delete and undo, and the lab off.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const f = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  on: new Map<string, (payload?: unknown) => void>(),
  toast: vi.fn<(m: string) => void>(),
  stored: {} as Record<string, unknown>,
  gets: [] as string[],
  fail: null as null | "get" | "set",
  sessions: [] as Record<string, unknown>[],
  /** Folders the host refuses, and how many more terminals it will start. */
  goneFolders: new Set<string>(),
  room: 99,
  spawned: [] as { cwd?: string; name?: string }[],
  kill: vi.fn(async (_: string) => {}),
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", get settings() { return f.settings; }, view: { slot: "pane" }, visible: true,
    wsUrl: (p: string) => `ws://127.0.0.1:1${p}`,
    on: (event: string, cb: (payload?: unknown) => void) => { f.on.set(event, cb); return () => { f.on.delete(event); }; },
    handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    pty: {
      snapshot: vi.fn(), rename: vi.fn(), kill: f.kill, list: async () => f.sessions.map((s) => ({ ...s })),
      spawn: async (o: { cwd?: string; name?: string }) => {
        if (f.spawned.length >= f.room) throw Object.assign(new Error("too many open terminals"), { code: "limit" });
        if (o.cwd && f.goneFolders.has(o.cwd)) throw Object.assign(new Error("not a folder"), { code: "invalid_input" });
        f.spawned.push({ ...(o.cwd ? { cwd: o.cwd } : {}), ...(o.name ? { name: o.name } : {}) });
        const s = { id: `new${f.spawned.length}`, status: "running", cwd: o.cwd ?? "/default", ...(o.name ? { customName: o.name } : {}) };
        f.sessions.push(s);
        return s;
      },
      keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async (mode: "off" | "ask" | "on") => ({ mode }),
    },
    kv: {
      get: async (k: string) => { f.gets.push(k); if (f.fail === "get" && k === "setups/v1") throw new Error("no"); return f.stored[k] === undefined ? undefined : JSON.parse(JSON.stringify(f.stored[k])); },
      set: async (k: string, v: unknown) => { if (f.fail === "set" && k === "setups/v1") throw new Error("no"); f.stored[k] = JSON.parse(JSON.stringify(v)); },
      delete: async () => {},
    },
    intents: { send: async () => ({ ok: true }) },
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: f.toast, toastError: f.toast },
    updateSettings: vi.fn(async () => {}),
  },
}));

class FakeWs {
  static all: FakeWs[] = [];
  binaryType = ""; readyState = 0;
  onopen: (() => void) | null = null; onclose: (() => void) | null = null; onerror: (() => void) | null = null; onmessage: ((e: { data: unknown }) => void) | null = null;
  sent: unknown[] = [];
  constructor(readonly url: string) { FakeWs.all.push(this); queueMicrotask(() => { this.readyState = 1; this.onopen?.(); this.onmessage?.({ data: '{"type":"hello","resume":{"start":0,"delta":false}}' }); }); }
  send(d: unknown) { this.sent.push(d); }
  close() { this.readyState = 3; }
  typed() { return this.sent.filter((x): x is Uint8Array => x instanceof Uint8Array).map((x) => new TextDecoder().decode(x)).join(""); }
}
vi.stubGlobal("WebSocket", FakeWs);

const { App } = await import("../src/App");
const root = document.createElement("div");
const ESC = "\u001b", BEL = "\u0007";
const osc = (s: string) => `${ESC}]${s}${BEL}`;
const prompt = (cwd = "/w") => `${osc(`7;file://h${cwd}`)}${osc("133;A")}$ `;
const start = (cmd: string) => `${cmd}\r\n${osc(`7771;cmd;${btoa(cmd)}`)}${osc("133;C")}`;
const ran = (cmd: string, out = "", code = 0, cwd?: string) => `${start(cmd)}${out}${osc(`133;D;${code}`)}${prompt(cwd)}`;


const pause = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const socket = (id: string) => { const s = FakeWs.all.filter((w) => w.url.endsWith(`/${id}`)).at(-1); if (!s) throw new Error(`no socket for ${id}`); return s; };
const feed = async (s: string, id = "one") => { const ws = socket(id); act(() => ws.onmessage?.({ data: new TextEncoder().encode(s).buffer })); await pause(60); };
const by = <T extends HTMLElement = HTMLElement>(sel: string, words: string) => [...document.querySelectorAll<T>(sel)].find((e) => e.getAttribute("aria-label") === words || e.textContent?.includes(words));
const press = async (e: HTMLElement | null | undefined) => { if (!e) throw new Error("nothing to press"); await act(async () => { e.click(); }); await pause(20); };
const items = () => [...document.querySelectorAll('[role="menuitem"]')].map((e) => e.textContent?.trim() ?? "");
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const tabs = () => [...root.querySelectorAll('[role="tab"]')].map((t) => t.querySelector(".tlabel")?.textContent);
const saved = () => f.stored["setups/v1"] as { id: string; name: string; tabs: { name: string; panes: unknown[] }[] }[] | undefined;
const type = async (v: string) => { const i = dialog()?.querySelector<HTMLInputElement>("input.inp"); if (!i) throw new Error("no field"); await act(async () => { i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); }); };
const more = async (row: string) => { await press(by("button", "More")); await press(by('[role="menuitem"]', row)); await vi.waitFor(() => expect(dialog()).not.toBeNull()); await pause(20); };
const save = () => more("Save these tabs as a set-up");
const open = () => more("Open a set-up");
const settings = async (next: Record<string, unknown>) => { f.settings = next; await act(async () => { f.on.get("settings")?.(); }); await pause(20); };
const boot = async (next: Record<string, unknown>) => {
  f.settings = next;
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(FakeWs.all.length).toBeGreaterThan(0));
  await pause(30);
};

const split = { kind: "split", dir: "row", ratio: 0.3, a: { kind: "pane", id: "0" }, b: { kind: "pane", id: "1" } };
const WEB = { id: "web", name: "Web work", tabs: [
  { name: "Servers", layout: split, focus: "1", panes: [{ cwd: "/w/web", command: "npm run dev" }, { cwd: "/w/api", name: "api" }] },
  { name: "", layout: { kind: "pane", id: "0" }, focus: "0", panes: [{ cwd: "/w/docs", name: "Docs" }] },
] };

beforeEach(() => { FakeWs.all = []; f.sessions = [{ id: "one", customName: "First", status: "running", cwd: "/w/app" }, { id: "two", customName: "Second", status: "running", cwd: "/w/lib" }]; });
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove(); document.body.replaceChildren();
  f.on.clear(); f.stored = {}; f.gets = []; f.fail = null; f.goneFolders.clear(); f.room = 99; f.spawned = [];
  f.toast.mockClear(); f.kill.mockClear();
});

it("with the lab off there is no row, nothing is read, and switching applies at once, also with a dialog open", async () => {
  f.stored["setups/v1"] = [WEB];
  await boot({});
  await press(by("button", "More"));
  expect(items().join()).not.toMatch(/set-up/i);
  expect(f.gets).not.toContain("setups/v1");
  await press(by("button", "More"));
  await settings({ labsSetups: true });
  await open();
  expect(by('[role="dialog"] button', "Web work")).toBeDefined();
  await settings({});
  expect(dialog()).toBeNull();
  await settings({ labsSetups: true });
  expect(dialog()).toBeNull(); // it does not come back by itself
  expect(f.stored["setups/v1"]).toEqual([WEB]);
});

it("saves tabs, folders and names; a command only when ticked, and one with a secret is never offered", async () => {
  await boot({ labsSetups: true });
  await feed(ran("npm test") + start("npm run dev"));
  await save();
  expect(dialog()?.textContent).toContain("/w/app");
  expect(dialog()?.textContent).toContain("/w/lib");
  const box = dialog()?.querySelector<HTMLInputElement>('input[type="checkbox"]');
  expect(box?.checked).toBe(false);
  expect(dialog()?.textContent).toContain("npm run dev");
  await type("Plain");
  await press(by('[role="dialog"] button', "Save set-up"));
  expect(saved()).toMatchObject([{ name: "Plain", tabs: [{ panes: [{ cwd: "/w/app", name: "First" }] }, { panes: [{ cwd: "/w/lib", name: "Second" }] }] }]);
  expect(JSON.stringify(saved())).not.toContain("npm");
  expect(dialog()).toBeNull();
  expect(f.toast).toHaveBeenLastCalledWith("Saved “Plain”. Open it from More");

  await save();
  await type("plain");
  expect(dialog()?.textContent).toContain("This replaces the set-up “Plain”.");
  await press(dialog()?.querySelector<HTMLElement>('input[type="checkbox"]'));
  await press(by('[role="dialog"] button', "Replace set-up"));
  expect(saved()).toHaveLength(1);
  expect(saved()?.[0]?.tabs[0]?.panes[0]).toEqual({ cwd: "/w/app", name: "First", command: "npm run dev" });

  await feed(`${osc("133;D;0")}${prompt("/w/app")}${ran("deploy --token abc123", "", 0, "/w/app")}`);
  await save();
  expect(dialog()?.textContent).not.toContain("abc123");
  expect(dialog()?.querySelector('input[type="checkbox"]')).toBeNull();
});

it("opens every tab beside the others, closes none, and puts the command at the prompt without Enter once the shell is ready", async () => {
  f.stored["setups/v1"] = [WEB];
  await boot({ labsSetups: true });
  await open();
  await press(by('[role="dialog"] button', "Web work"));
  await vi.waitFor(() => expect(f.spawned).toHaveLength(3));
  await pause(50);
  expect(dialog()).toBeNull();
  expect(f.spawned).toEqual([{ cwd: "/w/web" }, { cwd: "/w/api", name: "api" }, { cwd: "/w/docs", name: "Docs" }]);
  expect(tabs()).toEqual(["First", "Second", "Servers", "Docs"]);
  expect(root.querySelector('[role="tab"][aria-selected="true"] .tlabel')?.textContent).toBe("Servers");
  expect(root.querySelector(".divider")?.getAttribute("aria-valuenow")).toBe("30");
  expect(f.kill).not.toHaveBeenCalled();
  // A question asked while the shell starts must not get the first letter of the command.
  await feed("Update now? [Y/n] ", "new1");
  await pause(300);
  expect(socket("new1").typed()).toBe("");
  await feed(`\r\n${prompt("/w/web")}`, "new1");
  await vi.waitFor(() => expect(socket("new1").typed()).toBe("npm run dev"));
  await vi.waitFor(() => expect(f.toast).toHaveBeenLastCalledWith("Opened “Web work”: 2 tabs"));
  expect(socket("new2").typed()).toBe("");
});

it("sends the command to its own pane only, also when the tab broadcasts, and a stored one that was changed to press Enter never", async () => {
  const [servers, docs] = WEB.tabs;
  f.stored["setups/v1"] = [{ ...WEB, tabs: [servers, { ...docs, panes: [{ command: "echo hi\rrm -rf x\r" }] }] }];
  await boot({ labsSetups: true });
  await open();
  await press(by('[role="dialog"] button', "Web work"));
  await vi.waitFor(() => expect(f.spawned).toHaveLength(3));
  await pause(30);
  await press(by("button", "More"));
  await press(by('[role="menuitem"]', "Broadcast input to all panes"));
  await feed(`${ESC}[?2004h${prompt("/w/web")}`, "new1");
  await feed(prompt("/w/api"), "new2");
  await feed(prompt("/w/docs"), "new3");
  await vi.waitFor(() => expect(socket("new1").typed()).toBe(`${ESC}[200~npm run dev${ESC}[201~`));
  await pause(300);
  expect(socket("new2").typed()).toBe("");
  expect(socket("new3").typed()).toBe("");
});

it("leaves a line the person began alone, and types nothing once the lab is off", async () => {
  f.stored["setups/v1"] = [WEB];
  await boot({ labsSetups: true });
  await open();
  await press(by('[role="dialog"] button', "Web work"));
  await vi.waitFor(() => expect(f.spawned).toHaveLength(3));
  await pause(30);
  await press(root.querySelectorAll<HTMLElement>('[role="tab"]')[2]);
  // The person types in the first pane (its shell reads ahead) before the prompt is there.
  const areas = [...root.querySelectorAll<HTMLTextAreaElement>(".xterm-helper-textarea")];
  for (const a of areas) a.dispatchEvent(Object.defineProperty(new KeyboardEvent("keypress", { key: "l", bubbles: true, cancelable: true }), "charCode", { value: 108 }));
  expect(socket("new1").typed()).toBe("l");
  await feed(prompt("/w/web"), "new1");
  await vi.waitFor(() => expect(f.toast).toHaveBeenLastCalledWith("1 command of “Web work” could not be put at the prompt"));
  expect(socket("new1").typed()).toBe("l");

  await open();
  await press(by('[role="dialog"] button', "Web work"));
  await vi.waitFor(() => expect(f.spawned).toHaveLength(6));
  await pause(30);
  await settings({});
  await feed(prompt("/w/web"), "new4");
  await pause(300);
  expect(socket("new4").typed()).toBe(""); // turned off while it waited: nothing is typed any more
});

it("opens in the default folder when one is gone, and says so", async () => {
  f.stored["setups/v1"] = [WEB];
  f.goneFolders.add("/w/docs");
  await boot({ labsSetups: true });
  await open();
  await press(by('[role="dialog"] button', "Web work"));
  await vi.waitFor(() => expect(f.spawned).toHaveLength(3));
  await feed(prompt("/w/web"), "new1");
  expect(f.spawned[2]).toEqual({ name: "Docs" });
  await vi.waitFor(() => expect(f.toast).toHaveBeenLastCalledWith("Opened “Web work”: 2 tabs. /w/docs is gone or can't be opened, so the default folder was used"));
  expect(root.querySelector(".banner")).toBeNull();
});

it("stops where the host will start no more, keeps what opened, and says how much did", async () => {
  f.stored["setups/v1"] = [WEB];
  f.room = 1;
  await boot({ labsSetups: true });
  await open();
  await press(by('[role="dialog"] button', "Web work"));
  await vi.waitFor(() => expect(f.spawned).toHaveLength(1));
  await feed(prompt("/w/web"), "new1");
  await vi.waitFor(() => expect(f.toast).toHaveBeenLastCalledWith("Opened 1 of the 3 terminals in “Web work”"));
  expect(tabs()).toEqual(["First", "Second", "Servers"]);
  expect(root.querySelector(".banner")?.textContent).toContain("too many open terminals");
});

it("renames, deletes and undoes in the list, each on what is stored at that moment", async () => {
  const other = { ...WEB, id: "o", name: "Other" };
  f.stored["setups/v1"] = [WEB, other];
  await boot({ labsSetups: true });
  await open();
  expect(document.activeElement?.getAttribute("data-setup")).toBe("web"); // one press of Enter opens it
  await press(by("button", "Rename Web work"));
  await type("other");
  expect(dialog()?.textContent).toContain("Another set-up has this name.");
  await act(async () => { dialog()?.querySelector("input")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await pause(20);
  expect(dialog()).not.toBeNull();
  expect(dialog()?.querySelector("input")).toBeNull(); // the field closed, the dialog did not
  await press(by("button", "Rename Web work"));
  await type("Site");
  await press(by('[role="dialog"] button[type="submit"]', "Rename"));
  expect(saved()?.map((s) => s.name)).toEqual(["Site", "Other"]);
  // Another Terminal view saves one meanwhile: it is not lost.
  f.stored["setups/v1"] = [...(saved() ?? []), { ...WEB, id: "n", name: "New" }];
  await press(by("button", "Delete Site"));
  expect(saved()?.map((s) => s.name)).toEqual(["Other", "New"]);
  expect(document.activeElement?.textContent).toBe("Undo");
  await press(document.activeElement as HTMLElement);
  expect(saved()?.map((s) => s.name)).toEqual(["Site", "Other", "New"]);
  expect(document.activeElement?.getAttribute("data-setup")).toBe("web");
});

it("never writes over a list it could not read, and keeps what was typed when saving fails", async () => {
  f.fail = "get";
  await boot({ labsSetups: true });
  await save();
  expect(dialog()?.textContent).toContain("Mini couldn't read your saved set-ups. Nothing was changed.");
  f.fail = "set";
  await press(by('[role="dialog"] button', "Try again"));
  await type("Mine");
  await press(by('[role="dialog"] button', "Save set-up"));
  expect(dialog()?.textContent).toContain("Couldn't save that.");
  expect(dialog()?.querySelector<HTMLInputElement>("input.inp")?.value).toBe("Mine");
  f.fail = null;
  await press(by('[role="dialog"] button', "Save set-up"));
  expect(saved()?.[0]?.name).toBe("Mine");
});

it("keeps a set-up it cannot read beside the others, and never begins a list again that it cannot read", async () => {
  const odd = { id: "new", name: "Newer", rooms: [["/w/web"]] };
  f.stored["setups/v1"] = [odd, WEB];
  await boot({ labsSetups: true });
  await save(); await type("Mini"); await press(by('[role="dialog"] button', "Save set-up"));
  await vi.waitFor(() => expect(saved()?.map((s) => s.name)).toEqual(expect.arrayContaining(["Mini", "Web work", "Newer"])));
  expect(saved()).toContainEqual(odd);
  f.stored["setups/v1"] = { v: 2, byId: { new: odd } };
  await save();
  expect(dialog()?.textContent).toContain("Mini couldn't read your saved set-ups. Nothing was changed.");
  expect(f.stored["setups/v1"]).toEqual({ v: 2, byId: { new: odd } });
});

it("offers to save from an empty list", async () => {
  await boot({ labsSetups: true });
  await open();
  expect(dialog()?.textContent).toContain("No set-ups yet");
  await press(by('[role="dialog"] button', "Save these tabs"));
  expect(dialog()?.getAttribute("aria-label")).toBe("Save these tabs as a set-up");
});

it("offers a name that the first key replaces", async () => {
  await boot({ labsSetups: true });
  await save();
  const name = document.querySelector<HTMLInputElement>('[role="dialog"] input.inp');
  expect(name?.value).toBeTruthy();
  expect([name?.selectionStart, name?.selectionEnd]).toEqual([0, name?.value.length]);
});
