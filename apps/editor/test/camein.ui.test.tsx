// @vitest-environment happy-dom
// What came in after a pull, the Editor's half, through the app over a real git folder (gitHost.ts): the changes between two commits
// to read, the settings that are missing in .env, and what Terminal is told over the link.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { gitHost } from "./gitHost";

const mocks = vi.hoisted(() => ({
  host: null as unknown as ReturnType<typeof import("./gitHost").gitHost>,
  toast: vi.fn(), toastError: vi.fn(), send: vi.fn(), settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(), kv: new Map<string, unknown>(),
  launched: null as unknown, link: null as unknown as import("@mini/sdk/link").ProvideOptions,
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  // The host also answers for the folder's own full path, and says what it is called.
  get fs() { const { fs, dir } = mocks.host; return { ...fs, stat: async (p: string) => ({ ...(await fs.stat(p.startsWith(dir) ? `${"$"}{workspace}${p.slice(dir.length)}` : p)), name: p.startsWith("$") && !p.includes("/") ? dir.slice(dir.lastIndexOf("/") + 1) : p.slice(p.lastIndexOf("/") + 1) }) }; }, get git() { return mocks.host.git; },
  kv: { get: async (k: string) => structuredClone(mocks.kv.get(k)), set: async (k: string, v: unknown) => { mocks.kv.set(k, structuredClone(v)); }, delete: async () => {} },
  link: { provide: (id: string, o: import("@mini/sdk/link").ProvideOptions) => { if (id === "editor.camein") mocks.link = o; return { publish() {}, signal() {}, close() {} }; }, consume: () => ({ status: { state: "down" }, on: () => () => {}, call: async () => null, close() {} }) },
  context: { workspace: "ws-git" }, handle: () => () => {}, view: {}, intents: { send: mocks.send },
  ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toastError, openView: vi.fn() },
  get settings() { return mocks.settings; },
  on: (name: string, fn: (v: unknown) => void) => {
    const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn));
    if (name === "intent" && mocks.launched) { const i = mocks.launched; mocks.launched = null; queueMicrotask(() => fn(i)); }
    return () => { set.delete(fn); };
  },
} }));
vi.setConfig({ testTimeout: 60_000 });
const soon = (fn: () => unknown) => vi.waitFor(fn, { timeout: 15_000 });
// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

let root: HTMLDivElement, was = "", now = "";
const say = async (name: string, v: unknown) => { await act(async () => { for (const fn of [...(mocks.heard.get(name) ?? [])]) fn(v); }); };
const press = async (el: Element | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { (el as HTMLElement).click(); }); };
const named = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(label) || b.getAttribute("aria-label") === label);
const key = async (k: string) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
const pane = () => root.querySelector<HTMLElement>(".rv");
const rows = () => [...root.querySelectorAll(".ci-list button[aria-label]")].map((b) => b.getAttribute("aria-label"));
const file = () => pane()?.querySelector("h2")?.getAttribute("title") ?? null;
const text = () => { const el = root.querySelector<HTMLElement>(".cm-editor"); return el ? EditorView.findFromDOM(el)?.state.doc.toString() : undefined; };
const banner = () => [...root.querySelectorAll(".ed-ext")].find((b) => b.textContent?.includes("not in here"))?.textContent ?? null;
const show = (more = {}) => say("intent", { intent: "show.changes", data: { between: { folder: mocks.host.dir, from: was, to: now }, title: "What came in", ...more } });

beforeEach(async () => {
  localStorage.clear(); mocks.heard.clear(); mocks.kv.clear();
  for (const f of [mocks.toast, mocks.toastError, mocks.send]) f.mockReset();
  const h = gitHost(); mocks.host = h;
  h.run("init", "-q", "-b", "main");
  h.put("a.txt", "one\ntwo\n"); h.put("gone.txt", "x\n"); h.put(".env.example", "PORT=1\n"); h.put(".gitignore", ".env\n"); h.commit("Begin");
  was = h.run("rev-parse", "HEAD").trim();
  h.put("a.txt", "one\n2\n"); h.commit("Say two as a number");
  h.put("src/new.ts", "export {};\n"); h.remove("gone.txt"); h.put(".env.example", "PORT=1\nLOG_LEVEL=info\nMAIL_KEY=\n"); h.commit("Send mail");
  now = h.run("rev-parse", "HEAD").trim();
  h.put("a.txt", "one\n2\nmine, not committed\n"); h.put(".env", "PORT=9\nHUSH=quiet-value");
  mocks.settings = {}; root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); });
});
afterEach(() => { act(() => render(null, root)); root.remove(); mocks.host.end(); });

