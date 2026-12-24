// @vitest-environment happy-dom
// "Put it on the shared agenda" from Board or Check-ins, in the whole app: the point stands with the person's name in the open
// meeting, it can open the task it came from, and Undo takes back that one point and nobody else's.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, ben, button, click, lab, me, need, openFolds, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { runAgendaAdd, runAgendaUndo } from "../src/agendaAdd";
import { pointId, tickId } from "../src/talk";

const on = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
const BOARD = { kind: "app", appId: "dev.mini.teamboard" } as const;
const TASK = "00000000-0000-0000-0000-0000000000aa";
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); };
const openEvent = async () => { await click([...root.querySelectorAll<HTMLElement>(".ev")].find((e) => e.querySelector(".t")?.textContent === "Planning")?.querySelector<HTMLElement>(".ev-body"), "the event"); await openFolds(); };
const words = () => [...document.querySelectorAll<HTMLElement>(".talk-row")].map((r) => r.querySelector(".mini-check, .talk-read")?.textContent?.replace(/\s+/g, " "));
const add = async (o: object = {}) => { let r: Awaited<ReturnType<typeof runAgendaAdd>> | undefined; await act(async () => { r = await runAgendaAdd({ key: "a", text: "Book the room", ...o }, BOARD, undefined, 300, 5); }); return need(r, "an answer"); };
const undo = async (id: string, text = "Book the room") => { let r: Awaited<ReturnType<typeof runAgendaUndo>> | undefined; await act(async () => { r = await runAgendaUndo({ id, text }, BOARD, undefined, 300, 5); }); return need(r, "an answer"); };

beforeEach(() => { setUp(on(7, 9)); lab.shared.rows = [row("a", { title: "Planning", host: asha, attendees: [me, ben], start: on(7, 12), end: on(7, 14) })]; });
afterEach(tearDown);

it("stands on the open agenda under the person's name, once, and opens its task", async () => {
  await start();
  await openEvent();
  expect(await add({ task: TASK })).toMatchObject({ added: true });
  expect(words()).toEqual(["Book the room · You"]);
  expect(lab.talk.rows[0]?.value).toMatchObject({ text: "Book the room", event: "a", start: on(7, 12), task: TASK });
  expect(await add({ text: " Book  the room" })).toEqual({ added: false, there: true });
  expect(words()).toHaveLength(1);
  const more = need(document.querySelector<HTMLElement>('.talk-row button[aria-haspopup="menu"]'), "More");
  await click(more, "More");
  const open = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent === "Open the task");
  await click(open, "Open the task");
  expect(JSON.stringify(vi.mocked((await import("@mini/sdk")).mini.ui.openView).mock.calls)).toContain(TASK);
});

it("words a teammate has there already are not added again; ticked off, they are", async () => {
  const theirs = { id: pointId("00000000-0000-0000-0000-000000000001", ben.id), seq: 1, by: ben.id, value: { text: "Book the room", event: "a", start: on(7, 12), of: on(7, 12), at: 1000, name: ben.name } };
  lab.talk.rows = [theirs];
  await start();
  expect(await add()).toEqual({ added: false, there: true });
  await act(async () => lab.talk.write([{ op: "set", id: tickId(theirs.id), value: { done: true } }], ben.id));
  expect(await add()).toMatchObject({ added: true });
});

it("Undo takes the one point back; one with other words stays, and so does a teammate's", async () => {
  await start();
  const { id = "" } = await add();
  expect(await undo(id, "Something else")).toEqual({ removed: false, message: "That point changed after it was added, so it was left on the agenda." });
  expect(lab.talk.rows).toHaveLength(1);
  expect(await undo(id)).toEqual({ removed: true });
  expect(lab.talk.rows).toEqual([]);
  expect((await undo(id)).message).toBe("That point is no longer on the agenda.");
  const bens = pointId("00000000-0000-0000-0000-000000000001", ben.id);
  await act(async () => lab.talk.write([{ op: "set", id: bens, value: { text: "Book the room", event: "a", start: on(7, 12), of: on(7, 12), at: 1000, name: ben.name } }], ben.id));
  expect((await undo(bens)).removed).toBe(false);
  expect(lab.talk.rows).toHaveLength(1);
});

it("a personal schedule has no shared agenda", async () => {
  setUp(on(7, 9), { workspace: "personal" } as never);
  lab.shared.rows = [];
  await start();
  expect((await add()).added).toBe(false);
  expect(lab.talk.rows).toEqual([]);
});
