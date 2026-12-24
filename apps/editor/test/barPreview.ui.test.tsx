// @vitest-environment happy-dom
// The bar knows the pane, a dry run in the Editor's pane (CONTRACT § 5): when the shell asks through `mini.bar.onPreview`,
// the Editor draws what a write or an open would do from the tabs and file tree it already holds, tells the shell what it
// drew, takes it away when asked, and writes, reads, opens and stores nothing for it.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

type Handler = (req: { action: string; input: Record<string, string | number | boolean> }) => { label?: string; end: () => void } | null;
const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), send: vi.fn() }));
const listeners = vi.hoisted(() => new Map<string, (data: unknown) => void>());
const bar = vi.hoisted(() => ({ handler: null as null | Handler, off: vi.fn() }));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: {}, fs: mocks, intents: { send: mocks.send }, context: { workspace: "ws-a" }, view: {}, handle: () => () => {},
  ui: { setTitle: () => {}, toast: () => {} },
  on: (event: string, cb: (data: unknown) => void) => { listeners.set(event, cb); return () => { listeners.delete(event); }; },
  bar: { onPreview: (h: Handler) => { bar.handler = h; return () => { bar.off(); if (bar.handler === h) bar.handler = null; }; } },
} }));

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

const { App } = await import("../src/App");
const CODE = "// util\nexport function total(items) {\n  let sum = 0;\n  for (const n of items) sum += n;\n  return sum;\n}\n";
let root: HTMLDivElement;
let disk: Record<string, string>;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };

beforeEach(async () => {
  listeners.clear(); vi.clearAllMocks(); bar.handler = null; localStorage.clear();
  disk = { "util.ts": CODE, "b.txt": "b\n" };
  mocks.list.mockImplementation(async () => Object.keys(disk).map((name) => ({ name, kind: "file", size: 1, mtime: 1 })));
  mocks.stat.mockImplementation(async (p: string) => {
    const f = disk[p.split("/").pop() ?? ""];
    if (f === undefined) throw Object.assign(new Error("not found"), { code: "not_found" });
    return { kind: "file", size: f.length, mtime: 1 };
  });
  mocks.read.mockImplementation(async (p: string) => disk[p.split("/").pop() ?? ""] ?? "");
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
  await act(async () => { listeners.get("command")?.({ name: "view.params", args: { params: { path: "util.ts" } } }); }); await flush();
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy());
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

const ask = async (action: string, input: Record<string, string | number | boolean>) => {
  let out: ReturnType<Handler> = null;
  await act(async () => { out = bar.handler?.({ action, input }) ?? null; });
  return out as ReturnType<Handler>;
};
const strip = () => root.querySelector(".bar-dry");
const calls = () => ({ write: mocks.write.mock.calls.length, read: mocks.read.mock.calls.length, stat: mocks.stat.mock.calls.length, list: mocks.list.mock.calls.length, send: mocks.send.mock.calls.length });

it("draws a write's changed lines on the open tab, answers the bar, and takes it away, touching nothing", async () => {
  expect(bar.handler).toBeTypeOf("function");
  const before = calls();
  const drawn = await ask("editor.write.v1", { path: "util.ts", content: CODE.replace("let sum = 0;", "let sum = 1;") });
  expect(drawn?.label).toBe("“util.ts” would change: 1 line added, 1 taken away");
  expect(strip()?.textContent).toContain("“util.ts” would change. Nothing has run yet.");
  expect([...root.querySelectorAll(".bar-dry-line")].map((l) => l.textContent)).toEqual(["−  let sum = 0;", "+  let sum = 1;"]);
  expect(strip()?.textContent).toContain("keeps no checkpoint first");
  expect(strip()?.textContent).toContain("For 10 minutes, Undo in the bar can put it back as it is now");
  expect(root.querySelector(".tab.dry-mark")?.getAttribute("title")).toBe("util.ts");
  expect(strip()?.querySelector("button, a, input, [tabindex]")).toBeNull();
  await act(async () => { drawn?.end(); });
  expect(strip()).toBeNull();
  expect(root.querySelector(".tab.dry-mark")).toBeNull();
  expect(calls()).toEqual(before);
  expect(root.querySelector(".cm-content")?.textContent).toContain("let sum = 0;");
});

it("draws a ghost tab for a file an open would bring in, and the line for one already open", async () => {
  const before = calls();
  const fresh = await ask("editor.open.v1", { path: "b.txt" });
  expect(fresh?.label).toBe("“b.txt” would open in a new tab");
  const ghost = root.querySelector(".tab.dry-ghost");
  expect(ghost?.textContent).toBe("b.txt");
  expect(ghost?.getAttribute("aria-hidden")).toBe("true");
  expect(root.querySelectorAll('.tabs li:not([aria-hidden])')).toHaveLength(1);
  const here = await ask("editor.open.v1", { path: "util.ts", line: 5 });
  expect(root.querySelector(".tab.dry-ghost")).toBeNull();
  expect(here?.label).toBe("“util.ts” is already in front; the cursor would go to line 5");
  expect(root.querySelector(".bar-dry-line.at")?.textContent).toBe("5return sum;");
  await act(async () => { here?.end(); });
  expect(strip()).toBeNull();
  expect(calls()).toEqual(before);
  expect(root.querySelectorAll('.tabs li:not([aria-hidden])')).toHaveLength(1);
});

it("draws nothing for the Editor's reads or for an action it does not know, and stops listening when it goes", async () => {
  expect(await ask("editor.read.v1", { path: "util.ts" })).toBeNull();
  expect(await ask("notes.create.v1", { text: "x" })).toBeNull();
  expect(strip()).toBeNull();
  act(() => render(null, root));
  expect(bar.off).toHaveBeenCalled();
});
