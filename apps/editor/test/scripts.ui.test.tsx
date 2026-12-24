// @vitest-environment happy-dom
// Scripts in the project's own files and the tests of a test file, through the app: a Run beside each one, and More for the keyboard.
// Both only hand the command to Terminal, which puts it at the prompt; with Run and fix on (Labs) they run it.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { WORKSPACE } from "../src/paths";

const mocks = vi.hoisted(() => ({ stat: vi.fn(), read: vi.fn(), list: vi.fn(), watch: vi.fn(), write: vi.fn(), send: vi.fn(), request: vi.fn(), toast: vi.fn(), call: vi.fn(async (_action: string, _input: unknown): Promise<unknown> => new Promise(() => {})), settings: {} as Record<string, unknown>, files: {} as Record<string, string> }));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, context: { workspace: "ws-scripts" }, handle: () => () => {}, view: {}, get settings() { return mocks.settings; }, call: mocks.call, request: mocks.request, intents: { send: mocks.send },
  ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toast }, on: () => () => {},
} }));

const rel = (p: string) => p.replace(/^\$\{workspace\}\/?/, "");
let root: HTMLDivElement;
const view = () => { const el = root.querySelector<HTMLElement>(".cm-editor"); const v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };
const runs = () => [...root.querySelectorAll<HTMLButtonElement>(".cm-run")];
const open = async (...path: string[]) => {
  for (const name of path) {
    const row = () => root.querySelector<HTMLElement>(`.trow[title="${name}"]`);
    await vi.waitFor(() => expect(row()).not.toBeNull());
    await act(async () => { row()?.click(); });
  }
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).not.toBeNull(), { timeout: 10_000 });
  await new Promise((r) => { requestAnimationFrame(r); });
  root.querySelector<HTMLElement>(".cm-content")?.blur();
};
// Without focus: happy-dom reports a selection change in the middle of a CodeMirror update, which a focused editor refuses.
const caret = async (words: string) => { const v = view(); v.contentDOM.blur(); await act(async () => { v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf(words) } }); }); };
const more = async (words = "Put this script in Terminal") => {
  await act(async () => { root.querySelector<HTMLElement>('button[aria-label="More"]')?.click(); });
  // With more rows than fit, the rarer ones wait behind More….
  await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((e) => e.textContent?.startsWith("More…"))?.click(); });
  return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((e) => e.textContent?.includes(words));
};
const shut = async () => { await act(async () => { root.querySelector<HTMLElement>('button[aria-label="More"]')?.click(); }); };
const PKG = '{\n  "name": "web",\n  "scripts": {\n    "dev": "vite",\n    "test": "vitest"\n  }\n}\n';

const CART = 'import { describe, it } from "vitest";\ndescribe("cart", () => {\n  it("adds up", () => {\n    total([]);\n  });\n  it(name, () => {});\n});\n';

