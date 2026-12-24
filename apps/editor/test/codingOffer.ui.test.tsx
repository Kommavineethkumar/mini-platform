// @vitest-environment happy-dom
// "This looks like a code project": once, only where no coding switch is on, and never again after an answer. And the coding keys in
// Keyboard shortcuts, found by other words.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, subs: new Set<(s: unknown) => void>(), git: false, openView: vi.fn(), update: vi.fn(async (_: Record<string, unknown>) => ({})), stat: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: {
  get settings() { return m.settings; }, on: (_: string, f: (s: unknown) => void) => { m.subs.add(f); return () => m.subs.delete(f); },
  ui: { openView: m.openView }, updateSettings: m.update,
} }));
vi.mock("../src/files", () => ({ fsx: { stat: m.stat } }));

let root: HTMLElement;
beforeEach(() => { vi.resetModules(); m.settings = { codingOffer: true }; m.git = false; m.openView.mockClear(); m.update.mockClear(); m.stat.mockReset().mockImplementation(async () => ({ exists: m.git })); root = document.body.appendChild(document.createElement("div")); });
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; });
const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
const show = async (...names: string[]) => {
  const { CodingOffer } = await import("../src/coding/CodingOffer"), entries = names.map((name) => ({ name }));
  act(() => render(<CodingOffer entries={entries} />, root)); await settle();
};
const press = async (words: string) => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent === words); if (!b) throw new Error(`no ${words}`); await act(async () => { b.click(); }); };

it.each(["package.json", "Cargo.toml", "pyproject.toml", "go.mod"])("says it in a folder with %s, without asking for more", async (file) => {
  await show("src", file);
  expect(root.textContent).toContain("This looks like a code project. Turn on Mini's coding extras?");
  expect(m.stat).not.toHaveBeenCalled();
});
it("knows a folder kept in git, and says nothing in any other", async () => {
  await show("notes.md"); expect(root.textContent).toBe("");
  act(() => render(null, root)); m.git = true;
  await show("notes.md"); expect(root.textContent).toContain("code project");
});
it("opens the Coding set, turns nothing on, and is answered with that", async () => {
  await show("package.json"); await press("See coding extras");
  expect(m.openView).toHaveBeenCalledWith({ app: "core", view: "settings", params: { section: "labs", row: "labs-set-coding" } });
  expect(m.update.mock.calls).toEqual([[{ codingOffer: false }]]);
  expect(root.textContent).toBe("");
});
it("Not now ends it for good, also when the answer could not be kept", async () => {
  m.update.mockRejectedValueOnce(new Error("offline")); vi.spyOn(console, "warn").mockImplementation(() => {});
  await show("package.json"); await press("Not now"); await settle();
  expect(root.textContent).toBe(""); expect(m.openView).not.toHaveBeenCalled();
  act(() => render(null, root)); await show("package.json"); expect(root.textContent).toBe("");
});
it("is quiet after an answer in another workspace, and once a coding switch is on", async () => {
  m.settings = { codingOffer: false }; await show("package.json"); expect(root.textContent).toBe("");
  act(() => render(null, root)); m.settings = { codingOffer: true, labsCommit: true }; await show("package.json"); expect(root.textContent).toBe("");
  act(() => render(null, root)); m.settings = { codingOffer: true }; await show("package.json"); expect(root.textContent).not.toBe("");
  m.settings = { codingOffer: true, labsRun: true }; await act(async () => { for (const f of m.subs) f(m.settings); }); expect(root.textContent).toBe("");
});

const keys = async () => { const { ShortcutsDialog } = await import("../src/keys/ShortcutsDialog"); act(() => render(<ShortcutsDialog tabLeaves={undefined} onTab={() => {}} onClose={() => {}} />, root)); };
const rows = () => [...document.querySelectorAll(".mini-keys dt")].map((x) => x.firstChild?.textContent);
const find = async (words: string) => { const i = document.querySelector<HTMLInputElement>('.mini-keys input'); if (!i) throw new Error("no field"); await act(async () => { i.value = words; i.dispatchEvent(new Event("input", { bubbles: true })); }); };
it("lists the coding keys that work now, and the rest behind one press", async () => {
  m.settings = { labsCommit: true }; await keys();
  expect(rows()).toContain("Review and commit"); expect(rows()).not.toContain("Run it again");
  const more = [...document.querySelectorAll("button")].find((b) => /^Show \d+ more that are off$/.test(b.textContent ?? ""))?.textContent ?? "";
  await press(more); expect(rows()).toContain("Run it again");
});
it.each([["rerun", "Run it again"], ["lint", "Run a command of this project"], ["git diff", "Changed files"], ["review changes", "Changed files"], ["stash", "Review and commit"], ["merge conflict", "Next merge conflict or error, or the one before"], ["definition", "Go to where a name is defined"], ["stack trace", "Next place from a pasted error, or the one before"]])("finds %s", async (words, row) => {
  await keys(); await find(words); expect(rows()).toContain(row);
});
it("names each switch as Labs does", async () => {
  const { CODING_KEYS } = await import("../src/keys/coding"), labs = readFileSync(resolve(__dirname, "../../../ui/shell/src/state/labs.ts"), "utf8");
  for (const r of CODING_KEYS) if (r.lab) expect(labs, r.lab).toContain(`name: "${r.lab}"`);
});
