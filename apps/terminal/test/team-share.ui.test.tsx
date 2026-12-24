// @vitest-environment happy-dom
// Sharing a command with the workspace, through the whole app: the real App, `LiveSession`, xterm and the SDK's rooms, with a fake
// WebSocket and a stand-in portal (teamNet.ts). Sam sits at this Terminal; Kim is a second device in the same workspace.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { MiniCollab } from "@mini/sdk";
import { openShareRoom, type Outgoing, type ShareRoom } from "../src/shareRoom";
import { device, personalScope, portal, teamScope } from "./teamNet";

const f = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  collab: undefined as unknown,
  on: new Map<string, (payload?: unknown) => void>(),
  toast: vi.fn<(m: string, action?: string) => void>(),
  copied: vi.fn<(t: string) => Promise<void>>(async () => {}),
  stored: new Map<string, unknown>(),
}));

vi.mock("@mini/sdk", async (actual) => ({
  ...await actual<typeof import("@mini/sdk")>(),
  mini: {
    theme: "light", get settings() { return f.settings; }, view: { slot: "pane" }, visible: true,
    get collab() { return f.collab; },
    wsUrl: (p: string) => `ws://127.0.0.1:1${p}`,
    on: (event: string, cb: (payload?: unknown) => void) => { f.on.set(event, cb); return () => { f.on.delete(event); }; },
    handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    pty: { snapshot: vi.fn(), rename: vi.fn(), spawn: vi.fn(), kill: vi.fn(), list: async () => [{ id: "one", customName: "First", status: "running", cwd: "/w" }],
      keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async (mode: "off" | "ask" | "on") => ({ mode }) },
    kv: { get: async (k: string) => f.stored.get(k), set: async (k: string, v: unknown) => { f.stored.set(k, v); }, delete: async () => {} },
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
}
vi.stubGlobal("WebSocket", FakeWs);
Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: f.copied } });

const { App } = await import("../src/App");
const root = document.createElement("div");
const osc = (s: string) => `\u001b]${s}\u0007`;
const prompt = `${osc("7;file://h/home/sam/secret-client")}${osc("133;A")}$ `;
const ran = (cmd: string, out = "", code = 0, keep = true) => `${cmd}\r\n${osc(`7771;cmd;${btoa(cmd)}`)}${keep ? "" : osc("7771;nokeep")}${osc("133;C")}${out}${osc(`133;D;${code}`)}${prompt}`;

const pause = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
/** Not one long `act`: it would hold back every drawing until it ends. */
const until = async (check: () => void) => { for (let i = 0; ; i++) { try { check(); break; } catch (e) { if (i > 150) throw e; await pause(30); } } await pause(20); };
const socket = () => { const s = FakeWs.all.at(-1); if (!s) throw new Error("no socket"); return s; };
const typed = () => socket().sent.filter((x): x is Uint8Array => x instanceof Uint8Array).map((x) => new TextDecoder().decode(x)).join("");
const feed = async (s: string) => { act(() => socket().onmessage?.({ data: new TextEncoder().encode(s).buffer })); await pause(180); };
const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((e) => e.textContent ?? "");
const find = (sel: string, words: string | RegExp) => [...document.querySelectorAll<HTMLElement>(sel)].find((e) => e.getAttribute("aria-label") === words || (typeof words === "string" ? e.textContent?.includes(words) : words.test(e.textContent ?? "") || words.test(e.getAttribute("aria-label") ?? "")));
const press = async (sel: string, words: string | RegExp) => { const e = find(sel, words); if (!e) throw new Error(`nothing to press: ${String(words)} in ${document.body.textContent?.slice(0, 600)}`); await act(async () => { e.click(); }); await pause(30); };
const more = () => press("button", /^More(?:$|\. )/);
const pick = async (row: string) => { await more(); await press('[role="menuitem"]', row); };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"].mini-dialog');
const field = (label: string) => {
  const l = [...document.querySelectorAll("label")].find((x) => x.textContent?.startsWith(label));
  return document.getElementById(l?.getAttribute("for") ?? "") as HTMLTextAreaElement | null;
};
const write = async (label: string, value: string) => { const e = field(label); if (!e) throw new Error(`no field ${label}`); await act(async () => { e.value = value; e.dispatchEvent(new Event("input", { bubbles: true })); }); };
const panel = () => root.querySelector<HTMLElement>('aside[aria-label="Shared by your team"]');
const rows = () => [...(panel()?.querySelectorAll<HTMLElement>("[data-prow]") ?? [])].map((r) => r.textContent ?? "");
const toastPress = async (action: string) => { await act(async () => { f.on.get("command")?.({ name: "toast.action", args: { action } }); }); await pause(40); };
const shareLast = async () => { await pick("Share the last command…"); await until(() => expect(dialog()).not.toBeNull()); };
const openTeam = async () => { await pick("Shared by your team"); await until(() => expect(panel()).not.toBeNull()); };