beforeEach(async () => {
  localStorage.clear();
  mocks.files = { "package.json": '{"packageManager":"pnpm@9"}', "web/package.json": PKG, Makefile: "build:\n\tcc a.c\n", "notes.txt": "build:\n", "shop/package.json": '{"devDependencies": {"vitest": "3"}}', "shop/cart.test.ts": CART };
  mocks.settings = {}; mocks.call.mockClear();
  mocks.list.mockImplementation(async (p: string) => {
    const start = rel(p) ? `${rel(p)}/` : "";
    const names = new Map(Object.keys(mocks.files).filter((x) => x.startsWith(start)).map((x) => { const rest = x.slice(start.length); return [rest.split("/")[0], rest.includes("/") ? "dir" : "file"]; }));
    return [...names].map(([name, kind]) => ({ name, kind, size: 1, mtime: 0 }));
  });
  mocks.stat.mockResolvedValue({ kind: "file", size: 1, mtime: 1 });
  mocks.read.mockImplementation(async (p: string) => mocks.files[rel(p)]);
  mocks.send.mockReset(); mocks.send.mockResolvedValue({ ok: true });
  mocks.request.mockResolvedValue([{ id: "dev.mini.terminal", enabled: true }, { id: "dev.mini.files", enabled: true }]);
  root = document.createElement("div");
  document.body.appendChild(root);
  await act(async () => { render(<App />, root); });
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("marks each script of a package.json, and a press hands the command to Terminal in that folder, not to run", async () => {
  await open("web", "web/package.json");
  await vi.waitFor(() => expect(runs()).toHaveLength(2), { timeout: 5000 });
  expect(runs()[0]?.closest(".cm-line")?.textContent).toContain('"dev": "vite"');
  await vi.waitFor(() => expect(runs()[0]?.title).toBe("Puts “pnpm run dev” at the prompt of a new terminal in this folder. Press Enter there to run it."));
  await act(async () => { runs()[1]?.click(); });
  expect(mocks.send).toHaveBeenCalledExactlyOnceWith({ intent: "open.terminal", data: { cwd: `${WORKSPACE}/web`, command: "pnpm run test" } });
  expect(view().state.doc.toString()).toBe(PKG);
});

it("follows the text while it is edited, and stays away from the text itself", async () => {
  await open("web", "web/package.json");
  await vi.waitFor(() => expect(runs()).toHaveLength(2), { timeout: 5000 });
  const v = view(), at = v.state.doc.toString().indexOf('    "test"');
  await act(async () => { v.dispatch({ changes: { from: at, insert: '    "lint": "biome",\n' } }); });
  await vi.waitFor(() => expect(runs()).toHaveLength(3));
  expect(v.state.doc.toString()).not.toContain("Run");
});

it("from the keyboard it is in More, only with the caret on a script", async () => {
  await open("web", "web/package.json");
  await vi.waitFor(() => expect(runs()).toHaveLength(2), { timeout: 5000 });
  await caret('"name"');
  expect(await more()).toBeUndefined();
  await shut();
  await caret("vitest");
  const row = await more();
  expect(row?.textContent).toContain("pnpm run test");
  await act(async () => { row?.click(); });
  expect(mocks.send).toHaveBeenCalledWith({ intent: "open.terminal", data: { cwd: `${WORKSPACE}/web`, command: "pnpm run test" } });
});

it("a Makefile has them too, and another file with the same text does not", async () => {
  await open("Makefile");
  await vi.waitFor(() => expect(runs()).toHaveLength(1));
  await act(async () => { runs()[0]?.click(); });
  expect(mocks.send).toHaveBeenCalledWith({ intent: "open.terminal", data: { cwd: `${WORKSPACE}/`, command: "make build" } });
  await open("notes.txt");
  await vi.waitFor(() => expect(view().state.doc.toString()).toBe("build:\n"));
  await new Promise((r) => { setTimeout(r, 50); });
  expect(runs()).toHaveLength(0);
});

it("without Terminal there is nothing to press", async () => {
  mocks.request.mockResolvedValue([{ id: "dev.mini.files", enabled: true }]);
  await open("Makefile");
  await new Promise((r) => { setTimeout(r, 100); });
  expect(runs()).toHaveLength(0);
  await caret("build");
  expect(await more()).toBeUndefined();
});

it("a test file has one at each test, each group and its first line, for the project's own runner in its own folder", async () => {
  await open("shop", "shop/cart.test.ts");
  await vi.waitFor(() => expect(runs()).toHaveLength(3), { timeout: 5000 });
  expect(runs().map((r) => `${r.closest(".cm-line")?.textContent?.trim().slice(0, 10)} | ${r.textContent}`)).toEqual(['import { d | Run file', 'describe(" | Run', 'it("adds u | Run']);
  expect(runs()[2]?.title).toBe("Puts the command for this test at the prompt of a new terminal. Press Enter there to run it.\npnpm exec vitest run cart.test.ts -t '^ ?cart adds up$'");
  await act(async () => { runs()[2]?.click(); });
  expect(mocks.send).toHaveBeenCalledExactlyOnceWith({ intent: "open.terminal", data: { cwd: `${WORKSPACE}/shop`, command: "pnpm exec vitest run cart.test.ts -t '^ ?cart adds up$'" } });
});

it("from the keyboard, the caret anywhere in a test offers that test, and elsewhere the whole file", async () => {
  await open("shop", "shop/cart.test.ts");
  await vi.waitFor(() => expect(runs()).toHaveLength(3), { timeout: 5000 });
  await caret("import");
  expect((await more("Put the tests in this file in Terminal"))?.textContent).toContain("cart.test.ts, to run with Enter");
  await shut();
  await caret("total(");
  const row = await more("Put this test in Terminal");
  expect(row?.textContent).toContain("adds up, to run with Enter");
  await act(async () => { row?.click(); });
  expect(mocks.send).toHaveBeenCalledExactlyOnceWith({ intent: "open.terminal", data: { cwd: `${WORKSPACE}/shop`, command: "pnpm exec vitest run cart.test.ts -t '^ ?cart adds up$'" } });
});

it("with Run and fix on, a press runs it there, and nothing is left at a prompt", async () => {
  mocks.settings = { labsRun: true };
  act(() => render(null, root));
  await act(async () => { render(<App />, root); });
  await open("shop", "shop/cart.test.ts");
  await vi.waitFor(() => expect(runs()).toHaveLength(3), { timeout: 5000 });
  expect(runs()[2]?.title).toContain("Runs this test in Terminal and marks what failed here.");
  await act(async () => { runs()[2]?.click(); });
  await vi.waitFor(() => expect(mocks.call).toHaveBeenCalledWith("terminal.task.run.v1", { command: "pnpm exec vitest run cart.test.ts -t '^ ?cart adds up$'", cwd: `${WORKSPACE}/shop` }), { timeout: 5000 });
  expect(mocks.send).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(root.querySelector(".status .ed-run")?.textContent).toContain("“adds up”"));
  expect((await more("Run the tests in this file"))?.textContent).toContain("cart.test.ts");
});
