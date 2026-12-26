// @vitest-environment happy-dom
// "Show in Files" from another app (`show.file`), through the whole app: the file chosen in its folder with its preview, or the
// folder itself, on a Files that is open and on one the hand-off opened. Edits that are not saved are asked about first, as by
// every other way of leaving a file.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { contentHash } from "../src/core";
import { WORKSPACE } from "../src/policy";

const f = vi.hoisted(() => ({ on: new Map<string, (data: unknown) => void>(), launched: null as null | { intent: string; data: unknown }, workspace: "ws-a" }));
const ROOT = "/home/ada/mini";
const files = ["README.md", "src/lib/deep.ts", "src/main.ts"];
const isDir = (p: string) => p === "" || files.some((x) => x.startsWith(`${p}/`));
const api = vi.hoisted(() => ({ list: vi.fn(), read: vi.fn() }));
vi.mock("../src/api", () => ({ explain: (e: unknown) => String((e as Error).message), api: {
  ...api, recent: async () => ({ items: [] }), bookmarks: async () => ({ bookmarks: [] }), checkpoints: async () => ({ checkpoints: [] }), search: async () => ({ results: [] }),
} }));
vi.mock("@mini/sdk", () => ({ mini: {
  get context() { return { workspace: f.workspace }; },
  view: { get params() { return f.launched ?? {}; }, slot: "full-page" },
  on: (event: string, cb: (data: unknown) => void) => {
    const first = !f.on.has(event);
    if (event === "command" || event === "intent") f.on.set(event, cb);
    if (event === "intent" && first && f.launched) { const i = f.launched; queueMicrotask(() => cb(i)); }
    return () => { if (f.on.get(event) === cb) f.on.delete(event); };
  },
  handle: () => () => {}, ui: { setTitle: () => {}, toast: () => {}, toastError: () => {} }, intents: { send: async () => ({ ok: true }) },
  fs: { stat: async (p: string) => {
    const r = p === WORKSPACE || p === ROOT ? "" : p.startsWith(`${WORKSPACE}/`) ? p.slice(WORKSPACE.length + 1) : p.startsWith(`${ROOT}/`) ? p.slice(ROOT.length + 1) : null;
    if (r === null) throw Object.assign(new Error("outside"), { code: "forbidden" });
    return files.includes(r) ? { exists: true, kind: "file", name: r.split("/").pop() } : isDir(r) ? { exists: true, kind: "dir", name: r.split("/").pop() || "mini" } : { exists: false };
  } },
} }));
const { App } = await import("../src/App");
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as never;

const host = document.createElement("div");
const inSight = vi.fn();
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const open = async () => { await act(async () => { render(<App />, host); }); await flush(); };
const hand = async (path: unknown) => {
  const params = { intent: "show.file", data: { path }, from: "dev.mini.editor" };
  await act(async () => { f.on.get("command")?.({ name: "view.params", args: params }); f.on.get("intent")?.(params); });
  await flush();
};
const rows = () => [...host.querySelectorAll('[role="option"]')].map((r) => r.getAttribute("data-flip-key"));
const chosen = () => host.querySelector('[role="option"][aria-selected="true"]')?.getAttribute("data-flip-key");
const button = (words: string) => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === words || x.getAttribute("aria-label") === words); if (!b) throw new Error(`no ${words}`); return b; };

beforeEach(() => {
  document.body.append(host); f.on.clear(); f.launched = null; inSight.mockClear();
  HTMLElement.prototype.scrollIntoView = function () { inSight(this.dataset.flipKey); };
  api.list.mockReset().mockImplementation(async (path: string) => {
    const at = path ? `${path}/` : "";
    const names = [...new Set(files.filter((x) => x.startsWith(at)).map((x) => x.slice(at.length).split("/")[0] ?? ""))];
    return { path, entries: names.map((name) => ({ path: at + name, name, kind: files.includes(at + name) ? "file" : "dir", size: 3, mtime: 1, hidden: false, blocked: false })) };
  });
  api.read.mockReset().mockImplementation(async (path: string) => ({ path, preview: { kind: "code", content: `in ${path}`, size: 3 }, revision: contentHash(`in ${path}`) }));
});
afterEach(() => { render(null, host); host.remove(); });

it("shows the file chosen in its folder, in sight and with its preview, however its path is written", async () => {
  await open();
  for (const [path, file, list] of [
    [`${ROOT}/src/lib/deep.ts`, "src/lib/deep.ts", ["src/lib/deep.ts"]],
    [`${WORKSPACE}/src/main.ts`, "src/main.ts", ["src/lib", "src/main.ts"]],
    ["README.md", "README.md", ["README.md", "src"]],
  ] as const) {
    await hand(path);
    expect(rows()).toEqual(list);
    expect(chosen()).toBe(file);
    expect(host.querySelector('[aria-label="File preview"]')?.textContent).toContain(`in ${file}`);
    expect(inSight).toHaveBeenLastCalledWith(file);
  }
});

it("shows a folder itself, with no file chosen", async () => {
  await open();
  await hand(`${ROOT}/src`);
  expect(rows()).toEqual(["src/lib", "src/main.ts"]);
  expect(chosen()).toBeUndefined();
  await hand(ROOT);
  expect(rows()).toEqual(["README.md", "src"]);
});

it("opened by the hand-off, it shows that file and not the first one", async () => {
  f.launched = { intent: "show.file", data: { path: `${ROOT}/src/main.ts` } };
  await open();
  expect(chosen()).toBe("src/main.ts");
  expect(rows()).toEqual(["src/lib", "src/main.ts"]);
  expect(api.read.mock.calls).toEqual([["src/main.ts"]]);
});

it("leaves a filter, so the folder around the file is what shows", async () => {
  await open();
  const input = host.querySelector<HTMLInputElement>('[aria-label="Filter and search workspace files"]');
  if (!input) throw new Error("no filter");
  await act(async () => { input.value = "zzz"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await hand("src/main.ts");
  expect(input.value).toBe("");
  expect(rows()).toEqual(["src/lib", "src/main.ts"]);
});

it("says plainly when the file is somewhere else or gone, and stays where it is", async () => {
  await open();
  await hand("/etc/hosts");
  expect(host.textContent).toContain("hosts is not in your workspace folder, so Files can't show it.");
  await hand("src/old.ts");
  expect(host.textContent).toContain("old.ts is no longer in your workspace folder.");
  expect(host.textContent).not.toContain("hosts is not in");
  expect(rows()).toEqual(["README.md", "src"]);
});

it("asks before it leaves edits that are not saved", async () => {
  await open();
  await act(async () => { button("Edit").click(); });
  const area = host.querySelector("textarea");
  if (!area) throw new Error("no editor");
  await act(async () => { area.value = "mine"; area.dispatchEvent(new Event("input", { bubbles: true })); });
  await hand("src/main.ts");
  expect(document.querySelector('[role="dialog"], [role="alertdialog"]')).not.toBeNull();
  expect(chosen()).toBe("README.md");
  expect(host.querySelector("textarea")?.value).toBe("mine");
});
