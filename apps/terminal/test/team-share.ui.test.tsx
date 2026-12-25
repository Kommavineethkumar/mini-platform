// @vitest-environment happy-dom
// Sharing a command, a snippet or a runbook with the workspace, through the whole app: the real App, `LiveSession`, xterm and the SDK's rooms, with a fake
// WebSocket and a stand-in portal (teamNet.ts). Sam sits at this Terminal; Kim is a second device in the same workspace.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { CollabScope, MiniCollab } from "@mini/sdk";
import { makeShared, type SharedRuntime } from "../../../sdk/js/src/shared";
import { dayField, nextHour, planKey, timeField, whenWords } from "../src/plan";
import { openShareRoom, type Outgoing, type ShareRoom } from "../src/shareRoom";
import { device, personalScope, portal, teamScope } from "./teamNet";

const f = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  collab: undefined as unknown,
  shared: undefined as unknown,
  on: new Map<string, (payload?: unknown) => void>(),
  looking: new Set<(value: boolean) => void>(),
  toast: vi.fn<(m: string, action?: string) => void>(),
  copied: vi.fn<(t: string) => Promise<void>>(async () => {}),
  stored: new Map<string, unknown>(),
  /** The view's params. */
  params: undefined as unknown,
  /** Which pane this is. */
  instance: "pane-1",
  /** Another app: the actions that apps offer here, what one answers, and what was sent. */
  offers: [] as string[],
  answer: vi.fn<(id: string, input: unknown) => Promise<unknown>>(async () => ({ events: [] })),
  intent: vi.fn<(i: unknown) => Promise<{ ok: boolean; status?: string }>>(async () => ({ ok: true })),
  openView: vi.fn<(v: unknown) => void>(),
}));

vi.mock("@mini/sdk", async (actual) => ({
  ...await actual<typeof import("@mini/sdk")>(),
  mini: {
    theme: "light", get settings() { return f.settings; }, view: { slot: "pane", get instance() { return f.instance; }, get params() { return f.params; } }, visible: true,
    get collab() { return f.collab; },
    get shared() { return f.shared; },
    wsUrl: (p: string) => `ws://127.0.0.1:1${p}`,
    on: (event: string, cb: (payload?: unknown) => void) => { f.on.set(event, cb); return () => { f.on.delete(event); }; },
    handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => { f.looking.add(notify); notify(true); return () => { f.looking.delete(notify); }; },
    pty: { snapshot: vi.fn(), rename: vi.fn(), spawn: vi.fn(), kill: vi.fn(), list: async () => [{ id: "one", customName: "First", status: "running", cwd: "/w" }],
      keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async (mode: "off" | "ask" | "on") => ({ mode }) },
    kv: { get: async (k: string) => f.stored.get(k), set: async (k: string, v: unknown) => { f.stored.set(k, v); }, delete: async () => {} },
    intents: { send: f.intent }, call: f.answer, cap: async () => ({ actions: f.offers.map((id) => ({ id })) }),
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: f.toast, toastError: f.toast, openView: f.openView },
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
const more = () => press("button", "More");
/** The bar button of the list: its name says how many are new. */
const teamButton = () => find("button", /^Shared by your team(?:$|, )/);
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
const rightClick = async () => { const at = root.querySelector(".xterm"); await act(async () => { at?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 40 })); }); await pause(30); };
const leave = async () => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await pause(40); };
const shareLast = async () => { await rightClick(); await press('[role="menuitem"]', "Share the last command…"); await until(() => expect(dialog()).not.toBeNull()); };
const openTeam = async () => { await press("button", /^Shared by your team(?:$|, )/); await until(() => expect(panel()).not.toBeNull()); };

const SAM = { id: "usr_sam", name: "Sam" }, KIM = { id: "usr_kim", name: "Kim" };
const what = (over: Partial<Outgoing> = {}): Outgoing => ({ command: "make", output: "ok", left: 0, run: { exit: 0, took: 10 }, note: "", ...over });
const first = () => { const s = kim.list()[0]; if (!s) throw new Error("Kim has nothing"); return s; };
/** Mini's side of shared items: what Terminal told it, and the way back. */
const shell = { posted: [] as [string, Record<string, unknown>][], rt: undefined as unknown as SharedRuntime };
const named = () => shell.posted.filter(([t]) => t === "shared.show").at(-1)?.[1].item ?? null;
let net: ReturnType<typeof portal>, sam: ReturnType<typeof device>, kim: ShareRoom;

async function boot(scope = teamScope("member", SAM), settings: Record<string, unknown> = {}, collab?: unknown, older = false) {
  f.settings = settings;
  sam = device(scope, net);
  f.collab = collab ?? sam.collab;
  shell.posted = [];
  shell.rt = makeShared({ post: (type, payload) => { shell.posted.push([type, payload]); return true; } });
  f.shared = older ? undefined : shell.rt.api;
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
  // One that has just taken something back clears what hung on it first.
  await vi.waitFor(() => expect(net.members.size, "a closed Terminal leaves the room").toBe(0));
  root.remove(); document.body.replaceChildren();
  f.on.clear(); f.stored.clear(); f.toast.mockClear(); f.copied.mockClear();
  f.params = undefined; f.instance = "pane-1"; f.offers = []; f.answer.mockReset(); f.answer.mockResolvedValue({ events: [] }); f.intent.mockReset(); f.intent.mockResolvedValue({ ok: true }); f.openView.mockClear();
});

describe("where it is", () => {
  it("is nowhere in a personal workspace: no rows and no room", async () => {
    await boot(personalScope(), { labsCommandList: true });
    await feed(ran("npm test", "x\r\n"));
    expect(net.members.size).toBe(1); // Kim's
    expect(teamButton()).toBeUndefined();
    await more();
    expect(items().join()).not.toMatch(/Share/);
    await press('[role="menuitem"]', "Commands in this session");
    await until(() => expect(find("button", "More for npm test")).toBeDefined());
    await press("button", "More for npm test");
    expect(items()).toContain("Copy output");
    expect(items().join()).not.toMatch(/Share/);
    await rightClick();
    expect(items().join()).toContain("Paste");
    expect(items().join()).not.toMatch(/Share/);
  });

  it("is absent on a Mini without rooms, and a room that does not open leaves the terminal alone", async () => {
    await boot(undefined, {}, { ...device(teamScope("member", SAM), net).collab, room: async () => { throw new Error("no"); } } as MiniCollab);
    await openTeam();
    expect(panel()?.textContent).toContain("Could not reach what your team shared");
    await press("button", "Try again");
    expect(panel()?.textContent).toContain("Try again");
  });

  it("leaves the More menu as it is in a personal workspace, row for row", async () => {
    const look = async (scope: CollabScope) => { await boot(scope); await feed(ran("npm test", "x\r\n")); await more(); await press('[role="menuitem"]', /^More…/); const all = items(); await act(async () => { render(null, root); }); return all; };
    const alone = await look(personalScope());
    expect(alone).toContain("Terminal profiles…");
    expect(await look(teamScope("member", SAM))).toEqual(alone);
  });

  it("is one button in the bar, and in a right-click for the last command or what is selected", async () => {
    await boot();
    expect(teamButton()?.getAttribute("aria-expanded")).toBe("false");
    await rightClick();
    expect(items().join()).not.toContain("Share"); // nothing has run
    await feed(ran("npm test", "x\r\n"));
    await rightClick();
    expect(items()).toContain("Share the last command…");
    expect(items().length).toBeLessThanOrEqual(10);
    await openTeam();
    expect(teamButton()?.getAttribute("aria-expanded")).toBe("true");
    expect(panel()?.textContent).toContain("Nothing shared yet");
    await press("button", "Share the last command…");
    await until(() => expect(field("Command")?.value).toBe("npm test"));
    await press("button", "Cancel");
    await press("button", /^Shared by your team/);
    expect(panel()).toBeNull();
    expect(net.sent).toEqual([]);
  });

  it("lets a viewer read, and offers nothing to send", async () => {
    await kim.share(what());
    await boot(teamScope("viewer", SAM));
    await feed(ran("npm test", "x\r\n"));
    await rightClick();
    expect(items().join()).not.toContain("Share");
    await openTeam();
    await until(() => expect(rows()).toHaveLength(1));
    expect(panel()?.textContent).not.toContain("Share the last command");
    await press("[data-prow]", "make");
    expect(dialog()?.textContent).toContain("Shared by Kim");
    expect(dialog()?.querySelector("textarea")).toBeNull();
    expect(find("button", "Stop sharing")).toBeUndefined();
  });

  it("shows a viewer no button while there is nothing to read", async () => {
    await boot(teamScope("viewer", SAM));
    expect(teamButton()).toBeUndefined();
    await act(async () => { await kim.share(what()); });
    await until(() => expect(teamButton()).toBeDefined());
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
    expect(f.toast).toHaveBeenLastCalledWith("Shared with Design", "Show");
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
    expect(dialog()?.querySelector(".mini-banner [aria-live]")?.textContent).toContain("Something here looks like a secret.");
    find("button", "Cover it")?.focus();
    await press("button", "Cover it");
    expect(document.activeElement).toBe(field("What it printed")); // the button went; the text to read again has the keyboard
    expect(field("Command")?.value).toBe("env PASSWORD=<covered>");
    expect(go().disabled).toBe(false);
    await write("Command", "env PASSWORD=not-a-secret");
    await press("button", "It may be shared");
    expect(go().disabled).toBe(false);
    await write("Command", "env PASSWORD=not-a-secret2");
    expect(go().disabled).toBe(true);
    await write("Command", "env");
    expect(go().disabled).toBe(false);
    await write("What should they look at?", "Log in with PASSWORD=hunter22");
    expect(go().disabled).toBe(true);
    await press("button", "Cover it");
    expect(field("What should they look at?")?.value).toBe("Log in with PASSWORD=<covered>");
    expect(go().disabled).toBe(false);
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
    await openTeam();
    await press("button", "Share the last command…");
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
    await pause(30);
    expect(teamButton()).toBeUndefined();
    await rightClick();
    expect(items().join()).not.toContain("Share");
    expect(net.sent).toEqual([]);
  });

  it("says what waits without a connection", async () => {
    await boot();
    await feed(ran("ls", "a\r\n"));
    await act(async () => { net.offline(true); });
    await shareLast();
    expect(dialog()?.textContent).toContain("You are offline. It goes out when you are back online.");
    await press("button", "Share with Design");
    await until(() => expect(f.toast).toHaveBeenLastCalledWith("You are offline. It goes out to Design when you are back online", "Show"));
    await openTeam();
    expect(rows()[0]).toContain("You · not sent yet");
    expect(panel()?.textContent).toContain("You are offline, so the latest may be missing.");
    await act(async () => { net.offline(false); });
    await until(() => expect(kim.list()).toHaveLength(1));
  });
});

