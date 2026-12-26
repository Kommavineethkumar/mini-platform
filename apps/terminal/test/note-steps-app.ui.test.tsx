// @vitest-environment happy-dom
// Work through a note's commands, through the whole app: the real App, `LiveSession`, xterm and `PtyLink`, with a fake WebSocket and a
// fake Mini that has a few notes. The real shell and the real Notes are in note-steps.integration.test.tsx.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

type Heard = (payload?: unknown) => void;
const f = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  params: undefined as unknown,
  slot: "pane",
  on: new Map<string, Set<(payload?: unknown) => void>>(),
  toast: vi.fn<(...m: string[]) => void>(),
  openView: vi.fn(),
  updateSettings: vi.fn(async (_: Record<string, unknown>) => {}),
  sent: vi.fn(async () => ({ ok: true })),
  stored: {} as Record<string, unknown>,
  gets: [] as string[],
  sessions: [] as Record<string, unknown>[],
  notes: [] as { id: string; title: string; text: string; updatedAt: number }[],
  calls: [] as [string, Record<string, unknown>][],
  refuse: null as null | { code: string; message: string },
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", get settings() { return f.settings; }, get view() { return { slot: f.slot, params: f.params }; }, visible: true,
    wsUrl: (p: string) => `ws://127.0.0.1:1${p}`,
    on: (event: string, cb: Heard) => { const all = f.on.get(event) ?? new Set<Heard>(); all.add(cb); f.on.set(event, all); return () => { all.delete(cb); }; },
    handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    pty: {
      snapshot: vi.fn(), rename: vi.fn(), kill: async (id: string) => { f.sessions = f.sessions.filter((s) => s.id !== id); }, list: async () => f.sessions.map((s) => ({ ...s })),
      spawn: async (o: { cwd?: string }) => { const s = { id: `new${f.sessions.length}`, status: "running", cwd: o.cwd ?? "/default" }; f.sessions.push(s); return s; },
      keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async (mode: string) => ({ mode }),
    },
    kv: {
      get: async (k: string) => { f.gets.push(k); return f.stored[k] === undefined ? undefined : JSON.parse(JSON.stringify(f.stored[k])); },
      set: async (k: string, v: unknown) => { f.stored[k] = JSON.parse(JSON.stringify(v)); }, delete: async () => {},
    },
    call: async (action: string, input: Record<string, unknown>) => {
      f.calls.push([action, input]);
      if (f.refuse) throw Object.assign(new Error(f.refuse.message), { code: f.refuse.code });
      if (action === "notes.list.v1") return { notes: f.notes };
      const note = f.notes.find((n) => n.id === input.id);
      if (!note) throw Object.assign(new Error(`No note with id ${input.id}`), { code: "worker_error" });
      return action === "notes.get.v1" ? { note } : { id: note.id, created: false };
    },
    intents: { send: f.sent }, activities: { trigger: async () => {} },
    actions: { list: async () => [{ id: "agent.ask.v1", appId: "dev.mini.agent" }] }, ui: { setTitle: () => {}, toast: f.toast, toastError: f.toast, openView: f.openView },
    updateSettings: f.updateSettings,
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
const PROMPT = `${osc("7;file://h/w")}${osc("133;A")}$ `;
const start = (cmd: string) => `\r\n${osc(`7771;cmd;${btoa(cmd)}`)}${osc("133;C")}`;
const end = (code = 0) => `${osc(`133;D;${code}`)}${PROMPT}`;

