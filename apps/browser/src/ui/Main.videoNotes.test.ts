// Notes on a video (Labs) in the Browser's own bar, menu and command bar: nothing with the switch off; on, a chip while the page has a
// long video, one row in the menu, the panel beside the page, and never for an Agent's tab.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const start = vi.fn(), goToMoment = vi.fn(async (_u: string) => false);
vi.mock("../videoNotes", () => ({ startVideoNotes: start, stopVideoNotes: vi.fn(), goToMoment }));
vi.mock("./VideoNotes", () => ({ VideoNotes: ({ tab }: { tab: { id: string } }) => h("aside", { class: "vn" }, tab.id) }));
vi.mock("../shell", async (orig) => ({ ...(await orig<typeof import("../shell")>()), postShell: () => {} }));

import { Main } from "./Main";
import { videoHere } from "../videoNotesGate";
import { ready as init, mini } from "../mini";
import { boot, dispatch, settings, tabs, uid } from "../state";

// biome-ignore lint/suspicious/noExplicitAny: a band command's input and answer are whatever that command takes
const handlers = new Map<string, (input: unknown, ctx?: unknown) => unknown>();
let root: HTMLElement;
let spy: { mockRestore(): void };
const settle = () => new Promise((r) => setTimeout(r, 40));
const open = async (url: string, extra: { agent?: boolean } = {}) => {
  const id = uid("tab");
  await act(async () => { await dispatch({ type: "open", id, url, private: false, agent: !!extra.agent, activate: true, now: Date.now() }); await settle(); });
  return id;
};
const turn = (on: boolean) => act(async () => { settings.value = { ...settings.value, labsVideoNotes: on }; await settle(); });
const found = (tabId: string, n: number, x = {}) => act(async () => { videoHere.value = { tabId, n, ...x }; await settle(); });
const pressBand = (id: string) => act(async () => { await handlers.get("toolbar.item")?.({ id }); await settle(); });
const panel = () => document.querySelector(".vn"), chip = () => document.querySelector<HTMLElement>(".vn-chip");
beforeEach(async () => {
  handlers.clear(); start.mockClear(); await init(); await boot({ wipePrivate: false });
  const handle = mini.handle.bind(mini);
  // biome-ignore lint/suspicious/noExplicitAny: as above
  spy = vi.spyOn(mini, "handle").mockImplementation((name: string, fn: any) => { handlers.set(name, fn); return handle(name, fn); });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(h(Main, {}), root); await settle(); });
});
afterEach(async () => { await turn(false); render(null, root); root.remove(); spy.mockRestore(); document.body.innerHTML = ""; });

it("with the switch off starts nothing, shows nothing and opens nothing", async () => {
  const id = await open("https://school.example/lesson"); await found(id, 2);
  expect(start).not.toHaveBeenCalled(); expect(chip()).toBeNull();
  await pressBand("videoNotes"); await pressBand("menu:videoNotes"); expect(panel()).toBeNull();
  await expect(handlers.get("browser.video.notes.v1")?.({}, { actor: { kind: "user" } })).rejects.toThrow("Turn on Notes on a video in Labs first.");
});
it("shows the chip for the tab in front, and a press opens and closes the panel while the page makes room", async () => {
  await turn(true); expect(start).toHaveBeenCalled();
  const id = await open("https://school.example/lesson"); await found("another", 1); expect(chip()).toBeNull();
  await found(id, 2); expect(chip()?.textContent).toBe("Video notes · 2"); const page = document.querySelector(".br-page"); expect(page?.hasAttribute("data-fill-width")).toBe(true);
  await act(async () => { chip()?.click(); await settle(); }); expect(panel()?.textContent).toBe(id); expect(page?.hasAttribute("data-fill-width")).toBe(false); expect(chip()?.getAttribute("aria-pressed")).toBe("true");
  const other = await open("https://school.example/other"); expect(panel()).toBeNull();
  await act(async () => { await dispatch({ type: "activate", id, now: Date.now() } as never); await settle(); }); expect(tabs.value.activeId).toBe(id); expect(panel()?.textContent).toBe(id); void other;
  await pressBand("videoNotes"); expect(panel()).toBeNull();
});
it("has only a menu row for a video in another site's frame, and refuses an agent and an agent's tab", async () => {
  await turn(true); const id = await open("https://school.example/lesson"); await found(id, 0, { framed: true });
  expect(chip()).toBeNull(); await pressBand("menu:videoNotes"); expect(panel()).not.toBeNull();
  const run = handlers.get("browser.video.notes.v1"); expect(await run?.({}, { actor: { kind: "user" } })).toEqual({ ok: true, message: "" });
  await expect(run?.({}, { actor: { kind: "agent" } })).rejects.toThrow("Only you can run this");
  const theirs = await open("https://school.example/lesson", { agent: true }); await found(theirs, 0); await pressBand("menu:videoNotes"); expect(panel()).toBeNull();
});
