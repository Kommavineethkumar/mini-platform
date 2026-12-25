// @vitest-environment happy-dom
// A card for the last command through the whole app: the real App, `LiveSession`, xterm and `PtyLink`, with a fake WebSocket and a
// fake Mini. The pill, the card for each way a run ends, Open in Tables, Copy as a table, Save to Notes, More, and the lab off.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { WORKSPACE } from "@mini/kit/src/workspacePath";

const f = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  on: new Map<string, (payload?: unknown) => void>(),
  toast: vi.fn<(m: string) => void>(),
  actions: [] as { id: string; appId: string }[],
  listed: 0,
  call: vi.fn<(action: string, input: { path: string; content: string }) => Promise<unknown>>(),
  openView: vi.fn<(o: unknown) => void>(),
  send: vi.fn(async () => ({ ok: true })),
  copied: vi.fn(async (_: string) => {}),
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", get settings() { return f.settings; }, view: { slot: "pane" }, visible: true,
    wsUrl: (p: string) => `ws://127.0.0.1:1${p}`,
    on: (event: string, cb: (payload?: unknown) => void) => { f.on.set(event, cb); return () => { f.on.delete(event); }; },
    handle: () => () => {}, call: f.call,
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    pty: { snapshot: vi.fn(), list: async () => [{ id: "one", customName: "First", status: "running", cwd: "/w/shop" }, { id: "two", customName: "Second", status: "running", cwd: "/w/lib" }],
      keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async (mode: "off" | "ask" | "on") => ({ mode }) },
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    intents: { send: f.send },
    actions: { list: async () => { f.listed++; return f.actions; } }, ui: { setTitle: () => {}, toast: f.toast, toastError: f.toast, openView: f.openView },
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
const ESC = "\u001b", BEL = "\u0007", osc = (s: string) => `${ESC}]${s}${BEL}`;
const prompt = `${osc("7;file://h/w/shop")}${osc("133;A")}$ `;
const start = (cmd: string) => `${cmd}\r\n${osc(`7771;cmd;${btoa(cmd)}`)}${osc("133;C")}`;
const end = (code = 0) => `${osc(`133;D;${code}`)}${prompt}`;
const ran = (cmd: string, out = "", code = 0) => `${start(cmd)}${out.replace(/\n/g, "\r\n")}${end(code)}`;
const PODS = "NAME    READY   STATUS    AGE   IP\nweb     1/1     Running   3d    10.0.0.1\ndb      1/1     Running   3d    10.0.0.2\nmail    0/1     Pending   5m    10.0.0.3\njobs    1/1     Running   2h    10.0.0.4\n";
const ALL = [{ id: "files.create.v1", appId: "dev.mini.files" }, { id: "tables.open.v1", appId: "dev.mini.tables" }, { id: "notes.create.v1", appId: "dev.mini.notes" }];
const KEY = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";

const pause = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const socket = () => { const s = FakeWs.all.filter((w) => w.url.endsWith("/one")).at(-1); if (!s) throw new Error("no socket"); return s; };
const feed = async (s: string) => { const ws = socket(); act(() => ws.onmessage?.({ data: new TextEncoder().encode(s).buffer })); await pause(60); };
const press = async (e: HTMLElement | null | undefined) => { if (!e) throw new Error("nothing to press"); await act(async () => { e.click(); }); await pause(20); };
const pill = () => root.querySelector<HTMLElement>(".cmdpill");
const card = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="About the last command"]');
const buttons = () => [...card()?.querySelectorAll<HTMLElement>("button") ?? []];
const names = () => buttons().map((b) => b.getAttribute("aria-label") ?? b.textContent);
const button = (name: string) => buttons().find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
const shown = async () => { await press(pill()); await vi.waitFor(() => expect(card()).not.toBeNull(), 8000); await pause(20); };
const pressEscape = async () => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await pause(40); };
const boot = async (settings: Record<string, unknown> = { labsRunCard: true }) => {
  f.settings = settings;
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(FakeWs.all.length).toBeGreaterThan(0));
  await pause(30);
  await feed(prompt);
};

