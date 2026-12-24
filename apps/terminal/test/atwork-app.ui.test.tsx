// @vitest-environment happy-dom
// Labs, Sessions by what they are doing, through the whole app: the real App, `LiveSession`, xterm and `PtyLink`, with a fake
// WebSocket and a fake Mini. The host's list, its events and what each shell prints are made up here.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

vi.setConfig({ testTimeout: 20_000 });

type Row = Record<string, unknown> & { id: string };
const f = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  on: new Map<string, (payload?: unknown) => void>(),
  stored: {} as Record<string, unknown>,
  deleted: [] as string[],
  sessions: [] as Record<string, unknown>[],
  lists: 0,
  snapshots: {} as Record<string, string>,
  asked: [] as string[],
  sidebar: [] as { title: string; state?: Record<string, unknown> }[],
  alerts: [] as { name: string; data: Record<string, unknown> }[],
  active: null as null | ((v: boolean) => void),
  toast: (..._: unknown[]) => {},
  renamed: [] as unknown[][],
  killed: [] as string[],
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", get settings() { return f.settings; }, view: { slot: "pane" }, visible: true,
    wsUrl: (p: string) => `ws://127.0.0.1:1${p}`,
    on: (event: string, cb: (payload?: unknown) => void) => { f.on.set(event, cb); return () => { f.on.delete(event); }; },
    handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => { f.active = notify; notify(true); return () => { f.active = null; }; },
    pty: { snapshot: async (id: string) => { f.asked.push(id); return { id, text: f.snapshots[id] ?? "", bytes: 0, truncated: false }; }, rename: async (...a: unknown[]) => { f.renamed.push(a); }, spawn: vi.fn(async () => { throw new Error("no new shell here"); }), kill: async (id: string) => { f.killed.push(id); f.sessions = f.sessions.filter((s) => s.id !== id); }, list: async () => { f.lists++; return structuredClone(f.sessions); },
      keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async (mode: "off" | "ask" | "on") => ({ mode }) },
    kv: { get: async (k: string) => f.stored[k], set: async (k: string, v: unknown) => { f.stored[k] = structuredClone(v); }, delete: async (k: string) => { f.deleted.push(k); delete f.stored[k]; } },
    intents: { send: async () => ({ ok: true }) },
    sidebar: { set: async (e: typeof f.sidebar) => { f.sidebar = e; }, on: () => () => {} },
    activities: { trigger: async (name: string, data: Record<string, unknown>) => { f.alerts.push({ name, data }); } },
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: (...a: unknown[]) => f.toast(...a), toastError: (m: string) => f.toast(m), openView: () => {} },
    updateSettings: async () => {},
  },
}));

class FakeWs {
  static all: FakeWs[] = [];
  binaryType = ""; readyState = 0;
  onopen: (() => void) | null = null; onclose: (() => void) | null = null; onerror: (() => void) | null = null; onmessage: ((e: { data: unknown }) => void) | null = null;
  constructor(readonly url: string) { FakeWs.all.push(this); queueMicrotask(() => { this.readyState = 1; this.onopen?.(); this.onmessage?.({ data: '{"type":"hello","resume":{"start":0,"delta":false}}' }); }); }
  sent = "";
  send(d: unknown) { if (d instanceof Uint8Array) this.sent += new TextDecoder().decode(d); }
  close() { this.readyState = 3; }
}
vi.stubGlobal("WebSocket", FakeWs);
// The one here never calls back: everything it is asked about can be seen.
vi.stubGlobal("IntersectionObserver", class { constructor(private readonly told: (e: unknown[]) => void) {} observe(target: Element) { queueMicrotask(() => { this.told([{ target, isIntersecting: true, intersectionRatio: 1 }]); }); } unobserve() {} disconnect() {} });

