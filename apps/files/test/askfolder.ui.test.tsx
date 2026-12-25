// @vitest-environment happy-dom
// Ask this folder (Labs), as a person meets it: the view runs against the real worker on a fake disk; the Agent is a stand-in.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { rangesOf, reveal } from "../src/askfolder/reveal";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { menuItem, openMore, press } from "./menus";

const disk = vi.hoisted(() => ({ fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx> }));
const calls = vi.hoisted(() => ({ gate: undefined as Promise<void> | undefined, list: 0 }));
vi.mock("../src/api", () => {
  const ctx = () => disk.fake.ctx;
  return {
    explain: (e: unknown) => String((e as Error).message),
    api: {
      // The host lists folders first, then by lower-cased name (crates/mini-caps/src/fs.rs); the fake disk keeps no order.
      list: async (path = "", includeHidden = false) => {
        calls.list++;
        if (path) await calls.gate;
        const reply = await worker["files.list.v1"]({ path, includeHidden }, ctx());
        const lower = (name: string) => name.toLowerCase();
        reply.entries.sort((a, b) => Number(b.kind === "dir") - Number(a.kind === "dir") || (lower(a.name) < lower(b.name) ? -1 : lower(a.name) > lower(b.name) ? 1 : 0));
        return reply;
      },
      search: (query: string, path = "") => worker["files.search.v1"]({ query, path }, ctx()),
      read: (path: string, options?: { trackRecent?: boolean }) => worker["files.read.v1"]({ path, ...options }, ctx()),
      write: (path: string, content: string, expectedRevision: string) => worker["files.write.v1"]({ path, content, expectedRevision }, ctx()),
      create: (path: string, content = "") => worker["files.create.v1"]({ path, content }, ctx()),
      rename: (path: string, name: string) => worker["files.rename.v1"]({ path, name }, ctx()),
      checkpoints: (path?: string) => worker["files.checkpoint.list.v1"](path ? { path } : {}, ctx()),
      recent: () => worker["files.widget.recent.v1"]({ limit: 20 }, ctx()),
      bookmarks: () => worker["files.bookmark.list.v1"](undefined, ctx()),
      trashItem: (path: string) => worker["files.trash.v1"]({ path }, ctx()),
      trash: () => worker["files.trash.list.v1"](undefined, ctx()),
      restoreTrash: (id: string) => worker["files.trash.restore.v1"]({ id }, ctx()),
      emptyTrash: () => worker["files.trash.empty.v1"](undefined, ctx()),
      copy: (path: string, to?: string) => worker["files.copy.v1"](to === undefined ? { path } : { path, to }, ctx()),
      move: (path: string, to: string) => worker["files.move.v1"]({ path, to }, ctx()),
    },
  };
});
const sdk = vi.hoisted(() => ({
  saved: new Map<string, unknown>(), toast: vi.fn(), handlers: new Map<string, () => Promise<unknown>>(), kvSet: vi.fn(),
  ask: vi.fn(), intent: vi.fn(async (_: unknown) => ({ ok: true, handler: "x", status: "opened" })), openView: vi.fn(),
  settings: {} as Record<string, unknown>, context: { workspace: "fixture" }, listeners: new Map<string, Set<(value: unknown) => void>>(),
}));
const at = vi.hoisted(() => (path: string) => disk.fake.files.get(path.replace(/^\$\{workspace\}\//, "")));
vi.mock("@mini/sdk", () => ({ mini: {
  get context() { return sdk.context; },
  get settings() { return sdk.settings; },
  view: { params: {}, slot: "full-page" },
  on: (event: string, fn: (value: unknown) => void) => {
    const all = sdk.listeners.get(event) ?? new Set();
    sdk.listeners.set(event, all.add(fn));
    return () => { all.delete(fn); };
  },
  handle: (id: string, fn: () => Promise<unknown>) => { sdk.handlers.set(id, fn); return () => { if (sdk.handlers.get(id) === fn) sdk.handlers.delete(id); }; },
  fs: { watch: async () => () => {}, stat: async (path: string) => {
    const file = at(path);
    if (!file) throw Object.assign(new Error("no file"), { code: "not_found" });
    return { exists: true, kind: file.kind, size: Buffer.byteLength(file.content), mtime: file.mtime };
  }, read: async (path: string, range?: { offset?: number; length?: number }) => {
    const file = at(path);
    if (!file) throw new Error("no file");
    const bytes = Buffer.from(file.content, "utf8");
    return range?.offset === undefined ? bytes.toString("base64") : { data: bytes.subarray(range.offset, range.offset + (range.length ?? 0)).toString("base64"), eof: true };
  } },
  invokeOrWait: sdk.ask, intents: { send: sdk.intent },
  ui: { openView: sdk.openView, setTitle: () => {}, toast: sdk.toast, toastError: () => {} },
  kv: {
    get: async (key: string, workspace?: string) => sdk.saved.get(`${workspace}:${key}`),
    set: async (key: string, value: unknown, workspace?: string) => { sdk.kvSet(key, value, workspace); sdk.saved.set(`${workspace}:${key}`, value); },
  },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.body.appendChild(document.createElement("div"));
afterEach(async () => {
  await act(() => render(null, root));
  sdk.saved.clear(); sdk.ask.mockReset(); sdk.intent.mockClear(); sdk.openView.mockClear(); sdk.toast.mockClear(); sdk.kvSet.mockClear();
  calls.gate = undefined; calls.list = 0; sdk.settings = {}; sdk.context = { workspace: "fixture" };
});

async function mount(files: Record<string, string> = FILES, on = true) {
  sdk.settings = on ? { labsAskFolder: true } : {};
  disk.fake = fakeCtx(files);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"][aria-label="Files and folders"]')).not.toBeNull());
  await settle();
}
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
const buttonIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text) ?? null;
const flip = async (value: boolean) => {
  sdk.settings = { labsAskFolder: value };
  await act(() => { for (const fn of sdk.listeners.get("settings") ?? []) fn(sdk.settings); });
  await settle();
};
const FILES = {
  "Lease.md": "# Lease\n\n## Rent and deposit\n\nThe rent is 1,450 a month.\n\n## Ending the lease\n\nThe lease runs until 31 March 2028. We can end it early.\n",
  "Letter.txt": "Dear Marta, we ask for a break in the lease after the first year.\n", "Plan.docx": "PK", "Trip/Porto.md": "# Porto\n\nThe train leaves at 8:12.\n",
};
const row = (name: string) => [...root.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')].find((el) => el.querySelector(".file-name")?.textContent === name) ?? null;
const crumb = () => root.querySelector<HTMLElement>('nav[aria-label="Breadcrumbs"] button');
const reads = () => disk.fake.calls.filter((c) => c.capability === "host.fs" && c.op === "read").length;
const ok = (text: string, more = {}) => ({ status: "ok", output: { text, status: "done", steps: 0, conversationId: "c1", ...more }, invocation: "i" });
const panel = () => root.querySelector<HTMLElement>('section[aria-label="Ask this folder"]');
const field = () => panel()?.querySelector("textarea") ?? null;
const sources = () => [...(panel()?.querySelectorAll<HTMLElement>(".ask-source") ?? [])];
const open = async () => { await openMore(root); await press(menuItem("Ask this folder…")); await settle(); };
const ask = async (question: string) => {
  const el = field();
  if (!el) throw new Error("no field");
  await act(() => { el.value = question; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await settle();
};
const answerNow = async () => { await press(buttonIn(panel(), "Answer from these")); await settle(); };

it("switch off: no row, no panel, and nothing is read or asked", async () => {
  await mount(FILES, false);
  const before = reads();
  await openMore(root);
  expect(menuItem("Open Trash")).not.toBeNull();
  expect(menuItem("Ask this folder…")).toBeNull();
  await settle();
  expect(reads()).toBe(before); expect(panel()).toBeNull();
});

it("a question shows where the files talk about it, and nothing leaves this device yet", async () => {
  await mount(); await open();
  expect(document.activeElement).toBe(field());
  expect(panel()?.textContent).toContain("Ready to look in 3 text files. 1 PDF, Word or similar file was not read.");
  // Said once while it looks and once when it is done, and never a running count of files.
  const said: string[] = [], line = panel()?.querySelector('.sr-only[role="status"]');
  const seen = new MutationObserver(() => { said.push(...[...(panel()?.querySelectorAll('[role="status"]') ?? [])].flatMap((e) => e.textContent || [])); });
  if (line) seen.observe(line.parentElement ?? line, { childList: true, characterData: true, subtree: true });
  await ask("Can we end the lease early?");
  seen.disconnect();
  expect([...new Set(said)]).toEqual(["Looking through your files…", expect.stringMatching(/^\d passages found$/)]);
  expect(sources().map((s) => s.querySelector("strong")?.textContent)).toEqual(expect.arrayContaining(["Lease.md", "Letter.txt"]));
  expect([...(sources()[0]?.querySelectorAll("mark") ?? [])].map((m) => m.textContent)).toContain("early");
  expect(panel()?.textContent).toMatch(/\d passages from 2 files go to the Agent\./);
  expect(sdk.ask).not.toHaveBeenCalled();
  // The next Enter answers, and the focus says so.
  expect(document.activeElement?.textContent).toBe("Answer from these");
});

it("sends the question and only the ticked passages, once, in the strictest way there is", async () => {
  sdk.ask.mockResolvedValue(ok("Yes [1]."));
  await mount(); await open(); await ask("Can we end the lease early?");
  const letter = sources().find((s) => s.textContent?.includes("Letter.txt"));
  await act(() => { letter?.querySelector("input")?.click(); });
  expect(panel()?.textContent).toMatch(/from 1 file go(es)? to the Agent\./);
  await answerNow();
  expect(sdk.ask).toHaveBeenCalledOnce();
  const [action, input] = sdk.ask.mock.calls[0] ?? [];
  expect(action).toBe("agent.ask.v1");
  expect({ ...input, prompt: "" }).toEqual({ prompt: "", mode: "read", dryRun: true, maxSteps: 1 });
  expect(input.prompt).toContain("Ending the lease"); expect(input.prompt).not.toContain("Marta");
});

it("a number in the answer opens its file at the place, and what was not used steps back", async () => {
  sdk.ask.mockImplementation(async (_: string, input: { prompt: string }) => ok(`They ask for a break [${/"passage":(\d+),"file":"Letter.txt"/.exec(input.prompt)?.[1]}] and more [9].`));
  await mount(); await open(); await ask("Can we end the lease early?"); await answerNow();
  const cites = [...(panel()?.querySelectorAll<HTMLButtonElement>(".ask-cite") ?? [])];
  expect(cites.map((c) => c.getAttribute("aria-label"))).toEqual(["Source 1: Letter.txt, line 1"]);
  expect(panel()?.querySelector(".ask-answer")?.textContent).toBe("They ask for a break1 and more.");
  expect(buttonIn(panel(), "Answer from these")).toBeNull();
  expect(panel()?.querySelector(".ask-rest button")?.textContent).toMatch(/passages? not used/);
  await press(cites[0]); await settle();
  expect(root.querySelector(".preview-title h2")?.textContent).toBe("Letter.txt");
  expect(sources()[0]?.classList.contains("current")).toBe(true);
  await press(buttonIn(panel(), "Continue in Agent")); await settle();
  expect(sdk.intent.mock.calls[0]?.[0]).toMatchObject({ intent: "ask.agent", data: { prompt: "About “Can we end the lease early?”: ", attachments: [{ title: "Question and answer" }, { title: "Letter.txt" }] } });
});

it("a follow-up goes on in the same chat and the first answer stays under Earlier", async () => {
  sdk.ask.mockResolvedValue(ok("Yes [1]."));
  await mount(); await open(); await ask("Can we end the lease early?"); await answerNow();
  expect(field()?.value).toBe("");
  await ask("Until when?"); await answerNow();
  expect(sdk.ask.mock.calls[1]?.[1]).toMatchObject({ conversationId: "c1" });
  expect(panel()?.querySelector(".ask-q")?.textContent).toBe("Until when?");
  expect(panel()?.querySelector('[aria-label="Earlier questions"]')?.textContent).toContain("Can we end the lease early?");
  await press(buttonIn(panel(), "Start over"));
  expect(sources()).toEqual([]); expect(document.activeElement).toBe(field());
});

it("waiting for an OK says so; Stop goes back to the passages", async () => {
  sdk.ask.mockImplementation((_a: string, _i: unknown, how: { onPending: () => void }) => { how.onPending(); return new Promise(() => {}); });
  await mount(); await open(); await ask("lease"); await answerNow();
  expect(panel()?.textContent).toContain("Waiting for your OK in Requests. Nothing is sent before that.");
  await press(buttonIn(panel(), "Open Requests"));
  expect(sdk.openView).toHaveBeenCalledWith({ app: "core", view: "requests" });
  await press(buttonIn(panel(), "Stop"));
  expect(buttonIn(panel(), "Answer from these")).not.toBeNull(); expect(sources().length).toBeGreaterThan(0);
});

it("no Agent, no model or no OK: the passages stay and one line says what to do", async () => {
  await mount(); await open(); await ask("lease");
  for (const [error, words, button] of [
    [{ code: "not_found", message: "no" }, "The Agent app is not here", "Open Library"],
    [{ code: "upstream_error", message: "Add a model in Settings › Agent › Models first." }, "The Agent has no model to answer with yet.", "Open Settings"],
    [{ code: "capability_not_granted", message: "no" }, "Files does not have your OK to ask the Agent yet.", "Review access"],
  ] as const) {
    sdk.ask.mockResolvedValue({ status: "denied", error, invocation: "i" });
    await press(buttonIn(panel(), "Answer from these") ?? buttonIn(panel(), "Try again")); await settle();
    expect(panel()?.querySelector('[role="alert"]')?.textContent).toContain(words);
    expect(buttonIn(panel(), button)).not.toBeNull();
    expect(sources().length).toBeGreaterThan(0);
  }
});

it("an answer that took a step elsewhere is not shown", async () => {
  sdk.ask.mockResolvedValue(ok("Look at this [1].", { steps: 1, status: "stopped" }));
  await mount(); await open(); await ask("lease"); await answerNow();
  expect(panel()?.textContent).not.toContain("Look at this"); expect(panel()?.textContent).toContain("went looking elsewhere");
});

it("nothing found: it says so and offers no answer", async () => {
  await mount(); await open(); await ask("Where is the zeppelin?");
  expect(panel()?.textContent).toContain("No file here talks about that");
  expect(buttonIn(panel(), "Answer from these")).toBeNull();
});

it("closes with Escape, keeps the question for this folder, and gives way to another folder", async () => {
  await mount(); await open(); await ask("lease");
  await act(() => { panel()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await settle();
  expect(panel()).toBeNull(); expect(document.activeElement?.getAttribute("aria-label")).toBe("More");
  await open();
  expect(field()?.value).toBe("lease"); expect(sources().length).toBeGreaterThan(0);
  await press(row("Trip")); await settle();
  expect(panel()).toBeNull();
  await open();
  expect(panel()?.querySelector("h2")?.textContent).toBe("Ask Trip"); expect(sources()).toEqual([]);
  await press(crumb()); await settle();
  expect(panel()).toBeNull();
});

it("switched off while it is open: the list is back and a late answer goes nowhere", async () => {
  let come: (v: unknown) => void = () => {};
  sdk.ask.mockImplementation(() => new Promise((r) => { come = r; }));
  await mount(); await open(); await ask("lease"); await answerNow();
  await flip(false);
  expect(panel()).toBeNull();
  await act(async () => { come(ok("Yes [1].")); }); await settle();
  await flip(true);
  expect(panel()).toBeNull();
  await open();
  expect(sources()).toEqual([]);
});

it("the way to find a file still works from the panel", async () => {
  await mount(); await open();
  await act(async () => { await sdk.handlers.get("files.find.open.v1")?.(); });
  expect(panel()).toBeNull(); expect(document.activeElement?.getAttribute("role")).toBe("combobox");
});

it("a passage is found in the open file however the file is drawn, and in its right place when it is there twice", () => {
  const box = document.body.appendChild(document.createElement("div"));
  const found = (html: string, probe: string[], from = 1, lines = 1) => { box.innerHTML = html; return rangesOf(box, { probe, from, lines }).map((r) => r.toString()); };
  expect(found("<h1>Lease</h1><p>The <b>rent</b> is <a>1,450</a> a month.</p>", ["- The **rent** is [1,450](https://x.example) a month."])).toEqual(["rent is 1,450 a month".replace(/^/, "The ")]);
  expect(found("<table><tr><td>2041</td><td>Harbour cafe</td></tr><tr><td>2044</td><td>Harbour cafe</td></tr></table>", ["2044 Harbour cafe"])).toEqual(["2044Harbour cafe"]);
  expect(found('<pre class="line-numbers">1\n2</pre><pre>Pay rent\nCall Ana</pre>', ["Call Ana"])).toEqual(["Call Ana"]);
  box.innerHTML = `<pre>${"Pay the rent\nother words here\n".repeat(10)}</pre>`;
  const [twice] = rangesOf(box, { probe: ["Pay the rent"], from: 19, lines: 20 });
  expect(twice?.startOffset).toBe("Pay the rent\nother words here\n".length * 9);
  box.innerHTML = "<details><summary>people</summary><details><summary>0</summary><div>name <code>\"Ana\"</code></div></details></details>";
  expect(reveal(box, { probe: ["name: Ana"], from: 1, lines: 1, shape: "data" } as never)).toBe(true);
  expect([...box.querySelectorAll("details")].every((d) => d.open)).toBe(true);
  expect(found("<p>Something else</p>", ["Call Ana"])).toEqual([]);
  box.remove();
});