const SAM = { id: "usr_sam", name: "Sam" }, KIM = { id: "usr_kim", name: "Kim" };
const what = (over: Partial<Outgoing> = {}): Outgoing => ({ command: "make", output: "ok", left: 0, run: { exit: 0, took: 10 }, note: "", ...over });
const first = () => { const s = kim.list()[0]; if (!s) throw new Error("Kim has nothing"); return s; };
let net: ReturnType<typeof portal>, sam: ReturnType<typeof device>, kim: ShareRoom;

async function boot(scope = teamScope("member", SAM), settings: Record<string, unknown> = {}, collab?: unknown) {
  f.settings = settings;
  sam = device(scope, net);
  f.collab = collab ?? sam.collab;
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(FakeWs.all.length).toBeGreaterThan(0));
  await pause(30);
  await feed(prompt);
}

beforeEach(async () => {
  FakeWs.all = [];
  net = portal();
  kim = (await openShareRoom(device(teamScope("member", KIM), net).collab)) as ShareRoom;
  await vi.waitFor(() => expect(kim.status).toBe("live"));
});
afterEach(async () => {
  await act(async () => { render(null, root); });
  kim.close();
  expect(net.members.size, "a closed Terminal leaves the room").toBe(0);
  root.remove(); document.body.replaceChildren();
  f.on.clear(); f.stored.clear(); f.toast.mockClear(); f.copied.mockClear();
});

describe("where it is", () => {
  it("is nowhere in a personal workspace: no rows and no room", async () => {
    await boot(personalScope(), { labsCommandList: true });
    await feed(ran("npm test", "x\r\n"));
    expect(net.members.size).toBe(1); // Kim's
    await more();
    expect(items().join()).not.toMatch(/Share|More…/);
    expect(items()).toContain("Terminal profiles…");
  });

  it("is absent on a Mini without rooms, and a room that does not open leaves the terminal alone", async () => {
    await boot(undefined, {}, { ...device(teamScope("member", SAM), net).collab, room: async () => { throw new Error("no"); } } as MiniCollab);
    await openTeam();
    expect(panel()?.textContent).toContain("Could not reach what your team shared");
    await press("button", "Try again");
    expect(panel()?.textContent).toContain("Try again");
  });

  it("keeps More to ten rows, with the settings behind More…", async () => {
    await boot();
    await feed(ran("npm test", "x\r\n"));
    await more();
    expect(items().length).toBeLessThanOrEqual(10);
    expect(items()).toContain("Share the last command…");
    expect(items().at(-1)).toBe("More…");
    await press('[role="menuitem"]', "More…");
    expect(items().slice(-2)).toEqual(["Terminal profiles…", "Agent commands…"]);
    expect(document.activeElement?.textContent).toBe("Terminal profiles…");
  });

  it("lets a viewer read, and offers nothing to send", async () => {
    await kim.share(what());
    await boot(teamScope("viewer", SAM));
    await feed(ran("npm test", "x\r\n"));
    await more();
    expect(items().join()).not.toContain("Share the last command");
    await press('[role="menuitem"]', "Shared by your team");
    await until(() => expect(rows()).toHaveLength(1));
    await press("[data-prow]", "make");
    expect(dialog()?.textContent).toContain("Shared by Kim");
    expect(find("label", "Reply")).toBeUndefined();
    expect(find("button", "Stop sharing")).toBeUndefined();
  });
});