const { App } = await import("../src/App");
const root = document.createElement("div");
const osc = (s: string) => `\u001b]${s}\u0007`;
const prompt = (cwd = "/home/ana/code/shop") => `${osc(`7;file://h${cwd}`)}${osc("133;A")}$ `;
const begin = (cmd: string) => `${cmd}\r\n${osc(`7771;cmd;${btoa(cmd)}`)}${osc("133;C")}`;
const ran = (cmd: string, out = "", code = 0, cwd?: string) => `${begin(cmd)}${out}${osc(`133;D;${code}`)}${prompt(cwd)}`;
const shell = (id: string, cwd: string, more: Record<string, unknown> = {}): Row => ({ id, status: "running", cwd, shell: "/bin/bash", shellIntegration: true, commandsEnded: 0, startedAt: Date.now() - 3_600_000, ...more });

const pause = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const until = async (what: () => void) => { for (let i = 0; ; i++) { try { what(); return; } catch (e) { if (i > 160) throw e; await pause(50); } } };
const feed = async (s: string, id = "one") => { const ws = FakeWs.all.filter((w) => w.url.endsWith(`/${id}`)).at(-1); if (!ws) throw new Error(`no socket for ${id}`); act(() => ws.onmessage?.({ data: new TextEncoder().encode(s).buffer })); await pause(60); };
const emit = async (event: string, payload: unknown) => { await act(async () => { f.on.get(event)?.(payload); }); await pause(30); };
const rows = () => [...root.querySelectorAll(".side .srow")].map((e) => [...e.querySelectorAll(".t > *")].map((x) => x.textContent).join(" | "));
const tabs = () => [...root.querySelectorAll('[role="tab"] .tlabel')].map((e) => e.textContent);
const chord = async (key: string) => { await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })); }); await pause(80); };
const on = { labsAtWork: true };

async function boot(sessions: Row[], settings: Record<string, unknown> = on) {
  f.settings = settings; f.sessions = sessions;
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await until(() => expect(tabs().length).toBeGreaterThan(0));
  // One session has no list beside it, only its tab.
  await until(() => expect(rows()).toHaveLength(sessions.length > 1 ? sessions.length : 0));
  if (settings.labsAtWork) await until(() => expect(root.querySelector(".term.atwork")).not.toBeNull());
  await pause(30);
}

beforeEach(() => { FakeWs.all = []; });
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove(); document.body.replaceChildren();
  f.on.clear(); f.stored = {}; f.deleted = []; f.asked = []; f.snapshots = {}; f.sidebar = []; f.alerts = []; f.renamed = []; f.killed = [];
});

it("off: nothing of it is there, and nothing is asked or kept", async () => {
  await boot([shell("one", "/home/ana/code/shop"), shell("two", "/home/ana/code/kit")], {});
  await feed(prompt()); await feed(ran("npm test", "# fail 2\r\n", 1));
  expect(tabs()).toEqual(["bash · shop", "bash · kit"]);
  expect(root.querySelector(".wmark, .wgroup, .wall, .atwork")).toBeNull();
  await chord("R");
  expect(root.querySelector(".allsess")).toBeNull();
  expect(Object.keys(f.stored)).not.toContain("atwork/v1");
  expect(f.asked).toEqual([]);
});

it("names a session by what it runs, on the tab, in the list and in Mini's sidebar, and a quick command leaves it", async () => {
  await boot([shell("one", "/home/ana/code/shop"), shell("two", "/home/ana/code/shop/web")]);
  await feed(prompt());
  expect(rows()[0]).toMatch(/^shop \| Idle since /);
  await feed(ran("npm test", "# pass 3\r\n# fail 2\r\n", 1));
  expect(rows()[0]).toBe("Tests: 2 failed | shop · just now");
  expect(tabs()).toEqual(["Tests: 2 failed", "web"]);
  expect(f.sidebar.map((e) => e.title)).toEqual(["Tests: 2 failed", "web"]);
  await feed(ran("ls", "a b\r\n"));
  expect(tabs()[0]).toBe("Tests: 2 failed");
  // Another folder is another matter.
  await feed(ran("cd ../kit", "", 0, "/home/ana/code/kit"));
  f.sessions = [shell("one", "/home/ana/code/kit"), shell("two", "/home/ana/code/shop/web")];
  await until(() => expect(tabs()).toEqual(["kit", "web"]));
});