beforeEach(() => { FakeWs.all = []; f.actions = ALL; f.listed = 0; f.call.mockResolvedValue({}); vi.spyOn(navigator.clipboard, "writeText").mockImplementation(f.copied); });
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); f.on.clear(); vi.clearAllMocks(); f.call.mockReset(); });

it("off, the pill goes to where the command started and More has no row; on, it applies at once", async () => {
  await boot({});
  await feed(ran("kubectl get pods", PODS));
  const before = f.listed;
  expect(pill()?.getAttribute("aria-haspopup")).toBeNull();
  expect(pill()?.title).toContain("Show where it started");
  await press(pill());
  expect(card()).toBeNull();
  await press([...root.querySelectorAll<HTMLElement>("button")].find((b) => b.getAttribute("aria-label") === "More"));
  expect(document.body.textContent).not.toContain("About the last command");
  expect(f.listed).toBe(before);
  await pressEscape();
  f.settings = { labsRunCard: true };
  await act(async () => { f.on.get("settings")?.(); });
  await shown();
  f.settings = {};
  await act(async () => { f.on.get("settings")?.(); });
  await pause(20);
  expect(card()).toBeNull();
});

it("a table: its first rows, and one press to a new file in Tables", async () => {
  await boot();
  await feed(ran("kubectl get pods", PODS));
  await shown();
  expect(card()?.querySelector(".rc-cmd")?.textContent).toBe("kubectl get pods");
  expect([...card()?.querySelectorAll("th") ?? []].map((e) => e.textContent)).toEqual(["NAME", "READY", "STATUS", "AGE"]);
  expect(card()?.querySelectorAll("tbody tr")).toHaveLength(3);
  expect(card()?.textContent).toContain("4 rows, 5 columns");
  expect(card()?.textContent).toContain("Saves a file in your workspace folder");
  expect(names()).toEqual(["Show where it started", "Copy as a table", "Open in Tables", "Save to Notes", "Run again"]);
  expect(document.activeElement).toBe(button("Open in Tables"));
  expect(f.call).not.toHaveBeenCalled();

  // The name is taken once: the next one is used, and nothing is written over.
  f.call.mockRejectedValueOnce(new Error('"x" already exists in this folder.')).mockResolvedValueOnce({});
  await press(button("Open in Tables"));
  const [first, second] = f.call.mock.calls;
  expect(first?.[0]).toBe("files.create.v1");
  expect(first?.[1].path).toMatch(/^kubectl get pods, .+\.csv$/);
  expect(first?.[1].path).not.toMatch(/[:/\\]/);
  expect(second?.[1].path).toBe(first?.[1].path.replace(".csv", " 2.csv"));
  expect(second?.[1].content).toBe("\ufeffNAME,READY,STATUS,AGE,IP\r\nweb,1/1,Running,3d,10.0.0.1\r\ndb,1/1,Running,3d,10.0.0.2\r\nmail,0/1,Pending,5m,10.0.0.3\r\njobs,1/1,Running,2h,10.0.0.4\r\n");
  expect(f.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.tables", view: "main", slot: "pane", params: { path: `${WORKSPACE}/${second?.[1].path}` } });
  expect(card()).toBeNull();
});

it("says in one sentence why a file was not saved, and keeps the card", async () => {
  await boot();
  await feed(ran("kubectl get pods", PODS));
  await shown();
  f.call.mockRejectedValueOnce(Object.assign(new Error("EPERM"), { code: "capability_not_granted" }));
  await press(button("Open in Tables"));
  expect(card()?.querySelector('[role="alert"]')?.textContent).toBe("Terminal may not save files here. You can allow it on Terminal's page in the Library, or copy the table instead.");
  expect(f.openView).not.toHaveBeenCalled();
});

it("without Files or Tables only the copy is offered, tabs a program printed count, and secrets are covered in it", async () => {
  f.actions = [];
  await boot();
  await feed(ran("cat list.tsv", `name\ttoken\tplace\na very long name indeed\t${KEY}\tBern\nTom\t${KEY}\tOslo\n`));
  await shown();
  expect(names()).toEqual(["Show where it started", "Copy as a table", "Run again"]);
  expect(card()?.textContent).not.toContain("ghp_");
  await press(button("Copy as a table"));
  expect(f.copied).toHaveBeenCalledExactlyOnceWith("name\ttoken\tplace\na very long name indeed\t<covered>\tBern\nTom\t<covered>\tOslo");
  expect(f.toast).toHaveBeenLastCalledWith("Copied 2 rows. 2 values that look like secrets were covered");
  expect(card()).not.toBeNull();
});

it("a failed run asks the Agent first; Save to Notes opens Notes' own sheet with it, covered", async () => {
  await boot();
  await feed(ran("npm test", `2 failed\nTOKEN=${KEY}\n`, 3));
  await shown();
  expect(card()?.textContent).toContain("Failed");
  expect(card()?.textContent).toContain("Exit code 3");
  expect(names()).toEqual(["Show where it started", "Ask the Agent", "Save to Notes", "Run again"]);
  expect(card()?.textContent).not.toMatch(/table/i);
  await press(button("Save to Notes"));
  const [o] = f.openView.mock.calls[0] as [{ app: string; view: string; params: { capture: { title: string; text: string; app: string; prefer: string } } }];
  expect(o).toMatchObject({ app: "dev.mini.notes", view: "capture", params: { capture: { title: "npm test", app: "Terminal", prefer: "page" } } });
  expect(o.params.capture.text).toMatch(/^Failed with exit code 3 .+ in shop\. 1 value that looks like a secret was covered\.\n\n```\n2 failed\nTOKEN=<covered>\n```$/);
  expect(card()).toBeNull();
  await shown();
  await press(button("Ask the Agent"));
  await vi.waitFor(() => expect(f.send).toHaveBeenCalledOnce());
});

it("follows its run to the end, and closes when another command starts", async () => {
  await boot();
  await feed(`${start("kubectl get pods")}${PODS.replace(/\n/g, "\r\n")}`);
  await shown();
  expect(card()?.textContent).toMatch(/Running/);
  expect(names()).toEqual(["Show where it started"]);
  const news = card()?.querySelector('[role="status"]');
  expect(news?.textContent).toBe("");
  await feed(end());
  expect(news?.textContent).toBe("Done");
  expect(card()?.textContent).toContain("Done");
  expect(names()).toContain("Open in Tables");
  expect(document.activeElement).toBe(button("Open in Tables"));
  await feed(start("npm test"));
  expect(card()).toBeNull();
});

it("a command that is not told says why, and is not offered again", async () => {
  await boot();
  await feed(`secret\r\n${osc("7771;nokeep")}${osc(`7771;cmd;${btoa("x")}`)}${osc("7771;nokeep")}${osc("133;C")}ok\r\n${end()}`);
  await shown();
  expect(card()?.textContent).toContain("Command not kept");
  expect(card()?.textContent).toContain("It started with a space, was left out of the shell's history, or looks like it holds a secret.");
  expect(names()).toEqual(["Show where it started", "Save to Notes"]);
});

it("opens from More, runs the command again, and Escape gives the keyboard back to the terminal", async () => {
  await boot();
  await feed(ran("ls"));
  await press([...root.querySelectorAll<HTMLElement>("button")].find((b) => b.getAttribute("aria-label") === "More"));
  await press([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((e) => e.textContent?.includes("About the last command")));
  await vi.waitFor(() => expect(card()).not.toBeNull());
  await pause(20);
  expect(names()[1]).toBe("Run again");
  await pressEscape();
  expect(card()).toBeNull();
  expect(document.activeElement?.className).toContain("xterm-helper-textarea");
  await shown();
  await press(button("Show where it started"));
  await pause(40);
  expect(card()).toBeNull();
  expect(document.activeElement?.className).toContain("xterm-helper-textarea");
  await shown();
  await press(button("Run again"));
  expect(card()).toBeNull();
  expect(socket().typed()).toContain("ls\r");
});

it("a computer too busy to say which apps are here in time: the card opens anyway, and their buttons come after", async () => {
  await boot();
  await feed(ran("kubectl get pods", PODS));
  let tell = () => {};
  f.actions = new Promise((ok) => { tell = () => ok(ALL); }) as never;
  await shown();
  expect(button("Open in Tables")).toBeUndefined();
  await act(async () => { tell(); });
  await vi.waitFor(() => expect(button("Open in Tables")).toBeDefined());
  expect(button("Save to Notes")).toBeDefined();
});