const pause = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const socket = (id: string) => { const s = FakeWs.all.filter((w) => w.url.endsWith(`/${id}`)).at(-1); if (!s) throw new Error(`no socket for ${id}`); return s; };
const feed = async (s: string, id = "one") => { act(() => socket(id).onmessage?.({ data: new TextEncoder().encode(s).buffer })); await pause(120); };
const tell = async (event: string, payload?: unknown) => { await act(async () => { for (const cb of [...(f.on.get(event) ?? [])]) cb(payload); }); await pause(40); };
const button = (words: string) => [...document.querySelectorAll<HTMLElement>('button, [role="menuitem"]')].find((e) => (e.getAttribute("aria-label") ?? e.textContent?.trim()) === words);
const press = async (e: string | HTMLElement | null | undefined) => { const b = typeof e === "string" ? button(e) : e; if (!b) throw new Error(`nothing to press: ${e}\n${panel()?.textContent}`); await act(async () => { b.click(); }); await pause(40); };
const panel = () => root.querySelector<HTMLElement>(".spanel");
const step = (n: number) => root.querySelectorAll<HTMLElement>(".nstep")[n - 1];
const acts = () => [...root.querySelectorAll(".nstep-acts button")].map((b) => b.textContent);
const settings = async (next: Record<string, unknown>) => { f.settings = next; await tell("settings"); };
const more = async () => { await press("More"); return [...document.querySelectorAll('[role="menuitem"]')].map((e) => e.textContent?.trim()); };
const boot = async (next: Record<string, unknown> = { labsNoteSteps: true }) => {
  f.settings = next;
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(FakeWs.all.length).toBeGreaterThan(0));
  await pause(40);
};
const open = async (title?: string) => {
  await more(); await press("Work through a note…");
  await vi.waitFor(() => expect(panel()?.querySelector("[data-prow]")).toBeTruthy());
  if (title) { await press([...root.querySelectorAll<HTMLElement>(".spanel [data-prow]")].find((r) => r.textContent?.includes(title))); await vi.waitFor(() => expect(step(1)).toBeTruthy()); }
};

const DEPLOY = "# Deploy\n\n```sh\nnpm run build\n# Watch it\nnpm start\nnpm run smoke\n```";
beforeEach(() => {
  FakeWs.all = []; f.sessions = [{ id: "one", status: "running", cwd: "/w" }];
  f.notes = [
    { id: "n_a", title: "Deploy", text: DEPLOY, updatedAt: 1000 }, { id: "n_b", title: "Shopping", text: "- `eggs`", updatedAt: 9000 },
    { id: "n_c", title: "Backup", text: "```sh\npg_dump shop > <file name>\n```", updatedAt: 5000 }, { id: "n_d", title: "Odd", text: "```sh\nrm \u202etxt.exe\n```", updatedAt: 10 },
  ];
});
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove(); document.body.replaceChildren();
  f.on.clear(); f.stored = {}; f.gets = []; f.calls = []; f.refuse = null; f.params = undefined; f.slot = "pane";
  for (const m of [f.toast, f.openView, f.updateSettings, f.sent]) m.mockClear();
});

it("off: no row, no note read and nothing kept, also when another app asks, which gets one line and a way to turn it on", async () => {
  f.params = { steps: { noteId: "n_a" } };
  await boot({});
  await feed(PROMPT);
  expect((await more()).join()).not.toContain("Work through");
  expect([f.calls, f.gets.includes("note-steps/v1"), panel()]).toEqual([[], false, null]);
  expect(f.toast.mock.calls).toEqual([["“Work through a note's commands” is an experiment, and it is off", "Turn it on"]]);
  await tell("command", { name: "toast.action", args: { action: "Turn it on" } });
  expect(f.updateSettings).toHaveBeenCalledWith({ labsNoteSteps: true });
  await settings({ labsNoteSteps: true });
  await vi.waitFor(() => expect(step(1)?.textContent).toContain("npm run build"));
  await settings({});
  expect(panel()).toBeNull();
});

it("lists the notes that have commands, newest first and the one in work before them, and opens one another app names", async () => {
  await boot();
  await open();
  const rows = () => [...root.querySelectorAll(".spanel [data-prow]")].map((r) => r.textContent);
  expect(rows().map((r) => r?.replace(/ · .*/, ""))).toEqual(["Backup1 command", "Deploy3 commands", "Odd1 command"]);
  expect(document.activeElement?.textContent).toContain("Backup");
  await press([...root.querySelectorAll<HTMLElement>(".spanel [data-prow]")][1]);
  await vi.waitFor(() => expect(step(1)).toBeTruthy());
  expect(document.activeElement).toBe(step(1)?.querySelector("[data-prow]")); // the keyboard came along
  await press("Skip");
  await press("All notes with commands");
  expect(rows()[0]).toMatch(/^DeployGo on: 0 of 3 done/);
  await tell("params", { steps: { noteId: "n_c" } });
  await vi.waitFor(() => expect(panel()?.querySelector("h2")?.textContent).toBe("Backup"));
  await tell("params", { steps: { noteId: "n_zz" } });
  await vi.waitFor(() => expect(panel()?.textContent).toContain("This note is gone."));
  await press("All notes");
  expect(rows()).toHaveLength(3);
});

