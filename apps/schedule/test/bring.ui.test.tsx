// @vitest-environment happy-dom
// "Have things ready for a meeting" (Labs, labsBring) in the whole app: the list in an event, finding, opening, and what stays private.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, ben, button, click, lab, me, openFolds, press, root, row, setLabs, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { bringKey } from "../src/bring";

// Monday 5 February 2024.
const on = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
const settle = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
  await settle();
};
const openEvent = async (title: string, nth = 0) => {
  const cards = [...root.querySelectorAll<HTMLElement>("button[data-event]")].filter((b) => b.textContent?.includes(title));
  await click(cards[nth], title);
  await settle(5);
  await openFolds();
};
const box = () => document.querySelector<HTMLElement>(".bring");
const rows = () => [...document.querySelectorAll(".bring-list .bring-row")].map((r) => r.textContent);
const field = () => document.querySelector<HTMLInputElement>(".bring [role=combobox]") as HTMLInputElement;
const options = () => [...document.querySelectorAll<HTMLElement>(".bring [role=option]")];
const typeIn = async (text: string) => { await act(async () => { field().value = text; field().dispatchEvent(new Event("input", { bubbles: true })); }); await settle(220); };
const key = (k: string) => act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 5)); });
const stored = (event: string) => lab.kv.get(`schedule.bring.v1/${encodeURIComponent(String((lab.shared.scope as { key?: string }).key))}/${encodeURIComponent(event)}`) as { items: { title: string; day?: string }[] } | undefined;
const note = (id: string) => ({ kind: "view", app: "dev.mini.notes", view: "main", params: { noteId: id } });

beforeEach(() => {
  setUp(on(5, 7));
  lab.settings = { labsBring: true };
  lab.apps = [{ id: "dev.mini.notes" }, { id: "dev.mini.browser" }, { id: "dev.mini.reader" }];
  lab.actions = ["notes.search.v1", "notes.list.v1", "browser.tabs.list.v1", "editor.files.recent.v1"].map((id) => ({ id }));
  lab.call.mockImplementation(async (action) => (action.startsWith("notes.") ? { notes: [{ id: "n1", title: "Launch plan" }, { id: "n2", title: "Old numbers" }] }
    : action === "browser.tabs.list.v1" ? { tabs: [{ url: "https://a.example/spec", title: "Launch spec" }] } : { files: [{ path: "papers/launch.pdf" }] }));
  lab.shared.rows = [row("a", { title: "Workshop", start: on(6, 9), end: on(6, 11), attendees: [asha, ben] }), row("w", { title: "Standup", start: on(5, 10), end: on(5, 11), repeat: "daily", host: asha, attendees: [me] })];
  lab.mine.rows = [row("a", { title: "Dentist", start: on(7, 9), end: on(7, 10) })];
});
afterEach(tearDown);

it("shows nothing, reads nothing and asks nobody while its switch is off, and goes when it is turned off", async () => {
  lab.settings = {};
  await start();
  await openEvent("Workshop");
  expect(box()).toBeNull();
  expect([...lab.cap.mock.calls].some(([, , i]) => String(i?.key).startsWith("schedule.bring"))).toBe(false);
  await setLabs({ labsBring: true });
  await settle();
  expect(box()?.textContent).toContain("Notes, files and pages for this meeting, one press away. Only you see them.");
  expect(lab.call.mock.calls.some(([a]) => a === "notes.list.v1")).toBe(false);
  await setLabs({});
  expect(box()).toBeNull();
});

it("finds things in the other apps from the keyboard, keeps them for this event only, and writes nothing into the event", async () => {
  await start();
  await openEvent("Workshop");
  await press("Add something to have ready");
  await settle();
  expect(document.activeElement).toBe(field());
  expect(options().map((o) => o.textContent)).toEqual(["Launch planNotes", "Old numbersNotes", "Launch speca.example", "launch.pdfpapers"]);
  await typeIn("launch");
  await key("ArrowDown");
  expect(field().getAttribute("aria-activedescendant")).toBe(options()[1]?.id);
  await key("Enter");
  await settle();
  expect(rows()).toEqual(["Launch speca.example"]);
  expect(options().some((o) => o.textContent?.includes("Launch spec"))).toBe(false);
  expect(document.activeElement).toBe(field());
  expect(document.querySelector(".bring-news")?.textContent).toContain("Added “Launch spec”.");
  // Escape empties the field, then leaves it, and the event stays open.
  await key("Escape");
  expect(field().value).toBe("");
  await key("Escape");
  expect(field()).toBeNull();
  expect(document.activeElement).toBe(button("Add something to have ready"));
  expect(document.querySelector('[role="dialog"]')).toBeTruthy();
  expect(stored("a")?.items).toMatchObject([{ title: "Launch spec" }]);
  expect(stored("me:a")).toBeUndefined();
  expect(lab.shared.update).not.toHaveBeenCalled();
  expect(lab.shared.batch).not.toHaveBeenCalled();
  expect(lab.talk.rows).toEqual([]);
});