describe("sharing", () => {
  it("shows exactly what goes, sends nothing before the press, and sends the edited text after it", async () => {
    await boot();
    await feed(ran("npm test", "one\r\n\u001b[31mtwo\u001b[0m\r\nthree\r\n", 1));
    await shareLast();
    expect(field("Command")?.value).toBe("npm test");
    expect(field("What it printed")?.value).toBe("one\ntwo\nthree");
    expect(dialog()?.textContent).toContain("Failed with exit code 1");
    expect(dialog()?.textContent).not.toContain("secret-client");
    expect(net.sent).toEqual([]);
    await write("What it printed", "two\nthree");
    await write("What should they look at?", "Why two?");
    expect(net.sent).toEqual([]);
    await press("button", "Share with Design");
    await until(() => expect(kim.list()).toHaveLength(1));
    expect(kim.list()[0]).toMatchObject({ command: "npm test", output: "two\nthree", note: "Why two?", by: "Sam", run: { exit: 1 } });
    expect(JSON.stringify(net.sent)).not.toContain("secret-client");
    expect(dialog()).toBeNull();
    expect(f.toast).toHaveBeenLastCalledWith("Shared with Design. Find it in More, Shared by your team", "Show");
    await toastPress("Show");
    await until(() => expect(rows()[0]).toMatch(/npm testYou · just now · Failed/));
    expect(root.querySelector('aside[aria-label="Sessions"]')).toBeNull();
  });

  it("covers secrets, and holds the button when one is typed back in", async () => {
    await boot();
    await feed(ran("env", "API_KEY=abcdef0123456789abcd\r\nHOME=/x\r\n"));
    await shareLast();
    expect(field("What it printed")?.value).toBe("API_KEY=<covered>\nHOME=/x");
    expect(dialog()?.textContent).toContain("1 value that looks like a secret was covered. Check the rest yourself: this can miss some.");
    await write("Command", "env PASSWORD=hunter22");
    const go = () => find("button", "Share with Design") as HTMLButtonElement;
    expect(go().disabled).toBe(true);
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("Something here looks like a secret.");
    await press("button", "Cover it");
    expect(field("Command")?.value).toBe("env PASSWORD=<covered>");
    expect(go().disabled).toBe(false);
    await write("Command", "env PASSWORD=not-a-secret");
    await press("button", "It may be shared");
    expect(go().disabled).toBe(false);
    await write("Command", "env PASSWORD=not-a-secret2");
    expect(go().disabled).toBe(true);
    await press("button", "Cancel");
    expect(net.sent).toEqual([]);
  });

  it("leaves out the text of a command the shell kept private", async () => {
    await boot();
    await feed(ran(" deploy --to bank", "done\r\n", 0, false));
    await shareLast();
    expect(field("Command")?.value).toBe("");
    expect(dialog()?.textContent).toContain("Your shell kept this command private");
    await press("button", "Share with Design");
    await until(() => expect(kim.list()).toHaveLength(1));
    expect(JSON.stringify(net.sent)).not.toContain("deploy");
    await openTeam();
    expect(rows()[0]).toContain("done");
  });

  it("says so when there is no command yet", async () => {
    await boot();
    await pick("Share the last command…");
    expect(f.toast).toHaveBeenLastCalledWith("There is no command to share yet. Run one first");
    expect(dialog()).toBeNull();
  });

  it("shares any command of the list when that is on, and the two lists take turns", async () => {
    await boot(undefined, { labsCommandList: true });
    await feed(ran("npm ci", "a\r\n") + ran("npm test", "b\r\n"));
    await openTeam();
    await pick("Commands in this session");
    await until(() => expect(root.querySelector('aside[aria-label="Commands"]')).not.toBeNull());
    expect(panel()).toBeNull();
    await press("button", "More for npm ci");
    await press('[role="menuitem"]', "Share…");
    await until(() => expect(field("Command")?.value).toBe("npm ci"));
    await press("button", "Cancel");
    await openTeam();
    expect(root.querySelector('aside[aria-label="Commands"]')).toBeNull();
  });

  it("closes the dialog when Terminal moves to another workspace, so nothing goes to the wrong one", async () => {
    await boot();
    await feed(ran("ls", "a\r\n"));
    await shareLast();
    await act(async () => { sam.move(teamScope("member", SAM, "Other")); });
    await pause(30);
    expect(dialog()).toBeNull();
    await act(async () => { sam.move(personalScope()); });
    await more();
    expect(items().join()).not.toContain("Share");
    expect(net.sent).toEqual([]);
  });

  it("says what waits without a connection", async () => {
    await boot();
    await feed(ran("ls", "a\r\n"));
    await act(async () => { net.offline(true); });
    await shareLast();
    expect(dialog()?.textContent).toContain("It waits on this device and goes when you are back.");
    await press("button", "Share with Design");
    await until(() => expect(f.toast).toHaveBeenLastCalledWith("It goes to Design when you are back online", "Show"));
    await openTeam();
    expect(rows()[0]).toContain("You · waits for a connection");
    expect(panel()?.textContent).toContain("No connection. What you share goes when you are back.");
    await act(async () => { net.offline(false); });
    await until(() => expect(kim.list()).toHaveLength(1));
  });
});