it("waits a second before a command gives its name, and says where a server is once it says so", async () => {
  await boot([shell("one", "/home/ana/code/shop")]);
  await feed(prompt());
  await feed(begin("npm run dev"));
  expect(tabs()).toEqual(["shop"]);
  await until(() => expect(tabs()).toEqual(["Dev server"]));
  expect(root.querySelector(".tab .wmark")?.getAttribute("data-state")).toBe("running");
  await feed("\r\n  VITE v7.1.4  ready in 312 ms\r\n\r\n  Local: http://localhost:5173/\r\n");
  await until(() => expect(tabs()).toEqual(["Vite, localhost:5173"]));
  expect(root.querySelector(".tab .wmark")?.getAttribute("data-state")).toBe("up");
  await feed(`^C${osc("133;D;130")}${prompt()}`);
  expect(tabs()).toEqual(["Vite stopped"]);
});

it("groups by project once there are two, with the one that needs the person first, and folds the ended ones", async () => {
  await boot([
    shell("one", "/home/ana/code/shop"), shell("two", "/home/ana/code/shop/web", { command: "npm run build", commandRunning: true }),
    shell("three", "/home/ana/code/shop", { command: "claude", commandRunning: true, agent: { id: "claude", label: "Claude Code", status: "waiting", reason: "permission", tool: "Bash", detail: "pnpm db:migrate", title: "Add Apple Pay", since: Date.now() - 240_000 } }),
    shell("four", "/home/ana/code/kit"), shell("five", "/home/ana/code/shop", { status: "exited", exitCode: 1 }),
  ].slice(0, 4));
  expect([...root.querySelectorAll(".wgroup h3")].map((e) => e.textContent)).toEqual(["shop", "kit"]);
  expect(rows().map((r) => r.split(" | ")[0])).toEqual(["Allow pnpm db:migrate?", "Build running", "shop", "kit"]);
  expect(rows()[0]).toContain("Claude Code · 4 min");
  expect(rows()[1]).toContain("web");
  expect(root.querySelector(".wrow")?.getAttribute("aria-label")).toBe("Allow pnpm db:migrate?, needs you, Claude Code, 4 min");
  // One stop for Tab, and the arrows go on over the headings.
  const all = () => [...root.querySelectorAll<HTMLElement>(".wrow")];
  expect(all().filter((r) => r.tabIndex === 0)).toHaveLength(1);
  await act(async () => { all()[2]?.focus(); });
  await act(async () => { all()[2]?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
  expect(document.activeElement).toBe(all()[3]);
  expect(all().map((r) => r.tabIndex)).toEqual([-1, -1, -1, 0]);
  await act(async () => { all()[3]?.blur(); });
  f.sessions = [...f.sessions, shell("five", "/home/ana/code/shop", { status: "exited", exitCode: 1 })];
  await act(async () => { f.active?.(false); f.active?.(true); });
  await until(() => expect(root.querySelector(".wfold")?.textContent).toBe("1 ended"));
  expect(rows()).toHaveLength(4);
  await act(async () => { root.querySelector<HTMLElement>(".wfold")?.click(); });
  expect(rows()).toContain("shop 2 | Ended with an error");
});

it("says which branch is checked out, and says so when another terminal, or anything else, switched it", async () => {
  const at = (branch: string) => ({ repo: { root: "/home/ana/code/shop", branch, commit: null } });
  await boot([shell("one", "/home/ana/code/shop/packages/ui", at("main")), shell("two", "/home/ana/code/kit")]);
  const heads = () => [...root.querySelectorAll(".wgroup h3")].map((e) => e.textContent);
  expect(heads()).toEqual(["shop · main", "kit"]);
  expect(rows()[0]).toMatch(/^ui \| /);
  f.sessions = [shell("one", "/home/ana/code/shop/packages/ui", at("rota-fix")), shell("two", "/home/ana/code/kit")];
  await chord("R");
  await until(() => expect(heads()).toEqual(["shop · rota-fix", "kit"]));
});

it("knows a session nobody opened from the host's events, and asks once for what its tests printed", async () => {
  f.snapshots.two = "# pass 1\n# fail 3\n$ ";
  await boot([shell("one", "/home/ana/code/shop"), shell("two", "/home/ana/code/shop")]);
  await emit("pty.command", { id: "two", command: "npm test", exitCode: 1, cwd: "/home/ana/code/shop" });
  await until(() => expect(tabs()[1]).toBe("Tests: 3 failed"));
  await emit("pty.command", { id: "two", command: "ls", exitCode: 0, cwd: "/home/ana/code/shop" });
  await pause(50);
  expect(tabs()[1]).toBe("Tests: 3 failed");
  expect(f.asked).toEqual(["two"]);
});

it("keeps the names, never the commands, and has them again after the view opens anew", async () => {
  await boot([shell("one", "/home/ana/code/shop"), shell("two", "/home/ana/code/shop")]);
  f.sessions = [shell("one", "/home/ana/code/shop"), shell("two", "/home/ana/code/shop", { commandsEnded: 1, lastExitCode: 0 })];
  await emit("pty.command", { id: "two", command: "npm run build -- --key=abc", exitCode: 0, cwd: "/home/ana/code/shop" });
  await until(() => expect(f.stored["atwork/v1"]).toMatchObject({ sessions: { two: { title: "Build finished", n: 1 } } }));
  expect(JSON.stringify(f.stored["atwork/v1"])).not.toContain("abc");
  await act(async () => { render(null, root); });
  await boot([shell("one", "/home/ana/code/shop"), shell("two", "/home/ana/code/shop", { commandsEnded: 1, lastExitCode: 0 })]);
  expect(tabs()[1]).toBe("Build finished");
});

it("puts the person's own name first, and offers an empty field, not the passing name, to rename", async () => {
  await boot([shell("one", "/home/ana/code/shop", { customName: "Big machine", command: "ssh build-box", commandRunning: true }), shell("two", "/home/ana/code/shop", { command: "ssh other", commandRunning: true })]);
  expect(rows()[0]).toMatch(/^Big machine \| On build-box · shop/);
  await act(async () => { root.querySelectorAll('[role="tab"]')[1]?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
  const field = root.querySelector<HTMLInputElement>(".tabname");
  expect(field?.value).toBe("");
  expect(field?.placeholder).toBe("On other");
});

it("alerts with the name it has after it ended", async () => {
  await boot([shell("one", "/home/ana/code/shop"), shell("two", "/home/ana/code/shop")]);
  await feed(prompt()); await feed(begin("npm test"));
  const real = Date.now;
  Date.now = () => real() + 40_000;
  await act(async () => { root.querySelectorAll<HTMLElement>('[role="tab"]')[1]?.click(); });
  await feed(`# fail 2\r\n${osc("133;D;1")}${prompt()}`);
  Date.now = real;
  expect(f.alerts.at(-1)).toMatchObject({ name: "command.finished", data: { title: "Tests: 2 failed", exit: 1 } });
});

it("shows all sessions at once: find, move, go there, and back", async () => {
  await boot([shell("one", "/home/ana/code/shop"), shell("two", "/home/ana/code/kit", { command: "vim src/a.ts", commandRunning: true }), shell("three", "/home/ana/code/kit")]);
  f.snapshots.two = "import x\n~\n~\n";
  await feed(prompt()); await feed(ran("npm test", "first\r\nexpected 1, got 2\r\n# fail 2\r\n", 1));
  await chord("R");
  await until(() => expect(root.querySelectorAll(".wcard")).toHaveLength(3));
  const field = () => root.querySelector<HTMLInputElement>(".allsess input");
  expect(document.activeElement).toBe(field());
  await until(() => expect(root.querySelector(".wshot.words pre")?.textContent).toBe("first\nexpected 1, got 2\n# fail 2"));
  await until(() => expect(root.textContent).toContain("import x"));
  const key = async (k: string) => { await act(async () => { field()?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await pause(30); };
  const selected = () => root.querySelector('.wcard[aria-selected="true"] b')?.textContent;
  expect(selected()).toBe("Tests: 2 failed");
  // Behind it nothing answers: closing a pane there would be a surprise.
  await chord("W");
  expect(f.killed).toEqual([]);
  await act(async () => { const input = field(); if (input) { input.value = "editing"; input.dispatchEvent(new Event("input", { bubbles: true })); } });
  expect(selected()).toBe("Editing a.ts");
  await key("Enter");
  expect(root.querySelector(".allsess")).toBeNull();
  expect(root.querySelector('[role="tab"][aria-selected="true"] .tlabel')?.textContent).toBe("Editing a.ts");
  await chord("R");
  await until(() => expect(field()).not.toBeNull());
  await key("Escape");
  await until(() => expect(root.querySelector(".allsess")).toBeNull());
});

const field = () => root.querySelector<HTMLInputElement>(".allsess-find input");
const press = async (key: string, o: KeyboardEventInit = {}, on: () => Element | null = field) => { await act(async () => { on()?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...o })); }); await pause(30); };
const type = async (text: string) => { await act(async () => { const el = field(); if (el) { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); } }); await pause(30); };
const cardNames = () => [...root.querySelectorAll(".wcard b")].map((e) => e.textContent);

it("finds words in what every session printed, by session, and goes to the line", async () => {
  f.snapshots.two = "one\nEXPECTED here too\n$ ";
  await boot([shell("one", "/home/ana/code/shop"), shell("two", "/home/ana/code/kit"), shell("three", "/home/ana/code/kit")]);
  await feed(prompt()); await feed(ran("npm test", "first\r\nexpected 1, got 2\r\n# fail 2\r\n", 1));
  await chord("R");
  await until(() => expect(cardNames()).toHaveLength(3));
  await type("expected");
  expect(cardNames()).toEqual([]);
  // Nothing has that name, so Enter is already the one more press.
  expect(root.querySelector('.wtext[aria-selected="true"]')?.textContent).toContain("Find “expected” in what every session printed");
  await press("Enter");
  const found = () => [...root.querySelectorAll(".wfound")].map((g) => [g.getAttribute("aria-label"), ...[...g.querySelectorAll(".wline")].map((l) => l.textContent)]);
  await until(() => expect(found()).toEqual([["Tests: 2 failed", "expected 1, got 2"], ["kit", "EXPECTED here too"]]));
  expect(root.querySelector(".wline mark")?.textContent).toBe("expected");
  expect(root.querySelector(".allsess [role=status]")?.textContent).toBe("2 lines in 2 sessions");
  // The words can go on being typed there.
  await type("first");
  await until(() => expect(found()).toEqual([["Tests: 2 failed", "first"]]));
  await type("expected");
  await until(() => expect(found()).toHaveLength(2));
  await press("ArrowDown"); await press("Enter");
  expect(root.querySelector(".allsess")).toBeNull();
  expect(root.querySelector('[role="tab"][aria-selected="true"] .tlabel')?.textContent).toBe("kit");
  await until(() => expect(FakeWs.all.some((w) => w.url.endsWith("/two"))).toBe(true));
  // Its terminal has only now been opened: the line is there once the host has sent what it kept.
  await feed("one\r\nEXPECTED here too\r\n$ ", "two");
  const said: string[] = [];
  f.toast = (m) => { said.push(String(m)); };
  await pause(700);
  expect(said).toEqual([]);
  f.toast = () => {};
});

it("chooses several and closes them once the person says so, by name when something still runs", async () => {
  await boot([shell("one", "/home/ana/code/shop"), shell("two", "/home/ana/code/shop", { command: "ssh build-box", commandRunning: true }), shell("three", "/home/ana/code/kit"), shell("four", "/home/ana/code/kit")]);
  await chord("R");
  await until(() => expect(root.querySelectorAll(".wcard")).toHaveLength(4));
  const selected = () => root.querySelector('.wcard[aria-selected="true"] b')?.textContent;
  while (selected() !== "On build-box") await press("ArrowLeft");
  await press(" ");
  await act(async () => { [...root.querySelectorAll<HTMLElement>(".wcard")].find((c) => c.textContent?.startsWith("shop"))?.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })); });
  expect(root.querySelector(".allsess-foot")?.textContent).toContain("2 chosen");
  await press("Delete");
  const dialog = () => document.querySelector<HTMLElement>(".mini-dialog");
  expect(dialog()?.textContent).toContain("Close 2 sessions?");
  expect(dialog()?.textContent).toContain("On build-box");
  await act(async () => { [...(dialog()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Cancel")?.click(); });
  expect(f.killed).toEqual([]);
  await press("Delete");
  await act(async () => { [...(dialog()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Close 2 sessions")?.click(); });
  await until(() => expect([...f.killed].sort()).toEqual(["one", "two"]));
  await until(() => expect(root.querySelectorAll(".wcard")).toHaveLength(2));
  // One that rests goes at once, and can come back.
  const said: unknown[][] = [];
  f.toast = (...a: unknown[]) => { said.push(a); };
  await press("Delete");
  await until(() => expect(f.killed).toHaveLength(3));
  await until(() => expect(said).toContainEqual(["Session closed", "Bring it back"]));
  f.toast = () => {};
  // Escape clears before it leaves.
  await press(" ");
  await press("Escape");
  expect(root.querySelector(".allsess-foot.chosen")).toBeNull();
  expect(root.querySelector(".allsess")).not.toBeNull();
});

it("renames and runs again from the keyboard, and keeps it there", async () => {
  await boot([shell("one", "/home/ana/code/shop"), shell("two", "/home/ana/code/kit")]);
  await feed(prompt()); await feed(ran("npm test", "# fail 2\r\n", 1));
  await chord("R");
  await until(() => expect(root.querySelectorAll(".wcard")).toHaveLength(2));
  await press("F2");
  const name = () => root.querySelector<HTMLInputElement>(".wname");
  expect([name()?.value, name()?.placeholder]).toEqual(["", "Tests: 2 failed"]);
  // Letters there are letters.
  await press(" ", {}, name); await press("Delete", {}, name);
  expect(root.querySelector(".mini-dialog")).toBeNull();
  await act(async () => { const el = name(); if (el) { el.value = "The tests"; el.dispatchEvent(new Event("input", { bubbles: true })); } });
  await press("Enter", {}, name);
  expect(f.renamed).toEqual([["one", "The tests"]]);
  expect(name()).toBeNull();
  await until(() => expect(document.activeElement).toBe(field()));
  // A terminal behind it that is drawn anew asks for the keyboard, and does not get it.
  await act(async () => { root.querySelector<HTMLElement>(".xterm-helper-textarea")?.focus(); });
  expect(document.activeElement).toBe(field());
  await press("Y", { ctrlKey: true, shiftKey: true });
  await until(() => expect(FakeWs.all.find((w) => w.url.endsWith("/one"))?.sent).toContain("npm test\r"));
  // Found by its old state and then run again, it stays in sight; and a name being typed is not cut short when that is done.
  await feed(ran("npm test", "# fail 2\r\n", 1));
  await type("failed");
  await press("Y", { ctrlKey: true, shiftKey: true });
  await press("F2");
  await feed(begin("npm test"));
  await pause(1300);
  expect(document.activeElement).toBe(name());
  expect(cardNames()).toEqual([]);
  expect(root.querySelectorAll(".wcard")).toHaveLength(1);
  await press("Escape", {}, name);
  expect(f.renamed).toHaveLength(1);
  await until(() => expect(document.activeElement).toBe(field()));
  expect(root.querySelector(".allsess")).not.toBeNull();
});

it("puts a header on each pane of a split, with what applies there", async () => {
  f.stored["layout/v1"] = { tabs: [{ key: "t", name: "", focus: "one", layout: { kind: "split", dir: "row", ratio: 0.5, a: { kind: "pane", id: "one" }, b: { kind: "pane", id: "two" } } }], active: "t" };
  await boot([shell("one", "/home/ana/code/shop"), shell("two", "/home/ana/code/shop", { command: "ssh build-box", commandRunning: true })]);
  await until(() => expect([...root.querySelectorAll(".pane-head .pane-name")].map((e) => e.textContent)).toEqual(["shop", "On build-box"]));
  const heads = () => [...root.querySelectorAll<HTMLElement>(".pane-head")];
  expect(heads().map((h) => h.dataset.on)).toEqual(["", undefined]);
  expect(heads()[1]?.getAttribute("aria-label")).toBe("On build-box, running, shop");
  await act(async () => { heads()[1]?.querySelector<HTMLElement>('[aria-label="Fill the tab with this pane"]')?.click(); });
  await until(() => expect(heads()).toHaveLength(1));
  await act(async () => { heads()[0]?.querySelector<HTMLElement>('[aria-label="Show every pane"]')?.click(); });
  await until(() => expect(heads()).toHaveLength(2));
  await act(async () => { heads().find((h) => h.textContent?.includes("shop"))?.querySelector<HTMLElement>('[aria-label="Close this pane"]')?.click(); });
  await until(() => expect(heads()).toHaveLength(0));
  expect(f.killed).toEqual(["one"]);
});

it("goes when the lab is turned off, and forgets what it kept", async () => {
  await boot([shell("one", "/home/ana/code/shop")]);
  await feed(prompt()); await feed(ran("npm test", "# fail 2\r\n", 1));
  expect(tabs()).toEqual(["Tests: 2 failed"]);
  f.settings = {};
  await emit("settings", undefined);
  await until(() => expect(tabs()).toEqual(["bash · shop"]));
  expect(f.deleted).toContain("atwork/v1");
  await pause(1700);
  expect(f.stored["atwork/v1"]).toBeUndefined();
  f.settings = on;
  await emit("settings", undefined);
  await until(() => expect(root.querySelector(".term.atwork .tab .wmark")).not.toBeNull());
});

// The host runs 32 at most today; the names and the pictures should not be what stops it from running more.
it("takes two hundred sessions, and asks the host for a picture only of those it does not have", async () => {
  await boot(Array.from({ length: 200 }, (_, i) => shell(`s${i}`, `/home/ana/code/p${i % 12}`, i % 3 ? {} : { command: "npm run build", commandRunning: true })));
  expect(root.querySelectorAll(".wgroup h3")).toHaveLength(12);
  await chord("R");
  await until(() => expect(root.querySelectorAll(".wcard")).toHaveLength(200));
  await until(() => expect(new Set(f.asked).size).toBe(199));
  const input = root.querySelector<HTMLInputElement>(".allsess input");
  await act(async () => { if (input) { input.value = "p6 build"; input.dispatchEvent(new Event("input", { bubbles: true })); } });
  expect(root.querySelector(".wcard b")?.textContent).toMatch(/^Build running/);
  expect(root.querySelectorAll(".wcard").length).toBeLessThan(18);
});