it("takes a pasted address, and says why one cannot be added", async () => {
  await start();
  await openEvent("Workshop");
  await press("Add something to have ready");
  await typeIn("http://a.example/x");
  expect(box()?.textContent).toContain("Only an https:// address on the web can be added.");
  expect(options()).toHaveLength(0);
  await key("Enter");
  await typeIn("https://b.example/doc");
  await key("Enter");
  await settle();
  expect(rows()).toEqual(["b.example/docb.example"]);
  expect(field().value).toBe("");
});

it("opens one thing, or all of them with one press, and undoes a removal", async () => {
  lab.kv.set(`schedule.bring.v1/${encodeURIComponent(String((lab.shared.scope as { key?: string }).key))}/a`, { v: 1, items: [{ id: "1", title: "Launch plan", what: note("n1"), at: 1 }, { id: "2", title: "Launch paper", what: { kind: "file", path: "papers/launch.pdf" }, at: 2 }] });
  await start();
  await openEvent("Workshop");
  await press("Open “Launch plan”");
  expect(lab.openView.mock.calls).toEqual([[{ app: "dev.mini.notes", view: "main", params: { noteId: "n1" } }]]);
  lab.openView.mockClear();
  await press("Open all 2");
  await settle();
  expect(lab.openView.mock.calls.map(([o]) => o.app)).toEqual(["dev.mini.notes", "dev.mini.reader"]);
  await press("More for “Launch plan”");
  await press("Remove from this meeting");
  await settle();
  expect(rows()).toEqual(["Launch paperpapers"]);
  await press("Undo");
  await settle();
  expect(rows()).toEqual(["Launch planIn Notes", "Launch paperpapers"]);
});

it("keeps each date of a repeating event, brings a thing every time when asked, and offers what last time had", async () => {
  await start();
  await openEvent("Standup", 0);
  await press("Add something to have ready");
  await settle();
  await key("Enter");
  await settle();
  await press("Done adding");
  expect(stored("w")?.items).toMatchObject([{ title: "Launch plan", day: "2024-02-05" }]);
  await press("Cancel");
  await openEvent("Standup", 1);
  expect(rows()).toEqual([]);
  expect(box()?.textContent).toContain("Launch plan. Add it again");
  await press("Add it again");
  await settle();
  expect(rows()).toEqual(["Launch planIn Notes"]);
  await press("More for “Launch plan”");
  await press("Have it ready every time");
  await settle();
  expect(rows()).toEqual(["Launch planIn Notes · Every time"]);
  expect(stored("w")?.items).toHaveLength(1);
});

it("says which note was written in since the last time of a repeating event, and asks only about what is on the list", async () => {
  lab.actions = [{ id: "notes.get.v1" }];
  lab.call.mockImplementation(async (_action, input) => { const { id } = input as { id: string }; return { note: { id, updatedAt: id === "n1" ? on(5, 12) : on(5, 9) } }; });
  lab.kv.set(bringKey(String((lab.shared.scope as { key?: string }).key), "w"), { v: 1, items: [{ id: "x", title: "Launch plan", what: note("n1"), at: 1 }, { id: "y", title: "Old numbers", what: note("n2"), at: 2 }] });
  await start();
  // Tuesday's; Monday's ended at eleven.
  await act(async () => { vi.setSystemTime(on(6, 8)); });
  await openEvent("Standup", 1);
  await settle();
  expect(rows()).toEqual(["Launch planIn Notes · Every time · Changed since last time", "Old numbersIn Notes · Every time"]);
  expect(lab.call.mock.calls.map(([a, x]) => [a, (x as { id?: string }).id])).toEqual([["notes.get.v1", "n1"], ["notes.get.v1", "n2"]]);
});

it("keeps an Only me event's things apart from a shared event of the same id, and does not speak of others there", async () => {
  await start();
  await openEvent("Dentist");
  expect(box()?.textContent).not.toContain("Only you see");
  await press("Add something to have ready");
  await settle();
  await key("Enter");
  await settle();
  expect(stored("me:a")?.items).toHaveLength(1);
  expect(stored("a")).toBeUndefined();
});

it("says so when this device cannot keep it, and keeps the search open", async () => {
  await start();
  await openEvent("Workshop");
  await press("Add something to have ready");
  await settle();
  lab.kvFails = true;
  await key("Enter");
  await settle();
  expect(box()?.querySelector('[role="alert"]')?.textContent).toContain("This device could not keep that just now. Try again.");
  expect(field()).toBeTruthy();
  expect(rows()).toEqual([]);
});

it("what a newer Schedule brought stays when a thing is added, and a list that cannot be read is not written over", async () => {
  const at = `schedule.bring.v1/${encodeURIComponent(String((lab.shared.scope as { key?: string }).key))}/a`;
  const newer = { id: "z", title: "Recording", what: { kind: "recording", ref: "r1" }, at: 1 };
  lab.kv.set(at, { v: 1, items: [newer] });
  await start();
  await openEvent("Workshop");
  await press("Add something to have ready");
  await settle();
  await key("ArrowDown"); await key("Enter");
  await settle();
  expect(stored("a")?.items).toMatchObject([{ title: expect.any(String) }, newer]);
  const whole = { v: 2, things: { z: newer } };
  lab.kv.set(at, whole);
  await key("ArrowDown"); await key("Enter");
  await settle();
  expect(lab.kv.get(at)).toEqual(whole);
  expect(box()?.textContent).toContain("could not be read. Nothing was changed");
});
