// @vitest-environment happy-dom
// The actual Errors you can open hook, with a held panel module and only a fictional local log.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { LiveSession } from "../src/live";
import { DEFAULTS } from "../src/settings";

const f = vi.hoisted(() => {
  let release: () => void = () => {};
  const pending = new Promise<void>((done) => { release = done; });
  return { pending, release, loading: vi.fn(), toast: vi.fn(), toastError: vi.fn() };
});
vi.mock("@mini/sdk", () => ({ mini: { ui: { toast: f.toast, toastError: f.toastError } } }));
vi.mock("../src/live", () => ({ copyToClipboard: vi.fn() }));
vi.mock("../src/CommandsPanel", () => ({ CommandsPanel: () => null }));
vi.mock("../src/ProblemsPanel", async () => {
  f.loading(); await f.pending;
  return { ProblemsPanel: ({ focus }: { focus: boolean }) => <div data-problems-focus={String(focus)} /> };
});
import { useCommandLabs, type CommandLabs } from "../src/commandLabs";

const root = document.createElement("div");
const found = { words: "1 error", entry: { n: 1, cwd: "/fictional" }, result: { errors: 1, warnings: 0, files: [] } };
const session = { log: { found }, focus: vi.fn() } as unknown as LiveSession;
const openFile = vi.fn(), openLink = vi.fn(), showTerminal = vi.fn();
let labs: CommandLabs | undefined;
let settings = { ...DEFAULTS, labsOpenErrors: true };
function Harness() {
  labs = useCommandLabs({
    activeId: "fictional-session", session: () => session, settings: () => settings, over: false,
    snippets: [], openSnippet: vi.fn(), openFile, openLink, showTerminal,
    broadcasting: () => false, share: undefined, offered: () => false, opening: vi.fn(),
  });
  return <>{labs.button}{labs.panel}<input aria-label="Elsewhere" /></>;
}
afterEach(() => { f.release(); act(() => render(null, root)); root.remove(); });

const pressErrors = async () => {
  const button = root.querySelector<HTMLButtonElement>('button[aria-label="1 error to open"]');
  if (!button) throw new Error("Missing errors button");
  await act(async () => { button.click(); });
};

it("retires a loading Errors list on Lab Off even if On returns before the module arrives", async () => {
  document.body.append(root);
  await act(async () => { render(<Harness />, root); });
  await pressErrors();
  await vi.waitFor(() => expect(f.loading).toHaveBeenCalledTimes(1));
  const elsewhere = root.querySelector<HTMLInputElement>('input[aria-label="Elsewhere"]');
  if (!elsewhere) throw new Error("Missing alternate focus");
  elsewhere.focus();
  await act(async () => {
    settings = { ...settings, labsOpenErrors: false }; labs?.refresh();
    settings = { ...settings, labsOpenErrors: true }; labs?.refresh();
  });
  f.release();
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(root.querySelector("[data-problems-focus]")).toBeNull();
  expect(document.activeElement).toBe(elsewhere);
  expect(session.focus).not.toHaveBeenCalled();

  await pressErrors();
  await act(async () => { await vi.dynamicImportSettled(); });
  await vi.waitFor(() => expect(root.querySelector("[data-problems-focus]")).not.toBeNull());
  expect(openFile).not.toHaveBeenCalled();
  expect(openLink).not.toHaveBeenCalled();
  expect(showTerminal).not.toHaveBeenCalled();
});
