// @vitest-environment happy-dom
// Half-remembered (labs.recall), "Settings › Privacy › Clear history for both": Delete browsing data also takes the sites kept
// in the layout history from that range, says so in the Kinds row's help and under the op's count while the lab is on, and
// says nothing of it with the lab off.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { ClearHistory } from "./Privacy";
import { RECALL_KEY } from "../../state/layoutRecall";
import { __resetRecallForTests } from "../../state/layoutRecallStore";
import { noteOpened, openedList } from "../../state/openedLately";
import { BROWSED_CLEAR_NOTE } from "../../state/recallBrowsingCleared";
import { BROWSER_APP, labRecall } from "../../state/labs";

let root: HTMLElement;
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); });
const button = (t: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent === t);
const click = async (b: HTMLElement | undefined) => { await act(async () => { must(b).click(); }); await settle(); };
const URL1 = "https://harbourferries.example/timetable";

/** One layout kept a minute ago with a Browser page beside Notes. */
function keepOne() {
  const t = Date.now() - 60_000;
  const entry = {
    id: "rc_1", at: t, until: t, workspace: "", mode: 2, weights: [1, 1], who: true, sig: `||2|1/1|0:${BROWSER_APP}/main,1:notes/main|`,
    panes: [{ col: 0, appId: BROWSER_APP, viewId: "main", app: "Browser", params: { url: URL1 } }, { col: 1, appId: "notes", viewId: "main", app: "Notes", params: { noteId: "n1" } }],
  };
  localStorage.setItem(RECALL_KEY, JSON.stringify({ entries: [entry] }));
}
const storedUrls = () => (JSON.parse(localStorage.getItem(RECALL_KEY) ?? "{\"entries\":[]}").entries as { panes: { params?: { url?: string } }[] }[])
  .flatMap((e) => e.panes.map((p) => p.params?.url)).filter((u): u is string => typeof u === "string");

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  __resetRecallForTests();
  keepOne();
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); labRecall.value = false; __resetRecallForTests(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("with the lab on, says the layout history is covered and how many pages the clear took out of it", async () => {
  labRecall.value = true;
  vi.spyOn(api, "clearBrowsingHistory").mockResolvedValue({ cleared: 12 });
  act(() => render(h(ClearHistory, {}), root));
  await click(root.querySelector<HTMLElement>('[data-setting="delete-history-kinds"] .set-help-btn') ?? undefined);
  expect(root.textContent).toContain(BROWSED_CLEAR_NOTE);
  await click(button("Delete history")[0]);
  await click(button("Delete history").at(-1));
  expect(root.querySelector("[data-cleared]")?.textContent).toBe("Cleared 12 visits. Took 1 page out of your layout history. Those layouts keep only the apps.");
  expect(storedUrls()).toEqual([]);
});

it("with the lab off, says nothing of it, though the kept pages still go", async () => {
  vi.spyOn(api, "clearBrowsingHistory").mockResolvedValue({ cleared: 12 });
  act(() => render(h(ClearHistory, {}), root));
  await click(root.querySelector<HTMLElement>('[data-setting="delete-history-kinds"] .set-help-btn') ?? undefined);
  expect(root.textContent).not.toContain(BROWSED_CLEAR_NOTE);
  await click(button("Delete history")[0]);
  await click(button("Delete history").at(-1));
  expect(root.querySelector("[data-cleared]")?.textContent).toBe("Cleared 12 visits.");
  expect(storedUrls()).toEqual([]);
});

it("leaves the layout history alone when the host refused the clear", async () => {
  labRecall.value = true;
  vi.spyOn(api, "clearBrowsingHistory").mockRejectedValue(new Error("locked"));
  act(() => render(h(ClearHistory, {}), root));
  await click(button("Delete history")[0]);
  await click(button("Delete history").at(-1));
  expect(storedUrls()).toEqual([URL1]);
});

it("takes the pages opened from the launcher out of its list too, and leaves the notes", async () => {
  vi.spyOn(api, "clearBrowsingHistory").mockResolvedValue({ cleared: 1 });
  noteOpened({ id: `history:${BROWSER_APP}:${URL1}`, kind: "history", title: "Timetable", appId: BROWSER_APP, url: URL1 }, "a");
  noteOpened({ id: "note:dev.mini.notes:1", kind: "note", title: "Trip", appId: "dev.mini.notes", ref: "1" }, "a");
  act(() => render(h(ClearHistory, {}), root));
  await click(button("Delete history")[0]);
  await click(button("Delete history").at(-1));
  expect(openedList.value.map((o) => o.title)).toEqual(["Trip"]);
});