it("puts a step at the prompt without Enter, hears how it ended, and goes on to the next", async () => {
  await boot();
  await feed(PROMPT);
  await open("Deploy");
  expect(step(2)?.textContent).toContain("Watch it");
  await press("Put at the prompt");
  expect(socket("one").typed()).toBe("npm run build");
  expect([step(1)?.textContent?.includes("At the prompt"), acts()]).toEqual([true, ["Skip"]]);
  await feed(start("npm run build"));
  expect(step(1)?.textContent).toContain("Running 0:00");
  await feed(end(2));
  expect(step(1)?.textContent).toContain("Failed · exit 2");
  expect(acts()).toEqual(["Put it there again", "Skip", "Ask the Agent"]);
  await press("Ask the Agent");
  await vi.waitFor(() => expect(f.sent).toHaveBeenCalledTimes(1));
  // Another command says nothing about the step, and the Agent is not offered what is no longer the last one.
  await feed(start("git status") + end(1));
  expect(step(1)?.textContent).toContain("Failed · exit 2");
  expect(acts()).toEqual(["Put it there again", "Skip"]);
  // Brought back with the up arrow: the very same command counts.
  await feed(start("npm run build") + end(0));
  expect(step(1)?.textContent).toContain("Done");
  expect(step(2)?.getAttribute("aria-current")).toBe("step");
  expect(panel()?.querySelector(".nsteps-count")?.textContent).toBe("1 of 3 done");
});

it("something else than what was put there leaves the step waiting", async () => {
  await boot();
  await feed(PROMPT);
  await open("Deploy");
  await press("Put at the prompt");
  await feed(start("ls -la") + end(0));
  expect(step(1)?.textContent).not.toMatch(/Done|You ran|At the prompt/);
  expect(acts()).toEqual(["Put at the prompt", "Skip"]);
});

it("makes way for its own command only: what the person typed stays", async () => {
  await boot();
  await feed(PROMPT);
  await open("Deploy");
  await press("Put at the prompt");
  await press("Skip");
  await press("Put at the prompt");
  expect(socket("one").typed()).toBe(`npm run build${"\x7f".repeat(13)}npm start`);
  for (const a of root.querySelectorAll<HTMLTextAreaElement>(".xterm-helper-textarea")) a.dispatchEvent(Object.defineProperty(new KeyboardEvent("keypress", { key: "x", bubbles: true, cancelable: true }), "charCode", { value: 120 }));
  await feed("npm startx");
  await press("Skip");
  await press("Put at the prompt");
  expect(socket("one").typed()).toMatch(/npm startx$/);
  expect(f.toast).toHaveBeenLastCalledWith("Something is typed at the prompt already. Clear it, then press again");
});

it("a step that keeps running is not in the way: the next one goes to a new tab in the same folder, and says so", async () => {
  await boot();
  await feed(PROMPT);
  await open("Deploy");
  await press("Skip");
  await press("Put at the prompt");
  await feed(start("npm start"));
  expect(acts()).toEqual([]); // not before it has run for a while
  await pause(5200);
  expect(acts()).toEqual(["Go on with the next step"]);
  await press("Go on with the next step");
  expect(step(3)?.textContent).toContain("Something is running in the terminal in front.");
  await press("Put it in a new tab");
  await vi.waitFor(() => expect(f.sessions).toHaveLength(2));
  expect(f.sessions[1]?.cwd).toBe("/w");
  await pause(60);
  await feed(PROMPT, "new1");
  await vi.waitFor(() => expect(socket("new1").typed()).toBe("npm run smoke"));
  await pause(60);
  await feed(start("npm run smoke") + end(0), "new1");
  expect(step(3)?.textContent).toContain("Done");
  expect(panel()?.querySelector(".spanel-foot")?.textContent).toContain("1 of 3 steps done, 1 skipped, 1 still running");
  await feed(end(130));
  expect(step(2)?.textContent).toContain("Stopped");
  expect(panel()?.querySelector(".spanel-foot")?.textContent).toContain("2 of 3 steps done, 1 skipped");
}, 15_000);

