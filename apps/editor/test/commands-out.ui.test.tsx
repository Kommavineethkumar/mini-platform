// @vitest-environment happy-dom
// Commands from the text to Terminal, through the app: a shell block of a Markdown page, step by step, and a line selected in a script.
// Each goes to a prompt in the document's folder and nothing runs. And the other way: Terminal's "Find in files" (`find.text`).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { findAsked } from "../src/commandsout/findAsked";
import { WORKSPACE } from "../src/paths";

const m = vi.hoisted(() => ({ stat: vi.fn(), read: vi.fn(), list: vi.fn(), watch: vi.fn(), write: vi.fn(), send: vi.fn(), request: vi.fn(), toast: vi.fn(), heard: new Map<string, (p: unknown) => void>(), files: {} as Record<string, string> }));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: m, context: { workspace: "ws-out" }, handle: () => () => {}, view: {}, settings: {}, call: async () => new Promise(() => {}), request: m.request, intents: { send: m.send },
  ui: { setTitle: () => {}, toast: m.toast, toastError: m.toast }, on: (name: string, fn: (p: unknown) => void) => { m.heard.set(name, fn); return () => {}; },
} }));

const slow = { timeout: 10_000 };
const rel = (p: string) => p.replace(/^\$\{workspace\}\/?/, "");
let root: HTMLDivElement;
const view = () => { const el = root.querySelector<HTMLElement>(".cm-editor"); const v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };
const open = async (...path: string[]) => {
  for (const name of path) {
    const row = () => root.querySelector<HTMLElement>(`.trow[title="${name}"]`);
    await vi.waitFor(() => expect(row()).not.toBeNull(), slow);
    await act(async () => { row()?.click(); });
  }
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).not.toBeNull(), slow);
  root.querySelector<HTMLElement>(".cm-content")?.blur();
};
const button = (words: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === words || b.getAttribute("aria-label")?.startsWith(words));
const press = async (words: string) => { await vi.waitFor(() => expect(button(words)).toBeTruthy(), slow); await act(async () => { button(words)?.click(); }); };
const select = async (words: string) => {
  const v = view(), from = v.state.doc.toString().indexOf(words);
  expect(from).toBeGreaterThanOrEqual(0);
  v.contentDOM.blur();
  await act(async () => { v.dispatch({ selection: { anchor: from, head: from + words.length } }); });
};
const README = "# Cart\n\n```bash\n# once\nnpm ci\nnpm test   # all of them\n```\n\n```ts\nconst a = 1;\n```\n\n```sh\nif true; then\n  ls\nfi\n```\n\nRun make first.\n";

beforeEach(async () => {
  localStorage.clear();
  m.files = { "apps/cart/README.md": README, "apps/cart/build.sh": "#!/bin/sh\nnpm run build # quick\ncp a b\n", "apps/cart/a.ts": "const go = 1;\n" };
  m.list.mockImplementation(async (p: string) => {
    const start = rel(p) ? `${rel(p)}/` : "";
    const names = new Map(Object.keys(m.files).filter((x) => x.startsWith(start)).map((x) => { const rest = x.slice(start.length); return [rest.split("/")[0], rest.includes("/") ? "dir" : "file"]; }));
    return [...names].map(([name, kind]) => ({ name, kind, size: 1, mtime: 0 }));
  });
  m.stat.mockResolvedValue({ kind: "file", size: 1, mtime: 1 });
  m.read.mockImplementation(async (p: string) => m.files[rel(p)]);
  m.send.mockReset(); m.send.mockResolvedValue({ ok: true });
  m.request.mockResolvedValue([{ id: "dev.mini.terminal", enabled: true }]);
  root = document.createElement("div");
  document.body.appendChild(root);
  await act(async () => { render(<App />, root); });
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("goes through a page's commands one at a time, in the page's folder and one terminal", async () => {
  await open("apps", "apps/cart", "apps/cart/README.md");
  await press("Preview");
  await vi.waitFor(() => expect(root.querySelector(".md .mk-shell")).not.toBeNull(), slow);
  expect(root.querySelectorAll(".md pre")).toHaveLength(3);
  expect(root.querySelectorAll(".md .mk-shell")).toHaveLength(1); // not the code of a language, nor a script over lines
  expect(root.querySelector(".mk-shell-next")).toBeNull();
  await press("Put the first of 2 commands in Terminal");
  const { data } = m.send.mock.calls[0][0];
  expect(m.send.mock.calls[0][0]).toEqual({ intent: "open.terminal", data: { cwd: `${WORKSPACE}/apps/cart`, command: "npm ci", steps: expect.any(String) } });
  const next = () => root.querySelector<HTMLButtonElement>(".mk-shell-next");
  await vi.waitFor(() => expect(next()?.textContent).toContain("Next command:npm test2 of 2"));
  m.send.mockResolvedValueOnce({ ok: false });
  await act(async () => { next()?.click(); });
  expect(next()?.textContent).toContain("npm test"); // it was not taken: it is still the next one
  await act(async () => { next()?.click(); });
  expect(m.send).toHaveBeenLastCalledWith({ intent: "open.terminal", data: { ...data, command: "npm test" } });
  await vi.waitFor(() => expect(next()).toBeNull());
});

it("offers a selected line of a shell script, and only one line that is a command", async () => {
  await open("apps", "apps/cart", "apps/cart/build.sh");
  await select("npm run build # quick");
  await press("Put in Terminal");
  expect(m.send).toHaveBeenCalledExactlyOnceWith({ intent: "open.terminal", data: { cwd: `${WORKSPACE}/apps/cart`, command: "npm run build" } });
  await select("cp a");
  expect(button("Put in Terminal")).toBeTruthy();
  await select("npm run build # quick\ncp a b");
  expect(button("Put in Terminal")).toBeUndefined();
  await select("#!/bin/sh");
  expect(button("Put in Terminal")).toBeUndefined();
});

it("keeps the bar as it was for other text, and has the row in More", async () => {
  await open("apps", "apps/cart", "apps/cart/a.ts");
  await select("go = 1");
  expect(button("Put in Terminal")).toBeUndefined();
  await press("More");
  const row = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((e) => e.textContent?.includes("Put the selection in Terminal"));
  await vi.waitFor(() => expect(row()).toBeTruthy());
  await act(async () => { row()?.click(); });
  expect(m.send).toHaveBeenCalledExactlyOnceWith({ intent: "open.terminal", data: { cwd: `${WORKSPACE}/apps/cart`, command: "go = 1" } });
});

it("in a Markdown file, offers a line of a shell block but not of the prose", async () => {
  await open("apps", "apps/cart", "apps/cart/README.md");
  await select("npm ci");
  await vi.waitFor(() => expect(button("Put in Terminal")).toBeTruthy());
  await select("make first");
  expect(button("Put in Terminal")).toBeUndefined();
});

it("opens Find in files with what Terminal had selected, also over an open search", async () => {
  const field = () => root.querySelector<HTMLInputElement>('input[aria-label="Find in files"]');
  const find = async (data: unknown) => { await act(async () => { m.heard.get("intent")?.({ intent: "find.text", data, from: "dev.mini.terminal" }); }); };
  await find({ text: "price" });
  await vi.waitFor(() => expect(field()?.value).toBe("price"), slow);
  await find({ text: " total " });
  await vi.waitFor(() => expect(field()?.value).toBe("total"), slow);
  await find({ text: "a\nb" });
  expect(field()?.value).toBe("total");
  for (const no of [null, {}, { text: 1 }, { text: " " }, { text: "x".repeat(201) }]) expect(findAsked(no)).toBeNull();
});