describe("what a teammate shared", () => {
  it("shows a quiet count until the person looks", async () => {
    await boot();
    expect(find("button", /new from your team/)).toBeUndefined();
    await act(async () => { await kim.share(what()); await kim.share(what({ command: "ls" })); });
    await until(() => expect(find("button", "More. 2 new from your team")).toBeDefined());
    await more();
    expect(items().join()).toContain("Shared by your team, 2 new");
    await press('[role="menuitem"]', "Shared by your team");
    await until(() => expect(rows()).toHaveLength(2));
    expect(rows()[0]).toContain("new");
    expect(find("button", /new from your team/)).toBeUndefined();
    await press("button", "Close shared by your team");
    expect(find("button", /new from your team/)).toBeUndefined();
    expect(f.toast).not.toHaveBeenCalled();
    expect(f.stored.get("shared-looked/v1")).toBeDefined();
  });

  it("is text to read, copy and put at the prompt, and never runs", async () => {
    await kim.share(what({ command: "sudo\u202e make\tinstall\u001b[A\u0003", output: `<img src=x onerror="alert(1)">\u001b]0;x\u0007\nend`, note: "Look", left: 3 }));
    await boot();
    await openTeam();
    await until(() => expect(rows()).toHaveLength(1));
    await press("[data-prow]", "sudo");
    const d = dialog();
    expect(d?.querySelector("img")).toBeNull();
    expect([...(d?.querySelectorAll("pre") ?? [])].map((x) => x.textContent)).toEqual(["sudo make\tinstall[A", `<img src=x onerror="alert(1)">]0;x\nend`]);
    expect(d?.textContent).toContain("3 earlier lines were left out");
    await press("button", "Copy command");
    expect(f.copied).toHaveBeenLastCalledWith("sudo make\tinstall[A");
    await press("button", "Copy output");
    expect(f.copied).toHaveBeenLastCalledWith(`<img src=x onerror="alert(1)">]0;x\nend`);
    expect(typed()).toBe("");
    await press("button", "Put at the prompt");
    await until(() => expect(typed()).toBe("sudo make install[A"));
    expect(dialog()).toBeNull();
    expect(document.activeElement?.classList.contains("xterm-helper-textarea")).toBe(true);
  });

  it("does not put several lines, or anything while a program runs, at the prompt", async () => {
    await kim.share(what({ command: "cd x\nrm -rf y" }));
    await boot();
    await openTeam();
    await until(() => expect(rows()).toHaveLength(1));
    await press("[data-prow]", "cd x");
    await press("button", "Put at the prompt");
    expect(f.toast).toHaveBeenLastCalledWith("This command has several lines, and this shell would run them at once. Copy it instead");
    expect(typed()).toBe("");
    expect(dialog()).not.toBeNull();
    await feed(`${osc("133;C")}`);
    await press("button", "Put at the prompt");
    expect(f.toast).toHaveBeenLastCalledWith("A program is running in this terminal. Nothing was put at the prompt");
    expect(typed()).toBe("");
  });

  it("takes a reply, shows theirs, and says when it is gone", async () => {
    await kim.share(what());
    await boot();
    await openTeam();
    await until(() => expect(rows()).toHaveLength(1));
    await press("[data-prow]", "make");
    expect(find("button", "Send reply")).toBeUndefined();
    await write("Reply", " Try with sudo -E ");
    await press("button", "Send reply");
    await until(() => expect(kim.list()[0]?.replies).toMatchObject([{ by: "Sam", text: "Try with sudo -E" }]));
    expect(field("Reply")?.value).toBe("");
    await act(async () => { await kim.reply(first().id, "Worked"); });
    await until(() => expect(dialog()?.textContent).toContain("Worked"));
    expect(document.querySelectorAll('button[aria-label="Remove this reply"]')).toHaveLength(1);
    await press("button", "Remove this reply");
    await until(() => expect(kim.list()[0]?.replies.map((r) => r.text)).toEqual(["Worked"]));
    await act(async () => { await kim.stop(first().key); });
    await until(() => expect(dialog()?.textContent).toContain("This is no longer shared"));
    expect(dialog()?.textContent).not.toContain("make");
    await press("button", "Close");
    expect(panel()?.textContent).toContain("Nothing shared yet");
  });

  it("leaves when the sharer stops, and comes back with Undo", async () => {
    await boot();
    await feed(ran("ls", "a\r\n"));
    await shareLast();
    await press("button", "Share with Design");
    await openTeam();
    await until(() => expect(rows()).toHaveLength(1));
    await press("[data-prow]", "ls");
    await press("button", "Stop sharing");
    await until(() => expect(kim.list()).toEqual([]));
    expect(f.toast).toHaveBeenLastCalledWith("Stopped sharing", "Undo");
    await toastPress("Undo");
    await until(() => expect(kim.list()).toHaveLength(1));
    expect(rows()).toHaveLength(1);
  });
});

it("keeps the keyboard in the list when the row it was on goes, and gives it back to the terminal on Escape", async () => {
  await kim.share(what({ command: "one" }));
  await pause(5);
  await kim.share(what({ command: "two" }));
  await boot();
  await openTeam();
  await until(() => expect(rows()).toHaveLength(2));
  await act(async () => { panel()?.querySelector<HTMLElement>("[data-prow]")?.focus(); });
  expect(document.activeElement?.textContent).toContain("two");
  await act(async () => { await kim.stop(first().key); });
  await until(() => expect(document.activeElement?.textContent).toContain("one"));
  await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await pause(30);
  expect(panel()).toBeNull();
  expect(document.activeElement?.classList.contains("xterm-helper-textarea")).toBe(true);
});