it("a blank is asked for first, a secret is not kept, and a shell that says nothing gets a tick by hand", async () => {
  await boot();
  await feed("$ "); // no marks at all
  await open("Backup");
  const put = () => button("Put at the prompt") as HTMLButtonElement;
  expect(put().disabled).toBe(true);
  const field = root.querySelector<HTMLInputElement>(".nstep-acts input");
  expect(field?.closest("label")?.textContent).toBe("file name");
  await act(async () => { if (field) { field.value = "shop.sql"; field.dispatchEvent(new Event("input", { bubbles: true })); } });
  await press(put());
  expect(socket("one").typed()).toBe("pg_dump shop > shop.sql");
  expect(step(1)?.textContent).toContain("This shell does not tell Terminal when a command ends");
  await press("Mark as done");
  expect(panel()?.querySelector(".spanel-foot")?.textContent).toContain("The step is done");
  expect(JSON.stringify(f.stored["note-steps/v1"])).not.toContain("shop");
  await press("Save the results to the note");
  expect(f.calls.at(-1)).toMatchObject(["notes.append.v1", { id: "n_c", heading: "Runs", at: "top" }]);
  // Notes offered no way back, so none is shown.
  expect(f.toast).toHaveBeenLastCalledWith("Saved the results to the note", "Show the note");
  await tell("command", { name: "toast.action", args: { action: "Show the note" } });
  expect(f.openView).toHaveBeenLastCalledWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n_c" } });
});

it("a command with characters that can't be seen is shown and never put", async () => {
  await boot();
  await feed(PROMPT);
  await open("Odd");
  expect(step(1)?.textContent).toContain("characters that can't be seen");
  expect(acts()).toEqual(["Mark as done", "Skip"]);
  expect(socket("one").typed()).toBe("");
});

it("a note changed in Notes meanwhile is read again, and results stay with their commands", async () => {
  await boot();
  await feed(PROMPT);
  await open("Deploy");
  await press("Put at the prompt");
  await feed(start("npm run build") + end(0));
  f.notes[0] = { id: "n_a", title: "Deploy", text: "```sh\nnpm ci\nnpm run build\n```", updatedAt: 2000 };
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  await vi.waitFor(() => expect(step(1)?.textContent).toContain("npm ci"));
  expect(step(2)?.textContent).toContain("Done");
  await press("More for these steps");
  await press("Start over");
  expect(root.querySelectorAll('.nstep[data-state="todo"]')).toHaveLength(2);
  await vi.waitFor(() => expect(f.stored["note-steps/v1"]).toEqual([]));
});

it("says in one sentence why there is nothing: no commands, no Notes, not allowed", async () => {
  f.notes = [];
  await boot();
  await more(); await press("Work through a note…");
  await vi.waitFor(() => expect(panel()?.textContent).toContain("Put commands in a code block in a note, and they show here as steps."));
  await press("Close work through a note");
  for (const [code, words] of [["not_found", "Notes is not installed, or it is turned off."], ["capability_not_granted", "Allow it for Terminal in Library › Installed."]] as const) {
    f.refuse = { code, message: "no" };
    await more(); await press("Work through a note…");
    await vi.waitFor(() => expect(panel()?.textContent).toContain(words));
    await press("Close work through a note");
  }
  expect(panel()).toBeNull();
});

it("takes the place of the other lists at the right, and they take its place", async () => {
  await boot({ labsNoteSteps: true, labsCommandList: true });
  await feed(PROMPT);
  await open("Deploy");
  expect(root.querySelector('aside[aria-label="Sessions"]')).toBeNull();
  await more(); await press([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((e) => e.textContent?.startsWith("Commands in this session")));
  await vi.waitFor(() => expect([...root.querySelectorAll(".spanel")].map((p) => p.getAttribute("aria-label"))).toEqual(["Commands"]));
  await more(); await press("Work through a note…");
  await vi.waitFor(() => expect([...root.querySelectorAll(".spanel")].map((p) => p.getAttribute("aria-label"))).toEqual(["Deploy"])); // where it was left
});

it("in a narrow pane it steps aside once the command is at the prompt, and a button brings it back", async () => {
  f.slot = "dock";
  await boot();
  await feed(PROMPT);
  await open("Deploy");
  await press("Put at the prompt");
  expect(panel()).toBeNull();
  await feed(start("npm run build") + end(0));
  await press("Steps of Deploy, 1 of 3 done. Show them");
  expect(step(1)?.textContent).toContain("Done");
});
