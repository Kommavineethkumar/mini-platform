// @vitest-environment happy-dom
// "Get ready for what is next" (Labs, labsGetReady) in the whole app: one card in Up next, shortly before a meeting.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, ben, button, buttons, click, lab, me, press, root, row, setLabs, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { bringKey } from "../src/bring";
import { stepId } from "../src/cameOfIt";
import { pointId } from "../src/talk";

// Wednesday 7 February 2024. The weekly planning is at twelve; last time was 31 January.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const settle = (ms = 10) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const key = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const first = on(-7, 12);
const point = (n: number, text: string, start: number) => ({ id: pointId(key(n), asha.id), seq: n, by: asha.id, value: { text, event: "a", start, of: first, at: n * 1000, name: asha.name } });
const step = (n: number, text: string, who: typeof me, start: number) => ({ id: stepId(key(n), asha.id), seq: n, by: asha.id, value: { text, event: "a", start, of: first, at: n * 1000, name: asha.name, who } });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); };
const card = () => root.querySelector<HTMLElement>(".get-ready");
const parts = () => [...root.querySelectorAll(".gr-part")].map((p) => p.textContent);

beforeEach(() => {
  setUp(on(7, 11, 40));
  lab.settings = { labsGetReady: true, labsBring: true };
  lab.apps = [{ id: "dev.mini.notes" }];
  lab.shared.rows = [row("a", { title: "Planning", host: asha, attendees: [me, ben], start: first, end: first + 3_600_000, repeat: "weekly" })];
  lab.talk.rows = [point(1, "The launch date", on(7, 12)), point(2, "Hiring", on(0, 12)), step(3, "Send the numbers", me, on(0, 12))];
  const note = (n: number) => ({ id: `b${n}`, title: `Note ${n}`, what: { kind: "view", app: "dev.mini.notes", view: "main", params: { noteId: `n${n}` } }, day: "2024-02-07", at: n });
  lab.kv.set(bringKey("team", "a"), { v: 1, items: [note(1), note(2)] });
});
afterEach(tearDown);

it("is not there while the switch is off, and comes with it", async () => {
  lab.settings = { labsBring: true };
  await start();
  expect(card()).toBeNull();
  // Twenty minutes ahead is not near enough for Up next by itself.
  expect(root.querySelector(".next")).toBeNull();
  await setLabs({ labsGetReady: true });
  await settle();
  expect(card()).toBeTruthy();
});

it("gathers who, what to talk about, what last time left and what to have ready, and opens it all", async () => {
  await start();
  expect(root.querySelector(".gr-who")?.textContent).toBe("With Asha and Ben.");
  expect(parts()).toEqual([
    "To talk aboutThe launch date", expect.stringMatching(/^Left from .*31.*HiringNot talked about yetSend the numbersYou$/), "Have readyOpen all 2Note 1In NotesNote 2In Notes",
  ]);
  await press("Open all 2");
  await settle();
  expect(lab.openView.mock.calls.map(([o]) => (o as { params: unknown }).params)).toEqual([{ noteId: "n1" }, { noteId: "n2" }]);
  await click(buttons().find((b) => b.getAttribute("aria-label") === "Open “Note 2”"), "Note 2");
  await settle();
  expect(lab.openView).toHaveBeenCalledTimes(3);
  expect(lab.shared.update).not.toHaveBeenCalled();
});

it("goes when it is put away, and is not drawn with nothing in it", async () => {
  await start();
  await press("Hide what to get ready for Planning");
  expect(card()).toBeNull();
  expect(root.querySelector(".next")?.textContent).toContain("Planning");
  await act(() => render(null, root));
  lab.talk.rows = [];
  lab.kv.clear();
  await start();
  expect(card()).toBeNull();
});

it("leaves out what to have ready while that switch is off, and an Only me event says nothing of a shared one", async () => {
  lab.settings = { labsGetReady: true };
  lab.shared.rows = [];
  lab.mine.rows = [row("a", { title: "Dentist", start: on(7, 12), end: on(7, 13) })];
  await start();
  expect(card()).toBeNull();
  expect(root.querySelector(".next")?.textContent).toContain("Dentist");
});

it("has what the event was made from ready as well", async () => {
  lab.kv.clear();
  lab.talk.rows = [];
  lab.shared.rows = [];
  lab.mine.rows = [row("d", { title: "Dentist", start: on(7, 12), end: on(7, 13), from: { app: "dev.mini.notes", title: "Questions to ask", back: { view: "main", params: { noteId: "n9" } } } })];
  await start();
  expect(parts()).toEqual(["Have readyQuestions to askIn Notes"]);
  await click(buttons().find((b) => b.getAttribute("aria-label") === "Open “Questions to ask”"), "it");
  await settle();
  expect(lab.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n9" } });
});

it("with nobody else on it, says nobody and gives the close button no row of its own", async () => {
  lab.shared.rows = [row("a", { title: "Planning", host: me, start: first, end: first + 3_600_000, repeat: "weekly" })];
  await start();
  expect(root.querySelector(".gr-who")).toBeNull();
  expect(card()?.classList.contains("bare")).toBe(true);
  expect(buttons().some((b) => b.getAttribute("aria-label") === "Hide what to get ready for Planning")).toBe(true);
});