describe("nothing goes but by the press", () => {
  it("writes nothing for anything that is opened, copied, put at the prompt or closed", async () => {
    await kim.share(what());
    const before = net.sent.length;
    await boot(undefined, { labsCommandList: true });
    await feed(ran("npm test", "private output\r\n"));
    await openTeam();
    await until(() => expect(rows()).toHaveLength(1));
    await press("[data-prow]", "make");
    await press("button", "Copy command");
    await press("button", "Copy output");
    await press("button", "Put at the prompt");
    await until(() => expect(typed()).toBe("make"));
    await shareLast();
    await write("What it printed", "edited");
    await press("button", "Cancel");
    await feed(ran("echo later", "more output\r\n"));
    await press("button", "Close shared by your team");
    expect(net.sent).toHaveLength(before);
  });

  it("sends the fields as they stand at the press, and none of what was edited out or covered", async () => {
    await boot();
    await feed(ran("deploy --key AKIA", "top secret plan\r\nAPI_KEY=abcdef0123456789abcd\r\nfine\r\n") + ran("npm test", "earlier\r\nshown\r\n"));
    await shareLast();
    await write("Command", "npm run check");
    await write("What it printed", "shown");
    await press("button", "Share with Design");
    await until(() => expect(kim.list()).toHaveLength(1));
    expect(net.sent).toHaveLength(1);
    const op = net.sent[0];
    if (op?.op !== "set") throw new Error("not a set");
    const { at, run, ...rest } = op.value as Record<string, unknown>;
    expect(rest).toEqual({ v: 1, kind: "command", by: "Sam", command: "npm run check", output: "shown", left: 0, note: "" });
    expect(Object.keys(run as object).sort()).toEqual(["exit", "took"]);
    expect(typeof at).toBe("number");
    // What follows in the same terminal is not part of it.
    await feed(ran("echo next", "not shared\r\n"));
    expect(net.sent).toHaveLength(1);
  });

  it("asks before words that were changed go, and closes at once when none were", async () => {
    await boot();
    await feed(ran("npm test", "1 failed\r\n"));
    await shareLast();
    await press("button", "Cancel");
    expect(dialog()).toBeNull();
    await shareLast();
    await write("What it printed", "1 failed, look at line 3");
    await leave();
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe("What you wrote is not shared yet.");
    expect(document.activeElement?.textContent).toBe("Keep writing");
    await press("button", "Keep writing");
    expect(dialog()?.contains(document.activeElement)).toBe(true);
    expect(field("What it printed")?.value).toBe("1 failed, look at line 3");
    await press("button", "Cancel");
    await write("What it printed", "1 failed, line 3"); // writing on is an answer too
    expect(find("button", "Share with Design")).toBeDefined();
    await press("button", "Cancel");
    await press("button", "Throw it away");
    expect(dialog()).toBeNull();
    // While it goes, closing would hide that it did not arrive.
    await shareLast();
    await write("What should they look at? (optional)", "line 3");
    net.delay(120); net.fill(true);
    await press("button", "Share with Design");
    await leave();
    await until(() => expect(dialog()?.textContent).toContain("There is no room left for this."));
    expect(field("What should they look at? (optional)")?.value).toBe("line 3");
    expect(net.sent).toEqual([]);
  });

  it("gives back a share that was refused after it waited, with the words as they were changed", async () => {
    await boot();
    await feed(ran("npm test", "1 failed\r\n"));
    await act(async () => { net.offline(true); });
    await shareLast();
    await write("What should they look at? (optional)", "line 3");
    await write("What it printed", "1 failed, shortened");
    await press("button", "Share with Design");
    await until(() => expect(dialog()).toBeNull());
    await act(async () => { net.refuse(); });
    await until(() => expect(field("What it printed")?.value).toBe("1 failed, shortened"));
    expect([field("What should they look at? (optional)")?.value, field("Command")?.value]).toEqual(["line 3", "npm test"]);
    expect(net.sent).toEqual([]);
    await press("button", "Cancel");
    expect(dialog()?.textContent).toContain("What you wrote is not shared yet.");
  });

  it("keeps the dialog and its text when it could not be sent, and sends once however often it is pressed", async () => {
    let up = false;
    const real = device(teamScope("member", SAM), net).collab;
    await boot(undefined, {}, { ...real, room: ((name: string, o: never) => (up ? real.room(name, o) : Promise.reject(new Error("no")))) } as MiniCollab);
    await feed(ran("ls", "a\r\n"));
    await shareLast();
    await write("What should they look at?", "keep me");
    await press("button", "Share with Design");
    await until(() => expect(dialog()?.textContent).toContain("could not be reached"));
    expect(field("What should they look at?")?.value).toBe("keep me");
    up = true;
    await press("button", "Share with Design"); // tries the room again
    await until(() => expect((find("button", "Share with Design") as HTMLButtonElement | undefined)?.disabled ?? false).toBe(false));
    if (dialog()) await act(async () => { const b = find("button", "Share with Design"); b?.click(); b?.click(); });
    await until(() => expect(kim.list()).toHaveLength(1));
    expect(kim.list()[0]?.note).toBe("keep me");
    expect(net.sent).toHaveLength(1);
  });
});

