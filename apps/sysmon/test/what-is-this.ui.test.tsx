// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { folderAdvice } from "../src/core/folderAdvice";
import { Live } from "../src/live";
import { App } from "../src/ui/App";
import { fakeDeps, snapshot } from "./fixtures";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));
const ask = (row: string) => { const b = root.querySelector<HTMLButtonElement>(`button[aria-label="What is this? ${row}"]`); if (!b) throw new Error(`nothing to ask about ${row}`); return b; };
const said = () => [...root.querySelectorAll(".bar-about")].map((x) => x.textContent);
const press = (b: HTMLElement) => act(() => { b.click(); });

async function mount(openPage?: () => void) {
  const live = new Live(fakeDeps([snapshot({ t: 1000 }), snapshot({ t: 3000 })]).deps);
  await live.start();
  const actions = { copy: vi.fn(async () => true), openCacheFolder: vi.fn(async () => {}), clearCaches: vi.fn(async () => ({ freedBytes: 0, folders: 0, skippedRunning: [] })), ...(openPage ? { openPage } : {}) };
  await act(() => { render(<App mode="diagnostics" live={live} actions={actions} appVersion="1" openDiagnostics={vi.fn()} />, root); });
  return live;
}

it("every folder Mini counts can be explained, and one this version does not know offers nothing", () => {
  for (const c of snapshot().disk.categories) expect(folderAdvice(c.id)?.help, c.id).toMatch(/^[A-Z].*\.$/);
  for (const id of ["attic", "constructor", ""]) expect(folderAdvice(id)).toBeNull();
});

it("a folder's row says what it holds and opens the page where it is made smaller; one answer at a time, and it survives a reading", async () => {
  const openPage = vi.fn();
  const live = await mount(openPage);
  expect(said()).toEqual([]);
  await press(ask("Engine packs"));
  expect(ask("Engine packs").getAttribute("aria-expanded")).toBe("true");
  expect(document.getElementById(ask("Engine packs").getAttribute("aria-controls") ?? "")?.textContent).toContain("Remove one you do not use.");
  await act(async () => { await live.tick(); });
  expect(said()).toHaveLength(1);
  const go = [...root.querySelectorAll<HTMLButtonElement>(".bar-about button")][0];
  expect(go?.textContent).toBe("Open browser engines");
  if (go) await press(go);
  expect(openPage).toHaveBeenCalledWith({ view: "settings", params: { section: "engine", row: "engines-list" } });
  await press(ask("Mini data"));
  expect(said()).toEqual([expect.stringContaining("What you made and chose in Mini")]);
  await press(ask("Mini data"));
  expect(said()).toEqual([]);
});

it("a part of Mini in Memory right now is explained too, and without a way to open pages there is no button", async () => {
  await mount();
  await press(ask("Terminals"));
  expect(said()[0]).toContain("press Ctrl C in the terminal");
  await press(ask("Engine packs"));
  expect(root.querySelector(".bar-about button")).toBeNull();
});
