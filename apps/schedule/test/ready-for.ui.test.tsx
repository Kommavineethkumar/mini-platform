// @vitest-environment happy-dom
// "Have it ready there" (Labs, labsBring) in the whole app: a thing another app sent goes beside a meeting that is there already.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, buttons, click, field, handOver, lab, me, press, root, row, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

// Monday 5 February 2024.
const on = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
const back = { view: "main", params: { noteId: "n_1" } };
const note = { intent: "share.text", from: "dev.mini.notes", data: { title: "Launch plan", text: "What we ship first", back } };
const settle = (ms = 10) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
  await settle();
};
const dialog = () => document.querySelector<HTMLElement>(".mini-dialog");
const options = () => [...document.querySelectorAll<HTMLElement>(".ready-list [role=option]")];
const offer = () => buttons().find((b) => b.textContent === "Have it ready there");
const keptFor = (event: string) => [...lab.kv.entries()].find(([k]) => k.startsWith("schedule.bring.v1/") && k.endsWith(`/${encodeURIComponent(event)}`))?.[1] as { items: { title: string; day?: string; what: unknown }[] } | undefined;
const find = async (text: string) => { const f = document.querySelector(".ready-for [role=combobox]") as HTMLInputElement; await act(async () => { f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); }); };
const key = (k: string) => act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 20)); });

const toast = vi.fn();
beforeEach(() => {
  setUp(on(5, 7));
  lab.settings = { labsBring: true };
  lab.apps = [{ id: "dev.mini.notes" }];
  toast.mockReset(); lab.toast = toast;
  lab.shared.rows = [row("a", { title: "Workshop", start: on(6, 9), end: on(6, 11), host: me, attendees: [asha] }), row("w", { title: "Standup", start: on(5, 10), end: on(5, 11), repeat: "daily", host: asha, attendees: [me] }), row("t", { title: "Theirs", start: on(5, 12), end: on(5, 13), host: asha, attendees: [] })];
});
afterEach(tearDown);

it("is not offered while the switch is off, nor for words that lead back to nothing", async () => {
  lab.settings = {};
  await start();
  await handOver(note);
  expect(field("Title").value).toBe("Launch plan");
  expect(offer()).toBeUndefined();
  await press("Cancel");
  await act(() => render(null, root));
  lab.settings = { labsBring: true };
  await start();
  await handOver({ ...note, data: { title: "Words", text: "Only words" } });
  expect(field("Title").value).toBe("Words");
  expect(offer()).toBeUndefined();
});

it("goes on the list of the meeting that was picked, for that date only, and makes no event", async () => {
  await start();
  await handOver(note);
  await click(offer(), "Have it ready there");
  expect(dialog()?.textContent).toContain("Launch plan");
  expect(options().map((o) => o.textContent)).toEqual(["StandupToday, 10 – 11 AM", "WorkshopTomorrow, 9 – 11 AM"]);
  await key("Enter");
  expect(dialog()).toBeNull();
  expect(keptFor("w")?.items).toEqual([expect.objectContaining({ title: "Launch plan", day: "2024-02-05", what: { kind: "view", app: "dev.mini.notes", ...back } })]);
  expect(toast).toHaveBeenLastCalledWith("“Launch plan” is ready for “Standup”.");
  expect(lab.shared.update).not.toHaveBeenCalled();
  expect(lab.mine.update).not.toHaveBeenCalled();
  // A second time it is there already.
  await handOver({ ...note, at: 2 });
  await click(offer(), "Have it ready there");
  await key("Enter");
  expect(toast).toHaveBeenLastCalledWith("“Launch plan” was ready for “Standup” already.");
  expect(keptFor("w")?.items).toHaveLength(1);
});

it("finds a meeting by its name or a person, and goes back to the form as it was", async () => {
  await start();
  await handOver(note);
  await type("Title", "Launch day");
  await click(offer(), "Have it ready there");
  await find("theirs");
  expect(options().map((o) => o.textContent)).toEqual(["TheirsToday, 12 – 1 PM"]);
  await find("zzz");
  expect(dialog()?.textContent).toContain("No meeting in the next four weeks matches that.");
  await press("Back to the new event");
  expect(field("Title").value).toBe("Launch day");
  await press("Create event");
  expect(lab.shared.update).toHaveBeenCalledOnce();
});

it("says so when this device cannot keep it, and stays open", async () => {
  await start();
  await handOver(note);
  await click(offer(), "Have it ready there");
  const cap = lab.cap.getMockImplementation();
  lab.cap.mockImplementation(async (...a) => { if (a[0] === "storage.kv" && a[1] === "set") throw new Error("full"); return cap?.(...a); });
  await key("Enter");
  expect(dialog()?.textContent).toContain("This device could not keep that just now. Try again.");
});