describe("what a teammate shared", () => {
  it("shows a quiet count until the person looks", async () => {
    await boot();
    expect(find("button", "Shared by your team")).toBeDefined();
    await act(async () => { await kim.share(what()); await kim.share(what({ command: "ls" })); });
    await until(() => expect(find("button", "Shared by your team, 2 new")).toBeDefined());
    await openTeam();
    await until(() => expect(rows()).toHaveLength(2));
    expect(rows()[0]).toContain("New");
    expect(find("button", "Shared by your team")).toBeDefined();
    await press("button", "Close shared by your team");
    expect(find("button", "Shared by your team")).toBeDefined();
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

  it("says so when it goes while it is open", async () => {
    await kim.share(what());
    await boot();
    await openTeam();
    await until(() => expect(rows()).toHaveLength(1));
    await press("[data-prow]", "make");
    await act(async () => { await kim.stop(first().key); });
    await until(() => expect(dialog()?.textContent).toContain("This is no longer shared"));
    expect(dialog()?.textContent).not.toContain("make");
    expect(named()).toBeNull();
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

  it("closes at the press, and each of two that were stopped has its Undo", async () => {
    await boot();
    await feed(ran("alpha"));
    await shareLast(); await press("button", "Share with Design");
    await until(() => expect(kim.list()).toHaveLength(1));
    await feed(ran("beta"));
    await shareLast(); await press("button", "Share with Design");
    await until(() => expect(kim.list()).toHaveLength(2));
    await openTeam();
    net.delay(150);
    await press("[data-prow]", "alpha");
    await press("button", "Stop sharing");
    expect(dialog()).toBeNull(); // not "This is no longer shared" while it is on its way
    await until(() => expect(f.toast).toHaveBeenLastCalledWith("Stopped sharing", "Undo"));
    net.delay(0);
    await press("[data-prow]", "beta");
    await press("button", "Stop sharing");
    await until(() => expect(kim.list()).toEqual([]));
    await toastPress("Undo"); await toastPress("Undo");
    await until(() => expect(kim.list()).toHaveLength(2));
  });
});

describe("a suggested command", () => {
  const LEE = { id: "usr_lee", name: "Lee" };
  const suggested = () => dialog()?.querySelector<HTMLElement>('section[aria-label="Suggested commands"]') ?? null;
  const cards = () => [...(suggested()?.querySelectorAll("li") ?? [])].map((x) => x.textContent ?? "");
  const open = async (row: string) => { if (!panel()) await openTeam(); await until(() => expect(find("[data-prow]", row)).toBeDefined()); await press("[data-prow]", row); await until(() => expect(suggested()).not.toBeNull()); };
  const failed = () => kim.share(what({ command: "npm test", output: "1 failed", run: { exit: 1, took: 10 } }));

  it("is written under the command, sent as it stands at the press, and is then anyone's to put at their own prompt", async () => {
    await failed();
    await boot();
    await open("npm test");
    expect(suggested()?.textContent).toContain("None yet.");
    await press("button", "Suggest a command…");
    expect(document.activeElement).toBe(field("Command to try"));
    await write("Command to try", "npm ci\nnpm test");
    expect(suggested()?.textContent).toContain("Keep it to one line.");
    expect(find("button", "Share with Design")).toHaveProperty("disabled", true);
    await write("Command to try", "echo hi");
    await write("Why should it help?", "The modules are stale");
    expect(suggested()?.textContent).toContain("Everyone in Design can read it");
    expect(net.sent).toHaveLength(1); // Kim's own
    await press("button", "Share with Design");
    await until(() => expect(first().suggestions).toMatchObject([{ by: "Sam", mine: false, command: "echo hi", note: "The modules are stale" }]));
    expect(net.sent).toHaveLength(2);
    expect(f.toast).toHaveBeenLastCalledWith("Shared with Design");
    expect(shell.posted).toContainEqual(["shared.did", expect.objectContaining({ words: "suggested a command" })]);
    expect(field("Command to try")).toBeNull();
    expect(cards()).toEqual([expect.stringMatching(/^echo hiThe modules are staleYou, just nowStop sharingPut at the prompt$/)]);
    await until(() => expect(document.activeElement?.textContent).toBe("Suggest a command…"));
    expect(find("button", "This worked: echo hi")).toBeUndefined(); // Kim's to say
    expect(typed()).toBe("");
    await press("button", "Put at the prompt: echo hi");
    await until(() => expect(typed()).toBe("echo hi"));
    expect(dialog()).toBeNull();
    expect(net.sent).toHaveLength(2);
  });

  it("holds the button for a secret, and covers it with a part to fill in", async () => {
    await failed();
    await boot();
    await open("npm test");
    await press("button", "Suggest a command…");
    await write("Command to try", "TOKEN=abcdef0123456789abcd npm ci");
    expect(suggested()?.textContent).toContain("Something here looks like a secret.");
    expect(find("button", "Share with Design")).toHaveProperty("disabled", true);
    await press("button", "Cover it");
    expect(field("Command to try")?.value).toBe("TOKEN={{secret}} npm ci");
    await press("button", "Share with Design");
    await until(() => expect(first().suggestions[0]?.command).toBe("TOKEN={{secret}} npm ci"));
    expect(JSON.stringify(net.sent)).not.toContain("abcdef");
    expect(cards()[0]).toContain("Put your own in place of {{secret}} before you press Enter.");
  });

  it("keeps the words while the command is closed, throws them away on Cancel, and gives them back when it is gone", async () => {
    await failed();
    await boot();
    await open("npm test");
    await press("button", "Suggest a command…");
    await write("Command to try", "npm ci");
    await press("button", "Close");
    await open("npm test");
    expect(field("Command to try")?.value).toBe("npm ci");
    await act(async () => { await kim.share(what({ command: "other" })); });
    await press("button", "Cancel");
    await press("button", "Suggest a command…");
    expect(field("Command to try")?.value).toBe("");
    await write("Command to try", "npm i");
    const mine = kim.list().find((s) => s.command === "npm test");
    await act(async () => { await kim.stop(mine?.key ?? ""); });
    await until(() => expect(dialog()?.textContent).toContain("This is no longer shared"));
    await press("button", "Copy command");
    expect(f.copied).toHaveBeenLastCalledWith("npm i");
    expect(net.sent.filter((op) => op.op === "set")).toHaveLength(2);
  });

  it("tells the sharer that one came, and what they mark stands in the list until it is taken off", async () => {
    await boot();
    await feed(ran("npm test", "1 failed\r\n", 1));
    await shareLast();
    await press("button", "Share with Design");
    await until(() => expect(kim.list()).toHaveLength(1));
    await kim.suggest(first().key, { command: "npm ci", note: "" });
    await kim.suggest(first().key, { command: "npm i", note: "" });
    await until(() => expect(teamButton()?.getAttribute("aria-label")).toBe("Shared by your team, 1 new"));
    await openTeam();
    expect(rows()).toEqual([expect.stringMatching(/^npm testYou · just now · Failed · 2 suggestions, New$/)]);
    await open("npm test");
    await press("button", "This worked: npm i");
    await until(() => expect(first().suggestions.map((s) => [s.command, s.worked])).toEqual([["npm i", true], ["npm ci", false]]));
    expect(find("button", "This worked: npm i")?.getAttribute("aria-pressed")).toBe("true");
    expect(rows()[0]).toContain("Failed. Worked: npm i");
    await press("button", "This worked: npm i");
    await until(() => expect(first().suggestions.some((s) => s.worked)).toBe(false));
    expect(rows()[0]).toContain("2 suggestions");
    expect(find("button", "Stop sharing npm i")).toBeUndefined(); // Kim's to take back
  });

  it("is taken back by its writer, with Undo, and the command stays open", async () => {
    await failed();
    await boot();
    await open("npm test");
    await press("button", "Suggest a command…");
    await write("Command to try", "npm ci");
    await press("button", "Share with Design");
    await until(() => expect(cards()).toHaveLength(1));
    await press("button", "Stop sharing npm ci");
    await until(() => expect(first().suggestions).toEqual([]));
    expect(dialog()?.textContent).toContain("Shared by Kim");
    expect(f.toast).toHaveBeenLastCalledWith("Stopped sharing", "Undo");
    await toastPress("Undo");
    await until(() => expect(first().suggestions).toHaveLength(1));
  });

  it("is a viewer's to read and to put at their own prompt, with the one that worked marked", async () => {
    await failed();
    const lee = (await openShareRoom(device(teamScope("member", LEE), net).collab)) as ShareRoom;
    await lee.suggest(first().key, { command: "npm ci", note: "<img src=x>" });
    await until(() => expect(first().suggestions).toHaveLength(1));
    await kim.setWorked(first().key, first().suggestions[0] ?? null);
    lee.close();
    await boot(teamScope("viewer", SAM));
    await open("npm test");
    expect(rows()[0]).toContain("Worked: npm ci");
    expect(cards()).toEqual([expect.stringMatching(/^npm ci<img src=x>Lee, just nowThis workedPut at the prompt$/)]);
    expect(find("button", "Suggest a command…")).toBeUndefined();
    expect(find("button", /^This worked/)).toBeUndefined();
    await press("button", "Put at the prompt: npm ci");
    await until(() => expect(typed()).toBe("npm ci"));
  });
});

describe("as an item of Mini's", () => {
  const heard = async (key: string, o: object) => { await act(async () => { shell.rt.heard({ key, available: true, comments: 0, unread: 0, resolved: false, ...o }); }); };
  const link = async (key: string) => { await act(async () => { shell.rt.open(key); }); await pause(30); };

  it("names the one that is open, and offers its discussion with the count while Mini has one", async () => {
    await kim.share(what({ command: `${"long ".repeat(40)}\nsecond` }));
    await boot();
    await openTeam();
    await until(() => expect(rows()).toHaveLength(1));
    expect(named()).toBeNull();
    await press("[data-prow]", "long");
    expect(named()).toEqual({ key: first().key, title: `${"long ".repeat(16).trim()}…` });
    expect(find("button", "Discuss")).toBeUndefined();
    await heard(first().key, { comments: 0 });
    expect(find("button", "Discuss")?.textContent).toBe("Discuss");
    await heard(first().key, { comments: 2 });
    expect(find("button", "Discuss, 2 messages")?.textContent).toBe("Discuss2");
    await press("button", "Discuss, 2 messages");
    expect(shell.posted.at(-1)).toEqual(["shared.ask", { act: "discuss" }]);
    const look = (on: boolean) => act(async () => { for (const tell of [...f.looking]) tell(on); });
    await look(false); // Terminal is not in sight
    expect(named()).toBeNull();
    await look(true);
    expect(named()).toMatchObject({ key: first().key });
    await heard(first().key, { comments: 2 });
    await heard(first().key, { available: false });
    expect(find("button", /^Discuss/)).toBeUndefined();
    await press("button", "Close");
    expect(named()).toBeNull();
    expect(net.sent).toHaveLength(1); // Kim's own
  });

  it("does not name one that waits for a connection, and names it once it is sent", async () => {
    await boot();
    await feed(ran("ls", "a\r\n"));
    await act(async () => { net.offline(true); });
    await shareLast();
    await press("button", "Share with Design");
    await openTeam();
    await until(() => expect(rows()).toHaveLength(1));
    await press("[data-prow]", "ls");
    expect(dialog()?.textContent).toContain("Not sent yet");
    expect(named()).toBeNull();
    await act(async () => { net.offline(false); });
    await until(() => expect(named()).toMatchObject({ title: "ls" }));
    await act(async () => { sam.move(personalScope()); });
    await pause(30);
    expect(named()).toBeNull();
  });

  it("opens a teammate's link, also before the room has loaded, and says when it is gone", async () => {
    await kim.share(what());
    let go = () => {};
    const real = device(teamScope("member", SAM), net).collab, wait = new Promise<void>((r) => { go = r; });
    await boot(undefined, {}, { ...real, room: (async (name: string, o: never) => { await wait; return real.room(name, o); }) } as MiniCollab);
    await link(first().key);
    await until(() => expect(dialog()?.textContent).toContain("Getting what your team shared"));
    await act(async () => { go(); });
    await until(() => expect(dialog()?.textContent).toContain("Shared by Kim"));
    expect(named()).toEqual({ key: first().key, title: "make" });
    await press("button", "Close");
    await link("s~gone00000000~usr_kim");
    expect(dialog()?.textContent).toContain("This is no longer shared");
    expect(named()).toBeNull();
    expect(typed()).toBe("");
  });

  it("leaves a share that is being written where it is, and opens the link after it", async () => {
    await kim.share(what());
    await boot();
    await feed(ran("ls", "a\r\n"));
    await shareLast();
    await write("What should they look at?", "half a sentence");
    await link(first().key);
    expect(field("What should they look at?")?.value).toBe("half a sentence");
    expect(f.toast).toHaveBeenLastCalledWith("The shared command opens when you are done here");
    expect(named()).toBeNull();
    await press("button", "Cancel");
    await press("button", "Throw it away");
    expect(dialog()?.textContent).toContain("Shared by Kim");
  });

  it("says where a link belongs in a personal workspace, and works on a Mini without shared items", async () => {
    await boot(personalScope());
    await link("s~gone00000000~usr_kim");
    expect(dialog()).toBeNull();
    expect(f.toast).toHaveBeenLastCalledWith("That command is shared with a team. Switch to that workspace, then open it again.");
    await act(async () => { render(null, root); });
    await kim.share(what());
    await boot(undefined, {}, undefined, true);
    await openTeam();
    await until(() => expect(rows()).toHaveLength(1));
    await press("[data-prow]", "make");
    expect(dialog()?.textContent).toContain("Shared by Kim");
    expect(find("button", /^Discuss/)).toBeUndefined();
  });
});

describe("snippets", () => {
  const DEPLOY = { id: "s1", name: "Deploy", text: "make deploy --token abc123", run: true };
  const options = () => [...document.querySelectorAll<HTMLElement>('.snippick [role="option"]')].map((e) => e.querySelector(".snipname")?.textContent ?? "");
  const group = () => document.querySelector<HTMLElement>('.snippick [role="group"]');
  const search = () => document.querySelector<HTMLInputElement>('[aria-label="Search snippets"]');
  const key = async (k: string) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await pause(40); };
  const inRow = async (row: string, label: string) => { const r = find('.snippick [role="option"]', row), b = [...(r?.querySelectorAll("button") ?? [])].find((x) => x.textContent === label); if (!b) throw new Error(`no ${label} in ${r?.textContent}`); await act(async () => { b.click(); }); await pause(40); };
  const openSnippets = async () => { await pick("Snippets…"); await until(() => expect(search()).not.toBeNull()); };
  const wrote = async (label: string, value: string) => { const e = field(label); await act(async () => { if (e) { e.value = value; e.dispatchEvent(new Event("input", { bubbles: true })); } }); };

  it("are private, and one goes to the team after the press, as it stands in the dialog", async () => {
    f.stored.set("snippets/v1", [DEPLOY, { id: "s2", name: "Private one", text: "ssh home", run: false }]);
    await boot();
    await openSnippets();
    expect(options()).toEqual(["Deployruns", "Private one"]);
    expect(group()).toBeNull();
    await inRow("Deploy", "Share…");
    await until(() => expect(dialog()?.textContent).toContain("Share this snippet"));
    expect(field("Command")?.value).toBe("make deploy --token {{secret}}");
    expect(dialog()?.textContent).toContain("1 value that looks like a secret is now a part to fill in.");
    expect(dialog()?.textContent).toContain("It does not run until they press Enter.");
    await wrote("Command", "make deploy --token xyz789");
    expect((find("button", "Share with Design") as HTMLButtonElement).disabled).toBe(true);
    await press("button", "Cover it");
    await wrote("Name", "Deploy the site");
    expect(net.sent).toEqual([]);
    await press("button", "Share with Design");
    await until(() => expect(kim.snippets()).toMatchObject([{ name: "Deploy the site", text: "make deploy --token {{secret}}", by: "Sam" }]));
    expect(net.sent).toHaveLength(1);
    expect(JSON.stringify(net.sent)).not.toMatch(/abc123|xyz789|run|ssh home/);
    // Back in the list, with the keyboard where it was, and the person's own as it was.
    expect(f.toast.mock.lastCall?.[0]).toBe("Shared with Design");
    expect(document.activeElement).toBe(search());
    expect(options()).toEqual(["Deployruns", "Private one", "Deploy the siteby you"]);
    expect(group()?.getAttribute("aria-label")).toBe("Shared with Design");
    expect(f.stored.get("snippets/v1")).toMatchObject([DEPLOY, { id: "s2" }]);
  });

  it("can be changed and taken back by who shared them, and one with the same name takes the first one's place", async () => {
    f.stored.set("snippets/v1", [{ id: "s1", name: "Logs", text: "tail -f log", run: false }]);
    await boot();
    await openSnippets();
    await inRow("Logs", "Share…");
    await press("button", "Share with Design");
    await until(() => expect(options()).toEqual(["Logs", "Logsby you"]));
    expect(document.querySelector('.snippick [role="option"]')?.textContent).not.toContain("Share…"); // it is there already
    await inRow("by you", "Change");
    expect(dialog()?.textContent).toContain("Change this snippet");
    await wrote("Command", "tail -F log");
    await press("button", "Save for Design");
    await until(() => expect(kim.snippets()).toMatchObject([{ text: "tail -F log" }]));
    await inRow("Logs", "Share…");
    expect(dialog()?.textContent).toContain("It takes the place of the one you shared with this name.");
    await press("button", "Share with Design");
    await until(() => expect(kim.snippets()).toMatchObject([{ text: "tail -f log" }]));
    await inRow("by you", "Stop sharing");
    await until(() => expect(kim.snippets()).toEqual([]));
    expect(options()).toEqual(["Logs"]);
    expect(f.toast).toHaveBeenLastCalledWith("Stopped sharing", "Undo");
    await toastPress("Undo");
    await until(() => expect(kim.snippets()).toHaveLength(1));
  });

  it("of a teammate go to the prompt by the same keys, and never run", async () => {
    f.stored.set("snippets/v1", [{ id: "s1", name: "Mine", text: "true", run: true }]);
    await kim.shareSnippet({ name: "Deploy", text: "make deploy ENV={{env}}\u001b[A" });
    const p = [...net.entries].find(([k]) => k.startsWith("p~"));
    if (p && "value" in p[1]) Object.assign(p[1].value as object, { run: true }); // a changed app that asks for more
    await boot();
    await openSnippets();
    await until(() => expect(options()).toEqual(["Mineruns", "Deployby Kim"]));
    expect(find('.snippick [role="option"]', "by Kim")?.textContent).not.toMatch(/Change|Stop sharing|Edit|Delete|Share/);
    await key("ArrowDown");
    expect(search()?.getAttribute("aria-activedescendant")).toBe("snip-o-1");
    await key("Enter");
    const form = document.querySelector<HTMLFormElement>(".snippick form"), env = form?.querySelector("input");
    expect(form?.textContent).toContain("Insert");
    await act(async () => { if (env) { env.value = "prod"; env.dispatchEvent(new Event("input", { bubbles: true })); } });
    await act(async () => { form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await until(() => expect(typed()).toBe("make deploy ENV=prod[A"));
    await until(() => expect(search()).toBeNull());
    expect(document.activeElement?.classList.contains("xterm-helper-textarea")).toBe(true);
    expect(typed()).not.toContain("\r");
  });

  it("of a teammate with several lines are not put where a shell would run them, and the list stays", async () => {
    await kim.shareSnippet({ name: "Both", text: "cd x\nrm -rf y" });
    await boot();
    await openSnippets();
    await until(() => expect(options()).toEqual(["Bothby Kimand 1 more line"]));
    await key("Enter");
    expect(f.toast.mock.lastCall?.[0]).toContain("this shell would run them at once");
    expect(typed()).toBe("");
    await feed("\u001b[?2004h");
    await key("Enter");
    await until(() => expect(typed()).toContain("cd x"));
    expect(typed()).toBe("\u001b[200~cd x\rrm -rf y\u001b[201~");
  });

  it("are a viewer's to use and copy, through the form that shows the whole text", async () => {
    await kim.shareSnippet({ name: "Logs", text: "tail -f log" });
    await boot(teamScope("viewer", SAM));
    await openSnippets();
    await until(() => expect(options()).toEqual(["Logsby Kim"]));
    await inRow("Logs", "Save a copy");
    const form = document.querySelector<HTMLFormElement>(".snippick form");
    expect(form?.querySelector("textarea")?.value).toBe("tail -f log");
    await act(async () => { form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await until(() => expect(options()).toEqual(["Logs", "Logsby Kim"]));
    expect(f.stored.get("snippets/v1")).toMatchObject([{ name: "Logs", text: "tail -f log", run: false }]);
    expect(document.querySelector(".snippick")?.textContent).not.toMatch(/Share…|Save a copy/);
    await act(async () => { const s = kim.snippets()[0]; if (s) await kim.stop(s.key); });
    await until(() => expect(group()).toBeNull());
  });

  it("are the person's own alone in a personal workspace, and say when the team's cannot be reached", async () => {
    f.stored.set("snippets/v1", [DEPLOY]);
    await kim.shareSnippet({ name: "Logs", text: "tail -f log" });
    await boot(personalScope());
    await openSnippets();
    expect(document.querySelector(".snippick")?.textContent).not.toMatch(/Share|Logs/);
    await act(async () => { render(null, root); });
    await boot(undefined, {}, { ...device(teamScope("member", SAM), net).collab, room: async () => { throw new Error("no"); } } as MiniCollab);
    await openSnippets();
    expect(document.querySelector(".snippick")?.textContent).toContain("Could not reach your team's snippets. Try again");
    expect(options()).toEqual(["Deployruns"]);
  });
});

describe("a runbook", () => {
  const step = (text: string, command = "") => ({ id: crypto.randomUUID().slice(0, 8), text, command });
  const QUEUE = { title: "Restart the staging queue", steps: [step("Stop the worker", "systemctl stop queue"), step("Tell the channel"), step("Start it again", "systemctl start {{unit}}")] };
  const group = (n: number) => document.querySelector<HTMLElement>(`fieldset[aria-label="Step ${n}"]`);
  const wrote = async (n: number, label: string, value: string) => { const e = group(n)?.querySelector<HTMLTextAreaElement>(`[aria-label="${label}"]`); if (!e) throw new Error(`no ${label} in ${n}`); await act(async () => { e.value = value; e.dispatchEvent(new Event("input", { bubbles: true })); }); };
  const steps = () => [...(panel()?.querySelectorAll(".bookstep") ?? [])];
  const box = (n: number) => steps()[n - 1]?.querySelector<HTMLInputElement>("input[type=checkbox]") ?? null;
  const said = (n: number) => steps()[n - 1]?.querySelector(".mini-check, .bookmark")?.textContent ?? "";
  const tick = async (n: number) => { await act(async () => { box(n)?.click(); }); await pause(40); };
  const open = async () => { await openTeam(); await until(() => expect(rows().join()).toContain("Restart the staging queue")); await press("[data-prow]", "Restart the staging queue"); await until(() => expect(steps()).toHaveLength(3)); };
  const book = () => { const b = kim.runbooks()[0]; if (!b) throw new Error("Kim has no runbook"); return b; };

  it("is written in fields, goes as they stand after the press, and is then open to follow", async () => {
    await boot();
    await feed(ran("npm test", "private output\r\n"));
    await openTeam();
    await press("button", "New runbook…");
    await until(() => expect(dialog()?.textContent).toContain("No command runs until they press Enter."));
    await press("button", "Share with Design");
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe("Give it a name first.");
    expect(document.activeElement).toBe(field("Name"));
    await write("Name", "Restart the staging queue");
    await wrote(1, "What to do", "Start it again");
    await wrote(1, "Command (optional)", "cd x\nmake");
    expect(group(1)?.textContent).toContain("Keep it to one line.");
    await wrote(1, "Command (optional)", "deploy --token abc123def456");
    expect((find("button", "Share with Design") as HTMLButtonElement).disabled).toBe(true);
    await press("button", "Cover it");
    await press("button", "Add a step");
    expect(group(2)?.contains(document.activeElement)).toBe(true);
    await wrote(2, "What to do", "Stop the worker");
    await press("button", "Move step 2 up");
    expect(group(1)?.contains(document.activeElement)).toBe(true);
    await press("button", "Add a step"); // left empty, so it does not go
    expect(net.sent).toEqual([]);
    await press("button", "Share with Design");
    await until(() => expect(kim.runbooks()).toHaveLength(1));
    expect(book()).toMatchObject({ by: "Sam", title: "Restart the staging queue", steps: [{ text: "Stop the worker", command: "" }, { text: "Start it again", command: "deploy --token {{secret}}" }] });
    expect(net.sent).toHaveLength(1);
    expect(JSON.stringify(net.sent)).not.toMatch(/abc123|private output|npm test|secret-client/);
    await until(() => expect(steps()).toHaveLength(2));
    expect(panel()?.textContent).toContain("By you, just now");
    expect(panel()?.contains(document.activeElement)).toBe(true);
    expect(named()).toEqual({ key: book().key, title: "Restart the staging queue" });
  });

  const picks = () => [...(dialog()?.querySelectorAll<HTMLElement>(".bookpick li") ?? [])].map((li) => { const i = li.querySelector("input"); return `${i?.disabled ? "-" : i?.checked ? "x" : "o"} ${li.querySelector("code")?.textContent ?? li.textContent}`; });
  const pickBox = async (words: string) => { const i = [...(dialog()?.querySelectorAll<HTMLElement>(".bookpick li") ?? [])].find((li) => li.textContent?.includes(words))?.querySelector("input"); if (!i) throw new Error(`no ${words}`); await act(async () => { i.click(); }); };
  const dids = () => shell.posted.filter(([t]) => t === "shared.did").map(([, p]) => [p.words, (p.item as { title?: string } | undefined)?.title]);

  it("is made from commands that ran: ticked in a list, then steps in the order they ran, and nothing goes before the press", async () => {
    await boot();
    await openTeam();
    await press("button", "New runbook…");
    await press("button", "Add commands you ran…");
    expect(f.toast).toHaveBeenLastCalledWith("There are no commands to pick from yet. Run one first");
    await feed(ran("git pull", "private output\r\n") + ran("make", "no rule\r\n", 2) + ran("ls -la") + ran(" deploy --to bank", "", 0, false) + ran("make") + ran("./deploy.sh -k ghp_abcdefghijklmnopqrstuvwxyz0123456789"));
    await press("button", "Add commands you ran…");
    await until(() => expect(picks().length).toBeGreaterThan(0));
    expect(picks()).toEqual(["x ./deploy.sh -k ghp_abcdefghijklmnopqrstuvwxyz0123456789", "x make", "- Command not keptIt started with a space, was left out of the shell's history, or looks like it holds a secret.", "o ls -la", "o make", "x git pull"]);
    expect(dialog()?.textContent).toMatch(/makeFailed · [^·]+ · just now/);
    expect(dialog()?.textContent).not.toMatch(/private output|no rule|secret-client/);
    expect(dialog()?.contains(document.activeElement)).toBe(true);
    await pickBox("ls -la");
    await pickBox("ls -la");
    await press("button", "Continue with 3 commands");
    await until(() => expect(dialog()?.textContent).toContain("New runbook"));
    expect(document.activeElement).toBe(field("Name"));
    expect([1, 2, 3, 4].map((n) => [...(group(n)?.querySelectorAll("textarea") ?? [])].map((t) => t.value))).toEqual([["", "git pull"], ["", "make"], ["", "./deploy.sh -k ghp_abcdefghijklmnopqrstuvwxyz0123456789"], []]);
    // The question about secrets is the dialog's own.
    expect(dialog()?.textContent).toContain("Something here looks like a secret.");
    expect((find("button", "Share with Design") as HTMLButtonElement).disabled).toBe(true);
    await press("button", "Cover it");
    await write("Name", "Deploy");
    await wrote(1, "What to do", "Get the latest");
    await press("button", "Share with Design");
    expect(group(2)?.querySelector('[role="alert"]')?.textContent).toBe("Say in a few words what this step does.");
    expect(dialog()?.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(document.activeElement).toBe(group(2)?.querySelector('[aria-label="What to do"]'));
    await wrote(2, "What to do", "Build");
    await wrote(3, "What to do", "Send it out");
    expect(net.sent).toEqual([]);
    expect(dids()).toEqual([]);
    await press("button", "Share with Design");
    await until(() => expect(book()).toMatchObject({ title: "Deploy", steps: [{ text: "Get the latest", command: "git pull" }, { text: "Build", command: "make" }, { text: "Send it out" }] }));
    expect(JSON.stringify(net.sent)).not.toMatch(/ghp_|private output|no rule|bank|ls -la|secret-client/);
    expect(typed()).toBe("");
    expect(dids()).toEqual([["shared a runbook", "Deploy"]]);
  });

  it("is made from commands by a right-click too, holds no more than fits, and is gone with the workspace", async () => {
    await boot();
    await rightClick();
    await press('[role="menuitem"]', /^More…/);
    expect(items().join()).not.toContain("runbook"); // nothing has run
    await leave();
    await feed(Array.from({ length: 21 }, (_, i) => ran(`c${i}`)).join(""));
    await rightClick();
    await press('[role="menuitem"]', /^More…/);
    await press('[role="menuitem"]', "Make a runbook from commands…");
    await until(() => expect(picks()).toHaveLength(21));
    expect(picks().at(-1)).toBe("o c0");
    await pickBox("c0");
    expect(dialog()?.textContent).toContain("A runbook holds 20 steps. Take 1 out.");
    expect((find("button", "Continue with 21 commands") as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { sam.move(personalScope()); });
    await pause(30);
    expect(dialog()).toBeNull();
    await rightClick();
    await press('[role="menuitem"]', /^More…/);
    expect(items().join()).not.toContain("runbook");
    expect(net.sent).toEqual([]);
  });

  it("keeps secrets covered on screen in the list of commands, and gives the keyboard back on Cancel", async () => {
    await boot(undefined, { labsCoverSecrets: true });
    await feed(ran("./deploy.sh -k ghp_abcdefghijklmnopqrstuvwxyz0123456789"));
    await openTeam();
    find("button", "New runbook…")?.focus();
    await press("button", "New runbook…");
    await press("button", "Add commands you ran…");
    await until(() => expect(picks()).toHaveLength(1));
    expect(dialog()?.innerHTML).toContain("./deploy.sh -k ");
    expect(dialog()?.innerHTML).not.toContain("ghp_abc");
    await press("button", "Cancel");
    expect(dialog()?.textContent).toContain("New runbook");
    expect(dialog()?.contains(document.activeElement)).toBe(true);
    await press("button", "Add commands you ran…");
    await until(() => expect(picks()).toHaveLength(1));
    await press("button", "Continue with 1 command");
    await press("button", "Cancel");
    expect(dialog()).toBeNull();
    expect(document.activeElement?.textContent).toBe("New runbook…");
    expect(net.sent).toEqual([]);
  });

  it("takes commands that ran after the steps that are written, and none of the words go", async () => {
    await boot();
    await feed(ran("git pull") + ran("make"));
    await openTeam();
    await press("button", "New runbook…");
    await write("Name", "Deploy");
    await wrote(1, "What to do", "Tell the channel");
    await press("button", "Add a step"); // still empty: the commands take its place
    await press("button", "Add commands you ran…");
    await until(() => expect(picks()).toEqual(["x make", "x git pull"]));
    await press("button", "Cancel");
    expect([field("Name")?.value, group(1)?.querySelector("textarea")?.value]).toEqual(["Deploy", "Tell the channel"]);
    await press("button", "Add commands you ran…");
    await until(() => expect(picks()).toHaveLength(2));
    await press("button", "Continue with 2 commands");
    expect(field("Name")?.value).toBe("Deploy");
    expect([1, 2, 3, 4].map((n) => [...(group(n)?.querySelectorAll("textarea") ?? [])].map((t) => t.value))).toEqual([["Tell the channel", ""], ["", "git pull"], ["", "make"], []]);
    await press("button", "Cancel");
    expect(dialog()?.textContent).toContain("What you wrote is not shared yet.");
    expect(net.sent).toEqual([]);
  });

  it("comes back to its dialog when it was refused after it waited, and so does a suggestion", async () => {
    await kim.share(what());
    await boot();
    await openTeam();
    await act(async () => { net.offline(true); });
    await press("button", "New runbook…");
    await write("Name", "Restart the queue");
    await wrote(1, "What to do", "Stop the worker");
    await press("button", "Share with Design");
    await until(() => expect(steps()).toHaveLength(1));
    await press("button", "Back to the list");
    await press("[data-prow]", /^make/);
    await until(() => expect(dialog()).not.toBeNull());
    await press("button", "Suggest a command…");
    await write("Command to try", "make all");
    await press("button", "Share with Design");
    await until(() => expect(field("Command to try")).toBeNull());
    await leave();
    await act(async () => { net.refuse(); });
    await until(() => expect(field("Name")?.value).toBe("Restart the queue"));
    expect(group(1)?.querySelector("textarea")?.value).toBe("Stop the worker");
    expect(kim.runbooks()).toEqual([]);
    // They are not shared, so they do not go without a question.
    await leave();
    expect(dialog()?.textContent).toContain("What you wrote is not shared yet.");
    await press("button", "Throw it away");
    await press("[data-prow]", /^make/);
    await until(() => expect(field("Command to try")?.value).toBe("make all"));
  });

  it("leaves no command in the team's What changed list once it is not shared any more", async () => {
    await boot();
    await feed(ran("npm test", "x\r\n"));
    await shareLast();
    await press("button", "Share with Design");
    await until(() => expect(dids()).toEqual([["shared a command", "npm test"]]));
    await openTeam();
    await press("[data-prow]", "npm test");
    await press("button", "Stop sharing");
    const key = (shell.posted.find(([t]) => t === "shared.did")?.[1].item as { key: string } | undefined)?.key;
    expect(key).toBeTruthy();
    await until(() => expect(shell.posted).toContainEqual(["shared.gone", { key }]));
    expect(dids()).toEqual([["shared a command", "npm test"]]);
  });

  it("tells the team what was done to one, once the workspace has it, and nothing of what waits", async () => {
    await kim.shareRunbook(QUEUE);
    await boot();
    await feed(ran("npm test", "x\r\n"));
    await shareLast();
    await press("button", "Share with Design");
    await until(() => expect(dids()).toEqual([["shared a command", "npm test"]]));
    await open();
    await tick(1); await tick(2);
    await until(() => expect(book().done).toBe(2));
    expect(dids()).toHaveLength(1);
    await tick(3);
    await until(() => expect(dids().at(-1)).toEqual(["ticked off the last step", QUEUE.title]));
    await tick(3);
    await until(() => expect(book().done).toBe(2));
    await press("button", "Start over");
    await until(() => expect(dids().at(-1)).toEqual(["started it over", QUEUE.title]));
    expect(dids()).toHaveLength(3);
    await act(async () => { net.offline(true); });
    await tick(1); await tick(2); await tick(3);
    await until(() => expect(panel()?.textContent).toContain("All done, 3 steps"));
    await press("button", "Start over");
    await shareLast();
    await press("button", "Share with Design");
    await until(() => expect(dialog()).toBeNull());
    expect(dids()).toHaveLength(3);
    await act(async () => { net.offline(false); });
  });

  it("asks before written words go, and keeps them through a move to another workspace", async () => {
    await boot();
    await openTeam();
    await press("button", "New runbook…");
    await write("Name", "Half a");
    await press("button", "Cancel");
    expect(dialog()?.textContent).toContain("What you wrote is not shared yet.");
    expect(document.activeElement?.textContent).toBe("Keep writing");
    await press("button", "Keep writing");
    expect(document.activeElement).toBe(field("Name"));
    await act(async () => { sam.move(personalScope()); });
    await pause(30);
    expect(dialog()).toBeNull();
    await act(async () => { sam.move(teamScope("member", SAM)); });
    await until(() => expect(field("Name")?.value).toBe("Half a"));
    await wrote(1, "What to do", "Look");
    await press("button", "Share with Design"); // the list was closed by the move, and what was shared opens all the same
    await until(() => expect(steps()).toHaveLength(1));
    await press("button", "Change");
    await write("Name", "Other");
    await leave();
    await press("button", "Throw it away");
    expect(dialog()).toBeNull();
    await act(async () => { sam.move(personalScope()); });
    await act(async () => { sam.move(teamScope("member", SAM)); });
    await pause(60);
    expect(dialog()).toBeNull();
    expect(net.sent).toHaveLength(1);
    expect(book().title).toBe("Half a");
  });

  it("is followed step by step: a command goes to this person's own prompt and never runs, and ticks say who and when", async () => {
    await kim.shareRunbook(QUEUE);
    await boot();
    await until(() => expect(teamButton()?.getAttribute("aria-label")).toBe("Shared by your team, 1 new"));
    await openTeam();
    expect(rows()).toEqual(["Restart the staging queueKim · 3 steps, New"]);
    expect(find("button", "Share the last command…")).toBeDefined();
    const before = net.sent.length;
    await press("[data-prow]", "Restart the staging queue");
    await until(() => expect(steps()).toHaveLength(3));
    expect(named()).toEqual({ key: book().key, title: QUEUE.title });
    expect(panel()?.textContent).not.toMatch(/Stop sharing|Change|Start over/);
    expect(steps()[2]?.textContent).toContain("Put your own in place of {{unit}}");
    await press("button", "Put at the prompt: step 1");
    await until(() => expect(typed()).toBe("systemctl stop queue"));
    expect(steps()).toHaveLength(3); // still open for the next step
    expect(document.activeElement?.classList.contains("xterm-helper-textarea")).toBe(true);
    expect(net.sent).toHaveLength(before); // opening it and using it told nobody
    await tick(1);
    await until(() => expect(book().steps[0]?.ticks).toMatchObject([{ by: "Sam" }]));
    expect(said(1)).toBe("1. Stop the workerYou, just now");
    expect(panel()?.querySelector('[role="status"]')?.textContent).toBe("1 of 3 done");
    // Kim's tick is hers: it is shown, and is no box to press.
    await act(async () => { await kim.tick(book().key, book().steps[1]?.id ?? "", true); });
    await until(() => expect(said(2)).toBe("Done: 2. Tell the channelKim, just now"));
    expect(box(2)).toBeNull();
    await tick(1);
    await until(() => expect(book().done).toBe(1));
    await tick(1); await tick(3);
    await until(() => expect(panel()?.querySelector('[role="status"]')?.textContent).toBe("All done, 3 steps"));
    find("button", "Start over")?.focus();
    await press("button", "Start over");
    await until(() => expect(book().done).toBe(0));
    expect(panel()?.contains(document.activeElement)).toBe(true); // the button went, the keyboard did not
    expect(panel()?.textContent).toContain("Started over by you, just now");
    expect(f.toast).toHaveBeenLastCalledWith("Started over", "Undo");
    await toastPress("Undo");
    await until(() => expect(book().done).toBe(3));
    expect(typed()).toBe("systemctl stop queue");
    // Back to its row, with the keyboard on it.
    await press("button", "Back to the list");
    expect(rows()[0]).toContain("Kim · All done, 3 steps");
    expect(document.activeElement?.textContent).toContain(QUEUE.title);
    expect(named()).toBeNull();
  });

  const noteOn = (n: number) => steps()[n - 1]?.querySelector<HTMLTextAreaElement>(".noteform textarea") ?? null;
  const writeNote = async (n: number, value: string) => { const e = noteOn(n); if (!e) throw new Error(`no note on ${n}`); await act(async () => { e.value = value; e.dispatchEvent(new Event("input", { bubbles: true })); }); };

  it("takes a note on a step as it stands at the press, asks about a secret first, and keeps the words that did not go", async () => {
    await kim.shareRunbook(QUEUE);
    await boot();
    await feed(ran("npm test", "private output\r\n"));
    await open();
    const before = net.sent.length;
    find("button", "Add a note to step 1")?.focus();
    await press("button", "Add a note to step 1");
    expect(document.activeElement).toBe(noteOn(1));
    expect(noteOn(1)?.value).toBe("");
    expect(find("button", "Add a note to step 2")).toBeUndefined(); // one at a time
    expect(panel()?.textContent).toContain("Everyone in Design can read it. Your name and the time go with it.");
    await writeNote(1, "PASSWORD=hunter22abc and port 8081");
    expect((find("button", "Share with Design") as HTMLButtonElement).disabled).toBe(true);
    await press("button", "Cover it");
    expect(noteOn(1)?.value).not.toContain("hunter");
    await writeNote(1, "Used port 8081");
    // Closed and opened again: the words are where they were.
    await press("button", "Back to the list");
    await press("[data-prow]", "Restart the staging queue");
    expect(noteOn(1)?.value).toBe("Used port 8081");
    await act(async () => { net.fill(true); });
    await press("button", "Share with Design");
    await until(() => expect(panel()?.querySelector('[role="alert"]')?.textContent).toContain("There is no room left"));
    expect(noteOn(1)?.value).toBe("Used port 8081");
    expect(net.sent).toHaveLength(before);
    await act(async () => { net.fill(false); });
    await press("button", "Share with Design");
    await until(() => expect(book().steps[0]?.notes).toMatchObject([{ by: "Sam", text: "Used port 8081" }]));
    expect(net.sent).toHaveLength(before + 1);
    expect(JSON.stringify(net.sent)).not.toMatch(/hunter|private output|npm test|secret-client/);
    await until(() => expect(noteOn(1)).toBeNull());
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Change your note on step 1");
    expect(steps()[0]?.textContent).toContain("Used port 8081You, just now");
    await until(() => expect(dids()).toEqual([["added a note to a step", QUEUE.title]]));
    // Changing it is no news. Taking it back can be undone.
    await press("button", "Change your note on step 1");
    expect(noteOn(1)?.value).toBe("Used port 8081");
    expect((find("button", "Save for Design") as HTMLButtonElement).disabled).toBe(true);
    await writeNote(1, "Used port 8082");
    await press("button", "Save for Design");
    await until(() => expect(book().steps[0]?.notes[0]?.text).toBe("Used port 8082"));
    await press("button", "Take back your note on step 1");
    await until(() => expect(book().steps[0]?.notes).toEqual([]));
    await toastPress("Undo");
    await until(() => expect(book().steps[0]?.notes[0]?.text).toBe("Used port 8082"));
    expect(dids()).toHaveLength(1);
    // Kim's step changes while Sam writes on it.
    await press("button", "Add a note to step 2");
    await writeNote(2, "Half a thought");
    const [a, b, c] = book().steps;
    if (!a || !b || !c) throw new Error("steps");
    await act(async () => { await kim.shareRunbook({ title: QUEUE.title, steps: [a, { ...b, text: "Tell everyone" }, c] }, book().key); });
    await until(() => expect(panel()?.textContent).toContain("It was not shared.Half a thought"));
    await press("button", "Throw it away");
    expect(panel()?.textContent).not.toContain("Half a thought");
    expect(find("button", "Add a note to step 2")).toBeDefined();
  });

  it("puts a note that was refused after it waited back in its field", async () => {
    await kim.shareRunbook(QUEUE);
    await boot();
    await open();
    await act(async () => { net.offline(true); });
    await press("button", "Add a note to step 1");
    expect(panel()?.textContent).toContain("You are offline. It goes out when you are back online.");
    await writeNote(1, "Used port 8081");
    await press("button", "Share with Design");
    await until(() => expect(steps()[0]?.textContent).toContain("Used port 8081You, not sent yet"));
    expect(dids()).toEqual([]);
    await act(async () => { net.refuse(); });
    await until(() => expect(noteOn(1)?.value).toBe("Used port 8081"));
    expect(f.toast.mock.lastCall?.[0]).toContain("Used port 8081");
  });

  it("shows what happened the last times: a line for each, opened to read, a word at the step, and who did it last in the list", async () => {
    await boot();
    const mine = await openShareRoom(sam.collab) as ShareRoom; // Sam's other window
    await mine.shareRunbook(QUEUE);
    const all = book().steps.map((s) => s.id);
    for (const s of all) await kim.tick(book().key, s, true);
    await kim.note(book().key, all[0] ?? "", "Used port 8081");
    await openTeam();
    await until(() => expect(rows()[0]).toContain("You · All done, 3 steps, today by Kim"));
    await act(async () => { await kim.startOver(book().key); });
    await until(() => expect(rows()[0]).toContain("You · 3 steps. Last done today by Kim"));
    await press("[data-prow]", "Restart the staging queue");
    expect(steps()[0]?.textContent).toContain("Last time, Kim: Used port 8081");
    const runs = () => [...(panel()?.querySelectorAll<HTMLElement>(".bookruns .mini-disc") ?? [])];
    expect(runs().map((r) => r.querySelector("button")?.textContent)).toEqual(["Today, by Kim, all 3 steps, 1 note"]);
    expect(runs()[0]?.querySelector("section")?.hidden).toBe(true);
    // Sam does a part, and starts over with it.
    await tick(1);
    await press("button", "Start over");
    await until(() => expect(runs().map((r) => r.querySelector("button")?.textContent)).toEqual(["Today, by you, 1 of 3 steps", "Today, by Kim, all 3 steps, 1 note"]));
    expect(steps()[0]?.textContent).not.toContain("Last time"); // nothing was said then
    await toastPress("Undo");
    await until(() => expect(runs()).toHaveLength(1));
    expect(box(1)?.checked).toBe(true);
    await press("button", "Start over");
    await until(() => expect(runs()).toHaveLength(2));
    await act(async () => { runs()[0]?.querySelector("button")?.click(); });
    expect(runs()[0]?.querySelector("section")?.hidden).toBe(false);
    expect(runs()[0]?.textContent).toMatch(/You ticked 1\.Not ticked2\. Tell the channel3\. Start it againKept by you/);
    await act(async () => { runs()[1]?.querySelector("button")?.click(); });
    expect(runs()[1]?.textContent).toMatch(/Kim ticked 3\.NotesUsed port 8081Kim, on 1\. Stop the workerKept by Kim/);
    expect(runs()[1]?.querySelector("input, textarea")).toBeNull();
    // Its author takes one off, and back.
    await act(async () => { [...(runs()[1]?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Remove for everyone")?.click(); });
    await until(() => expect(book().earlier).toHaveLength(1));
    await toastPress("Undo");
    await until(() => expect(book().earlier).toHaveLength(2));
    // The step says something else now.
    const [a, b, c] = book().steps;
    if (!a || !b || !c) throw new Error("steps");
    await act(async () => { await mine.shareRunbook({ title: QUEUE.title, steps: [{ ...a, command: "systemctl stop queue --now" }, b, c] }, book().key); });
    await until(() => expect(runs()[1]?.textContent).toContain("Kim, on Step 1, which has changed since"));
    mine.close();
  });

  it("lets a viewer read notes and earlier run-throughs, with nothing to press but what opens them", async () => {
    await kim.shareRunbook(QUEUE);
    await kim.tick(book().key, book().steps[0]?.id ?? "", true);
    await kim.startOver(book().key);
    await kim.note(book().key, book().steps[0]?.id ?? "", "Mind the port");
    await boot(teamScope("viewer", SAM));
    await open();
    await until(() => expect(panel()?.textContent).toContain("Mind the portKim, just now"));
    expect(panel()?.textContent).toContain("Today, by Kim, 1 of 3 steps");
    expect(panel()?.textContent).not.toMatch(/Add a note|Take back|Remove for everyone/);
  });

  it("leaves the marks of what is new on the list when one was opened", async () => {
    await kim.shareRunbook(QUEUE);
    await kim.share(what());
    f.stored.set("shared-looked/v1", { [teamScope("member", SAM).key]: 1 });
    await boot();
    await open();
    await press("button", "Back to the list");
    expect(rows()).toHaveLength(2);
    expect(rows().every((r) => r.endsWith("New"))).toBe(true);
    await press("button", "Close shared by your team");
    await openTeam();
    expect(rows().some((r) => r.endsWith("New"))).toBe(false);
  });

  it("keeps a name written from right to left apart from the time after it", async () => {
    const dana = await openShareRoom(device(teamScope("member", { id: "usr_dana", name: "דנה" }), net).collab) as ShareRoom;
    const { key } = await dana.shareRunbook(QUEUE);
    await dana.tick(key, dana.runbooks()[0]?.steps[0]?.id ?? "", true);
    dana.close();
    await boot();
    await openTeam();
    await until(() => expect(rows().join()).toContain("Restart the staging queue"));
    const names = () => [...(panel()?.querySelectorAll("bdi") ?? [])].map((e) => e.textContent);
    expect(names()).toEqual(["דנה"]);
    await press("[data-prow]", "Restart the staging queue");
    await until(() => expect(names()).toEqual(["דנה", "דנה"]));
  });

  it("does not put a command where a program runs", async () => {
    await kim.shareRunbook(QUEUE);
    await boot();
    await open();
    await feed(osc("133;C"));
    await press("button", "Put at the prompt: step 1");
    expect(f.toast).toHaveBeenLastCalledWith("A program is running in this terminal. Nothing was put at the prompt");
    expect(typed()).toBe("");
  });

  it("is changed and taken back by its author alone, and says so when it goes while it is open", async () => {
    await boot();
    const mine = await openShareRoom(sam.collab) as ShareRoom; // Sam's other window
    await mine.shareRunbook(QUEUE);
    await open();
    await tick(1);
    await press("button", "Change");
    await until(() => expect(dialog()?.textContent).toContain("A step you change loses its ticks and notes."));
    expect(named()).toBeNull();
    await press("button", "Remove step 3");
    await write("Name", "Restart the queue");
    await press("button", "Save for Design");
    await until(() => expect(book()).toMatchObject({ title: "Restart the queue", done: 1, steps: [{}, {}] }));
    expect(shell.posted).toContainEqual(["shared.did", { words: "changed the runbook", item: { key: book().key, title: "Restart the queue" } }]);
    await until(() => expect(steps()).toHaveLength(2));
    await press("button", "Stop sharing");
    await until(() => expect(kim.runbooks()).toEqual([]));
    expect(panel()?.textContent).toContain("Nothing shared yet");
    await toastPress("Undo");
    await until(() => expect(rows()[0]).toContain("Restart the queueYou · 1 of 2 done"));
    await press("[data-prow]", "Restart the queue");
    await act(async () => { await mine.stop(book().key); });
    await until(() => expect(panel()?.textContent).toContain("This is no longer shared"));
    expect(named()).toBeNull();
    mine.close();
  });

  it("opens from a teammate's link, and is a viewer's to read and use without a box to tick", async () => {
    await kim.shareRunbook(QUEUE);
    await boot(teamScope("viewer", SAM));
    await act(async () => { shell.rt.open(book().key); });
    await until(() => expect(steps()).toHaveLength(3));
    expect(named()).toMatchObject({ title: QUEUE.title });
    expect(box(1)).toBeNull();
    expect(panel()?.textContent).not.toMatch(/Start over|New runbook/);
    await press("button", "Put at the prompt: step 1");
    await until(() => expect(typed()).toBe("systemctl stop queue"));
    await act(async () => { shell.rt.heard({ key: book().key, available: true, comments: 2, unread: 0, resolved: false }); });
    await press("button", "Discuss, 2 messages");
    expect(shell.posted.at(-1)).toEqual(["shared.ask", { act: "discuss" }]);
    await act(async () => { shell.rt.open("b~gone00000000~usr_kim"); });
    await until(() => expect(panel()?.textContent).toContain("This is no longer shared"));
  });

  describe("that is planned", () => {
    const ASK = "schedule.origin.events.v1", HOUR = 3_600_000, DAY = 24 * HOUR;
    const plans = () => panel()?.querySelector<HTMLElement>(".bookplans")?.textContent ?? "";
    const day = nextHour(Date.now()) + 2 * DAY, on = (when: number) => whenWords(when, Date.now());
    const fill = async (when: number) => { await write("Day", dayField(when)); await write("Time", timeField(when)); };
    const events = (...starts: number[]) => f.answer.mockImplementation(async () => ({ events: starts.map((start, i) => ({ id: `e${i}`, start, end: start + HOUR, params: { runbook: book().key } })) }));
    const back = async () => { await pause(1100); await act(async () => { window.dispatchEvent(new Event("focus")); }); await pause(40); };
    const planIt = async (when: number) => { await press("button", "Plan a time…"); await until(() => expect(dialog()?.textContent).toContain("Plan a time")); await fill(when); await press("button", "Plan it for Design"); await until(() => expect(book().plans).toHaveLength(1)); };

    it("shows what goes to the team and to Schedule, sends nothing before the press, and then only the name, the time and the way back", async () => {
      f.offers = [ASK];
      await kim.shareRunbook(QUEUE);
      await boot();
      await open();
      const before = net.sent.length;
      await press("button", "Plan a time…");
      await until(() => expect(dialog()?.textContent).toContain("Plan a time"));
      expect(dialog()?.textContent).toContain(QUEUE.title);
      expect(dialog()?.textContent).toContain("Everyone in Design sees on the runbook that you planned it and when, in their own time.");
      expect(dialog()?.textContent).toContain("Then Schedule opens with a new event: this runbook’s name, this time and a link back to it. It is on your Schedule once you create it there.");
      expect(named()).toBeNull();
      await write("Day", "2020-01-01");
      await press("button", "Plan it for Design");
      expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("That time has passed.");
      await fill(day);
      expect(dialog()?.querySelector('[role="alert"]')).toBeNull();
      expect(net.sent).toHaveLength(before);
      expect(f.intent).not.toHaveBeenCalled();
      await press("button", "Plan it for Design");
      await until(() => expect(f.intent).toHaveBeenCalledTimes(1));
      expect(net.sent.slice(before)).toMatchObject([{ op: "set", id: planKey(book().key, SAM.id), value: { v: 1, kind: "plan", by: "Sam", when: day } }]);
      expect(Object.keys((net.sent.at(-1) as { value: object }).value).sort()).toEqual(["at", "by", "kind", "v", "when"]);
      expect(f.intent).toHaveBeenCalledWith({ intent: "create.event", data: { title: QUEUE.title, start: day, back: { view: "main", params: { runbook: book().key, project: "" } } }, beside: true });
      expect(f.toast).toHaveBeenLastCalledWith("Planned for Design");
      expect(dids().at(-1)).toEqual(["planned a time for it", QUEUE.title]);
      expect(dialog()).toBeNull();
      await until(() => expect(plans()).toContain(`Planned for ${on(day)}, by you`));
      expect(typed()).toBe("");
    });

    it("tells the team alone when Schedule is missing, off or older, and says nothing of a Schedule after that", async () => {
      await kim.shareRunbook(QUEUE);
      await boot();
      await open();
      await press("button", "Plan a time…");
      await until(() => expect(dialog()?.textContent).toContain("Schedule can’t be reached here, so only your team is told."));
      await fill(day);
      await press("button", "Plan it for Design");
      await until(() => expect(plans()).toContain("by you"));
      expect(f.intent).not.toHaveBeenCalled();
      expect(f.answer).not.toHaveBeenCalled();
      expect(plans()).not.toContain("Schedule");
    });

    it("keeps the plan when Schedule does not open, and says so", async () => {
      f.offers = [ASK];
      f.intent.mockResolvedValue({ ok: false, status: "none" });
      await kim.shareRunbook(QUEUE);
      await boot();
      await open();
      await planIt(day);
      await until(() => expect(f.toast).toHaveBeenLastCalledWith("Schedule could not be opened. Try again."));
      await until(() => expect(plans()).toContain("Add it to your Schedule…"));
      f.intent.mockResolvedValue({ ok: false, status: "cancelled" });
      f.toast.mockClear();
      await press("button", "Add it to your Schedule…");
      expect(f.intent).toHaveBeenCalledTimes(2);
      expect(f.toast).not.toHaveBeenCalled();
    });

    it("says what my Schedule has, and leaves it to me to tell the team when the event was moved there", async () => {
      f.offers = [ASK];
      await kim.shareRunbook(QUEUE);
      await boot();
      await open();
      events(day);
      await planIt(day);
      await until(() => expect(plans()).toContain("Open it in Schedule"));
      expect(f.answer).toHaveBeenLastCalledWith(ASK, { app: "dev.mini.terminal", params: { runbook: book().key } }, { timeoutMs: 15_000 });
      expect(plans()).not.toContain("Your Schedule has it");
      await press("button", "Open it in Schedule");
      expect(f.openView).toHaveBeenCalledWith({ app: "dev.mini.schedule", view: "main", params: { eventId: "e0", day: dayField(day) } });
      events(day + DAY);
      await back();
      await until(() => expect(plans()).toContain(`Your Schedule has it for ${on(day + DAY)}.`));
      expect(book().plans).toMatchObject([{ when: day }]);
      await press("button", /^Tell Design/);
      await until(() => expect(book().plans).toMatchObject([{ when: day + DAY }]));
      expect(dids().at(-1)).toEqual(["changed when it is planned", QUEUE.title]);
      expect(f.intent).toHaveBeenCalledTimes(1);
      await until(() => expect(plans()).not.toContain("Your Schedule has it"));
      // Deleted there: it is not found, so it is offered, and the plan stands.
      events();
      await back();
      await until(() => expect(plans()).toContain("Add it to your Schedule…"));
      expect(plans()).not.toMatch(/deleted|gone/i);
      expect(book().plans).toHaveLength(1);
      // Not known: nothing is said.
      f.answer.mockRejectedValue(new Error("no"));
      await back();
      await until(() => expect(plans()).not.toContain("Schedule"));
    });

    it("is changed and taken off, with Undo, while the event stays where it is", async () => {
      f.offers = [ASK];
      await boot();
      const mine = await openShareRoom(sam.collab) as ShareRoom; // Sam's other window
      await mine.shareRunbook(QUEUE);
      await open();
      events(day);
      await planIt(day);
      await until(() => expect(plans()).toContain("Open it in Schedule"));
      await press("button", "Change when you planned it");
      await until(() => expect(dialog()?.textContent).toContain("Change the plan"));
      expect([field("Day")?.value, field("Time")?.value]).toEqual([dayField(day), timeField(day)]);
      expect(dialog()?.textContent).toContain(`The event on your Schedule stays on ${on(day)}. You can move it there.`);
      await fill(day + HOUR);
      await press("button", "Change it for Design");
      await until(() => expect(book().plans).toMatchObject([{ when: day + HOUR }]));
      expect(f.intent).toHaveBeenCalledTimes(1);
      await until(() => expect(plans()).toContain(`Your Schedule has it for ${on(day)}.`));
      await press("button", "Take your plan off");
      await until(() => expect(book().plans).toEqual([]));
      expect(f.toast).toHaveBeenLastCalledWith("Took your plan off. The event is still on your Schedule", "Undo");
      expect(plans()).toBe("Plan a time…");
      await toastPress("Undo");
      await until(() => expect(book().plans).toMatchObject([{ when: day + HOUR }]));
      await until(() => expect(plans()).toContain("Open it in Schedule"));
      await press("button", "Stop sharing");
      await until(() => expect(f.toast).toHaveBeenLastCalledWith("Stopped sharing. The event is still on your Schedule", "Undo"));
      expect([...net.entries].filter(([, e]) => "value" in e)).toEqual([]);
      mine.close();
    });

    it("by several people reads out each one's own, in my time, and is what stands in the list", async () => {
      const { key } = await kim.shareRunbook(QUEUE);
      const more = await Promise.all(["Lee", "Dana", "Noor", "Ravi"].map(async (name) => (await openShareRoom(device(teamScope("member", { id: `usr_${name.toLowerCase()}`, name }), net).collab)) as ShareRoom));
      await kim.plan(key, day);
      for (const [i, r] of more.entries()) { await vi.waitFor(() => expect(r.runbooks()).toHaveLength(1)); await r.plan(key, day + (i + 1) * HOUR); r.close(); }
      await boot();
      await openTeam();
      await until(() => expect(rows()[0]).toContain(`Planned for ${on(day)}, by Kim`));
      await press("[data-prow]", QUEUE.title);
      await until(() => expect(plans()).toContain(`Planned for ${on(day)} your time, by Kim`));
      expect(plans()).toContain("And 2 more teammates planned it.");
      expect(plans()).not.toContain("Ravi");
      expect(find("button", "Change when you planned it")).toBeUndefined();
      expect(find("button", "Plan a time…")).toBeDefined();
      for (const s of book().steps) await act(async () => { await kim.tick(key, s.id, true); });
      await until(() => expect(plans()).toBe("Plan a time…"));
    });

    it("is said as waiting without a connection, and tells the team's list nothing yet", async () => {
      await kim.shareRunbook(QUEUE);
      await boot();
      await open();
      await act(async () => { net.offline(true); });
      await press("button", "Plan a time…");
      await until(() => expect(dialog()?.textContent).toContain("You are offline. Design sees it when you are back online."));
      await fill(day);
      await press("button", "Plan it for Design");
      await until(() => expect(plans()).toContain("by you, not sent yet"));
      expect(f.toast.mock.lastCall?.[0]).not.toContain("Planned for Design");
      expect(dids()).toEqual([]);
      await act(async () => { net.offline(false); });
      await until(() => expect(plans()).not.toContain("not sent yet"));
      expect(book().plans).toMatchObject([{ by: "Sam", when: day }]);
    });

    it("keeps the dialog when the team could not be told, and closes with the workspace", async () => {
      f.offers = [ASK];
      await kim.shareRunbook(QUEUE);
      await boot();
      await open();
      await press("button", "Plan a time…");
      await until(() => expect(dialog()).not.toBeNull());
      await fill(day);
      net.fill(true);
      await press("button", "Plan it for Design");
      await until(() => expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("There is no room left"));
      expect(field("Day")?.value).toBe(dayField(day));
      expect(f.intent).not.toHaveBeenCalled();
      await act(async () => { sam.move(teamScope("member", SAM, "Other")); });
      await until(() => expect(dialog()).toBeNull());
      expect(book().plans).toEqual([]);
    });

    it("is a viewer's to read, with nothing to press and nothing asked of Schedule", async () => {
      f.offers = [ASK];
      const { key } = await kim.shareRunbook(QUEUE);
      await boot(teamScope("viewer", SAM));
      await open();
      expect(panel()?.querySelector(".bookplans")).toBeNull();
      await act(async () => { await kim.plan(key, day); });
      await until(() => expect(plans()).toBe(`Planned for ${on(day)} your time, by Kim`));
      expect(panel()?.querySelector(".bookplans button")).toBeNull();
      expect(f.answer).not.toHaveBeenCalled();
    });

    it("is found again from the event: the runbook opens, and it says so when it is gone, elsewhere or a team's", async () => {
      const { key } = await kim.shareRunbook(QUEUE);
      f.params = { runbook: key, project: "" };
      await boot();
      await until(() => expect(steps()).toHaveLength(3));
      expect(named()).toEqual({ key, title: QUEUE.title });
      expect(typed()).toBe("");
      const come = (params: unknown) => act(async () => { f.on.get("params")?.(params); });
      await press("button", "Back to the list");
      f.toast.mockClear();
      await come({ runbook: key, project: "prj_other" });
      expect(f.toast).toHaveBeenLastCalledWith("That runbook is shared somewhere else in this workspace. Switch there, then open it again.");
      expect(steps()).toHaveLength(0);
      await come({ runbook: "s~x" }); await come(null);
      expect(f.toast).toHaveBeenCalledTimes(1);
      await act(async () => { await kim.stop(key); });
      await come({ runbook: key, project: "" });
      await until(() => expect(panel()?.textContent).toContain("This is no longer shared"));
      await act(async () => { render(null, root); });
      f.params = { runbook: key, project: "" };
      f.instance = "pane-2"; // pressed for a new pane: the first one was there already
      await boot(personalScope());
      expect(panel()).toBeNull();
      expect(f.toast).toHaveBeenLastCalledWith("That runbook is shared with a team. Switch to that workspace, then open it again.");
    });

    it("is gone to once: a pane that Mini brings back stays on the terminal, until the event is pressed again", async () => {
      const { key } = await kim.shareRunbook(QUEUE), params = { runbook: key, project: "" };
      const again = async (scope?: CollabScope) => { await act(async () => { render(null, root); }); f.toast.mockClear(); await boot(scope); await pause(80); };
      f.params = params;
      await boot();
      await until(() => expect(steps()).toHaveLength(3));
      await again();
      expect(panel()).toBeNull();
      expect(steps()).toHaveLength(0);
      expect(JSON.stringify(f.stored.get("runbook-followed/v1"))).toBe(JSON.stringify([["pane-1", key]])); // ids, and no name
      // Pressed again, in this pane or for a new one.
      await act(async () => { f.on.get("params")?.(params); });
      await until(() => expect(steps()).toHaveLength(3));
      f.instance = "pane-2";
      await again();
      await until(() => expect(steps()).toHaveLength(3));
      // One pressed while this pane was open is not news to it either, and what could not be shown is said once.
      f.params = { runbook: "b~gone00000000~usr_kim", project: "prj_other" };
      await act(async () => { f.on.get("params")?.(f.params); });
      expect(f.toast).toHaveBeenLastCalledWith("That runbook is shared somewhere else in this workspace. Switch there, then open it again.");
      await again();
      expect(f.toast).not.toHaveBeenCalled();
      await again(personalScope());
      expect(f.toast).not.toHaveBeenCalled();
    });

    it("loses to a press that comes while it is still being read whether it was followed", async () => {
      const { key } = await kim.shareRunbook(QUEUE), other = await kim.shareRunbook({ ...QUEUE, title: "Rotate the keys" });
      const get = f.stored.get.bind(f.stored);
      let go = () => {};
      const slow = vi.spyOn(f.stored, "get").mockImplementation((k) => (k === "runbook-followed/v1" ? new Promise((r) => { const was = go; go = () => { was(); r(get(k)); }; }) : get(k)));
      f.params = { runbook: key, project: "" };
      await boot();
      expect(panel()).toBeNull();
      await act(async () => { f.on.get("params")?.({ runbook: other.key, project: "" }); });
      await until(() => expect(named()).toMatchObject({ key: other.key }));
      slow.mockRestore();
      await act(async () => { go(); });
      await pause(60);
      expect(named()).toMatchObject({ key: other.key });
    });

    describe("in the list", () => {
      const names = () => rows().map((r) => /^(?:Alpha|Beta|Gamma|Delta|make)/.exec(r)?.[0] ?? r).join(" ");
      const row = (name: string) => { const r = find("aside [data-prow]", name); if (!r) throw new Error(`no row ${name}`); return r; };
      const down = () => act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
      const soon = Date.now() + 2 * HOUR;
      let keys: Record<string, string>;
      const book3 = async () => {
        keys = {};
        for (const title of ["Alpha", "Beta", "Gamma"]) { keys[title] = (await kim.shareRunbook({ ...QUEUE, title })).key; await pause(5); }
        await kim.share(what());
      };
      const plan = (title: string, when: number) => act(async () => { await kim.plan(keys[title] ?? "", when); });

      it("comes first when it is within a day, the soonest at the top, and the keyboard goes down the rows as they stand", async () => {
        await book3();
        await kim.plan(keys.Alpha ?? "", soon + HOUR);
        await kim.plan(keys.Beta ?? "", soon);
        await kim.plan(keys.Gamma ?? "", day);
        await boot();
        await openTeam();
        await until(() => expect(names()).toBe("Beta Alpha Gamma make"));
        expect(row("Beta").textContent).toContain(`Planned for ${on(soon)}, by Kim`);
        expect(document.activeElement).toBe(row("Beta"));
        expect(panel()?.querySelectorAll("[data-prow][tabindex='0']")).toHaveLength(1);
        await down();
        expect(document.activeElement).toBe(row("Alpha"));
      });

      it("moves nothing while the keyboard is in it, puts what is new last until then, and is in order once the keyboard has left", async () => {
        await book3();
        await boot();
        await openTeam();
        await until(() => expect(names()).toBe("Gamma Beta Alpha make"));
        await down();
        expect(document.activeElement).toBe(row("Beta"));
        await plan("Alpha", soon);
        await until(() => expect(row("Alpha").textContent).toContain("Planned for"));
        await act(async () => { await kim.shareRunbook({ ...QUEUE, title: "Delta" }); });
        await until(() => expect(names()).toBe("Gamma Beta Alpha Delta make"));
        expect(document.activeElement).toBe(row("Beta"));
        // The row it is on goes: the next one has the keyboard, and the rest stay.
        await act(async () => { await kim.stop(keys.Beta ?? ""); });
        await until(() => expect(document.activeElement).toBe(row("Alpha")));
        await pause(30);
        expect(names()).toBe("Gamma Alpha Delta make");
        // Where a button takes no focus, a press on a row puts it on the panel.
        await act(async () => { panel()?.focus(); });
        await pause(30);
        expect(names()).toBe("Gamma Alpha Delta make");
        await act(async () => { root.querySelector<HTMLElement>(".xterm-helper-textarea")?.focus(); });
        await until(() => expect(names()).toBe("Alpha Delta Gamma make"));
        // Not in the list: it moves as it comes.
        await plan("Gamma", soon - HOUR);
        await until(() => expect(names()).toBe("Gamma Alpha Delta make"));
        expect(typed()).toBe("");
      });
    });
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
