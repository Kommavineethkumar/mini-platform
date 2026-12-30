// @vitest-environment happy-dom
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
vi.mock("../src/OutputFilterPanel", async () => {
  f.loading(); await f.pending;
  return { OutputFilter: ({ n }: { n: number }) => <div data-filter={n} /> };
});
import { useCommandLabs, type CommandLabs } from "../src/commandLabs";

const root = document.createElement("div");
const entry = { n: 1, command: "fictional-output" };
const session = { log: { log: { last: entry, entries: [entry] } }, focus: vi.fn() } as unknown as LiveSession;
let labs: CommandLabs | undefined;
let settings = { ...DEFAULTS, labsOutputFilter: true };
function Harness() {
  labs = useCommandLabs({
    activeId: "fictional-session", session: () => session, settings: () => settings, over: false,
    snippets: [], openSnippet: vi.fn(), openFile: vi.fn(), openLink: vi.fn(), showTerminal: vi.fn(),
    broadcasting: () => false, share: undefined, offered: () => false, opening: vi.fn(),
  });
  return labs.filter({ x: 0, y: 0, w: 1, h: 1 });
}
afterEach(() => { f.release(); act(() => render(null, root)); root.remove(); });

it("retires a loading output filter on Lab Off even if On returns before the module arrives", async () => {
  document.body.append(root);
  await act(async () => { render(<Harness />, root); });
  if (!labs) throw new Error("No command labs");
  await act(async () => { labs?.filterLast(); });
  await vi.waitFor(() => expect(f.loading).toHaveBeenCalledTimes(1));
  expect(root.querySelector("[data-filter]")).toBeNull();
  await act(async () => {
    settings = { ...settings, labsOutputFilter: false }; labs?.refresh();
    settings = { ...settings, labsOutputFilter: true }; labs?.refresh();
  });
  f.release();
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(root.querySelector("[data-filter]")).toBeNull();

  await act(async () => { labs?.filterLast(); await vi.dynamicImportSettled(); });
  await vi.waitFor(() => expect(root.querySelector("[data-filter]")?.getAttribute("data-filter")).toBe("1"));
});