it("lists what came in with the commits, shows one file after another, and never what is not committed", async () => {
  await show();
  await soon(() => expect(rows()).toEqual([".env.example, 2 added, 0 removed", "a.txt, 1 added, 1 removed", "gone.txt, 0 added, 1 removed", "src/new.ts, 1 added, 0 removed"]));
  expect(root.querySelector(".ci-commits")?.textContent).toMatch(/^Send mail.*Say two as a number/);
  await soon(() => expect((document.activeElement as HTMLElement).dataset.path).toBe(".env.example"));
  await key("ArrowDown");
  await press(document.activeElement);
  await soon(() => expect(pane()?.querySelector(".diff")?.textContent).toContain("two"));
  expect([file(), pane()?.textContent?.includes("mine, not committed")]).toEqual(["a.txt", false]);
  await key("j");
  await soon(() => expect(pane()?.querySelector(".rv-what")?.textContent).toContain("Deleted"));
  expect(named("Open the file")).toBeUndefined();
  // Back to the list, on the row it was on, and out. There is nothing in here that writes.
  await key("Escape");
  await soon(() => expect((document.activeElement as HTMLElement).dataset.path).toBe("gone.txt"));
  expect(pane()?.textContent).not.toMatch(/Looks fine|Put back|[Cc]ommit changes/);
  await key("Escape");
  expect(pane()).toBeNull();
});

it("opens a file as it is now, which leaves the list", async () => {
  await show();
  await soon(() => expect(rows()).toHaveLength(4));
  await press(root.querySelector('.ci-list [data-path="a.txt"]'));
  await soon(() => expect(named("Open the file")).toBeTruthy());
  await press(named("Open the file"));
  await soon(() => expect(text()).toContain("mine, not committed"));
  expect(pane()).toBeNull();
});

it("says so when a commit is not there any more", async () => {
  await show({ between: { folder: mocks.host.dir, from: "a".repeat(40), to: now } });
  await soon(() => expect(pane()?.textContent).toContain("could not be read just now"));
  expect(named("Try again")).toBeTruthy();
});

it("offers the missing settings by name, and one press adds them at the end, not saved yet", async () => {
  await say("intent", { intent: "open.file", data: { path: `${"$"}{workspace}/.env`, mime: "text/plain", settings: { example: `${"$"}{workspace}/.env.example`, names: ["LOG_LEVEL", "MAIL_KEY"] } } });
  await soon(() => expect(banner()).toContain(".env.example has 2 settings that are not in here: LOG_LEVEL and MAIL_KEY."));
  expect(banner()).not.toContain("quiet-value");
  await press(named("Add them at the end"));
  expect(text()).toBe("PORT=9\nHUSH=quiet-value\nLOG_LEVEL=info\nMAIL_KEY=\n");
  expect([banner(), mocks.host.text(".env")]).toEqual([null, "PORT=9\nHUSH=quiet-value"]);
});

it("tells Terminal how much came in, and no other app", async () => {
  expect([mocks.link.onOpen?.({ appId: "com.other", version: "1" } as never), mocks.link.onOpen?.({ appId: "dev.mini.terminal", version: "1" } as never)]).toEqual([false, true]);
  const from = { appId: "dev.mini.terminal" }, ask = { folder: mocks.host.dir, from: was, to: now, paths: ["src", "package.json"], examples: [".env.example"] };
  expect(await mocks.link.onCall?.("between", ask, from)).toEqual({ files: 4, commits: 2, changed: ["src"], names: ["LOG_LEVEL", "MAIL_KEY"] });
  await expect(mocks.link.onCall?.("between", { ...ask, from: "HEAD" }, from)).rejects.toThrow();
});

it("tells what a search among many files finds, while the keyboard stays in the field", async () => {
  for (let i = 0; i < 24; i++) mocks.host.put(`lib/f${i}.ts`, "x\n");
  mocks.host.commit("Many files"); now = mocks.host.run("rev-parse", "HEAD").trim();
  await show();
  await soon(() => expect(root.querySelector(".ci-find")).toBeTruthy());
  const field = root.querySelector(".ci-find") as HTMLInputElement, told = () => [...root.querySelectorAll('.ci-list .sr-only[role="status"]')].map((e) => e.textContent).filter(Boolean);
  const type = (v: string) => act(async () => { field.value = v; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await type("f23"); expect(told()).toEqual(["1 file found"]);
  await type("zzz"); expect(told()).toEqual(["No file matches “zzz”."]);
});
